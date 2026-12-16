#!/usr/bin/env python3
"""tribaton - one lead AI, three workers (Claude, Codex, Gemini).

The lead (any of the three) writes a brief and calls `tribaton run`. tribaton picks the cheapest fitting worker that is
available, prepends the worker rules, runs it under a hard time limit, falls back when a worker has no quota,
records tokens and time, and shows it all live in a small window (`tribaton ui`).

Author: Soner Çakır (github.com/sonerx7). License: AGPL-3.0 with the Commons Clause (see LICENSE).
Standard library only. Python 3.9+. Windows, macOS, Linux.
State lives in $TRIBATON_HOME (default ~/.tribaton): jobs/<id>/, events.jsonl, ledger.tsv, workers.json.
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import fnmatch
import hashlib
import json
import os
import random
import re
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import urllib.request
from urllib.parse import parse_qs, urlparse, urlencode

VERSION = "4.2.0"
ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
import optimizer as opt
HOME = Path(os.environ.get("TRIBATON_HOME") or Path.home() / ".tribaton")
JOBS = HOME / "jobs"
EVENTS = HOME / "events.jsonl"
LEDGER = HOME / "ledger.tsv"
WORKERS = HOME / "workers.json"
SETTINGS = HOME / "settings.json"
SESSIONS = HOME / "sessions.json"
ON_FLAG = HOME / "on"  # exists while Tribaton is on: hooks check this file (instant) and do nothing when it is off
IGNORED = HOME / "ignored.json"  # chats removed from Tribaton that must not come back (the chat itself is untouched)


def ignored() -> set:
    return set(load_json(IGNORED, []))


def ignore_session(sid: str, on: bool = True) -> None:
    ids = ignored()
    (ids.add if on else ids.discard)(sid)
    save_json(IGNORED, sorted(ids))
LOCKS = HOME / "locks"
EDITS = HOME / "edits.json"  # which chat changed which file last (the hook's edit guard between chats)
# Codex workers' own sign-in (made by `tribaton codex-login`). While it exists, workers never touch the sign-in the
# Codex editor extension uses, so they can never sign the extension out.
CODEX_WORKER_HOME = HOME / "codex-home"
WORKTREES = HOME / "wt"
PORT = int(os.environ.get("TRIBATON_PORT") or 7337)
IS_WIN = os.name == "nt"
WORKER_IDS = ("claude", "codex", "gemini")
LABELS = {"claude": "Claude", "codex": "Codex", "gemini": "Gemini"}
FINAL = {"done", "failed", "killed", "verified", "rejected"}
# The sign-in was revoked or ran out: only signing in again helps. The rest ends by itself when the sign-in file changes.
SIGNED_OUT_RE = re.compile(r"refresh token (was|has been) revoked|could not be refreshed|log out and sign in again"
                           r"|not logged in|login required", re.I)
# A start failure with one of these words means "no quota / not signed in": cool the worker down, try the next one.
QUOTA_RE = re.compile(r"quota|revoked|could not be refreshed|rate.?limit|\b429\b|exhaust|usage limit|not logged in|login required|unauthori[sz]ed"
                      r"|sign.?in|credit balance|resource_exhausted"
                      r"|model\W.{0,40}(not found|does not exist|not available|unavailable|not supported)", re.I)
GIT_WRITES = ("add", "commit", "push", "tag", "checkout", "reset", "stash", "mv", "rm", "clean", "restore",
              "rebase", "merge")
OPTIONAL_FLAGS = {"--safe-mode", "--tools", "--no-session-persistence", "--effort", "--ignore-user-config"}
CLAUDE_BUDGET_REASON = "Claude worker budget for today used up"


# ----------------------------------------------------------------------------------------------------------- basics
def now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def load_json(path: Path, default):
    # Windows refuses to open a file for the moment another process replaces it (save_json): try again shortly
    # instead of answering "empty", which would make a running job look blank to another window
    for i in range(20):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except PermissionError:
            if i == 19:
                return default
            time.sleep(0.025)
        except Exception:
            return default
    return default


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    # Windows refuses to replace a file another process has open for reading: wait a moment and try again
    for i in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 19:
                try:
                    tmp.unlink()
                except OSError:
                    pass
                raise
            time.sleep(0.025)


@contextlib.contextmanager
def file_lock(path: Path, timeout: float = 2.0):
    """Hold an exclusive lock on <path>.lock around a read-modify-write of <path>, across processes.
    Yields True when held, False when it gave up after `timeout` seconds (the caller decides what to do)."""
    lp = path.with_suffix(path.suffix + ".lock")
    lp.parent.mkdir(parents=True, exist_ok=True)
    fh = open(lp, "a+b")
    held, deadline = False, time.time() + timeout
    try:
        while True:
            try:
                if IS_WIN:
                    import msvcrt
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                held = True
                break
            except OSError:
                if time.time() > deadline:
                    break
                time.sleep(0.02)
        yield held
    finally:
        if held:
            try:
                if IS_WIN:
                    import msvcrt
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
        fh.close()


def merged(base: dict, over: dict) -> dict:
    """`over` laid onto `base`: dicts merge key by key, lists and plain values replace."""
    out = dict(base)
    for k, v in over.items():
        out[k] = merged(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def config() -> dict:
    """The repo default with the user's overrides from $TRIBATON_HOME/routing.json laid on top."""
    base = load_json(ROOT / "config" / "routing.json", {})
    user = load_json(HOME / "routing.json", {})
    return merged(base, user) if isinstance(user, dict) else base


# Speed modes. "subagents": off = the worker does the job alone; auto = it decides; on = it should split the job.
# "max_parallel": how many tribaton jobs one worker may run at the same time.
SPEEDS = {
    # max_parallel: jobs one AI may run at once; the lead decides how much to hand out, Tribaton does not hold it back
    "normal": {"subagents": "off", "max_subagents": 0, "max_parallel": 6},
    "auto": {"subagents": "auto", "max_subagents": 3, "max_parallel": 8},
    "fast": {"subagents": "on", "max_subagents": 5, "max_parallel": 12},
}
SUBAGENT_MODES = ("off", "auto", "on")


def effective_settings(raw: dict) -> dict:
    """Effective settings: the speed preset, then per-worker overrides from ~/.tribaton/settings.json."""
    speed = raw.get("speed") if raw.get("speed") in SPEEDS else "normal"
    # auto_delegate: while Tribaton is on, the lead's self-contained Claude subagents are sent to Gemini/Codex
    out = {"speed": speed, "workers": {}, "auto_delegate": bool(raw.get("auto_delegate", False)),  # the lead decides by default
           "new_chats": new_chats(raw)}
    for wid in WORKER_IDS:
        w = dict(SPEEDS[speed])
        w.update({k: v for k, v in (raw.get("workers", {}).get(wid) or {}).items() if k in w})
        w["subagents"] = w["subagents"] if w["subagents"] in SUBAGENT_MODES else "off"
        w["max_subagents"] = max(0, min(int(w["max_subagents"]), 16))
        w["max_parallel"] = max(1, min(int(w["max_parallel"]), 20))  # up to 20 jobs at once per AI
        out["workers"][wid] = w
    out.update(optimizer=opt.policy(raw.get("optimizer", {})), revision=raw.get("revision", 0),
               version=raw.get("version", 0), pending=raw.get("pending"), rollback="previous" in raw,
               chats=raw.get("chats", {}))
    return out


def new_chats(st) -> str:
    """Whether a chat with no switch of its own may delegate: "on" (the default) or "off" (opt-in per chat)."""
    return "off" if st.get("new_chats") == "off" else "on"


def read_settings():
    raw = load_json(SETTINGS, None)
    if raw is None and not SETTINGS.exists():
        return {}
    if not isinstance(raw, dict):
        raise ValueError("cannot read settings, refusing to overwrite")
    return raw


@contextlib.contextmanager
def settings_transaction():
    # Admission and reconfiguration share the same lock. Never hold it while running a worker.
    with file_lock(SETTINGS, timeout=6) as held:
        if not held:
            raise ValueError("settings busy, retry")
        raw = read_settings()
        pending = raw.get("pending")
        if pending:
            remaining = blockers(pending["ids"])
            if not remaining:
                apply_config(raw, pending["config"], "drained")
            else:
                pending["remaining"] = remaining
        drained = []
        for sid, entry in raw.get("chats", {}).items():
            pending = entry.get("pending")
            if pending:
                remaining = blockers(pending["ids"])
                if remaining:
                    pending["remaining"] = remaining
                else:
                    entry.update(pending.pop("target"))
                    entry.pop("pending")
                    entry["revision"] += 1
                    drained.append(sid)
        if drained:
            save_json(SETTINGS, raw)
            event("note", f"applied pending changes for {len(drained)} chat(s)")
        yield raw


def settings() -> dict:
    raw = read_settings()
    if raw.get("pending") or any(chat.get("pending") for chat in raw.get("chats", {}).values()):
        with settings_transaction() as raw:
            return effective_settings(raw)
    return effective_settings(raw)


def blockers(ids=None, worker=None, session=None):
    files = (job_path(jid) for jid in ids) if ids is not None else JOBS.glob("*/job.json")
    result = []
    for path in files:
        job = load_json(path, None)
        if job is None and path.exists():
            raise ValueError("cannot establish job state")
        if not job or job.get("status") not in ("queued", "running"):
            continue
        if session is not None and job.get("session") != session:
            continue
        if worker and job.get("worker") != worker and job.get("status") == "running":
            continue
        if job.get("runner_pid") and not pid_alive(job["runner_pid"]):
            continue
        result.append(path.parent.name)
    return sorted(result)


def config_values(raw):
    return {k: raw[k] for k in ("speed", "workers", "auto_delegate", "new_chats", "optimizer") if k in raw}


def apply_config(raw, target, reason):
    previous = config_values(raw)
    for key in previous:
        raw.pop(key)
    raw.pop("pending", None)
    raw.update(target, previous=previous, version=raw.get("version", 0) + 1, revision=raw.get("revision", 0) + 1)
    save_json(SETTINGS, raw)
    event("note", f"settings v{raw['version']} ({reason})")


def proposed(raw, body):
    target = json.loads(json.dumps(config_values(raw)))
    if body.get("rollback") is True:
        if "previous" not in raw:
            raise ValueError("no prior version")
        return raw["previous"]
    if "optimizer" in body:
        change = body["optimizer"]
        if not isinstance(change, dict):
            raise ValueError("expected module options")
        target["optimizer"] = opt.policy({**target.get("optimizer", {}), **change})
    if "auto_delegate" in body:
        if type(body["auto_delegate"]) is not bool:
            raise ValueError("expected boolean")
        target["auto_delegate"] = body["auto_delegate"]
    if "new_chats" in body:
        if body["new_chats"] not in ("on", "off"):
            raise ValueError("expected on or off")
        target["new_chats"] = body["new_chats"]
    speed, worker = body.get("speed"), body.get("worker")
    if speed is not None:
        if speed not in SPEEDS:
            raise ValueError("unknown speed")
        target.update(speed=speed, workers={})
    if worker is not None:
        if worker not in WORKER_IDS:
            raise ValueError("unknown worker")
        current = target.setdefault("workers", {}).setdefault(worker, {})
        for key, limit in (("max_parallel", 20), ("max_subagents", 16), ("subagents", None)):
            value = body.get(key)
            if value is None:
                continue
            if limit is None:
                if value not in SUBAGENT_MODES:
                    raise ValueError("unknown subagent mode")
            elif type(value) is not int or not int(key == "max_parallel") <= value <= limit:
                raise ValueError("invalid worker limit")
            current[key] = value
    return target


def change_settings(body):
    action = body.get("action", "defer")
    if action not in ("preview", "defer", "force", "cancel", "activate"):
        raise ValueError("invalid action")
    with settings_transaction() as raw:
        current = effective_settings(raw)
        revision = current["revision"]
        if body.get("revision", revision) != revision:
            raise ValueError("stale revision")
        if action in ("force", "activate", "cancel") and ("revision" not in body or body.get("confirm") is not True):
            raise ValueError("confirmation required")
        pending = raw.get("pending")
        if action in ("cancel", "activate"):
            if not pending:
                raise ValueError("nothing pending")
            if action == "cancel":
                raw.pop("pending")
                raw["revision"] = revision + 1
                save_json(SETTINGS, raw)
                event("note", "pending settings cancelled")
            else:
                apply_config(raw, pending["config"], "forced for new jobs")
            return effective_settings(raw)
        if pending:
            raise ValueError("pending change exists")
        target = proposed(raw, body)
        updated = effective_settings(target)
        delta = [k for k in ("speed", "workers", "auto_delegate", "new_chats") if current[k] != updated[k]]
        delta += [k for k, v in updated["optimizer"].items() if v != current["optimizer"][k]]
        if not delta:
            return current
        ids = blockers(worker=body.get("worker") if delta == ["workers"] and not body.get("rollback") else None)
        if delta in (["daily_target"], ["new_chats"]):  # neither changes a job already admitted
            ids = []
        if action == "preview":
            return dict(current, risk={"ids": ids, "changes": delta})
        if ids and action == "defer":
            raw.update(pending=dict(config=target, ids=ids, changes=delta, queued=now()), revision=revision + 1)
            save_json(SETTINGS, raw)
            event("note", f"settings queued behind {len(ids)} job(s)")
        else:
            apply_config(raw, target, "forced for new jobs" if ids else "saved")
        return effective_settings(raw)


def save_settings(speed: str | None = None, worker: str | None = None, **values) -> dict:
    """Change the speed (which resets per-worker overrides) or one worker's values."""
    return change_settings(dict(speed=speed, worker=worker, **values))


def subagent_text(w: dict) -> str:
    """The part of the prompt that tells a worker whether to use its own subagents."""
    if w["subagents"] == "off":
        return "Subagents: do this job yourself, in one session. Do not start subagents or parallel agents."
    n = w["max_subagents"]
    cheap = (f" Give subagents the cheapest model that can do their part (here: {w['subagent_model']})."
             if w.get("subagent_model") else " Give subagents the cheapest model that can do their part.")
    if w["subagents"] == "on":
        return (f"Subagents: speed matters. Split the job into independent parts and run them in parallel with "
                f"your own subagent or parallel-task feature, at most {n} at a time. Never let two of them edit the "
                f"same file. Check their results before your final report." + cheap)
    return (f"Subagents: you may use your own subagents for independent parts if that is clearly faster, at most "
            f"{n} at a time; for a small job, work alone. Never let two of them edit the same file." + cheap)


def session_key(sid):
    """Use an exact key, never a title, prefix, guessed active tab or truncated identifier."""
    if not isinstance(sid, str) or not sid.strip() or re.search(r"[\x00-\x1f\x7f]", sid):
        raise ValueError("invalid session id")
    return sid if len(sid) <= 80 else "id-" + hashlib.sha256(sid.encode()).hexdigest()


def chat_state(st, sid):
    """A chat's own switch and profile. A chat that never set its switch follows `new_chats`."""
    return {"enabled": new_chats(st) == "on", "profile": "inherit", "revision": 0,
            **st.get("chats", {}).get(session_key(sid), {})}


def require_chat(st, sid):
    chat = chat_state(st, sid)
    if not chat["enabled"]:
        raise ValueError("Tribaton is off for this chat. Continue directly without delegating. The user can turn it "
                         "on with the Tribaton button in VS Code or `tribaton chat on`.")
    return chat


def chat_options(st, sid, wd, profile=None):
    chat = require_chat(st, sid)
    override = profile or (chat["profile"] if chat["profile"] != "inherit" else None)
    return opt.snapshot(st["optimizer"], os.path.normcase(str(wd)), override)


def row_mode(row):
    return {"enabled": row["enabled"], "profile": row["profile"]}


def change_chat(body):
    """Chat changes have independent revisions and never block unrelated chats or global settings."""
    if not isinstance(body, dict):
        raise ValueError("expected an object")
    sid = session_key(body.get("session"))
    action = body.get("action", "defer")
    if action not in ("preview", "defer", "force", "activate", "cancel"):
        raise ValueError("unknown chat action")
    with settings_transaction() as raw:
        row = chat_state(raw, sid)
        revision = row["revision"]
        if type(body.get("revision")) is not int or body["revision"] != revision:
            raise ValueError("stale chat revision")
        if action in ("force", "activate", "cancel") and body.get("confirm") is not True:
            raise ValueError("confirmation required")
        if action in ("activate", "cancel"):
            if not row.get("pending"):
                raise ValueError("no pending chat change")
            pending = row.pop("pending")
            if action == "activate":
                row.update(pending["target"])
        else:
            if row.get("pending"):
                raise ValueError("pending chat change exists")
            target = {k: body.get(k, row[k]) for k in ("enabled", "profile")}
            if type(target["enabled"]) is not bool or target["profile"] not in opt.PROFILES + ("inherit",):
                raise ValueError("invalid chat mode")
            if all(row[k] == v for k, v in target.items()):
                return row
            # Turning a chat on changes nothing for jobs already admitted, so it never waits for them.
            ids = [] if target == dict(row_mode(row), enabled=True) else blockers(session=sid)
            if action == "preview":
                return dict(row, risk={"ids": ids, "target": target})
            if ids and action == "defer":
                row["pending"] = {"ids": ids, "target": target, "queued": now()}
            else:
                row.update(target)
        row["revision"] = revision + 1
        raw.setdefault("chats", {})[sid] = row
        save_json(SETTINGS, raw)
        event("note", f"chat {sid[:12]} {action}: " + ("pending" if row.get("pending") else
              row["profile"] if row["enabled"] else "paused"))
        return row


def chat_directory():
    """Minimal local editor feed. No prompts, transcripts, tool calls or worker probes.
    A chat that set its own switch is listed even before it ran a job or a hook, so an editor never mistakes its
    state for the default."""
    st = settings()
    named = load_json(SESSIONS, {})
    jobs = all_jobs(read_only=True)
    paths = {j.get("session"): j.get("workdir") for j in reversed(jobs)}
    rows, seen = [], set()
    for item in sessions(jobs):
        sid = item["id"]
        if sid == "unknown":
            continue
        seen.add(sid)
        folder = named.get(sid, {}).get("cwd") or paths.get(sid) or ""
        profile = opt.snapshot(st["optimizer"], os.path.normcase(folder))["profile"]
        rows.append({**{k: item.get(k) for k in ("id", "title", "lead", "project", "scope", "running", "queued",
                                                  "failed", "busy", "step", "last")},
                     "folder": folder, "defaultProfile": profile, "chat": chat_state(st, sid)})
    for sid in st["chats"]:
        if sid not in seen:
            rows.append({"id": sid, "title": "", "lead": "", "project": "", "scope": "chat", "running": 0,
                         "queued": 0, "failed": 0, "busy": False, "step": "", "last": None, "folder": "",
                         "defaultProfile": opt.snapshot(st["optimizer"], "")["profile"], "chat": chat_state(st, sid)})
    return {"version": VERSION, "hooks": ON_FLAG.exists(), "chats": rows, "home": str(HOME.resolve()),
            "optimizer": st["optimizer"]["enabled"], "routing": st["optimizer"]["routing"],
            "newChats": st["new_chats"], "defaultProfile": opt.snapshot(st["optimizer"], "")["profile"]}


def cmd_chat(a):
    if a.default:
        result = {"new_chats": change_settings({"new_chats": a.default})["new_chats"]}
    elif a.request:
        result = change_chat(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    elif a.list:
        result = chat_directory()
    else:
        sid = session_key(a.session or current_session()["id"])
        row = chat_state(settings(), sid)
        if a.mode:
            body = dict(session=sid, revision=row["revision"], confirm=a.confirm)
            if a.mode in ("activate", "cancel"):
                body["action"] = a.mode
            elif a.mode in ("on", "off"):
                body["enabled"] = a.mode == "on"
            else:
                body["profile"] = a.mode
            if a.force:
                if "action" in body:
                    raise ValueError("use --force only with a new mode")
                body["action"] = "force"
            row = change_chat(body)
        result = dict(session=sid, **row)
    print(json.dumps(result, ensure_ascii=False))
    return 0


def current_session() -> dict:
    """Which lead chat is calling. Many editor windows and chats share one ~/.tribaton; this keeps them apart.
    TRIBATON_SESSION wins; else the lead CLI's own session id; else the editor window plus the folder."""
    env = os.environ
    lead = ("claude" if env.get("CLAUDECODE") or env.get("CLAUDE_CODE_SESSION_ID") else
            "codex" if any(k.startswith("CODEX_") for k in env) else
            "gemini" if any(k.startswith(("GEMINI_CLI", "ANTIGRAVITY")) for k in env) else "")
    sid = (env.get("TRIBATON_SESSION") or env.get("CLAUDE_CODE_SESSION_ID") or env.get("CODEX_SESSION_ID")
           or env.get("CODEX_THREAD_ID") or env.get("GEMINI_CLI_SESSION_ID") or env.get("ANTIGRAVITY_SESSION_ID") or "")
    scope = "chat" if sid else "window"
    if not sid:
        window = env.get("VSCODE_PID") or env.get("TERM_SESSION_ID") or env.get("WT_SESSION") or ""
        folder = os.path.normcase(str(Path.cwd().resolve()))
        key = hashlib.sha256(f"{folder}|{window}".encode()).hexdigest()[:16]
        sid = f"{lead or 'shell'}-{Path.cwd().name[:40]}-{key}"
    app = ("VS Code" if env.get("VSCODE_PID") or env.get("TERM_PROGRAM") == "vscode" else
           env.get("TERM_PROGRAM") or "terminal")
    return {"id": session_key(sid), "lead": lead, "app": app, "scope": scope}


def project_name(cwd: str) -> str:
    """The project a chat works in: the name of the folder the chat was opened in. A git worktree shows as
    "<main repo> · <worktree folder>", so you see which repo it belongs to. Only the small .git file is read;
    git itself is never run."""
    try:
        here = Path(cwd)
        name = here.name
    except (TypeError, ValueError):
        return ""
    try:
        dotgit = here / ".git"
        if dotgit.is_file():  # a worktree: "gitdir: <main>/.git/worktrees/<name>"
            m = re.match(r"gitdir:\s*(.+)", dotgit.read_text(encoding="utf-8", errors="replace").strip())
            parts = Path(m.group(1).strip()).parts if m else ()
            if len(parts) >= 3 and parts[-2] == "worktrees" and parts[-3] == ".git":
                main = Path(*parts[:-3]).name
                if main and main != name:
                    return f"{main} · {name}"
    except OSError:
        pass
    return name


def chat_title(transcript: str) -> str:
    """The chat's own name as the editor shows it: the last custom-title (renamed by the user) or ai-title line in the
    Claude Code transcript. Only the file's tail is read, so a long chat costs the same."""
    try:
        p = Path(transcript)
        with p.open("rb") as f:
            f.seek(max(0, p.stat().st_size - 262144))
            tail = f.read().decode("utf-8", errors="replace")
    except (OSError, TypeError, ValueError):
        return ""
    found = {}
    for line in tail.splitlines():
        if '"custom-title"' in line or '"ai-title"' in line:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if d.get("customTitle"):
                found["custom"] = d["customTitle"]
            elif d.get("aiTitle"):
                found["ai"] = d["aiTitle"]
    return str(found.get("custom") or found.get("ai") or "")[:80]


def name_session(title: str) -> dict:
    sess = current_session()
    with file_lock(SESSIONS) as held:
        if not held:
            raise ValueError("session registry busy")
        data = load_json(SESSIONS, {})
        data.setdefault(sess["id"], {}).update(title=title[:80], title_src="user", lead=sess["lead"], app=sess["app"],
                                               scope=sess["scope"], cwd=str(Path.cwd()), named=now())
        save_json(SESSIONS, data)
    return {**sess, "title": title}


def sessions(jobs: list) -> list:
    """One row per lead chat: its title, lead, folder, and how many of its jobs run or wait."""
    skip = ignored()
    named = {k: v for k, v in load_json(SESSIONS, {}).items() if k not in skip}
    jobs = [j for j in jobs if j.get("session") not in skip]
    rows: dict = {}
    for j in sorted(jobs, key=lambda j: j.get("created") or ""):
        sid = j.get("session") or "unknown"
        r = rows.setdefault(sid, {"id": sid, "title": (named.get(sid) or {}).get("title") or "",
                                  "lead": j.get("session_lead") or (named.get(sid) or {}).get("lead", ""),
                                  "app": j.get("session_app") or (named.get(sid) or {}).get("app", ""),
                                  "project": j.get("project", ""), "first": j.get("created"), "jobs": 0,
                                  "running": 0, "queued": 0, "failed": 0})
        r["scope"] = j.get("session_scope", "chat")
        r["last"] = j.get("ended") or j.get("started") or j.get("created")
        r["jobs"] += 1
        st = j.get("status")
        r["running"] += st == "running"
        r["queued"] += st == "queued"
        r["failed"] += st in ("failed", "killed", "rejected")
        r["title"] = r["title"] or j.get("project", "")
    for sid, n in named.items():  # a chat that named itself but has no job yet
        rows.setdefault(sid, {"id": sid, "title": n.get("title", ""), "lead": n.get("lead", ""),
                              "app": n.get("app", ""), "project": Path(n.get("cwd", "")).name,
                              "first": n.get("named"), "last": n.get("named"), "jobs": 0, "running": 0,
                              "queued": 0, "failed": 0})
    for sid, r in rows.items():  # the lead's own phase (`tribaton step`), shown even when it sends no jobs
        n = named.get(sid) or {}
        r["scope"] = n.get("scope") or r.get("scope", "chat")
        r["step"], r["step_t"], r["steps"] = n.get("step", ""), n.get("step_t"), n.get("steps", [])
        # live activity of the lead itself, from the Claude Code hook (`tribaton hook`)
        for k in ("busy", "doing", "doing_t", "task", "task_t", "activity", "helpers"):
            r[k] = n.get(k)
        r["project"] = n.get("project") or r.get("project", "")  # the repo the chat works in (from the hook)
        r["title"] = n.get("title") or r.get("title") or r.get("project", "")  # the chat's own name first
        for stamp in (r["step_t"], r["doing_t"]):
            if stamp and stamp > (r.get("last") or ""):
                r["last"] = stamp
    return sorted(rows.values(), key=lambda r: r.get("last") or "", reverse=True)


def use_git() -> bool:
    """Tribaton runs no git command in the user's projects unless `use_git` is true in routing.json (off by
    default): no worktrees, no status scans, no HEAD checks."""
    return bool(config().get("use_git", False))


def git_changes(wd: Path) -> set:
    """Paths git reports as changed or new in the working tree (empty outside a git repo, or with use_git off)."""
    if not use_git():
        return set()
    rc, txt = run_quick(["git", "-C", str(wd), "status", "--porcelain", "-uall"], 20)
    if rc != 0:
        return set()
    return {ln[3:].strip().strip('"') for ln in txt.splitlines() if len(ln) > 3}


def append_line(path: Path, line: str) -> None:
    """Append one line to a log that many processes write (several editor windows, many jobs). Windows has no atomic
    append between processes, so two writers could land on the same offset and one line would be lost: hold the
    file's lock for the write. A lock that does not come in a second is skipped, never the line."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with file_lock(path, timeout=1.0):
        with path.open("a", encoding="utf-8") as fh:
            fh.write(line.rstrip("\n") + "\n")


def event(kind: str, text: str, job: str = "") -> None:
    append_line(EVENTS, json.dumps({"t": now(), "job": job, "kind": kind, "text": text}, ensure_ascii=False))


# Where the CLIs install themselves, for shells whose PATH is cut short (seen on Windows with a very long user PATH).
KNOWN_DIRS = [Path.home() / ".local" / "bin", Path.home() / ".npm-global" / "bin", Path("/opt/homebrew/bin"),
              Path("/usr/local/bin")]
if IS_WIN:
    _local = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    KNOWN_DIRS += [_local / "agy" / "bin", _local / "Programs" / "OpenAI" / "Codex" / "bin",
                   Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / "npm"]


def which(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    for d in KNOWN_DIRS:  # not on PATH: try the usual install folders
        found = shutil.which(name, path=str(d))
        if found:
            return found
    return None


def binx(name: str) -> list[str]:
    """Command for a worker CLI. TRIBATON_BIN_<NAME> overrides it (a full command line, e.g. for tests)."""
    override = os.environ.get(f"TRIBATON_BIN_{name.upper()}")
    if override:  # a JSON list (safe with spaces on every OS) or a plain command line
        return json.loads(override) if override.lstrip().startswith("[") else shlex.split(override)
    path = which(name)
    return [path] if path else []


def run_quick(cmd: list[str], timeout: int = 30, env: dict | None = None) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=timeout, stdin=subprocess.DEVNULL, env=env)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except Exception as exc:  # missing binary, timeout
        return 1, str(exc)


# -------------------------------------------------------------------------------------------------------- workers
def check_flags(cmd: list, flags: tuple, worker: dict) -> None:
    """CLI drift: which of the flags Tribaton passes this CLI's --help no longer lists. A missing optional flag is
    dropped from the command line; a missing required one takes the worker out of the team."""
    rc, help_text = run_quick([*cmd, "--help"], 30)
    worker["missing_flags"] = []
    if rc or not help_text.strip():  # no help to read (slow start, odd build): assume nothing changed
        return
    missing = [f for f in flags if not re.search(r"(?<![\w-])" + re.escape(f) + r"(?![\w-])", help_text)]
    worker["missing_flags"] = missing
    required = [f for f in missing if f not in OPTIONAL_FLAGS]
    if required:
        worker.update(available=False, reason="CLI missing required flag(s): " + ", ".join(required))


def probe() -> dict:
    """Ask each CLI, cheaply, whether it can take work. Never reads a key's value."""
    out = {}
    cl = binx("claude")
    out["claude"] = {"available": bool(cl), "reason": "" if cl else "claude CLI not found", "models": [],
                     "via": "cli"}
    if cl:
        check_flags(cl, ("--safe-mode", "--tools", "--no-session-persistence", "--effort", "--output-format"),
                    out["claude"])
    cx = binx("codex")
    if cx:
        # a cold start of the Codex binary can take a while; the workers' own sign-in when there is one
        rc, txt = run_quick([*cx, "login", "status"], 90, worker_env() if codex_worker_home() else None)
        signed = rc == 0 or ("timed out" in txt.lower() and any(p.exists() for p in auth_files("codex")))
        out["codex"] = {"available": signed, "reason": "" if signed else "codex not signed in", "models": []}
        check_flags([*cx, "exec"], ("--ignore-user-config", "-o"), out["codex"])
    else:
        out["codex"] = {"available": False, "reason": "codex CLI not found", "models": []}
    gm = {"available": False, "reason": "neither agy nor gemini CLI found", "models": [], "via": ""}
    agy = binx("agy")
    if agy:
        rc, txt = run_quick([*agy, "models"], 60)
        models = [ln.split("\t")[0].strip() for ln in txt.splitlines() if "\t" in ln]
        if models:
            gm = {"available": True, "reason": "", "models": models, "via": "agy"}
        else:
            gm["reason"] = "agy lists no models (not signed in or no quota)"
        check_flags(agy, ("--add-dir", "--settings", "--output-format"), gm)
    if not gm["available"] and binx("gemini"):
        signed = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
                      or (Path.home() / ".gemini" / "oauth_creds.json").exists())
        gm = {"available": signed, "reason": "" if signed else "gemini CLI not signed in", "models": [],
              "via": "cli", "missing_flags": gm.get("missing_flags", [])}
    out["gemini"] = gm
    enabled = config().get("enabled", {})
    with file_lock(WORKERS):
        old = load_json(WORKERS, {})
        for wid in WORKER_IDS:
            out[wid].setdefault("missing_flags", [])
            out[wid]["checked"] = now()
            out[wid]["cooldown_until"] = (old.get(wid) or {}).get("cooldown_until")
            if not enabled.get(wid, True):
                why = (config().get("disabled_why") or {}).get(wid) or "turned off in routing.json"
                out[wid].update(available=False, reason=why)
        save_json(WORKERS, out)
    return out


def auth_files(wid: str) -> list:
    """Files each CLI rewrites when you sign in or switch accounts. Only their times are read, never their content."""
    h = Path.home()
    paths = {"claude": [h / ".claude" / ".credentials.json", h / ".claude.json"],
             "codex": [Path(codex_worker_home() or os.environ.get("CODEX_HOME") or h / ".codex") / "auth.json"],
             "gemini": [h / ".gemini" / "oauth_creds.json", h / ".gemini" / "google_accounts.json"]}[wid]
    if wid == "gemini":  # Antigravity keeps its sign-in in its own folder
        for d in (h / ".gemini" / "antigravity-cli", h / ".gemini" / "antigravity"):
            if d.is_dir():
                paths += [p for p in d.iterdir() if p.is_file() and p.suffix in (".json", ".db", "")][:20]
    return paths


def auth_stamp(wid: str) -> float:
    stamps = []
    for p in auth_files(wid):
        try:
            stamps.append(p.stat().st_mtime)
        except OSError:
            pass
    return max(stamps, default=0.0)


def wake_rested(data: dict) -> dict:
    """A resting worker comes back by itself when its account changed (you signed in again or switched accounts)."""
    woke = []
    for wid, w in data.items():
        if isinstance(w, dict) and cooling(w) and w.get("cooldown_auth") is not None \
                and auth_stamp(wid) > float(w["cooldown_auth"]) + 1:
            w.update(cooldown_until=None, reason="" if w.get("available", True) else w.get("reason", ""))
            woke.append(wid)
    if woke:
        with file_lock(WORKERS):
            fresh = load_json(WORKERS, {})
            for wid in woke:
                fresh.setdefault(wid, {}).update(cooldown_until=None, reason=data[wid]["reason"])
            save_json(WORKERS, fresh)
        for wid in woke:
            event("note", f"{LABELS[wid]} is signed in again (account changed): back in the team")
    return data


def reactivate(wid: str = "") -> list:
    """Clear the rest of one worker (or all): 'I switched the account, use it again'."""
    with file_lock(WORKERS):
        data = load_json(WORKERS, {})
        done = []
        for k, w in data.items():
            if isinstance(w, dict) and (not wid or k == wid):
                w.update(cooldown_until=None, reason="" if w.get("available", True) else w.get("reason", ""))
                done.append(k)
        save_json(WORKERS, data)
    for k in done:
        event("note", f"{LABELS.get(k, k)} reactivated by you")
    threading.Thread(target=probe, daemon=True).start()  # check sign-in again now (the CLIs may take a while)
    return done


def workers(max_age_min: int = 10) -> dict:
    data = wake_rested(load_json(WORKERS, {}))
    stamps = [w.get("checked") for w in data.values() if isinstance(w, dict)]
    fresh = stamps and all(stamps) and all(
        (dt.datetime.now() - dt.datetime.fromisoformat(s)).total_seconds() < max_age_min * 60 for s in stamps)
    # an AI that was off because it was signed out is checked again as soon as its sign-in files change
    resigned = any(isinstance(w, dict) and not w.get("available") and w.get("checked")
                   and auth_stamp(wid) > dt.datetime.fromisoformat(w["checked"]).timestamp()
                   for wid, w in data.items() if wid in WORKER_IDS)
    return data if fresh and len(data) == 3 and not resigned else probe()


def cooling(w: dict) -> bool:
    until = w.get("cooldown_until")
    return bool(until) and dt.datetime.fromisoformat(until) > dt.datetime.now()


def why_failed(raw: str) -> str:
    """One readable line for a worker that could not start: the error field of a JSON reply, else the last line.
    A quota / sign-in error near the end wins over trailing noise (Codex prints 'tokens used' after its error)."""
    tail = raw.strip().splitlines()[-40:]
    for line in reversed(tail):
        s = line.strip()
        # only real error lines (never the worker's own words, which may mention "rate limit")
        if s and QUOTA_RE.search(s) and (s.lower().startswith("error") or '"error"' in s or '"is_error": true' in s):
            return re.sub(r"^error:\s*", "", s, flags=re.I)[:300]
    for line in reversed(raw.strip().splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                d = json.loads(line)
                msg = d.get("error") or d.get("message") or d.get("result")
                if msg:
                    return str(msg if not isinstance(msg, dict) else msg.get("message", msg)).strip()
            except Exception:
                pass
        if line:
            return line
    return "could not start"


def cool_down(wid: str, why: str, job: str = "") -> None:
    mins = int(config().get("cooldown_minutes", 30))
    if SIGNED_OUT_RE.search(why):  # retrying will not help: rest until you sign in again (wake_rested sees it)
        mins = max(mins, 24 * 60)
        why = f"signed out, sign in again ({why})"
    reset =re.search(r"resets? in (?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?", why, re.I)  # the CLI says when quota returns
    if reset and (reset.group(1) or reset.group(2)):
        mins = max(mins, int(reset.group(1) or 0) * 60 + int(reset.group(2) or 0))
    # Codex says "try again at Dec 3rd, 2026 6:09 PM": rest until then instead of failing every 30 minutes
    at = re.search(r"try again at (\w{3})\w* (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}),? (\d{1,2}):(\d{2}) ?([AP]M)?", why,
                   re.I)
    if at:
        try:
            month = dt.datetime.strptime(at.group(1)[:3].title(), "%b").month
            hour = int(at.group(4)) % 12 + (12 if (at.group(6) or "").upper() == "PM" else 0) \
                if at.group(6) else int(at.group(4))
            when = dt.datetime(int(at.group(3)), month, int(at.group(2)), hour, int(at.group(5)))
            mins = max(mins, int((when - dt.datetime.now()).total_seconds() // 60) + 1)
        except ValueError:
            pass
    with file_lock(WORKERS):
        data = load_json(WORKERS, {})
        data.setdefault(wid, {})["cooldown_until"] = (dt.datetime.now() + dt.timedelta(minutes=mins)).isoformat(
            timespec="seconds")
        data[wid]["cooldown_auth"] = auth_stamp(wid)  # a newer sign-in than this ends the rest early
        data[wid]["reason"] = why[:160]
        save_json(WORKERS, data)
    until = (dt.datetime.now() + dt.timedelta(minutes=mins)).strftime("%H:%M" if mins < 1440 else "%d %b %H:%M")
    event("fallback", f"{LABELS[wid]} could not take it ({why[:100]}); resting until {until}, the job moves on", job)


def resolve_model(cand: dict, w: dict) -> str | None:
    """For agy, turn the candidate's regex list into a model the account really lists; else the literal model."""
    if cand.get("worker") == "gemini" and cand.get("via") == "agy":
        for pat in (cand.get("model") or "").split("|"):
            for m in w.get("models", []):
                if pat and re.search(pat, m, re.I):
                    return m
        return None
    return cand.get("model") or ""


EFFORTS = ("low", "medium", "high", "xhigh", "max")
TIER_UP = {"light": "medium", "medium": "heavy", "heavy": "heavy"}


def with_effort(c: dict, effort: str) -> dict:
    """Apply a job's --effort to one candidate, in the terms its CLI accepts."""
    if not effort:
        return c
    c = dict(c)
    if c["worker"] == "claude":
        c["effort"] = effort  # claude --effort takes all five levels
    elif c["worker"] == "codex":
        c["effort"] = {"xhigh": "high", "max": "high"}.get(effort, effort)  # codex: low / medium / high
    elif c.get("via") == "agy":  # Antigravity encodes the level in the model name: prefer <family>-<level>
        level = {"max": "xhigh"}.get(effort, effort)
        fams = []
        for pat in (c.get("model") or "").split("|"):
            fam = re.sub(r"-(low|medium|high|xhigh)\$?$", "", pat.rstrip("$"))
            if fam and fam not in fams:
                fams.append(fam)
        c["model"] = "|".join([f"{f}-{level}$" for f in fams] + [c.get("model") or ""])
    return c


def candidates(tier: str, kind: str = "", only: str = "", legacy_order=True) -> list[dict]:
    cfg = config()
    tiers = cfg.get("tiers", {})
    if tier not in tiers:
        raise SystemExit(f"unknown tier '{tier}'; use one of: {', '.join(tiers)}")
    cands = [dict(c) for c in tiers[tier]]
    pref = cfg.get("kinds", {}).get(kind) if kind else None
    if pref:
        cands.sort(key=lambda c: c["worker"] != pref)  # stable: keeps the tier order otherwise
    if only:
        # a forced worker outside this tier still gets a model from the routing table, never the CLI's default
        same = [dict(c) for t in tiers.values() for c in t if c["worker"] == only]
        cands = [c for c in cands if c["worker"] == only] or same[:1] or [{"worker": only, "model": ""}]
    if legacy_order and cfg.get("auto_route", True):
        weak = {r["worker"] for r in stats()["rows"] if r["runs"] >= 5 and r["rate"] < 0.5}
        cands.sort(key=lambda c: c["worker"] in weak)  # stable: proven workers keep their order
    return cands


def pick(tier: str, kind: str = "", only: str = "", skip: set | None = None, effort: str = "", legacy_order=True) -> list[dict]:
    """All runnable candidates, best first, each with a concrete model."""
    ws, out, over = workers(), [], None
    for c in (with_effort(c, effort) for c in candidates(tier, kind, only, legacy_order)):
        w = ws.get(c["worker"], {})
        if c["worker"] == "claude":  # Claude workers share the lead's quota: a daily cap (read only when needed)
            over = claude_over_budget() if over is None else over
            if over:
                continue
        if not w.get("available") or cooling(w) or (skip and c["worker"] in skip):
            continue
        if c["worker"] == "gemini" and c.get("via", "agy") != w.get("via"):
            continue  # this candidate needs the other Gemini backend
        model = resolve_model(c, w)
        if model is None:
            continue
        out.append({**c, "model": model, "missing_flags": w.get("missing_flags", [])})
    return out


# ------------------------------------------------------------------------------------------------------ commands
def build_cmd(c: dict, out_txt: Path, prompt: str, wd: Path) -> tuple[list[str], str | None]:
    """Return (argv, stdin_text). The prompt goes through stdin where the CLI allows it (no command-line limit)."""
    w = c["worker"]
    missing = c.get("missing_flags", [])
    if w == "claude":
        deny = [f"Bash(git {g}:*)" for g in GIT_WRITES] + ["Bash(gh pr:*)", "Bash(gh repo:*)", "Read(**/.env)",
                                                            "Read(**/.env.*)"]
        if c.get("subagents") == "off":
            deny += ["Agent", "Task"]  # Claude's subagent tool (named Task in older versions)
        # --no-session-persistence: a worker is never saved as a chat, so it never shows up in the user's chat list
        argv = [*binx("claude"), "-p", "--output-format", "stream-json", "--verbose",
                "--permission-mode", "bypassPermissions", "--disallowedTools", *deny]
        if "--no-session-persistence" not in missing:
            argv += ["--no-session-persistence"]
        if config().get("lean_workers", True):
            # --safe-mode: no CLAUDE.md, plugins, hooks, MCP servers or skills (measured 62.9k -> 38.9k input tokens);
            # --tools: only the tools a job needs (with it, 8.3k). Also keeps the user's plugins out of the worker.
            tools = "Read,Edit,Write,Bash,Grep,Glob" + (",Agent" if c.get("subagents") != "off" else "")
            if "--safe-mode" not in missing:
                argv += ["--safe-mode"]
            if "--tools" not in missing:
                argv += ["--tools", tools]
        if c.get("model"):
            argv += ["--model", c["model"]]
        if c.get("effort") and "--effort" not in missing:
            argv += ["--effort", c["effort"]]
        return argv, prompt
    if w == "codex":
        argv = [*binx("codex"), "exec", "-s", "workspace-write", "--skip-git-repo-check", "-o", str(out_txt)]
        if config().get("lean_workers", True):
            # no ~/.codex config or AGENTS.md files: measured 23.4k -> 5.4k tokens for the same small job
            if "--ignore-user-config" not in missing:
                argv += ["--ignore-user-config"]
            argv += ["-c", "project_doc_max_bytes=0"]
            sandbox = codex_windows_sandbox()
            if sandbox:  # the one user setting a lean Codex still needs to write files on Windows
                argv += ["-c", f"windows.sandbox={sandbox}"]
        if c.get("model"):
            argv += ["-m", c["model"]]
        if c.get("effort"):
            argv += ["-c", f"model_reasoning_effort={c['effort']}"]
        return argv + ["-"], prompt
    if c.get("via") == "agy":
        # agy takes the prompt only on the command line, which Windows cuts at 32,767 characters and .cmd shims
        # can mangle: the full prompt (worker rules included) goes in a file, the command line only points at it
        pf = out_txt.parent / "prompt.md"
        pf.write_text(prompt, encoding="utf-8")
        argv = [*binx("agy"), "-p", f"Read and follow the instructions in {pf.resolve()}", "--model", c["model"],
                "--dangerously-skip-permissions", "--settings", str(ROOT / "config" / "agy-settings.json"),
                "--output-format", "json", "--add-dir", str(wd), "--add-dir", str(pf.parent.resolve())]
        return argv, None
    argv = [*binx("gemini"), "-p", "Do the job described above.", "-o", "json", "--approval-mode", "auto_edit"]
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
    if c["worker"] == "claude":  # stream-json: the last {"type":"result"} line holds the answer and usage
        for line in reversed(raw.splitlines()):
            line = line.strip()
            if line.startswith("{") and '"result"' in line:
                try:
                    d = json.loads(line)
                except Exception:
                    continue
                if d.get("type") == "result" or "result" in d:
                    data = d
                    break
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
        if u.get("cache_read_input_tokens"):
            usage["cached"] = int(u["cache_read_input_tokens"])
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


def worker_env() -> dict:
    """The worker's environment, cut loose from the lead's chat and editor: without this a `claude -p` worker
    inherits the lead's session id and the editor's connection, joins the user's chat list and can collide with the
    lead's own conversation."""
    env = dict(os.environ)
    for k in list(env):
        if k == "CLAUDECODE" or k.startswith(("CLAUDE_CODE_", "CLAUDE_PID", "CLAUDE_AGENT_SDK", "CLAUDE_EFFORT",
                                              "VSCODE_IPC", "CODEX_SESSION", "CODEX_THREAD_ID", "TRIBATON_SESSION",
                                              "GEMINI_CLI_SESSION_ID", "ANTIGRAVITY_SESSION_ID")):
            env.pop(k)
    env.pop("ENABLE_IDE_INTEGRATION", None)
    if codex_worker_home():  # Codex workers use their own sign-in, never the editor extension's
        env["CODEX_HOME"] = codex_worker_home()
    return env


def codex_worker_home() -> str:
    """The workers' own Codex folder, once `tribaton codex-login` signed it in ("" = they share ~/.codex)."""
    return str(CODEX_WORKER_HOME) if (CODEX_WORKER_HOME / "auth.json").exists() else ""


def track_helpers(job: dict, c: dict, lines: list) -> None:
    """A Claude worker's subagents, from its stream: each started helper (what it does, its model) and when it ends.
    Saved on the job so the window can list them under the worker; costs no tokens."""
    helpers = job.setdefault("helpers", [])
    changed = False
    for raw_line in lines:
        try:
            d = json.loads(raw_line)
        except Exception:
            continue
        for part in (d.get("message") or {}).get("content") or []:
            if part.get("type") == "tool_use" and part.get("name") in ("Agent", "Task"):
                inp = part.get("input") or {}
                helpers.append({"id": part.get("id", ""), "text": str(inp.get("description") or "helper")[:80],
                                "model": inp.get("model") or c.get("subagent_model") or "", "done": False,
                                "started": now()})
                changed = True
            elif part.get("type") == "tool_result":
                for h in helpers:
                    if h["id"] and h["id"] == part.get("tool_use_id") and not h["done"]:
                        h.update(done=True, ended=now())
                        changed = True
    if changed:
        job["helpers"] = helpers[-20:]
        try:
            save_job(job)
        except Exception:
            pass


def codex_windows_sandbox() -> str:
    """The user's [windows] sandbox value from ~/.codex/config.toml ("" when unset or not on Windows)."""
    if not IS_WIN:
        return ""
    cfg = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"
    try:
        text = cfg.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    m = re.search(r"^\[windows\]\s*$(.*?)(?=^\[|\Z)", text, re.M | re.S)
    v = re.search(r'^\s*sandbox\s*=\s*"([\w-]+)"', m.group(1), re.M) if m else None
    return v.group(1) if v else ""


def worker_spoke(c: dict, raw: str, out_txt: Path) -> bool:
    """Did the worker give any answer of its own? Then it started fine, whatever its exit code."""
    if c["worker"] == "claude":
        return bool(re.search(r'"type"\s*:\s*"assistant"', raw))
    if c["worker"] == "codex":
        return (out_txt.exists() and bool(out_txt.read_text(encoding="utf-8", errors="replace").strip())) \
            or bool(re.search(r"^codex$", raw, re.M))
    m = re.search(r"\{.*\}\s*$", raw.strip(), re.S)
    try:
        data = json.loads(m.group(0)) if m else None
    except Exception:
        data = None
    return isinstance(data, dict) and bool(str(data.get("response") or "").strip())


def kill_tree(proc: subprocess.Popen) -> None:
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        proc.kill()


def git_head(wd: Path) -> str:
    if not use_git():
        return ""
    rc, txt = run_quick(["git", "-C", str(wd), "rev-parse", "HEAD"], 10)
    return txt.strip() if rc == 0 else ""


def job_path(jid: str) -> Path:
    return JOBS / jid / "job.json"


def load_job(jid: str) -> dict:
    if not re.fullmatch(r"[\w-]+", jid or ""):
        raise SystemExit("bad id")
    hits = [p for p in JOBS.glob(f"{jid}*")] if JOBS.exists() else []
    if len(hits) != 1:
        raise SystemExit(f"job '{jid}': {'not found' if not hits else 'ambiguous'}")
    return load_json(hits[0] / "job.json", {})


def save_job(job: dict) -> None:
    save_json(job_path(job["id"]), job)


def codex_start_turn(jid: str) -> None:
    """Start Codex copies a few seconds apart, across every process and editor window. All copies share one sign-in
    file. Two that start together may both renew the sign-in with the same one-time refresh token; the server then
    revokes it for everyone ("refresh token was revoked", seen when two jobs started in one second). One start at a
    time lets each copy read the sign-in the previous one renewed. Gap: `codex_start_gap_s` (0 turns it off)."""
    gap = float(config().get("codex_start_gap_s", 15) or 0)
    if gap <= 0:
        return
    stamp = HOME / "codex-start.json"
    with file_lock(stamp, timeout=gap * 25 + 60):  # waiting in line; a lock that never comes does not stop the job
        last = float((load_json(stamp, {}) or {}).get("t", 0) or 0)
        wait = last + gap - time.time()
        if 0 < wait <= gap:
            if wait > 2:
                event("note", f"Codex starts {int(wait)}s after the previous Codex start (shared sign-in)", jid)
            time.sleep(wait)
        save_json(stamp, {"t": time.time(), "job": jid})


def attempt(job: dict, c: dict, prompt: str, wd: Path, minutes: int) -> tuple[str, str]:
    """Run one candidate. Returns (status, raw output). status: done | failed | killed | nostart."""
    d = JOBS / job["id"]
    out_txt = d / "out.txt"
    argv, stdin_text = build_cmd(c, out_txt, prompt, wd)
    if not argv or not argv[0]:
        return "nostart", f"{c['worker']} binary not found"
    env = worker_env()
    env["TRIBATON_WORKER"] = job["id"]  # a worker that reads a lead adapter must not start jobs of its own
    if c["worker"] == "claude" and c.get("subagent_model"):
        env["CLAUDE_CODE_SUBAGENT_MODEL"] = c["subagent_model"]  # subagents run on a cheaper model than the worker
    kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if IS_WIN else {"start_new_session": True}
    if c["worker"] == "codex":
        codex_start_turn(job["id"])
    t0 = time.time()
    try:
        proc = subprocess.Popen(argv, cwd=str(wd), stdin=subprocess.PIPE if stdin_text else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, **kw)
    except OSError as exc:  # a broken install, not a quota: report it, never cool the worker down for it
        job["summary"] = f"{c['worker']} could not be started: {exc}"[:500]
        return "failed", str(exc)
    raw_path = d / "raw.txt"
    # earlier attempts of this job (another AI before a fallback) stay in raw.txt for the live view;
    # this attempt's result is read only from what it wrote itself
    raw_start = raw_path.stat().st_size if raw_path.exists() else 0
    try:  # whatever goes wrong below, the worker never outlives its runner
        job.update(pid=proc.pid)
        save_job(job)
        with raw_path.open("ab") as fh:  # stream the worker's output to disk so the window can show it live
            def pump():
                reader = getattr(proc.stdout, "read1", proc.stdout.read)
                tail = b""
                for chunk in iter(lambda: reader(4096), b""):
                    fh.write(chunk)
                    if c["worker"] == "claude" and (b'"Agent"' in tail + chunk or b'"Task"' in tail + chunk
                                                    or b'"tool_result"' in tail + chunk):
                        *lines, tail = (tail + chunk).split(b"\n")
                        track_helpers(job, c, lines)
                    else:
                        tail = (tail + chunk).rsplit(b"\n", 1)[-1][-65536:]
                    fh.flush()

            def feed():
                try:
                    proc.stdin.write(stdin_text.encode("utf-8"))
                    proc.stdin.close()
                except Exception:
                    pass

            threads = [threading.Thread(target=pump, daemon=True)]
            if stdin_text:
                threads.append(threading.Thread(target=feed, daemon=True))
            for t in threads:
                t.start()
            killed = False
            deadline = t0 + minutes * 60 + 90
            while proc.poll() is None:
                if time.time() > deadline or (d / "stop").exists():
                    kill_tree(proc)
                    killed = True
                    break
                time.sleep(0.5)
            proc.wait()
            threads[0].join(5)
    finally:
        if proc.poll() is None:
            kill_tree(proc)
    with raw_path.open("rb") as fh:
        fh.seek(raw_start)
        raw = fh.read().decode("utf-8", errors="replace")
    if killed:
        job["summary"] = "stopped by the user" if (d / "stop").exists() else "killed: time limit reached"
        return "killed", raw
    text, usage, ok = parse_output(c, raw, out_txt)
    spoke = worker_spoke(c, raw, out_txt)
    usage["total"] = usage.get("total") or usage.get("input", 0) + usage.get("output", 0)
    job["hops"][-1]["usage"] = usage
    for key, value in usage.items():
        job["tokens"][key] = job["tokens"].get(key, 0) + value
    job["summary"] = text.strip()[:1200]
    out_txt.write_text(text, encoding="utf-8")
    if proc.returncode == 0 and ok:
        return "done", raw
    # "could not start" (no quota, signed out) only when the worker said nothing of its own and its error line says
    # so; never search the whole output: a working worker may write "rate limit" in its code or its report
    quick = time.time() - t0 < 120
    if quick and not spoke and QUOTA_RE.search(why_failed(raw)):
        return "nostart", raw
    return "failed", raw


def edit_paths(brief: str) -> list:
    """Paths from the brief's `Edit:` line ("none" = read-only). Words like "only" are dropped."""
    m = re.search(r"^\s*Edit\s*:\s*(.+)$", brief, re.M | re.I)
    if not m or re.match(r"\s*none\b", m.group(1), re.I):
        return []
    out = []
    for part in re.split(r",|;|\band\b", re.split(r"\.\s", m.group(1) + " ")[0]):  # up to the sentence's end
        part = re.sub(r"\s*\([^)]*\)?\s*$", "", part.strip())  # "tribaton.py (whole file)"
        part = re.sub(r"^((only|files?|folders?|the)\s+)+|(\s+(only|files?|folders?))+$", "", part, flags=re.I)
        part = part.strip().rstrip(".").strip("`'\" ")
        if part:
            out.append(os.path.normcase(part.replace("\\", "/")).replace("\\", "/").rstrip("/"))
    return out


# ------------------------------------------------------------------------------------------------------- isolation
class JobError(Exception):
    pass


def git(wd: Path, *args: str, env: dict | None = None, required: bool = True) -> subprocess.CompletedProcess:
    ge = dict(os.environ)
    for k in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY",
              "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS",
              "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"):
        ge.pop(k, None)
    ge.update(GIT_OPTIONAL_LOCKS="0", LC_ALL="C", **(env or {}))
    try:
        p = subprocess.run(["git", "-c", "core.quotePath=false", *args], cwd=wd, env=ge, capture_output=True,
                           stdin=subprocess.DEVNULL, timeout=120)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise JobError(f"git {args[0]}: {exc}") from exc
    if p.returncode and required:
        raise JobError(f"git {args[0]}: {os.fsdecode(p.stderr).strip()}")
    return p


def git_names(raw: bytes) -> list:
    return [os.fsdecode(p) for p in raw.split(b"\0") if p]


def repo_lock(root: Path) -> Path:
    key = hashlib.sha256(os.fsencode(os.path.normcase(str(root)))).hexdigest()
    return HOME / "repo-locks" / key


def patch_path(job: dict, applied: bool = False) -> Path:
    return JOBS / job["id"] / ("applied.patch" if applied else "changes.patch")


def git_delta(wd: Path, base: str, *args: str, env: dict | None = None) -> bytes:
    return git(wd, "diff", "--cached", "--no-renames", "--no-ext-diff", "--no-textconv", *args, base,
               env=env).stdout


def start_isolation(job: dict, wd: Path) -> Path:
    """Give the worker its own detached worktree of the repository: a snapshot of the user's tracked changes plus
    copies of untracked files. The user's tree, index and branches are never touched. Returns the worker's folder."""
    if not shutil.which("git"):
        event("note", "git not found: no isolation", job["id"])
        return wd
    p = git(wd, "rev-parse", "--show-toplevel", required=False)
    if p.returncode:
        if b"not a git repository" not in p.stderr:
            raise JobError(os.fsdecode(p.stderr).strip())
        event("note", "not a git repo: no isolation", job["id"])
        return wd
    root = Path(os.fsdecode(p.stdout).rstrip("\r\n")).resolve()
    wt = WORKTREES.resolve() / job["id"]
    rel = wd.relative_to(root)
    ident = {f"GIT_{role}_{field}": value for role in ("AUTHOR", "COMMITTER")
             for field, value in (("NAME", "Tribaton"), ("EMAIL", "tribaton@localhost"))}
    with file_lock(repo_lock(root), timeout=120) as held:
        if not held:
            raise JobError("repository is busy; could not take a snapshot")
        d = job_path(job["id"]).parent
        with tempfile.TemporaryDirectory(dir=d) as scratch:
            index = Path(scratch) / "index"
            original = Path(os.fsdecode(git(root, "rev-parse", "--git-path", "index").stdout).rstrip("\r\n"))
            if (root / original).exists():
                shutil.copyfile(root / original, index)
            env = {**ident, "GIT_INDEX_FILE": str(index)}
            head = git(root, "rev-parse", "--verify", "HEAD", required=False)
            if head.returncode:
                # An unborn branch has no HEAD to give worktree add.
                git(root, "add", "-u", env=env)
                tree = git(root, "write-tree", env=env).stdout.decode().strip()
                base = git(root, "commit-tree", tree, "-m", "Tribaton snapshot", env=env).stdout.decode().strip()
            else:
                base = (git(root, "stash", "create", env=env).stdout or head.stdout).decode().strip()
        untracked = git_names(git(root, "ls-files", "--others", "--exclude-standard", "-z").stdout)
        wt.parent.mkdir(parents=True, exist_ok=True)
        isolation = {"mode": "worktree", "base": base, "path": str(wt), "root": str(root), "state": "pending",
                     "outside_edits": [], "readonly_wrote": False, "applied": None}
        job["isolation"] = isolation
        save_job(job)
        git(root, "-c", "core.hooksPath=" + os.devnull, "worktree", "add", "--detach", str(wt), base)
        state_dir = HOME.resolve()
        for name in untracked:
            src, dst = root / name, wt / name
            if src == state_dir or state_dir in src.parents or src.is_dir() and not src.is_symlink():
                continue  # Tribaton's own state, or a nested repository git lists as a folder
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst, follow_symlinks=False)
        git(wt, "-c", f"core.excludesFile={junk_excludes()}", "add", "-A")
        tree = git(wt, "write-tree").stdout.decode().strip()
        if tree != git(wt, "rev-parse", "HEAD^{tree}").stdout.decode().strip():
            # Keep the copied files in the baseline so only the worker's edits reach the patch.
            snapshot = git(wt, "commit-tree", tree, "-p", base, "-m", "Tribaton snapshot", env=ident)
            isolation["snapshot"] = snapshot.stdout.decode().strip()
            git(wt, "update-ref", "HEAD", isolation["snapshot"])
        (wt / rel).mkdir(parents=True, exist_ok=True)
        isolation["ready"] = True
        save_job(job)
    return wt / rel


def remove_worktree(job: dict) -> None:
    iso = job["isolation"]
    wt = WORKTREES.resolve() / job["id"]
    if Path(iso["path"]) != wt or wt.resolve() != wt or wt.parent != WORKTREES.resolve():
        raise JobError("unexpected worktree path")
    root = Path(iso["root"])
    if wt.exists():
        git(root, "worktree", "remove", "--force", str(wt))
    git(root, "worktree", "prune")


def discard_worktree(job: dict) -> None:
    try:
        remove_worktree(job)
    except JobError as exc:
        event("note", f"worktree cleanup deferred: {exc}", job["id"])


JUNK = ["__pycache__/", "*.py[cod]", ".pytest_cache/", ".mypy_cache/", ".ruff_cache/", ".tox/", ".coverage",
        "htmlcov/", "node_modules/.cache/", ".DS_Store", "Thumbs.db", "*.egg-info/"]


def junk_excludes() -> str:
    """A git exclude file with the cache/build patterns above (written once under ~/.tribaton)."""
    f = HOME / "junk-exclude"
    text = "\n".join(JUNK) + "\n"
    if not f.exists() or f.read_text(encoding="utf-8") != text:
        f.write_text(text, encoding="utf-8")
    return f.as_posix()


def collect_patch(job: dict) -> None:
    iso = job["isolation"]
    wt = Path(iso["path"])
    if not iso.get("ready"):
        iso["state"] = "discarded"
        return
    # caches and build output a worker makes by running tests never belong in the patch (they also read as
    # edits outside the job's scope and would hold every job back); the user's own .gitignore still applies too
    git(wt, "-c", f"core.excludesFile={junk_excludes()}", "add", "-A")
    base = iso.get("snapshot") or iso["base"]
    patch = git_delta(wt, base, "--binary", "--src-prefix=a/", "--dst-prefix=b/")
    changed = git_names(git_delta(wt, base, "--name-only", "-z"))
    # the brief's Edit paths, relative to the repository root (absolute ones too, when inside it)
    edits = []
    for path in job.get("edit") or []:
        full = os.path.normpath(os.path.join(job["workdir"], path))
        rel = os.path.relpath(full, iso["root"]) if os.path.splitdrive(full)[0].lower() == \
            os.path.splitdrive(iso["root"])[0].lower() else ".."
        if rel != ".." and not rel.startswith(".." + os.sep):
            edits.append(os.path.normcase(rel).replace("\\", "/"))
    outside = []
    if job.get("edit"):  # no Edit line at all: no scope to hold the worker to
        for name in changed:
            key = os.path.normcase(name).replace("\\", "/")
            if not any(p == "." or key == p or key.startswith(p + "/") or fnmatch.fnmatch(key, p) for p in edits):
                outside.append(name)
    f = patch_path(job)
    tmp = f.with_suffix(".tmp")
    tmp.write_bytes(patch)
    os.replace(tmp, f)
    job["changed"] = changed
    iso.update(state="waiting" if patch else "nothing to apply", outside_edits=outside,
               readonly_wrote=bool(changed and job.get("readonly")))


def apply_args(patch: Path, reverse: bool = False) -> list:
    return ["apply", "--whitespace=nowarn", *(["-R"] if reverse else []), str(patch)]


def resolve_patch(job: dict, root: Path, patch: Path, scratch: Path) -> Path:
    # A failed 3-way leaves conflicts in its index. Give it a separate copy of the affected files' entries.
    env = {"GIT_INDEX_FILE": str(scratch / "index"), "GIT_LITERAL_PATHSPECS": "1"}
    git(root, "read-tree", "--empty", env=env)
    names = [name for name in job["changed"] if os.path.lexists(root / name) and
             (not (root / name).is_dir() or (root / name).is_symlink())]
    if names:
        names_file = scratch / "paths"
        names_file.write_bytes(b"\0".join(map(os.fsencode, names)) + b"\0")
        git(root, "add", "-f", "--pathspec-from-file=" + str(names_file), "--pathspec-file-nul", env=env)
    tree = git(root, "write-tree", env=env).stdout.decode().strip()
    git(root, "apply", "--cached", "--3way", "--whitespace=nowarn", str(patch), env=env)
    merged = scratch / "merged.patch"
    merged.write_bytes(git_delta(root, tree, "--binary", "--src-prefix=a/", "--dst-prefix=b/", env=env))
    return merged


def change_tree(job: dict, reverse: bool = False) -> None:
    iso = job.get("isolation") or {}
    state = iso.get("state")
    if state == ("reverted" if reverse else "applied") or (not reverse and state == "nothing to apply"):
        return
    if state not in (("applied",) if reverse else ("waiting", "conflict")):
        raise JobError(f"no patch to {'revert' if reverse else 'apply'} ({state or 'not isolated'})")
    root = Path(iso["root"])
    patch = patch_path(job, reverse)
    applied = patch_path(job, True)
    with file_lock(repo_lock(root), timeout=120) as held:
        if not held:
            raise JobError("repository is busy; retry the patch action")
        with tempfile.TemporaryDirectory(dir=patch.parent) as path:
            try:
                if not reverse:
                    check = git(root, "apply", "--check", "--whitespace=nowarn", str(patch), required=False)
                    if check.returncode:
                        patch = resolve_patch(job, root, patch, Path(path))
                    applied.write_bytes(patch.read_bytes())
                    patch = applied
                if patch.stat().st_size:
                    args = apply_args(patch, reverse)
                    git(root, args[0], "--check", *args[1:])
                    git(root, *args)
            except (JobError, OSError) as exc:
                if not reverse:
                    iso["state"] = "conflict"
                iso["error"] = str(exc)[:500]
                save_job(job)
                event("note", f"patch {'revert' if reverse else 'apply'} failed: {exc}", job["id"])
                raise JobError(str(exc)) from exc
            iso.pop("error", None)
            iso["state"] = "reverted" if reverse else "applied"
            iso["reverted" if reverse else "applied"] = now()
            save_job(job)
    discard_worktree(job)
    event("note", f"patch {iso['state']}", job["id"])


def patch_action(jid: str, action: str, note: str = "") -> dict:
    j = load_job(jid)
    with file_lock(job_path(j["id"]), timeout=120) as held:
        if not held:
            raise JobError("job is busy; retry the patch action")
        job = reap(load_json(job_path(j["id"]), {}))
        if job.get("status") not in FINAL:
            raise JobError("job has not finished")
        iso = job.get("isolation") or {}
        if iso.get("state") in ("pending", "error") and iso.get("ready") and Path(iso["path"]).is_dir():
            collect_patch(job)  # its runner stopped before saving the changes: save them now
            save_job(job)
        if action in ("apply", "revert"):
            change_tree(job, reverse=action == "revert")
        else:
            accept = action == "accept"
            if accept and iso.get("state") in ("waiting", "conflict"):
                change_tree(job)
            elif accept and iso.get("state") in ("reverted", "discarded", "pending"):
                raise JobError(f"cannot accept a {iso['state']} patch")
            elif not accept and iso.get("state") == "applied":
                change_tree(job, reverse=True)
            elif not accept and iso.get("state") in ("waiting", "conflict"):
                iso["state"] = "discarded"
                save_job(job)
                discard_worktree(job)
            set_verdict(job, accept, note)
        return job


def cmd_patch(a) -> int:
    try:
        job = patch_action(a.id, a.cmd)
    except JobError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    print(job["isolation"]["state"])
    return 0


def cmd_diff(a) -> int:
    job = load_job(a.id)
    patch = patch_path(job)
    if not patch.is_file():
        print("no patch saved")
        return 1
    if not patch.stat().st_size:
        print("nothing to apply")
        return 0
    try:
        print(git(patch.parent, "apply", "--stat", str(patch)).stdout.decode("utf-8", errors="replace").rstrip())
    except JobError as exc:
        print(f"(no stat: {exc})")
    with patch.open("rb") as f:
        data = f.read(24001)
    print(data[:24000].decode("utf-8", errors="replace").rstrip())
    if len(data) > 24000:
        print(f"... full patch: {patch}")
    return 0


def check_cmd(brief: str) -> str:
    """The automatic check: the first backticked command on the brief's `Done when:` line ("" when none)."""
    m = re.search(r"^\s*Done when\s*:(.*)$", brief, re.M | re.I)
    c = re.search(r"`([^`\n]+)`", m.group(1)) if m else None
    return c.group(1).strip() if c else ""


def run_check(cmd: str, cwd: Path) -> dict:
    """Run the check in the worker's folder (10 min at most). Keeps the last 1500 characters of its output."""
    kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if IS_WIN else {"start_new_session": True}
    try:
        proc = subprocess.Popen(cmd, shell=True, cwd=str(cwd), env=worker_env(), stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **kw)
    except OSError as exc:
        return {"cmd": cmd, "rc": None, "tail": str(exc)[-1500:], "passed": False}
    try:
        out, _ = proc.communicate(timeout=600)
        rc = proc.returncode
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        out, rc = (proc.communicate()[0] or b"") + b"\n(check timed out after 10 min)", None
    tail = (out or b"").decode("utf-8", errors="replace")[-1500:]
    return {"cmd": cmd, "rc": rc, "tail": tail, "passed": rc == 0}


def check_job(job: dict, cmd: str, wd: Path) -> dict:
    """The automatic check. In a worktree the worker's files are staged first and whatever the check itself
    leaves behind (caches, build output) is removed after it, so it never reaches the patch."""
    iso = job.get("isolation") or {}
    wt = Path(iso["path"]) if iso.get("ready") else None
    if wt:
        git(wt, "-c", f"core.excludesFile={junk_excludes()}", "add", "-A")
    chk = run_check(cmd, wd)
    if wt:
        git(wt, "checkout-index", "-a", "-f")
        git(wt, "clean", "-fdq")
    return chk


def finish_isolation(job: dict, status: str) -> None:
    """After the worker, whatever its status: save the patch, then apply it to the user's tree when it is safe."""
    iso = job["isolation"]
    try:
        collect_patch(job)
    except (JobError, OSError) as exc:  # the worktree stays, so nothing is lost
        iso.update(state="error", error=str(exc)[:500])
        save_job(job)
        event("note", f"could not save the job's changes ({exc}); they stay in {iso['path']}", job["id"])
        return
    save_job(job)
    if iso["state"] in ("nothing to apply", "discarded"):
        discard_worktree(job)
        return
    chk = job.get("check")
    if status != "done":
        why = f"the job {status}"
    elif chk and not chk.get("passed"):
        why = "its check failed"
    elif iso["outside_edits"]:
        why = "it edited files outside its Edit paths: " + ", ".join(iso["outside_edits"][:5])
    elif iso["readonly_wrote"]:
        why = "a read-only job (Edit: none) wrote files"
    elif not job.get("edit") and not (chk and chk.get("passed")):
        # no Edit line means no scope to check against: only a passing check may let it in by itself
        why = "its brief has no Edit line and no passing check"
    elif config().get("apply", "auto") != "auto":
        why = "apply is manual"
    else:
        why = ""
    if why:
        iso["why"] = why
        save_job(job)
        event("note", f"changes wait for the lead: {why} (tribaton diff / apply {job['id']})", job["id"])
        return
    try:
        change_tree(job)
    except JobError:
        pass  # change_tree saved the conflict; the user's tree is untouched


def overlaps(a: list, b: list) -> list:
    """Paths two jobs would both edit: equal, or one inside the other's folder."""
    return [x for x in a for y in b if x == y or x.startswith(y + "/") or y.startswith(x + "/")]


def lock_file(workdir: str, path: str) -> Path:
    return LOCKS / (hashlib.sha1(f"{workdir}\n{path}".encode("utf-8")).hexdigest() + ".lock")


def read_bytes(f: Path) -> bytes:
    try:
        return f.read_bytes()
    except OSError:
        return b""


def lock_holder(f: Path) -> dict | None:
    """The live job holding a lock file, or None when the lock is free or left by a finished or dead job."""
    info = load_json(f, None)
    if not isinstance(info, dict) or not info.get("job"):
        try:  # an empty file is a lock being written right now: treat it as held for a moment
            return {"id": "?"} if time.time() - f.stat().st_mtime < 5 else None
        except OSError:
            return None
    j = load_json(job_path(info["job"]), None)
    if not isinstance(j, dict) or reap(j).get("status") in FINAL:
        return None
    return j


def claim_edits(job: dict) -> dict | None:
    """Claim this job's Edit paths atomically (one lock file per path), so two jobs never edit one file.
    Returns None when all are held (release_edits frees them), or the live job holding one (then none are held)."""
    mine, wd = job.get("edit") or [], job.get("workdir", "")
    if not mine:
        return None
    LOCKS.mkdir(parents=True, exist_ok=True)
    body = json.dumps({"job": job["id"], "workdir": wd, "paths": mine}).encode("utf-8")
    for path in mine:
        f = lock_file(wd, path)
        for _ in range(3):
            try:
                fd = os.open(str(f), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            except FileExistsError:
                seen = read_bytes(f)
                other = lock_holder(f)
                if other and other.get("id") == job["id"]:
                    break  # already ours (a second pass after a fallback)
                if other:
                    release_edits(job["id"])
                    return other
                if read_bytes(f) == seen:  # free or stale, and nobody took it over meanwhile: take it
                    try:
                        f.unlink()
                    except OSError:
                        pass
                continue
            with os.fdopen(fd, "wb") as fh:
                fh.write(body)
            break
        else:
            release_edits(job["id"])
            return {"id": "?", "name": "another job", "edit": [path]}
    # a path inside another job's folder (or around it) has its own lock file: the older job keeps both
    for f in LOCKS.glob("*.lock"):
        info = load_json(f, None)
        if not isinstance(info, dict) or info.get("job") in (None, job["id"]) or info.get("workdir") != wd:
            continue
        if overlaps(mine, info.get("paths") or []) and info["job"] < job["id"]:
            other = lock_holder(f)
            if other:
                release_edits(job["id"])
                return other
    return None


def release_edits(jid: str) -> None:
    if not LOCKS.exists():
        return
    for f in LOCKS.glob("*.lock"):
        if (load_json(f, None) or {}).get("job") == jid:
            try:
                f.unlink()
            except OSError:
                pass


def running_on(worker: str, except_id: str = "") -> int:
    return sum(1 for j in all_jobs() if j.get("status") == "running" and j.get("worker") == worker
               and j.get("id") != except_id)


def find_earlier_try(job: dict, brief: str) -> str:
    """The newest unsuccessful job of the same chat this one repeats: same name without a -r2 / -retry / -v2 suffix,
    or the very same brief. Lets the window draw 'failed -> tried again' even when the lead started a new job."""
    base = re.sub(r"(-(r|retry|try|v)\d*)+$", "", job["name"], flags=re.I)
    for j in all_jobs(400):
        if j.get("id") == job["id"] or j.get("session") != job.get("session"):
            continue
        # only an earlier job can be the one retried (times are to the second: the same second still counts, since
        # only jobs that already ended unsuccessfully are candidates)
        if (j.get("created") or "") > (job.get("created") or "9999"):
            continue
        if j.get("status") not in ("failed", "killed", "rejected"):
            continue
        same_name = re.sub(r"(-(r|retry|try|v)\d*)+$", "", j.get("name", ""), flags=re.I) == base and j["name"] != job["name"]
        same_brief = False
        if not same_name:
            try:
                same_brief = (JOBS / j["id"] / "brief.md").read_text(encoding="utf-8").strip() == brief.strip()
            except OSError:
                pass
        if same_name or same_brief:
            return j["id"]
    return ""


def new_id() -> str:
    return f"{dt.datetime.now():%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}"


def job_succeeded(job: dict) -> bool:
    """Final acceptance is authoritative. An unverified run with a failed check is not usable."""
    return job.get("status") == "verified" or (
        job.get("status") == "done" and (job.get("check") or {}).get("passed") is not False)


def cmd_run(a) -> int:
    """Run a job; whatever goes wrong, the job never stays 'queued' or 'running' with no runner behind it."""
    try:
        return run_job(a)
    except BaseException as exc:
        jid = getattr(a, "_owned_job", None)
        if jid and job_path(jid).exists():
            job = load_json(job_path(jid), {})
            if job.get("status") in ("queued", "running"):
                job.update(status="failed", ended=now(), summary=f"runner error: {exc!r}"[:500])
                save_job(job)
                event("end", f"failed: runner error {type(exc).__name__}", jid)
        raise
    finally:
        if getattr(a, "_owned_job", None):
            release_edits(a._owned_job)
            with contextlib.suppress(OSError, ValueError):
                settings()  # drain pending switches even when the dashboard is closed


def assess_job(a, job, wd, brief, options):
    return opt.assess(brief, job["kind"], job["edit"], job["readonly"], options, wd,
                      bool(check_cmd(brief)), len(job["after"]), a.scope)


def cmd_plan(a):
    wd = Path(a.workdir or os.getcwd()).resolve()
    brief = Path(a.brief).read_text(encoding="utf-8") if a.brief else a.text
    st = settings()
    sid = session_key(a.session or current_session()["id"])
    options = chat_options(st, sid, wd, a.profile)
    job = dict(kind=a.kind or "", edit=edit_paths(brief), readonly=bool(re.search(r"^\s*Edit\s*:\s*none\b", brief, re.M | re.I)),
               after=[x for x in (a.after or "").split(",") if x])
    decision = assess_job(a, job, wd, brief, options)
    # A preview must never start or probe a worker.
    choices = candidates(decision["tier"], job["kind"], a.worker or "", legacy_order=False)
    decision["candidates"] = [{k: c.get(k) for k in ("worker", "model", "effort")}
                              for c in (with_effort(c, a.effort or "") for c in choices)]
    decision.update(settings_version=st["version"], session=sid, chat_revision=chat_state(st, sid)["revision"])
    print(json.dumps(decision, ensure_ascii=False))
    return 0


def admit(a, job, wd, brief, cfg):
    """Persist the snapshot and the queued job atomically with respect to settings changes."""
    with settings_transaction() as raw:
        st = effective_settings(raw)
        options = chat_options(st, job["session"], wd, a.profile)
        jid = job["id"]
        # Two runners can have passed their initial ID check before reaching the admission lock.
        if job_path(jid).exists():
            raise ValueError("duplicate job id")
        (JOBS / jid).mkdir(parents=True, exist_ok=True)
        a._owned_job = jid
        (JOBS / jid / "brief.md").write_text(brief, encoding="utf-8")
        job.update(chat_revision=chat_state(st, job["session"])["revision"], requested_effort=a.effort,
                   requested_profile=a.profile, requested_scope=a.scope, requested_minutes=a.minutes)
        auto = a.tier == "auto"
        job.update(settings_version=st["version"], policy=options, worker_limits=st["workers"], auto=auto)
        if auto:
            job["assessment"] = assess_job(a, job, wd, brief, options)
            a.tier = job["assessment"]["tier"]
            job["route"] = ", ".join(job["assessment"]["reasons"])
        tier_min = (cfg.get("tier_minutes") or {}).get(a.tier)
        minutes = max(1, min(int(a.minutes or tier_min or cfg.get("default_minutes", 20)), int(cfg.get("max_minutes", 60))))
        job.update(tier=a.tier, minutes=minutes)
        if auto and not (a.worker or a.group or a.after or a.retry_of or a.effort):
            if options["duplicates"] and job["readonly"] and job["kind"] in ("bulk", "docs", "research"):
                job["fingerprint"] = opt.fingerprint(job, brief)
                for other in all_jobs():
                    if (other.get("status") in ("running", "queued") and other.get("policy") == options
                            and other.get("fingerprint") == job["fingerprint"]):
                        # Never treat a running job as a successful answer.
                        job.update(status="failed", ended=now(), duplicate_of=other["id"],
                                   summary=f"identical read-only job in progress: {other['id']}")
                        save_job(job)
                        event("note", job["summary"], job["id"])
                        print(json.dumps(dict(id=job["id"], status="failed", duplicate_of=other["id"])))
                        return 1
        save_job(job)
    return None


def run_job(a) -> int:
    if os.environ.get("TRIBATON_WORKER") and not os.environ.get("TRIBATON_ALLOW_NESTED"):
        raise SystemExit(f"this is a tribaton worker (job {os.environ['TRIBATON_WORKER']}): workers do the job "
                         "themselves and never start tribaton jobs")
    cfg = config()
    brief = Path(a.brief).read_text(encoding="utf-8") if a.brief else a.text
    if not brief:
        raise SystemExit("give --brief FILE or --text '...'")
    wd = Path(a.workdir or os.getcwd()).resolve()
    jid = a.id or new_id()
    if not re.fullmatch(r"[\w-]+", jid) or job_path(jid).exists():
        a.id = None
        raise ValueError("invalid or duplicate job id")
    a.id = jid
    job = {"id": jid, "name": a.name, "project": a.project or project_name(str(wd)) or wd.name, "tier": a.tier, "kind": a.kind or "",
           "worker": "", "model": "", "status": "queued", "after": [x for x in (a.after or "").split(",") if x], "group": a.group or "",
           "retry_of": a.retry_of or "", "edit": edit_paths(brief),
           "readonly": bool(re.search(r"^\s*Edit\s*:\s*none\b", brief, re.M | re.I)),
           "created": now(), "started": None, "ended": None, "seconds": 0,
           "tokens": {"input": 0, "output": 0, "total": 0}, "summary": "", "workdir": str(wd), "tries": [],
           "runner_pid": os.getpid()}
    sess = current_session()
    if a.session:
        sess.update(id=session_key(a.session), scope="chat")
    job.update(session=sess["id"], session_lead=sess["lead"], session_app=sess["app"], session_scope=sess["scope"])
    if not job["retry_of"]:  # the lead re-issued a failed job by hand ("x-r2", "x-retry" or the same brief): link them
        job["retry_of"] = find_earlier_try(job, brief)
        if job["retry_of"]:
            event("note", f"new try of {job['retry_of']}", jid)
    outcome = admit(a, job, wd, brief, cfg)
    if outcome is not None:
        return outcome
    options, minutes = job["policy"], job["minutes"]
    if job["auto"]:
        brief = opt.instructions(brief, job["kind"], options)
        event("note", f"auto: {a.tier} ({job['route']}) / {options['profile']} / v{job['settings_version']}", jid)
    size = {"light": "small", "medium": "normal", "heavy": "big"}.get(a.tier, a.tier)
    event("note", f"new {size} job{' (' + a.kind + ')' if a.kind else ''}, waiting for an AI", jid)
    for dep in job["after"]:  # wait for the jobs this one builds on (they may not exist yet if started together)
        t_wait = time.time()
        while True:
            hits = list(JOBS.glob(f"{dep}*/job.json")) if re.fullmatch(r"[\w-]+", dep) else []
            dj = reap(load_json(hits[0], {}) or {}) if len(hits) == 1 else {}
            st = dj.get("status")
            iso_state = (dj.get("isolation") or {}).get("state")
            if st in FINAL and iso_state in ("reverted", "discarded"):
                st = iso_state  # its changes never reached the user's tree: nothing to build on
            if st in FINAL:
                if st not in ("done", "verified") or not job_succeeded(dj):  # building on a failed job would waste a worker
                    why = f"dependency {dj.get('name') or dep} did not succeed ({st})"
                    job.update(status="failed", ended=now(), summary=why)
                    save_job(job)
                    event("end", f"failed: {why}", jid)
                    return 1
                if iso_state in (None, "applied", "nothing to apply"):
                    break
                # an isolated parent whose patch is not applied yet: build on it only once its changes are in
                if job.get("waiting_parent") != dj.get("id"):
                    job["waiting_parent"] = dj.get("id")
                    save_job(job)
                    event("note", f"waiting for the lead to apply {dj.get('name') or dep} "
                                  f"(tribaton apply {dj.get('id')})", jid)
            if st is None and time.time() - t_wait > 120:
                job.update(status="failed", ended=now(), summary=f"dependency {dep} not found")
                save_job(job)
                event("end", f"failed: dependency {dep} not found", jid)
                return 1
            if (JOBS / jid / "stop").exists():
                break
            time.sleep(2)
    rules = (ROOT / "rules" / "WORKER_RULES.md").read_text(encoding="utf-8")
    prompt = f"{rules}\n- {{{{SUBAGENTS}}}}\n\n## Your job (hard limit {minutes} min; wrap up at 80%)\n\n{brief}"
    job.pop("waiting_parent", None)
    tried: set[str] = set()
    head0 = git_head(wd)
    before = git_changes(wd)
    status, raw = "failed", ""  # raw: the last worker output, for the failure reason
    check = check_cmd(brief)
    run_wd, isolating, fixing, budget_seen = wd, None, False, False
    while True:
        if (JOBS / jid / "stop").exists():
            status = "killed"
            job["summary"] = "stopped by the user before it started"
            break
        other = claim_edits(job)
        if other:  # same files as a live job: wait for it, so two workers never edit one file
            if job.get("waiting_for") != other.get("id"):
                job["waiting_for"] = other.get("id")
                save_job(job)
                busy = overlaps(job["edit"], other.get("edit") or []) or job["edit"]
                event("note", f"waits: {other.get('name', 'another job')} is editing {', '.join(busy)[:80]}", jid)
            time.sleep(2)
            continue
        job.pop("waiting_for", None)
        if isolating is None:  # once, when the Edit paths are ours: the worker gets its own copy of the repository
            isolating = use_git() and bool(cfg.get("isolate", True))  # worktrees need git: off unless use_git
            if isolating:
                try:
                    run_wd = start_isolation(job, wd)
                except (JobError, OSError) as exc:
                    status = "failed"
                    job["summary"] = f"could not give the job its own worktree: {exc}"[:500]
                    event("end", "failed: could not set up its own copy of the repository", jid)
                    break
                head0, before = git_head(run_wd), git_changes(run_wd)
        cands = pick(a.tier, a.kind or "", a.worker or "", tried, a.effort or "", legacy_order=not job["auto"])
        if not budget_seen:  # say once why Claude is left out today
            budget_seen = True
            if any(c["worker"] == "claude" for c in candidates(a.tier, a.kind or "", a.worker or "", legacy_order=False)) \
                    and claude_over_budget():
                event("note", CLAUDE_BUDGET_REASON, jid)
                job["claude_budget_hit"] = True
        if job["auto"] and options["escalate"] and not cands and not a.worker and a.tier == "light":
            a.tier = job["tier"] = "medium"
            event("fallback", "no light worker available, trying medium", jid)
            cands = pick(a.tier, a.kind or "", "", tried, a.effort or "", legacy_order=False)
        if (job["auto"] and options["routing"] and options["learning"] and not a.worker and not a.effort
                and not tried and a.tier != "heavy"):
            cands = opt.rank(cands, all_jobs(), job)
        st = job["worker_limits"]
        free = [c for c in cands if running_on(c["worker"], jid) < st[c["worker"]]["max_parallel"]]
        if cands and not free:  # every fitting worker is at its parallel limit: wait for a slot
            time.sleep(2)
            continue
        # Only Claude is free but a cheaper AI is just busy (not out of quota): wait for it a while instead of
        # paying Claude prices (a heavy job once fell to Opus for 937k tokens while Gemini was busy for 4 minutes).
        busy_cheaper = [c for c in cands if c not in free and c["worker"] != "claude"]
        limit = float(cfg.get("wait_for_cheaper_min", 10)) * 60
        if free and free[0]["worker"] == "claude" and busy_cheaper and not a.worker:
            waited = time.time() - job.setdefault("_wait_t", time.time())
            if waited < limit:
                if not job.get("waiting_cheaper"):
                    job["waiting_cheaper"] = True
                    save_job(job)
                    event("note", f"waiting for {LABELS[busy_cheaper[0]['worker']]} (busy) instead of Claude, "
                                  f"up to {int(limit // 60)} min", jid)
                time.sleep(3)
                continue
        job.pop("_wait_t", None)
        cands = free
        if not cands and fixing:  # nobody left to fix the failed check: the job keeps its result, unapplied
            status = "done"
            event("note", "no other AI is free to fix the failed check; the result waits for the lead", jid)
            break
        if not cands:
            status = "failed"
            if job.get("claude_budget_hit"):
                job["summary"] = f"{CLAUDE_BUDGET_REASON}; no Gemini or Codex was free"
            reason = (f"requested worker unavailable: {a.worker}" if a.worker else
                      "no worker available (all missing, signed out, or cooling down)")
            job["summary"] = job["summary"] or reason
            event("end", reason, jid)
            break
        c = dict(cands[0], **{k: st[cands[0]["worker"]][k] for k in ("subagents", "max_subagents")})
        if job["auto"]:
            c = opt.team_limits(c, options, a.tier)
        c.setdefault("subagent_model", "")
        # pick() can take a while: take the slot, then check no other job took it meanwhile (both back off then)
        job.update(worker=c["worker"], status="running")
        save_job(job)
        if running_on(c["worker"], jid) >= st[c["worker"]]["max_parallel"]:
            job.update(worker="", status="queued")
            save_job(job)
            time.sleep(random.uniform(1, 3))
            continue
        tried.add(c["worker"])
        job.update(subagents=c["subagents"], max_subagents=c["max_subagents"], effort=c.get("effort", ""),
                   subagent_model=c.get("subagent_model", ""))
        job.update(worker=c["worker"], model=c.get("model") or "default", status="running", started=now())
        job["tries"].append(f"{c['worker']}:{job['model']}")
        hop = {"worker": c["worker"], "model": job["model"], "effort": c.get("effort", ""),
               "subagent_model": c.get("subagent_model", "") if c.get("subagents") != "off" else "",
               "started": now(), "ended": None, "outcome": "running", "note": ""}
        job.setdefault("hops", []).append(hop)
        save_job(job)
        event("start", f"{LABELS[c['worker']]} started ({job['model']}"
                       f"{', effort ' + c['effort'] if c.get('effort') else ''}, {minutes} min limit)", jid)
        t0 = time.time()
        hop["tier"] = a.tier
        hop["usage"] = {}
        status, raw = attempt(job, c, prompt.replace("{{SUBAGENTS}}", subagent_text(c)), run_wd, minutes)
        hop["seconds"] = int(time.time() - t0)
        job["seconds"] += hop["seconds"]
        hop["ended"] = now()
        if status == "nostart":
            why = why_failed(raw)
            hop.update(outcome="no quota" if QUOTA_RE.search(why) else "failed", note=why[:200])
            save_job(job)
            cool_down(c["worker"], why, jid)
            continue
        hop["outcome"] = {"done": "done", "failed": "failed"}.get(status, "stopped" if (JOBS / jid / "stop").exists()
                                                                   else "time limit")
        # Half-done work: the worker ran out of quota (or time) in the middle of the job. Hand it to the next AI
        # with a note of what is already done, so nothing is redone and nothing is lost. At most 2 hand-overs.
        why = why_failed(raw)
        mid_quota = status == "failed" and QUOTA_RE.search(why)
        if (mid_quota or hop["outcome"] == "time limit") and job.setdefault("handoffs", 0) < 2:
            job["handoffs"] += 1
            if mid_quota:
                hop.update(outcome="no quota", note=why[:200])
                cool_down(c["worker"], why, jid)
            done_files = sorted(git_changes(run_wd) - before)[:40]
            steps = opt.handoff([s for s in log_text(jid, 0)["text"].splitlines() if s],
                                job["auto"] and options["compact"])
            prompt += (f"\n\n## Continue an unfinished job\n{LABELS[c['worker']]} started this job and stopped "
                       f"({'out of quota' if mid_quota else 'time limit'}). Do not redo finished parts: check them "
                       f"and continue.\nFiles it already changed: {', '.join(done_files) or 'none'}\n"
                       f"Its last steps:\n" + "\n".join(f"- {s}" for s in steps))
            event("fallback", f"{LABELS[c['worker']]} stopped mid-job ({'quota' if mid_quota else 'time limit'}); "
                              f"handing the rest to the next AI with what is already done", jid)
            save_job(job)
            continue
        if status == "done" and check:  # the automatic check from the brief's `Done when:` line
            try:
                job["check"] = check_job(job, check, run_wd)
            except JobError as exc:
                job["check"] = {"cmd": check, "rc": None, "tail": str(exc)[-1500:], "passed": False}
            chk = job["check"]
            event("note", f"check {'passed' if chk['passed'] else 'failed'}: {check} (rc {chk['rc']})", jid)
            if not chk["passed"] and not a.group and cfg.get("fix_on_fail", True) and job.setdefault("handoffs", 0) < 2:
                job["handoffs"] += 1
                hop["outcome"] = "check failed"
                if job["auto"] and options["escalate"] and a.tier != "heavy":
                    a.tier = job["tier"] = TIER_UP[a.tier]
                    # A stronger model from the same provider can fix the check if no other provider is available.
                    if not pick(a.tier, a.kind or "", "", tried, a.effort or "", legacy_order=False):
                        tried.discard(c["worker"])
                    event("fallback", f"failed check, escalating to {a.tier}", jid)
                fixing, a.worker = True, ""  # the next AI (or tier) fixes it, in the same folder
                prompt += f"\n\nYour result failed this check: {check} -> {chk['tail'].strip()}. Fix it."
                event("fallback", f"check failed on {LABELS[c['worker']]}; the next AI fixes it", jid)
                save_job(job)
                continue
            save_job(job)
        break
    head1 = git_head(run_wd)
    if head0 and head1 and head0 != head1:
        event("note", f"WARNING: git HEAD moved during the job (a worker committed?)", jid)
        job["warning"] = "git HEAD moved"
    if job.get("isolation"):  # save the patch; apply it when it is safe to
        finish_isolation(job, status)
    else:  # what this job changed: paths that became dirty during it (other jobs in the same folder may add noise)
        job["changed"] = sorted(git_changes(wd) - before)[:200]
    if status in ("failed", "killed") and not plain(job.get("summary", "")).strip():
        # the worker left no report (it stopped on an error): keep the reason so nobody sees an empty failure
        job["summary"] = why_failed(raw) or f"{status} without a report"
    chk = job.get("check") or {}
    if status == "done" and chk.get("passed") and not (job.get("isolation") or {}).get("state") in ("waiting", "conflict"):
        # its own Done-when check passed: verified without waiting for the lead (the lead can still reject it)
        status = "verified"
        job["verify_note"] = f"check passed: {chk.get('cmd', '')}"[:300]
    job.update(status=status, ended=now(), pid=None)
    save_job(job)
    t = job["tokens"]
    attempts = job.get("hops") or [{}]
    for hop in attempts:
        usage = hop.get("usage") or {}
        outcome = status if hop is attempts[-1] else hop.get("outcome", "failed")
        append_line(LEDGER, "\t".join(map(str, [hop.get("ended") or now(), job["project"], a.name,
                                                hop.get("worker", ""), hop.get("model", ""), outcome,
                                                hop.get("seconds", 0), usage.get("input", 0),
                                                usage.get("output", 0), usage.get("total", 0)])))
    words = {"done": "finished", "failed": "failed", "killed": "was stopped"}
    event("end", f"{words.get(status, status)} in {job['seconds']}s on {LABELS.get(job['worker'], '-')}", jid)
    print(json.dumps({"id": jid, "status": status, "worker": job["worker"], "model": job["model"],
                      "seconds": job["seconds"], "tokens": t, "out": str(JOBS / jid / "out.txt"),
                      "check": (job.get("check") or {}).get("passed"),
                      "patch": (job.get("isolation") or {}).get("state")}))
    return 0 if job_succeeded(job) else 1


def set_verdict(job: dict, ok: bool, note: str) -> None:
    job.update(status="verified" if ok else "rejected", verify_note=note)
    save_job(job)
    event("verify", f"{'accepted' if ok else 'rejected'}: {note[:160]}", job["id"])


def cmd_verify(a) -> int:
    job = load_job(a.id)
    if a.cmd:
        p = subprocess.run(a.cmd, shell=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           cwd=job.get("workdir"), timeout=600)
        ok = p.returncode == 0
        note = f"check `{a.cmd}` -> rc {p.returncode}: {((p.stdout or '') + (p.stderr or '')).strip()[-200:]}"
    else:
        ok, note = bool(a.accept), a.reject or "accepted by lead"
    if job.get("isolation") and not a.cmd:  # accept applies a waiting patch, reject reverts an applied one
        try:
            job = patch_action(job["id"], "accept" if ok else "reject", note)
        except JobError as exc:
            print(str(exc), file=sys.stderr)
            return 1
    else:
        set_verdict(job, ok, note)
    print(job["status"], "-", note + (f" (changes {job['isolation']['state']})" if job.get("isolation") else ""))
    return 0 if ok else 1


def spawn_run(name: str, tier: str, brief_file: Path, workdir: str, project: str, worker: str = "",
              kind: str = "", minutes: int = 0, group: str = "", retry_of: str = "", session: str = "",
              effort="", profile="", scope="") -> str:
    """Start `tribaton run` as a detached process; return its job id at once."""
    jid = new_id()
    argv = [sys.executable, str(Path(__file__).resolve()), "run", name, "--tier", tier, "--brief", str(brief_file),
            "--workdir", workdir, "--project", project, "--id", jid]
    for flag, val in (("--worker", worker), ("--kind", kind), ("--group", group), ("--retry-of", retry_of),
                      ("--session", session), ("--effort", effort), ("--profile", profile), ("--scope", scope)):
        if val:
            argv.append(f"{flag}={val}")
    if minutes:
        argv += ["--minutes", str(minutes)]
    kw = {"creationflags": 0x00000008 | 0x00000200} if IS_WIN else {"start_new_session": True}
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
    return jid


def stop_job(job: dict) -> None:
    (JOBS / job["id"] / "stop").write_text(now(), encoding="utf-8")  # the runner sees it within a second
    event("note", "stop requested", job["id"])


def retry_job(job: dict, worker: str = "", up: bool = False) -> str:
    brief = JOBS / job["id"] / "brief.md"
    tier = job.get("tier") or "medium"
    sid = job.get("session") or current_session()["id"]
    require_chat(settings(), sid)
    tier = TIER_UP[tier] if up else ("auto" if job.get("auto") else tier)
    jid = spawn_run(job["name"] + "-retry", tier, brief, job.get("workdir") or os.getcwd(),
                    job.get("project") or "", worker, job.get("kind", ""), job.get("requested_minutes", 0 if up else job.get("minutes", 0)), job.get("group", ""),
                    job["id"], sid, job.get("requested_effort"), job.get("requested_profile"), job.get("requested_scope"))
    event("note", f"retry of {job['id']}" + (f" on {LABELS.get(worker, worker)}" if worker else ""), jid)
    return jid


def cmd_race(a) -> int:
    """Same brief on several workers at once, for a second opinion. Racers share the workdir: read-only briefs only."""
    if not a.readonly:
        raise SystemExit("racers share the working directory: use a read-only brief (Edit: none) and pass --readonly")
    wd = Path(a.workdir or os.getcwd()).resolve()
    sid = session_key(a.session or current_session()["id"])
    require_chat(settings(), sid)
    racers = list(dict.fromkeys(w.strip() for w in a.workers.split(",") if w.strip()))
    if not racers or any(w not in WORKER_IDS for w in racers):
        raise ValueError("invalid race worker list")
    brief = Path(a.brief).read_text(encoding="utf-8")
    if edit_paths(brief) or not re.search(r"^\s*Edit\s*:\s*none\b", brief, re.M | re.I):
        raise ValueError("race needs an explicit Edit: none")
    group = f"race-{a.name}-{uuid.uuid4().hex[:3]}"
    ids = [spawn_run(f"{a.name}@{w}", a.tier, Path(a.brief).resolve(), str(wd), a.project or project_name(str(wd)) or wd.name, w,
                     a.kind or "", a.minutes or 0, group, session=sid) for w in racers]
    event("note", f"race {group}: {', '.join(ids)}")
    print(json.dumps({"group": group, "ids": ids}))
    return 0


def ledger_rows() -> list:
    rows = []
    if LEDGER.exists():
        for line in LEDGER.read_text(encoding="utf-8", errors="replace").splitlines():
            p = line.split("\t")
            if len(p) >= 10:
                rows.append({"t": p[0], "worker": p[3], "model": p[4], "status": p[5], "seconds": int(p[6] or 0),
                             "tokens": int(p[9] or 0) or int(p[7] or 0) + int(p[8] or 0)})
    return rows


def claude_budget() -> dict:
    """Today's recorded Claude worker tokens against `claude_daily_tokens` (0 = no cap)."""
    limit = int(config().get("claude_daily_tokens", 0) or 0)  # off unless the user sets a cap
    today = dt.date.today().isoformat()
    used = sum(r["tokens"] for r in ledger_rows() if r["worker"] == "claude" and r["t"].startswith(today))
    return {"used": used, "limit": limit}


def claude_over_budget() -> bool:
    b = claude_budget()
    return b["limit"] > 0 and b["used"] >= b["limit"]


def stats() -> dict:
    """Per worker and model: runs, success rate, average time and tokens; plus routing suggestions."""
    groups: dict = {}
    for r in ledger_rows():
        groups.setdefault((r["worker"] or "-", r["model"] or "-"), []).append(r)
    rows = []
    for (w, m), rs in sorted(groups.items()):
        if w == "-":  # jobs that never reached a worker: not a model to judge
            continue
        ok = sum(r["status"] in ("done", "verified") for r in rs)
        rows.append({"worker": w, "model": m, "runs": len(rs), "ok": ok, "rate": round(ok / len(rs), 2),
                     "avg_seconds": round(sum(r["seconds"] for r in rs) / len(rs)),
                     "avg_tokens": round(sum(r["tokens"] for r in rs) / len(rs))})
    tips = []
    for r in rows:
        if r["runs"] >= 3 and r["rate"] < 0.5:
            tips.append(f"{r['worker']} {r['model']}: {r['ok']}/{r['runs']} done - move it down in routing.json")
        elif r["runs"] >= 5 and r["rate"] >= 0.9 and r["worker"] != "claude":
            tips.append(f"{r['worker']} {r['model']}: {r['ok']}/{r['runs']} done, avg {r['avg_seconds']}s - "
                        f"reliable; consider it first for its tier")
    if not rows:
        tips.append("no runs yet - suggestions appear after a few jobs")
    return {"rows": rows, "suggestions": tips}


def cmd_stats(a) -> int:
    st = stats()
    if a.json:
        print(json.dumps(st, indent=1))
        return 0
    print(f"{'worker':7} {'model':28} {'runs':>4} {'ok%':>4} {'avg s':>6} {'avg tok':>8}")
    for r in st["rows"]:
        print(f"{r['worker']:7} {r['model'][:28]:28} {r['runs']:>4} {int(r['rate'] * 100):>4} {r['avg_seconds']:>6}"
              f" {r['avg_tokens']:>8}")
    for t in st["suggestions"]:
        print("* " + t)
    return 0


def log_text(jid: str, start: int) -> dict:
    """New output of a job since byte offset `start`, made readable (Claude's stream-json becomes plain lines)."""
    job = load_job(jid)
    raw = JOBS / job["id"] / "raw.txt"
    if not raw.exists():
        return {"text": "", "next": 0, "status": job.get("status")}
    size = raw.stat().st_size
    if start <= 0 and size > 64 * 1024:  # first look at a long log: start near the end, the newest part matters
        start = size - 64 * 1024
        skip_partial = True
    else:
        skip_partial = False
    with raw.open("rb") as fh:
        fh.seek(max(0, start))
        chunk = fh.read(256 * 1024)
    if skip_partial:  # drop the cut-off first line
        nl = chunk.find(b"\n") + 1
        start, chunk = start + nl, chunk[nl:]
    cut = chunk.rfind(b"\n") + 1 if job.get("status") == "running" else len(chunk)  # whole lines only
    chunk = chunk[:cut]
    lines = chunk.decode("utf-8", errors="replace").splitlines()
    out = codex_steps(lines) if job.get("worker") == "codex" else [readable(line) for line in lines]
    return {"text": "\n".join(x for x in out if x), "next": max(0, start) + cut, "status": job.get("status")}


def codex_steps(lines: list) -> list:
    """Codex prints blocks ('exec' + command, 'codex' + message, 'file update' + paths, 'thinking').
    Turn them into the same plain steps the other AIs show; everything else (command output) is dropped."""
    out, mode = [], ""
    for raw_line in lines:
        line = raw_line.strip()
        if line in ("exec", "codex", "thinking", "file update", "apply_patch", "apply patch"):
            mode = line
            if line == "thinking":
                out.append("Thinking")
            continue
        if not line:
            continue
        if mode == "exec":
            cmd = re.sub(r"\s+in\s+\S+$", "", line)  # "<command> in <dir>"
            out.append(tool_sentence("Bash", {"command": cmd}))
            mode = ""
        elif mode == "codex":
            out.append(line[:140])  # Codex's own message to the user, already plain words
            mode = ""
        elif mode in ("file update", "apply_patch", "apply patch"):
            m = re.match(r"^(?:[MAD]\s+|\*\*\* (?:Update|Add|Delete) File:\s*)(.+)$", line)
            if m:
                out.append(f"Editing {Path(m.group(1).strip()).name}")
            else:
                mode = ""
        elif line.startswith("tokens used"):
            out.append("Finished")
    return [x for i, x in enumerate(out) if i == 0 or x != out[i - 1]]  # no back-to-back repeats


def tool_sentence(name: str, inp: dict) -> str:
    """One plain line for a tool call: 'Reading calc.py', 'Running: python -m unittest'."""
    path = Path(str(inp.get("file_path") or inp.get("path") or inp.get("notebook_path") or "")).name
    verbs = {"Read": "Reading", "Write": "Writing", "Edit": "Editing", "MultiEdit": "Editing", "NotebookEdit": "Editing"}
    if name in verbs:
        return f"{verbs[name]} {path}".strip()
    if name == "Bash":
        # people read the command's purpose, not its code: Claude Code sends a short description with each command
        desc = " ".join(str(inp.get("description") or "").split())
        if desc:
            return desc[:120]
        cmd = str(inp.get("command", ""))
        words = {"test": "Running tests", "pytest": "Running tests", "unittest": "Running tests",
                 "tests": "Running tests", "build": "Building", "make": "Building", "cmake": "Building", "git": "Checking git",
                 "grep": "Searching the code", "rg": "Searching the code", "ls": "Looking at files",
                 "install": "Installing", "npm": "Running npm", "python": "Running a script"}
        for key, said in words.items():
            if re.search(rf"\b{key}\b", cmd):
                return said
        return "Running a command"
    if name in ("Grep", "Glob"):
        where = f" in {path}" if path else ""
        return f"Searching for {str(inp.get('pattern', ''))[:60]}{where}"
    if name in ("Agent", "Task"):
        return f"Starting a helper: {str(inp.get('description', ''))[:80]}"
    if name in ("WebFetch", "WebSearch"):
        return f"Looking up {str(inp.get('url') or inp.get('query') or '')[:80]}"
    return f"Using {name}"


def readable(line: str) -> str:
    s = line.strip()
    if not (s.startswith("{") and s.endswith("}")):
        return line.rstrip()
    try:
        d = json.loads(s)
    except Exception:
        return line.rstrip()
    kind = d.get("type")
    if kind == "assistant":
        parts = []
        for c in (d.get("message") or {}).get("content") or []:
            if c.get("type") == "text" and c.get("text"):
                parts.append(c["text"].strip())
            elif c.get("type") == "tool_use":
                parts.append(tool_sentence(c.get("name") or "", c.get("input") or {}))
        return "\n".join(parts)
    if kind == "result":
        return "Finished with an error" if d.get("is_error") else "Finished"
    if kind in ("system", "user", "rate_limit_event"):
        return ""
    return s[:200]


def plain(text: str) -> str:
    """A worker's markdown report as plain text for the window: no **bold**, __, # headings or > quotes."""
    text = re.sub(r"(\*\*|__)(.+?)\1", r"\2", text or "")
    return re.sub(r"^\s{0,3}(#{1,6}|>)\s*", "", text, flags=re.M)


_ALIVE: dict = {}  # pid -> (checked at, alive), so the window's polling does not ask the OS every second


def pid_alive(pid: int) -> bool:
    hit = _ALIVE.get(pid)
    if hit and time.time() - hit[0] < 5:
        return hit[1]
    if pid == os.getpid():
        alive = True
    elif IS_WIN:
        import ctypes
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            alive = k32.GetLastError() == 5  # access denied: it exists
        else:
            code = ctypes.c_ulong()
            alive = not k32.GetExitCodeProcess(h, ctypes.byref(code)) or code.value == 259  # STILL_ACTIVE
            k32.CloseHandle(h)
    else:
        try:
            os.kill(int(pid), 0)
            alive = True
        except ProcessLookupError:
            alive = False
        except OSError:  # no permission to signal it: it exists
            alive = True
    _ALIVE[pid] = (time.time(), alive)
    return alive


def reap(job: dict) -> dict:
    """A running or queued job whose runner is gone (its process ended, or it is far past its time limit) is saved
    as killed, so nothing waits for it forever. Returns the job as it now is."""
    if not isinstance(job, dict) or job.get("status") not in ("running", "queued") or not job.get("id"):
        return job
    dead = bool(job.get("runner_pid")) and not pid_alive(job["runner_pid"])
    if not dead and job.get("status") == "running" and job.get("started"):
        try:
            age = (dt.datetime.now() - dt.datetime.fromisoformat(job["started"])).total_seconds()
            dead = age > int(job.get("minutes") or 60) * 60 + 300
        except (TypeError, ValueError):
            pass
    if dead:
        job.update(status="killed", ended=job.get("ended") or now(), summary="runner stopped unexpectedly")
        try:
            save_job(job)
            event("end", "runner stopped unexpectedly", job["id"])
        except OSError:
            pass
    return job


def all_jobs(limit: int = 200, read_only=False) -> list[dict]:
    if not JOBS.exists():
        return []
    files = sorted(JOBS.glob("*/job.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    jobs = [load_json(p, None) for p in files]
    return [j if read_only else reap(j) for j in jobs if isinstance(j, dict) and j.get("id")]


def state() -> dict:
    ws = wake_rested(load_json(WORKERS, {}) or {})
    skip = ignored()
    jobs = [j for j in all_jobs() if j.get("session") not in skip]  # removed chats stay out of the window
    tok = {w: 0 for w in WORKER_IDS}
    for j in jobs:
        hops = j.get("hops") or []
        for part in hops if any("usage" in h for h in hops) else [j]:
            t = part.get("usage") or part.get("tokens") or {}
            if part.get("worker") in tok:
                tok[part["worker"]] += t.get("total") or (t.get("input", 0) + t.get("output", 0))
    ev = []
    if EVENTS.exists():
        lines = EVENTS.read_text(encoding="utf-8", errors="replace").splitlines()[-80:]
        ev = [json.loads(x) for x in reversed(lines) if x.strip()]
    wl = []
    for wid in WORKER_IDS:
        w = ws.get(wid) or {"available": False, "reason": "not probed yet - run `tribaton doctor`"}
        wl.append({"id": wid, "label": LABELS[wid], "available": bool(w.get("available")) and not cooling(w),
                   "reason": why_failed(w.get("reason", "")) if w.get("reason") else "", "models": w.get("models", [])[:12],
                   "cooldown_until": w.get("cooldown_until") if cooling(w) else None,
                   "missing_flags": w.get("missing_flags", [])})
    for j in jobs:
        j["summary"] = plain(j.get("summary", ""))
    st = settings()
    today = dt.date.today().isoformat()
    metrics = opt.metrics(jobs, today)
    if st["optimizer"]["daily_target"]:
        metrics["today"] = sum(r["tokens"] for r in ledger_rows() if r["t"].startswith(today))
    return {"now": now(), "lead": config().get("lead", {}), "workers": wl, "jobs": jobs, "events": ev,
            "metrics": metrics,
            "totals": totals(jobs, tok), "settings": st, "sessions": sessions(jobs), "version": VERSION}


def totals(jobs: list, tok: dict) -> dict:
    lead = config().get("lead", {}).get("name", "claude")
    today = dt.date.today().isoformat()
    final = [j for j in jobs if j.get("status") in FINAL]
    good = [j for j in final if j.get("status") in ("done", "verified")]
    return {"jobs": len(jobs), "tokens_by_worker": tok,
            "offloaded_tokens": sum(v for k, v in tok.items() if k != lead),  # work the lead's quota did not pay for
            "runs_today": sum(1 for j in jobs if (j.get("created") or "").startswith(today)),
            "success_rate": round(len(good) / len(final), 2) if final else None, "claude_budget": claude_budget()}


def cmd_status(a) -> int:
    s = state()
    if a.json:
        print(json.dumps(s, indent=1, ensure_ascii=False))
        return 0
    for w in s["workers"]:
        print(f"{w['label']:7} {'ok ' if w['available'] else 'off'} {w['reason']}")
    b = s["totals"]["claude_budget"]
    print(f"Claude worker tokens today: {b['used']:,} of {b['limit']:,}" if b["limit"] else
          f"Claude worker tokens today: {b['used']:,} (no daily cap)")
    for j in s["jobs"][: a.n]:
        t = j.get("tokens") or {}
        print(f"{j['id']}  {j['status']:9} {j.get('worker') or '-':6} {j.get('model', '')[:24]:24} "
              f"{j.get('seconds', 0):>5}s {t.get('total') or t.get('input', 0) + t.get('output', 0):>8}t  {j['name']}")
    return 0


def cmd_wait(a) -> int:
    """Block until the given jobs end (or --group, a race's group), then print one short line each.
    For jobs started detached (retry, race, a backgrounded run): run this in the background to be told when they end."""
    deadline = time.time() + a.timeout * 60
    while True:
        jobs = [j for j in all_jobs(400) if (a.group and j.get("group") == a.group)]
        for jid in a.ids:
            try:
                jobs.append(load_job(jid))
            except SystemExit as exc:
                print(f"{jid}: {exc}")
                return 2
        open_ = [j for j in jobs if j.get("status") not in FINAL]
        if not open_ or time.time() > deadline:
            break
        time.sleep(3)
    for j in jobs:
        hops = " -> ".join(f"{h['worker']} ({h['outcome']})" for h in j.get("hops", [])) or j.get("worker") or "-"
        line = (plain(j.get("summary", "")).strip().splitlines() or [""])[0][:140]
        print(f"{j['id']} {j['name']}: {j['status']} | {hops} | {line}")
    left = [j for j in jobs if j.get("status") not in FINAL]
    if left:
        print(f"still running after {a.timeout} min: {', '.join(j['name'] for j in left)}")
    return 0 if not left and all(job_succeeded(j) for j in jobs) else 1


def cmd_show(a) -> int:
    """Short by default (the lead pays for every line it reads); --json for the full record."""
    job = load_job(a.id)
    out = JOBS / job["id"] / "out.txt"
    report = out.read_text(encoding="utf-8", errors="replace").strip() if out.exists() else "(no report yet)"
    if a.json:
        print(json.dumps(job, indent=1, ensure_ascii=False))
        return 0
    t = job.get("tokens") or {}
    path = " -> ".join(f"{h['worker']} ({h['outcome']})" for h in job.get("hops", [])) or job.get("worker") or "-"
    print(f"{job['name']}: {job['status']} | {path} | {job.get('seconds', 0)}s | {t.get('total', 0)} tokens")
    if job.get("changed"):
        print("changed: " + ", ".join(job["changed"][:20]) + (" ..." if len(job["changed"]) > 20 else ""))
    if job.get("warning"):
        print("WARNING: " + job["warning"])
    chk = job.get("check")
    if chk:
        print(f"check: `{chk['cmd']}` -> {'passed' if chk['passed'] else 'FAILED'} (rc {chk['rc']})"
              + ("" if chk["passed"] else ": " + " ".join(chk.get("tail", "").split())[-200:]))
    iso = job.get("isolation")
    if iso:
        print(f"changes: {iso.get('state')}" + (f" - {iso['why']}" if iso.get("why") and iso.get("state") == "waiting"
                                                else "")
              + (f" (outside Edit: {', '.join(iso['outside_edits'][:5])})" if iso.get("outside_edits") else ""))
    print(report[-3000:])
    return 0


def cmd_pick(a) -> int:
    cands = pick(a.tier, a.kind or "", a.worker or "", effort=a.effort or "")
    if not cands:
        print("no worker available")
        return 1
    for i, c in enumerate(cands):
        print(("-> " if i == 0 else "   ") + f"{c['worker']:6} {c.get('via', ''):4} {c.get('model') or 'default'}"
              + (f" effort {c['effort']}" if c.get("effort") else "")
              + (f", subagents on {c['subagent_model']}" if c.get("subagent_model") else ""))
    return 0


def cmd_doctor(a) -> int:
    ws = probe()
    for wid, w in ws.items():
        extra = f" via {w.get('via')}" if w.get("via") else ""
        models = f" - {len(w.get('models', []))} models" if w.get("models") else ""
        print(f"{LABELS[wid]:7} {'OK ' if w['available'] else 'NO '}{extra}{models} {w['reason']}")
        for flag in w.get("missing_flags", []):
            print(f"  WARNING: {LABELS[wid]} CLI no longer lists {flag}"
                  + (" (left out of its command line)" if flag in OPTIONAL_FLAGS else " (required: worker is off)"))
    print(f"state: {HOME}")
    return 0


def cmd_modules(a):
    current = settings()
    patch = {}
    if a.directory:
        if not a.profile:
            raise ValueError("--directory needs --profile")
        projects = current["optimizer"]["projects"].copy()
        directory = os.path.normcase(str(Path(a.directory).resolve()))
        if a.profile == "inherit":
            projects.pop(directory, None)
        else:
            projects[directory] = a.profile
        patch["projects"] = projects
    elif a.profile:
        patch["profile"] = a.profile
    for item in a.enable or []:
        patch[item] = True
    for item in a.disable or []:
        if item in patch:
            raise ValueError("conflicting module flags")
        patch[item] = False
    if a.daily_target is not None:
        patch["daily_target"] = a.daily_target
    if patch and (a.cancel or a.activate or a.rollback):
        raise ValueError("send one change at a time")
    if a.force and not (patch or a.rollback):
        raise ValueError("use --activate to force the pending change")
    if patch or a.cancel or a.activate or a.rollback:
        action = "activate" if a.activate else "cancel" if a.cancel else "force" if a.force else "defer"
        current = change_settings(dict(action=action, optimizer=patch, rollback=a.rollback,
                                       revision=current["revision"], confirm=a.confirm))
    print(json.dumps(current, ensure_ascii=False, indent=2))
    return 0


def cmd_settings(a) -> int:
    if a.speed or a.worker:
        if (a.subagents or a.max_subagents is not None or a.parallel is not None) and not a.worker:
            raise SystemExit("--subagents, --max-subagents and --parallel need --worker")
        save_settings(a.speed, a.worker, subagents=a.subagents, max_subagents=a.max_subagents,
                      max_parallel=a.parallel)
    st = settings()
    if st["pending"]:
        print("Pending until current jobs finish:", st["pending"]["changes"])
    print(f"speed: {st['speed']}   (fast | normal | auto)")
    for wid, w in st["workers"].items():
        print(f"  {LABELS[wid]:7} subagents {w['subagents']:4} max {w['max_subagents']:<2} parallel jobs {w['max_parallel']}")
    return 0


def cmd_session(a) -> int:
    if a.title:
        s = name_session(" ".join(a.title))
        event("note", f"session named: {s['title']}")
    else:
        s = current_session()
        s["title"] = (load_json(SESSIONS, {}).get(s["id"]) or {}).get("title", "")
    print(json.dumps(s, ensure_ascii=False))
    return 0


def cmd_note(a) -> int:
    event("note", a.text, a.job or "")
    return 0


def cmd_step(a) -> int:
    """The lead says which phase its own work is in (plan, hand out, check, commit), so its chat is never a blank
    in the window. Once per phase, not per action: each call is one short line of the lead's tokens."""
    text = " ".join(a.text)[:140]
    sess = current_session()
    with file_lock(SESSIONS) as held:
        if not held:
            raise ValueError("session registry busy")
        data = load_json(SESSIONS, {})
        row = data.setdefault(sess["id"], {"title": Path.cwd().name, "lead": sess["lead"], "app": sess["app"],
                                           "cwd": str(Path.cwd()), "named": now()})
        row["scope"] = sess["scope"]
        row["step"], row["step_t"] = text, now()
        row["steps"] = (row.get("steps") or [])[-7:] + [{"t": row["step_t"], "text": text}]
        save_json(SESSIONS, data)
    append_line(EVENTS, json.dumps({"t": now(), "job": "", "kind": "lead", "text": text, "session": sess["id"]},
                                   ensure_ascii=False))
    return 0


LOOKUP_AGENTS = {"Explore", "Plan", "claude-code-guide", "statusline-setup", "web-fetch"}  # read-only, cheap


def should_redirect(d: dict, st=None) -> bool:
    """Redirect a lead's Claude subagent to Tribaton when: auto_delegate is on (settings.json, default off), the window
    server runs (`tribaton on`), it is not a read-only lookup agent, and the lead did not mark it 'context:'."""
    try:
        inp = d.get("tool_input") or {}
        st = st if st is not None else settings()
        sid = os.environ.get("TRIBATON_SESSION") or d.get("session_id") or current_session()["id"]
        if not st["auto_delegate"] or os.environ.get("TRIBATON_WORKER") or not chat_state(st, sid)["enabled"]:
            return False
        if str(inp.get("subagent_type") or "") in LOOKUP_AGENTS:
            return False
        if str(inp.get("description") or "").strip().lower().startswith("context:"):
            return False
        if not any(w.get("available") and not cooling(w) for k, w in load_json(WORKERS, {}).items()
                   if k in ("codex", "gemini") and isinstance(w, dict)):
            return False  # no Gemini or Codex free: let the lead use its own helper
        return ON_FLAG.exists()
    except Exception:
        return False  # never block the lead by mistake


EDIT_TOOLS = {"Edit", "MultiEdit", "Write", "NotebookEdit"}


def edit_target(d: dict) -> str:
    """The file an edit tool call changes, as an absolute, case-normalised path ("" when it names none)."""
    inp = d.get("tool_input") or {}
    p = str(inp.get("file_path") or inp.get("notebook_path") or "")
    if not p:
        return ""
    return os.path.normcase(os.path.normpath(os.path.join(str(d.get("cwd") or os.getcwd()), p)))


def edit_hold_s() -> float:
    return float(config().get("edit_hold_min", 5) or 0) * 60


def note_edit(path: str, sid: str) -> None:
    """Remember that this chat changed this file now (entries older than the hold time are dropped)."""
    hold = edit_hold_s()
    if hold <= 0:
        return
    with file_lock(EDITS, timeout=1.0) as held:
        if not held:
            return
        data, t = load_json(EDITS, {}), time.time()
        data = {k: v for k, v in data.items() if isinstance(v, dict) and t - float(v.get("t", 0)) < hold}
        row = data.get(path)
        if row and row.get("sid") == sid:
            row["t"] = t
        else:  # a new owner: earlier warnings were about the old one
            data[path] = {"sid": sid, "t": t, "warned": []}
        save_json(EDITS, data)


def edit_conflict(path: str, sid: str) -> str:
    """Why this chat should not change this file now, or "". Two cases:
    - a running Tribaton job holds the file (its Edit line): refused until the job ends;
    - another chat changed it in the last `edit_hold_min` minutes: refused once with a warning, so the lead re-reads
      the file and tells the user; a second try goes through (never a dead end)."""
    if not path:
        return ""
    for f in (LOCKS.glob("*.lock") if LOCKS.exists() else []):
        info = load_json(f, None)
        if not isinstance(info, dict) or not info.get("workdir"):
            continue
        try:
            rel = os.path.relpath(path, os.path.normcase(os.path.normpath(info["workdir"]))).replace("\\", "/")
        except ValueError:  # another drive
            continue
        if rel == ".." or rel.startswith("../"):
            continue
        paths = info.get("paths") or []
        if "." in paths or overlaps([rel], paths) or any(fnmatch.fnmatch(rel, p) for p in paths):
            j = lock_holder(f)
            if j and j.get("id") != "?":
                return (f"Tribaton job '{j.get('name', '')}' ({j['id']}) is editing {rel} right now. Do not change it "
                        f"until the job ends: wait with `tribaton wait {j['id']}`, or stop it with "
                        f"`tribaton stop {j['id']}`.")
    hold = edit_hold_s()
    if hold <= 0 or not sid:
        return ""
    with file_lock(EDITS, timeout=1.0) as held:
        if not held:
            return ""
        data = load_json(EDITS, {})
        row = data.get(path)
        if not isinstance(row, dict) or row.get("sid") == sid or time.time() - float(row.get("t", 0)) >= hold \
                or sid in row.get("warned", []):
            return ""
        row.setdefault("warned", []).append(sid)
        save_json(EDITS, data)
    other = load_json(SESSIONS, {}).get(row["sid"]) or {}
    who = " · ".join(x for x in (other.get("project", ""), other.get("title", "")) if x) or "another chat"
    mins = int((time.time() - float(row["t"])) // 60)
    when = f"{mins} min ago" if mins else "just now"
    return (f"Another chat ({who}) changed {os.path.basename(path)} {when} and may still be working on it. "
            f"Re-read the file before you change it and tell the user that both chats touch it. A second try goes "
            f"through; the file is free after {int(hold // 60)} min without changes.")


HOOK_TOOLS = {"Edit", "MultiEdit", "Write", "NotebookEdit", "Bash", "Agent", "Task", "WebFetch", "WebSearch"}


def cmd_hook(a) -> int:
    """Claude Code hook: the lead's own work shows up live in the window, with no AI tokens spent.
    Reads the hook's JSON on stdin; always exits 0 and prints nothing, so it can never disturb the chat.
    Only actions that change things are recorded (edits, commands, helpers); reads and searches are skipped, and a
    repeat of the same action within a minute only refreshes its time."""
    if os.environ.get("TRIBATON_WORKER"):
        return 0  # A worker already owns its claimed paths. Never redirect it to another worker.
    if not ON_FLAG.exists():  # Tribaton is off: touch nothing, cost nothing
        return 0
    try:
        # read bytes as UTF-8: the console code page would turn Turkish letters into "Ä±"
        d = json.loads(sys.stdin.buffer.read().decode("utf-8", errors="replace") or "{}")
        sid = os.environ.get("TRIBATON_SESSION") or d.get("session_id") or os.environ.get("CLAUDE_CODE_SESSION_ID")
        sid = session_key(sid) if sid else ""
        name = d.get("hook_event_name", "")
        if d.get("tool_name") in EDIT_TOOLS:
            path = edit_target(d)
            if name == "PreToolUse":  # the edit guard: only this check, nothing else is written
                why = edit_conflict(path, sid)
                if why:
                    sys.stderr.write(why + "\n")
                    return 2
                return 0
            if name == "PostToolUse" and path and sid:
                note_edit(path, sid)
        # Edit guards stay in effect even when this chat has paused delegation.
        controls = settings()
        if sid and not chat_state(controls, sid)["enabled"]:
            return 0
        if name == "PreToolUse" and d.get("tool_name") in ("Agent", "Task") and should_redirect(d, controls):
            # Auto-delegation: while Tribaton is on, a self-contained helper job goes to Gemini/Codex instead of
            # a Claude subagent. Exit code 2 blocks the tool call and hands this text back to the lead.
            session_arg = f" --session {sid}" if sid and re.fullmatch(r"[\w-]+", sid) else ""
            sys.stderr.write(
                "Tribaton is on: send this self-contained job to the worker AIs instead of a Claude subagent. "
                f"Write a brief file and run `tribaton run <name> --tier auto{session_arg} --brief <file>` in the "
                "background (several at once is fine), then check each with `tribaton show <id>`. Only if the job "
                "truly needs this conversation's context, start the subagent again with a description that begins "
                "with 'context:'.\n")
            return 2
        if not sid or sid in ignored():  # a chat removed from Tribaton is not tracked again
            return 0
        with file_lock(SESSIONS) as held:
            if not held:
                return 0  # never keep the chat waiting
            data = load_json(SESSIONS, {})
            cwd = str(d.get("cwd") or Path.cwd())
            row = data.setdefault(sid, {"title": "", "lead": "claude", "app": "VS Code" if os.environ.get("VSCODE_PID")
                                        else "terminal", "cwd": cwd, "named": now()})
            t = now()
            row["project"] = project_name(cwd) or row.get("project", "")
            if row.get("title_src") != "user":  # the chat's own name (as in the editor) beats the first prompt
                ct = chat_title(str(d.get("transcript_path") or ""))
                if ct:
                    row.update(title=ct, title_src="chat")
            if name == "UserPromptSubmit":
                # drop tagged context the editor adds (<ide_opened_file>...</ide_opened_file> etc.);
                # keep the user's words
                prompt = re.sub(r"<([\w-]+)[^>]*>.*?</\1>", " ", str(d.get("prompt", "")), flags=re.S)
                prompt = " ".join(prompt.split())
                if not prompt or prompt.startswith("<"):  # a helper's hand-back or a system notice, not a request
                    row.update(busy=True, doing="Reading a helper's report", doing_t=now())
                    save_json(SESSIONS, data)
                    return 0
                row["title"] = row.get("title") or (prompt[:48] + ("..." if len(prompt) > 48 else "")) or Path(cwd).name
                row.update(busy=True, task=prompt[:160], task_t=t, doing="Thinking about the request", doing_t=t)
            elif name == "Stop":
                row.update(busy=False, doing="Waiting for you", doing_t=t)
            elif name == "PreToolUse" and d.get("tool_name") in ("Agent", "Task"):
                # the lead starts one of its own Claude helpers (not a Tribaton job): show it while it works
                inp = d.get("tool_input") or {}
                helpers = row.setdefault("helpers", [])
                helpers.append({"text": str(inp.get("description") or "helper")[:80],
                                "model": str(inp.get("model") or ""), "started": t, "done": False})
                row["helpers"] = helpers[-30:]
                row.update(busy=True, doing=f"Starting a helper: {helpers[-1]['text']}", doing_t=t)
            elif name == "SubagentStop":
                for h in row.get("helpers", []):  # the oldest helper still open is the one that ended
                    if not h.get("done"):
                        h.update(done=True, ended=t)
                        break
            elif name == "PostToolUse" and d.get("tool_name") in HOOK_TOOLS:
                text = tool_sentence(d.get("tool_name", ""), d.get("tool_input") or {})
                if str(d.get("tool_input", {}).get("command", "")).lstrip().startswith(("tribaton", "python")) \
                        and "tribaton" in str(d.get("tool_input", {}).get("command", "")):
                    return 0  # Tribaton's own commands already show up as jobs and steps
                acts = row.setdefault("activity", [])
                if acts and acts[-1]["text"] == text:
                    acts[-1]["t"] = t
                    acts[-1]["n"] = acts[-1].get("n", 1) + 1
                else:
                    acts.append({"t": t, "text": text[:140]})
                row["activity"] = acts[-200:]  # enough to scrub back through the chat
                row.update(busy=True, doing=text[:140], doing_t=t)
            else:
                return 0
            save_json(SESSIONS, data)
    except Exception:
        pass  # a hook must never break the lead's chat
    return 0


def cmd_codex_login(a) -> int:
    """Give the Codex workers their own sign-in, apart from the one the Codex editor extension and your own `codex`
    use. Each sign-in renews by itself, so a worker can never sign an editor window out again."""
    cx = binx("codex")
    if not cx:
        print("codex CLI not found")
        return 1
    CODEX_WORKER_HOME.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, CODEX_HOME=str(CODEX_WORKER_HOME))
    if a.logout:
        rc = subprocess.call([*cx, "logout"], env=env)
        (CODEX_WORKER_HOME / "auth.json").unlink(missing_ok=True)
        print("Codex workers use the shared sign-in (~/.codex) again.")
        return rc
    print("Sign in for the Codex workers (the same ChatGPT account is fine: it gets its own session).")
    rc = subprocess.call([*cx, "login", *a.args], env=env)
    if rc == 0 and codex_worker_home():
        reactivate("codex")
        print(f"Done: Codex workers now sign in from {CODEX_WORKER_HOME}; your editor's sign-in is no longer touched.")
    return rc


def cmd_reset(a) -> int:
    done = reactivate(getattr(a, "worker", "") or "")
    print("reactivated: " + (", ".join(LABELS.get(w, w) for w in done) or "nothing to do"))
    return 0


# -------------------------------------------------------------------------------------------------------------- ui
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css",
        ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # quiet
        pass

    def send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def reply(self, data, code: int = 200) -> None:
        self.send(code, json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json")

    def host_ok(self) -> bool:
        """Only this machine's own names: a page whose host name was pointed at 127.0.0.1 (DNS rebinding) is refused."""
        port = self.server.server_address[1]
        return self.headers.get("Host", "") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def body(self) -> dict:
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if not isinstance(data, dict):
            raise ValueError("the body must be a JSON object")
        return data

    def do_GET(self):
        if not self.host_ok():
            return self.reply({"error": "bad Host header"}, 403)
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path == "/api/state":
                return self.reply(state())
            if u.path == "/api/stats":
                return self.reply(stats())
            if u.path == "/api/settings":
                return self.reply(settings())
            if u.path == "/api/log":
                return self.reply(log_text(q.get("id", ""), int(q.get("from", 0) or 0)))
        except (SystemExit, ValueError) as exc:
            return self.reply({"error": str(exc)}, 404)
        name = "index.html" if u.path in ("/", "") else u.path.lstrip("/")
        f = (ROOT / "ui" / name).resolve()
        if (ROOT / "ui").resolve() in f.parents and f.is_file():  # nothing outside ui/ is served
            return self.send(200, f.read_bytes(), MIME.get(f.suffix, "application/octet-stream"))
        self.send(404, b"not found", "text/plain")

    def do_POST(self):
        if not self.host_ok():
            return self.reply({"error": "bad Host header"}, 403)
        # A custom header cannot be sent cross-site without CORS, so other web pages cannot drive these actions.
        if self.headers.get("X-Tribaton") != "1":
            return self.reply({"error": "missing X-Tribaton header"}, 403)
        if self.path == "/api/clean":  # {"session": id} | {"days": N} | {"all": true}
            try:
                body = self.body()
                if not (body.get("session") or body.get("days") or body.get("all")):
                    return self.reply({"error": "say what to clean: session, days or all"}, 400)
                if body.get("session") and body.get("ignore"):  # remove from Tribaton and stop tracking it
                    ignore_session(str(body["session"]))
                return self.reply({"ok": True, **prune(float(body["days"]) if body.get("days") else None,
                                                       str(body.get("session") or ""), bool(body.get("all")))})
            except (ValueError, TypeError) as exc:
                return self.reply({"error": str(exc)}, 400)
        if self.path == "/api/shutdown":  # `tribaton ui --stop`
            self.reply({"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if self.path == "/api/chat":
            try:
                return self.reply(change_chat(self.body()))
            except (ValueError, TypeError) as exc:
                return self.reply({"error": str(exc)}, 409)
        if self.path == "/api/settings":
            try:
                return self.reply(change_settings(self.body()))
            except (ValueError, TypeError) as exc:
                return self.reply({"error": str(exc)}, 400)
        w = re.fullmatch(r"/api/worker/(claude|codex|gemini|all)/reactivate", self.path)
        if w:  # "I switched the account": end the rest now
            return self.reply({"ok": True, "reactivated": reactivate("" if w.group(1) == "all" else w.group(1))})
        m = re.fullmatch(r"/api/job/([\w-]+)/(stop|retry|verify|apply|revert)", self.path)
        if not m:
            return self.reply({"error": "unknown action"}, 404)
        try:
            body = self.body()
        except (ValueError, TypeError) as exc:
            return self.reply({"error": str(exc)}, 400)
        try:
            job = load_job(m.group(1))
        except SystemExit as exc:
            return self.reply({"error": str(exc)}, 404)
        act = m.group(2)
        if act == "stop":
            if job.get("status") != "running":
                return self.reply({"error": "job is not running"}, 409)
            stop_job(job)
            return self.reply({"ok": True})
        if act == "retry":
            worker = body.get("worker") or ""
            if worker and worker not in WORKER_IDS:
                return self.reply({"error": "unknown worker"}, 400)
            try:
                return self.reply({"ok": True, "id": retry_job(job, worker, bool(body.get("up")))})
            except ValueError as exc:
                return self.reply({"error": str(exc)}, 409)
        ok = bool(body.get("ok"))
        note = str(body.get("note") or ("accepted in the window" if ok else "rejected in the window"))[:500]
        if act in ("apply", "revert") or job.get("isolation"):
            try:
                job = patch_action(job["id"], act if act != "verify" else "accept" if ok else "reject", note)
            except JobError as exc:
                return self.reply({"error": str(exc)}, 409)
            return self.reply({"ok": True, "state": (job.get("isolation") or {}).get("state")})
        set_verdict(job, ok, note)
        return self.reply({"ok": True})


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def prune(days: float | None = None, session: str = "", everything: bool = False) -> dict:
    """Delete finished history so ~/.tribaton never grows without end. Running and queued jobs are never touched;
    the ledger (stats), settings and worker state are kept.
    days: finished jobs and idle chats older than this; session: one chat; everything: start tracking from now."""
    cutoff = (dt.datetime.now() - dt.timedelta(days=days)).isoformat(timespec="seconds") if days else None
    live = {"running", "queued"}
    removed_jobs, keep_sessions = 0, set()
    prune_worktrees()
    for f in list(JOBS.glob("*/job.json")) if JOBS.exists() else []:
        j = load_json(f, None)
        if not isinstance(j, dict) or "status" not in j:  # unreadable or half-written: never delete it
            continue
        j = reap(j)
        if j.get("status") in live:
            keep_sessions.add(j.get("session", ""))
            continue
        when = j.get("ended") or j.get("created") or ""
        if cutoff and not (everything or session) and (j.get("isolation") or {}).get("state") in ("waiting", "conflict"):
            continue  # unapplied work is never dropped by age; `clean --session/--all` still removes it
        if everything or (session and j.get("session") == session) or (cutoff and when < cutoff):
            shutil.rmtree(f.parent, ignore_errors=True)
            removed_jobs += 1
    gone = []
    with file_lock(SESSIONS):
        data = load_json(SESSIONS, {})
        for sid, row in list(data.items()):
            last = max(filter(None, [row.get("doing_t"), row.get("step_t"), row.get("named")]), default="")
            if sid in keep_sessions:
                continue
            if everything or sid == session or (cutoff and last < cutoff and not row.get("busy")):
                gone.append(sid)
                data.pop(sid)
        save_json(SESSIONS, data)
    if EVENTS.exists():  # keep the feed short: drop everything (or the removed chat's lines), cap at 2000 lines
        lines = [] if everything else EVENTS.read_text(encoding="utf-8", errors="replace").splitlines()
        if session:
            lines = [x for x in lines if f'"session": "{session}"' not in x]
        EVENTS.write_text("".join(x + "\n" for x in lines[-2000:]), encoding="utf-8")
    return {"jobs": removed_jobs, "chats": len(gone)}


def prune_worktrees() -> int:
    """Remove worktrees under wt/ whose job has ended (saving its patch first) or is gone; then `git worktree
    prune`. A running job's worktree is never touched."""
    if not WORKTREES.is_dir():
        return 0
    removed, roots = 0, set()
    for wt in WORKTREES.iterdir():
        f = job_path(wt.name)
        j = reap(load_json(f, None)) if f.exists() else None
        if isinstance(j, dict) and j.get("status") not in FINAL:
            continue
        iso = (j or {}).get("isolation") or {}
        try:
            if j and iso.get("path"):
                if iso.get("state") in ("pending", "error") and iso.get("ready"):
                    collect_patch(j)  # its runner died before saving the changes
                    save_job(j)
                remove_worktree(j)
                roots.add(iso["root"])
            else:  # no job left: find the repository from the worktree's .git file
                m = re.match(r"gitdir:\s*(.+)", (wt / ".git").read_text(encoding="utf-8", errors="replace"))
                shutil.rmtree(wt, ignore_errors=True)
                if m:
                    common = Path(m.group(1).strip()).parent.parent
                    subprocess.run(["git", "--git-dir", str(common), "worktree", "prune"], capture_output=True,
                                   stdin=subprocess.DEVNULL, timeout=60)
            removed += 1
        except (JobError, OSError, subprocess.SubprocessError) as exc:
            event("note", f"worktree {wt.name} kept: {exc}"[:300])
    for root in roots:
        git(Path(root), "worktree", "prune", required=False)
    return removed


def auto_prune() -> None:
    """Daily clean-up by `keep_days` in routing.json (default 14; 0 = keep everything)."""
    while True:
        days = float(config().get("keep_days", 14) or 0)
        if days > 0:
            try:
                prune(days=days)
            except Exception:
                pass
        for tmp in HOME.glob("*.tmp"):  # half-written state files left by a crash or a failed save
            try:
                if time.time() - tmp.stat().st_mtime > 3600:
                    tmp.unlink()
            except OSError:
                pass
        time.sleep(24 * 3600)


def cmd_clean(a) -> int:
    if a.unignore:
        ignore_session(a.unignore, False)
        print(f"{a.unignore} is tracked again")
        return 0
    if not (a.days or a.session or a.all):
        raise SystemExit("say what to clean: --days N, --session ID or --all")
    if a.ignore and a.session:
        ignore_session(a.session)
    r = prune(a.days, a.session or "", a.all)
    print(f"removed {r['jobs']} finished job(s) and {r['chats']} chat(s); running jobs and stats are kept")
    return 0


def cmd_serve(a) -> int:
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"tribaton dashboard on http://127.0.0.1:{a.port}")
    threading.Thread(target=lambda: (time.sleep(1), workers()), daemon=True).start()  # first probe
    threading.Thread(target=auto_prune, daemon=True).start()
    srv.serve_forever()
    return 0


def app_browser() -> str | None:
    """A Chromium browser for the small app window. `"browser"` in routing.json picks one ("chrome", "edge",
    "brave", a full path, or "default" for a normal tab in the system browser); otherwise Chrome-family first and
    Edge last, so Edge only opens when nothing else is installed."""
    choice = str(config().get("browser", "")).strip()
    if choice == "default":
        return None
    names = {"chrome": ["chrome", "google-chrome"], "edge": ["msedge", "microsoft-edge"], "brave": ["brave"],
             "chromium": ["chromium", "chromium-browser"]}
    win_paths = {"chrome": r"Google\Chrome\Application\chrome.exe", "edge": r"Microsoft\Edge\Application\msedge.exe",
                 "brave": r"BraveSoftware\Brave-Browser\Application\brave.exe"}
    order = ["chrome", "brave", "chromium", "edge"]
    if choice in names:
        order = [choice]
    elif choice:
        return choice if Path(choice).exists() else None
    cands = []
    for b in order:
        cands += names[b]
        if IS_WIN and b in win_paths:
            pf = [os.environ.get(k, "") for k in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")]
            cands += [str(Path(p) / win_paths[b]) for p in pf if p]
        if sys.platform == "darwin":
            mac = {"chrome": "Google Chrome", "edge": "Microsoft Edge", "brave": "Brave Browser"}.get(b)
            if mac:
                cands.append(f"/Applications/{mac}.app/Contents/MacOS/{mac}")
    for c in cands:
        p = which(c) or (c if Path(c).exists() else None)
        if p:
            return p
    return None


def cmd_on(a) -> int:
    """Start Tribaton: check the AIs, start the window server and print where it is. The window opens only with
    --open (or `tribaton ui`), so turning Tribaton on never pops a browser up."""
    ws = probe()
    a.stop, a.browser = False, a.browser
    a.no_window = not getattr(a, "open", False)
    cmd_ui(a)
    ON_FLAG.write_text(now(), encoding="utf-8")  # hooks start tracking and auto-delegating
    st = settings()
    print(f"Tribaton is ON  ->  http://127.0.0.1:{a.port}/")
    for wid, w in ws.items():
        print(f"  {LABELS[wid]:7} {'ready' if w['available'] else 'off  '} {'' if w['available'] else why_failed(w['reason'])[:90]}")
    print(f"  speed: {st['speed']}   stop with: tribaton off")
    return 0


def cmd_off(a) -> int:
    """Stop the window server. Running jobs finish on their own; `tribaton stop <id>` stops one."""
    running = [j for j in all_jobs() if j.get("status") == "running"]
    ON_FLAG.unlink(missing_ok=True)  # hooks go quiet at once
    a.stop = True
    cmd_ui(a)
    print("Tribaton is OFF" + (f" ({len(running)} job(s) still running; they finish on their own)" if running else ""))
    return 0


def server_version(port: int) -> str:
    """Version of the Tribaton server on this port ("" if it does not answer like one)."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/state", timeout=5) as r:
            return str(json.loads(r.read()).get("version", ""))
    except Exception:
        return ""


def cmd_ui(a) -> int:
    if a.stop:
        if not port_open(a.port):
            print("the window server is not running")
            return 0
        req = urllib.request.Request(f"http://127.0.0.1:{a.port}/api/shutdown", data=b"{}", method="POST",
                                     headers={"X-Tribaton": "1"})
        urllib.request.urlopen(req, timeout=5).read()
        print("window server stopped (running jobs are not affected)")
        return 0
    if port_open(a.port) and server_version(a.port) != VERSION:
        # a server left from an older Tribaton would feed the new window old data: replace it
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{a.port}/api/shutdown", data=b"{}", method="POST",
                                         headers={"X-Tribaton": "1"})
            urllib.request.urlopen(req, timeout=5).read()
            for _ in range(25):
                if not port_open(a.port):
                    break
                time.sleep(0.2)
        except Exception:
            print(f"an older window server holds port {a.port} and cannot be stopped from here; "
                  f"close it (or restart the computer) and run this again")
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
    if getattr(a, "settings", False):
        url += "?" + urlencode(dict(tab="settings", session=a.session or ""))
    if getattr(a, "no_window", False):
        print(url)
        return 0
    br = None if a.browser else app_browser()
    if br:
        # the browser's own profile: no separate profile folder (that one grew past 1 GB of browser cache)
        subprocess.Popen([br, f"--app={url}", f"--window-size={a.size.replace('x', ',')}"], stdout=subprocess.DEVNULL,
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
    chat = sub.add_parser("chat", help="control one chat without changing global settings")
    chat.add_argument("mode", nargs="?", choices=("on", "off", "inherit", "cancel", "activate") + opt.PROFILES)
    chat.add_argument("--session", help="exact chat id (default: caller)")
    chat.add_argument("--list", action="store_true", help="return editor session summaries")
    chat.add_argument("--request", action="store_true", help="read a versioned editor request as JSON on stdin")
    chat.add_argument("--force", action="store_true", help="apply immediately for future admissions")
    chat.add_argument("--confirm", action="store_true", help="required to force, activate or cancel")
    chat.add_argument("--default", choices=("on", "off"),
                      help="switch for chats that never set their own: on (all may delegate) or off (opt-in per chat)")
    chat.set_defaults(fn=cmd_chat)
    modules = sub.add_parser("modules", help="inspect or change optimizer settings; defer by default")
    modules.add_argument("--enable", action="append", choices=opt.FLAGS)
    modules.add_argument("--disable", action="append", choices=opt.FLAGS)
    modules.add_argument("--profile", choices=opt.PROFILES + ("inherit",))
    modules.add_argument("--directory", help="set or remove the profile for an exact project directory")
    modules.add_argument("--daily-target", type=int, help="alert threshold, 0 disables")
    mode = modules.add_mutually_exclusive_group()
    mode.add_argument("--cancel", action="store_true")
    mode.add_argument("--activate", action="store_true")
    mode.add_argument("--rollback", action="store_true")
    modules.add_argument("--force", action="store_true", help="apply to new jobs now")
    modules.add_argument("--confirm", action="store_true", help="required for force, activate and cancel")
    modules.set_defaults(fn=cmd_modules)
    plan = sub.add_parser("plan", help="preview workload and routing offline, without a worker")
    source = plan.add_mutually_exclusive_group(required=True)
    source.add_argument("--text")
    source.add_argument("--brief")
    plan.add_argument("--scope", choices=("narrow", "standard", "broad", "critical"))
    plan.add_argument("--profile", choices=opt.PROFILES)
    plan.add_argument("--workdir")
    plan.add_argument("--after")
    plan.add_argument("--session")
    plan.add_argument("--kind")
    plan.add_argument("--worker", choices=WORKER_IDS)
    plan.add_argument("--effort", choices=EFFORTS)
    plan.set_defaults(fn=cmd_plan)
    r = sub.add_parser("run", help="run one job on the best available worker (blocking; start it in background)")
    r.add_argument("name")
    r.add_argument("--tier", required=True, choices=["auto", "light", "medium", "heavy"])
    r.add_argument("--scope", choices=("narrow", "standard", "broad", "critical"))
    r.add_argument("--profile", choices=opt.PROFILES, help="override the project profile for one auto job")
    r.add_argument("--kind", help="code|test|research|docs|bulk|review|design (moves the preferred worker first)")
    r.add_argument("--worker", choices=WORKER_IDS, help="force one worker")
    g = r.add_mutually_exclusive_group()
    g.add_argument("--brief", help="brief file (Goal/Read/Edit/Do not/Done when/Report)")
    g.add_argument("--text", help="inline brief")
    r.add_argument("--effort", choices=EFFORTS, help="override the tier's thinking level for this job")
    r.add_argument("--minutes", type=int, help="time limit (default: the tier's, see tier_minutes)")
    r.add_argument("--workdir")
    r.add_argument("--project")
    r.add_argument("--after", help="comma-separated job ids to wait for")
    r.add_argument("--id", help=argparse.SUPPRESS)
    r.add_argument("--group", help=argparse.SUPPRESS)
    r.add_argument("--retry-of", help=argparse.SUPPRESS)
    r.add_argument("--session", help="lead chat id (default: detected from the lead CLI or editor window)")
    r.set_defaults(fn=cmd_run)
    rc = sub.add_parser("race", help="same read-only brief on several workers at once (second opinion)")
    rc.add_argument("name")
    rc.add_argument("--tier", required=True, choices=["light", "medium", "heavy"])
    rc.add_argument("--workers", default="gemini,claude", help="comma-separated, e.g. gemini,codex")
    rc.add_argument("--brief", required=True)
    rc.add_argument("--session")
    rc.add_argument("--readonly", action="store_true", help="confirm the brief changes no files")
    rc.add_argument("--kind")
    rc.add_argument("--minutes", type=int)
    rc.add_argument("--workdir")
    rc.add_argument("--project")
    rc.set_defaults(fn=cmd_race)
    rt = sub.add_parser("retry", help="run a finished job's brief again, on the same or another worker")
    rt.add_argument("id")
    rt.add_argument("--worker", choices=WORKER_IDS)
    rt.add_argument("--up", action="store_true", help="one tier heavier (light -> medium -> heavy)")
    rt.set_defaults(fn=lambda a: (print(retry_job(load_job(a.id), a.worker or "", a.up)), 0)[1])
    wt = sub.add_parser("wait", help="wait for jobs to end, then print one line each (run it in the background)")
    wt.add_argument("ids", nargs="*")
    wt.add_argument("--group", help="a race's group id")
    wt.add_argument("--timeout", type=float, default=60, help="minutes (default 60)")
    wt.set_defaults(fn=cmd_wait)
    stp = sub.add_parser("stop", help="stop a running job")
    stp.add_argument("id")
    stp.set_defaults(fn=lambda a: (stop_job(load_job(a.id)), print("stop requested"), 0)[2])
    st = sub.add_parser("stats", help="success rate, time and tokens per worker and model, with suggestions")
    st.add_argument("--json", action="store_true")
    st.set_defaults(fn=cmd_stats)
    v = sub.add_parser("verify", help="mark a job verified or rejected")
    v.add_argument("id")
    vg = v.add_mutually_exclusive_group(required=True)
    vg.add_argument("--cmd", help="check command; exit 0 = verified")
    vg.add_argument("--accept", action="store_true")
    vg.add_argument("--reject", metavar="REASON")
    v.set_defaults(fn=cmd_verify)
    for name, what in (("apply", "apply a job's waiting patch to your tree"),
                       ("revert", "take an applied patch back out (only when it reverses cleanly)")):
        pa = sub.add_parser(name, help=what)
        pa.add_argument("id")
        pa.set_defaults(fn=cmd_patch)
    df = sub.add_parser("diff", help="a job's patch: stat and the first part of it")
    df.add_argument("id")
    df.set_defaults(fn=cmd_diff)
    s = sub.add_parser("status", help="workers and recent jobs")
    s.add_argument("--json", action="store_true")
    s.add_argument("-n", type=int, default=15)
    s.set_defaults(fn=cmd_status)
    sh = sub.add_parser("show", help="one job's result in a few lines (--json for everything)")
    sh.add_argument("id")
    sh.add_argument("--json", action="store_true")
    sh.set_defaults(fn=cmd_show)
    p = sub.add_parser("pick", help="which worker would take this job (dry run)")
    p.add_argument("--tier", required=True, choices=["light", "medium", "heavy"])
    p.add_argument("--kind")
    p.add_argument("--worker", choices=WORKER_IDS)
    p.add_argument("--effort", choices=EFFORTS)
    p.set_defaults(fn=cmd_pick)
    sub.add_parser("doctor", help="probe the three CLIs").set_defaults(fn=cmd_doctor)
    ses = sub.add_parser("session", help="show this chat's session, or name it: tribaton session <title>")
    ses.add_argument("title", nargs="*")
    ses.set_defaults(fn=cmd_session)
    se = sub.add_parser("settings", help="speed mode and subagent use (show, or change with the flags)")
    se.add_argument("--speed", choices=list(SPEEDS), help="fast: many subagents | normal: one worker, none | auto")
    se.add_argument("--worker", choices=WORKER_IDS, help="change one worker's values")
    se.add_argument("--subagents", choices=SUBAGENT_MODES)
    se.add_argument("--max-subagents", type=int)
    se.add_argument("--parallel", type=int, help="tribaton jobs this worker may run at once")
    se.set_defaults(fn=cmd_settings)
    rs = sub.add_parser("reset", help="reactivate resting workers (after you switched accounts)")
    rs.add_argument("--worker", choices=WORKER_IDS, help="only this one")
    rs.set_defaults(fn=cmd_reset)
    cxl = sub.add_parser("codex-login", help="give the Codex workers their own sign-in (editor windows stay signed in)")
    cxl.add_argument("--logout", action="store_true", help="drop it; workers share ~/.codex again")
    cxl.add_argument("args", nargs=argparse.REMAINDER, help="passed to `codex login` (e.g. --device-auth)")
    cxl.set_defaults(fn=cmd_codex_login)
    cl = sub.add_parser("clean", help="delete finished history (running jobs and stats are kept)")
    cl.add_argument("--days", type=float, help="finished jobs and idle chats older than N days")
    cl.add_argument("--session", help="one chat and its finished jobs")
    cl.add_argument("--all", action="store_true", help="start tracking from now")
    cl.add_argument("--ignore", action="store_true", help="with --session: never track that chat again")
    cl.add_argument("--unignore", metavar="ID", help="track a removed chat again")
    cl.set_defaults(fn=cmd_clean)
    hk = sub.add_parser("hook", help=argparse.SUPPRESS)  # Claude Code hook entry (stdin JSON)
    hk.set_defaults(fn=cmd_hook)
    sp = sub.add_parser("step", help="the lead's current phase, shown on its chat: tribaton step planning wave 2")
    sp.add_argument("text", nargs="+")
    sp.set_defaults(fn=cmd_step)
    n = sub.add_parser("note", help="write a line to the live feed")
    n.add_argument("text")
    n.add_argument("--job")
    n.set_defaults(fn=cmd_note)
    helps = {"serve": "dashboard server", "ui": "open the small live window", "on": "start everything, print the address",
             "off": "stop the window server"}
    for name, fn in (("serve", cmd_serve), ("ui", cmd_ui), ("on", cmd_on), ("off", cmd_off)):
        u = sub.add_parser(name, help=helps[name])
        u.add_argument("--port", type=int, default=PORT)
        if name == "ui":
            u.add_argument("--settings", action="store_true", help="open Settings")
            u.add_argument("--session", help="focus this chat when opening Settings")
        if name in ("ui", "on", "off"):
            u.add_argument("--size", default="460x760")
            u.add_argument("--browser", action="store_true", help="normal browser tab instead of an app window")
            u.add_argument("--stop", action="store_true", help="stop the background window server")
            u.add_argument("--open", action="store_true", help="with `on`: also open the window")
            u.add_argument("--no-window", action="store_true", help="start the server only")
        u.set_defaults(fn=fn)
    for stream in (sys.stdout, sys.stderr):  # a Windows pipe uses the locale code page, which has no "✓"
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    a = ap.parse_args(argv)
    HOME.mkdir(parents=True, exist_ok=True)
    try:
        return a.fn(a)
    except ValueError as exc:
        raise SystemExit(str(exc))


if __name__ == "__main__":
    sys.exit(main())
