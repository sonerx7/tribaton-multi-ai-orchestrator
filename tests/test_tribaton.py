"""Offline tests: routing, model choice, output parsing, adapter install. Run: python -m unittest discover -s tests"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["TRIBATON_HOME"] = tempfile.mkdtemp()
import install  # noqa: E402
import tribaton  # noqa: E402


class Routing(unittest.TestCase):
    def test_kind_moves_preferred_worker_first(self):
        self.assertEqual(tribaton.candidates("medium", "code")[0]["worker"], "codex")
        self.assertEqual(tribaton.candidates("heavy", "research")[0]["worker"], "gemini")
        self.assertEqual([c["worker"] for c in tribaton.candidates("medium")], ["gemini", "codex", "claude"])

    def test_forced_worker(self):
        self.assertEqual({c["worker"] for c in tribaton.candidates("light", only="claude")}, {"claude"})

    def test_agy_model_resolves_against_account_list(self):
        cand = {"worker": "gemini", "via": "agy", "model": "neon-high$|hydrogen-high$"}
        self.assertEqual(tribaton.resolve_model(cand, {"models": ["gemini-3.8-flash-high", "gemini-4-hydrogen-high"]}),
                         "gemini-4-hydrogen-high")
        self.assertIsNone(tribaton.resolve_model(cand, {"models": ["gemini-3.8-flash-high"]}))

    def test_unavailable_and_cooling_workers_are_skipped(self):
        tribaton.save_json(tribaton.WORKERS, {
            "claude": {"available": True, "checked": tribaton.now()},
            "codex": {"available": False, "checked": tribaton.now()},
            "gemini": {"available": True, "via": "agy", "models": ["gemini-4-hydrogen-high"], "checked": tribaton.now(),
                       "cooldown_until": "2999-01-01T00:00:00"}})
        self.assertEqual([c["worker"] for c in tribaton.pick("medium")], ["claude"])


class Effort(unittest.TestCase):
    def test_effort_maps_to_each_cli(self):
        self.assertEqual(tribaton.with_effort({"worker": "claude", "model": "sonnet"}, "max")["effort"], "max")
        self.assertEqual(tribaton.with_effort({"worker": "codex", "model": "x"}, "max")["effort"], "high")
        agy = tribaton.with_effort({"worker": "gemini", "via": "agy", "model": "hydrogen-high$|flash"}, "low")
        self.assertEqual(tribaton.resolve_model(agy, {"models": ["gemini-4-hydrogen-high", "gemini-4-hydrogen-low"]}),
                         "gemini-4-hydrogen-low")

    def test_tiers_carry_effort_and_cheaper_subagents(self):
        heavy = [c for c in tribaton.candidates("heavy") if c["worker"] == "claude"][0]
        self.assertEqual((heavy["effort"], heavy["subagent_model"]), ("high", "sonnet"))


class Parsing(unittest.TestCase):
    def test_claude_json(self):
        raw = json.dumps({"result": "ok", "is_error": False, "usage": {"input_tokens": 5, "output_tokens": 7}})
        text, usage, ok = tribaton.parse_output({"worker": "claude"}, raw, Path("x"))
        self.assertEqual((text, usage["output"], ok), ("ok", 7, True))

    def test_agy_json(self):
        raw = json.dumps({"status": "SUCCESS", "response": "done", "usage": {"total_tokens": 99}})
        text, usage, ok = tribaton.parse_output({"worker": "gemini", "via": "agy"}, raw, Path("x"))
        self.assertEqual((text, usage["total"], ok), ("done", 99, True))

    def test_codex_tokens_and_text_file(self):
        out = Path(tempfile.mkdtemp()) / "out.txt"
        out.write_text("report", encoding="utf-8")
        text, usage, ok = tribaton.parse_output({"worker": "codex"}, "...\ntokens used\n27,845\n", out)
        self.assertEqual((text, usage["total"], ok), ("report", 27845, True))

    def test_quota_words(self):
        self.assertTrue(tribaton.QUOTA_RE.search("Error 429: RESOURCE_EXHAUSTED"))
        self.assertFalse(tribaton.QUOTA_RE.search("all tests passed"))


class Install(unittest.TestCase):
    def test_claude_hooks_merge_and_remove_keep_user_hooks(self):
        home = Path(tempfile.mkdtemp())
        (home / ".claude").mkdir()
        cfg = home / ".claude" / "settings.json"
        mine = {"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "mine.sh"}]}]},
                "model": "opus"}
        cfg.write_text(json.dumps(mine), encoding="utf-8")
        old_h, old_t = install.H, install.TARGETS
        install.H = home
        install.TARGETS = {**old_t, "claude": (old_t["claude"][0], home / ".claude/skills/tribaton/SKILL.md", False)}
        try:
            self.assertTrue(install.claude_hooks(False, False).startswith("added"))
            self.assertEqual(install.claude_hooks(False, False), "unchanged")
            self.assertIn("Stop", json.loads(cfg.read_text(encoding="utf-8"))["hooks"])
            install.claude_hooks(True, False)
            self.assertEqual(json.loads(cfg.read_text(encoding="utf-8")), mine)
        finally:
            install.H, install.TARGETS = old_h, old_t

    def test_block_insert_replace_remove_keeps_user_text(self):
        f = Path(tempfile.mkdtemp()) / "AGENTS.md"
        f.write_text("# mine\n", encoding="utf-8")
        block = f"{install.BEGIN}\nv1\n{install.END}\n"
        install.upsert_block(f, block, False)
        install.upsert_block(f, block.replace("v1", "v2"), False)
        txt = f.read_text(encoding="utf-8")
        self.assertEqual(txt.count(install.BEGIN), 1)
        self.assertIn("v2", txt)
        install.upsert_block(f, None, False)
        self.assertEqual(f.read_text(encoding="utf-8").strip(), "# mine")

    def test_adapters_point_at_protocol(self):
        for src, _, _ in install.TARGETS.values():
            self.assertIn(ROOT.as_posix() + "/docs/LEAD.md", install.render(src))


if __name__ == "__main__":
    unittest.main()
