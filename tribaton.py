#!/usr/bin/env python3
"""tribaton - one lead AI, three workers (Claude, Codex, Gemini).

The lead (any of the three) writes a brief and calls `tribaton run`. tribaton picks the cheapest fitting worker that is
available, prepends the worker rules, runs it under a hard time limit, falls back when a worker has no quota,
records tokens and time, and shows it all live in a small window (`tribaton ui`).

Author: Soner Çakır (github.com/sonerx7)
Standard library only. Python 3.9+. Windows, macOS, Linux.
State lives in $TRIBATON_HOME (default ~/.tribaton): jobs/<id>/, events.jsonl, ledger.tsv, workers.json.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.0.0"
ROOT = Path(__file__).resolve().parent
HOME = Path(os.environ.get("TRIBATON_HOME") or Path.home() / ".tribaton")
JOBS = HOME / "jobs"
EVENTS = HOME / "events.jsonl"
LEDGER = HOME / "ledger.tsv"
WORKERS = HOME / "workers.json"
PORT = int(os.environ.get("TRIBATON_PORT") or 7337)
IS_WIN = os.name == "nt"
WORKER_IDS = ("claude", "codex", "gemini")
LABELS = {"claude": "Claude", "codex": "Codex", "gemini": "Gemini"}
FINAL = {"done", "failed", "killed", "verified", "rejected"}
# A start failure with one of these words means "no quota / not signed in": cool the worker down, try the next one.
QUOTA_RE = re.compile(r"quota|rate.?limit|\b429\b|exhaust|usage limit|not logged in|login required|unauthori[sz]ed"
                      r"|sign.?in|credit balance|resource_exhausted", re.I)
GIT_WRITES = ("add", "commit", "push", "tag", "checkout", "reset", "stash", "mv", "rm", "clean", "restore",
              "rebase", "merge")


# ----------------------------------------------------------------------------------------------------------- basics
def now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def config() -> dict:
    """User copy in $TRIBATON_HOME wins over the repo default."""
    user = HOME / "routing.json"
    return load_json(user if user.exists() else ROOT / "config" / "routing.json", {})


def event(kind: str, text: str, job: str = "") -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    with EVENTS.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"t": now(), "job": job, "kind": kind, "text": text}, ensure_ascii=False) + "\n")


def which(name: str) -> str | None:
    return shutil.which(name)


def run_quick(cmd: list[str], timeout: int = 30) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=timeout, stdin=subprocess.DEVNULL)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except Exception as exc:  # missing binary, timeout
        return 1, str(exc)


# -------------------------------------------------------------------------------------------------------- workers
def probe() -> dict:
    """Ask each CLI, cheaply, whether it can take work. Never reads a key's value."""
    out = {}
    cl = which("claude")
    out["claude"] = {"available": bool(cl), "reason": "" if cl else "claude CLI not found", "models": [],
                     "via": "cli"}
    cx = which("codex")
    if cx:
        rc, txt = run_quick([cx, "login", "status"])
        out["codex"] = {"available": rc == 0, "reason": "" if rc == 0 else "codex not signed in", "models": []}
    else:
        out["codex"] = {"available": False, "reason": "codex CLI not found", "models": []}
    gm = {"available": False, "reason": "neither agy nor gemini CLI found", "models": [], "via": ""}
    agy = which("agy")
    if agy:
        rc, txt = run_quick([agy, "models"], 60)
        models = [ln.split("\t")[0].strip() for ln in txt.splitlines() if "\t" in ln]
        if models:
            gm = {"available": True, "reason": "", "models": models, "via": "agy"}
        else:
            gm["reason"] = "agy lists no models (not signed in or no quota)"
    if not gm["available"] and which("gemini"):
        signed = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
                      or (Path.home() / ".gemini" / "oauth_creds.json").exists())
        gm = {"available": signed, "reason": "" if signed else "gemini CLI not signed in", "models": [],
              "via": "cli"}
    out["gemini"] = gm
    enabled = config().get("enabled", {})
    old = load_json(WORKERS, {})
    for wid in WORKER_IDS:
        out[wid]["checked"] = now()
        out[wid]["cooldown_until"] = (old.get(wid) or {}).get("cooldown_until")
        if not enabled.get(wid, True):
            out[wid].update(available=False, reason="disabled in routing.json")
    save_json(WORKERS, out)
    return out


def workers(max_age_min: int = 10) -> dict:
    data = load_json(WORKERS, {})
    stamps = [w.get("checked") for w in data.values() if isinstance(w, dict)]
    fresh = stamps and all(stamps) and all(
        (dt.datetime.now() - dt.datetime.fromisoformat(s)).total_seconds() < max_age_min * 60 for s in stamps)
    return data if fresh and len(data) == 3 else probe()


def cooling(w: dict) -> bool:
    until = w.get("cooldown_until")
    return bool(until) and dt.datetime.fromisoformat(until) > dt.datetime.now()


def cool_down(wid: str, why: str) -> None:
    data = load_json(WORKERS, {})
    mins = int(config().get("cooldown_minutes", 30))
    data.setdefault(wid, {})["cooldown_until"] = (dt.datetime.now() + dt.timedelta(minutes=mins)).isoformat(
        timespec="seconds")
    data[wid]["reason"] = why[:160]
    save_json(WORKERS, data)
    event("fallback", f"{LABELS[wid]} cooled down {mins} min: {why[:120]}")


def resolve_model(cand: dict, w: dict) -> str | None:
    """For agy, turn the candidate's regex list into a model the account really lists; else the literal model."""
    if cand.get("worker") == "gemini" and cand.get("via") == "agy":
        for pat in (cand.get("model") or "").split("|"):
            for m in w.get("models", []):
                if pat and re.search(pat, m, re.I):
                    return m
        return None
    return cand.get("model") or ""


def candidates(tier: str, kind: str = "", only: str = "") -> list[dict]:
    cfg = config()
    tiers = cfg.get("tiers", {})
    if tier not in tiers:
        raise SystemExit(f"unknown tier '{tier}'; use one of: {', '.join(tiers)}")
    cands = [dict(c) for c in tiers[tier]]
    pref = cfg.get("kinds", {}).get(kind) if kind else None
    if pref:
        cands.sort(key=lambda c: c["worker"] != pref)  # stable: keeps the tier order otherwise
    if only:
        cands = [c for c in cands if c["worker"] == only] or [{"worker": only, "model": ""}]
    return cands


def pick(tier: str, kind: str = "", only: str = "", skip: set | None = None) -> list[dict]:
    """All runnable candidates, best first, each with a concrete model."""
    ws, out = workers(), []
    for c in candidates(tier, kind, only):
        w = ws.get(c["worker"], {})
        if not w.get("available") or cooling(w) or (skip and c["worker"] in skip):
            continue
        if c["worker"] == "gemini" and c.get("via", "agy") != w.get("via"):
            continue  # this candidate needs the other Gemini backend
        model = resolve_model(c, w)
        if model is None:
            continue
        out.append({**c, "model": model})
    return out


# ------------------------------------------------------------------------------------------------------ commands
def build_cmd(c: dict, out_txt: Path, prompt: str, wd: Path) -> tuple[list[str], str | None]:
    """Return (argv, stdin_text). The prompt goes through stdin where the CLI allows it (no command-line limit)."""
    w = c["worker"]
    if w == "claude":
        deny = [f"Bash(git {g}:*)" for g in GIT_WRITES] + ["Bash(gh pr:*)", "Bash(gh repo:*)", "Read(**/.env)",
                                                            "Read(**/.env.*)"]
        argv = [which("claude"), "-p", "--output-format", "json", "--permission-mode", "bypassPermissions",
                "--disallowedTools", *deny]
        if c.get("model"):
            argv += ["--model", c["model"]]
        return argv, prompt
    if w == "codex":
        argv = [which("codex"), "exec", "-s", "workspace-write", "--skip-git-repo-check", "-o", str(out_txt)]
        if c.get("model"):
            argv += ["-m", c["model"]]
        if c.get("effort"):
            argv += ["-c", f"model_reasoning_effort={c['effort']}"]
        return argv + ["-"], prompt
    if c.get("via") == "agy":
        argv = [which("agy"), "-p", prompt, "--model", c["model"], "--dangerously-skip-permissions",
                "--settings", str(ROOT / "config" / "agy-settings.json"), "--output-format", "json",
                "--add-dir", str(wd)]
        return argv, None
    argv = [which("gemini"), "-p", "Do the job described above.", "-o", "json", "--approval-mode", "auto_edit"]
    if c.get("model"):
        argv += ["-m", c["model"]]
    return argv, prompt


def parse_output(c: dict, raw: str, out_txt: Path) -> tuple[str, dict, bool]:
    """(response text, token usage, ok-by-content)."""
    usage = {"input": 0, "output": 0, "total": 0}
    data = None
    m = re.search(r"\{.*\}\s*$", raw.strip(), re.S)
    if m:
        try:
            data = json.loads(m.group(0))
        except Exception:
            data = None
    if c["worker"] == "codex":
        text = out_txt.read_text(encoding="utf-8", errors="replace") if out_txt.exists() else ""
        t = re.search(r"tokens used\s*:?\s*\n?\s*([\d,.]+)", raw, re.I)
        if t:
            usage["total"] = int(re.sub(r"[^\d]", "", t.group(1)) or 0)
        return text, usage, bool(text.strip())
    if not isinstance(data, dict):
        return raw[-4000:], usage, False
    if c["worker"] == "claude":
        u = data.get("usage") or {}
        usage["input"] = int(u.get("input_tokens", 0)) + int(u.get("cache_read_input_tokens", 0)) + int(
            u.get("cache_creation_input_tokens", 0))
        usage["output"] = int(u.get("output_tokens", 0))
        return str(data.get("result", "")), usage, not data.get("is_error", False)
    if c.get("via") == "agy":
        u = data.get("usage") or {}
        usage.update(input=int(u.get("input_tokens", 0)), output=int(u.get("output_tokens", 0)) + int(
            u.get("thinking_tokens", 0)), total=int(u.get("total_tokens", 0)))
        return str(data.get("response", "")), usage, data.get("status") == "SUCCESS"
    st = (data.get("stats") or {}).get("models") or {}
    for mdl in st.values():
        tk = (mdl or {}).get("tokens") or {}
        usage["input"] += int(tk.get("prompt", 0))
        usage["output"] += int(tk.get("candidates", 0)) + int(tk.get("thoughts", 0))
    return str(data.get("response", "")), usage, bool(data.get("response"))


def kill_tree(proc: subprocess.Popen) -> None:
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        proc.kill()


def git_head(wd: Path) -> str:
    rc, txt = run_quick(["git", "-C", str(wd), "rev-parse", "HEAD"], 10)
    return txt.strip() if rc == 0 else ""


def job_path(jid: str) -> Path:
    return JOBS / jid / "job.json"


def load_job(jid: str) -> dict:
    hits = [p for p in JOBS.glob(f"{jid}*")] if JOBS.exists() else []
    if len(hits) != 1:
        raise SystemExit(f"job '{jid}': {'not found' if not hits else 'ambiguous'}")
    return load_json(hits[0] / "job.json", {})


def save_job(job: dict) -> None:
    save_json(job_path(job["id"]), job)


def attempt(job: dict, c: dict, prompt: str, wd: Path, minutes: int) -> tuple[str, str]:
    """Run one candidate. Returns (status, raw output). status: done | failed | killed | nostart."""
    d = JOBS / job["id"]
    out_txt = d / "out.txt"
    argv, stdin_text = build_cmd(c, out_txt, prompt, wd)
    if not argv[0]:
        return "nostart", f"{c['worker']} binary not found"
    env = dict(os.environ)
    env.pop("CLAUDECODE", None)  # let a nested `claude -p` start inside a Claude Code session
    kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if IS_WIN else {"start_new_session": True}
    t0 = time.time()
    try:
        proc = subprocess.Popen(argv, cwd=str(wd), stdin=subprocess.PIPE if stdin_text else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, **kw)
    except OSError as exc:
        return "nostart", str(exc)
    job.update(pid=proc.pid)
    save_job(job)
    try:
        raw, _ = proc.communicate(stdin_text.encode("utf-8") if stdin_text else None, timeout=minutes * 60 + 90)
        raw = raw.decode("utf-8", errors="replace")
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        raw = (proc.communicate()[0] or b"").decode("utf-8", errors="replace")
        (d / "raw.txt").write_text(raw, encoding="utf-8")
        return "killed", raw
    (d / "raw.txt").write_text(raw, encoding="utf-8")
    text, usage, ok = parse_output(c, raw, out_txt)
    job.update(tokens=usage, summary=text.strip()[:1200])
    out_txt.write_text(text, encoding="utf-8")
    if proc.returncode == 0 and ok:
        return "done", raw
    quick = time.time() - t0 < 120
    if quick and (QUOTA_RE.search(raw) or not ok):
        return "nostart", raw
    return "failed", raw


def cmd_run(a) -> int:
    cfg = config()
    brief = Path(a.brief).read_text(encoding="utf-8") if a.brief else a.text
    if not brief:
        raise SystemExit("give --brief FILE or --text '...'")
    wd = Path(a.workdir or os.getcwd()).resolve()
    minutes = max(1, min(int(a.minutes or cfg.get("default_minutes", 20)), int(cfg.get("max_minutes", 60))))
    jid = f"{dt.datetime.now():%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}"
    job = {"id": jid, "name": a.name, "project": a.project or wd.name, "tier": a.tier, "kind": a.kind or "",
           "worker": "", "model": "", "status": "queued", "after": [x for x in (a.after or "").split(",") if x],
           "created": now(), "started": None, "ended": None, "seconds": 0, "minutes": minutes,
           "tokens": {"input": 0, "output": 0, "total": 0}, "summary": "", "workdir": str(wd), "tries": []}
    (JOBS / jid).mkdir(parents=True, exist_ok=True)
    (JOBS / jid / "brief.md").write_text(brief, encoding="utf-8")
    save_job(job)
    event("note", f"queued '{a.name}' ({a.tier}{'/' + a.kind if a.kind else ''})", jid)
    for dep in job["after"]:  # wait for the jobs this one builds on
        while load_job(dep).get("status") not in FINAL:
            time.sleep(3)
    rules = (ROOT / "rules" / "WORKER_RULES.md").read_text(encoding="utf-8")
    prompt = f"{rules}\n\n## Your job (hard limit {minutes} min; wrap up at 80%)\n\n{brief}"
    tried: set[str] = set()
    head0 = git_head(wd)
    status = "failed"
    while True:
        cands = pick(a.tier, a.kind or "", a.worker or "", tried)
        if not cands:
            status = "failed"
            job["summary"] = job["summary"] or "no worker available (all missing, signed out, or cooling down)"
            event("end", f"'{a.name}': no worker available", jid)
            break
        c = cands[0]
        tried.add(c["worker"])
        job.update(worker=c["worker"], model=c.get("model") or "default", status="running", started=now())
        job["tries"].append(f"{c['worker']}:{job['model']}")
        save_job(job)
        event("start", f"'{a.name}' -> {LABELS[c['worker']]} {job['model']} ({minutes} min)", jid)
        t0 = time.time()
        status, raw = attempt(job, c, prompt, wd, minutes)
        job["seconds"] = int(time.time() - t0)
        if status == "nostart":
            cool_down(c["worker"], raw.strip().splitlines()[-1] if raw.strip() else "could not start")
            continue
        break
    head1 = git_head(wd)
    if head0 and head1 and head0 != head1:
        event("note", f"WARNING '{a.name}': git HEAD moved during the job (a worker committed?)", jid)
        job["warning"] = "git HEAD moved"
    job.update(status=status, ended=now(), pid=None)
    save_job(job)
    t = job["tokens"]
    with LEDGER.open("a", encoding="utf-8") as fh:
        fh.write("\t".join(map(str, [now(), job["project"], a.name, job["worker"], job["model"], status,
                                     job["seconds"], t["input"], t["output"], t["total"]])) + "\n")
    event("end", f"'{a.name}' {status} in {job['seconds']}s on {job['worker'] or '-'}", jid)
    print(json.dumps({"id": jid, "status": status, "worker": job["worker"], "model": job["model"],
                      "seconds": job["seconds"], "tokens": t, "out": str(JOBS / jid / "out.txt")}))
    return 0 if status == "done" else 1


def cmd_verify(a) -> int:
    job = load_job(a.id)
    if a.cmd:
        p = subprocess.run(a.cmd, shell=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           cwd=job.get("workdir"), timeout=600)
        rc, txt = p.returncode, (p.stdout or "") + (p.stderr or "")
        ok = rc == 0
        note = f"check `{a.cmd}` -> rc {rc}: {txt.strip()[-200:]}"
    else:
        ok, note = bool(a.accept), a.reject or "accepted by lead"
    job.update(status="verified" if ok else "rejected", verify_note=note)
    save_job(job)
    event("verify", f"'{job['name']}' {'verified' if ok else 'REJECTED'}: {note[:160]}", job["id"])
    print(job["status"], "-", note)
    return 0 if ok else 1


def all_jobs(limit: int = 200) -> list[dict]:
    if not JOBS.exists():
        return []
    files = sorted(JOBS.glob("*/job.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    jobs = [load_json(p, None) for p in files]
    jobs = [j for j in jobs if j]
    for j in jobs:  # a running job whose runner died is not running
        if j.get("status") == "running" and j.get("started"):
            age = (dt.datetime.now() - dt.datetime.fromisoformat(j["started"])).total_seconds()
            if age > j.get("minutes", 60) * 60 + 300:
                j["status"] = "killed"
    return jobs


def state() -> dict:
    ws = load_json(WORKERS, {}) or {}
    jobs = all_jobs()
    tok = {w: 0 for w in WORKER_IDS}
    for j in jobs:
        t = j.get("tokens") or {}
        if j.get("worker") in tok:
            tok[j["worker"]] += t.get("total") or (t.get("input", 0) + t.get("output", 0))
    ev = []
    if EVENTS.exists():
        lines = EVENTS.read_text(encoding="utf-8", errors="replace").splitlines()[-80:]
        ev = [json.loads(x) for x in reversed(lines) if x.strip()]
    wl = []
    for wid in WORKER_IDS:
        w = ws.get(wid) or {"available": False, "reason": "not probed yet - run `tribaton doctor`"}
        wl.append({"id": wid, "label": LABELS[wid], "available": bool(w.get("available")) and not cooling(w),
                   "reason": w.get("reason", ""), "models": w.get("models", [])[:12],
                   "cooldown_until": w.get("cooldown_until") if cooling(w) else None})
    return {"now": now(), "lead": config().get("lead", {}), "workers": wl, "jobs": jobs, "events": ev,
            "totals": {"jobs": len(jobs), "tokens_by_worker": tok}, "version": VERSION}


def cmd_status(a) -> int:
    s = state()
    if a.json:
        print(json.dumps(s, indent=1, ensure_ascii=False))
        return 0
    for w in s["workers"]:
        print(f"{w['label']:7} {'ok ' if w['available'] else 'off'} {w['reason']}")
    for j in s["jobs"][: a.n]:
        t = j.get("tokens") or {}
        print(f"{j['id']}  {j['status']:9} {j.get('worker') or '-':6} {j.get('model', '')[:24]:24} "
              f"{j.get('seconds', 0):>5}s {t.get('total') or t.get('input', 0) + t.get('output', 0):>8}t  {j['name']}")
    return 0


def cmd_show(a) -> int:
    job = load_job(a.id)
    out = JOBS / job["id"] / "out.txt"
    print(json.dumps({k: v for k, v in job.items() if k != "summary"}, indent=1, ensure_ascii=False))
    print("----- out.txt -----")
    print(out.read_text(encoding="utf-8", errors="replace") if out.exists() else "(no output yet)")
    return 0


def cmd_pick(a) -> int:
    cands = pick(a.tier, a.kind or "", a.worker or "")
    if not cands:
        print("no worker available")
        return 1
    for i, c in enumerate(cands):
        print(("-> " if i == 0 else "   ") + f"{c['worker']:6} {c.get('via', ''):4} {c.get('model') or 'default'}"
              + (f" ({c['effort']})" if c.get("effort") else ""))
    return 0


def cmd_doctor(a) -> int:
    ws = probe()
    for wid, w in ws.items():
        extra = f" via {w.get('via')}" if w.get("via") else ""
        models = f" - {len(w.get('models', []))} models" if w.get("models") else ""
        print(f"{LABELS[wid]:7} {'OK ' if w['available'] else 'NO '}{extra}{models} {w['reason']}")
    print(f"state: {HOME}")
    return 0


def cmd_note(a) -> int:
    event("note", a.text, a.job or "")
    return 0


def cmd_reset(a) -> int:
    data = load_json(WORKERS, {})
    for w in data.values():
        if isinstance(w, dict):
            w["cooldown_until"] = None
    save_json(WORKERS, data)
    print("cooldowns cleared")
    return 0


# -------------------------------------------------------------------------------------------------------------- ui
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # quiet
        pass

    def send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/state":
            self.send(200, json.dumps(state(), ensure_ascii=False).encode("utf-8"), "application/json")
        elif path in ("/", "/index.html"):
            self.send(200, (ROOT / "ui" / "index.html").read_bytes(), "text/html; charset=utf-8")
        else:
            self.send(404, b"not found", "text/plain")


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def cmd_serve(a) -> int:
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"tribaton dashboard on http://127.0.0.1:{a.port}")
    threading.Thread(target=lambda: (time.sleep(1), workers()), daemon=True).start()  # first probe
    srv.serve_forever()
    return 0


def app_browser() -> str | None:
    cands = ["msedge", "chrome", "google-chrome", "chromium", "brave"]
    if IS_WIN:
        pf = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        cands += [str(Path(p) / s) for p in pf if p for s in (r"Microsoft\Edge\Application\msedge.exe",
                                                                r"Google\Chrome\Application\chrome.exe")]
    if sys.platform == "darwin":
        cands += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    for c in cands:
        p = which(c) or (c if Path(c).exists() else None)
        if p:
            return p
    return None


def cmd_ui(a) -> int:
    if not port_open(a.port):
        kw = {"creationflags": 0x00000008 | 0x00000200} if IS_WIN else {"start_new_session": True}
        py = sys.executable
        if IS_WIN and Path(py).with_name("pythonw.exe").exists():
            py = str(Path(py).with_name("pythonw.exe"))
        subprocess.Popen([py, str(Path(__file__).resolve()), "serve", "--port", str(a.port)],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
        for _ in range(30):
            if port_open(a.port):
                break
            time.sleep(0.2)
    url = f"http://127.0.0.1:{a.port}/"
    br = None if a.browser else app_browser()
    if br:
        subprocess.Popen([br, f"--app={url}", f"--window-size={a.size.replace('x', ',')}",
                          f"--user-data-dir={HOME / 'ui-profile'}"], stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL)
    else:
        webbrowser.open(url)
    print(url)
    return 0


# ------------------------------------------------------------------------------------------------------------ main
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="tribaton", description=__doc__.split("\n\n")[0])
    ap.add_argument("--version", action="version", version=VERSION)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="run one job on the best available worker (blocking; start it in background)")
    r.add_argument("name")
    r.add_argument("--tier", required=True, choices=["light", "medium", "heavy"])
    r.add_argument("--kind", help="code|test|research|docs|bulk|review|design (moves the preferred worker first)")
    r.add_argument("--worker", choices=WORKER_IDS, help="force one worker")
    g = r.add_mutually_exclusive_group()
    g.add_argument("--brief", help="brief file (Goal/Read/Edit/Do not/Done when/Report)")
    g.add_argument("--text", help="inline brief")
    r.add_argument("--minutes", type=int)
    r.add_argument("--workdir")
    r.add_argument("--project")
    r.add_argument("--after", help="comma-separated job ids to wait for")
    r.set_defaults(fn=cmd_run)
    v = sub.add_parser("verify", help="mark a job verified or rejected")
    v.add_argument("id")
    vg = v.add_mutually_exclusive_group(required=True)
    vg.add_argument("--cmd", help="check command; exit 0 = verified")
    vg.add_argument("--accept", action="store_true")
    vg.add_argument("--reject", metavar="REASON")
    v.set_defaults(fn=cmd_verify)
    s = sub.add_parser("status", help="workers and recent jobs")
    s.add_argument("--json", action="store_true")
    s.add_argument("-n", type=int, default=15)
    s.set_defaults(fn=cmd_status)
    sh = sub.add_parser("show", help="one job and its output")
    sh.add_argument("id")
    sh.set_defaults(fn=cmd_show)
    p = sub.add_parser("pick", help="which worker would take this job (dry run)")
    p.add_argument("--tier", required=True, choices=["light", "medium", "heavy"])
    p.add_argument("--kind")
    p.add_argument("--worker", choices=WORKER_IDS)
    p.set_defaults(fn=cmd_pick)
    sub.add_parser("doctor", help="probe the three CLIs").set_defaults(fn=cmd_doctor)
    sub.add_parser("reset", help="clear worker cooldowns").set_defaults(fn=cmd_reset)
    n = sub.add_parser("note", help="write a line to the live feed")
    n.add_argument("text")
    n.add_argument("--job")
    n.set_defaults(fn=cmd_note)
    for name, fn in (("serve", cmd_serve), ("ui", cmd_ui)):
        u = sub.add_parser(name, help="dashboard server" if name == "serve" else "open the small live window")
        u.add_argument("--port", type=int, default=PORT)
        if name == "ui":
            u.add_argument("--size", default="460x760")
            u.add_argument("--browser", action="store_true", help="normal browser tab instead of an app window")
        u.set_defaults(fn=fn)
    a = ap.parse_args(argv)
    HOME.mkdir(parents=True, exist_ok=True)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
