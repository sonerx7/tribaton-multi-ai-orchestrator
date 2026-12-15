"""Tribaton's built-in modules. Pure policy functions, no model calls or dynamic plugin imports."""
from __future__ import annotations

from pathlib import Path
import hashlib
import re
from collections import defaultdict

PROFILES = ("economy", "balanced", "quality")
DEFAULTS = dict(enabled=True, profile="balanced", routing=True,
                compact=True, roles=True, helpers=True, escalate=True, learning=False, duplicates=True,
                daily_target=0, projects={})
FLAGS = tuple(k for k, v in DEFAULTS.items() if type(v) is bool)
ROLES = {
    "code": "Developer. Make the smallest complete change and report the checks.",
    "test": "Tester. Reproduce and cover regressions. Distinguish observed and expected behavior.",
    "review": "Reviewer. Prioritize concrete defects with file and line evidence.",
    "research": "Researcher. Separate sourced findings from assumptions.",
    "docs": "Writer. Keep instructions reproducible and examples accurate.",
    "bulk": "Analyst. Give counts, exceptions and reproducible evidence.",
    "design": "Architect. Check invariants, compatibility and failure modes.",
}


def policy(raw):
    values = {**DEFAULTS, **raw}
    if set(values) != set(DEFAULTS) or any(type(values[k]) is not bool for k in FLAGS):
        raise ValueError("unknown module or invalid switch")
    if values["profile"] not in PROFILES:
        raise ValueError("invalid profile")
    if type(values["daily_target"]) is not int or not 0 <= values["daily_target"] <= 10**12:
        raise ValueError("invalid daily target")
    projects = values["projects"]
    if not isinstance(projects, dict) or any(not p or v not in PROFILES for p, v in projects.items()):
        raise ValueError("invalid project profile")
    return values


def snapshot(values, directory, override=None):
    result = dict(values)
    result["profile"] = override or result.pop("projects", {}).get(directory, values["profile"])
    result.pop("projects", None)
    if not values["enabled"]:
        result.update({k: False for k in FLAGS})
    return result


# Only inspect the brief and metadata of paths the lead named. Never crawl the repository.
RISK = {
    "security": r"\b(?:auth(?:entication|orization)?|oauth|login|passwords?|permissions?|security|crypto|secrets?|credentials?|access control|acl|sandbox|güvenli[kğ]\w*|yetki\w*|şifre\w*|kimlik doğrula\w*|oturum aç\w*)\b",
    "integrity": r"\b(?:payment\w*|billing|migration\w*|schema|destructive|data loss|delete|drop table|ödeme\w*|veri kayb\w*|veritabanı geçiş\w*|silme\w*|sil)\b",
    "systems": r"\b(?:kernel|bootloader|firmware|concurren\w*|deadlock\w*|race condition\w*|production|deploy\w*|architecture|çekirdek\w*|eşzaman\w*|kilitlenme\w*|mimari\w*|canlı ortam\w*)\b",
}
SIMPLE = r"\b(?:list|count|format|extract|typo\w*|spelling|rename|whitespace|listele|say|biçimlendir\w*|ayıkla|yazım|imla|boşluk\w*|renk|color)\b"
COMPLEX = r"\b(?:refactor\w*|redesign|integrat\w*|compatibility|debug\w*|regression\w*|performance|optimi[zs]\w*|entegrasyon\w*|uyumluluk|performans\w*|yeniden tasarla\w*|hata ayıkla\w*)\b"
BROAD = r"\b(?:entire|all files|across modules|repository-wide|system-wide|tüm proje\w*|bütün dosya\w*|tüm dosya\w*|çoklu modül\w*)\b"


def scope_info(brief, edits, wd):
    matches = re.findall(r"^[ \t]*Read[ \t]*:[ \t]*(.+)$", brief, re.M | re.I)
    paths = {p.strip(" .'\"\x60") for row in matches for p in re.split(r"[,;]|\band\b", row)}
    paths = set(edits) | (paths - {"", "none"})
    folders, wide, size = set(), False, 0
    root = Path(wd).resolve()
    for name in sorted(paths)[:32]:
        path = Path(name.replace("\\", "/"))
        folders.add(str(path.parent))
        if "*" in name or "?" in name or ".." in path.parts or path.is_absolute() or path.drive:
            wide = True
            continue
        try:
            target = (root / path).resolve()
            if root not in target.parents or target.is_dir():
                wide = True
            elif target.is_file():
                size += target.stat().st_size
        except (OSError, RuntimeError, ValueError):
            wide = True
    return dict(files=len(paths), edits=len(edits), folders=len(folders), wide=wide, bytes=size)


def assess(brief, kind, edits, readonly, options, wd, check=False, dependencies=0, scope=None):
    info = scope_info(brief, edits, wd)
    text = re.sub(r"^[ \t]*(?:Do not|Report)[ \t]*:.*$", "", brief, flags=re.I | re.M)
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", text).casefold().replace("_", " ").replace("i\u0307", "i")
    reasons = []
    points = 0

    def add(weight, reason):
        nonlocal points
        points += weight
        reasons.append(reason)

    for reason, pattern in RISK.items():
        if re.search(pattern, text):
            add(8, reason)
    if scope == "critical":
        add(8, "critical")
    if kind in ("design", "review"):
        add(6 if kind == "design" else 3, kind)
    if scope == "broad" or re.search(BROAD, text):
        add(6, "broad")
    if info["wide"]:
        add(3, "directory")
    if info["edits"] >= 5 or info["files"] >= 10:
        add(6, "many_files")
    elif info["files"] >= 3:
        add(2, "multiple_files")
    if info["folders"] >= 3:
        add(2, "cross_module")
    if info["bytes"] > 128 * 1024 or len(brief) > 6000:
        add(2, "large_context")
    if dependencies:
        add(min(4, 1 + dependencies), "dependencies")
    if re.search(COMPLEX, text):
        add(3, "complex")
    if not readonly:
        add(1 if edits else 2, "write" if edits else "unknown_scope")
        if not check:
            add(1, "no_check")
    simple = (re.search(SIMPLE, text) and not dependencies and info["files"] <= 2 and
              not info["wide"] and len(brief) < 1800 and scope in (None, "narrow") and
              (readonly or (len(edits) == 1 and check and kind in ("docs", "bulk", "code"))))
    profile = options["profile"]
    if not options["routing"]:
        # Never lower a critical task when the optimizer is switched off.
        tier = "heavy" if points >= 6 else "medium"
        reasons.append("disabled")
    elif points >= (4 if profile == "quality" else 6):
        tier = "heavy"
    elif simple and points <= (1 if profile == "economy" else 0) and profile != "quality":
        tier = "light"
        reasons.append("bounded")
    else:
        tier = "medium"
        reasons.append("standard")
    return dict(tier=tier, score=points, reasons=reasons, scope=info, check=bool(check),
                dependencies=dependencies, profile=profile, keep_with_lead=tier == "light" and readonly and not info["wide"])


def team_limits(candidate, options, tier):
    """Cap optional fan-out. Never enable helpers against the user's settings."""
    if not options["helpers"] or candidate["subagents"] == "off":
        return candidate
    limit = {"light": 0, "medium": 1, "heavy": 3}[tier]
    if options["profile"] == "economy":
        limit = max(0, limit - 1)
    n = min(limit, candidate["max_subagents"])
    return dict(candidate, max_subagents=n, subagents="auto" if n else "off")


def instructions(brief, kind, options):
    parts = []
    if options["roles"] and kind in ROLES:
        parts.append(ROLES[kind])
    if options["compact"]:
        parts.append("Start with named files and focused searches. Expand as needed for correctness. "
                     "Keep evidence, failures and required output; omit redundant logs.")
    return "\n".join(parts + [brief])


def handoff(lines, compact):
    if not compact:
        return lines[-12:]
    unique = list(dict.fromkeys(reversed(lines)))
    return [x[:320] for x in reversed(unique[:6])]


def fingerprint(job, brief):
    fields = [job[k] for k in ("workdir", "session", "tier", "kind")]
    return hashlib.sha256("\0".join(fields + [brief.strip()]).encode()).hexdigest()


def measured(job):
    return job.get("status") in ("verified", "done", "failed", "killed", "rejected")


def rank(candidates, jobs, current, minimum=10):
    """Within one tier, only prefer a proven cheaper choice with no lower observed verification rate."""
    if len(candidates) < 2:
        return candidates
    groups = defaultdict(list)
    for j in jobs:
        if not measured(j) or len(j.get("hops", [])) != 1 or j.get("status") == "done":
            continue
        if (j.get("check") or {}).get("passed") is False and j["status"] == "verified":
            continue
        if any(j.get(k) != current.get(k) for k in ("workdir", "kind", "tier", "readonly")):
            continue
        groups[j.get("worker"), j.get("model")].append(j)

    def score(c):
        sample = groups[c["worker"], c.get("model") or "default"]
        passed = sum(j["status"] == "verified" for j in sample)
        if len(sample) < minimum or passed < .9 * len(sample) or any(not j.get("tokens", {}).get("total") for j in sample):
            return None
        return passed / len(sample), sum(j["tokens"]["total"] for j in sample) / passed

    baseline = score(candidates[0])
    if baseline is None:
        return candidates
    best, cost = candidates[0], baseline[1]
    for candidate in candidates[1:]:
        stats = score(candidate)
        if stats and stats[0] >= baseline[0] and stats[1] < cost:
            best, cost = candidate, stats[1]
    return [best] + [c for c in candidates if c is not best]


def metrics(jobs, today):
    out = dict(jobs=0, verified=0, duplicates=0, missing=0, retries=0, total=0, cached=0, today=0,
               failed_checks=0, attempts=0, retry_tokens=0)
    for j in jobs:
        if not measured(j):
            continue
        out["jobs"] += 1
        out["verified"] += j["status"] == "verified"
        out["failed_checks"] += (j.get("check") or {}).get("passed") is False
        if j.get("duplicate_of"):
            out["duplicates"] += 1
            continue
        if not j.get("worker") and not j.get("hops"):
            continue
        hops = j.get("hops") or [j]
        out["attempts"] += len(hops)
        out["retries"] += len(hops) - 1
        for i, hop in enumerate(hops):
            usage = hop.get("usage") or (j.get("tokens") if i == len(hops) - 1 and "usage" not in hop else {}) or {}
            total = usage.get("total") or 0
            out["missing"] += not total
            out["total"] += total
            out["cached"] += usage.get("cached", 0)
            if i:
                out["retry_tokens"] += total
            if (hop.get("ended") or j.get("ended") or "").startswith(today):
                out["today"] += total
    return out
