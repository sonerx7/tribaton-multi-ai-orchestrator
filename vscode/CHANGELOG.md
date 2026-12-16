# Changelog

## 4.3.0

- The dashboard opens in a VS Code tab instead of a browser window; the local server starts if needed (`tribaton.dashboardIn`: `vscode` or `browser`).
- New chat with a chosen lead: "New chat · Claude leads" and "New chat · Codex leads" in the menu and the command palette. Tribaton turns on in that chat when you send its first message (within 10 minutes).

## 4.2.1

- New Marketplace name "Tribaton – Multi-AI Orchestrator", a description that names Codex too, and more search tags. No change in behavior.

## 4.2.0

- Tribaton button in the editor title bar, next to the Claude Code button. One click turns Tribaton on or off for this Claude Code chat only. Colored icon: on. Grey icon: off. Clock icon: a change is waiting for running jobs.
- The chat is found from the active editor tab title, or, for a chat in the sidebar, the chat in this folder where you typed last. The status bar tooltip always names the chat it controls. "Choose another chat" pins a chat for this window; "Follow the active chat" removes the pin.
- New chats start off when "New chats: off" is chosen (change it from the menu or with `tribaton chat --default off|on`). With "on", every chat may delegate unless you turn it off.
- Turning a chat on starts Tribaton if it is not running (`tribaton.startOnEnable`, default true). New menu item "Stop Tribaton (all chats)".
- Status bar shows off / on with profile name / running and waiting job counts for this chat / pending. The tooltip shows chat title, short id, profile, jobs and the lead's current step.
- Menu: turn on/off, profile for this chat (Auto, Economy, Balanced, Quality), apply or cancel a waiting change, choose another chat, follow the active chat, new chats on/off, open the dashboard, stop or start Tribaton, refresh.
- When a chat has running jobs: "Apply when they finish" (recommended) or "Apply to new jobs now". Running jobs are never stopped.
- New settings: `tribaton.editorButton`, `tribaton.statusBar`, `tribaton.startOnEnable`, `tribaton.language` (auto, en, tr).
- New command "Tribaton: Install Tribaton": opens a terminal with the install commands typed in but not run.
- Codex chats of the open folder are detected too (by their last prompt); Tribaton's own Codex worker threads are skipped.
- Turning a chat on never waits for running jobs.
- Requires Tribaton 4.2 or later and Python 3.9+. Disabled in untrusted workspaces.

## 4.1.1

- Status bar menu: pick a chat, pause or resume delegation, change its profile, open its settings.
