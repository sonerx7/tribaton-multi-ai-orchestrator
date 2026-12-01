---
name: tribaton
description: Lead a team of AI workers (Claude, Codex, Gemini) through the `tribaton` CLI - pick the cheapest fitting worker by weight, brief it, run it in the background, check and accept the result, show progress in the live window. `/tribaton on` starts it and prints the window address, `/tribaton off` stops it, `/tribaton status` shows the AIs and jobs. Use when a job is large, self-contained and cheap to check, or when the user says tribaton / delegate / send to Gemini or Codex.
argument-hint: "[on | off | status]"
---

# tribaton (Claude as lead)

If the environment variable `TRIBATON_WORKER` is set, you are a Tribaton worker: ignore this section, do your
job yourself and never run `tribaton`.

## Commands: /tribaton on | off | status

When the user gives one of these words as the argument, run only that and reply with its output in a few lines:

- `on` -> `tribaton on` (checks the AIs, starts the window server; no window pops up). Give the user the address it
  prints (http://127.0.0.1:7337/ by default) and which AIs are ready or off and why.
- `off` -> `tribaton off` (stops the window server; running jobs finish on their own).
- `status` -> `tribaton status`.

If `tribaton` is not found, run `python {{TRIBATON_ROOT}}/tribaton.py <same args>` instead.

## Leading

Otherwise read and follow the protocol: `{{TRIBATON_ROOT}}/docs/LEAD.md`. It is the single source of the rules.

Claude Code specifics:

- Run `tribaton run ...` with the Bash tool's `run_in_background: true`; you are notified when it ends. Never poll.
- After `tribaton retry` or `tribaton race` (they return at once), start `tribaton wait <ids>` with
  `run_in_background: true`, so you are told when they end.
- Write briefs into your scratchpad directory.
- Put one backticked check command on the `Done when:` line. Use `tribaton show <id>` for the check result and
  `tribaton diff <id>` to review a Git job's patch. Use `tribaton apply <id>` for a waiting patch.
- Name the session once per chat: `tribaton session "<topic>"` (your session id is detected).
- Start Tribaton once per session when you begin delegating: `tribaton on`.
- At each phase change of your own work run `tribaton step "<phase>"` (not per tool call).
- Self-contained jobs go through `tribaton run` first (Gemini and Codex save Claude quota). Start one of your own
  Claude subagents (Agent tool) only when the job truly needs this conversation's context, and say why in one line.
- `tribaton status` shows the daily Claude worker token budget.
