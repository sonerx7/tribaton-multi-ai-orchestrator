// Headless component contract with a minimal DOM stub. No browser, network or third party modules.
"use strict";
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function h(tag, cls, text, kids = []) {
  return {tag, cls, text, children: kids, append(...items) { this.children.push(...items); },
    appendChild(item) { this.children.push(item); }, setAttribute(k, v) { this[k] = v; }};
}
function btn(cls, text, click) { return {...h("button", cls, text), click}; }
const context = { h, btn, LANG: "tr", T: x => x, S: {saveMsg: {}, state: {jobs: [{workdir: "sample"}]}} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../ui/optimizer.js"), "utf8"), context);
const options = { enabled:true, routing:true, helpers:true, learning:false, roles:true, compact:true,
  escalate:true, duplicates:true, profile:"balanced", projects:{}, daily_target:0 };
const st = {version:1, revision:1, optimizer:options};
function flatten(e) { return [e, ...e.children.flatMap(flatten)]; }
for (const lang of ["tr", "en"]) {
  context.LANG = lang;
  const root = h("main");
  context.renderOptimizer(root, st);
  const nodes = flatten(root);
  assert.equal(nodes.filter(x => x.role === "switch").length, 8);
  assert.equal(nodes.filter(x => x["aria-pressed"] === "true").length, 1);
  assert.equal(nodes.filter(x => x.tag === "select").length, 1);
  const pending = h("main");
  context.renderOptimizer(pending, {...st, pending:{ids:["job"], changes:["routing"]}});
  assert.ok(flatten(pending).find(x => x.tag === "fieldset").disabled);
  assert.ok(flatten(pending).some(x => x.text === "job"));
}
const session = {id:"chat-1", title:"Demo", lead:"codex", scope:"chat"};
context.S.state.sessions = [session];
context.S.session = session.id;
for (const enabled of [true, false]) {
  const root = h("main");
  context.renderChatSettings(root, {...st, chats:{"chat-1":{enabled, profile:"inherit", revision:1}}});
  const nodes = flatten(root);
  assert.equal(nodes.find(x => x.role === "switch")["aria-checked"], String(enabled));
  assert.equal(nodes.find(x => x.cls === "optLimit").disabled, !enabled);
}
const waiting = h("main");
context.renderChatSettings(waiting, {...st, chats:{"chat-1":{enabled:true, profile:"quality", revision:2,
  pending:{ids:["task-a"], target:{enabled:false, profile:"quality"}}}}});
assert.ok(flatten(waiting).find(x => x.role === "switch").disabled);
assert.ok(flatten(waiting).some(x => x.text === "task-a"));
console.log("Settings component checks passed");
