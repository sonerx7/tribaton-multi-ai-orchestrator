<h1 align="center">
  <img src="docs/img/tribaton-banner.png" alt="Tribaton — One lead. Three AI workers." width="100%">
</h1>

<p align="center">
  <strong>Tribaton 4.2.0</strong> &nbsp;·&nbsp; Python 3.9+ &nbsp;·&nbsp; Windows, macOS and Linux &nbsp;·&nbsp;
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp; / &nbsp;
  <a href="#chat-controls">Chat controls</a> &nbsp; / &nbsp;
  <a href="#vs-code">VS Code</a> &nbsp; / &nbsp;
  <a href="#routing">Routing</a> &nbsp; / &nbsp;
  <a href="#command-reference">Commands</a> &nbsp; / &nbsp;
  <a href="#dashboard">Dashboard</a>
</p>

**Tribaton coordinates Claude Code, OpenAI Codex and Google Gemini from one chat.**
Your lead AI breaks a task into jobs, assigns each to an available worker and checks the results.
You can follow each handoff, compare attempts and pause new work in one chat while the others keep running.

## Quick start

The core uses the Python standard library. You can preview routing offline. To run a job, sign in to at least one [worker CLI](#requirements).

```sh
git clone https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git tribaton
cd tribaton
python install.py --dry-run
python install.py
```

Use `python3` if that is your Python command. Review the dry run before installing. The [installer](#installation-details)
updates the command path and connects your lead AI to Tribaton.

Open a fresh terminal and try an offline preview.

```sh
tribaton plan --kind code --text "Review a login permission change"
```

A permission change is high risk even when it touches one file. With the default profile, the plan recommends
`heavy` and lists the reasons and model candidates. No worker starts.

```sh
tribaton on --open
```

Ask your lead AI to **“Use Tribaton to review the changed files and report which tests cover them.”**
The dashboard shows the lead, active workers and jobs waiting for a dependency.

![Tribaton overview showing parallel jobs and a quota handoff from Gemini to Claude](docs/screenshots/overview-dark.png)

*Dashboard demo with sample jobs. [Open the light theme screenshot](docs/screenshots/overview-en.png).*

## Chat controls

Give a checkout review the **Quality** profile while documentation stays on **Economy**.
In **Settings → Chat settings**, select the chat by name and ID. Its switch controls new delegations.
The separate global settings apply across chats.

![Chat profile selector and confirmation dialog with Queue and Apply options](docs/screenshots/chat-controls.png)

| When jobs are active | What happens |
| --- | --- |
| **Queue** | Wait for the listed jobs to finish, then apply the change. |
| **Apply** | Use the change immediately for new jobs. Already admitted jobs keep their settings. |
| **Cancel** | Dismiss the prompt or cancel a queued change. |

Run these commands from the chat you want to manage. Use `tribaton chat --list` to find another chat and pass its exact ID with `--session`.

```sh
tribaton session "Checkout API"
tribaton chat
tribaton chat quality
tribaton chat off
tribaton chat on
tribaton chat inherit
```

The commands above are individual examples. If a change is pending, `tribaton chat cancel --confirm` cancels it
and `tribaton chat activate --confirm` applies it to new jobs. To interrupt a running job, use `tribaton stop <id>`.

## VS Code

The **Tribaton** extension puts a button next to the Claude Code button in the editor title bar: one click turns
Tribaton on or off for that chat only (Claude Code or Codex). The status bar shows the chat's state and its jobs; its
menu changes the profile, the default for new chats (`tribaton chat --default off` makes every chat opt-in) and opens
the dashboard. See [vscode/README.md](vscode/README.md). Build the extension from the repository root with Node.js and npm installed.

```sh
python vscode/package_extension.py
code --install-extension tribaton-4.2.0.vsix
```

1. Open a Claude Code or Codex chat and click the grey Tribaton button in the editor title bar. It turns colored.
2. Hover the status bar item to see which chat it controls: the chat in the active tab, or the one you typed in last.
   **Choose another chat** in its menu pins a different one for this window.
3. Choose **Open the dashboard** for the full settings. Menus follow VS Code's language or `tribaton.language` (English, Turkish).

If the client provides no chat ID, Tribaton groups activity by editor window and folder. For separate chats,
set a different `TRIBATON_SESSION` in each lead process. If discovery fails, set `tribaton.scriptPath` and
`tribaton.pythonPath` to absolute paths in your VS Code user settings.

## Routing

`--tier auto` scores the brief locally using scope, risk, dependencies and available checks.
A small read-only lookup may return `keep_with_lead: true`. Your lead can then skip the extra worker.

| Profile | How it handles a job |
| --- | --- |
| **Economy** | Allows a light worker for narrowly scoped, checkable edits. |
| **Balanced** | Defaults to medium for unclear work and escalates high-risk tasks. |
| **Quality** | Moves complex tasks to the heavy tier sooner. |

For automatic jobs, an explicit `--profile` wins over the chat profile, then the project profile, then the global default.
Use `--tier light`, `medium` or `heavy` to select the tier yourself. **Speed** controls parallelism and helpers independently.

For example, set a project override, then preview and run a [trusted brief](#command-reference).

```sh
tribaton modules --profile balanced
tribaton modules --profile quality --directory .
tribaton plan --brief task.md --kind code
tribaton run checkout-tests --tier auto --kind code --brief task.md
```

[See chat and global profiles](docs/screenshots/chat-settings-en.png) · [Read the adaptive routing guide](docs/ADAPTIVE.md) · [View the routing table](config/routing.json)

## What happens during a job

- **Delegation.** The lead writes a [brief](#command-reference) with allowed files, the goal and a check.
  `--kind` prioritizes a suitable worker. `--worker` pins the starting provider.
- **Recovery.** An unpinned job can switch workers after a quota error or timeout. A handoff includes changed paths and recent steps.
  A pinned job reports an unavailable worker instead of silently starting on another provider.
- **Verification.** Tribaton runs the first backticked command on the `Done when:` line.
  A failed check can trigger another attempt. A dependent job cannot proceed on a failed check without acceptance.
- **Review.** Inspect the report, per-attempt usage and files before accepting work. With `"use_git": true` and isolation enabled,
  a worker edits a separate worktree. You can inspect, apply or revert its patch. Git integration is off by default.

<details>
<summary><b>Additional controls and safeguards</b></summary>

- **Retries and second opinions.** `tribaton retry` preserves the original automatic routing options.
  `tribaton race` compares independent workers on a read-only brief with `Edit: none`.
- **Overlapping work.** Jobs with overlapping declared edit paths wait for one another.
  The Claude Code edit guard can warn about recent edits in another chat.
- **History.** Automatic routing can optionally favor a model with lower recorded token use and an equally good verification rate within a tier.
  The older `auto_route` heuristic only affects manual tiers.
- **Quota.** A resting worker can rejoin after a change of account. Use `tribaton reset --worker codex` to reactivate it manually.
  `claude_daily_tokens` limits Claude worker selection. Its default value of zero disables the cap.
- **Codex sign-in.** `tribaton codex-login` lets workers use a separate sign-in from the editor.
- **Claude Code hooks.** With `tribaton on` and Auto-delegate enabled, eligible helper jobs can be redirected through Tribaton.
  Lookups and descriptions starting with `context:` stay with the lead.
- **Usage.** Reported tokens include worker attempts and exclude the lead chat. Missing measurements are shown separately.
  Compare verified jobs of similar scope before estimating savings.

</details>

## Requirements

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

## Installation details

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

### What the installer changes

- **Checks your global AI rules** in `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` and
  `~/AGENTS.md` for rules that clash with Tribaton (for example "use Codex only when I say so"). It prints each with
  its file and line. An AI limited by such a rule is disabled in `~/.tribaton/routing.json`; your global files are
  never changed. Keep it on anyway with `--allow codex`.
- Adds the Windows launchers to your user PATH or links `tribaton` in `~/.local/bin` on macOS and Linux.
- Writes the lead adapter for each AI, a short pointer to [docs/LEAD.md](docs/LEAD.md):

  | AI | Where | How |
  | --- | --- | --- |
  | Claude Code | `~/.claude/skills/tribaton/SKILL.md` | a new skill |
  | Codex | `~/.codex/AGENTS.md` | a `<!-- tribaton:begin -->` ... `<!-- tribaton:end -->` block; the rest of the file is kept |
  | Gemini CLI / Antigravity | `~/.gemini/GEMINI.md` | the same marked block |

- Registers Claude Code hooks for `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop` and `SubagentStop` to `~/.claude/settings.json`, next to
  your existing hooks. A backup is kept as `settings.json.tribaton-backup`. `--uninstall`
  removes them.
- Runs `tribaton doctor` to show which AIs can work right now.

Options: `--only claude,codex`, `--dry-run`, `--allow codex,gemini`, `--uninstall` (removes adapters and the PATH
entry; your history in `~/.tribaton` stays). Open a new terminal afterwards.

<details>
<summary><b>Let your AI install it</b></summary>


Clone the repo, open your AI (Claude Code, Codex or Gemini CLI) in that folder and paste:

> This folder is Tribaton, a system where a lead AI hands jobs to Claude, Codex and Gemini workers. Read README.md.
> Then: (1) confirm Python 3.9+ with `python --version`. (2) Run `python install.py --dry-run` and show me the output,
> including the global rule check. (3) If I approve, run `python install.py`. (4) For every `NO` line in
> `python tribaton.py doctor`, tell me the fix from the Troubleshooting section of the README; sign-in steps are mine to do, never ask
> me for a password or key. (5) Run `python -m unittest discover -s tests` and report the result.

After that, tell any of your AIs "split this work with Tribaton"; the adapter makes it read the protocol.

</details>

<details>
<summary><b>Manual installation per AI</b></summary>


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

## Command reference

In Claude Code, use `/tribaton on` and `/tribaton off`. From a terminal, use the following commands.

```bash
tribaton on        # check workers and start the local server and hooks
tribaton on --open # also open the dashboard
tribaton ui --settings  # jump directly to chat and global settings
tribaton off       # stops the window server; running jobs finish on their own
```

Use these commands directly or let the lead run them.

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

Save a brief as `task.md` in the project. Replace the placeholders and choose a trusted check command for your project.

```
Goal: <one sentence, the result wanted>
Read: <exact files or folders>
Edit: <the only files or folders the worker may change; "none" for a read-only job>
Do not: <what to skip>
Done when: `python -m unittest discover -s tests` passes
Report: <what the final message must hold>
```

`tribaton run` blocks until the worker ends and prints one JSON line: `id`, `status`, `worker`, `model`, `seconds`,
`tokens`, `out`. The lead starts it in the background and may run several at once. `--after <id>` chains jobs; the
board draws the dependency.

The full lead protocol: [docs/LEAD.md](docs/LEAD.md).

## Dashboard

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

- **Overview** shows the current lead, worker activity and live progress.
- **Journeys** shows dependencies, retries, handoffs and changed files.
- **History** lists results and reported token usage.
- **Settings** controls [chat and global profiles](docs/screenshots/chat-settings-en.png), modules, alerts and worker limits.

Choose a chat in the sidebar to filter activity. Open a job to inspect the report and individual attempts.
Use the bell for desktop notifications and the language switch for English or Turkish.

The server listens on `127.0.0.1:7337` by default. Set `TRIBATON_PORT` to change the port.
Explore the dashboard demo locally by opening `ui/index.html?demo=1` in a browser.

<details>
<summary><b>Default models, time limits and token measurements</b></summary>


`config/routing.json` (a personal copy in `~/.tribaton/routing.json` wins when present):

| Tier | For | Order (first available takes it) |
| --- | --- | --- |
| `light` | lookups, lists, format changes, simple checks | Gemini Flash > Gemini CLI > Claude Haiku |
| `medium` | routine code, docs, audits, research | Gemini Hydrogen > Codex (medium) > Claude Sonnet |
| `heavy` | multi-step work that needs planning, critique | Codex (high) > Gemini Neon/Hydrogen > Claude Sonnet |

Default effort and helper models vary by tier.

| Tier | Claude | Codex | Gemini | Subagents (Claude) | Time limit |
| --- | --- | --- | --- | --- | --- |
| `light` | Haiku, effort low | - | Flash medium | Haiku | 10 min |
| `medium` | Sonnet, effort medium | default model, effort medium | Hydrogen high | Haiku | 20 min |
| `heavy` | Sonnet, effort high | default model, effort high | Neon / Hydrogen xhigh | Haiku | 30 min |

`--effort low|medium|high|xhigh|max` overrides the level for one job. Codex and Gemini cannot be told which model
their own subagents use; the brief asks them to use their cheapest one.

| `--kind` | Moved to the front |
| --- | --- |
| `code`, `test` | Codex |
| `research`, `docs`, `bulk` | Gemini |
| `review`, `design` | Claude |

- Codex runs on your account's default model; put a model id in its `"model"` field to pin one.
- Gemini models are regex lists (`neon-high$|neon|hydrogen-high$`) matched against `agy models`.
- Claude shares quota with a Claude lead. The default order puts it last unless the job kind or a worker pin changes the order.
- Turn an AI off: `"enabled": {"codex": false}`.
- `tribaton stats` reads your history and suggests moving an unreliable model down or a reliable one up.

The author measured a single “say ok” prompt on 2026-11-30 with Haiku and Sol low.
These numbers describe startup overhead for that prompt. They do not predict savings on a project.

| Worker | Full profile | Lean profile (default) | Saved |
| --- | --- | --- | --- |
| Claude (`--safe-mode --tools ...`) | 62.9k input tokens | 8.3k | 87% |
| Codex (`--ignore-user-config`, no AGENTS.md) | 23.4k tokens | 5.4k | 77% |

Real small jobs through Tribaton (write a file, verify it): Claude 120k -> 27.7k tokens, Codex 27.8k tokens / 74 s
-> 20.3k / 12 s. Antigravity has no lean switch yet. Turn lean mode off with `"lean_workers": false`.

</details>

<details>
<summary><b>Safety</b></summary>


- **No worker ever commits, pushes, tags, merges or opens a pull request.** The rule text is prepended to every brief
  ([rules/WORKER_RULES.md](rules/WORKER_RULES.md)). For Claude, git writes are also blocked with `--disallowedTools`;
  for Antigravity with the deny list in [config/agy-settings.json](config/agy-settings.json). Codex and Gemini CLI
  have the rule text and their own sandbox. A git HEAD that moves during a job raises a warning in the feed.
- The worker rules prohibit reading `.env` files. Claude and Antigravity also use deny lists. Never put a key, a `.env` value or personal
  data in a brief.
- Workers run unattended. The `Edit` line describes scope. Review the diff and use isolation for risky edits.
  Only pass trusted briefs because `Done when:` commands run in a shell.
- `race` requires both `--readonly` and `Edit: none` because participants share the working directory.

</details>

<details>
<summary><b>Troubleshooting</b></summary>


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
<summary><b>Repository layout and tests</b></summary>


```
tribaton.py                 CLI, settings, runner, live log, window server
optimizer.py                workload scoring, team limits and measured routing
config/routing.json         tiers, kinds, model order, cooldown
config/agy-settings.json    Antigravity deny list
rules/WORKER_RULES.md       prepended to every job
docs/LEAD.md                the lead protocol (single source; adapters point here)
adapters/{claude,codex,gemini}/   lead adapters
ui/                         dashboard (no libraries)
vscode/                     VS Code status bar and local VSIX packager
install.py / .ps1 / .sh     installer with the global rule check
tests/                      isolated workers, dashboard and extension tests
~/.tribaton/                state: jobs/<id>/{job.json,brief.md,raw.txt,out.txt}, events.jsonl, ledger.tsv, workers.json
```

Run the offline Python suite with `python -m unittest discover -s tests`. For the UI and editor command tests,
use `node tests/test_optimizer_ui.js` and `node tests/test_vscode.js`. With Playwright and Chromium installed,
`python tests/browser_smoke.py` checks the dashboard using an isolated state directory and sample jobs.

Adding an AI: a branch in `probe`, `build_cmd` and `parse_output` in `tribaton.py`, candidate rows in
`routing.json`, an adapter in `adapters/<ai>/`, and a `TARGETS` entry in `install.py`. `TRIBATON_BIN_<NAME>`
overrides any worker's command, which is how the tests run without an AI account.

</details>

---

**Tribaton** · Created by **Soner Çakır** ([@sonerx7](https://github.com/sonerx7)) · © 2026 · Licensed under [AGPL-3.0 with the Commons Clause](LICENSE): free to use, study and improve; every changed or hosted copy must stay open source under the same terms; selling it, or a service built on it, is not allowed.
