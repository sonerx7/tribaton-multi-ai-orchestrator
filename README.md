<p align="center"><img src="docs/brand/logo.svg" width="96" alt="Tribaton logo"></p>

<h1 align="center">Tribaton · Multi-AI Orchestrator</h1>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe kullanım kılavuzu</a></p>

**4.1 · Chat controls.** [VS Code status bar](vscode/README.md) and dashboard Settings now share per-chat pause,
resume, profile and pending changes. `tribaton chat off` pauses new delegations for this chat.
Use `tribaton chat on` to resume, `tribaton chat quality` for a profile, or `tribaton chat inherit` to reset.
Bind the status bar to a specific recorded chat. It does not follow another extension’s active tab.
Explicit job profiles take precedence over chat, directory and global preferences, in that order.

**4.0 · Adaptive routing.** Preview a brief offline with `tribaton plan --brief task.md --kind code`.
Use `tribaton run feature --tier auto --brief task.md --kind code` to opt in. Settings includes module
switches, project profiles, usage, rollback and deferred changes. Existing manual tiers remain available.
[Behavior and limits](docs/ADAPTIVE.md).

**One lead AI conducts Claude Code, OpenAI Codex and Google Gemini as one team.**
The lead plans and decides; Tribaton routes each job to the cheapest worker that fits, runs it under a hard time
limit, falls back when a worker runs out of quota, records time and tokens, and lets you watch every AI live in a
small watch-tower window.

![python](https://img.shields.io/badge/python-3.9%2B-blue)
![os](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-informational)
![deps](https://img.shields.io/badge/dependencies-none-success)
![license](https://img.shields.io/badge/license-AGPL--3.0%20%2B%20Commons%20Clause-blue)

**Author / developer:** Soner Çakır · GitHub [@sonerx7](https://github.com/sonerx7)

![One lead. Three AIs. Zero wasted quota.](docs/img/hero.png)

![How it works: brief, pick, run live, check](docs/img/how-it-works.png)

![Overview: what the lead and each AI are doing](docs/img/feature-watch.png)

![Journeys: who does what, and where it moved](docs/img/feature-tree.png)

![Journeys: every job as a connected process](docs/screenshots/timeline.png)

![Chats: every chat in one window](docs/img/feature-sessions.png)

![Settings: speed modes and subagents](docs/img/feature-settings.png)

## Start in one minute

```bash
git clone https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git tribaton
cd tribaton
sh install.sh            # Windows: powershell -ExecutionPolicy Bypass -File install.ps1
```

Open a new terminal, then:

1. `tribaton on` (in Claude Code: `/tribaton on`) - checks your AIs and opens the window.
2. Tell your AI: *"split this work with Tribaton"*. It hands jobs out; you watch them in the window.
3. `tribaton off` when you are done.

That is all you need. Everything below is detail.

## Why

The lead model's quota is the expensive one. Bulk reading, research, docs, test drafts and audits do not need it.
Tribaton sends that work to Gemini and Codex, keeps Claude as the last fallback, and leaves the lead with what only it
should do: decide, brief and check.

```mermaid
flowchart LR
    U([You]) --> L{{Lead AI<br/>Claude · Codex · Gemini}}
    L -- brief + tier --> T[tribaton run]
    T -- light --> G1[Gemini Flash]
    T -- medium --> G2[Gemini Hydrogen]
    T -- heavy / code --> C[Codex]
    T -- review / last fallback --> CL[Claude]
    G1 & G2 & C & CL --> R[(~/.tribaton<br/>jobs · live logs · ledger)]
    R --> W[[tribaton ui<br/>watch tower]]
    R --> L
    L -- tribaton verify --> R
```

## Features

- **Weight-based routing** - `light` / `medium` / `heavy` tiers, `--kind code|research|docs|review|...` moves the best
  fit to the front. Gemini models are matched against what your account really lists; no model name is ever invented.
- **Lean workers** - workers start without your global instructions, plugins, hooks and MCP servers, with only
  the tools a job needs: about 87% fewer input tokens for Claude and 77% for Codex on a small job (measured), and no
  clash with whatever plugins you have installed. A worker can never start Tribaton jobs of its own.
- **Self-tuning routing** - a model that fails most of its last 5+ runs moves to the back of its tier by itself.
- **Account switch aware** - when you sign in again or switch accounts, a resting AI rejoins by itself (Tribaton
  watches the CLI's sign-in files); `tribaton reset --worker codex` or the window's Reactivate button does it by hand.
- **Half-done work is handed over** - an AI that runs out of quota or time in the middle of a job passes the rest to
  the next AI with the files it already changed and its last steps, so nothing is redone or lost.
- **Quota fallback** - a worker that answers `429`, `quota`, `rate limit` or `not logged in` cools down for 30 minutes
  and the next candidate takes the job, without the lead doing anything.
- **Hard limits** - every job is killed with its whole process tree 90 s after its time limit.
- **Watch tower** - a separate app window (Overview, Timeline, History, Settings) with one live panel per AI: the running job, a progress bar against its
  limit, and the worker's output streaming in a terminal view. Stop, retry on another AI, accept or reject from there.
- **Board and stats** - a node graph of the lead, the worker lanes, the jobs and their dependencies; per-model success
  rate, time and tokens; routing suggestions from your own history; an "offloaded from the lead" counter.
- **Speed modes and subagents** - `normal` (each worker alone), `fast` (workers split jobs with their own subagents
  and run more jobs at once), `auto` (each worker decides); per-AI subagent mode, subagent cap and parallel-job cap,
  from the CLI or the window's Settings tab.
- **Git stays yours** - by default Tribaton runs no git command in your projects. Opt in with `"use_git": true` and
  every job runs in its own git worktree; its patch is applied only after its check passes or the lead accepts it
  (`tribaton apply / revert / diff`).
- **Automatic check** - the brief's `Done when:` command runs by itself after the job: passing marks the job verified,
  failing hands it to the next AI to fix.
- **Optional Claude budget** - Tribaton only routes work; it does not ration it. If you want a ceiling, set
  `claude_daily_tokens` and Claude stops being picked as a worker for the day once it is reached (off by default).
- **Quiet when off** - with `tribaton off` the hooks do nothing at all.
- **Auto-delegation** - while Tribaton is on, a Claude lead that tries to start its own subagent for a
  self-contained job is redirected to Gemini/Codex through `tribaton run` (a hook, no tokens). Lookups and helpers
  that need the chat's context (`context:` in their description) still run. Switch: Settings > Auto-delegate.
- **Watch the lead itself** - with Claude Code as the lead, three small hooks show its own work live (editing a
  file, running tests, starting a helper) next to the jobs it hands out. No AI tokens: the hooks are plain local
  commands that never write into the chat.
- **Every chat, one window** - open four editor windows with four chats: each is its own session, all visible in one
  watch tower, each with its title, lead AI and live job counts.
- **Many windows, chats and worktrees at once** - all share one state folder safely: logs are written under a lock,
  two jobs never edit one file, and a git worktree shows as `repo · worktree`.
- **Edit guard between chats** - a Claude chat about to change a file another chat changed in the last 5 minutes
  (`edit_hold_min`) is stopped once with a warning, re-reads it and tells you; a second try goes through. A file a
  running Tribaton job holds stays closed until the job ends. Codex and Gemini leads have no hooks, so no guard.
- **Codex workers with their own sign-in** - `tribaton codex-login` signs the workers in apart from the Codex editor
  extension, so a worker can never sign an editor window out (all Codex copies otherwise share one sign-in that is
  revoked when two renew it at once). Codex starts are also spaced (`codex_start_gap_s`, 15 s).
- **Lineage tree** - a git-graph of jobs per session: what waited on what, which retry replaced which, race groups,
  the fallback chain, and the files each job changed.
- **Second opinion** - `tribaton race` gives the same read-only brief to several AIs at once.
- **Any of the three can lead** - one protocol ([docs/LEAD.md](docs/LEAD.md)), thin adapters for Claude Code, Codex
  and Gemini CLI / Antigravity.
- **Safe by default** - workers never commit or push; git writes and `.env` reads are denied where the CLI allows it;
  a moved git HEAD raises a warning; the installer checks your global AI rules for conflicts.
- **Zero dependencies** - Python standard library only. Windows, macOS and Linux; the test suite needs no AI account (`python -m unittest discover -s tests`).
- **Bilingual window** - English or Turkish, from your system language.


## 1. Requirements

| Needed | For | Check |
| --- | --- | --- |
| Python 3.9+ | Tribaton itself (standard library only, no `pip install`) | `python --version` |
| At least one AI CLI, signed in | the workers | `tribaton doctor` |
| Edge, Chrome or Chromium (optional) | the app window; otherwise a normal browser tab opens | - |

Worker CLIs (whatever is installed is used; none is mandatory):

| AI | CLI | Install | Sign in |
| --- | --- | --- | --- |
| Claude | `claude` (Claude Code) | https://docs.claude.com/claude-code | run `claude` once |
| Codex | `codex` | `npm i -g @openai/codex` | `codex login` |
| Gemini | `agy` (Antigravity CLI) **or** `gemini` (Gemini CLI) | Antigravity installer / `npm i -g @google/gemini-cli` | run it once |

With `agy` present, Tribaton picks Gemini models (Neon / Hydrogen / Flash) from your account's list. Without it, or
when it lists no models, the Gemini CLI is used.

## 2. Install in one command

```bash
git clone https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git tribaton
cd tribaton
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

macOS / Linux:

```bash
sh install.sh
```

The installer does exactly this and nothing else:

- **Checks your global AI rules** in `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` and
  `~/AGENTS.md` for rules that clash with Tribaton (for example "use Codex only when I say so"). It prints each with
  its file and line. An AI limited by such a rule is disabled in `~/.tribaton/routing.json`; your global files are
  never changed. Keep it on anyway with `--allow codex`.
- Puts `tribaton` (and the short `tb`) on your PATH: Windows user PATH, or a link in `~/.local/bin`.
- Writes the lead adapter for each AI, a short pointer to [docs/LEAD.md](docs/LEAD.md):

  | AI | Where | How |
  | --- | --- | --- |
  | Claude Code | `~/.claude/skills/tribaton/SKILL.md` | a new skill |
  | Codex | `~/.codex/AGENTS.md` | a `<!-- tribaton:begin -->` ... `<!-- tribaton:end -->` block; the rest of the file is kept |
  | Gemini CLI / Antigravity | `~/.gemini/GEMINI.md` | the same marked block |

- Adds three Claude Code hooks (`UserPromptSubmit`, `PostToolUse`, `Stop`) to `~/.claude/settings.json`, next to
  your own hooks, which are left untouched; a backup is kept as `settings.json.tribaton-backup`. `--uninstall`
  removes them.
- Runs `tribaton doctor` to show which AIs can work right now.

Options: `--only claude,codex`, `--dry-run`, `--allow codex,gemini`, `--uninstall` (removes adapters and the PATH
entry; your history in `~/.tribaton` stays). Open a new terminal afterwards.

<details>
<summary><b>3. Let your AI install it</b></summary>


Clone the repo, open your AI (Claude Code, Codex or Gemini CLI) in that folder and paste:

> This folder is Tribaton, a system where a lead AI hands jobs to Claude, Codex and Gemini workers. Read README.md.
> Then: (1) confirm Python 3.9+ with `python --version`. (2) Run `python install.py --dry-run` and show me the output,
> including the global rule check. (3) If I approve, run `python install.py`. (4) For every `NO` line in
> `python tribaton.py doctor`, tell me the fix from section 9 of the README; sign-in steps are mine to do, never ask
> me for a password or key. (5) Run `python -m unittest discover -s tests` and report the result.

After that, tell any of your AIs "split this work with Tribaton"; the adapter makes it read the protocol.

</details>

<details>
<summary><b>4. Manual install per AI</b></summary>


`<TRIBATON>` is the full path of the repo folder, with forward slashes (for example `C:/Users/me/tribaton`).

**Common, once:** add `<TRIBATON>/bin` to PATH, or call `python <TRIBATON>/tribaton.py` everywhere.

**Claude Code as lead:** copy `adapters/claude/SKILL.md` to `~/.claude/skills/tribaton/SKILL.md`, replace
`{{TRIBATON_ROOT}}` with `<TRIBATON>`, restart Claude Code; `tribaton` appears among the skills.

**Codex as lead:** append `adapters/codex/AGENTS.md` to `~/.codex/AGENTS.md` (create it if missing) and replace
`{{TRIBATON_ROOT}}`. If the Codex sandbox blocks writing to `~/.tribaton` or the network, allow `tribaton` once.

**Gemini CLI / Antigravity as lead:** append `adapters/gemini/GEMINI.md` to `~/.gemini/GEMINI.md` and replace
`{{TRIBATON_ROOT}}`. In the default mode shell commands ask for approval; allow `tribaton` once per session.

**Worker only:** no adapter needed. The CLI must be installed and signed in.

</details>

## 5. Usage

Start and stop it with one word (in Claude Code: `/tribaton on`, `/tribaton off`):

```bash
tribaton on        # checks the AIs, starts the window, prints http://127.0.0.1:7337/
tribaton off       # stops the window server; running jobs finish on their own
```

The lead runs the rest itself; you can too.

```bash
tribaton doctor                                   # which AIs are up, which models they list
tribaton pick --tier medium --kind code           # who would take this job (dry run)
tribaton run audit-docs --tier medium --kind docs --brief brief.md --minutes 15 --workdir .
tribaton race review-api --tier heavy --workers gemini,codex --brief review.md --readonly
tribaton status                                   # workers and recent jobs
tribaton show <id>                                # one job and its report
tribaton stop <id>                                # stop a running job
tribaton retry <id> --worker claude               # run a brief again, on the same or another AI
tribaton retry <id> --up                          # run it again one tier heavier
tribaton run fix-bug --tier medium --effort high --brief b.md   # more thinking for one job
tribaton verify <id> --cmd "python -m pytest"     # exit 0 = verified
tribaton verify <id> --reject "tests fail"        # or by hand
tribaton stats                                    # success rate, time, tokens per model + suggestions
tribaton ui                                       # the watch tower
tribaton session "payment refactor"               # name this chat's session in the window
tribaton settings --speed fast                    # fast | normal | auto
tribaton settings --worker codex --subagents off --parallel 1
tribaton note "phase 2 started"                   # a line in the window's feed
tribaton reset                                    # clear quota cooldowns
tribaton clean --days 7                           # delete finished history older than 7 days (also: --session ID, --all)
```

The brief (at most ~40 lines):

```
Goal: <one sentence, the result wanted>
Read: <exact files or folders>
Edit: <the only files or folders the worker may change; "none" for a read-only job>
Do not: <what to skip>
Done when: <a command the worker runs and its expected result>
Report: <what the final message must hold>
```

`tribaton run` blocks until the worker ends and prints one JSON line: `id`, `status`, `worker`, `model`, `seconds`,
`tokens`, `out`. The lead starts it in the background and may run several at once. `--after <id>` chains jobs; the
board draws the dependency.

The full lead protocol: [docs/LEAD.md](docs/LEAD.md).

## 6. The watch tower

```bash
tribaton ui                 # app window, 460x760
tribaton ui --size 1400x860
tribaton ui --browser       # a normal browser tab
# routing.json "browser": "chrome" | "edge" | "brave" | "default" | <path>  (default: Chrome-family first, Edge last)
tribaton ui --stop          # stop the background window server (jobs keep running)
```

| Overview | Journeys | History |
| --- | --- | --- |
| ![overview](docs/screenshots/flow.png) | ![journeys](docs/screenshots/timeline.png) | ![history](docs/screenshots/history.png) |

- **Overview** - the lead's story (what it works on, what it does now, where each job went) on a sliding line; worker cards below, a running job opens its live steps in place.
- **Sessions bar** - one chip per lead chat (every editor window and chat that uses Tribaton): title, lead AI, app,
  running and queued counts. Pick one to filter every view.
- **Flow** - the lead, the three AIs and the jobs moving between them; click a job for its whole path. The lineage of jobs: dependencies, retries, races, fallback chains and changed files; click a node to
  jump along its links.
- **Settings** - speed mode and per-AI subagent mode, subagent cap and parallel-job cap. Claude's "off" is enforced
  (its subagent tool is blocked); for Codex and Gemini it is an instruction in the brief.
- **Board** - the lead, a lane per AI, every job as a node, dependency arrows and race groups. Click a node for its
  report, tokens and tries.
- **History** - every job in a table, with today's numbers on top: jobs, success rate, tokens kept off the lead.
- Desktop notification when a job ends (the bell asks for permission once). English or Turkish from your system
  language, switchable.

The server listens on `127.0.0.1:7337` only (`TRIBATON_PORT` changes it) and starts in the background with the first
`tribaton ui`. Actions need a custom header, so other web pages cannot trigger them.
**Inside VS Code:** `Ctrl+Shift+P` > `Simple Browser: Show` > `http://127.0.0.1:7337`.
With sample data: open `ui/index.html?demo=1` in a browser.

<details>
<summary><b>7. Routing</b></summary>


`config/routing.json` (a personal copy in `~/.tribaton/routing.json` wins when present):

| Tier | For | Order (first available takes it) |
| --- | --- | --- |
| `light` | lookups, lists, format changes, simple checks | Gemini Flash > Gemini CLI > Claude Haiku |
| `medium` | routine code, docs, audits, research | Gemini Hydrogen > Codex (medium) > Claude Sonnet |
| `heavy` | multi-step work that needs planning, critique | Codex (high) > Gemini Neon/Hydrogen > Claude Opus |

Each tier also sets the effort and the subagents' model, so light work never runs on expensive settings:

| Tier | Claude | Codex | Gemini | Subagents (Claude) | Time limit |
| --- | --- | --- | --- | --- | --- |
| `light` | Haiku, effort low | - | Flash medium | Haiku | 10 min |
| `medium` | Sonnet, effort medium | default model, effort medium | Hydrogen high | Haiku | 20 min |
| `heavy` | Opus, effort high | default model, effort high | Neon / Hydrogen xhigh | Sonnet | 30 min |

`--effort low|medium|high|xhigh|max` overrides the level for one job. Codex and Gemini cannot be told which model
their own subagents use; the brief asks them to use their cheapest one.

| `--kind` | Moved to the front |
| --- | --- |
| `code`, `test` | Codex |
| `research`, `docs`, `bulk` | Gemini |
| `review`, `design` | Claude |

- Codex runs on your account's default model; put a model id in its `"model"` field to pin one.
- Gemini models are regex lists (`neon-high$|neon|hydrogen-high$`) matched against `agy models`.
- A Claude worker spends the same quota as a Claude lead, so it is the last fallback in every tier.
- Turn an AI off: `"enabled": {"codex": false}`.
- `tribaton stats` reads your history and suggests moving an unreliable model down or a reliable one up.

Measured on the author's machine (2026-11-30, one tiny "say ok" prompt, Haiku / Sol low):

| Worker | Full profile | Lean profile (default) | Saved |
| --- | --- | --- | --- |
| Claude (`--safe-mode --tools ...`) | 62.9k input tokens | 8.3k | 87% |
| Codex (`--ignore-user-config`, no AGENTS.md) | 23.4k tokens | 5.4k | 77% |

Real small jobs through Tribaton (write a file, verify it): Claude 120k -> 27.7k tokens, Codex 27.8k tokens / 74 s
-> 20.3k / 12 s. Antigravity has no lean switch yet. Turn lean mode off with `"lean_workers": false`.

</details>

<details>
<summary><b>8. Safety</b></summary>


- **No worker ever commits, pushes, tags, merges or opens a pull request.** The rule text is prepended to every brief
  ([rules/WORKER_RULES.md](rules/WORKER_RULES.md)). For Claude, git writes are also blocked with `--disallowedTools`;
  for Antigravity with the deny list in [config/agy-settings.json](config/agy-settings.json). Codex and Gemini CLI
  have the rule text and their own sandbox. A git HEAD that moves during a job raises a warning in the feed.
- Workers never read `.env` files (deny lists for Claude and Antigravity). Never put a key, a `.env` value or personal
  data in a brief.
- Workers run headless without asking for permission; that is what headless mode requires. The real limit is the
  brief's `Edit` line and the lead's diff check, which is why `verify` is never skipped.
- `race` refuses to start without `--readonly`: racers share the working directory.

</details>

<details>
<summary><b>9. Troubleshooting</b></summary>


| Symptom | Fix |
| --- | --- |
| `tribaton: command not found` | Open a new terminal, or use `python <TRIBATON>/tribaton.py`. On macOS/Linux make sure `~/.local/bin` is on PATH. |
| doctor: `codex not signed in` | `codex login` |
| doctor: `agy lists no models` | Sign in to `agy` once; the quota may be used up. The Gemini CLI is used if installed. |
| doctor: `gemini CLI not signed in` | Run `gemini` once and sign in, or set `GEMINI_API_KEY`. |
| doctor: `disabled in routing.json` | A global rule limited this AI at install time. Re-run `python install.py --allow <ai>` if you want it on. |
| `no worker available` | All are off or cooling down: `tribaton doctor`, then `tribaton reset` if needed. |
| Job `killed` | The time limit ran out: split the job or raise `--minutes` (up to `max_minutes`). |
| Window empty or `offline` | Run `tribaton serve` and read the error; if the port is taken, `TRIBATON_PORT=7400 tribaton ui`. |
| Codex as lead cannot run tribaton | Its sandbox blocks `~/.tribaton`: allow the command once. |

</details>

<details>
<summary><b>10. Layout and extending</b></summary>


```
tribaton.py                 CLI, settings, runner, live log, window server
optimizer.py                workload scoring, team limits and measured routing
config/routing.json         tiers, kinds, model order, cooldown
config/agy-settings.json    Antigravity deny list
rules/WORKER_RULES.md       prepended to every job
docs/LEAD.md                the lead protocol (single source; adapters point here)
adapters/{claude,codex,gemini}/   lead adapters
ui/                         the watch tower (no libraries)
install.py / .ps1 / .sh     installer with the global rule check
tests/                      unit + end-to-end tests with fake workers: python -m unittest discover -s tests
~/.tribaton/                state: jobs/<id>/{job.json,brief.md,raw.txt,out.txt}, events.jsonl, ledger.tsv, workers.json
```

Adding an AI: a branch in `probe`, `build_cmd` and `parse_output` in `tribaton.py`, candidate rows in
`routing.json`, an adapter in `adapters/<ai>/`, and a `TARGETS` entry in `install.py`. `TRIBATON_BIN_<NAME>`
overrides any worker's command, which is how the tests run without an AI account.

</details>

---

**Tribaton** · created and developed by **Soner Çakır** ([@sonerx7](https://github.com/sonerx7)) · © 2026 · Licensed under [AGPL-3.0 with the Commons Clause](LICENSE): free to use, study and improve; every changed or hosted copy must stay open source under the same terms; selling it, or a service built on it, is not allowed.
