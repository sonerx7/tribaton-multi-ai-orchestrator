"""v3 safety tests with fake workers and a throwaway git repository: per-job worktrees, apply/revert, the automatic
check, the Claude budget and CLI flag drift. Run: python -m unittest discover -s tests"""
import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FAKE = str(Path(__file__).resolve().parent / "fake_worker.py")
HAS_GIT = bool(shutil.which("git"))


def fake(mode: str, *extra: str) -> str:
    return json.dumps([sys.executable, FAKE, mode, *extra])


def writes(**files) -> str:  # a Claude fake that writes these files in its working directory
    return fake("claude_write", json.dumps({k.replace("__", "/"): v for k, v in files.items()}))


class Base(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        (self.home / "routing.json").write_text(json.dumps({"use_git": True}), encoding="utf-8")  # isolation is opt-in
        now = time.strftime("%Y-%m-%dT%H:%M:%S")
        (self.home / "workers.json").write_text(json.dumps({
            "claude": {"available": True, "checked": now, "via": "cli"},
            "codex": {"available": False, "checked": now, "reason": "test"},
            "gemini": {"available": True, "checked": now, "via": "agy", "models": ["gemini-3.8-flash-medium"]}}))
        env = {k: v for k, v in os.environ.items() if not k.startswith("TRIBATON_")}
        self.env = dict(env, TRIBATON_HOME=str(self.home), TRIBATON_BIN_CLAUDE=fake("quota"),
                        TRIBATON_BIN_CODEX=fake("quota"), TRIBATON_BIN_AGY=fake("quota"),
                        TRIBATON_BIN_GEMINI=fake("quota"))

    def run_cli(self, *args, env=None, wait=True):
        cmd = [sys.executable, str(ROOT / "tribaton.py"), *args]
        if not wait:
            return subprocess.Popen(cmd, env=env or self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return subprocess.run(cmd, env=env or self.env, capture_output=True, text=True, timeout=180)

    def job(self, jid):
        return json.loads((self.home / "jobs" / jid / "job.json").read_text(encoding="utf-8"))

    def events(self):
        f = self.home / "events.jsonl"
        return f.read_text(encoding="utf-8") if f.exists() else ""

    def config(self, **values):
        values.setdefault("use_git", True)  # these tests are about the opt-in git isolation
        (self.home / "routing.json").write_text(json.dumps(values), encoding="utf-8")


@unittest.skipUnless(HAS_GIT, "git not installed")
class Isolation(Base):
    def setUp(self):
        super().setUp()
        self.repo = Path(tempfile.mkdtemp())
        self.git("init", "-q")
        for k, v in (("user.name", "t"), ("user.email", "t@t"), ("core.autocrlf", "false")):
            self.git("config", k, v)
        (self.repo / "a.txt").write_bytes(b"base\n")
        (self.repo / "b.txt").write_bytes(b"b\n")
        (self.repo / "check.py").write_bytes(
            b"import sys\nfrom pathlib import Path\nok = Path('result.txt').exists() and "
            b"Path('result.txt').read_text() == 'fixed\\n'\nprint('ok' if ok else 'try again')\nsys.exit(0 if ok else 1)\n")
        self.git("add", "-A")
        self.git("commit", "-qm", "base")
        (self.repo / "b.txt").write_bytes(b"user edit\n")  # an uncommitted change of the user's
        (self.repo / "notes.txt").write_bytes(b"untracked\n")  # an untracked file of the user's
        self.head = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, capture_output=True, text=True,
                              check=True).stdout.strip()

    def run_job(self, jid, brief, claude, **kw):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=claude, **kw)
        return self.run_cli("run", jid, "--tier", "light", "--worker", "claude", "--text", brief, "--workdir",
                            str(self.repo), "--id", jid, env=env)

    def assert_user_state_kept(self):
        self.assertEqual(self.git("rev-parse", "HEAD"), self.head)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), "")  # the index is never touched
        self.assertEqual((self.repo / "b.txt").read_bytes(), b"user edit\n")
        self.assertEqual((self.repo / "notes.txt").read_bytes(), b"untracked\n")

    def test_passing_check_applies_the_patch(self):
        brief = "Goal: x\nEdit: new.txt\nDone when: `python -c \"open('new.txt')\"` passes"
        p = self.run_job("t-iso", brief, writes(**{"new.txt": "hello\n"}))
        job = self.job("t-iso")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertEqual(job["status"], "verified", p.stdout + p.stderr)  # its check passed
        self.assertTrue(job["check"]["passed"], job["check"])
        iso = job["isolation"]
        self.assertEqual((iso["state"], iso["outside_edits"], iso["readonly_wrote"]), ("applied", [], False))
        self.assertTrue(iso["applied"])
        self.assertEqual(job["changed"], ["new.txt"])  # the user's own changes are not the worker's
        self.assertEqual((self.repo / "new.txt").read_bytes(), b"hello\n")
        self.assertFalse(Path(iso["path"]).exists(), "the worktree is removed once applied")
        self.assertTrue((self.home / "jobs" / "t-iso" / "changes.patch").stat().st_size)
        self.assert_user_state_kept()
        self.assertIn("check: `python", self.run_cli("show", "t-iso").stdout)

    def test_outside_edit_waits_then_apply_and_revert(self):
        p = self.run_job("t-out", "Goal: x\nEdit: new.txt", writes(**{"new.txt": "n\n", "other.txt": "o\n"}))
        iso = self.job("t-out")["isolation"]
        self.assertEqual((iso["state"], iso["outside_edits"]), ("waiting", ["other.txt"]), p.stdout + p.stderr)
        self.assertFalse((self.repo / "new.txt").exists(), "the user's tree is untouched until apply")
        self.assertFalse((self.repo / "other.txt").exists())
        self.assert_user_state_kept()
        self.assertIn("other.txt", self.run_cli("diff", "t-out").stdout)
        p = self.run_cli("apply", "t-out")
        self.assertEqual((p.returncode, p.stdout.strip()), (0, "applied"), p.stderr)
        self.assertEqual((self.repo / "other.txt").read_bytes(), b"o\n")
        p = self.run_cli("revert", "t-out")
        self.assertEqual((p.returncode, p.stdout.strip()), (0, "reverted"), p.stderr)
        self.assertFalse((self.repo / "new.txt").exists())
        self.assertFalse((self.repo / "other.txt").exists())
        self.assert_user_state_kept()

    def test_readonly_job_that_writes_waits(self):
        self.run_job("t-ro", "Goal: x\nEdit: none", writes(**{"x.txt": "x\n"}))
        iso = self.job("t-ro")["isolation"]
        self.assertEqual((iso["state"], iso["readonly_wrote"]), ("waiting", True))
        self.assertFalse((self.repo / "x.txt").exists())
        p = self.run_cli("verify", "t-ro", "--reject", "no")
        self.assertEqual(self.job("t-ro")["isolation"]["state"], "discarded", p.stdout + p.stderr)
        self.assertFalse(Path(iso["path"]).exists())

    def test_conflict_leaves_the_tree_untouched(self):
        self.config(apply="manual")
        self.run_job("t-cf", "Goal: x\nEdit: a.txt", writes(**{"a.txt": "worker\n"}))
        self.assertEqual(self.job("t-cf")["isolation"]["state"], "waiting")
        self.assertEqual((self.repo / "a.txt").read_bytes(), b"base\n")
        (self.repo / "a.txt").write_bytes(b"user\n")  # the user changed the same line meanwhile
        p = self.run_cli("apply", "t-cf")
        self.assertEqual(p.returncode, 1, p.stdout)
        self.assertEqual(self.job("t-cf")["isolation"]["state"], "conflict")
        self.assertEqual((self.repo / "a.txt").read_bytes(), b"user\n")
        self.assertEqual(self.git("status", "--porcelain", "a.txt"), "M a.txt")  # no conflict markers, no index
        self.assert_user_state_kept()
        self.assertTrue((self.home / "jobs" / "t-cf" / "changes.patch").stat().st_size)

    def test_auto_rechecks_at_higher_tier_before_applying(self):
        brief = "Goal: Format result\nEdit: result.txt\nDone when: `python check.py` prints ok"
        workers = json.loads((self.home / "workers.json").read_text())
        workers["gemini"]["models"].append("gemini-4-hydrogen-high")
        (self.home / "workers.json").write_text(json.dumps(workers))
        env = dict(self.env, TRIBATON_BIN_CLAUDE=writes(**{"result.txt": "wrong\n"}), TRIBATON_BIN_AGY=fake("agy_fix"))
        p = self.run_cli("run", "fix", "--tier", "auto", "--worker", "claude", "--kind", "code", "--text", brief,
                         "--id", "t-higher", "--workdir", str(self.repo), env=env)
        job = self.job("t-higher")
        self.assertEqual([(h["tier"], h["outcome"]) for h in job["hops"]],
                         [("medium", "check failed"), ("heavy", "done")], p.stdout + p.stderr)
        self.assertTrue(job["check"]["passed"])
        self.assertEqual(job["isolation"]["state"], "applied")
        self.assert_user_state_kept()

    def test_failed_check_is_fixed_by_the_next_ai(self):
        brief = "Goal: x\nEdit: result.txt\nDone when: `python check.py` prints ok"
        p = self.run_job("t-fix", brief, writes(**{"result.txt": "wrong\n"}), TRIBATON_BIN_AGY=fake("agy_fix"))
        job = self.job("t-fix")
        self.assertEqual([(h["worker"], h["outcome"]) for h in job["hops"]],
                         [("claude", "check failed"), ("gemini", "done")], p.stdout + p.stderr)
        self.assertTrue(job["check"]["passed"], job["check"])
        self.assertEqual(job["isolation"]["state"], "applied")
        self.assertEqual((self.repo / "result.txt").read_bytes(), b"fixed\n")
        self.assert_user_state_kept()

    def test_failed_check_without_fix_is_not_applied(self):
        self.config(fix_on_fail=False)
        brief = "Goal: x\nEdit: result.txt\nDone when: `python check.py` prints ok"
        p = self.run_job("t-nofix", brief, writes(**{"result.txt": "wrong\n"}))
        self.assertEqual(p.returncode, 1, p.stdout)
        job = self.job("t-nofix")
        self.assertEqual((job["check"]["passed"], job["isolation"]["state"]), (False, "waiting"))
        self.assertIn("try again", job["check"]["tail"])
        self.assertFalse((self.repo / "result.txt").exists())

    def test_child_waits_until_the_parent_is_applied(self):
        self.config(apply="manual")
        self.run_job("t-par", "Goal: x\nEdit: new.txt", writes(**{"new.txt": "n\n"}))
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        child = self.run_cli("run", "kid", "--tier", "light", "--worker", "claude", "--text", "Goal: y\nEdit: none",
                             "--workdir", str(self.repo), "--id", "t-kid", "--after", "t-par", env=env, wait=False)
        try:
            for _ in range(100):
                if "waiting for the lead to apply" in self.events():
                    break
                time.sleep(0.2)
            self.assertIn("waiting for the lead to apply", self.events())
            self.assertEqual(self.job("t-kid")["status"], "queued")
            self.assertEqual(self.run_cli("apply", "t-par").returncode, 0)
            child.wait(timeout=120)
        finally:
            if child.poll() is None:
                child.kill()
        self.assertEqual(self.job("t-kid")["status"], "done")
        self.assertEqual(self.job("t-kid")["isolation"]["state"], "nothing to apply")

    def test_clean_removes_worktrees_of_ended_jobs(self):
        self.config(apply="manual")
        self.run_job("t-cl", "Goal: x\nEdit: new.txt", writes(**{"new.txt": "n\n"}))
        wt = Path(self.job("t-cl")["isolation"]["path"])
        self.assertTrue(wt.exists())
        self.run_cli("clean", "--days", "30")
        self.assertFalse(wt.exists())
        self.assertEqual(self.job("t-cl")["isolation"]["state"], "waiting")  # unapplied work is kept
        self.assertEqual(self.run_cli("apply", "t-cl").returncode, 0)  # and still applies from the patch
        self.assertTrue((self.repo / "new.txt").exists())

    def test_outside_git_runs_in_place(self):
        plain = Path(tempfile.mkdtemp())
        env = dict(self.env, TRIBATON_BIN_CLAUDE=writes(**{"new.txt": "n\n"}))
        self.run_cli("run", "p", "--tier", "light", "--worker", "claude", "--text", "Goal: x\nEdit: new.txt",
                     "--workdir", str(plain), "--id", "t-plain", env=env)
        self.assertNotIn("isolation", self.job("t-plain"))
        self.assertTrue((plain / "new.txt").exists())
        self.assertIn("not a git repo: no isolation", self.events())


class Budget(Base):
    def test_budget_blocks_claude(self):
        # the cap is off by default: the user sets one
        (self.home / "routing.json").write_text(json.dumps({"claude_daily_tokens": 2000000, "use_git": True}),
                                                encoding="utf-8")
        today = dt.datetime.now().isoformat(timespec="seconds")
        (self.home / "ledger.tsv").write_text(
            "\t".join([today, "p", "big", "claude", "opus", "done", "60", "1500000", "500000", "2000000"]) + "\n",
            encoding="utf-8")
        workers = json.loads((self.home / "workers.json").read_text())
        workers["gemini"]["available"] = False
        (self.home / "workers.json").write_text(json.dumps(workers))
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("claude_ok"))
        p = self.run_cli("run", "b", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-bud",
                         "--workdir", tempfile.mkdtemp(), env=env)
        job = self.job("t-bud")
        self.assertEqual(job["status"], "failed", p.stdout)
        self.assertIn("Claude worker budget for today used up", job["summary"])
        self.assertIn("Claude worker budget for today used up", self.events())
        self.assertIn("2,000,000 of 2,000,000", self.run_cli("status").stdout)
        s = json.loads(self.run_cli("status", "--json").stdout)
        self.assertEqual(s["totals"]["claude_budget"], {"used": 2000000, "limit": 2000000})


class FlagDrift(Base):
    def test_missing_optional_flag_is_dropped_and_required_one_disables(self):
        env = dict(self.env, TRIBATON_BIN_CLAUDE=fake("legacy_claude"), TRIBATON_BIN_CODEX=fake("legacy_codex"),
                   TRIBATON_BIN_AGY=fake("agy_ok"))
        out = self.run_cli("doctor", env=env).stdout
        self.assertIn("WARNING: Claude CLI no longer lists --safe-mode (left out", out)
        self.assertIn("no longer lists -o (required", out)
        ws = json.loads((self.home / "workers.json").read_text())
        self.assertEqual(sorted(ws["claude"]["missing_flags"]),
                         ["--effort", "--no-session-persistence", "--safe-mode", "--tools"])
        self.assertTrue(ws["claude"]["available"])
        self.assertFalse(ws["codex"]["available"])
        self.assertIn("-o", ws["codex"]["reason"])
        self.assertEqual(ws["gemini"]["missing_flags"], [])
        state = json.loads(self.run_cli("status", "--json", env=env).stdout)
        self.assertIn("--tools", next(w for w in state["workers"] if w["id"] == "claude")["missing_flags"])
        self.run_cli("run", "old", "--tier", "light", "--worker", "claude", "--text", "Goal: x", "--id", "t-old",
                     "--workdir", tempfile.mkdtemp(), env=env)
        argv = (self.home / "jobs" / "t-old" / "out.txt").read_text(encoding="utf-8").rsplit(" ARGV ", 1)[1]
        for flag in ("--safe-mode", "--tools", "--no-session-persistence", "--effort"):
            self.assertNotIn(flag, argv)
        self.assertIn("--output-format", argv)


if __name__ == "__main__":
    unittest.main()
