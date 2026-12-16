"""Chat isolation, safe transitions and routing in a fresh Tribaton home per test."""
import io
import json
import os
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, mock

from isolated_tribaton import load_test_cli


class ChatControls(TestCase):
    def setUp(self):
        self.t = load_test_cli()
        env = mock.patch.dict(os.environ, {"TRIBATON_SESSION": "a", "TRIBATON_WORKER": ""})
        env.start()
        self.addCleanup(env.stop)

    def change(self, sid="a", **kw):
        return self.t.change_chat({"session": sid, "revision": 0, **kw})

    def active(self, job="one", sid="a"):
        self.t.save_job({"id": job, "session": sid, "status": "running", "runner_pid": os.getpid()})

    def test_preview_defers_only_for_selected_chat(self):
        self.active()
        self.active("two", "b")
        preview = self.change(action="preview", enabled=False)
        self.assertEqual(preview["risk"]["ids"], ["one"])
        self.assertFalse(self.t.SETTINGS.exists())
        queued = self.change(enabled=False)
        self.assertTrue(queued["enabled"])
        self.assertEqual(queued["pending"]["ids"], ["one"])
        self.assertTrue(self.change("b", profile="quality")["enabled"])
        self.t.save_job({"id": "one", "session": "a", "status": "verified"})
        st = self.t.settings()
        self.assertFalse(self.t.chat_state(st, "a")["enabled"])
        self.assertEqual(self.t.chat_state(st, "b")["pending"]["ids"], ["two"])

    def test_turning_on_never_waits_for_jobs(self):
        self.change(enabled=False)
        self.active()
        preview = self.change(revision=1, action="preview", enabled=True)
        self.assertEqual(preview["risk"]["ids"], [])
        self.assertTrue(self.change(revision=1, enabled=True)["enabled"])
        self.assertIn("pending", self.change(revision=2, enabled=False))

    def test_force_and_cancel_are_scoped(self):
        self.active()
        self.change(enabled=False)
        with self.assertRaises(ValueError):
            self.change(revision=1, action="activate")
        self.assertTrue(self.change(revision=1, action="cancel", confirm=True)["enabled"])
        with self.assertRaises(ValueError):
            self.change(enabled=False)
        self.change(revision=2, action="force", confirm=True, enabled=False)
        self.assertEqual(self.t.load_job("one")["status"], "running")
        self.assertTrue(self.t.chat_state(self.t.settings(), "b")["enabled"])

    def test_precedence_and_global_rollback(self):
        wd = self.t.HOME
        self.t.change_settings({"optimizer": {"projects": {os.path.normcase(str(wd)): "quality"}}})
        self.change(profile="economy")
        self.t.change_settings({"speed": "fast"})
        self.t.change_settings({"rollback": True})
        st = self.t.settings()
        self.assertEqual(self.t.chat_options(st, "a", wd)["profile"], "economy")
        self.assertEqual(self.t.chat_options(st, "a", wd, "balanced")["profile"], "balanced")
        self.assertEqual(self.t.chat_options(st, "b", wd)["profile"], "quality")
        self.change(revision=1, enabled=False)
        self.assertEqual(self.change(revision=2, enabled=True)["profile"], "economy")
        self.change(revision=3, profile="inherit")
        self.assertEqual(self.t.chat_options(self.t.settings(), "a", wd)["profile"], "quality")

    def test_invalid_runner_never_marks_another_job_failed(self):
        self.active()
        with self.assertRaises(SystemExit):
            self.t.main(["run", "invalid", "--tier", "auto", "--id", "one"])
        self.assertEqual(self.t.load_job("one")["status"], "running")
        with self.assertRaises(SystemExit):
            self.t.main(["run", "duplicate", "--tier", "auto", "--id", "one", "--text", "Goal: work"])
        self.assertEqual(self.t.load_job("one")["status"], "running")

    def test_failed_check_blocks_dependent_work_without_git(self):
        self.t.save_job(dict(id="parent", status="done", check={"passed": False}))
        code = self.t.main(["run", "child", "--tier", "auto", "--id", "child", "--text", "Goal: work",
                            "--after", "parent", "--workdir", str(self.t.HOME)])
        self.assertEqual(code, 1)
        self.assertIn("did not succeed", self.t.load_job("child")["summary"])
        self.assertTrue(self.t.job_succeeded({"status":"verified", "check":{"passed":False}}))

    def test_disabled_chat_blocks_new_jobs_and_retry(self):
        self.change(enabled=False)
        for tier in ("light", "auto"):
            with self.assertRaisesRegex(SystemExit, "off for this chat"):
                self.t.main(["run", "no", "--tier", tier, "--text", "Goal: test"])
        self.assertEqual(self.t.all_jobs(), [])
        self.assertFalse(list(self.t.JOBS.glob("*/brief.md")))
        with mock.patch.object(self.t, "spawn_run") as spawn:
            with self.assertRaises(ValueError):
                self.t.retry_job(dict(id="foo", session="a"))
            spawn.assert_not_called()

    def test_new_chats_off_makes_each_chat_opt_in(self):
        with mock.patch("sys.stdout", io.StringIO()) as out:
            self.t.main(["chat", "--default", "off"])
        self.assertEqual(json.loads(out.getvalue()), {"new_chats": "off"})
        st = self.t.settings()
        self.assertFalse(self.t.chat_state(st, "a")["enabled"])
        self.assertTrue(self.change(enabled=True)["enabled"])
        st = self.t.settings()
        self.assertTrue(self.t.chat_state(st, "a")["enabled"])
        self.assertFalse(self.t.chat_state(st, "b")["enabled"])
        directory = self.t.chat_directory()
        self.assertEqual(directory["newChats"], "off")
        self.assertEqual([(r["id"], r["chat"]["enabled"]) for r in directory["chats"]], [("a", True)])
        os.environ["TRIBATON_SESSION"] = "b"
        with self.assertRaisesRegex(SystemExit, "off for this chat"):
            self.t.main(["run", "no", "--tier", "light", "--text", "Goal: test"])
        self.t.change_settings({"new_chats": "on"})
        self.assertTrue(self.t.chat_state(self.t.settings(), "b")["enabled"])
        with self.assertRaises(ValueError):
            self.t.change_settings({"new_chats": "maybe"})

    def test_disabled_chat_does_not_redirect_claude(self):
        self.t.ON_FLAG.touch()
        self.t.save_json(self.t.WORKERS, {"gemini": {"available": True}})
        self.t.change_settings({"auto_delegate": True})
        self.change(enabled=False)
        self.assertFalse(self.t.should_redirect({"session_id": "b"}))  # explicit override wins
        os.environ.pop("TRIBATON_SESSION")
        self.assertTrue(self.t.should_redirect({"session_id": "b"}))
        self.assertFalse(self.t.should_redirect({"session_id": "a"}))

    def test_job_snapshot_after_force(self):
        self.t.name_session("one")
        self.change(profile="quality")
        args = SimpleNamespace(profile=None, tier="auto", scope=None, minutes=None, effort=None, worker="codex")
        job = dict(id="one", session="a", status="queued", kind="code", edit=["x.py"], readonly=False, after=[])
        self.t.admit(args, job, self.t.HOME, "Goal: refactor", {})
        self.change(revision=1, profile="economy", action="force", confirm=True)
        self.assertEqual(self.t.load_job("one")["policy"]["profile"], "quality")
        self.assertEqual(self.t.chat_directory()["chats"][0]["chat"]["profile"], "economy")

    def test_retry_preserves_automatic_policy_and_user_effort(self):
        job = dict(id="before", session="b", name="job", auto=True, tier="medium", requested_effort="high",
                   requested_profile="economy", requested_scope="broad", requested_minutes=None)
        with mock.patch.object(self.t, "spawn_run", return_value="next") as spawn:
            self.t.retry_job(job)
            args = spawn.call_args.args
            self.assertEqual(args[1], "auto")
            self.assertEqual(args[-4:], ("b", "high", "economy", "broad"))
            self.t.retry_job(job, up=True)
            self.assertEqual(spawn.call_args.args[1], "heavy")

    def test_race_pins_session_and_deduplicates_workers(self):
        brief = self.t.HOME / "test.md"
        brief.write_text("Goal: review\nEdit: none", encoding="utf-8")
        args = SimpleNamespace(readonly=True, session="b", workdir=None, workers="gemini,codex,gemini", name="review",
                               tier="medium", brief=str(brief), kind="review", project=None, minutes=None)
        with mock.patch.object(self.t, "spawn_run", return_value="race-job") as spawn, mock.patch("sys.stdout", io.StringIO()):
            self.t.cmd_race(args)
            self.assertEqual(spawn.call_count, 2)
            self.assertTrue(all(c.kwargs["session"] == "b" for c in spawn.call_args_list))
            self.change("b", enabled=False)
            with self.assertRaises(ValueError):
                self.t.cmd_race(args)
            self.assertEqual(spawn.call_count, 2)

    def test_directory_exposes_only_chat_metadata(self):
        self.t.save_json(self.t.SESSIONS, {"a": {"title": "Keep", "doing": "private", "activity": ["private"]}})
        self.t.name_session("New name")
        self.assertEqual(self.t.load_json(self.t.SESSIONS, {})["a"]["doing"], "private")
        directory = json.dumps(self.t.chat_directory())
        self.assertIn("New name", directory)
        self.assertNotIn("private", directory)

    def test_native_id_and_window_fallback(self):
        with mock.patch.dict(os.environ, {"CODEX_THREAD_ID": "thread"}, clear=True):
            self.assertEqual(self.t.current_session()["id"], "thread")
        with mock.patch.dict(os.environ, {"GEMINI_CLI_SESSION_ID": "g"}, clear=True):
            self.assertEqual(self.t.current_session()["id"], "g")
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(self.t.current_session()["scope"], "window")
        self.assertNotEqual(self.t.session_key("x" * 90 + "1"), self.t.session_key("x" * 90 + "2"))

    def test_listing_chats_never_reaps_a_job(self):
        self.active()
        with mock.patch.object(self.t, "reap", side_effect=AssertionError):
            self.assertEqual(self.t.chat_directory()["chats"][0]["id"], "a")

    def test_auto_preview_skips_legacy_rank(self):
        with mock.patch.object(self.t, "stats", side_effect=AssertionError), mock.patch("sys.stdout", io.StringIO()):
            self.t.main(["plan", "--text", "Goal: example"])
