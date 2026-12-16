"use strict";
// Tribaton for VS Code: one button per chat in the editor title bar, light tracking in the status bar.
// The chat is found from the open folders' Claude Code chat files (see chats.js); every change goes through the
// local Tribaton CLI, so the extension never edits Tribaton's files itself.
const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
const {URL} = require("node:url");
const client = require("./client");
const chats = require("./chats");
const i18n = require("./i18n");

const REPO = "https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git";
const PIN = "tribaton.pinnedChat";
const POLL_MS = 8000;           // refresh while this chat has jobs in flight
const AMBIGUOUS_MS = 10 * 60000; // two chats used within this window: ask before switching one
const ARM_MS = 10 * 60000;       // a new chat started from the menu is turned on if it shows up within this time
// The lead AIs a new chat can be started with: their extension, and its "new chat" commands in order of preference.
const LEADS = {
  claude: {extension: "anthropic.claude-code", commands: ["claude-vscode.editor.open", "claude-vscode.newConversation"]},
  codex: {extension: "openai.chatgpt", commands: ["chatgpt.newCodexPanel", "chatgpt.newChat"]}
};

function activate(context) {
  const {window, workspace, commands} = vscode;
  const config = () => workspace.getConfiguration("tribaton");
  const language = () => i18n.pick(config().get("language"), vscode.env.language);
  let t = i18n.make(language());
  const bar = window.createStatusBarItem("tribaton.chat", vscode.StatusBarAlignment.Right, 90);
  bar.name = "Tribaton";
  bar.command = "tribaton.menu";
  let pinned = context.workspaceState.get(PIN);
  let data, problem, list = [], target = {chat: undefined, source: "none"};
  let generation = 0, poll, homeWatcher, homeWatched, disposed = false, armed, panel;
  const timers = {}, chatWatchers = new Map(), keys = {};

  const run = (args, input, timeout) => client.invoke(config(), args, input, timeout);
  const roots = () => (workspace.workspaceFolders || []).filter(f => f.uri.scheme === "file").map(f => f.uri.fsPath);
  const later = (name, fn, ms) => {
    if (disposed) return;
    clearTimeout(timers[name]);
    timers[name] = setTimeout(() => Promise.resolve(fn()).catch(() => {}), ms);
  };
  const setKey = (key, value) => {
    if (keys[key] === value) return;
    keys[key] = value;
    commands.executeCommand("setContext", key, value);
  };

  // ---------------------------------------------------------------------------------------------- which chat
  function activeTab() {
    return window.tabGroups && window.tabGroups.activeTabGroup && window.tabGroups.activeTabGroup.activeTab;
  }

  // Tribaton's row for a chat, or the state a chat that never set its own switch has.
  function rowFor(chat) {
    if (!chat) return undefined;
    const row = data && client.selected(data, chat.id);
    if (row) return row;
    const enabled = !data || data.newChats !== "off";  // before 4.2 every chat started on
    return {id: chat.id, title: chat.title, scope: "chat", running: 0, queued: 0, failed: 0, busy: false, step: "",
            folder: chat.folder, defaultProfile: (data && data.defaultProfile) || "balanced",
            chat: {enabled, profile: "inherit", revision: 0}};
  }

  function nameOf(chat) {
    const row = chat && data && client.selected(data, chat.id);
    return client.clean((chat && chat.title) || (row && row.title) || t("untitled")).slice(0, 60);
  }

  // Claude Code chat folders of this window, and today's Codex thread folder.
  function chatDirs() {
    const dirs = roots().map(root => chats.projectDir(root)).filter(Boolean);
    const d = new Date();
    dirs.push(path.join(chats.codexHome(), "sessions", String(d.getFullYear()),
      String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")));
    return dirs.filter(dir => fs.existsSync(dir));
  }

  function watchChats() {
    const wanted = new Set();
    for (const dir of chatDirs()) {
      wanted.add(dir);
      if (chatWatchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, {persistent: false}, (_, file) => {
          if (!file || String(file).endsWith(".jsonl")) later("files", locate, 1000);
        });
        w.on("error", () => { w.close(); chatWatchers.delete(dir); });
        chatWatchers.set(dir, w);
      } catch { /* focus and tab changes still re-check */ }
    }
    for (const [dir, w] of chatWatchers) if (!wanted.has(dir)) { w.close(); chatWatchers.delete(dir); }
  }

  function locate() {
    try { list = chats.listChats(roots()); } catch { list = []; }
    const tab = activeTab();
    target = chats.resolve(list, {pinned, activeTab: chats.isClaudeTab(tab) ? tab.label : undefined,
                                  tabId: chats.codexTabId(tab, list)});
    claimNewChat();
    watchChats();
    draw();
    schedulePoll();
  }

  // ---------------------------------------------------------------------------------------------- display
  function profileName(row) {
    if (!data.optimizer || !data.routing) return t("on");
    return client.mode(row, t.profiles, t("on"));
  }

  function esc(s) {
    return String(s).replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, "\\$&");
  }

  function tooltip(row) {
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = {enabledCommands: ["tribaton.toggle", "tribaton.menu", "tribaton.dashboard", "tribaton.install"]};
    if (!data) {
      md.appendMarkdown(esc(problem && problem.code === "missing" ? t("notFound") : t("error", problem ? problem.message : "")));
      if (problem && problem.code === "missing") md.appendMarkdown("\n\n[" + esc(t("install")) + "](command:tribaton.install)");
      return md;
    }
    const chat = target.chat;
    if (!chat) {
      md.appendMarkdown(esc(t("noChat")));
      return md;
    }
    const source = {tab: t("srcTab"), recent: t("srcRecent"), pinned: t("srcPinned")}[target.source] || "";
    const c = row.chat;
    const jobs = [row.running && t("running", row.running), row.queued && t("queued", row.queued),
                  row.failed && t("failed", row.failed)].filter(Boolean).join(", ") || t("tipNone");
    const lines = [
      "**" + esc(nameOf(chat)) + "** · `" + client.clean(chat.id).slice(-8) + "`",
      "_" + esc(source) + "_",
      "",
      esc(t("tipChat")) + ": " + esc(c.pending ? t("pending") : c.enabled ? t("on") : t("off")) +
        (c.enabled ? " · " + esc(t("tipProfile")) + ": " + esc(profileName(row)) : ""),
      esc(t("tipJobs")) + ": " + esc(jobs),
      row.step ? esc(t("tipStep")) + ": " + esc(client.clean(row.step).slice(0, 90)) : null,
      esc(t("tipTribaton")) + ": " + esc(data.hooks ? t("tipRunning") : t("tipNotRunning")) +
        (data.newChats ? " · " + esc(t("tipNewChats", data.newChats === "off" ? t("off") : t("on"))) : ""),
      "",
      "[" + esc(c.enabled ? t("tipToggleOff") : t("tipToggleOn")) + "](command:tribaton.toggle) · [" +
        esc(t("tipMenu")) + "](command:tribaton.menu) · [" + esc(t("tipDashboard")) + "](command:tribaton.dashboard)"
    ];
    md.appendMarkdown(lines.filter(l => l !== null).join("  \n"));
    return md;
  }

  function draw() {
    if (disposed) return;
    const chat = target.chat, row = rowFor(chat);
    const c = row && row.chat;
    setKey("tribaton.ready", !!data);
    setKey("tribaton.hasChat", !!(data && chat));
    setKey("tribaton.chatOn", !!(data && c && c.enabled && !c.pending));
    setKey("tribaton.chatPending", !!(data && c && c.pending));
    bar.command = !data && problem && problem.code === "missing" ? "tribaton.install" : "tribaton.menu";
    if (!data) bar.text = "$(warning) " + (problem && problem.code === "missing" ? t("barSetup") : t("barError"));
    else if (!chat) bar.text = "$(organization) " + t("barNoChat");
    else if (c.pending) bar.text = "$(clock) " + t("barPending");
    else if (!c.enabled) bar.text = "$(circle-slash) " + t("barOff");
    else if (!data.hooks) bar.text = "$(debug-pause) " + t("barStopped");
    else {
      bar.text = "$(organization) " + t("barOn", profileName(row)) +
        (row.running ? " · $(sync~spin) " + row.running : "") + (row.queued ? " · $(watch) " + row.queued : "");
    }
    bar.tooltip = tooltip(row);
    if (config().get("statusBar") === false) bar.hide(); else bar.show();
  }

  // ---------------------------------------------------------------------------------------------- Tribaton state
  function watchHome(home) {
    if (!home || homeWatched === home) return;
    if (homeWatcher) homeWatcher.close();
    try {
      const w = fs.watch(home, {persistent: false}, (_, file) => {
        if (["settings.json", "on", "sessions.json"].includes(String(file))) later("refresh", refresh, 1200);
      });
      w.on("error", () => { w.close(); if (homeWatcher === w) homeWatched = undefined; });
      homeWatcher = w;
      homeWatched = home;
    } catch { homeWatched = undefined; }  // focus and actions still refresh
  }

  function schedulePoll() {
    clearTimeout(poll);
    const row = data && target.chat && client.selected(data, target.chat.id);
    if (row && (row.running || row.queued || row.busy)) poll = setTimeout(() => refresh().catch(() => {}), POLL_MS);
  }

  async function refresh() {
    clearTimeout(timers.refresh);
    const request = ++generation;
    try {
      const d = JSON.parse(await run(["chat", "--list"]));
      if (!Array.isArray(d.chats)) throw client.failure("old", t("tooOld"));
      if (disposed || request !== generation) return data && data.version;
      data = d;
      problem = undefined;
      watchHome(d.home);
    } catch (e) {
      if (disposed || request !== generation) return;
      data = undefined;
      problem = e;
    }
    locate();
    return data && data.version;
  }

  // Every command acts on the chat as it is now, not as the last debounced update saw it.
  async function ready() {
    if (!data) await refresh();
    else locate();
    if (data) return true;
    if (problem && problem.code === "missing") {
      if (await window.showWarningMessage(t("notFound"), t("install")) === t("install")) await install();
      return false;
    }
    throw problem || new Error("unavailable");
  }

  // ---------------------------------------------------------------------------------------------- changes
  async function apply(row, patch, op) {
    const send = async action => JSON.parse(await run(["chat", "--request"], client.command(row, patch, action)));
    const title = nameOf(target.chat && target.chat.id === row.id ? target.chat : row);
    if (op === "cancel") {
      await send(op);
    } else if (op === "activate") {
      const yes = t("forceApply");
      if (await window.showWarningMessage(title, {modal: true, detail: t("forceDetail")}, yes) !== yes) return false;
      await send(op);
    } else {
      const preview = await send("preview");
      if (!preview.risk) return true;  // nothing to change
      const ids = preview.risk.ids;
      let action = "defer";
      if (ids.length) {
        const wait = t("waitApply"), force = t("forceApply");
        const answer = await window.showWarningMessage(title, {modal: true,
          detail: t("jobsActive", ids.length) + "\n" + ids.slice(0, 4).join(", ")}, wait, force);
        if (!answer) return false;
        action = answer === force ? "force" : "defer";
      }
      await send(action);
    }
    await refresh();
    return true;
  }

  // A chat in the sidebar is invisible to other extensions: when two chats were used lately, ask which one.
  async function confirmTarget() {
    const chat = target.chat;
    if (target.source !== "recent") return chat;
    const now = Date.now();
    const close = list.filter(c => now - (c.prompt || c.mtime) < AMBIGUOUS_MS);
    if (close.length < 2) return chat;
    const picked = await choose(close, chat);
    return picked && picked.chat;
  }

  function announce(chat, message) {
    window.setStatusBarMessage("$(organization) " + message, 4000);
  }

  async function turnOn(chosen) {
    if (!chosen && !await ready()) return;
    const chat = chosen || await confirmTarget();
    if (!chat) {
      if (!target.chat) window.showInformationMessage(t("noChat"));
      return;
    }
    let row = rowFor(chat);
    if (row.chat.pending) return menu();
    if (!data.hooks && config().get("startOnEnable") !== false) await startAll();
    row = rowFor(chat);
    if (!row.chat.enabled && !await apply(row, {enabled: true})) return;
    const now = rowFor(chat).chat;
    announce(chat, now.pending ? t("queuedChange", nameOf(chat)) : t("turnedOn", nameOf(chat)));
  }

  async function turnOff(chosen) {
    if (!chosen && !await ready()) return;
    const chat = chosen || await confirmTarget();
    if (!chat) return;
    const row = rowFor(chat);
    if (row.chat.pending) return menu();
    if (row.chat.enabled && !await apply(row, {enabled: false})) return;
    const now = rowFor(chat).chat;
    announce(chat, now.pending ? t("queuedChange", nameOf(chat)) : t("turnedOff", nameOf(chat)));
  }

  async function toggle() {
    if (!await ready()) return;
    const chat = await confirmTarget();
    if (!chat) {
      if (!target.chat) window.showInformationMessage(t("noChat"));
      return;
    }
    const row = rowFor(chat);
    return row.chat.enabled && !row.chat.pending ? turnOff(chat) : turnOn(chat);
  }

  async function startAll() {
    await window.withProgress({location: vscode.ProgressLocation.Notification, title: t("starting")},
      () => run(["on"], undefined, 180000));
    await refresh();
  }

  async function stopAll() {
    if (await window.showWarningMessage(t("stoppingAll"), {modal: true}, t("stop")) !== t("stop")) return;
    await run(["off"], undefined, 60000);
    await refresh();
  }

  async function setNewChats(value) {
    if (!data.newChats) throw new Error(t("needNewer"));
    await run(["chat", "--default", value]);
    await refresh();
  }

  // The Tribaton dashboard in an editor tab (or the browser, by setting). The local server starts if needed.
  async function dashboard() {
    if (!await ready()) return;
    const id = target.chat && target.chat.id;
    const args = ["ui", "--settings", ...(id ? ["--session=" + id] : [])];
    if (config().get("dashboardIn") === "browser") return run(args, undefined, 60000);
    const url = String(await run([...args, "--no-window"], undefined, 60000)).trim().split(/\r?\n/).pop();
    const parsed = /^http:\/\/127\.0\.0\.1:(\d+)\//.exec(url);
    if (!parsed) throw new Error("unexpected dashboard address: " + url.slice(0, 80));
    const port = Number(parsed[1]);
    const src = String(await vscode.env.asExternalUri(vscode.Uri.parse(url + (url.includes("?") ? "&" : "?") +
                                                                        "lang=" + t.lang)));
    if (!panel) {
      panel = window.createWebviewPanel("tribaton.dashboard", "Tribaton", vscode.ViewColumn.Active,
        {enableScripts: true, retainContextWhenHidden: true, portMapping: [{webviewPort: port, extensionHostPort: port}]});
      panel.iconPath = {light: vscode.Uri.joinPath(context.extensionUri, "media", "on-light.svg"),
                        dark: vscode.Uri.joinPath(context.extensionUri, "media", "on-dark.svg")};
      panel.onDidDispose(() => { panel = undefined; });
    } else {
      panel.reveal();
    }
    const origin = new URL(src).origin;
    panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; style-src 'unsafe-inline';">
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%}</style>
</head><body><iframe src="${src.replace(/"/g, "&quot;")}" title="Tribaton"></iframe></body></html>`;
    return panel;
  }

  // ---------------------------------------------------------------------------------------------- new chat by lead
  function leadsInstalled() {
    return Object.keys(LEADS).filter(id => vscode.extensions && vscode.extensions.getExtension(LEADS[id].extension));
  }

  // Open a new chat of this lead; the next new chat of that lead in this window's folders is turned on.
  async function newChat(lead) {
    armed = {lead, at: Date.now(), known: new Set(list.map(c => c.id))};
    let opened = false, last;
    for (const command of LEADS[lead].commands) {
      try {
        await commands.executeCommand(command);
        opened = true;
        break;
      } catch (e) { last = e; }
    }
    if (!opened) {
      armed = undefined;
      throw new Error(t("leadMissing", t("lead_" + lead)) + (last ? " (" + last.message + ")" : ""));
    }
    window.setStatusBarMessage("$(organization) " + t("armed", t("lead_" + lead)), 10000);
  }

  function claimNewChat() {
    if (!armed) return;
    if (Date.now() - armed.at > ARM_MS) { armed = undefined; return; }
    const fresh = list.find(c => c.lead === armed.lead && !armed.known.has(c.id));
    if (!fresh) return;
    armed = undefined;
    (async () => {
      if (!data) return;
      if (!data.hooks && config().get("startOnEnable") !== false) await startAll();
      const row = rowFor(fresh);
      if (!row.chat.enabled && !await apply(row, {enabled: true})) return;
      announce(fresh, t("turnedOn", nameOf(fresh)));
    })().catch(e => window.showErrorMessage(t("error", e.message)));
  }

  // Quick pick of chats; returns {chat} or undefined.
  async function choose(candidates, current) {
    const items = candidates.map(chat => {
      const row = rowFor(chat);
      const state = row.chat.pending ? t("pending") : row.chat.enabled ? t("on") : t("off");
      return {
        label: (current && chat.id === current.id ? "$(check) " : "") + nameOf(chat),
        description: [t("pickLast", i18n.ago(t, chat.prompt || chat.mtime)), state, client.clean(chat.id).slice(-8)].join(" · "),
        detail: client.clean(chat.folder),
        chat
      };
    });
    return window.showQuickPick(items, {title: t("pickTitle"), placeHolder: t("pickPlaceholder"),
                                        matchOnDescription: true, matchOnDetail: true});
  }

  // Claude Code chats of this window, plus chats Tribaton knows in these folders (for example a Codex chat that
  // named itself with `tribaton session`).
  function known() {
    const out = list.slice();
    const ids = new Set(out.map(c => c.id));
    for (const row of (data && data.chats) || []) {
      if (ids.has(row.id) || !client.belongs(row.folder, roots())) continue;
      out.push({id: row.id, title: row.title, folder: row.folder, prompt: Date.parse(row.last || "") || 0, mtime: 0,
                lead: row.lead});
    }
    return out;
  }

  async function pickChat() {
    const picked = await choose(known(), target.chat);
    if (!picked) return;
    pinned = picked.chat.id;
    await context.workspaceState.update(PIN, pinned);
    locate();
  }

  async function follow() {
    pinned = undefined;
    await context.workspaceState.update(PIN, undefined);
    locate();
  }

  async function install() {
    const win = process.platform === "win32";
    const terminal = window.createTerminal({name: t("installTerminal"), ...(win ? {shellPath: "powershell.exe"} : {})});
    terminal.show();
    terminal.sendText(win
      ? `git clone ${REPO} "$HOME\\Documents\\tribaton"; cd "$HOME\\Documents\\tribaton"; python install.py`
      : `git clone ${REPO} ~/Documents/tribaton && cd ~/Documents/tribaton && python3 install.py`, false);
    window.showInformationMessage(t("installNote"));
  }

  async function menu() {
    if (!await ready()) return;
    const chat = target.chat, row = rowFor(chat), items = [];
    if (row) {
      const c = row.chat;
      if (c.pending) {
        const goal = c.pending.target;
        items.push({label: "$(clock) " + t("pendingItem", goal.enabled ? t.profiles[goal.profile] || t("on") : t("off")),
                    description: t("applyNow"), go: () => apply(row, {}, "activate")},
                   {label: "$(discard) " + t("cancelPending"), go: () => apply(row, {}, "cancel")});
      } else {
        items.push({label: c.enabled ? "$(circle-slash) " + t("turnOff") : "$(play) " + t("turnOn"),
                    description: client.clean(chat.id).slice(-8), go: () => c.enabled ? turnOff(chat) : turnOn(chat)});
        if (c.enabled && data.optimizer && data.routing) {
          for (const [profile, name] of Object.entries(t.profiles)) {
            items.push({label: (c.profile === profile ? "$(check) " : "    ") + name,
                        description: profile === "inherit" ? t("profileInherit") : t("profileChat"),
                        go: () => apply(row, {profile})});
          }
        }
      }
    }
    items.push({kind: vscode.QuickPickItemKind && vscode.QuickPickItemKind.Separator, label: ""});
    items.push({label: "$(list-selection) " + t("pickChat"), go: pickChat});
    if (pinned) items.push({label: "$(pinned) " + t("follow"), description: t("followDetail"), go: follow});
    if (data.newChats) {
      const off = data.newChats === "off";
      items.push({label: "$(settings) " + (off ? t("newChatsOff") : t("newChatsOn")),
                  description: off ? t("newChatsOffDetail") : t("newChatsOnDetail"),
                  go: () => setNewChats(off ? "on" : "off")});
    }
    items.push({kind: vscode.QuickPickItemKind && vscode.QuickPickItemKind.Separator, label: ""});
    for (const lead of leadsInstalled()) {
      items.push({label: "$(add) " + t("newChatWith", t("lead_" + lead)), description: t("newChatDetail"),
                  go: () => newChat(lead)});
    }
    items.push({label: "$(dashboard) " + t("dashboard"), description: t("dashboardDetail"), go: dashboard},
               data.hooks ? {label: "$(debug-stop) " + t("stopAll"), go: stopAll}
                          : {label: "$(debug-start) " + t("startAll"), go: startAll},
               {label: "$(gear) " + t("extSettings"),
                go: () => commands.executeCommand("workbench.action.openSettings", "@ext:sonerx7.tribaton")},
               {label: "$(refresh) " + t("refresh"), go: refresh});
    const title = chat ? t("menuTitle", nameOf(chat)) : t("menuNoChat");
    const chosen = await window.showQuickPick(items.filter(i => i.kind || i.go), {title, placeHolder: t("menuHint")});
    if (chosen && chosen.go) await chosen.go();
  }

  // ---------------------------------------------------------------------------------------------- wiring
  const register = (name, fn) => context.subscriptions.push(commands.registerCommand("tribaton." + name, async () => {
    try {
      return await fn();
    } catch (e) {
      later("refresh", refresh, 300);
      const settings = t("extSettings");
      if (await window.showErrorMessage(t("error", e.message), settings) === settings)
        await commands.executeCommand("workbench.action.openSettings", "@ext:sonerx7.tribaton");
    }
  }));
  register("turnOn", () => turnOn());
  register("turnOff", () => turnOff());
  register("toggle", toggle);
  register("pendingMenu", menu);
  register("menu", menu);
  register("select", async () => { if (await ready()) await pickChat(); });
  register("follow", follow);
  register("settings", dashboard);
  register("dashboard", dashboard);
  register("newClaudeChat", () => newChat("claude"));
  register("newCodexChat", () => newChat("codex"));
  register("install", install);
  register("refresh", refresh);

  const tabs = window.tabGroups;
  context.subscriptions.push(bar,
    tabs && tabs.onDidChangeTabs ? tabs.onDidChangeTabs(() => later("tabs", locate, 150)) : {dispose() {}},
    tabs && tabs.onDidChangeTabGroups ? tabs.onDidChangeTabGroups(() => later("tabs", locate, 150)) : {dispose() {}},
    window.onDidChangeWindowState(e => { if (e.focused) later("refresh", refresh, 300); }),
    workspace.onDidChangeWorkspaceFolders ? workspace.onDidChangeWorkspaceFolders(() => later("locate", locate, 300))
                                          : {dispose() {}},
    workspace.onDidChangeConfiguration(e => {
      if (!e.affectsConfiguration("tribaton")) return;
      t = i18n.make(language());
      later("refresh", refresh, 300);
    }),
    {dispose() {
      disposed = true;
      if (homeWatcher) homeWatcher.close();
      for (const w of chatWatchers.values()) w.close();
      for (const k of Object.keys(timers)) clearTimeout(timers[k]);
      clearTimeout(poll);
      if (panel) panel.dispose();
    }});
  draw();
  refresh().catch(() => {});
}

module.exports = {activate};
