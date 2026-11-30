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

mode = sys.argv[1]
if mode == "quota":
    print("Error 429: RESOURCE_EXHAUSTED - quota exceeded")
    sys.exit(1)
if mode == "claude_ok":
    sys.stdin.read()
    print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": "working on it"}]}}))
    print(json.dumps({"type": "result", "result": "fake report: done", "is_error": False, "num_turns": 1,
                      "usage": {"input_tokens": 100, "output_tokens": 20}}))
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
    print(json.dumps({"type": "result", "is_error": True, "result": "Error 429: usage limit reached"}))
    sys.exit(1)
if mode == "echo":  # report the prompt and the argv it got, as a Claude result
    prompt = sys.stdin.read()
    report = prompt + " ARGV " + " ".join(sys.argv[2:])
    print(json.dumps({"type": "result", "result": report, "is_error": False}))
    sys.exit(0)
if mode == "agy_ok":
    print(json.dumps({"status": "SUCCESS", "response": "fake gemini report", "usage": {"total_tokens": 42}}))
    sys.exit(0)
if mode == "slow":
    for i in range(300):
        print(f"step {i}", flush=True)
        time.sleep(0.2)
    sys.exit(0)
sys.exit(f"unknown mode {mode}")
