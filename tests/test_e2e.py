"""End-to-end tests with fake workers: quota fallback, stop, live log, and the window's HTTP API.
Runs on Windows, macOS and Linux without any AI account. Run: python -m unittest discover -s tests"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from isolated_tribaton import load_test_cli
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FAKE = str(Path(__file__).resolve().parent / "fake_worker.py")


def fake(mode: str) -> str:
    return json.dumps([sys.executable, FAKE, mode])


class E2E(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.work = Path(tempfile.mkdtemp())
        now = time.strftime("%Y-%m-%dT%H:%M:%S")
        (self.home / "workers.json").write_text(json.dumps({
            "claude": {"available": True, "checked": now, "via": "cli"},
            "codex": {"available": False, "checked": now, "reason": "test"},
            "gemini": {"available": True, "checked": now, "via": "agy", "models": ["gemini-3.8-flash-medium"]}}))
        # every worker is a fake that fails by default, so a test can never reach a real AI account
        self.env = dict(os.environ, TRIBATON_HOME=str(self.home), TRIBATON_BIN_CLAUDE=fake("quota"),
                        TRIBATON_BIN_CODEX=fake("quota"), TRIBATON_BIN_AGY=fake("quota"),
                        TRIBATON_BIN_GEMINI=fake("quota"))

    def run_cli(self, *args, env=None, wait=True):
        cmd = [sys.executable, str(ROOT / "tribaton.py"), *args]
        if not wait:
            return subprocess.Popen(cmd, env=env or self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return subprocess.run(cmd, env=env or self.env, capture_output=True, text=True, timeout=120)

    def job(self, jid):
        for _ in range(40):  # Windows: the runner may be replacing the file this very moment
            try:
                return json.loads((self.home / "jobs" / jid / "job.json").read_text(encoding="utf-8"))
            except PermissionError:
                time.sleep(0.025)
        return json.loads((self.home / "jobs" / jid / "job.json").read_text(encoding="utf-8"))

    def test_quota_falls_back_to_next_worker(self):
        env = dict(self.env, TRIBATON_BIN_AGY=fake("quota"), TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        p = self.run_cli("run", "fallback", "--tier", "light", "--text", "Goal: test", "--workdir", str(self.work),
                         "--id", "t-fallback", env=env)
        out = json.loads(p.stdout.strip().splitlines()[-1])
        self.assertEqual((out["status"], out["worker"]), ("done", "claude"), p.stdout)
        workers = json.loads((self.home / "workers.json").read_text())
        self.assertTrue(workers["gemini"]["cooldown_until"], "gemini should cool down after a 429")
        self.assertEqual(self.job("t-fallback")["tries"], ["gemini:gemini-3.8-flash-medium", "claude:haiku"])
        self.assertIn("fake report", self.job("t-fallback")["summary"])
        hops = self.job("t-fallback")["hops"]
        self.assertEqual([(h["worker"], h["outcome"]) for h in hops], [("gemini", "no quota"), ("claude", "done")])

    def test_auto_profile_and_effort(self):
        result = self.run_cli("modules", "--profile", "economy", "--directory", str(self.work))
        self.assertEqual(result.returncode, 0, result.stderr)
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("echo"))
        brief = "Goal: list test cases\nRead: a.py\nEdit: none"
        preview = self.run_cli("plan", "--text", brief, "--kind", "test", "--workdir", str(self.work))
        self.assertTrue(json.loads(preview.stdout)["keep_with_lead"])
        self.assertFalse((self.home / "jobs").exists())
        p = self.run_cli("run", "auto", "--tier", "auto", "--kind", "test", "--worker", "claude",
                         "--effort", "high", "--text", brief, "--id", "t-auto", "--workdir", str(self.work), env=env)
        self.assertEqual(p.returncode, 0, p.stderr)
        job = self.job("t-auto")
        self.assertEqual((job["tier"], job["effort"], job["policy"]["profile"]), ("light", "high", "economy"))
        self.assertIn("Tester.", (self.home / "jobs/t-auto/out.txt").read_text(encoding="utf-8"))

    def test_live_settings_drain(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("slow"))
        proc = self.run_cli("run", "live", "--tier", "auto", "--worker", "claude", "--text", "Goal: support",
                            "--workdir", str(self.work), "--id", "t-live", env=env, wait=False)
        try:
            for _ in range(100):
                if (self.home / "jobs/t-live/raw.txt").exists():
                    break
                time.sleep(.1)
            self.assertEqual(self.job("t-live")["status"], "running")
            queued = self.run_cli("modules", "--disable", "roles")
            self.assertEqual(json.loads(queued.stdout)["pending"]["ids"], ["t-live"])
            live = self.run_cli("modules", "--activate", "--confirm")
            self.assertFalse(json.loads(live.stdout)["optimizer"]["roles"])
            self.assertTrue(self.job("t-live")["policy"]["roles"])
            self.assertIsNone(proc.poll())
            self.run_cli("modules", "--profile", "quality")
        finally:
            self.run_cli("stop", "t-live", env=env)
            proc.wait(timeout=30)
        st = json.loads((self.home / "settings.json").read_text(encoding="utf-8"))
        self.assertNotIn("pending", st)
        self.assertEqual(st["optimizer"]["profile"], "quality")

    def test_pinned_worker_does_not_fall_through_to_another_provider(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"), TRIBATON_BIN_AGY=fake("agy_ok"))
        p = self.run_cli("run", "pin", "--tier", "auto", "--worker", "codex", "--text", "Goal: code",
                         "--workdir", str(self.work), "--id", "t-pin", env=env)
        self.assertEqual(p.returncode, 1)
        self.assertEqual(self.job("t-pin")["tries"], [])

    def test_gemini_success_records_tokens(self):
        env = dict(self.env, TRIBATON_BIN_AGY=fake("agy_ok"))
        p = self.run_cli("run", "gem", "--tier", "light", "--text", "Goal: test", "--workdir", str(self.work),
                         "--id", "t-gem", env=env)
        out = json.loads(p.stdout.strip().splitlines()[-1])
        self.assertEqual((out["status"], out["worker"], out["tokens"]["total"]), ("done", "gemini", 42))

    def test_stop_kills_a_running_job_and_log_streams(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("slow"))
        proc = self.run_cli("run", "slow", "--tier", "light", "--worker", "claude", "--text", "Goal: test",
                            "--workdir", str(self.work), "--id", "t-slow", env=env, wait=False)
        raw = self.home / "jobs" / "t-slow" / "raw.txt"
        for _ in range(100):  # wait until output streams to disk while the job runs
            if raw.exists() and "step 2" in raw.read_text(encoding="utf-8", errors="replace"):
                break
            time.sleep(0.1)
        self.assertEqual(self.job("t-slow")["status"], "running")
        self.assertIn("step 2", raw.read_text(encoding="utf-8"))
        self.run_cli("stop", "t-slow", env=env)
        proc.wait(timeout=30)
        job = self.job("t-slow")
        self.assertEqual(job["status"], "killed")
        self.assertIn("stopped", job["summary"])


    def test_normal_mode_forbids_subagents_and_blocks_claude_tool(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("echo"))
        self.run_cli("run", "n", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-n",
                     "--workdir", str(self.work), env=env)
        out = (self.home / "jobs" / "t-n" / "out.txt").read_text(encoding="utf-8")
        self.assertIn("Do not start subagents", out)
        self.assertIn(" Agent ", out + " ")

    def test_fast_mode_allows_subagents(self):
        self.run_cli("settings", "--speed", "fast")
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("echo"))
        self.run_cli("run", "f", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-f",
                     "--workdir", str(self.work), env=env)
        out = (self.home / "jobs" / "t-f" / "out.txt").read_text(encoding="utf-8")
        self.assertIn("at most 5 at a time", out)
        self.assertNotIn(" Agent ", out + " ")
        self.assertEqual(self.job("t-f")["subagents"], "on")

    def test_parallel_limit_queues_second_job(self):
        # a limit the user set by hand still holds: one job per worker at a time
        self.run_cli("settings", "--worker", "claude", "--parallel", "1")
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("slow"))
        args = ("--tier", "light", "--worker", "claude", "--text", "Goal: x", "--workdir", str(self.work))
        p1 = self.run_cli("run", "a", *args, "--id", "t-a", env=env, wait=False)
        for _ in range(100):
            if (self.home / "jobs" / "t-a" / "job.json").exists() and self.job("t-a")["status"] == "running":
                break
            time.sleep(0.1)
        p2 = self.run_cli("run", "b", *args, "--id", "t-b", env=env, wait=False)
        time.sleep(4)
        self.assertEqual(self.job("t-b")["status"], "queued")
        self.run_cli("stop", "t-a", env=env)
        for _ in range(100):
            if self.job("t-b")["status"] == "running":
                break
            time.sleep(0.2)
        self.assertEqual(self.job("t-b")["status"], "running")
        self.run_cli("stop", "t-b", env=env)
        p1.wait(timeout=30)
        p2.wait(timeout=30)


    def test_jobs_editing_the_same_file_never_run_together(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("slow"), TRIBATON_BIN_AGY=fake("agy_ok"))
        p1 = self.run_cli("run", "a", "--tier", "light", "--worker", "claude", "--text", "Goal: x\nEdit: notes.md only",
                          "--id", "t-e1", "--workdir", str(self.work), env=env, wait=False)
        for _ in range(100):
            if (self.home / "jobs" / "t-e1" / "job.json").exists() and self.job("t-e1")["status"] == "running":
                break
            time.sleep(0.1)
        p2 = self.run_cli("run", "b", "--tier", "light", "--worker", "gemini", "--text", "Goal: y\nEdit: notes.md",
                          "--id", "t-e2", "--workdir", str(self.work), env=env, wait=False)
        time.sleep(4)
        self.assertEqual(self.job("t-e2")["status"], "queued")  # other worker is free, but the file is taken
        self.run_cli("stop", "t-e1", env=env)
        p2.wait(timeout=60)
        self.assertEqual(self.job("t-e2")["status"], "done")
        p1.wait(timeout=30)

    def test_hook_records_the_leads_own_work(self):
        (self.home / "on").write_text("x")  # hooks only work while Tribaton is on
        def hook(payload):
            return subprocess.run([sys.executable, str(ROOT / "tribaton.py"), "hook"], input=json.dumps(payload),
                                  env=self.env, capture_output=True, text=True, timeout=30)
        hook({"session_id": "c1", "hook_event_name": "UserPromptSubmit", "prompt": "fix the parser", "cwd": "x"})
        for _ in range(2):
            hook({"session_id": "c1", "hook_event_name": "PostToolUse", "tool_name": "Edit",
                  "tool_input": {"file_path": "src/parser.py"}})
        hook({"session_id": "c1", "hook_event_name": "PostToolUse", "tool_name": "Read", "tool_input": {}})
        p = subprocess.run([sys.executable, str(ROOT / "tribaton.py"), "hook"], input="not json", env=self.env,
                           capture_output=True, text=True, timeout=30)
        self.assertEqual((p.returncode, p.stdout), (0, ""))  # a hook never breaks or talks into the chat
        row = json.loads((self.home / "sessions.json").read_text(encoding="utf-8"))["c1"]
        self.assertEqual((row["title"], row["doing"], row["busy"]), ("fix the parser", "Editing parser.py", True))
        self.assertEqual(row["activity"], [{"t": row["activity"][0]["t"], "text": "Editing parser.py", "n": 2}])

    def test_clean_keeps_running_jobs_and_stats(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"), TRIBATON_SESSION="old-chat")
        self.run_cli("run", "old", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-old",
                     "--workdir", str(self.work), env=env)
        running = self.home / "jobs" / "t-live"
        running.mkdir(parents=True)
        (running / "job.json").write_text(json.dumps({"id": "t-live", "status": "running", "session": "s2"}))
        p = self.run_cli("clean", "--all", env=env)
        self.assertIn("removed 1 finished job", p.stdout)
        self.assertFalse((self.home / "jobs" / "t-old").exists())
        self.assertTrue(running.exists())
        self.assertTrue((self.home / "ledger.tsv").read_text(encoding="utf-8").strip())  # stats survive

    def test_mid_job_quota_hands_the_rest_to_the_next_ai(self):
        env = dict(self.env, TRIBATON_BIN_AGY=fake("agy_ok"), TRIBATON_BIN_CLAUDE=fake("mid_quota"))
        p = self.run_cli("run", "half", "--tier", "light", "--kind", "review", "--text", "Goal: x", "--id", "t-half",
                         "--workdir", str(self.work), env=env)
        job = self.job("t-half")
        self.assertEqual(job["tokens"]["total"], 17 + 42)
        self.assertEqual(job["tokens"]["cached"], 2)
        rows = [r.split("\t") for r in (self.home / "ledger.tsv").read_text(encoding="utf-8").splitlines()]
        self.assertEqual([(r[3], r[9]) for r in rows], [("claude", "17"), ("gemini", "42")])
        self.assertEqual([(h["worker"], h["outcome"]) for h in job["hops"]], [("claude", "no quota"), ("gemini", "done")],
                         p.stdout)
        self.assertEqual(job["handoffs"], 1)
        self.assertTrue(json.loads((self.home / "workers.json").read_text())["claude"]["cooldown_until"])

    def test_hand_reissued_job_links_to_failed_one(self):
        env = dict(self.env, TRIBATON_SESSION="chat-r", TRIBATON_BIN_CLAUDE=fake("busy_fail"))
        args = ("--tier", "light", "--worker", "claude", "--text", "Goal: x", "--workdir", str(self.work))
        self.run_cli("run", "sacore-fixes", *args, "--id", "t-r1", env=env)
        env2 = dict(env, TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        self.run_cli("run", "sacore-fixes-r2", *args, "--id", "t-r2", env=env2)
        self.assertEqual(self.job("t-r1")["status"], "failed")
        self.assertEqual(self.job("t-r2")["retry_of"], "t-r1")

    def test_lead_subagent_is_redirected_only_when_it_should_be(self):
        t = load_test_cli()
        t.ON_FLAG.parent.mkdir(parents=True, exist_ok=True)
        t.ON_FLAG.write_text("x")  # pretend `tribaton on`
        t.load_json_orig = t.load_json
        workers = {"gemini": {"available": True}, "codex": {"available": False}}
        orig = t.load_json
        t.load_json = lambda p, default: workers if p == t.WORKERS else orig(p, default)
        try:
            job = {"tool_input": {"description": "Refactor the router", "subagent_type": "general-purpose"}}
            self.assertFalse(t.should_redirect(job))  # off by default: the lead decides
            t.save_json(t.SETTINGS, {"auto_delegate": True})
            self.assertTrue(t.should_redirect(job))
            self.assertFalse(t.should_redirect({"tool_input": {"description": "context: our plan"}}))
            self.assertFalse(t.should_redirect({"tool_input": {"description": "x", "subagent_type": "Explore"}}))
            workers["gemini"]["available"] = False  # no free worker AI: the lead keeps its helper
            self.assertFalse(t.should_redirect(job))
        finally:
            t.load_json = orig

    def test_waits_for_busy_cheaper_ai_instead_of_claude(self):
        self.run_cli("settings", "--worker", "gemini", "--parallel", "1")  # Gemini full after one job
        env = dict(self.env, TRIBATON_BIN_AGY=fake("slow"), TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        p1 = self.run_cli("run", "g1", "--tier", "light", "--worker", "gemini", "--text", "Goal: x", "--id", "t-g1",
                          "--workdir", str(self.work), env=env, wait=False)
        for _ in range(100):
            if (self.home / "jobs" / "t-g1" / "job.json").exists() and self.job("t-g1")["status"] == "running":
                break
            time.sleep(0.1)
        p2 = self.run_cli("run", "g2", "--tier", "light", "--text", "Goal: y", "--id", "t-g2",
                          "--workdir", str(self.work), env=env, wait=False)
        time.sleep(4)
        self.assertEqual(self.job("t-g2")["status"], "queued")  # Claude is free, but Gemini is only busy
        self.run_cli("stop", "t-g1", env=env)
        for _ in range(100):
            if self.job("t-g2").get("worker") == "gemini":
                break
            time.sleep(0.2)
        self.assertEqual(self.job("t-g2")["worker"], "gemini")
        self.run_cli("stop", "t-g2", env=env)
        p1.wait(timeout=30)
        p2.wait(timeout=30)

    def test_hook_does_nothing_while_tribaton_is_off(self):
        payload = {"session_id": "off1", "hook_event_name": "UserPromptSubmit", "prompt": "hi", "cwd": "x"}
        p = subprocess.run([sys.executable, str(ROOT / "tribaton.py"), "hook"], input=json.dumps(payload),
                           env=self.env, capture_output=True, text=True, timeout=30)
        self.assertEqual((p.returncode, p.stdout), (0, ""))
        self.assertFalse((self.home / "sessions.json").exists())

    def test_worker_cannot_start_jobs(self):
        env = dict(self.env, TRIBATON_WORKER="job-1")
        p = self.run_cli("run", "nested", "--tier", "light", "--text", "x", "--workdir", str(self.work), env=env)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("workers do the job themselves", p.stdout + p.stderr)

    def test_lean_claude_worker_flags(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("echo"))
        self.run_cli("run", "lean", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-lean",
                     "--workdir", str(self.work), env=env)
        out = (self.home / "jobs" / "t-lean" / "out.txt").read_text(encoding="utf-8")
        self.assertIn("--safe-mode", out)
        self.assertIn("Read,Edit,Write,Bash,Grep,Glob", out)
        self.assertIn("--effort low", out)  # light tier: Haiku at low effort

    def test_dependency_started_before_its_parent_exists(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"), TRIBATON_SESSION="chat-42")
        args = ("--tier", "light", "--worker", "claude", "--text", "Goal: x", "--workdir", str(self.work))
        child = self.run_cli("run", "child", *args, "--id", "t-child", "--after", "t-parent", env=env, wait=False)
        time.sleep(1.5)
        self.run_cli("run", "parent", *args, "--id", "t-parent", env=env)
        child.wait(timeout=60)
        self.assertEqual(self.job("t-child")["status"], "done")
        self.assertEqual(self.job("t-child")["session"], "chat-42")


    def test_failed_task_is_not_a_quota_problem(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("busy_fail"))
        self.run_cli("run", "busy", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-busy",
                     "--workdir", str(self.work), env=env)
        job = self.job("t-busy")
        self.assertEqual(job["status"], "failed")
        self.assertEqual([(h["worker"], h["outcome"]) for h in job["hops"]], [("claude", "failed")])
        workers = json.loads((self.home / "workers.json").read_text())
        self.assertFalse(workers["claude"].get("cooldown_until"), "a worker that answered must not rest")

    def test_show_prints_any_character_through_a_pipe(self):
        d = self.home / "jobs" / "t-tick"
        d.mkdir(parents=True)
        (d / "job.json").write_text(json.dumps({"id": "t-tick", "name": "tick", "status": "done"}), encoding="utf-8")
        (d / "out.txt").write_text("✓ all checks pass", encoding="utf-8")
        env = {k: v for k, v in self.env.items() if k not in ("PYTHONIOENCODING", "PYTHONUTF8")}
        p = subprocess.run([sys.executable, str(ROOT / "tribaton.py"), "show", "t-tick"], env=env,
                           capture_output=True, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("✓ all checks pass", p.stdout.decode("utf-8"))

    def test_clean_never_deletes_an_unreadable_job(self):
        for jid, text in (("t-bad", "{not json"), ("t-nostatus", '{"id": "t-nostatus"}')):
            (self.home / "jobs" / jid).mkdir(parents=True)
            (self.home / "jobs" / jid / "job.json").write_text(text, encoding="utf-8")
        self.run_cli("clean", "--all")
        self.assertTrue((self.home / "jobs" / "t-bad").exists())
        self.assertTrue((self.home / "jobs" / "t-nostatus").exists())

    def test_dependency_that_failed_fails_the_waiting_job(self):
        d = self.home / "jobs" / "t-dep"
        d.mkdir(parents=True)
        (d / "job.json").write_text(json.dumps({"id": "t-dep", "name": "parent", "status": "failed"}))
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        p = self.run_cli("run", "kid", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-kid",
                         "--after", "t-dep", "--workdir", str(self.work), env=env)
        self.assertNotEqual(p.returncode, 0)
        job = self.job("t-kid")
        self.assertEqual((job["status"], job["worker"]), ("failed", ""))
        self.assertIn("dependency parent did not succeed", job["summary"])


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # An unrelated import must never direct writes to the real state directory.
        cls.t = load_test_cli()
        jid = "t-api"
        d = cls.t.JOBS / jid
        d.mkdir(parents=True, exist_ok=True)
        (d / "raw.txt").write_text('line one\n{"type":"assistant","message":{"content":[{"type":"tool_use",'
                                   '"name":"Read","input":{"file_path":"src/a.py"}}]}}\n', encoding="utf-8")
        cls.t.save_job({"id": jid, "name": "api", "status": "done", "worker": "gemini",
                        "tokens": {"total": 10}, "created": cls.t.now()})
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), cls.t.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=10) as r:
            return r.read().decode("utf-8")

    def post(self, path, body, header=True):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST",
                                     headers={"X-Tribaton": "1"} if header else {})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read())

    def test_state_and_totals(self):
        s = json.loads(self.get("/api/state"))
        self.assertEqual(s["totals"]["offloaded_tokens"], 10)
        self.assertEqual(s["jobs"][0]["id"], "t-api")

    def test_log_is_readable(self):
        log = json.loads(self.get("/api/log?id=t-api&from=0"))
        self.assertIn("line one", log["text"])
        self.assertIn("Reading a.py", log["text"])  # plain words, not JSON
        self.assertGreater(log["next"], 0)

    def test_post_needs_header(self):
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.post("/api/job/t-api/verify", {"ok": True}, header=False)
        self.assertEqual(cm.exception.code, 403)

    def test_optimizer_preview_and_assets(self):
        self.assertIn("optimizer.js", self.get("/"))
        self.assertIn("renderOptimizer", self.get("/optimizer.js"))
        before = json.loads(self.get("/api/settings"))
        preview = self.post("/api/settings", {"action": "preview", "optimizer": {"learning": True}})
        self.assertEqual(preview["risk"]["changes"], ["learning"])
        self.assertEqual(json.loads(self.get("/api/settings")), before)
        with self.assertRaises(urllib.error.HTTPError):
            self.post("/api/settings", {"optimizer": {"learning": 1}})

    def test_chat_api_protects_other_sessions(self):
        body = dict(session="chat-api", revision=0, enabled=False)
        with self.assertRaises(urllib.error.HTTPError):
            self.post("/api/chat", body, header=False)
        preview = self.post("/api/chat", dict(body, action="preview"))
        self.assertEqual(preview["risk"]["ids"], [])
        self.assertFalse(self.post("/api/chat", body)["enabled"])
        with self.assertRaises(urllib.error.HTTPError):
            self.post("/api/chat", body)
        state = json.loads(self.get("/api/settings"))
        self.assertFalse(state["chats"]["chat-api"]["enabled"])
        self.assertNotIn("other-chat", state["chats"])

    def test_settings_api(self):
        st = self.post("/api/settings", {"speed": "fast"})
        self.assertEqual(st["workers"]["gemini"]["subagents"], "on")
        st = self.post("/api/settings", {"worker": "gemini", "subagents": "off", "max_parallel": 2})
        self.assertEqual((st["workers"]["gemini"]["subagents"], st["workers"]["gemini"]["max_parallel"]), ("off", 2))
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.post("/api/settings", {"speed": "warp"})
        self.assertEqual(cm.exception.code, 400)
        self.post("/api/settings", {"speed": "normal"})

    def test_verify_from_window(self):
        self.assertTrue(self.post("/api/job/t-api/verify", {"ok": True, "note": "looks right"})["ok"])
        self.assertEqual(self.t.load_job("t-api")["status"], "verified")

    def test_apply_and_revert_need_an_isolated_patch(self):
        for act in ("apply", "revert"):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.post(f"/api/job/t-api/{act}", {})
            self.assertEqual(cm.exception.code, 409)
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.post(f"/api/job/t-api/{act}", {}, header=False)
            self.assertEqual(cm.exception.code, 403)
        s = json.loads(self.get("/api/state"))
        self.assertEqual(set(s["totals"]["claude_budget"]), {"used", "limit"})
        self.assertIn("missing_flags", s["workers"][0])

    def test_foreign_host_header_is_refused(self):  # DNS rebinding: a page on evil.example pointed at 127.0.0.1
        for method, data in (("GET", None), ("POST", b"{}")):
            req = urllib.request.Request(self.base + "/api/state", data=data, method=method,
                                         headers={"Host": "evil.example:7337", "X-Tribaton": "1"})
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(req, timeout=10)
            self.assertEqual(cm.exception.code, 403)

    def test_bad_ids_and_bodies(self):
        for bad in ("../x", "*", "t-api%2F..%2F.."):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.get(f"/api/log?id={bad}&from=0")
            self.assertEqual(cm.exception.code, 404)
        for path, body in (("/api/job/t-api/verify", [1]), ("/api/settings", "fast"), ("/api/clean", 5)):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.post(path, body)
            self.assertEqual(cm.exception.code, 400, path)

    def test_ui_served_and_nothing_outside(self):
        self.assertIn("<html", self.get("/").lower())
        with self.assertRaises(urllib.error.HTTPError):
            self.get("/../tribaton.py")


if __name__ == "__main__":
    unittest.main()
