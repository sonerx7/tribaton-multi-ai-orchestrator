// Exercise the extension against the real CLI, with a fake VS Code host, an isolated Tribaton home and fake Claude
// Code chat files.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const client = require("../vscode/client");
const chats = require("../vscode/chats");
const i18n = require("../vscode/i18n");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tribaton-status-"));
const claude = fs.mkdtempSync(path.join(os.tmpdir(), "tribaton-claude-"));
const codex = fs.mkdtempSync(path.join(os.tmpdir(), "tribaton-codex-"));
process.env.TRIBATON_HOME = home;
process.env.CLAUDE_CONFIG_DIR = claude;
process.env.CODEX_HOME = codex;
const port = 20000 + Math.floor(Math.random() * 20000);  // never the user's own dashboard port
process.env.TRIBATON_PORT = String(port);
const script = path.resolve(__dirname, "../tribaton.py");
const root = path.dirname(script);
const settings = {scriptPath: script, startOnEnable: false, language: "en", editorButton: true, statusBar: true};
const config = {get: k => settings[k] ?? ""};
const A = "aaaaaaaa-1111-2222-3333-444444444444", B = "bbbbbbbb-1111-2222-3333-444444444444";

// Claude Code chat files: a title line and one typed prompt each.
const dir = path.join(claude, "projects", root.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(dir, {recursive: true});
function transcript(id, title, minutesAgo) {
  const stamp = new Date(Date.now() - minutesAgo * 60000).toISOString();
  const lines = [
    {type: "queue-operation", operation: "enqueue", timestamp: stamp, sessionId: id},
    {parentUuid: null, isSidechain: false, promptId: "p-" + id, type: "user",
     message: {role: "user", content: "hello"}, timestamp: stamp, sessionId: id},
    {parentUuid: "x", isSidechain: false, promptId: "p-" + id, type: "user",
     message: {role: "user", content: [{type: "tool_result", content: "later"}]},
     timestamp: new Date().toISOString(), sessionId: id},
    {type: "ai-title", aiTitle: title, sessionId: id}
  ];
  fs.writeFileSync(path.join(dir, id + ".jsonl"), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
}
transcript(A, "Alpha chat", 120);
transcript(B, "Beta chat", 1);

// Codex threads: one chat of this folder, one `codex exec` worker job that must not count as a chat.
const C = "01a27e25-4c8c-7db1-a897-921a9e45d7da", W = "01a27e25-0000-7db1-a897-921a9e45d7da";
const day = new Date();
const codexDir = path.join(codex, "sessions", String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"),
                           String(day.getDate()).padStart(2, "0"));
fs.mkdirSync(codexDir, {recursive: true});
function thread(id, source, minutesAgo) {
  const stamp = new Date(Date.now() - minutesAgo * 60000).toISOString();
  const lines = [
    {timestamp: stamp, type: "session_meta", payload: {session_id: id, id, cwd: root, originator: "codex_vscode", source}},
    {timestamp: stamp, type: "event_msg", payload: {type: "task_started"}},
    {timestamp: stamp, type: "response_item", payload: {type: "message", role: "user",
      content: [{type: "input_text", text: "# AGENTS.md instructions"}]}},
    {timestamp: stamp, type: "response_item", payload: {type: "message", role: "user",
      content: [{type: "input_text", text: "Gamma codex task"}]}}
  ];
  fs.writeFileSync(path.join(codexDir, "rollout-x-" + id + ".jsonl"), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
}
thread(C, "vscode", 60);
thread(W, "exec", 0);

const handlers = {}, subscriptions = [], context = {}, events = {}, executed = [], panels = [];
const bar = {visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {}};
let choice = [], warnings = [], errors = [], infos = [], tab, picks = [];
const noop = () => ({dispose() {}});
const on = name => fn => { events[name] = fn; return noop(); };
class MarkdownString {
  constructor(value = "") { this.value = value; }
  appendMarkdown(s) { this.value += s; return this; }
}
const fake = {
  StatusBarAlignment: {Right: 2}, ProgressLocation: {Notification: 15}, QuickPickItemKind: {Separator: -1},
  MarkdownString, ViewColumn: {Active: -1},
  Uri: {parse: s => s, joinPath: (...parts) => parts.join("/")},
  env: {language: "en", asExternalUri: async uri => uri},
  extensions: {getExtension: id => ["anthropic.claude-code", "openai.chatgpt"].includes(id) ? {id} : undefined},
  commands: {
    registerCommand(key, fn) { handlers[key] = fn; return noop(); },
    async executeCommand(name, key, value) {
      if (name === "setContext") context[key] = value; else executed.push(name);
    }
  },
  workspace: {
    getConfiguration: () => config, workspaceFolders: [{uri: {scheme: "file", fsPath: root}}],
    onDidChangeConfiguration: noop, onDidChangeWorkspaceFolders: noop
  },
  window: {
    tabGroups: {get activeTabGroup() { return {activeTab: tab}; },
                onDidChangeTabs: on("tabs"), onDidChangeTabGroups: noop},
    createStatusBarItem(key, align) { assert.equal(align, 2); return bar; },
    createWebviewPanel(type, title, column, options) {
      const panel = {type, title, options, webview: {html: ""}, reveal() {}, dispose() {}, onDidDispose: noop};
      panels.push(panel);
      return panel;
    },
    onDidChangeWindowState: noop,
    setStatusBarMessage(text) { infos.push(text); return noop(); },
    async withProgress(_, task) { return task(); },
    async showQuickPick(items, options) {
      picks.push(options.title);
      const pattern = choice.shift();
      if (pattern === null || pattern === undefined) return;
      const picked = items.find(x => pattern.test(x.label));
      assert.ok(picked, "no match for " + pattern + " in " + items.map(x => x.label).join(" | "));
      return picked;
    },
    async showWarningMessage(message, opts, ...buttons) {
      assert.equal(opts.modal, true);
      return buttons[warnings.shift()];
    },
    async showInformationMessage(message) { infos.push(message); },
    async showErrorMessage(message) { errors.push(message); }
  }
};
const env = {module: {exports: {}}, setTimeout, clearTimeout, process, require(name) {
  if (name === "vscode") return fake;
  if (name === "./client") return client;
  if (name === "./chats") return chats;
  if (name === "./i18n") return i18n;
  return require(name);
}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../vscode/extension.js"), "utf8"), env);
const run = (args, input) => client.invoke(config, args, input).then(JSON.parse);
const status = id => run(["chat", "--session", id]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tip = () => bar.tooltip.value;

async function test() {
  // pure helpers
  const list = chats.listChats([root]);
  assert.deepEqual(list.map(c => [c.id, c.title, c.lead]),
                   [[B, "Beta chat", "claude"], [C, "Gamma codex task", "codex"], [A, "Alpha chat", "claude"]]);
  assert.ok(Date.now() - list[2].prompt > 100 * 60000, "a tool result is not a prompt");
  assert.equal(chats.codexTabId({input: {viewType: "chatgpt.conversationEditor", uri: "openai-codex:/" + C}}, list), C);
  assert.equal(chats.byTitle(list, "Alpha ch…").id, A);
  assert.equal(chats.byTitle(list, "Alpha"), undefined);
  assert.equal(chats.resolve(list, {activeTab: "Alpha chat"}).source, "tab");
  assert.equal(chats.resolve(list, {pinned: A, activeTab: "Beta chat"}).chat.id, A);
  assert.ok(chats.isClaudeTab({input: {viewType: "mainThreadWebview-claudeVSCodePanel"}}));
  assert.ok(!chats.isClaudeTab({input: {viewType: "mainThreadWebview-chatgpt"}}));

  await run(["chat", "--default", "off"]);
  const state = {};
  env.module.exports.activate({subscriptions, extensionUri: "ext", workspaceState: {
    get: k => state[k], update: async (k, v) => { state[k] = v; }
  }});
  assert.equal(await handlers["tribaton.refresh"](), (await run(["chat", "--list"])).version);
  assert.match(bar.text, /Tribaton: off/);
  assert.match(tip(), /Beta chat/);
  assert.equal(context["tribaton.chatOn"], false);
  assert.equal(context["tribaton.ready"], true);

  // the button turns on only the chat where the user typed last
  await handlers["tribaton.turnOn"]();
  assert.equal((await status(B)).enabled, true);
  assert.equal((await status(A)).enabled, false);
  assert.equal(context["tribaton.chatOn"], true);
  assert.match(infos.pop(), /Beta chat/);
  assert.match(bar.text, /stopped/);  // startOnEnable is off here: the chat is on, Tribaton is not running
  fs.writeFileSync(path.join(home, "on"), "test");
  await handlers["tribaton.refresh"]();
  assert.match(bar.text, /Tribaton: Balanced/);

  // a Claude Code chat in the active tab wins
  tab = {label: "Alpha chat", input: {viewType: "mainThreadWebview-claudeVSCodePanel"}};
  events.tabs();
  await sleep(300);
  assert.match(tip(), /Alpha chat/);
  assert.equal(context["tribaton.chatOn"], false);
  choice = [/Turn on for this chat/];
  await handlers["tribaton.menu"]();
  assert.equal((await status(A)).enabled, true);
  choice = [/Economy/];
  await handlers["tribaton.menu"]();
  assert.equal((await status(A)).profile, "economy");
  assert.equal((await status(B)).profile, "inherit");
  assert.match(bar.text, /Economy/);

  // a running job makes the change wait; applying now never touches the job
  const folder = path.join(home, "jobs", "running");
  fs.mkdirSync(folder, {recursive: true});
  const job = {id: "running", status: "running", session: A, runner_pid: process.pid};
  fs.writeFileSync(path.join(folder, "job.json"), JSON.stringify(job));
  warnings = [0];
  await handlers["tribaton.turnOff"]();
  assert.match(bar.text, /waiting/);
  assert.equal(context["tribaton.chatPending"], true);
  assert.ok((await status(A)).enabled);
  choice = [/Waiting/];
  warnings = [0];
  await handlers["tribaton.menu"]();
  assert.match(bar.text, /off/);
  assert.equal((await status(A)).enabled, false);
  assert.equal((await status(B)).enabled, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, "job.json"))), job);

  // pin another chat, then follow the active one again
  choice = [/Beta chat/];
  await handlers["tribaton.select"]();
  assert.equal(state["tribaton.pinnedChat"], B);
  assert.match(tip(), /Beta chat/);
  await handlers["tribaton.follow"]();
  assert.match(tip(), /Alpha chat/);

  // a Codex chat is controlled by its thread id, which Tribaton sees as CODEX_THREAD_ID
  choice = [/Gamma codex task/];
  await handlers["tribaton.select"]();
  await handlers["tribaton.turnOn"]();
  assert.equal((await status(C)).enabled, true);
  assert.equal((await status(W)).enabled, false);
  await handlers["tribaton.follow"]();

  // two chats used lately and no tab: ask which one
  tab = undefined;
  transcript(A, "Alpha chat", 2);
  events.tabs();
  await sleep(300);
  picks = [];
  choice = [/Alpha chat/];
  await handlers["tribaton.toggle"]();
  assert.equal(picks[0], "Tribaton · chat for this window");
  assert.equal((await status(A)).enabled, true);

  // a new chat started from the menu with Codex as lead turns on when it shows up
  choice = [/New chat · Codex leads/];
  await handlers["tribaton.menu"]();
  assert.equal(executed.pop(), "chatgpt.newCodexPanel");
  const D = "01a27e25-dddd-7db1-a897-921a9e45d7da";
  thread(D, "vscode", 0);
  events.tabs();
  await sleep(1500);
  assert.equal((await status(D)).enabled, true);
  await handlers["tribaton.newClaudeChat"]();
  assert.equal(executed.pop(), "claude-vscode.editor.open");

  // the dashboard opens in a VS Code tab, served by the local Tribaton server
  const shown = await handlers["tribaton.dashboard"]();
  assert.deepEqual(errors, []);
  assert.equal(panels.length, 1);
  assert.equal(JSON.stringify(shown.options.portMapping), JSON.stringify([{webviewPort: port, extensionHostPort: port}]));
  const src = /<iframe src="([^"]+)"/.exec(shown.webview.html)[1].replace(/&amp;/g, "&");
  assert.ok(src.startsWith("http://127.0.0.1:" + port + "/?tab=settings&session="), src);
  assert.ok(src.endsWith("&lang=en"), src);
  assert.equal((await fetch(src)).status, 200);
  await handlers["tribaton.dashboard"]();
  assert.equal(panels.length, 1, "the dashboard tab is reused");

  // new chats default
  choice = [/New chats: off/];
  await handlers["tribaton.menu"]();
  assert.equal((await status("cccccccc")).enabled, true);
  assert.deepEqual(errors, []);
  assert.ok(!client.belongs(path.join(home, "a2"), [path.join(home, "a")]));
  assert.equal(client.selected({chats: [{id: "chat-ba"}]}, "chat-b"), undefined);
  assert.equal(i18n.make("tr")("running", 2), "2 çalışıyor");
  console.log("VS Code command integration passed");
}
test().catch(err => { console.error(err); process.exitCode = 1; }).finally(async () => {
  await client.invoke(config, ["ui", "--stop"]).catch(() => {});
  for (const item of subscriptions) item.dispose();
  fs.rmSync(home, {recursive: true, force: true});
  fs.rmSync(claude, {recursive: true, force: true});
  fs.rmSync(codex, {recursive: true, force: true});
});
