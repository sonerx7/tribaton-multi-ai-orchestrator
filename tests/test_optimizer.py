"""Offline workload classification, config transactions and usage attribution."""
import json
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import optimizer as opt
# The CLI binds paths at import time. Never load it with the real home during discovery.
from isolated_tribaton import load_test_cli
tb = load_test_cli()


class Workload(unittest.TestCase):
    def assess(self, text, kind="code", profile="balanced", **kw):
        return opt.assess(text, kind, tb.edit_paths(text), "Edit: none" in text, opt.policy(dict(profile=profile)),
                          Path.cwd(), **kw)

    def test_scope_changes_tier_for_same_goal(self):
        cases = [("none", "light"), ("ui/menu.css", "medium"), ("a,b,c,d,e", "heavy")]
        for edit, expected in cases:
            with self.subTest(edit=edit):
                self.assertEqual(self.assess("Goal: List styles\nEdit: " + edit)["tier"], expected)

    def test_tiny_security_edit_is_heavy_even_in_economy(self):
        for term in ("Yetki denetimi", "auth", "schema migration", "kernel", "ödeme"):
            result = self.assess("Goal: rename " + term + "\nEdit: a.py", profile="economy", check=True)
            self.assertEqual(result["tier"], "heavy", term)

    def test_unknown_never_light(self):
        self.assertEqual(self.assess("fix it", profile="economy")["tier"], "medium")
        self.assertEqual(self.assess("Goal: count\nEdit: none", scope="critical")["tier"], "heavy")
        self.assertEqual(self.assess("Goal: list\nEdit: none", dependencies=1)["tier"], "medium")

    def test_profile_requires_verifiable_edits(self):
        brief = "Goal: yazım hatası\nEdit: README.md"
        self.assertEqual(self.assess(brief, "docs", "economy")["tier"], "medium")
        self.assertEqual(self.assess(brief, "docs", "economy", check=True)["tier"], "light")
        self.assertEqual(self.assess(brief, "docs", "balanced", check=True)["tier"], "medium")
        self.assertEqual(self.assess("Goal: refactor\nEdit: file.py", profile="quality")["tier"], "heavy")

    def test_metadata_without_file_reads(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "big").write_bytes(b"x" * 150000)
            with patch.object(Path, "read_bytes", side_effect=AssertionError):
                r = opt.assess("Goal: List\nRead: big\nEdit: none", "bulk", [], True, opt.DEFAULTS, folder)
            self.assertIn("large_context", r["reasons"])
            self.assertEqual(r["tier"], "medium")

    def test_conservative_history(self):
        choices = [{"worker": "a", "model": "x"}, {"worker": "b", "model": "x"}]
        j = dict(status="verified", workdir="d", kind="code", tier="medium", hops=[{}])
        a, b = [dict(j, **c, tokens={"total": t}) for c, t in zip(choices, [100, 40])]
        self.assertEqual(opt.rank(choices, [a, b] * 9, j), choices)
        self.assertEqual(opt.rank(choices, [a, b] * 10, j), choices[::-1])
        self.assertEqual(opt.rank(choices, [a, b] * 10 + [dict(b, status="rejected")], j), choices)
        self.assertEqual(opt.rank(choices, [a, b] * 10, dict(j, workdir="other")), choices)

    def test_usage(self):
        hops = [dict(usage={"total": 50, "cached": 20}), dict(usage={"total": 75}), dict(usage={})]
        j = dict(status="verified", hops=hops, tokens={"total": 125})
        m = opt.metrics([j], "2026-01-01")
        self.assertEqual((m["total"], m["cached"], m["retry_tokens"], m["missing"]), (125, 20, 75, 1))

    def test_helper_limits_never_raise_user_cap(self):
        w = dict(subagents="on", max_subagents=5)
        self.assertEqual(opt.team_limits(w, opt.DEFAULTS, "light")["subagents"], "off")
        self.assertEqual(opt.team_limits(w, opt.DEFAULTS, "medium")["max_subagents"], 1)
        small = dict(subagents="off", max_subagents=0)
        self.assertEqual(opt.team_limits(small, opt.DEFAULTS, "heavy"), small)

    def test_original_brief_intact(self):
        brief = "Goal: test\nEdit: none\nReport: details"
        self.assertTrue(opt.instructions(brief, "test", opt.DEFAULTS).endswith(brief))
        self.assertEqual(opt.handoff(["a", "b", "b"], True), ["a", "b"])
        off = opt.snapshot(opt.policy({"enabled": False}), "d")
        self.assertEqual(opt.instructions(brief, "test", off), brief)


class Transactions(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        ctx = patch.multiple(tb, SETTINGS=home / "settings.json", JOBS=home / "jobs", EVENTS=home / "events.jsonl")
        ctx.start()
        self.addCleanup(ctx.stop)
        self.job = dict(id="active", status="running", worker="codex", runner_pid=os.getpid())
        tb.save_job(self.job)
        self.patch = {"optimizer": {"profile": "quality"}, "revision": 0}

    def test_preview_queue_and_drain(self):
        preview = tb.change_settings(dict(self.patch, action="preview"))
        self.assertFalse(tb.SETTINGS.exists())
        self.assertEqual(preview["risk"]["ids"], ["active"])
        queued = tb.change_settings(self.patch)
        self.assertEqual(queued["optimizer"]["profile"], "balanced")
        self.assertEqual(queued["pending"]["ids"], ["active"])
        with self.assertRaises(ValueError):
            tb.change_settings(self.patch)
        tb.save_job(dict(self.job, status="verified"))
        self.assertEqual(tb.settings()["optimizer"]["profile"], "quality")
        self.assertEqual(tb.settings()["version"], 1)
        self.assertEqual(tb.change_settings({"rollback": True})["optimizer"]["profile"], "balanced")

    def test_cancel_and_force_require_confirmation(self):
        tb.change_settings(self.patch)
        with self.assertRaises(ValueError):
            tb.change_settings(dict(action="activate", revision=1))
        st = tb.change_settings(dict(action="cancel", revision=1, confirm=True))
        self.assertIsNone(st["pending"])
        self.assertEqual(st["version"], 0)
        st = tb.change_settings(dict(self.patch, action="force", revision=2, confirm=True))
        self.assertEqual(st["version"], 1)
        self.assertEqual(tb.load_job("active"), self.job)

    def test_only_one_concurrent_write(self):
        def save(speed):
            try:
                tb.change_settings(dict(speed=speed, revision=0))
                return True
            except ValueError:
                return False
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(save, ["auto", "fast"])), 1)

    def test_stale_pending_and_validation(self):
        for patch_value in [{"profile": "wrong"}, {"compact": "yes"}, {"routing": 0}, {"arbitrary": True}]:
            with self.assertRaises(ValueError):
                tb.change_settings(dict(optimizer=patch_value))
        tb.change_settings(self.patch)
        with self.assertRaises(ValueError):
            tb.change_settings(dict(speed="fast"))
        tb.save_job(dict(self.job, status="failed"))
        with self.assertRaises(ValueError):
            tb.change_settings(dict(action="cancel", revision=1, confirm=True))
        self.assertEqual(tb.settings()["version"], 1)

    def test_legacy_settings_survive(self):
        tb.save_json(tb.SETTINGS, dict(speed="fast", auto_delegate=True, opaque="retained"))
        tb.change_settings(self.patch)
        tb.change_settings(dict(action="activate", revision=1, confirm=True))
        self.assertEqual(tb.settings()["speed"], "fast")
        self.assertTrue(tb.settings()["auto_delegate"])
        self.assertEqual(json.loads(tb.SETTINGS.read_text())["opaque"], "retained")
