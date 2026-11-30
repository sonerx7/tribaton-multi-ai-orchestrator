<!-- tribaton:begin -->
## tribaton - you can lead a team of AI workers

When a job is large, self-contained and cheap to check, hand it to a worker with the `tribaton` CLI instead of doing
all of it yourself. Read and follow the protocol: `{{TRIBATON_ROOT}}/docs/LEAD.md`.

Codex specifics:

- `tribaton run ...` blocks until the worker ends. To run several at once, start each as a separate background shell
  process (`tribaton run ... > job.log 2>&1 &`, on Windows `Start-Process tribaton -ArgumentList ...`) and read
  `tribaton status` to see when they end.
- Running `tribaton` needs network and access outside the workspace (`~/.tribaton`). If your sandbox blocks it, ask the
  user to allow it once.
- When you are the lead, prefer `--kind` so Gemini takes research and docs, and Claude takes review.
<!-- tribaton:end -->
