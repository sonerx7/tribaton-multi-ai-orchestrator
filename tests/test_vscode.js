// Exercise the extension commands against the real CLI, with a fake VS Code host and an isolated home.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const client = require("../vscode/client");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "tribaton-status-"));
process.env.TRIBATON_HOME = home;
const script = path.resolve(__dirname, "../tribaton.py");
const config = {get:k => k === "scriptPath" ? script : ""};
const handlers = {}, subscriptions = [], bar = {show() {}, dispose() {}};
let choice = [], warnings = [], errors = [], binding;
const noop = () => ({dispose() {}});
const fake = {
  StatusBarAlignment:{Right:2},
  commands:{registerCommand(key, fn) { handlers[key] = fn; return noop(); }},
  workspace:{
    getConfiguration:() => config, workspaceFolders:[{uri:{scheme:"file", fsPath:path.dirname(script)}}],
    onDidChangeConfiguration:noop
  },
  window:{
    createStatusBarItem(key, align) { assert.equal(align, 2); return bar; },
    onDidChangeWindowState:noop,
    async showQuickPick(items) {
      const pattern = choice.shift();
      if (pattern === null) return;
      const picked = items.find(x => pattern.test(x.label));
      assert.ok(picked, "no match for " + pattern);
      return picked;
    },
    async showWarningMessage(message, opts, ...buttons) {
      assert.equal(opts.modal, true);
      return buttons[warnings.shift()];
    },
    async showErrorMessage(message) { errors.push(message); }
  }
};
const env = {module:{exports:{}}, setTimeout, clearTimeout, require(name) {
  if (name === "vscode") return fake;
  if (name === "./client") return client;
  return require(name);
}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../vscode/extension.js"), "utf8"), env);
const run = (args, input) => client.invoke(config, args, input).then(JSON.parse);
const status = id => run(["chat", "--session", id]);
async function test() {
  const a = "chat-a", b = "chat-b";
  for (const id of [a,b]) {
    process.env.TRIBATON_SESSION = id;
    await run(["session", "same project"]);
  }
  env.module.exports.activate({subscriptions, workspaceState:{
    get:() => undefined, update:async (_, value) => { binding = value; }
  }});
  await handlers["tribaton.refresh"]();
  assert.match(bar.text, /Sohbet seç/);
  choice = [/Sohbet seç/, /chat-a/, /Ekonomik/];
  await handlers["tribaton.menu"]();
  assert.equal(binding, a);
  assert.equal((await status(a)).profile, "economy");
  assert.equal((await status(b)).profile, "inherit");
  assert.match(bar.text, /Ekonomik/);
  const folder = path.join(home, "jobs", "running");
  fs.mkdirSync(folder, {recursive:true});
  const job = {id:"running", status:"running", session:a, runner_pid:process.pid};
  fs.writeFileSync(path.join(folder,"job.json"), JSON.stringify(job));
  choice = [/sohbette kapat/];
  warnings = [0];
  await handlers["tribaton.menu"]();
  assert.match(bar.text, /Bekliyor/);
  assert.ok((await status(a)).enabled);
  choice = [/Bekliyor/];
  warnings = [0];
  await handlers["tribaton.menu"]();
  assert.match(bar.text, /Kapalı/);
  assert.equal((await status(a)).enabled, false);
  assert.ok((await status(b)).enabled);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder,"job.json"))), job);
  choice = [/Sohbet değiştir/, /chat-b/, null];
  await handlers["tribaton.menu"]();
  assert.equal(binding, b);
  assert.match(bar.text, /Dengeli/);
  assert.deepEqual(errors, []);
  assert.ok(!client.belongs(path.join(home, "a2"), [path.join(home, "a")]));
  assert.equal(client.selected({chats:[{id:"chat-ba"}]}, "chat-b"), undefined);
  console.log("VS Code command integration passed");
}
test().catch(err => {console.error(err); process.exitCode = 1;}).finally(() => {
  for (const item of subscriptions) item.dispose();
});
