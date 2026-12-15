"""A stand-in for a worker CLI, so the full run path can be tested on any OS without an AI account.

    python fake_worker.py <mode> [cli args ignored]
    quota      prints a 429 error and exits 1 (like a worker with no quota)
    busy_fail  answers (mentioning "rate limit"), then fails its task with exit 1
    claude_ok  prints Claude-style stream-json lines and a result
    agy_ok     prints an Antigravity-style JSON result
    echo       prints the prompt from stdin and its own argv as a Claude result
    slow       prints a line every 0.2 s for 60 s (for stop and live-log tests)
"""
import json
import sys
import time
from pathlib import Path

mode = sys.argv[1]
args = sys.argv[2:]


def claude_result(report):
    print(json.dumps({"type": "result", "result": report, "is_error": False, "num_turns": 1,
                      "usage": {"input_tokens": 100, "output_tokens": 20}}))


if mode == "legacy_claude" and args == ["--help"]:
    print("  --output-format <format>  output format")
    sys.exit(0)
if mode == "legacy_codex":
    if args == ["exec", "--help"]:
        print("  --ignore-user-config  skip user configuration")
    elif args != ["login", "status"]:
        sys.exit(1)
    sys.exit(0)
if mode == "quota":
    print("Error 429: RESOURCE_EXHAUSTED - quota exceeded")
    sys.exit(1)
if mode == "claude_ok":
    sys.stdin.read()
    print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": "working on it"}]}}))
    claude_result("fake report: done")
    sys.exit(0)
if mode == "claude_write":
    sys.stdin.read()
    for filename, contents in json.loads(args[0]).items():
        Path(filename).write_bytes(contents.encode("utf-8"))
    claude_result("fake report: wrote files")
    sys.exit(0)
if mode == "busy_fail":  # a healthy worker whose work mentions "rate limit" and whose task failed
    sys.stdin.read()
    print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text",
                                                                     "text": "added retries for rate limit errors"}]}}))
    print("Error: 2 tests failed")
    sys.exit(1)
if mode == "mid_quota":  # works for a while, then runs out of quota in the middle of the job
    sys.stdin.read()
    print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": "half of it is done"}]}}))
    print(json.dumps({"type": "result", "is_error": True, "result": "Error 429: usage limit reached",
                      "usage": {"input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 2}}))
    sys.exit(1)
if mode in ("echo", "legacy_claude"):  # report the prompt and the argv it got, as a Claude result
    prompt = sys.stdin.read()
    report = prompt + " ARGV " + " ".join(args)
    print(json.dumps({"type": "result", "result": report, "is_error": False}))
    sys.exit(0)
if mode in ("agy_ok", "agy_fix"):
    if args == ["models"]:
        print("gemini-3.8-flash-medium\tFake model")
        sys.exit(0)
    if args == ["--help"]:
        print("  --add-dir <path>\n  --settings <file>\n  --output-format <format>")
        sys.exit(0)
    if mode == "agy_fix":
        path = Path("result.txt")
        assert path.read_bytes() == b"wrong\n"
        prompt_file = args[args.index("-p") + 1].split("instructions in ", 1)[1]
        prompt = Path(prompt_file).read_text(encoding="utf-8")
        assert "Your result failed this check:" in prompt and "try again" in prompt
        path.write_bytes(b"fixed\n")
    print(json.dumps({"status": "SUCCESS", "response": "fake gemini report", "usage": {"total_tokens": 42}}))
    sys.exit(0)
if mode == "slow":
    for i in range(300):
        print(f"step {i}", flush=True)
        time.sleep(0.2)
    sys.exit(0)
sys.exit(f"unknown mode {mode}")
