"""Offline tests: routing, model choice, output parsing, adapter install. Run: python -m unittest discover -s tests"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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


class SaveJson(unittest.TestCase):
    def test_retries_while_another_process_reads_the_file(self):
        f = Path(tempfile.mkdtemp()) / "x.json"
        real, calls = os.replace, []

        def flaky(a, b):
            calls.append(1)
            if len(calls) < 4:
                raise PermissionError("in use")
            return real(a, b)
        with mock.patch("tribaton.os.replace", side_effect=flaky):
            tribaton.save_json(f, {"a": 1})
        self.assertEqual((json.loads(f.read_text(encoding="utf-8")), len(calls)), ({"a": 1}, 4))

    def test_gives_up_and_leaves_no_tmp_file(self):
        d = Path(tempfile.mkdtemp())
        with mock.patch("tribaton.os.replace", side_effect=PermissionError("in use")), \
                mock.patch("tribaton.time.sleep"):
            with self.assertRaises(PermissionError):
                tribaton.save_json(d / "x.json", {"a": 1})
        self.assertEqual(list(d.iterdir()), [])


class Config(unittest.TestCase):
    def test_user_file_only_overrides_the_default(self):
        user = tribaton.HOME / "routing.json"
        user.write_text(json.dumps({"enabled": {"codex": False}, "cooldown_minutes": 5,
                                    "tiers": {"light": [{"worker": "claude", "model": "haiku"}]}}), encoding="utf-8")
        try:
            cfg = tribaton.config()
            self.assertEqual(cfg["enabled"], {"claude": True, "codex": False, "gemini": True})
            self.assertEqual(cfg["cooldown_minutes"], 5)
            self.assertEqual(cfg["tiers"]["light"], [{"worker": "claude", "model": "haiku"}])  # lists replace
            self.assertEqual(cfg["tiers"]["heavy"][0]["worker"], "codex")  # untouched tiers come from the repo
        finally:
            user.unlink()

    def test_install_writes_only_overrides(self):
        home, rules = Path(tempfile.mkdtemp()), Path(tempfile.mkdtemp()) / "CLAUDE.md"
        rules.write_text("- Codex: never unless I say so.\n", encoding="utf-8")
        with mock.patch.object(install, "GLOBAL_RULES", [rules]), \
                mock.patch.dict(os.environ, {"TRIBATON_HOME": str(home)}):
            install.check_global_rules(set(), False)
        cfg = json.loads((home / "routing.json").read_text(encoding="utf-8"))
        self.assertEqual(set(cfg), {"enabled", "disabled_why"})
        self.assertEqual(cfg["enabled"], {"codex": False})


class Ids(unittest.TestCase):
    def test_load_job_refuses_patterns(self):
        for bad in ("../x", "*", "a?b", "", "x/y"):
            with self.assertRaises(SystemExit):
                tribaton.load_job(bad)


class EditLocks(unittest.TestCase):
    def job(self, jid, status="queued"):
        j = {"id": jid, "name": jid, "status": status, "workdir": "/w", "edit": ["src/a.py"],
             "runner_pid": os.getpid()}
        tribaton.save_job(j)
        return j

    def test_second_job_waits_until_the_first_ends(self):
        a, b = self.job("lk-1"), self.job("lk-2")
        self.assertIsNone(tribaton.claim_edits(a))
        self.assertIsNone(tribaton.claim_edits(a))  # claiming again keeps it
        self.assertEqual(tribaton.claim_edits(b)["id"], "lk-1")
        a["status"] = "done"
        tribaton.save_job(a)  # a finished job's lock is stale: the next job takes it over
        self.assertIsNone(tribaton.claim_edits(b))
        tribaton.release_edits("lk-2")

    def test_folder_and_file_inside_it_conflict(self):
        a, b = self.job("lk-3"), self.job("lk-4")
        b["edit"] = ["src"]
        self.assertIsNone(tribaton.claim_edits(a))
        self.assertEqual(tribaton.claim_edits(b)["id"], "lk-3")
        tribaton.release_edits("lk-3")
        self.assertIsNone(tribaton.claim_edits(b))
        tribaton.release_edits("lk-4")


class Reap(unittest.TestCase):
    def test_job_whose_runner_died_is_killed_on_disk(self):
        p = subprocess.Popen([sys.executable, "-c", "pass"])
        p.wait()
        tribaton.save_job({"id": "rp-1", "name": "x", "status": "running", "runner_pid": p.pid,
                           "started": tribaton.now(), "minutes": 10})
        self.assertEqual([j["status"] for j in tribaton.all_jobs() if j["id"] == "rp-1"], ["killed"])
        disk = tribaton.load_job("rp-1")
        self.assertEqual((disk["status"], disk["summary"]), ("killed", "runner stopped unexpectedly"))


class InstallSafety(unittest.TestCase):
    def test_unbalanced_markers_are_left_alone(self):
        f = Path(tempfile.mkdtemp()) / "AGENTS.md"
        f.write_text(f"# mine\n{install.BEGIN}\nold\n", encoding="utf-8")
        new = f"{install.BEGIN}\nnew\n{install.END}\n"
        self.assertTrue(install.upsert_block(f, new, False).startswith("skipped"))
        self.assertEqual(f.read_text(encoding="utf-8"), f"# mine\n{install.BEGIN}\nold\n")

    def test_uninstall_keeps_users_entry_in_a_shared_group(self):
        home = Path(tempfile.mkdtemp())
        (home / ".claude").mkdir()
        cfg = home / ".claude" / "settings.json"
        ours = {"type": "command", "command": f'"py" "{(ROOT / "tribaton.py").as_posix()}" hook'}
        mine = {"type": "command", "command": "mine.sh"}
        cfg.write_text(json.dumps({"hooks": {"Stop": [{"hooks": [mine, ours]}]}}), encoding="utf-8")
        old_t = install.TARGETS
        skill = home / ".claude/skills/x/SKILL.md"
        with mock.patch.object(install, "H", home), \
                mock.patch.object(install, "TARGETS", {**old_t, "claude": (old_t["claude"][0], skill, False)}):
            install.claude_hooks(True, False)
        self.assertEqual(json.loads(cfg.read_text(encoding="utf-8"))["hooks"]["Stop"], [{"hooks": [mine]}])


if __name__ == "__main__":
    unittest.main()
