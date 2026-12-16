"use strict";
// Finds the Claude Code chat the user is in, from the chat files of the open folders. Only each chat's title and the
// time of its last real prompt are read; nothing else in a transcript is kept or sent anywhere.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const TAIL = 512 * 1024;      // bytes read from the end of a chat file on first sight
const HEAD = 256 * 1024;      // read from the start only when the tail holds no title
const LIMIT = 40;             // most recent chats per folder that are inspected
const DEEP = 5;               // newest chats whose last prompt is searched beyond the tail
const CHUNK = 2 * 1024 * 1024, DEPTH = 16 * 1024 * 1024;
const cache = new Map();      // file -> {size, mtime, info}

function claudeHome(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), ".claude");
}

// Claude Code keeps a folder's chats in projects/<the folder path with every non-alphanumeric character as "-">.
// Very long names are cut at 200 characters and get a hash suffix, so a prefix match covers them.
function projectDir(folder, home = claudeHome()) {
  const root = path.join(home, "projects");
  const name = folder.replace(/[^a-zA-Z0-9]/g, "-");
  const direct = path.join(root, name);
  if (fs.existsSync(direct)) return direct;
  let names;
  try { names = fs.readdirSync(root); } catch { return undefined; }
  const lower = name.toLowerCase();
  const hit = names.find(n => n.toLowerCase() === lower) ||
    (name.length > 200 ? names.find(n => n.toLowerCase().startsWith(lower.slice(0, 200))) : undefined);
  return hit ? path.join(root, hit) : undefined;
}

function readRange(file, start, end) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, end - start));
    const n = fs.readSync(fd, buf, 0, buf.length, start);
    return buf.subarray(0, n).toString("utf8");
  } finally { fs.closeSync(fd); }
}

// The lines that matter: a title, a prompt the user typed (not a tool result, a meta note or a helper's report), and
// the file snapshot Claude Code takes at each prompt (a small line that survives a huge pasted prompt).
function scan(text, info) {
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    const titled = line.includes('"custom-title"') || line.includes('"ai-title"');
    const prompt = line.includes('"promptId"') && line.includes('"type":"user"') && !line.includes('"isMeta":true') &&
      !line.includes('"isSidechain":true') && !line.includes('"tool_result"');
    const snapshot = line.includes('"file-history-snapshot"') && line.includes('"isSnapshotUpdate":false');
    if (!titled && !prompt && !snapshot) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (titled && typeof d.customTitle === "string") info.custom = d.customTitle;
    else if (titled && typeof d.aiTitle === "string") info.ai = d.aiTitle;
    else {
      const t = Date.parse(prompt ? d.timestamp : d.snapshot && d.snapshot.timestamp);
      if (t > info.prompt) info.prompt = t;
    }
  }
}

// A long answer can push the last prompt out of the tail: walk back in chunks until one shows up.
function deepScan(file, from, info, scanner = scan) {
  let end = from;
  while (end > 0 && !info.prompt && from - end < DEPTH) {
    const start = Math.max(0, end - CHUNK);
    let text = readRange(file, start, end);
    const skipped = start > 0 ? text.indexOf("\n") + 1 : 0;
    if (start > 0 && skipped === 0) { end = start; continue; }  // inside one huge line
    scanner(text.slice(skipped), info);
    end = start + Buffer.byteLength(text.slice(0, skipped), "utf8");
    if (start === 0) break;
  }
}

// What a chat file says, read incrementally: a growing file costs only its new complete lines.
function inspect(file, deep = false) {
  const st = fs.statSync(file);
  const old = cache.get(file);
  if (old && old.size === st.size && old.mtime === st.mtimeMs) return old.info;
  const grown = old && st.size > old.end && st.size - old.end <= TAIL;
  const info = grown ? {...old.info} : {custom: "", ai: "", prompt: 0};
  const start = grown ? old.end : Math.max(0, st.size - TAIL);
  let text = readRange(file, start, st.size);
  let skipped = 0;
  if (!grown && start > 0) {  // the first line is cut
    skipped = text.indexOf("\n") + 1;
    text = text.slice(skipped);
  }
  const complete = text.lastIndexOf("\n") + 1;  // a line still being written is read next time
  scan(text.slice(0, complete), info);
  if (!info.custom && !info.ai && !grown && st.size > TAIL) scan(readRange(file, 0, Math.min(HEAD, st.size)), info);
  if (deep && !info.prompt && !info.deep && st.size > TAIL) {
    deepScan(file, start, info);
    info.deep = true;
  }
  const end = start + skipped + Buffer.byteLength(text.slice(0, complete), "utf8");
  cache.set(file, {size: st.size, mtime: st.mtimeMs, end, info});
  return info;
}

// The recent Claude Code chats of these folders, newest first.
function listClaude(folders, home = claudeHome()) {
  const out = [];
  for (const folder of folders) {
    const dir = projectDir(folder, home);
    if (!dir) continue;
    let files;
    try {
      files = fs.readdirSync(dir).filter(n => n.endsWith(".jsonl")).map(n => {
        const file = path.join(dir, n);
        try { return {file, mtime: fs.statSync(file).mtimeMs}; } catch { return undefined; }
      }).filter(Boolean);
    } catch { continue; }
    files.sort((a, b) => b.mtime - a.mtime);
    files.slice(0, LIMIT).forEach(({file, mtime}, rank) => {
      try {
        const info = inspect(file, rank < DEEP);
        out.push({id: path.basename(file, ".jsonl"), title: info.custom || info.ai, folder, file, mtime,
                  prompt: info.prompt || 0, lead: "claude"});
      } catch { /* a file removed while listing */ }
    });
  }
  return out.sort(recent);
}

// ---------------------------------------------------------------------------------------------- Codex
// Codex keeps each thread in sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl. The first line names the folder;
// each turn starts with a task_started event; the thread id is what Tribaton sees as CODEX_THREAD_ID.
const CODEX_DAYS = 21, CODEX_FILES = 300;
const codexMeta = new Map();  // file -> {id, cwd, title}

function codexHome(env = process.env) {
  return env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(os.homedir(), ".codex");
}

function same(a, b) {
  const rel = path.relative(a, b);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function codexFiles(home) {
  const root = path.join(home, "sessions");
  const out = [];
  const now = new Date();
  for (let i = 0; i < CODEX_DAYS && out.length < CODEX_FILES; i++) {
    const d = new Date(now.getTime() - i * 86400000);
    const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"),
                          String(d.getDate()).padStart(2, "0"));
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) if (n.startsWith("rollout-") && n.endsWith(".jsonl")) out.push(path.join(dir, n));
  }
  return out;
}

// The first few KB hold the thread id, folder and source; only a thread of an open folder is read further, for a
// title. Threads started by `codex exec` (Tribaton's own Codex workers) are not chats and are skipped.
function codexHead(file, folders) {
  let meta = codexMeta.get(file);
  if (!meta) {
    const head = readRange(file, 0, 4096);
    const field = name => (new RegExp('"' + name + '":"((?:[^"\\\\]|\\\\.)*)"').exec(head) || [])[1];
    let cwd = field("cwd");
    try { cwd = cwd && JSON.parse('"' + cwd + '"'); } catch { cwd = undefined; }
    meta = {id: field("id") || field("session_id"), cwd, chat: field("source") !== "exec", title: undefined};
    codexMeta.set(file, meta);
  }
  if (!meta.id || !meta.cwd || !meta.chat) return undefined;
  const folder = folders.find(f => same(path.resolve(f).toLowerCase(), path.resolve(meta.cwd).toLowerCase()));
  if (!folder) return undefined;
  if (meta.title === undefined) meta.title = codexTitle(file);
  return {...meta, folder};
}

function codexTitle(file) {
  const lines = readRange(file, 0, HEAD).split("\n").slice(1, -1);
  for (const line of lines) {
    if (!line.includes('"role":"user"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const p = d.payload || {};
    if (p.type !== "message" || p.role !== "user" || !Array.isArray(p.content)) continue;
    const text = p.content.map(c => (c && c.text) || "").join(" ").trim();
    if (!text || text.startsWith("<") || text.startsWith("# AGENTS.md")) continue;
    return text.replace(/\s+/g, " ").slice(0, 60);
  }
  return "";
}

function scanCodex(text, info) {
  for (const line of text.split("\n")) {
    if (!line.includes('"task_started"')) continue;
    const m = /^\{"timestamp":"([^"]+)"/.exec(line);
    const t = m ? Date.parse(m[1]) : NaN;
    if (t > info.prompt) info.prompt = t;
  }
}

function listCodex(folders, home = codexHome()) {
  const out = [];
  const files = codexFiles(home);
  files.forEach(file => {
    let st;
    try { st = fs.statSync(file); } catch { return; }
    const head = codexHead(file, folders);
    if (!head) return;
    let entry = cache.get(file);
    if (!entry || entry.size !== st.size) {
      const info = {prompt: 0};
      scanCodex(readRange(file, Math.max(0, st.size - TAIL), st.size), info);
      if (!info.prompt && st.size > TAIL) deepScan(file, Math.max(0, st.size - TAIL), info, scanCodex);
      entry = {size: st.size, mtime: st.mtimeMs, end: st.size, info};
      cache.set(file, entry);
    }
    out.push({id: head.id, title: head.title, folder: head.folder, file, mtime: st.mtimeMs, prompt: entry.info.prompt,
              lead: "codex"});
  });
  return out;
}

// Every chat of these folders, from every lead the button knows, newest first.
function listChats(folders, homes = {}) {
  const all = [];
  for (const [list, home] of [[listClaude, homes.claude], [listCodex, homes.codex]]) {
    try { all.push(...list(folders, home)); } catch { /* one lead's files must never hide the other's */ }
  }
  return all.sort(recent);
}

function recent(a, b) {
  return (b.prompt || b.mtime) - (a.prompt || a.mtime);
}

function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
}

// The chat whose title a Claude Code tab shows. A tab title cut with "…" matches by prefix.
function byTitle(chats, label) {
  const want = norm(label);
  if (!want) return undefined;
  const exact = chats.filter(c => c.title && norm(c.title) === want);
  if (exact.length) return exact.sort(recent)[0];
  const cut = want.replace(/(…|\.\.\.)$/, "").trim();
  if (cut === want || cut.length < 4) return undefined;
  return chats.filter(c => c.title && norm(c.title).startsWith(cut)).sort(recent)[0];
}

// Which chat the button controls: a pinned chat, else the Claude Code chat in the active editor tab, else the chat of
// these folders where the user typed last (a chat in the sidebar is invisible to other extensions).
function resolve(chats, {pinned, activeTab, tabId} = {}) {
  if (pinned) {
    const chat = chats.find(c => c.id === pinned);
    return {chat: chat || {id: pinned, title: "", folder: "", prompt: 0, mtime: 0, lead: ""}, source: "pinned"};
  }
  if (tabId) {
    const chat = chats.find(c => c.id === tabId);
    if (chat) return {chat, source: "tab"};
  }
  if (activeTab) {
    const chat = byTitle(chats.filter(c => c.lead === "claude"), activeTab);
    if (chat) return {chat, source: "tab"};
  }
  return chats.length ? {chat: chats.slice().sort(recent)[0], source: "recent"} : {chat: undefined, source: "none"};
}

// A webview tab of the Claude Code extension (its chat panels), as VS Code's tab API reports it.
function isClaudeTab(tab) {
  const type = tab && tab.input && tab.input.viewType;
  return typeof type === "string" && /claudeVSCodePanel$/.test(type);
}

// A Codex chat opened as an editor: its URI carries the thread id.
function codexTabId(tab, chats) {
  const input = tab && tab.input;
  if (!input || input.viewType !== "chatgpt.conversationEditor" || !input.uri) return undefined;
  const uri = String(input.uri);
  const hit = chats.find(c => c.lead === "codex" && uri.includes(c.id));
  return hit && hit.id;
}

module.exports = {claudeHome, codexHome, projectDir, inspect, listChats, listClaude, listCodex, byTitle, resolve,
                  isClaudeTab, codexTabId, recent};
