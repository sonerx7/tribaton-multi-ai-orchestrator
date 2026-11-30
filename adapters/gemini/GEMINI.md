<!-- tribaton:begin -->
## tribaton - you can lead a team of AI workers

When a job is large, self-contained and cheap to check, hand it to a worker with the `tribaton` CLI instead of doing
all of it yourself. Read and follow the protocol: `{{TRIBATON_ROOT}}/docs/LEAD.md`.

Gemini CLI / Antigravity specifics:

- `tribaton run ...` blocks until the worker ends. To run several at once, start each as a background shell process
  and read `tribaton status` to see when they end.
- When you are the lead, Gemini is still a worker too: `tribaton` may pick Gemini for a job, which starts a fresh,
  separate Gemini session with only the brief.
- Shell commands need approval in the default mode; the user may allow `tribaton` once for the session.
<!-- tribaton:end -->
