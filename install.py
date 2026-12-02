#!/usr/bin/env python3
"""Install tribaton for this user: the `tribaton` command on PATH and the lead adapter for each AI.

    python install.py                      # all three AIs
    python install.py --only claude,codex  # some of them
    python install.py --uninstall          # remove adapters and the PATH entry (state in ~/.tribaton is kept)
    python install.py --dry-run            # show what would change

Adapters (each is a thin pointer to docs/LEAD.md in this folder):
    Claude  -> ~/.claude/skills/tribaton/SKILL.md
    Codex   -> a marked block in ~/.codex/AGENTS.md
    Gemini  -> a marked block in ~/.gemini/GEMINI.md (read by Gemini CLI and Antigravity)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
H = Path.home()
BEGIN, END = "<!-- tribaton:begin -->", "<!-- tribaton:end -->"
TARGETS = {
    "claude": (ROOT / "adapters/claude/SKILL.md", H / ".claude/skills/tribaton/SKILL.md", False),
    "codex": (ROOT / "adapters/codex/AGENTS.md", H / ".codex/AGENTS.md", True),
    "gemini": (ROOT / "adapters/gemini/GEMINI.md", H / ".gemini/GEMINI.md", True),
}


def render(src: Path) -> str:
    return src.read_text(encoding="utf-8").replace("{{TRIBATON_ROOT}}", ROOT.as_posix())


def upsert_block(path: Path, block: str | None, dry: bool) -> str:
    """Insert, replace or (block=None) remove the marked tribaton block; the rest of the file is left alone."""
    old = path.read_text(encoding="utf-8") if path.exists() else ""
    if old.count(BEGIN) != old.count(END) or old.count(BEGIN) > 1:
        return f"skipped: {old.count(BEGIN)} begin and {old.count(END)} end tribaton markers; fix the file by hand"
    pat = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END) + r"\n?", re.S)
    if block is None:
        new = pat.sub("", old)
    elif pat.search(old):
        new = pat.sub(lambda _: block.rstrip("\n") + "\n", old)
    else:
        new = (old.rstrip("\n") + "\n\n" if old.strip() else "") + block.rstrip("\n") + "\n"
    if new == old:
        return "unchanged"
    if not dry:
        write_atomic(path, new)
    return "removed" if block is None else "written"


def write_atomic(path: Path, text: str) -> None:
    """Write a whole file or nothing: a crash halfway never leaves a cut-off file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tribaton-tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


CLI_NAMES = {"claude": ["claude"], "codex": ["codex"], "gemini": ["gemini", "agy"]}


def present(name: str) -> bool:
    """Is this AI installed here: its CLI on PATH, or its home folder (~/.claude, ~/.codex, ~/.gemini) exists?"""
    import shutil
    home = TARGETS[name][1]
    home = home.parents[2] if name == "claude" else home.parent  # ~/.claude, ~/.codex, ~/.gemini
    return any(shutil.which(c) for c in CLI_NAMES[name]) or home.exists()


def adapter(name: str, remove: bool, dry: bool) -> str:
    src, dst, is_block = TARGETS[name]
    if not remove and not present(name):
        return "skipped (not installed here)"
    if is_block:
        return upsert_block(dst, None if remove else render(src), dry)
    if remove:
        if dst.exists() and not dry:
            dst.unlink()
            dst.parent.rmdir() if not any(dst.parent.iterdir()) else None
        return "removed"
    text = render(src)
    if dst.exists() and dst.read_text(encoding="utf-8") == text:
        return "unchanged"
    if not dry:
        write_atomic(dst, text)
    return "written"


def path_entry(remove: bool, dry: bool) -> str:
    bindir = str(ROOT / "bin")
    if os.name == "nt":
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment", 0, winreg.KEY_ALL_ACCESS) as key:
            try:
                cur, kind = winreg.QueryValueEx(key, "Path")
            except FileNotFoundError:
                cur, kind = "", winreg.REG_EXPAND_SZ
            parts = [p for p in cur.split(";") if p]
            has = any(os.path.normcase(p.rstrip("\\")) == os.path.normcase(bindir) for p in parts)
            if remove == (not has):
                return "unchanged"
            parts = [p for p in parts if os.path.normcase(p.rstrip("\\")) != os.path.normcase(bindir)]
            if not remove:
                parts.append(bindir)
            if not dry:
                winreg.SetValueEx(key, "Path", 0, kind, ";".join(parts))
        return f"{'removed from' if remove else 'added to'} user PATH: {bindir} (open a new terminal)"
    link = H / ".local/bin/tribaton"
    if remove:
        if link.is_symlink() and not dry:
            link.unlink()
        return f"removed {link}"
    if not dry:
        link.parent.mkdir(parents=True, exist_ok=True)
        if link.is_symlink() or link.exists():
            link.unlink()
        link.symlink_to(ROOT / "bin/tribaton")
        (ROOT / "bin/tribaton").chmod(0o755)
    return f"linked {link} (make sure ~/.local/bin is on PATH)"


# Global rule files each AI reads, and rule patterns that clash with tribaton. (pattern, ai it limits, advice)
GLOBAL_RULES = [H / ".claude/CLAUDE.md", H / ".codex/AGENTS.md", H / ".gemini/GEMINI.md", H / "AGENTS.md"]
CONFLICTS = [
    (r"codex.{0,40}(never|only when|unless|yalnız|asla|söylemedikçe)", "codex",
     "Codex is limited by a global rule: disabled in ~/.tribaton/routing.json (allow with --allow codex)"),
    (r"(gemini|antigravity|agy).{0,40}(never|asla|do not use|kullanma)", "gemini",
     "Gemini is limited by a global rule: disabled in ~/.tribaton/routing.json (allow with --allow gemini)"),
    (r"(never|do not|don't|no)\s+(use\s+)?(delegat\w*|subagents?)\b|(devretme|dağıtma)", "",
     "a global rule forbids delegation: the lead should ask the user before tribaton run"),
    (r"(skip-permissions|bypasspermissions).{0,40}(never|asla|forbid)", "",
     "a global rule forbids skip-permissions: tribaton workers run headless with it (deny lists still apply)"),
]


def user_routing() -> Path:
    return Path(os.environ.get("TRIBATON_HOME") or H / ".tribaton") / "routing.json"


def read_user_routing() -> dict:
    """The user's overrides ({} when there are none). An unreadable file stops the install before any change."""
    f = user_routing()
    if not f.exists():
        return {}
    try:
        cfg = json.loads(f.read_text(encoding="utf-8"))
    except ValueError:
        raise SystemExit(f"{f} is not valid JSON; fix or delete it, then run the install again")
    if not isinstance(cfg, dict):
        raise SystemExit(f"{f} must hold a JSON object; fix or delete it, then run the install again")
    return cfg


def check_global_rules(allow: set, dry: bool) -> list:
    """Find rules in the user's global AI instructions that clash with tribaton; disable a limited AI unless allowed.
    Reads only rule files (never .env), changes nothing outside ~/.tribaton."""
    found, disable = [], {}
    for f in GLOBAL_RULES:
        if not f.exists():
            continue
        text = f.read_text(encoding="utf-8", errors="replace")
        text = re.sub(re.escape(BEGIN) + r".*?" + re.escape(END), "", text, flags=re.S)  # skip our own block
        for no, line in enumerate(text.splitlines(), 1):
            for pat, ai, advice in CONFLICTS:
                if re.search(pat, line, re.I):
                    found.append(f"{f}:{no}: {line.strip()[:90]}\n      -> {advice}")
                    if ai and ai not in allow:
                        # the reason the window shows, in plain words
                        disable[ai] = f"off by your rule in {f.name} (line {no}): {line.strip().lstrip('-* ')[:70]}"
    user_cfg = user_routing()
    if (disable or allow) and not dry:
        # the user file holds only overrides; tribaton lays it over the repo default, so new tiers still arrive
        cfg = read_user_routing()
        why = cfg.setdefault("disabled_why", {})
        for ai, reason in disable.items():
            cfg.setdefault("enabled", {})[ai] = False
            why[ai] = reason
        for ai in allow:  # --allow turns an AI back on that an earlier install switched off
            if ai in why:
                cfg.setdefault("enabled", {})[ai] = True
                why.pop(ai)
                found.append(f"{ai} turned back on (--allow)")
        write_atomic(user_cfg, json.dumps(cfg, indent=2, ensure_ascii=False))
        if disable:
            found.append(f"disabled {sorted(disable)} in {user_cfg}")
    return found


HOOK_EVENTS = {"UserPromptSubmit": "", "Stop": "", "SubagentStop": "",
               "PreToolUse": "Agent|Task|Edit|MultiEdit|Write|NotebookEdit",
               "PostToolUse": "Edit|MultiEdit|Write|NotebookEdit|Bash|Agent|Task|WebFetch|WebSearch"}


def claude_hooks(remove: bool, dry: bool) -> str:
    """Add (or remove) the hooks that show the Claude lead's own work in the window. Merged into
    ~/.claude/settings.json next to the user's own hooks, which are never touched; a backup is kept."""
    path = H / ".claude" / "settings.json"
    if not present("claude"):
        return "skipped (Claude Code not installed here)"
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except ValueError:
        return f"skipped: {path} is not valid JSON, left as it is"
    cmd = f'"{sys.executable}" "{(ROOT / "tribaton.py").as_posix()}" hook'
    hooks = data.setdefault("hooks", {})
    before = json.dumps(hooks, sort_keys=True)
    def ours(h) -> bool:
        c = h.get("command", "") if isinstance(h, dict) else ""
        return "tribaton.py" in c and c.endswith(" hook")

    for event, matcher in HOOK_EVENTS.items():
        groups = []
        for g in hooks.get(event, []):  # drop only tribaton's own entries; the user's entries in a group stay
            entries = g.get("hooks", []) if isinstance(g, dict) else []
            kept = [h for h in entries if not ours(h)]
            if len(kept) == len(entries):
                groups.append(g)
            elif kept:
                groups.append({**g, "hooks": kept})
        if not remove:
            entry = {"hooks": [{"type": "command", "command": cmd, "timeout": 5}]}
            if matcher:
                entry = {"matcher": matcher, **entry}
            groups.append(entry)
        if groups:
            hooks[event] = groups
        else:
            hooks.pop(event, None)
    if not hooks:
        data.pop("hooks", None)
    if json.dumps(data.get("hooks", {}), sort_keys=True) == before:
        return "unchanged"
    if not dry:
        if path.exists():
            (path.parent / "settings.json.tribaton-backup").write_text(path.read_text(encoding="utf-8"),
                                                                       encoding="utf-8")
        write_atomic(path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    return "removed" if remove else "added (backup: settings.json.tribaton-backup)"


def preflight(names: list, remove: bool) -> list:
    """Read every file the install will touch; return the ones that cannot be read (with why)."""
    files = [TARGETS[n][1] for n in names] + [H / ".claude" / "settings.json"]
    if not remove:
        files += [TARGETS[n][0] for n in names] + [user_routing()]
    problems = []
    for f in files + ([] if remove else GLOBAL_RULES):
        if f.exists():
            try:  # rule files are read with errors replaced later, so only an OS error counts for them
                f.read_text(encoding="utf-8") if f in files else f.read_bytes()
            except (OSError, UnicodeDecodeError) as exc:
                problems.append(f"{f}: {exc}")
    if not remove:
        try:
            read_user_routing()
        except SystemExit as exc:
            problems.append(str(exc))
    return problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--only", default="claude,codex,gemini")
    ap.add_argument("--uninstall", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--allow", default="", help="AIs to keep enabled even if a global rule limits them")
    a = ap.parse_args()
    names = [n.strip() for n in a.only.split(",") if n.strip()]
    bad = [n for n in names if n not in TARGETS]
    if bad:
        raise SystemExit(f"unknown: {bad}; use claude, codex, gemini")
    if sys.version_info < (3, 9):
        raise SystemExit("tribaton needs Python 3.9 or newer")
    print("tribaton", "uninstall" if a.uninstall else "install", "(dry run)" if a.dry_run else "")
    problems = preflight(names, a.uninstall)
    if problems:  # read everything first: a file that cannot be read stops the install before any change
        for p in problems:
            print("  cannot read " + p)
        print("nothing was changed")
        return 1
    if not a.uninstall:
        hits = check_global_rules({x.strip() for x in a.allow.split(",") if x.strip()}, a.dry_run)
        print("Global rule check:", "no conflicts" if not hits else "")
        for h in hits:
            print("  " + h)
    print("  PATH   ", path_entry(a.uninstall, a.dry_run))
    for n in names:
        print(f"  {n:7}  {adapter(n, a.uninstall, a.dry_run):9} {TARGETS[n][1]}")
    if "claude" in names:
        print(f"  hooks    {claude_hooks(a.uninstall, a.dry_run)}  (the Claude lead's own work, live in the window)")
    if not a.uninstall and not a.dry_run:
        print("\nWhich AIs can work right now:")
        subprocess.run([sys.executable, str(ROOT / "tribaton.py"), "doctor"])
        print("\nOpen the live window: tribaton ui")
    return 0


if __name__ == "__main__":
    sys.exit(main())
