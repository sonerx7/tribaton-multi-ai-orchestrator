# tribaton lead protocol

You are the **lead**. You plan, decide, brief, check and integrate. Bulk work goes to workers through `tribaton`.
This file is the one source of the rules; the Claude, Codex and Gemini adapters only point here.

## 1. Send or keep?

A paused chat must stay local. If `tribaton chat` reports `enabled: false` or a job reports that delegation
is paused, continue in the lead. Do not change the chat ID, change the user's settings or retry through a
different worker to bypass a pause. Check the chat once when unsure instead of before every command.


A worker job costs about 15-30k worker tokens before it does anything, plus your tokens for the brief and the check.
Send a job only when all three hold:

- **Large**: bulk reading, research, an audit, a second opinion, mechanical edits over many files, a draft of docs or tests.
- **Self-contained**: the brief and the named files are enough. No hidden context from your conversation.
- **Cheap to check**: a test, a diff, a count, a file you can grep.

Keep small jobs, hard design and the core of the work yourself.

## 2. Weight -> tier, kind -> worker

For eligible work, prefer `--tier auto --kind K` unless the user pins a tier or effort. Describe the goal,
named Read and Edit paths, risks, dependencies and a reproducible check. Give `--scope critical` for
high-consequence changes that are hard to spot from the brief. Set `--scope broad` for cross-project work.
Never reduce an explicit effort. Preview uncertain routing offline with `tribaton plan --brief FILE --kind K`.
If `keep_with_lead` is true, avoid a new worker for the lookup. No preview is needed for obvious small jobs.
A duplicate response names the active job in `duplicate_of`. Check that job instead of submitting the same brief.
When a worker fails a check, inspect its hops before spending another attempt. Treat missing usage as unknown.


| Tier | Use for | Default order (first available wins) |
| --- | --- | --- |
| `light` | lookups, lists, format changes, simple checks | Gemini Flash -> Gemini CLI -> Claude Haiku |
| `medium` | routine code, docs, audits, research | Gemini Hydrogen -> Codex (medium) -> Claude Sonnet |
| `heavy` | multi-step work that needs planning, critique | Codex (high) -> Gemini Neon/Hydrogen -> Claude Sonnet |

Each tier also sets the thinking level and the subagents' model: light = low effort, subagents on Haiku; medium =
medium effort, subagents on Haiku; heavy = high effort, subagents on Haiku (Claude enforces both; Codex gets the
effort; Gemini's level is part of its model name). `--effort low|medium|high|xhigh|max` overrides it for one job:
raise it for a short but hard job instead of jumping a whole tier. Each tier has its own default time limit
(10 / 20 / 30 min).

`--kind` moves a worker to the front: `code`/`test` -> Codex, `research`/`docs`/`bulk` -> Gemini,
`review`/`design` -> Claude. `--worker` forces one. `tribaton pick --tier T --kind K` shows the choice without running.
Claude workers share quota with a Claude lead. `claude_daily_tokens` can cap worker selection, for example at 2,000,000 recorded
Claude worker tokens per day in that example. The default is 0 (no cap). At the cap jobs wait for Gemini or Codex, then fail with
"Claude worker budget for today used up". `tribaton status` shows usage and
the limit. `tribaton doctor` reports missing CLI flags. The routing table lives in `config/routing.json`. Set
personal overrides in `~/.tribaton/routing.json`.

## 3. The brief (at most ~40 lines, in a temp file)

```
Goal: <one sentence, the result wanted>
Read: <exact files or folders>
Edit: <the only files or folders the worker may change; "none" for a read-only job>
Do not: <what to skip>
Done when: `<one check command>` <expected result>
Report: <what the final message must hold>
```

Never put a key, a `.env` value or personal data in a brief. Write real paths on the `Edit` line or use `none` for
read-only work. Jobs with overlapping paths in the same folder wait for one another. Edits outside the listed
paths and writes from read-only jobs block automatic application.

## 4. Run it

Once per chat, before the first job, name your session so the user can tell your chat apart from their other
editor windows and chats in the watch tower: `tribaton session "<short topic of this chat>"`.
The session id comes from the lead CLI when available. The fallback shares a window and folder. Set `TRIBATON_SESSION`
to override it.

Auto-delegation is off by default. When enabled while Tribaton is on (and Gemini or Codex is free), starting a Claude subagent for a self-contained
job is blocked with a note to use `tribaton run` instead. Read-only lookup agents (Explore, Plan) pass; a helper that
truly needs this conversation's context passes when its description starts with `context:`. The user turns this off
in Settings ("Auto-delegate").

Show your own phase too, so the user sees your chat working even when you send no jobs:
`tribaton step "<phase in a few words>"` once per phase change (planning, handing out wave 2, checking results,
committing), never per tool call.

Speed and subagents come from `tribaton settings` (also editable in the window): `normal` = each worker works
alone, `fast` = workers split jobs with their own subagents and run more jobs at once, `auto` = each worker decides.
Do not override the user's choice; read it with `tribaton settings` when the plan depends on it.

```
tribaton run <name> --tier <auto|light|medium|heavy> [--kind K] --brief <file> [--minutes 5-30] [--workdir DIR] [--after ID]
```

- Start it in the background (your tool's background option), one call per job; several may run at once.
- It blocks until the worker ends and prints one JSON line: `id`, `status`, `worker`, `model`, `seconds`, `tokens`, `out`,
  `check` (true/false/null) and `patch` (the isolated job's state: applied, waiting, conflict, nothing to apply).
- Without a worker pin, quota or sign-in failures allow a fallback. A pinned worker or race slot cannot switch providers on startup. A failed check can still trigger a separate fix attempt outside a race.
  `status: failed` with "no worker available" means all three are out: do the job yourself and say so.
- Jobs started detached (`tribaton retry`, `tribaton race`, or a run you backgrounded yourself) do not notify you
  when they end: start `tribaton wait <id> [<id> ...]` (or `--group <race group>`) in the background right after;
  it prints one line per job when all have ended.
- The limit is hard: the worker is killed 90 s after `--minutes`. Split a job that needs more than 30.
- While it runs, do other work. Check files on disk, not transcripts. Tell the user one line at start and end.
- `--after <id>` waits for an isolated parent's changes to be applied. A parent with an empty patch releases its
  children when it finishes. Apply a waiting parent to let its children proceed. A failed or rejected parent
  fails its children. A child waiting on an unapplied parent says so in the feed (`waiting for the lead to apply`):
  apply the parent or stop the child.

## 5. Check, then accept

Git integration defaults to off. With `use_git: true` and isolation enabled, Git jobs run in a detached worktree. The worker starts from a snapshot of tracked changes and copies
of untracked, non-ignored files. Outside Git, workers run in the original directory. Set `isolate` to `false` to
use the original directory for all jobs.

After a successful worker run, Tribaton runs the first backticked command on the `Done when:` line in the
worker's directory, with a 10-minute timeout. A failed check blocks automatic application. With `fix_on_fail`
enabled, Tribaton hands the check output to the next worker in the same directory, within the handoff limit.

1. `tribaton show <id>` shows the result and check outcome. Use `--json` for the full record.
2. `tribaton diff <id>` shows the patch stat and a preview. Inspect the changes and run any additional checks.
3. Successful jobs apply automatically when the check passes or no check is specified and edits stay within
   scope. Set `apply` to `"manual"` to review every patch before applying it.
4. `tribaton apply <id>` applies a waiting patch. `tribaton verify <id> --accept` also applies it and records the
   verdict. A conflict leaves the original changes intact and keeps the patch for review.
5. `tribaton revert <id>` reverses an applied patch when it can do so cleanly.
   `tribaton verify <id> --reject "<why>"` also reverses an applied patch and records the verdict.
   `tribaton verify <id> --cmd "<check>"` runs a lead-supplied check in your folder and records its result; on a
   waiting patch, apply it first.

Tribaton keeps `jobs/<id>/changes.patch` under its state directory after removing a worktree. If your own
review finds a problem, fix the brief and try once more, or use `tribaton retry <id> --up` to try a heavier
tier. If the retry fails, do the work yourself and tell the user.

## 6. Hard rules

- **No worker ever commits, pushes, tags, merges or opens a pull request.** Only the lead does, after the check.
  tribaton warns in the feed when git HEAD moves during a job.
- Workers never read `.env` files or keys (deny lists for Claude and Antigravity; rule text for Codex and Gemini CLI).
- The user watches everything live: `tribaton ui` opens the small window. `tribaton note "<text>"` writes to its feed.
