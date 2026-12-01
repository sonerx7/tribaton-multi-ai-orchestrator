# tribaton lead protocol

You are the **lead**. You plan, decide, brief, check and integrate. Bulk work goes to workers through `tribaton`.
This file is the one source of the rules; the Claude, Codex and Gemini adapters only point here.

## 1. Send or keep?

A worker job costs about 15-30k worker tokens before it does anything, plus your tokens for the brief and the check.
Send a job only when all three hold:

- **Large**: bulk reading, research, an audit, a second opinion, mechanical edits over many files, a draft of docs or tests.
- **Self-contained**: the brief and the named files are enough. No hidden context from your conversation.
- **Cheap to check**: a test, a diff, a count, a file you can grep.

Keep small jobs, hard design and the core of the work yourself.

## 2. Weight -> tier, kind -> worker

| Tier | Use for | Default order (first available wins) |
| --- | --- | --- |
| `light` | lookups, lists, format changes, simple checks | Gemini Flash -> Gemini CLI -> Claude Haiku |
| `medium` | routine code, docs, audits, research | Gemini Hydrogen -> Codex (medium) -> Claude Sonnet |
| `heavy` | multi-step work that needs planning, critique | Codex (high) -> Gemini Neon/Hydrogen -> Claude Opus |

Each tier also sets the thinking level and the subagents' model: light = low effort, subagents on Haiku; medium =
medium effort, subagents on Haiku; heavy = high effort, subagents on Sonnet (Claude enforces both; Codex gets the
effort; Gemini's level is part of its model name). `--effort low|medium|high|xhigh|max` overrides it for one job:
raise it for a short but hard job instead of jumping a whole tier. Each tier has its own default time limit
(10 / 20 / 30 min).

`--kind` moves a worker to the front: `code`/`test` -> Codex, `research`/`docs`/`bulk` -> Gemini,
`review`/`design` -> Claude. `--worker` forces one. `tribaton pick --tier T --kind K` shows the choice without running.
Claude as a worker spends the same quota as a Claude lead, so it is the last fallback, never the default.
The table lives in `config/routing.json` (or `~/.tribaton/routing.json`); change it there, not here.

## 3. The brief (at most ~40 lines, in a temp file)

```
Goal: <one sentence, the result wanted>
Read: <exact files or folders>
Edit: <the only files or folders the worker may change; "none" for a read-only job>
Do not: <what to skip>
Done when: <a command the worker runs and its expected result>
Report: <what the final message must hold>
```

Never put a key, a `.env` value or personal data in a brief. Tribaton reads the `Edit` line as a file lock: a job
whose paths overlap a running job in the same folder waits for it, so write real paths there (or `none`).

## 4. Run it

Once per chat, before the first job, name your session so the user can tell your chat apart from their other
editor windows and chats in the watch tower: `tribaton session "<short topic of this chat>"`.
The session id is detected (Claude Code's session id, else the editor window and folder); set `TRIBATON_SESSION`
to override it.

Auto-delegation: while Tribaton is on (and Gemini or Codex is free), starting a Claude subagent for a self-contained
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
tribaton run <name> --tier <light|medium|heavy> [--kind K] --brief <file> [--minutes 5-30] [--workdir DIR] [--after ID]
```

- Start it in the background (your tool's background option), one call per job; several may run at once.
- It blocks until the worker ends and prints one JSON line: `id`, `status`, `worker`, `model`, `seconds`, `tokens`, `out`.
- No quota or not signed in: tribaton cools that worker down 30 min and the next candidate takes the job by itself.
  `status: failed` with "no worker available" means all three are out: do the job yourself and say so.
- Jobs started detached (`tribaton retry`, `tribaton race`, or a run you backgrounded yourself) do not notify you
  when they end: start `tribaton wait <id> [<id> ...]` (or `--group <race group>`) in the background right after;
  it prints one line per job when all have ended.
- The limit is hard: the worker is killed 90 s after `--minutes`. Split a job that needs more than 30.
- While it runs, do other work. Check files on disk, not transcripts. Tell the user one line at start and end.

## 5. Check, then accept

A worker's report is a claim. Before using it:

1. `tribaton show <id>` - the result in a few lines (status, which AIs, changed files, report). Use `--json`
   only when you need the full record; every line you read costs your own tokens.
2. Run the `Done when` check yourself, read the diff of the `Edit` paths, confirm nothing else changed.
3. `tribaton verify <id> --cmd "<check>"` (exit 0 = verified) or `--accept` / `--reject "<why>"`.

First failure: fix the brief and run once more, or `tribaton retry <id> --up` to run it one tier heavier. Second failure on the same job: stop sending it,
do it yourself, tell the user.

## 6. Hard rules

- **No worker ever commits, pushes, tags, merges or opens a pull request.** Only the lead does, after the check.
  tribaton warns in the feed when git HEAD moves during a job.
- Workers never read `.env` files or keys (deny lists for Claude and Antigravity; rule text for Codex and Gemini CLI).
- The user watches everything live: `tribaton ui` opens the small window. `tribaton note "<text>"` writes to its feed.
