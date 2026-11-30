"use strict";
// ---------- constants & helpers ----------
const COL = { claude: "var(--claude)", codex: "var(--codex)", gemini: "var(--gemini)" };
const ST_COL = { queued: "--queued", running: "--running", done: "--done", verified: "--verified", failed: "--failed", killed: "--failed", rejected: "--rejected" };
const FINAL = ["done", "failed", "killed", "verified", "rejected"];
const TIER_LIMIT = { light: 300, medium: 900, heavy: 1800 }; // seconds; fallback only, jobs carry their own `minutes`
const NS = "http://www.w3.org/2000/svg", GRAPH_LIMIT = 12, NH = 58, GAP = 10, MAX_LINES = 400;
const S = { state: null, stats: null, tab: "watch", project: "", selected: null, demo: false, offline: false, tOff: 0,
  session: "", compact: false, feedOpen: false, settings: null, saveMsg: {}, logs: {}, terms: {}, reject: {}, prev: null, notif: false };

const TABS = ["watch", "tree", "board", "stats", "settings"];
const PRESETS = { normal: { subagents: "off", max_subagents: 0, max_parallel: 1 }, auto: { subagents: "auto", max_subagents: 3, max_parallel: 2 }, fast: { subagents: "on", max_subagents: 5, max_parallel: 3 } };
const $ = id => document.getElementById(id);
function h(tag, cls, text, kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  (kids || []).forEach(k => k && e.appendChild(k));
  return e;
}
function sv(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
const cut = (t, n) => { t = String(t == null ? "" : t); return t.length > n ? t.slice(0, Math.max(1, n - 1)) + "…" : t; };
const fmtN = n => { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n); };
const fmtT = sec => { sec = Math.max(0, Math.round(sec || 0)); return sec < 60 ? sec + "s" : sec < 3600 ? Math.floor(sec / 60) + "m" + String(sec % 60).padStart(2, "0") + "s" : Math.floor(sec / 3600) + "h" + String(Math.floor(sec % 3600 / 60)).padStart(2, "0") + "m"; };
const nowMs = () => Date.now() + S.tOff;
function elapsed(j) {
  if (j.started) {
    const e = j.ended ? Date.parse(j.ended) : nowMs(), v = (e - Date.parse(j.started)) / 1000;
    if (isFinite(v)) return v;
  }
  return j.seconds || 0;
}
const stLabel = s => T("st_" + s);
const jobsAll = () => (S.state && S.state.jobs) || [];
const jobsOf = () => jobsAll().filter(j => (!S.project || j.project === S.project) && (!S.session || j.session === S.session));
const sessionsAll = () => (S.state && S.state.sessions) || [];
const jobById = id => jobsAll().find(j => j.id === id);
const wcol = id => COL[id] || "var(--mute)";
function editing() { const a = document.activeElement; return !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.closest("#main,#drawer,#sessions")); }

// ---------- demo backend ----------
const Demo = {
  data: null,
  pools: {
    claude: ["> reading src/router/route.py", "> reading src/router/routes.yaml", "editing src/router/route.py", "editing src/router/select.py", "running tests: {n} passed", "> reading README.md", "editing README.md"],
    gemini: ["> scanning docs/ (14 files)", "> checking links in docs/guide.md", "found stale link: docs/old.md", "> reading docs/api.md", "running tests: {n} passed"],
    codex: [] // silent on purpose: shows the "reports at the end" state
  },
  init() {
    const t = Date.now(), iso = ms => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 19); };
    this.iso = iso;
    const j = (id, name, project, tier, worker, model, status, after, ago, secs, tok, summary, extra) => Object.assign({ id, name, project, tier, kind: "work", worker, model, status, after, group: "",
      created: iso(t - ago * 1000 - 5000), started: status === "queued" ? null : iso(t - ago * 1000), ended: ["running", "queued"].includes(status) ? null : iso(t - (ago - secs) * 1000), seconds: secs, minutes: secs / 60,
      tokens: { input: tok[0], output: tok[1], total: tok[0] + tok[1] }, summary, verify_note: "", warning: "", tries: [], retry_of: "", changed: [], subagents: "off", max_subagents: 0 }, extra || {});
    const jobs = [
      j("j1", "audit-docs", "tribaton", "light", "gemini", "gemini-3.8-flash", "verified", [], 900, 42, [8200, 1900], "Checked 14 docs, found 3 stale links.", { verify_note: "Links confirmed." }),
      j("j2", "refactor-router", "tribaton", "heavy", "claude", "sonnet", "running", ["j1"], 140, 0, [52000, 9800], "Splitting route.py into three modules.", { group: "race-a", subagents: "on", max_subagents: 5 }),
      j("j3", "write-tests", "tribaton", "medium", "codex", "gpt-sol-medium", "running", ["j1"], 95, 0, [21000, 4400], "Adding unit tests for the router.", { group: "race-a" }),
      j("j4", "bench-core", "studio", "medium", "gemini", "gemini-4-hydrogen", "running", [], 500, 0, [30100, 5200], "Running benchmarks."),
      j("j5", "fix-crash", "studio", "heavy", "codex", "gpt-sol-high", "failed", ["j4"], 420, 75, [12000, 800], "Timed out waiting for the Unity editor.", { tries: [{ worker: "codex", status: "failed" }] }),
      j("j6", "draft-readme", "tribaton", "light", "claude", "haiku", "queued", ["j2", "j3"], 0, 0, [0, 0], "Waits for refactor and tests.", { worker: "", model: "" }),
      j("j7", "lint-pass", "studio", "light", "gemini", "gemini-3.8-flash", "rejected", [], 300, 20, [3000, 600], "Changed unrelated files.", { verify_note: "Rejected: touched unrelated files." }),
      j("j8", "old-probe", "tribaton", "light", "claude", "haiku", "killed", [], 1200, 30, [900, 100], "Killed by lead, superseded by j2."),
      j("j9", "summarize-logs", "tribaton", "medium", "codex", "gpt-sol-medium", "done", [], 700, 120, [15000, 2100], "Summarised 6 log files into one page.")];
    jobs.push(
      j("j10", "fix-crash-retry", "studio", "heavy", "claude", "sonnet", "done", ["j4"], 330, 140, [26000, 3100], "Fixed the crash by waiting for the editor ready signal.", { retry_of: "j5", tries: ["codex:gpt-sol-high", "claude:sonnet"], changed: ["src/boot.cs", "src/editor.cs"] }),
      j("d1", "scan-docs", "tribaton", "light", "gemini", "gemini-3.8-flash", "verified", [], 800, 30, [5000, 900], "Scanned 14 docs."),
      j("d2", "rewrite-guide", "tribaton", "medium", "gemini", "gemini-4-hydrogen", "done", ["d1"], 600, 95, [18000, 4200], "Rewrote the guide intro and fixed 3 links.", { changed: ["docs/guide.md", "docs/old.md", "docs/api.md"] }),
      j("d3", "publish-docs", "tribaton", "light", "gemini", "gemini-3.8-flash", "queued", ["d2"], 0, 0, [0, 0], "Waits for the guide.", { worker: "", model: "" }));
    this.meta = { s1: { title: "revinogames", lead: "claude", app: "VS Code", project: "tribaton", ago: 60 }, s2: { title: "shop-api", lead: "codex", app: "VS Code", project: "studio", ago: 180 }, s3: { title: "docs", lead: "gemini", app: "terminal", project: "tribaton", ago: 400 } };
    const sess = { j1: "s1", j2: "s1", j3: "s1", j6: "s1", j8: "s1", j9: "s1", j4: "s2", j5: "s2", j7: "s2", j10: "s2", d1: "s3", d2: "s3", d3: "s3" };
    const chg = { j2: ["src/router/route.py", "src/router/select.py", "src/router/__init__.py"], j3: ["tests/test_route.py"], j9: ["logs/summary.md"], j4: ["bench/core.json"] };
    jobs.forEach(x => { const m = this.meta[sess[x.id]]; x.session = sess[x.id]; x.session_lead = m.lead; x.session_app = m.app; if (chg[x.id]) x.changed = chg[x.id]; });
    const ev = (ago, job, kind, text) => ({ t: iso(t - ago * 1000), job, kind, text });
    this.data = { now: iso(t), version: "demo", lead: { name: "claude", model: "opus" },
      workers: [{ id: "claude", label: "Claude", available: true, reason: "", models: ["sonnet", "haiku"], cooldown_until: null },
        { id: "codex", label: "Codex", available: true, reason: "", models: [], cooldown_until: null },
        { id: "gemini", label: "Gemini", available: true, reason: "", models: [], cooldown_until: null }],
      jobs, events: [ev(5, "j2", "note", "reading router tests"), ev(95, "j3", "start", "started on codex"), ev(140, "j2", "start", "started on claude"), ev(200, "j4", "start", "started on gemini"),
        ev(300, "j5", "fallback", "codex failed, no fallback left"), ev(420, "j5", "start", "started on codex"), ev(580, "j9", "end", "done"), ev(900, "j1", "verify", "verified OK")],
      totals: { jobs: jobs.length, tokens_by_worker: { claude: 62700, codex: 51100, gemini: 48900 }, offloaded_tokens: 162700, runs_today: 9, success_rate: 0.78 } };
    this.stats = { rows: [{ worker: "claude", model: "sonnet", runs: 14, ok: 13, rate: 0.93, avg_seconds: 210, avg_tokens: 42000 }, { worker: "codex", model: "gpt-sol-medium", runs: 11, ok: 8, rate: 0.73, avg_seconds: 150, avg_tokens: 18000 },
      { worker: "gemini", model: "gemini-3.8-flash", runs: 22, ok: 19, rate: 0.86, avg_seconds: 40, avg_tokens: 7000 }],
      suggestions: ["Light jobs succeed 86% on Gemini Flash: keep routing docs there.", "Codex fails more on long Unity jobs: give them a longer limit."] };
  },
  preset(speed) {
    const o = { speed, workers: {} };
    ["claude", "codex", "gemini"].forEach(w => { o.workers[w] = Object.assign({}, PRESETS[speed]); });
    return o;
  },
  api(method, url, body) {
    if (!this.data) this.init();
    const u = new URL(url, "http://x"), p = u.pathname, d = this.data;
    if (p === "/api/state") {
      d.now = this.iso(Date.now());
      d.sessions = Object.keys(this.meta).map(id => { const m = this.meta[id], js = d.jobs.filter(x => x.session === id);
        return { id, title: m.title, lead: m.lead, app: m.app, project: m.project, first: this.iso(Date.now() - 3600000), last: this.iso(Date.now() - m.ago * 1000), jobs: js.length,
          running: js.filter(x => x.status === "running").length, queued: js.filter(x => x.status === "queued").length, failed: js.filter(x => x.status === "failed").length }; });
      return d;
    }
    if (p === "/api/stats") return this.stats;
    if (p === "/api/settings") {
      if (!this.settings) this.settings = this.preset("normal");
      if (method === "POST") {
        if (body.speed) this.settings = this.preset(body.speed);
        else if (body.worker) { const w = this.settings.workers[body.worker]; ["subagents", "max_subagents", "max_parallel"].forEach(k => { if (body[k] != null) w[k] = body[k]; }); }
      }
      return this.settings;
    }
    if (p === "/api/log") return this.log(u.searchParams.get("id"), +u.searchParams.get("from") || 0);
    const m = p.match(/^\/api\/job\/([^/]+)\/(stop|retry|verify)$/), job = m && d.jobs.find(x => x.id === m[1]);
    if (!job) return { ok: false };
    if (m[2] === "stop") { job.status = "killed"; job.ended = this.iso(Date.now()); job.seconds = elapsed(job); }
    else if (m[2] === "verify") { job.status = body.ok ? "verified" : "rejected"; job.verify_note = body.note || ""; }
    else {
      const nj = Object.assign({}, job, { id: "j" + (d.jobs.length + 1), status: "running", started: this.iso(Date.now()), ended: null, seconds: 0, worker: body.worker || job.worker, tries: [], verify_note: "", retry_of: job.id, changed: [] });
      d.jobs.push(nj); return { ok: true, id: nj.id };
    }
    return { ok: true };
  },
  log(id, from) {
    const j = this.data.jobs.find(x => x.id === id);
    if (!j) return { text: "", next: from, status: "unknown" };
    const pool = this.pools[j.worker] || [];
    if (!pool.length || j.status !== "running") return { text: "", next: from, status: j.status };
    const n = Math.floor(elapsed(j) / 2.5) % 80 + 3, lines = [];
    for (let i = from; i < n; i++) lines.push(pool[i % pool.length].replace("{n}", 38 + (i % 7)));
    return { text: lines.join("\n"), next: Math.max(from, n), status: j.status };
  }
};

// ---------- api ----------
async function api(method, url, body) {
  if (S.demo) return Demo.api(method, url, body);
  const opt = { method, cache: "no-store", headers: {} };
  if (method === "POST") { opt.headers = { "X-Tribaton": "1", "Content-Type": "application/json" }; opt.body = JSON.stringify(body || {}); }
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function act(path, body) { try { await api("POST", path, body); } catch (e) {} poll(); }

// ---------- polling ----------
async function poll() {
  try {
    S.state = await api("GET", "/api/state");
    S.offline = false;
    S.tOff = S.demo ? 0 : (Date.parse(S.state.now) - Date.now()) || 0;
  } catch (e) {
    if (!S.state) { S.demo = true; S.offline = true; S.tOff = 0; S.state = Demo.api("GET", "/api/state"); }
    else S.offline = true;
  }
  if (S.state && S.state.settings) S.settings = S.state.settings;
  else if (!S.settings && !S.settingsTried) { S.settingsTried = true; try { S.settings = await api("GET", "/api/settings"); } catch (e) {} }
  if (S.tab === "stats") { try { S.stats = await api("GET", "/api/stats"); } catch (e) {} }
  detectFinals();
  render();
  pollLogs();
}
async function pollLogs() {
  const running = jobsAll().filter(j => j.status === "running");
  await Promise.all(running.map(async j => {
    const L = S.logs[j.id] || (S.logs[j.id] = { off: 0, got: false, busy: false });
    if (L.busy) return;
    L.busy = true;
    try {
      const r = await api("GET", "/api/log?id=" + encodeURIComponent(j.id) + "&from=" + L.off);
      if (typeof r.next === "number") L.off = r.next;
      if (r.text) { L.got = true; appendLog(j.id, r.text); }
    } catch (e) {}
    L.busy = false;
  }));
}
function term(id) {
  if (!S.terms[id]) {
    const t = h("div", "term"); t.dataset.stick = "1";
    t.addEventListener("scroll", () => { t.dataset.stick = t.scrollHeight - t.scrollTop - t.clientHeight < 24 ? "1" : "0"; });
    S.terms[id] = t;
  }
  return S.terms[id];
}
function appendLog(id, text) {
  const t = term(id), stick = t.dataset.stick !== "0";
  text.split("\n").forEach(line => {
    if (!line.trim()) return;
    const c = /^>/.test(line) ? "c" : /error|fail|traceback/i.test(line) ? "e" : /passed|done|ok\b/i.test(line) ? "g" : "";
    t.appendChild(h("div", c, line));
  });
  while (t.childNodes.length > MAX_LINES) t.removeChild(t.firstChild);
  if (stick) t.scrollTop = t.scrollHeight;
}

// ---------- notifications ----------
let flashTimer = null;
function detectFinals() {
  const cur = {};
  jobsAll().forEach(j => { cur[j.id] = j.status; });
  if (S.prev) jobsAll().forEach(j => { if (FINAL.includes(j.status) && S.prev[j.id] && !FINAL.includes(S.prev[j.id])) notifyFinal(j); });
  S.prev = cur;
}
function notifyFinal(j) {
  const msg = T("jobFinal", j.name, stLabel(j.status), j.worker);
  try { if (S.notif && "Notification" in window && Notification.permission === "granted") new Notification(T("title"), { body: msg }); } catch (e) {}
  if (document.hidden) {
    let on = false; clearInterval(flashTimer);
    flashTimer = setInterval(() => { document.title = on ? T("title") : "● " + msg; on = !on; }, 900);
  }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { clearInterval(flashTimer); document.title = T("title"); } });
function bellClick() {
  try {
    if (!("Notification" in window)) return;
    Notification.requestPermission().then(p => { S.notif = p === "granted"; renderChrome(); });
  } catch (e) {}
}
function initNotif() { try { S.notif = "Notification" in window && Notification.permission === "granted"; } catch (e) { S.notif = false; } }

// ---------- chrome ----------
function setTab(tab) {
  S.tab = tab;
  try { localStorage.setItem("tb_tab", tab); } catch (e) {}
  if (tab === "stats") api("GET", "/api/stats").then(r => { S.stats = r; render(); }).catch(() => {});
  render();
}
function renderChrome() {
  const d = S.state;
  $("lead").textContent = T("lead") + ": " + ((d.lead && d.lead.name) || "?") + " · " + ((d.lead && d.lead.model) || "?");
  const m = $("mode"); m.textContent = "";
  if (S.demo) m.appendChild(h("span", "badge", S.offline ? T("offline") : T("demo")));
  $("dot").className = "dot" + (S.offline && !S.demo ? " off" : "");
  $("upd").textContent = new Date(nowMs()).toLocaleTimeString([], { hour12: false });
  const tabs = $("tabs"); tabs.textContent = "";
  TABS.forEach(k => { const b = h("button", k === S.tab ? "on" : "", T(k)); b.type = "button"; b.onclick = () => setTab(k); tabs.appendChild(b); });
  const bell = $("bell");
  bell.className = "ibtn" + (S.notif ? " on" : "");
  bell.title = S.notif ? T("notifyOn") : (("Notification" in window) && Notification.permission === "denied" ? T("notifyDenied") : T("notify"));
  $("lang").textContent = LANG === "en" ? "EN · tr" : "en · TR";
  $("projLbl").textContent = T("project");
  TABS.forEach(k => $("v-" + k).classList.toggle("on", k === S.tab));
}
function ago(iso) {
  const sec = (nowMs() - Date.parse(iso)) / 1000;
  if (!isFinite(sec)) return "";
  return sec < 60 ? T("justNow") : sec < 3600 ? T("agoM", Math.floor(sec / 60)) : sec < 86400 ? T("agoH", Math.floor(sec / 3600)) : T("agoD", Math.floor(sec / 86400));
}
const sessTitle = x => x.title || x.project || x.id;
function setSession(id) { S.session = id; try { localStorage.setItem("tb_session", id); } catch (e) {} render(); }
function renderSessions() {
  const bar = $("sessions"), ss = sessionsAll();
  bar.style.display = ss.length ? "" : "none";
  if (S.session && ss.length && !ss.some(x => x.id === S.session)) S.session = "";
  if (document.activeElement === $("ssel")) return;
  const box = $("schips"), sl = box.scrollLeft; box.textContent = "";
  const chip = (id, kids) => { const b = h("button", "schip" + (S.session === id ? " on" : ""), null, kids); b.type = "button"; b.onclick = () => setSession(id); return b; };
  box.appendChild(chip("", [h("b", "", T("sessAll")), h("span", "sm", ss.length + " \u00b7 " + jobsAll().length + " " + T("jobs"))]));
  ss.forEach(x => {
    const dot = h("span", "sdot"); dot.style.background = COL[x.lead] || "var(--mute)";
    const badges = h("span", "sbad");
    if (x.running) badges.appendChild(h("span", "run", "\u25cf " + x.running));
    if (x.queued) badges.appendChild(h("span", "q", "\u23f3 " + x.queued));
    if (x.failed) badges.appendChild(h("span", "bad", "\u25cf"));
    const c = chip(x.id, [dot, h("span", "stx", null, [h("b", "", sessTitle(x)), h("span", "sm", [x.app, ago(x.last)].filter(Boolean).join(" \u00b7 "))]), badges]);
    c.title = [x.title, x.project, x.lead, x.app].filter(Boolean).join(" \u00b7 ") + (x.failed ? " \u00b7 " + T("failedN", x.failed) : "");
    box.appendChild(c);
  });
  box.scrollLeft = sl;
  const sel = $("ssel"); sel.textContent = "";
  const o0 = h("option", "", T("sessAll")); o0.value = ""; sel.appendChild(o0);
  ss.forEach(x => { const o = h("option", "", sessTitle(x) + " \u00b7 " + (x.app || "") + (x.running ? " \u25cf" + x.running : "")); o.value = x.id; sel.appendChild(o); });
  sel.value = S.session;
}
function renderProject() {
  const sel = $("proj"), ps = [...new Set(jobsAll().map(j => j.project).filter(Boolean))].sort(), key = LANG + ps.join("|");
  if (sel.dataset.key !== key) {
    sel.dataset.key = key; sel.textContent = "";
    const o = h("option", "", T("all")); o.value = ""; sel.appendChild(o);
    ps.forEach(p => { const x = h("option", "", p); x.value = p; sel.appendChild(x); });
  }
  sel.value = S.project;
}
function renderFooter() {
  const d = S.state, f = $("feed"), names = {};
  f.textContent = "";
  jobsAll().forEach(j => { names[j.id] = j; });
  (d.events || []).filter(e => (!S.project || !names[e.job] || names[e.job].project === S.project) && (!S.session || !names[e.job] || names[e.job].session === S.session))
    .slice().sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 15).forEach(e => {
      const k = I18N.en["ev_" + e.kind] ? T("ev_" + e.kind) : (e.kind || "");
      f.appendChild(h("div", "", null, [h("time", "", String(e.t || "").slice(11, 19)), h("i", "", k), h("span", "", (names[e.job] ? names[e.job].name + ": " : "") + (e.text || ""))]));
    });
  if (!f.firstChild) f.appendChild(h("div", "", T("noEvents")));
  f.classList.toggle("open", S.feedOpen);
  const tg = $("feedTg"); tg.textContent = (S.feedOpen ? "\u25b4 " : "\u25be ") + T("events");
  const t = d.totals || {}, tk = Object.values(t.tokens_by_worker || {}).reduce((a, b) => a + (b || 0), 0);
  $("tot").textContent = (t.jobs != null ? t.jobs : jobsAll().length) + " " + T("jobs") + " · " + fmtN(tk) + " " + T("tokens");
}

// ---------- shared: action buttons ----------
function actions(j) {
  const box = h("div", "acts");
  if (j.status === "running") {
    const b = h("button", "btn stop", T("stop")); b.type = "button"; b.onclick = () => act("/api/job/" + j.id + "/stop", {});
    box.appendChild(b); return box;
  }
  if (!FINAL.includes(j.status)) return box;
  if (S.reject[j.id]) {
    const inp = h("input"); inp.placeholder = T("notePh"); inp.maxLength = 300; inp.value = S.reject[j.id] === true ? "" : S.reject[j.id];
    const go = () => { delete S.reject[j.id]; act("/api/job/" + j.id + "/verify", { ok: false, note: inp.value }); };
    inp.onkeydown = e => { if (e.key === "Enter") go(); if (e.key === "Escape") { delete S.reject[j.id]; inp.blur(); render(); } };
    inp.oninput = () => { S.reject[j.id] = inp.value || true; };
    const s = h("button", "btn no", T("send")), c = h("button", "btn", T("cancel"));
    s.type = c.type = "button"; s.onclick = go; c.onclick = () => { delete S.reject[j.id]; render(); };
    box.append(inp, s, c); setTimeout(() => inp.focus(), 0); return box;
  }
  const sel = h("select"), o0 = h("option", "", T("sameWorker")); o0.value = ""; sel.appendChild(o0);
  ((S.state && S.state.workers) || []).forEach(w => { const o = h("option", "", w.label || w.id); o.value = w.id; sel.appendChild(o); });
  const r = h("button", "btn", T("retry")); r.type = "button"; r.onclick = () => act("/api/job/" + j.id + "/retry", { worker: sel.value });
  box.append(sel, r);
  if (j.status === "done") {
    const a = h("button", "btn ok", T("accept")), n = h("button", "btn no", T("reject")); a.type = n.type = "button";
    a.onclick = () => act("/api/job/" + j.id + "/verify", { ok: true, note: "" });
    n.onclick = () => { S.reject[j.id] = true; render(); };
    box.append(a, n);
  }
  return box;
}

// ---------- watch view ----------
function subChip(j) {
  if (!j.subagents || j.subagents === "off") return null;
  return h("span", "pill sub", "\u26a1 " + T("subagents") + (j.max_subagents ? " \u2264" + j.max_subagents : " " + j.subagents));
}
function queueStrip(jobs) {
  const q = jobs.filter(j => j.status === "queued" && !j.worker);
  if (!q.length) return null;
  const tierTxt = j => (I18N.en["tier_" + j.tier] ? T("tier_" + j.tier) : (j.tier || ""));
  return h("div", "queue", null, [h("span", "lbl", T("queue") + " \u00b7 " + q.length)].concat(q.map(j =>
    h("span", "qitem", null, [h("b", "", j.name), h("span", "pill", tierTxt(j)), h("span", "meta", (j.after || []).length ? T("waitingFor") + " " + j.after.join(", ") : "")]))));
}
function runCard(j) {
  const lim = (j.minutes ? j.minutes * 60 : TIER_LIMIT[j.tier] || 900), el = elapsed(j), tk = j.tokens || {};
  const fill = h("i"); fill.style.width = Math.min(100, el / lim * 100) + "%";
  const bar = h("div", "pbar" + (el > lim ? " hot" : ""), null, [fill]);
  const tm = h("span", "tm", fmtT(el) + " / " + fmtT(lim)); tm.dataset.start = j.started || ""; tm.dataset.lim = lim;
  const tierTxt = I18N.en["tier_" + j.tier] ? T("tier_" + j.tier) : (j.tier || "");
  const card = h("div", "job", null, [
    h("div", "jt", null, [h("b", "", j.name), h("span", "pill", tierTxt), subChip(j), h("span", "pill st", stLabel(j.status))]),
    h("div", "meta", null, [h("span", "", j.model || ""), tm, h("span", "", fmtN(tk.total) + " " + T("tokens"))]),
    bar]);
  card.style.setProperty("--sc", "var(--running)");
  return card;
}
function termFor(j) {
  const L = S.logs[j.id] || {};
  if (L.got) return term(j.id);
  return h("div", "term wait", null, [h("span", "spin", null, [h("i"), h("i"), h("i")]), h("span", "", L.busy !== undefined ? T("workingEnd") : T("waitingLog"))]);
}
function finalCard(j) {
  const tk = j.tokens || {};
  const card = h("div", "job", null, [
    h("div", "lbl", T("lastJob")),
    h("div", "jt", null, [h("b", "", j.name), subChip(j), h("span", "pill st", stLabel(j.status))]),
    h("div", "meta", null, [h("span", "", j.model || ""), h("span", "", fmtT(elapsed(j))), h("span", "", fmtN(tk.total) + " " + T("tokens"))]),
    h("div", "sum", j.summary || T("noSummary")), actions(j)]);
  card.style.setProperty("--sc", "var(" + (ST_COL[j.status] || "--queued") + ")");
  return card;
}
function renderWatch() {
  const root = $("v-watch"), jobs = jobsOf(), grid = h("div", "grid");
  (S.state.workers || []).forEach(w => {
    const mine = jobs.filter(j => j.worker === w.id), run = mine.filter(j => j.status === "running");
    const fin = mine.filter(j => FINAL.includes(j.status)).sort((a, b) => String(b.ended || b.started).localeCompare(String(a.ended || a.started)))[0];
    const cool = w.cooldown_until && Date.parse(w.cooldown_until) > nowMs();
    let av;
    if (!w.available) av = h("span", "av off", T("off") + (w.reason ? ": " + w.reason : ""));
    else if (cool) av = h("span", "av cool", T("cooling", new Date(w.cooldown_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })));
    else av = h("span", "av ok", T("available"));
    av.title = w.reason || "";
    const body = h("div", "pb");
    if (run.length) run.forEach(j => { body.appendChild(runCard(j)); body.appendChild(termFor(j)); body.appendChild(actions(j)); });
    else {
      body.appendChild(h("div", "idle", null, [h("div", "moon"), h("b", "", T("idle")), h("span", "", T("idleSub"))]));
      if (fin) body.appendChild(finalCard(fin));
    }
    const p = h("div", "panel", null, [h("div", "ph", null, [h("b", "", w.label || w.id), av]), body]);
    p.style.setProperty("--c", wcol(w.id));
    grid.appendChild(p);
  });
  root.textContent = ""; const qs = queueStrip(jobs); if (qs) root.appendChild(qs); root.appendChild(grid);
  Object.keys(S.terms).forEach(id => { const t = S.terms[id]; if (t.isConnected && t.dataset.stick !== "0") t.scrollTop = t.scrollHeight; });
}
function tick() { // live timers without a full render
  document.querySelectorAll(".tm[data-start]").forEach(e => {
    const st = Date.parse(e.dataset.start); if (!isFinite(st)) return;
    const el = (nowMs() - st) / 1000, lim = +e.dataset.lim;
    e.textContent = fmtT(el) + " / " + fmtT(lim);
    const bar = e.closest(".job").querySelector(".pbar");
    if (bar) { bar.firstChild.style.width = Math.min(100, el / lim * 100) + "%"; bar.classList.toggle("hot", el > lim); }
  });
}

// ---------- board view ----------
function renderBoard() {
  const d = S.state, wrap = $("graph"), svg = $("svg");
  const W = Math.max(300, wrap.clientWidth - 2), pad = 8, lw = (W - pad * 2) / 3, nw = lw - GAP;
  const ws = (d.workers || []).slice(0, 3), jobs = jobsOf(), pos = {};
  let maxY = 130;
  ws.forEach((w, i) => {
    const mine = jobs.filter(j => j.worker === w.id).slice().reverse(), shown = mine.slice(0, GRAPH_LIMIT), x = pad + i * lw + GAP / 2;
    shown.forEach((j, k) => { pos[j.id] = { x, y: 92 + k * (NH + GAP), w: nw, i }; maxY = Math.max(maxY, 92 + k * (NH + GAP) + NH); });
    w._more = mine.length - shown.length; w._x = x;
  });
  const H = Math.max(maxY + 36, 300);
  svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("height", H); svg.textContent = "";
  const defs = sv("defs"), mk = sv("marker", { id: "ar", viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 6, markerHeight: 6, orient: "auto" });
  mk.appendChild(sv("path", { d: "M0 0L8 4L0 8z", style: "fill:var(--mute)" })); defs.appendChild(mk); svg.appendChild(defs);
  ws.forEach(w => {
    svg.appendChild(sv("rect", { x: w._x - GAP / 2 + 1, y: 60, width: lw - 2, height: H - 64, rx: 8, style: "fill:" + wcol(w.id), opacity: .07 }));
    svg.appendChild(sv("text", { x: w._x + nw / 2, y: 78, "text-anchor": "middle", "font-size": 12, "font-weight": 700, style: "fill:" + wcol(w.id) }, w.label || w.id));
  });
  const groups = sv("g"), edges = sv("g"), deps = sv("g"), nodes = sv("g"), lx = W / 2;
  svg.append(groups, edges, deps, nodes);
  const gm = {};
  jobs.forEach(j => { if (j.group && pos[j.id]) { const k = j.group + "|" + pos[j.id].i; (gm[k] = gm[k] || { g: j.group, ps: [] }).ps.push(pos[j.id]); } });
  Object.values(gm).forEach(o => {
    const x = o.ps[0].x - 4, y1 = Math.min(...o.ps.map(p => p.y)) - 14, y2 = Math.max(...o.ps.map(p => p.y)) + NH + 4;
    groups.appendChild(sv("rect", { class: "grp", x, y: y1, width: nw + 8, height: y2 - y1, rx: 10 }));
    groups.appendChild(sv("text", { class: "m", x: x + 6, y: y1 + 10 }, T("group") + " " + cut(o.g, 14)));
  });
  nodes.appendChild(sv("rect", { x: lx - 55, y: 8, width: 110, height: 30, rx: 15, style: "fill:var(--ink)" }));
  nodes.appendChild(sv("text", { x: lx, y: 27, "text-anchor": "middle", "font-size": 12, "font-weight": 700, style: "fill:var(--bg)" }, T("lead") + " · " + cut((d.lead && d.lead.name) || "?", 10)));
  jobs.forEach(j => {
    const p = pos[j.id]; if (!p) return;
    const cx = p.x + p.w / 2, my = (38 + p.y) / 2;
    edges.appendChild(sv("path", { class: "edge" + (j.status === "running" ? " flow" : ""), d: "M" + lx + " 38C" + lx + " " + my + "," + cx + " " + my + "," + cx + " " + p.y }));
    (j.after || []).forEach(a => {
      const q = pos[a]; if (!q) return;
      const y1 = q.y + NH / 2, y2 = p.y + NH / 2; let sx, ex, c1, c2;
      if (q.i === p.i) { sx = q.x; ex = p.x; c1 = sx - 26; c2 = ex - 26; }
      else if (q.i < p.i) { sx = q.x + q.w; ex = p.x; c1 = sx + 24; c2 = ex - 24; }
      else { sx = q.x; ex = p.x + p.w; c1 = sx - 24; c2 = ex + 24; }
      deps.appendChild(sv("path", { class: "dep", d: "M" + sx + " " + y1 + "C" + c1 + " " + y1 + "," + c2 + " " + y2 + "," + ex + " " + y2, "marker-end": "url(#ar)" }));
    });
  });
  const chars = Math.floor((nw - 24) / 5.8), GL = { queued: "…", running: "▶", done: "●", verified: "✓", failed: "✕", killed: "✕", rejected: "!" };
  jobs.forEach(j => {
    const p = pos[j.id]; if (!p) return;
    const c = ST_COL[j.status] || "--queued", g = sv("g", { style: "--sc:var(" + c + ")" });
    g.appendChild(sv("title", {}, j.name + " [" + stLabel(j.status) + "]"));
    g.appendChild(sv("rect", { class: "card" + (j.id === S.selected ? " sel" : "") + (j.status === "running" ? " run" : ""), x: p.x, y: p.y, width: p.w, height: NH, rx: 9 }));
    g.appendChild(sv("rect", { x: p.x, y: p.y + 8, width: 3.5, height: NH - 16, rx: 2, style: "fill:var(" + c + ")" }));
    g.appendChild(sv("text", { x: p.x + 10, y: p.y + 19, "font-size": 12, "font-weight": 700 }, cut(j.name, chars - 3)));
    g.appendChild(sv("text", { x: p.x + p.w - 8, y: p.y + 19, "font-size": 12, "text-anchor": "end", "font-weight": 700, style: "fill:var(" + c + ")" }, GL[j.status] || "?"));
    g.appendChild(sv("text", { class: "m", x: p.x + 10, y: p.y + 34 }, cut(j.model, chars)));
    g.appendChild(sv("text", { class: "m", x: p.x + 10, y: p.y + 49 }, cut(stLabel(j.status) + (j.started ? " · " + fmtT(elapsed(j)) : ""), chars)));
    g.addEventListener("click", () => { S.selected = j.id; render(); });
    nodes.appendChild(g);
  });
  ws.forEach(w => { if (w._more > 0) nodes.appendChild(sv("text", { class: "m", x: w._x + nw / 2, y: maxY + 22, "text-anchor": "middle" }, T("more", w._more))); });
  if (!jobs.length) nodes.appendChild(sv("text", { class: "m", x: W / 2, y: 120, "text-anchor": "middle" }, T("noJobs")));
}
function renderDrawer() {
  const box = $("drawer"), j = (S.tab === "board" || S.tab === "tree") && jobById(S.selected);
  if (!j) { box.className = ""; box.textContent = ""; return; }
  box.className = "open"; box.textContent = "";
  const x = h("button", "x", "×"); x.type = "button"; x.title = T("close"); x.onclick = () => { S.selected = null; render(); };
  const st = h("span", "pill st", stLabel(j.status)); st.style.setProperty("--sc", "var(" + (ST_COL[j.status] || "--queued") + ")");
  box.appendChild(h("h4", "", j.name, [st, x]));
  const kv = (a, b) => { if (b) box.appendChild(h("div", "kv", null, [h("span", "", a), h("span", "", b)])); };
  const t = j.tokens || {};
  kv("id", j.id + " · " + j.project); kv(T("worker"), j.worker + " · " + (j.model || "") + " · " + j.tier);
  kv(T("elapsed"), fmtT(elapsed(j)));
  kv(T("tokens"), T("inTok") + " " + fmtN(t.input) + " / " + T("outTok") + " " + fmtN(t.output) + " / " + T("total") + " " + fmtN(t.total));
  if ((j.after || []).length) kv(T("after"), j.after.join(", "));
  if (j.group) kv(T("group"), j.group);
  if ((j.tries || []).length) kv(T("tries"), j.tries.map(x => typeof x === "string" ? x : [x.worker, x.model || x.status].filter(Boolean).join(":")).join(" \u2192 "));
  kv(T("verifyNote"), j.verify_note); kv(T("warning"), j.warning);
  const links = (label, ids) => {
    if (!ids.length) return;
    const row = h("div", "kv", null, [h("span", "", label)]), c = h("span", "lnks");
    ids.forEach(id => { const o = jobById(id), b = h("button", "lnk", o ? o.name : id); b.type = "button"; b.onclick = () => { S.selected = id; render(); }; c.appendChild(b); });
    row.appendChild(c); box.appendChild(row);
  };
  links(T("dependsOn"), j.after || []);
  links(T("neededBy"), jobsAll().filter(x => (x.after || []).includes(j.id)).map(x => x.id));
  if (j.retry_of) links(T("retryOf"), [j.retry_of]);
  links(T("retriedBy"), jobsAll().filter(x => x.retry_of === j.id).map(x => x.id));
  if ((j.changed || []).length) {
    box.appendChild(h("div", "lbl", T("changed") + " (" + j.changed.length + ")"));
    const ul = h("ul", "files"); j.changed.forEach(f => ul.appendChild(h("li", "", f))); box.appendChild(ul);
  }
  box.appendChild(h("p", "", j.summary || T("noSummary")));
  box.appendChild(actions(j));
}

// ---------- stats view ----------
function renderStats() {
  const root = $("v-stats"), t = S.state.totals || {}, st = S.stats || { rows: [], suggestions: [] };
  root.textContent = "";
  const tile = (cls, n, l) => h("div", "tile " + cls, null, [h("div", "n", n), h("div", "lbl", l)]);
  const sr = t.success_rate;
  root.appendChild(h("div", "hero", null, [tile("big", fmtN(t.offloaded_tokens), T("offloaded")),
    tile("", sr == null ? "–" : Math.round(sr * (sr <= 1 ? 100 : 1)) + "%", T("success")), tile("", t.runs_today == null ? "–" : String(t.runs_today), T("runsToday"))]));
  const tb = h("table"), hr = h("tr");
  ["worker", "model", "runs", "ok", "rate", "avgTime", "avgTok"].forEach(k => hr.appendChild(h("th", "", T(k))));
  tb.appendChild(h("thead", "", null, [hr]));
  const body = h("tbody");
  (st.rows || []).forEach(r => {
    const w = h("td", "", r.worker); w.style.color = wcol(r.worker); w.style.fontWeight = 700;
    const rate = r.rate == null ? "–" : Math.round(r.rate * (r.rate <= 1 ? 100 : 1)) + "%";
    body.appendChild(h("tr", "", null, [w, h("td", "", r.model), h("td", "", String(r.runs)), h("td", "", String(r.ok)), h("td", "", rate), h("td", "", fmtT(r.avg_seconds)), h("td", "", fmtN(r.avg_tokens))]));
  });
  if (!(st.rows || []).length) { const td = h("td", "", T("noStats")); td.colSpan = 7; body.appendChild(h("tr", "", null, [td])); }
  tb.appendChild(body);
  root.appendChild(h("div", "tbl", null, [tb]));
  const ul = h("ul");
  (st.suggestions || []).forEach(x => ul.appendChild(h("li", "", x)));
  root.appendChild(h("div", "sugg", null, [h("h3", "", T("suggestions")), (st.suggestions || []).length ? ul : h("span", "", T("noSugg"))]));
}

// ---------- tree view ----------
function renderTree() {
  const root = $("v-tree"); root.textContent = "";
  const jobs = jobsOf().slice().sort((a, b) => String(a.created || a.started || "").localeCompare(String(b.created || b.started || "")));
  const cb = h("input"); cb.type = "checkbox"; cb.checked = S.compact;
  cb.onchange = () => { S.compact = cb.checked; try { localStorage.setItem("tb_compact", cb.checked ? "1" : "0"); } catch (e) {} render(); };
  root.appendChild(h("div", "tbar", null, [h("label", "tcomp", null, [cb, h("span", "", T("compact"))]),
    h("span", "tleg", T("after") + " \u2193   - - " + T("retryLbl") + "   [ ] " + T("group") + "   \u00b7 " + jobs.length + " " + T("jobs"))]));
  if (!jobs.length) { root.appendChild(h("div", "sugg", T("treeEmpty"))); return; }
  const bySess = !S.session, ss = sessionsAll(), ws = (S.state.workers || []);
  const keyOf = j => bySess ? (j.session || (j.project ? "p:" + j.project : "")) : (j.worker || "");
  const present = [...new Set(jobs.map(keyOf))], order = bySess ? ss.map(x => x.id) : ws.map(w => w.id);
  const lanes = order.filter(k => present.includes(k)).concat(present.filter(k => !order.includes(k)));
  const laneInfo = k => {
    if (bySess) {
      const x = ss.find(y => y.id === k);
      if (x) return { name: sessTitle(x), sub: [x.app, x.lead].filter(Boolean).join(" \u00b7 "), col: COL[x.lead] || "var(--mute)" };
      return { name: k.indexOf("p:") === 0 ? k.slice(2) : T("noSession"), sub: "", col: "var(--mute)" };
    }
    const w = ws.find(y => y.id === k); return { name: w ? (w.label || w.id) : T("queue"), sub: "", col: wcol(k) };
  };
  const c = S.compact, NH2 = c ? 26 : 46, RG = c ? 8 : 20, top = 58, side = 26;
  const avail = Math.max(300, (root.clientWidth || 600) - 4);
  const laneW = Math.min(620, Math.max(300, Math.floor(avail / lanes.length)));
  const pos = {}, races = [], laneEnd = [], inner = laneW - side - 14;
  lanes.forEach((k, li) => {
    const rows = [], rowOf = {}, lx = li * laneW;
    jobs.filter(j => keyOf(j) === k).forEach(j => {
      if (j.group && rowOf[j.group] != null && rows[rowOf[j.group]].length < 3) { rows[rowOf[j.group]].push(j); return; }
      rows.push([j]); if (j.group) rowOf[j.group] = rows.length - 1;
    });
    let y = top;
    rows.forEach((r, ri) => {
      const n = r.length, nw = Math.floor((inner - (n - 1) * 8) / n);
      if (n > 1) y += 14;
      r.forEach((j, ci) => { pos[j.id] = { x: lx + side + ci * (nw + 8), y, w: nw, li, row: ri, col: ci, n }; });
      if (n > 1) races.push({ g: r[0].group, x: lx + side - 4, y: y - 14, w: inner + 8, h: NH2 + 18 });
      y += NH2 + RG;
    });
    laneEnd[li] = y;
  });
  const W = laneW * lanes.length, H = Math.max.apply(null, laneEnd) + 8;
  const svg = sv("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H }); svg.style.width = W + "px";
  const mk = (id, col) => { const m = sv("marker", { id, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 6, markerHeight: 6, orient: "auto" }); m.appendChild(sv("path", { d: "M0 0L8 4L0 8z", style: "fill:" + col })); return m; };
  const defs = sv("defs"); defs.append(mk("ta", "var(--mute)"), mk("tr", "var(--claude)")); svg.appendChild(defs);
  lanes.forEach((k, li) => {
    const inf = laneInfo(k), cx = li * laneW + laneW / 2;
    svg.appendChild(sv("rect", { x: li * laneW + 3, y: 4, width: laneW - 6, height: H - 8, rx: 10, style: "fill:" + inf.col, opacity: .06 }));
    svg.appendChild(sv("text", { x: cx, y: 26, "text-anchor": "middle", "font-size": 13, "font-weight": 700, style: "fill:" + inf.col }, cut(inf.name, Math.floor(laneW / 8))));
    if (inf.sub) svg.appendChild(sv("text", { class: "m", x: cx, y: 42, "text-anchor": "middle" }, cut(inf.sub, Math.floor(laneW / 6))));
  });
  const gG = sv("g"), rG = sv("g"), eG = sv("g"), nG = sv("g"); svg.append(gG, rG, eG, nG);
  races.forEach(r => {
    gG.appendChild(sv("rect", { class: "grp", x: r.x, y: r.y, width: r.w, height: r.h, rx: 8 }));
    gG.appendChild(sv("text", { class: "m", x: r.x + 6, y: r.y + 10 }, T("group") + " " + cut(r.g, 16)));
  });
  // rail per lane
  lanes.forEach((k, li) => {
    const ps = jobs.filter(j => keyOf(j) === k).map(j => pos[j.id]), rx = li * laneW + 12;
    const ys = ps.map(p => p.y + NH2 / 2);
    rG.appendChild(sv("line", { class: "rail", x1: rx, x2: rx, y1: Math.min.apply(null, ys), y2: Math.max.apply(null, ys) }));
    ps.forEach(p => { if (p.col === 0) rG.appendChild(sv("line", { class: "rail", x1: rx, x2: p.x, y1: p.y + NH2 / 2, y2: p.y + NH2 / 2 })); else rG.appendChild(sv("line", { class: "rail dsh", x1: p.x - 8, x2: p.x, y1: p.y + NH2 / 2, y2: p.y + NH2 / 2 })); });
  });
  const lbl = (x, y, t, retry) => eG.appendChild(sv("text", { class: "m el" + (retry ? " rl" : ""), x, y }, t));
  const edge = (a, b, retry) => {
    const p = pos[a], q = pos[b]; if (!p || !q) return;
    const pc = p.y + NH2 / 2, qc = q.y + NH2 / 2, cls = retry ? "tedge retry" : "tedge", mkr = retry ? "url(#tr)" : "url(#ta)", t = retry ? T("retryLbl") : T("after");
    if (p.li === q.li) {
      if (!retry && q.row === p.row + 1 && p.n === 1 && q.n === 1) {
        const x = p.x + 16; eG.appendChild(sv("path", { class: cls, d: "M" + x + " " + (p.y + NH2) + "V" + q.y, "marker-end": mkr })); if (!c) lbl(x + 5, (p.y + NH2 + q.y) / 2 + 3, t);
      } else {
        const rx = p.li * laneW + 12 - (retry ? 0 : 7), my = (pc + qc) / 2;
        eG.appendChild(sv("path", { class: cls, d: "M" + p.x + " " + pc + "C" + (rx - 12) + " " + pc + "," + (rx - 12) + " " + qc + "," + q.x + " " + qc, "marker-end": mkr }));
        if (!c) lbl(rx + 4, my + 3, t, retry);
      }
    } else {
      const right = q.li > p.li, sx = right ? p.x + p.w : p.x, ex = right ? q.x - 2 : q.x + q.w + 2, mx = (sx + ex) / 2;
      eG.appendChild(sv("path", { class: cls, d: "M" + sx + " " + pc + "C" + mx + " " + pc + "," + mx + " " + qc + "," + ex + " " + qc, "marker-end": mkr }));
      if (!c) lbl(mx + 3, (pc + qc) / 2, t, retry);
    }
  };
  jobs.forEach(j => { (j.after || []).forEach(a => edge(a, j.id, false)); if (j.retry_of) edge(j.retry_of, j.id, true); });
  const byId = {}; jobsAll().forEach(j => { byId[j.id] = j; });
  jobs.forEach(j => {
    const p = pos[j.id], col = "var(" + (ST_COL[j.status] || "--queued") + ")", g = sv("g", { style: "--sc:" + col }), cy = p.y + NH2 / 2;
    g.appendChild(sv("title", {}, j.name + " [" + stLabel(j.status) + "]"));
    g.appendChild(sv("rect", { class: "card" + (j.id === S.selected ? " sel" : "") + (j.status === "running" ? " run" : ""), x: p.x, y: p.y, width: p.w, height: NH2, rx: 7 }));
    g.appendChild(sv("rect", { x: p.x, y: p.y + 4, width: 3.5, height: NH2 - 8, rx: 2, style: "fill:" + wcol(j.worker) }));
    g.appendChild(sv("circle", { class: j.status === "running" ? "pdot" : "", cx: p.x - (p.col === 0 ? p.x - (p.li * laneW + 12) : 8), cy, r: 4.5, style: "fill:" + col }));
    const st = stLabel(j.status), cw = c ? 0 : st.length * 5.6 + 12, chars = Math.floor((p.w - 18 - cw) / 6.2);
    g.appendChild(sv("text", { x: p.x + 11, y: c ? cy + 4 : p.y + 17, "font-size": 12, "font-weight": 700 }, cut(j.name, chars)));
    if (!c) {
      g.appendChild(sv("rect", { class: "chip2", x: p.x + p.w - cw - 6, y: p.y + 6, width: cw, height: 15, rx: 7.5, style: "stroke:" + col }));
      g.appendChild(sv("text", { x: p.x + p.w - cw / 2 - 6, y: p.y + 17, "text-anchor": "middle", "font-size": 9.5, "font-weight": 700, style: "fill:" + col }, st));
      const tk = (j.tokens || {}).total || 0, nf = (j.changed || []).length, sub = j.subagents && j.subagents !== "off" ? "\u26a1" + (j.max_subagents ? "\u2264" + j.max_subagents : j.subagents) : "";
      let l2;
      if (j.status === "queued") { const w0 = (j.after || []).map(a => byId[a] ? byId[a].name : a); l2 = w0.length ? T("waitingName", w0[0] + (w0.length > 1 ? " +" + (w0.length - 1) : "")) : st; }
      else l2 = [j.model, j.started ? fmtT(elapsed(j)) : "", tk ? fmtN(tk) : "", nf ? nf + " \u2263" : "", sub].filter(Boolean).join(" \u00b7 ");
      g.appendChild(sv("text", { class: "m", x: p.x + 11, y: p.y + 35 }, cut(l2, Math.floor((p.w - 16) / 5.2))));
    }
    g.addEventListener("click", () => { S.selected = j.id; render(); });
    nG.appendChild(g);
  });
  const wrap = h("div", "tree"); wrap.appendChild(svg); root.appendChild(wrap);
}

// ---------- settings view ----------
const saveTimers = {};
async function saveSettings(body, key) {
  S.saveMsg[key] = { t: "\u2026" };
  try {
    const r = await api("POST", "/api/settings", body);
    if (r && r.error) throw new Error(r.error);
    if (r && r.workers) S.settings = r;
    S.saveMsg[key] = { t: "\u2713 " + T("saved"), ok: true };
    setTimeout(() => { if (S.saveMsg[key] && S.saveMsg[key].ok) { delete S.saveMsg[key]; render(); } }, 2000);
  } catch (e) { S.saveMsg[key] = { t: T("saveError") + ": " + (e.message || e) }; }
  render();
}
function renderSettings() {
  const root = $("v-settings"); root.textContent = "";
  const st = S.settings;
  if (!st) { root.appendChild(h("div", "sugg", T("noSettings"))); return; }
  const speeds = [["fast", "speedFast", "speedFastD"], ["normal", "speedNormal", "speedNormalD"], ["auto", "speedAuto", "speedAutoD"]];
  const cards = h("div", "speeds");
  speeds.forEach(([k, a, b]) => {
    const c = h("button", "speed" + (st.speed === k ? " on" : ""), null, [h("b", "", T(a)), h("span", "", T(b))]); c.type = "button";
    c.onclick = () => { st.speed = k; Object.keys(st.workers || {}).forEach(w => { st.workers[w] = Object.assign({}, PRESETS[k]); }); render(); saveSettings({ speed: k }, "speed"); };
    cards.appendChild(c);
  });
  root.appendChild(h("h3", "", T("speed")));
  root.appendChild(cards);
  const sm = S.saveMsg.speed; if (sm) root.appendChild(h("div", "save" + (sm.ok ? " ok" : " err"), sm.t));
  root.appendChild(h("h3", "", T("perWorker")));
  const rows = h("div", "wrows");
  ((S.state && S.state.workers) || []).forEach(wk => {
    const cfg = (st.workers || {})[wk.id]; if (!cfg) return;
    const push = () => { clearTimeout(saveTimers[wk.id]); saveTimers[wk.id] = setTimeout(() => saveSettings({ worker: wk.id, subagents: cfg.subagents, max_subagents: cfg.max_subagents, max_parallel: cfg.max_parallel }, wk.id), 400); };
    const seg = h("div", "seg");
    ["off", "auto", "on"].forEach(m => { const b = h("button", cfg.subagents === m ? "on" : "", T("sub_" + m)); b.type = "button"; b.onclick = () => { cfg.subagents = m; if (m === "off") cfg.max_subagents = 0; else if (!cfg.max_subagents) cfg.max_subagents = 3; render(); push(); }; seg.appendChild(b); });
    const stepper = (val, min, max, set, disabled) => {
      const m = h("button", "", "\u2212"), p = h("button", "", "+"), n = h("span", "", String(val)); m.type = p.type = "button";
      m.disabled = disabled || val <= min; p.disabled = disabled || val >= max;
      m.onclick = () => { set(val - 1); render(); push(); }; p.onclick = () => { set(val + 1); render(); push(); };
      return h("div", "step" + (disabled ? " dis" : ""), null, [m, n, p]);
    };
    const row = h("div", "wrow", null, [
      h("b", "wn", wk.label || wk.id),
      h("div", "fld", null, [h("span", "lbl", T("subagents")), seg]),
      h("div", "fld", null, [h("span", "lbl", T("maxSub")), stepper(cfg.max_subagents, 0, 16, v => { cfg.max_subagents = v; }, cfg.subagents === "off")]),
      h("div", "fld", null, [h("span", "lbl", T("maxPar")), stepper(cfg.max_parallel, 1, 8, v => { cfg.max_parallel = v; }, false)])]);
    const m = S.saveMsg[wk.id]; if (m) row.appendChild(h("span", "save" + (m.ok ? " ok" : " err"), m.t));
    row.style.setProperty("--c", wcol(wk.id));
    rows.appendChild(row);
  });
  root.appendChild(rows);
  root.appendChild(h("p", "note", T("settingsNote")));
}

// ---------- main render ----------
function render() {
  if (!S.state) return;
  renderChrome(); renderSessions(); renderProject(); renderFooter();
  if (editing()) return; // never rebuild under a focused input
  if (S.tab === "watch") renderWatch();
  else if (S.tab === "board") renderBoard();
  else if (S.tab === "tree") renderTree();
  else if (S.tab === "stats") renderStats();
  else renderSettings();
  renderDrawer();
}

// ---------- boot ----------
(function boot() {
  const q = new URLSearchParams(location.search);
  S.demo = q.get("demo") === "1";
  let tab = q.get("tab");
  try { if (!tab) tab = localStorage.getItem("tb_tab"); } catch (e) {}
  S.tab = TABS.includes(tab) ? tab : "watch";
  document.documentElement.lang = LANG;
  try { S.session = localStorage.getItem("tb_session") || ""; S.compact = localStorage.getItem("tb_compact") === "1"; } catch (e) {}
  if (q.get("session") != null) S.session = q.get("session");
  if (q.get("compact") === "1") S.compact = true;
  try { S.feedOpen = localStorage.getItem("tb_feed") === "1"; } catch (e) {}
  $("feedTg").onclick = () => { S.feedOpen = !S.feedOpen; try { localStorage.setItem("tb_feed", S.feedOpen ? "1" : "0"); } catch (e) {} render(); };
  $("ssel").onchange = e => setSession(e.target.value);
  initNotif();
  $("proj").onchange = e => { S.project = e.target.value; render(); };
  $("bell").onclick = bellClick;
  $("lang").onclick = () => { setLang(LANG === "en" ? "tr" : "en"); $("proj").dataset.key = ""; render(); };
  addEventListener("resize", () => { if (S.state && (S.tab === "board" || S.tab === "tree")) render(); });
  poll();
  setInterval(poll, 1500);
  setInterval(tick, 1000);
})();
