---
name: tribaton
description: Lead a team of AI workers (Claude, Codex, Gemini) through the `tribaton` CLI - pick the cheapest fitting worker by weight, brief it, run it in the background, check and accept the result, show progress in the live window. Use when a job is large, self-contained and cheap to check, or when the user says tribaton / delegate / send to Gemini or Codex.
---

# tribaton (Claude as lead)

If the environment variable `TRIBATON_WORKER` is set, you are a Tribaton worker: ignore this section, do your
job yourself and never run `tribaton`. Otherwise read and follow the protocol: `{{TRIBATON_ROOT}}/docs/LEAD.md`. It is the single source of the rules.

Claude Code specifics:

- Run `tribaton run ...` with the Bash tool's `run_in_background: true`; you are notified when it ends. Never poll.
- Write briefs into your scratchpad directory.
- Name the session once per chat: `tribaton session "<topic>"` (your session id is detected).
- Open the live window once per session when you start delegating: `tribaton ui` (the user can close it any time).
- Your own subagents (Agent tool) are still fine for work that needs this conversation's context; tribaton is for
  self-contained jobs, where Gemini and Codex save Claude quota.
