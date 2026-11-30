"use strict";
// Tribaton watch window. Views: Live, Flow (hero), History, Stats, Settings. No libraries; all data text goes in via textContent.
// ---------- constants & helpers ----------
const COL = { claude: "var(--claude)", codex: "var(--codex)", gemini: "var(--gemini)" };
const FINAL = ["done", "failed", "killed", "verified", "rejected"];
const PROBLEM = ["failed", "killed", "rejected"];
const TIER_LIMIT = { light: 300, medium: 900, heavy: 1800 }; // seconds; fallback only, jobs carry their own `minutes`
const MAX_LINES = 300, TRAY_MAX = 8;
const TABS = ["flow", "timeline", "live", "history", "stats", "settings"];
const OLD_TAB = { watch: "live", tree: "flow", board: "history" };
const PRESETS = { normal: { subagents: "off", max_subagents: 0, max_parallel: 1 }, auto: { subagents: "auto", max_subagents: 3, max_parallel: 2 }, fast: { subagents: "on", max_subagents: 5, max_parallel: 3 } };
const NS = "http://www.w3.org/2000/svg";
const S = { state: null, stats: null, tab: "flow", project: "", session: "", selected: null, demo: false, offline: false, tOff: 0,
  side: true, sideOpen: false, settings: null, saveMsg: {}, logs: {}, feeds: {}, reject: {}, prev: null, notif: false, sig: {},
  hf: { st: "all", ai: "", q: "" }, dlog: {}, userAt: 0, trayAll: false };
const $ = id => document.getElementById(id);
function h(tag, cls, text, kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  (kids || []).forEach(k => k && e.appendChild(k));
  return e;
}
function sv(tag, attrs) { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); return e; }
function btn(cls, text, fn, title) { const b = h("button", cls, text); b.type = "button"; if (fn) b.onclick = fn; if (title) b.title = title; return b; }
const cut = (t, n) => { t = String(t == null ? "" : t); return t.length > n ? t.slice(0, Math.max(1, n - 1)) + "…" : t; };
const fmtN = n => { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n); };
const fmtT = sec => { sec = Math.max(0, Math.round(sec || 0)); return sec < 3600 ? Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0") : Math.floor(sec / 3600) + "h " + String(Math.floor(sec % 3600 / 60)).padStart(2, "0") + "m"; };
const nowMs = () => Date.now() + S.tOff;
const whenTxt = iso => { const d = new Date(iso); if (isNaN(d)) return ""; const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }); return d.toDateString() === new Date(nowMs()).toDateString() ? t : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + " " + t; };
const firstLine = t => String(t || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean)[0] || "";
// log lines are plain sentences; drop raw JSON / tool noise and keep them short
const cleanLine = l => { l = String(l || "").trim(); if (!l || /^[{\["]/.test(l) || /^AGY_|^\w+_ERROR:/.test(l)) return ""; return cut(l, 180); };
const hhmm = iso => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
function elapsed(j) {
  if (j.started) { const e = j.ended ? Date.parse(j.ended) : nowMs(), v = (e - Date.parse(j.started)) / 1000; if (isFinite(v)) return v; }
  return j.seconds || 0;
}
const limitOf = j => j.minutes ? j.minutes * 60 : TIER_LIMIT[j.tier] || 900;
const stLabel = s => T("st_" + s);
const jobsAll = () => (S.state && S.state.jobs) || [];
const jobsOf = () => jobsAll().filter(j => (!S.project || j.project === S.project) && (!S.session || j.session === S.session));
const sessionsAll = () => (S.state && S.state.sessions) || [];
const workersAll = () => (S.state && S.state.workers) || [];
const jobById = id => jobsAll().find(j => j.id === id);
const wcol = id => COL[id] || "var(--mute)";
const wname = id => { const w = workersAll().find(x => x.id === id); return w ? (w.label || w.id) : (id ? id[0].toUpperCase() + id.slice(1) : "?"); };
const tierTxt = j => I18N.en["tier_" + j.tier] ? T("tier_" + j.tier) : (j.tier || "");
const ocKey = o => ({ "no quota": "noquota", "time limit": "time" })[o] || o || "running";
const stCls = s => s === "verified" ? "ok" : s === "done" ? "chk" : PROBLEM.includes(s) ? "bad" : s === "running" ? "run" : "wait";
function ago(iso) {
  const sec = (nowMs() - Date.parse(iso)) / 1000;
  if (!isFinite(sec)) return "";
  return sec < 60 ? T("justNow") : sec < 3600 ? T("agoM", Math.floor(sec / 60)) : sec < 86400 ? T("agoH", Math.floor(sec / 3600)) : T("agoD", Math.floor(sec / 86400));
}
function editing() { const a = document.activeElement; return !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.closest("#main,#drawer")); }
// "haiku · effort low · helpers on haiku": which model did the job, how hard it thought, what its helpers ran on
function modelLine(j) {
  const parts = [j.model && j.model !== "default" ? j.model : ""];
  if (j.effort) parts.push(T("effortW") + " " + j.effort);
  if (j.subagent_model && j.subagents && j.subagents !== "off") parts.push(T("helpersOn") + " " + j.subagent_model);
  return parts.filter(Boolean).join(" · ");
}
// One entry per AI that touched the job. Uses job.hops; falls back to job.tries, then to the job itself.
function hopsOf(j) {
  if (Array.isArray(j.hops) && j.hops.length) return j.hops;
  const tr = (j.tries || []).map(x => typeof x === "string" ? { worker: x.split(":")[0], model: x.split(":")[1] || "" } : { worker: x.worker, model: x.model || "", outcome: x.status });
  const last = { worker: j.worker, model: j.model, outcome: j.status === "running" ? "running" : FINAL.includes(j.status) ? (j.status === "killed" ? "stopped" : PROBLEM.includes(j.status) && j.status !== "rejected" ? "failed" : "done") : "" };
  if (!tr.length) return j.worker ? [last] : [];
  if (tr[tr.length - 1].worker !== j.worker && j.worker) tr.push(last);
  return tr.map((x, i) => Object.assign({}, x, { outcome: i === tr.length - 1 ? last.outcome : (x.outcome && x.outcome !== "done" ? x.outcome : "failed") }));
}
// tiny stroke icons (24-unit grid)
const ICON = {
  read: "M4 5h6a3 3 0 0 1 2 1 3 3 0 0 1 2-1h6v13h-6a2 2 0 0 0-2 1 2 2 0 0 0-2-1H4z M12 6v13",
  edit: "M5 19l1-4L16 5l3 3L9 18z M14 7l3 3",
  run: "M8 6l10 6-10 6z",
  think: "M12 4a6 6 0 0 0-3 11v2h6v-2a6 6 0 0 0-3-11z M10 20h4",
  done: "M5 12.5l4.5 4.5L19 7.5",
  err: "M7 7l10 10M17 7L7 17",
  help: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M16 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M3 19c0-3 2.5-5 5-5s5 2 5 5 M13 19c.3-2.2 1.6-4 3-4 2 0 4 1.8 4 4",
  find: "M11 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12z M15.5 15.5L20 20",
  wait: "M12 7v5l3 2 M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  stop: "M7 7h10v10H7z",
  build: "M4 20h16 M6 20v-8h12v8 M9 12V8h6v4 M12 4v4",
  back: "M9 7L4 12l5 5 M4 12h11a5 5 0 0 1 0 10"
};
function icon(name, cls) {
  const s = sv("svg", { viewBox: "0 0 24 24", class: "ic " + (cls || ""), "aria-hidden": "true" });
  s.appendChild(sv("path", { d: ICON[name] || ICON.think }));
  return s;
}
function avatar(id, big) { const a = h("span", "av" + (big ? " big" : ""), id ? wname(id)[0] : "?"); a.style.setProperty("--c", wcol(id)); return a; }

// ---------- demo backend ----------
const Demo = {
  data: null,
  pools: {
    w1: ["Reading tests/test_router.py", "Reading src/router/route.py", "Searching for select_worker in src/", "Editing tests/test_router.py", "Running: python -m unittest tests.test_router", "12 tests passed", "Editing tests/test_select.py", "Running: python -m unittest", "Thinking about the edge cases"],
    w2: ["Reading db/schema.sql", "Comparing two table layouts", "Editing docs/schema.md", "Starting a helper: check the indexes", "Running: sqlite3 demo.db .schema", "Writing the recommendation"],
    w3: ["Reading docs/guide.md", "Checking 42 links in docs/", "Found a broken link in docs/old.md", "Editing docs/guide.md", "Reading docs/api.md"],
    w4: ["Reading db/schema.sql", "Thinking about which layout scales", "Editing notes/schema-b.md"]
  },
  init() {
    const t = Date.now(), iso = ms => new Date(ms).toISOString().slice(0, 19) + "Z";
    this.iso = iso; this.t0b = t;
    const at = s => iso(t - s * 1000);
    const j = (id, name, sess, tier, worker, model, status, ago, secs, summary, x) => Object.assign({ id, name, project: sess === "s2" ? "shop-api" : "tribaton", session: sess, tier, kind: "work", worker, model, status,
      after: [], group: "", created: at(ago + 5), started: status === "queued" ? null : at(ago), ended: ["running", "queued"].includes(status) ? null : at(ago - secs), seconds: secs, minutes: TIER_LIMIT[tier] / 60,
      tokens: { input: secs * 180, output: secs * 30, total: secs * 210 }, summary, verify_note: "", warning: "", tries: [], retry_of: "", changed: [], subagents: "off", max_subagents: 0 }, x || {});
    const jobs = [
      j("w1", "write-tests", "s1", "medium", "claude", "sonnet", "running", 250, 0, "Adding unit tests for the router.", { hops: [
        { worker: "gemini", model: "gemini-4-neon", started: at(400), ended: at(260), outcome: "no quota", note: "Gemini ran out of quota, resting until 18:40" },
        { worker: "claude", model: "sonnet", started: at(250), ended: null, outcome: "running", note: "" }] }),
      j("w2", "choose-db-layout", "s1", "heavy", "claude", "opus", "running", 170, 0, "Comparing two database layouts.", { group: "race-1", subagents: "on", max_subagents: 3 }),
      j("w4", "choose-db-layout", "s1", "heavy", "codex", "gpt-sol-high", "running", 168, 0, "Comparing two database layouts.", { group: "race-1" }),
      j("w3", "fix-doc-links", "s3", "light", "gemini", "gemini-3.8-flash", "running", 95, 0, "Fixing broken links in the guide.", { after: ["d1"] }),
      j("d1", "scan-docs", "s3", "light", "gemini", "gemini-3.8-flash", "verified", 700, 40, "Scanned 14 docs and found 3 broken links.", { verify_note: "Looks right." }),
      j("d3", "publish-docs", "s3", "light", "", "", "queued", 0, 0, "Waits for the link fixes.", { after: ["w3"] }),
      j("f1", "fix-crash", "s2", "heavy", "claude", "sonnet", "done", 640, 210, "Fixed the start-up crash: the app now waits for the editor to be ready.", { changed: ["src/boot.cs", "src/editor.cs"], hops: [
        { worker: "codex", model: "gpt-sol-high", started: at(1500), ended: at(660), outcome: "time limit", note: "Codex hit its 15 min limit" },
        { worker: "claude", model: "sonnet", started: at(640), ended: at(430), outcome: "done", note: "" }] }),
      j("f2", "summarize-logs", "s1", "medium", "codex", "gpt-sol-medium", "verified", 1100, 120, "Summarised 6 log files into one page.", { changed: ["logs/summary.md"] }),
      j("f3", "lint-pass", "s2", "light", "gemini", "gemini-3.8-flash", "rejected", 1500, 30, "Changed files it was not asked to touch.", { verify_note: "Sent back: touched unrelated files." }),
      j("f4", "bench-core", "s2", "medium", "codex", "gpt-sol-medium", "failed", 1900, 300, "Could not start the benchmark: the editor was closed."),
      j("f5", "old-probe", "s1", "light", "claude", "haiku", "killed", 2400, 30, "Stopped by the lead, no longer needed.")];
    this.meta = { s1: { title: "Router refactor", lead: "claude", app: "VS Code", project: "tribaton", ago: 20, busy: true, doing: "Running tests", doingAgo: 12, task: "Split the router refactor into parts and get every test green", activity: [[12, "Running tests"], [40, "Editing select.py", 3], [70, "Fix the route lookup"], [95, "Reading route.py"], [130, "Starting a helper: check the old routing rules"], [300, "Planning how to split the work"], [420, "Searching the code"], [500, "Reading the request"]], step: "Checking the router tests from Claude", steps: [[30, "Checking the router tests from Claude"], [250, "Moved the tests job to Claude (Gemini out of quota)"], [400, "Split the refactor into three jobs"], [900, "Read the router code"]] }, s2: { title: "Shop API crash", lead: "codex", app: "VS Code", project: "shop-api", ago: 420 }, s3: { title: "Docs clean-up", lead: "gemini", app: "Terminal", project: "tribaton", ago: 90, step: "Waiting for the link fixes", steps: [[90, "Waiting for the link fixes"], [700, "Checking every link in the docs"], [900, "Reading the guide"]] } };
    jobs.forEach(x => { const m = this.meta[x.session]; x.session_lead = m.lead; x.session_app = m.app; });
    const ev = (s, job, kind, text) => ({ t: at(s), job, kind, text });
    this.data = { now: iso(t), version: "demo", lead: { name: "claude", model: "opus" },
      workers: [{ id: "claude", label: "Claude", available: true, reason: "", models: ["haiku", "sonnet", "opus"], cooldown_until: null },
        { id: "codex", label: "Codex", available: true, reason: "", models: [], cooldown_until: null },
        { id: "gemini", label: "Gemini", available: true, reason: "", models: [], cooldown_until: null }],
      jobs, events: [ev(95, "w3", "start", "Gemini started (flash, 5 min limit)"), ev(168, "w4", "start", "Codex started the race (high effort, 30 min limit)"),
        ev(170, "w2", "start", "Claude started the race (opus, 30 min limit)"), ev(250, "w1", "start", "Claude took the job over (sonnet, 15 min limit)"),
        ev(260, "w1", "fallback", "Gemini could not take it (out of quota); resting until 18:40, the job moves on"), ev(430, "f1", "end", "finished in 3 min 30 s on Claude"),
        ev(660, "f1", "fallback", "Codex hit its time limit, the job moves on"), ev(660, "d1", "verify", "The lead accepted scan-docs")],
      totals: { jobs: jobs.length, tokens_by_worker: { claude: 62700, codex: 51100, gemini: 48900 }, offloaded_tokens: 162700, runs_today: 11, success_rate: 0.82 } };
    this.stats = { rows: [{ worker: "claude", model: "sonnet", runs: 14, ok: 13, rate: 0.93, avg_seconds: 210, avg_tokens: 42000 }, { worker: "codex", model: "gpt-sol-medium", runs: 11, ok: 8, rate: 0.73, avg_seconds: 150, avg_tokens: 18000 },
      { worker: "gemini", model: "gemini-3.8-flash", runs: 22, ok: 19, rate: 0.86, avg_seconds: 40, avg_tokens: 7000 }],
      suggestions: ["Small doc jobs work 86% of the time on Gemini Flash: keep sending them there.", "Codex runs out of time on long Unity jobs: give them a longer limit."] };
  },
  story(d) { // scripted changes so the moving parts can be watched and tested (?demo=1&story=1)
    const age = (Date.now() - (this.t0 || (this.t0 = Date.now()))) / 1000, J = id => d.jobs.find(x => x.id === id);
    if (age > 4 && J("w3").status === "running") { Object.assign(J("w3"), { status: "done", ended: this.iso(Date.now()), seconds: 100 }); Object.assign(J("d3"), { status: "running", worker: "gemini", model: "gemini-3.8-flash", started: this.iso(Date.now()) }); }
    if (age > 8 && J("w4").worker === "codex") { const w = J("w4"); w.hops = [{ worker: "codex", model: "gpt-sol-high", started: w.started, ended: this.iso(Date.now()), outcome: "no quota", note: "Codex ran out of quota" }, { worker: "gemini", model: "gemini-4-neon", started: this.iso(Date.now()), outcome: "running" }]; w.worker = "gemini"; }
  },
  preset(speed) { const o = { speed, workers: {} }; ["claude", "codex", "gemini"].forEach(w => { o.workers[w] = Object.assign({}, PRESETS[speed]); }); return o; },
  api(method, url, body) {
    if (!this.data) this.init();
    const u = new URL(url, "http://x"), p = u.pathname, d = this.data;
    if (p === "/api/state") {
      d.now = this.iso(Date.now());
      if (/story=1/.test(location.search)) this.story(d);
      d.sessions = Object.keys(this.meta).map(id => { const m = this.meta[id], js = d.jobs.filter(x => x.session === id);
        return { id, title: m.title, lead: m.lead, app: m.app, project: m.project, first: this.iso(Date.now() - 3600000), last: this.iso(Date.now() - m.ago * 1000), jobs: js.length,
          running: js.filter(x => x.status === "running").length, step: m.step || "", busy: !!m.busy, doing: m.doing || "", doing_t: m.doing ? this.iso(this.t0b - m.doingAgo * 1000) : null, task: m.task || "", activity: (m.activity || []).map(([a, t, n]) => ({ t: this.iso(this.t0b - a * 1000), text: t, n })), step_t: m.steps ? this.iso(Date.now() - m.steps[0][0] * 1000) : null, steps: (m.steps || []).map(([a, t]) => ({ t: this.iso(Date.now() - a * 1000), text: t })), queued: js.filter(x => x.status === "queued").length, failed: js.filter(x => x.status === "failed").length }; });
      return d;
    }
    if (p === "/api/stats") return this.stats;
    if (p === "/api/clean" && method === "POST") {
      const cut0 = body.all ? Infinity : body.days ? Date.now() - body.days * 86400000 : null, before = d.jobs.length;
      d.jobs = d.jobs.filter(x => !FINAL.includes(x.status) || (body.session ? x.session !== body.session : cut0 !== Infinity && Date.parse(x.ended || x.created) >= cut0));
      let chats = 0; Object.keys(this.meta).forEach(id => { if ((body.session === id || body.all) && !d.jobs.some(x => x.session === id && !FINAL.includes(x.status)) && !this.meta[id].busy) { delete this.meta[id]; chats++; } });
      return { ok: true, jobs: before - d.jobs.length, chats };
    }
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
      const w = body.worker || job.worker, nj = Object.assign({}, job, { id: "r" + (d.jobs.length + 1), status: "running", started: this.iso(Date.now()), ended: null, seconds: 0, worker: w, hops: [{ worker: w, model: job.model, started: this.iso(Date.now()), outcome: "running" }], verify_note: "", retry_of: job.id, changed: [] });
      d.jobs.push(nj); return { ok: true, id: nj.id };
    }
    return { ok: true };
  },
  log(id, from) {
    const j = this.data.jobs.find(x => x.id === id), pool = j && (this.pools[id] || (j.worker === "codex" ? [] : this.pools.w1));
    if (!j || !pool.length || j.status !== "running") return { text: "", next: from, status: j ? j.status : "unknown" };
    const n = Math.min(pool.length, Math.floor(elapsed(j) / 20) + 4), lines = [];
    for (let i = from; i < n; i++) lines.push(pool[i]);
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
async function act(path, body) { try { await api("POST", path, body); } catch (e) {} S.sig = {}; poll(); }

// ---------- polling ----------
async function poll() {
  try {
    S.state = await api("GET", "/api/state");
    S.offline = false;
    S.tOff = S.demo ? 0 : (Date.parse(S.state.now) - Date.now()) || 0;
  } catch (e) {
    if (!S.state || S.demo) { S.demo = true; S.offline = true; S.tOff = 0; S.state = Demo.api("GET", "/api/state"); }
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
  await Promise.all(jobsAll().filter(j => j.status === "running").map(async j => {
    const L = S.logs[j.id] || (S.logs[j.id] = { off: 0, got: false, busy: false, asked: false });
    if (L.busy) return;
    L.busy = true;
    try {
      const r = await api("GET", "/api/log?id=" + encodeURIComponent(j.id) + "&from=" + L.off);
      L.asked = true;
      if (typeof r.next === "number") L.off = r.next;
      if (r.text) { const first = !L.got; L.got = true; appendLog(j.id, r.text); if (first && S.tab === "live") { S.sig.live = ""; render(); } }
    } catch (e) {}
    L.busy = false;
  }));
}
// ---------- activity feed (plain sentences -> friendly rows) ----------
function lineKind(s) {
  if (/error|fail|traceback|broken|could not/i.test(s)) return "err";
  if (/^(finished|done|all done)|\bpassed\b/i.test(s)) return "done";
  if (/^(running|run:|testing)/i.test(s)) return "run";
  if (/^(editing|writing|creating|updating|adding|deleting|renaming|fixing)/i.test(s)) return "edit";
  if (/^(searching|checking|comparing|scanning|looking|found)/i.test(s)) return "find";
  if (/^(reading|opening|listing)/i.test(s)) return "read";
  if (/helper|subagent/i.test(s)) return "help";
  return "think";
}
const CODE_RE = /(`[^`]+`|(?:[\w.-]+[\/\\])*[\w-]+\.[A-Za-z0-9]{1,5}\b|(?:[\w.-]+\/)+)/g;
function richText(s) { // plain text with file names / commands in monospace; no HTML parsing
  const box = h("span", "tx"), m = s.match(/^(Running:|Starting a helper:)\s*(.*)$/i);
  if (m) { const c = h("code", "", cut(m[2], 90)); c.title = m[2]; box.append(m[1] + " ", c); return box; }
  let i = 0; s.replace(CODE_RE, (x, _g, off) => { if (off > i) box.append(s.slice(i, off)); box.appendChild(h("code", "", x.replace(/`/g, ""))); i = off + x.length; return x; });
  if (i < s.length) box.append(s.slice(i));
  return box;
}
function feed(id) {
  if (!S.feeds[id]) {
    const f = h("div", "feed"); f.dataset.stick = "1";
    f.addEventListener("scroll", () => { f.dataset.stick = f.scrollHeight - f.scrollTop - f.clientHeight < 24 ? "1" : "0"; });
    S.feeds[id] = f;
  }
  return S.feeds[id];
}
function appendLog(id, text) {
  const f = feed(id), stick = f.dataset.stick !== "0";
  text.split("\n").forEach(line => {
    line = cleanLine(line); if (!line) return;
    const k = lineKind(line);
    f.querySelectorAll(".now").forEach(e => e.classList.remove("now"));
    const tx = h("span", "tx", plain(line)); tx.title = line; f.appendChild(h("div", "fl " + k + " now", null, [h("span", "fi", null, [icon(k)]), tx]));
  });
  while (f.childNodes.length > MAX_LINES) f.removeChild(f.firstChild);
  if (stick) f.scrollTop = f.scrollHeight;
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
  const msg = T("jobFinal", j.name, stLabel(j.status), wname(j.worker));
  try { if (S.notif && "Notification" in window && Notification.permission === "granted") new Notification(T("title"), { body: msg }); } catch (e) {}
  if (document.hidden) { let on = false; clearInterval(flashTimer); flashTimer = setInterval(() => { document.title = on ? T("title") : "● " + msg; on = !on; }, 900); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { clearInterval(flashTimer); document.title = T("title"); } });
function bellClick() { try { if ("Notification" in window) Notification.requestPermission().then(p => { S.notif = p === "granted"; renderChrome(); }); } catch (e) {} }

// ---------- chrome: top bar + sidebar ----------
const narrow = () => innerWidth < 800;
function setTab(tab) {
  S.tab = tab; S.selected = null; S.step = null;
  try { localStorage.setItem("tb_tab", tab); } catch (e) {}
  if (tab === "stats") api("GET", "/api/stats").then(r => { S.stats = r; S.sig.stats = ""; render(); }).catch(() => {});
  render();
}
function renderChrome() {
  const m = $("mode"); m.textContent = "";
  if (S.demo) m.appendChild(h("span", "badge", S.offline ? T("offline") : T("demo")));
  $("dot").className = "dot" + (S.offline && !S.demo ? " off" : "");
  $("upd").textContent = new Date(nowMs()).toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit" });
  const tabs = $("tabs");
  if (tabs.dataset.k !== LANG + S.tab) {
    tabs.dataset.k = LANG + S.tab; tabs.textContent = "";
    TABS.forEach(k => tabs.appendChild(btn(k === S.tab ? "on" : "", T(k), () => setTab(k))));
  }
  const bell = $("bell");
  bell.className = "ibtn" + (S.notif ? " on" : "");
  bell.title = S.notif ? T("notifyOn") : (("Notification" in window) && Notification.permission === "denied" ? T("notifyDenied") : T("notify"));
  $("lang").textContent = T("langBtn");
  $("sideTg").title = T("toggleSide");
  TABS.forEach(k => $("v-" + k).classList.toggle("on", k === S.tab));
  document.body.classList.toggle("side-off", !narrow() && !S.side);
  document.body.classList.toggle("side-open", narrow() && S.sideOpen);
}
const sessTitle = x => String(x.title || "").replace(/<[^>]*>/g, "").replace(/[[^]]*]?/g, "").trim() || x.project || x.id;
function setSession(id) { S.session = id; S.sideOpen = false; try { localStorage.setItem("tb_session", id); } catch (e) {} render(); }
// sidebar: recent chats on top, older ones folded, hidden ones kept aside (per browser)
const HID = (() => { try { return JSON.parse(localStorage.getItem("tb_hidden") || "{}") || {}; } catch (e) { return {}; } })();
const saveHid = () => { try { localStorage.setItem("tb_hidden", JSON.stringify(HID)); } catch (e) {} };
const working = x => !!(x.running || x.queued || isBusy(x));
const lastAct = x => Math.max(tms(x.doing_t) || 0, tms(x.step_t) || 0, tms(x.last) || 0);
function isHidden(x) { // a hidden chat comes back by itself when it starts new work
  if (!HID[x.id]) return false;
  if (working(x) && lastAct(x) > HID[x.id]) { delete HID[x.id]; saveHid(); return false; }
  return true;
}
function hideChats(ids) { ids.forEach(id => { HID[id] = Date.now(); if (S.session === id) S.session = ""; }); saveHid(); $("side").dataset.sig = ""; render(); }
function unhide(id) { delete HID[id]; saveHid(); $("side").dataset.sig = ""; render(); }
function sideMenu(e, x) {
  e.preventDefault(); closeMenu();
  const m = h("div", "cmenu"); m.id = "cmenu";
  m.append(btn("mi", T("hide"), () => { closeMenu(); hideChats([x.id]); }), btn("mi", T("hideIdle"), () => { closeMenu(); hideChats(sessionsAll().filter(y => !working(y)).map(y => y.id)); }), btn("mi bad", T("removeGood"), () => { closeMenu(); sheet(sessTitle(x), [[T("removeGood"), T("removeGoodD"), () => cleanUp({ session: x.id })]]); }));
  Object.assign(m.style, { left: Math.min(e.clientX, innerWidth - 220) + "px", top: e.clientY + "px" });
  document.body.appendChild(m);
  setTimeout(() => addEventListener("click", closeMenu, { once: true }), 0);
}
function toast(text) {
  const old = $("toast"); if (old) old.remove();
  const t = h("div", "toast", text); t.id = "toast"; document.body.appendChild(t);
  setTimeout(() => t.classList.add("out"), 3200); setTimeout(() => t.remove(), 3600);
}
async function cleanUp(body) {
  let r = null;
  try { r = await api("POST", "/api/clean", body); } catch (e) { toast(T("cleanFail")); return; }
  if (!r || r.ok === false) { toast(T("cleanFail")); return; }
  if (body.session && S.session === body.session) S.session = "";
  S.sig = {}; $("side").dataset.sig = ""; F.traySig = "";
  toast(T("removedN", r.jobs || 0, r.chats || 0)); poll();
}
function sheet(title, items) { // small calm dialog; each item = [label, explanation, action]
  closeSheet();
  const bg = h("div", "sheetbg"); bg.id = "sheet"; bg.onclick = e => { if (e.target === bg) closeSheet(); };
  const card = h("div", "sheetc", null, [h("h3", "", title)]);
  items.forEach(([lab, sub, fn]) => {
    const go = btn("btn danger", T("confirm"), () => { closeSheet(); fn(); });
    card.appendChild(h("div", "sheetrow", null, [h("div", "", null, [h("b", "", lab), h("span", "", sub)]), go]));
  });
  card.appendChild(btn("btn", T("cancel"), closeSheet));
  bg.appendChild(card); document.body.appendChild(bg);
}
function closeSheet() { const e = $("sheet"); if (e) e.remove(); }
function closeMenu() { const m = $("cmenu"); if (m) m.remove(); }
function renderSide() {
  const side = $("side"), ss = sessionsAll();
  if (S.session && ss.length && !ss.some(x => x.id === S.session)) S.session = "";
  const sig = JSON.stringify([LANG, S.session, S.showHidden, S.showEarlier, HID, ss.map(x => [x.id, x.title, x.running, x.queued, x.failed, x.step, x.doing, isBusy(x), ago(x.doing_t || x.step_t || x.last)])]);
  if (side.dataset.sig === sig) return; side.dataset.sig = sig; side.textContent = "";
  side.appendChild(h("div", "shead", T("chats")));
  const run = jobsAll().filter(j => j.status === "running").length;
  const row = (x, cls) => {
    const id = x ? x.id : "", dot = h("span", "sdot"), r = h("div", "sitem" + (S.session === id ? " on" : "") + (cls ? " " + cls : ""));
    r.tabIndex = 0; r.setAttribute("role", "button");
    r.onclick = () => setSession(id); r.onkeydown = e => { if (e.key === "Enter") setSession(id); };
    if (!x) { dot.style.background = "var(--ink)"; r.append(dot, h("span", "stx", null, [h("b", "", T("allChats")), h("span", "", T("allChatsSub"))])); if (run) r.appendChild(h("span", "sbad", T("runningN", run))); return r; }
    dot.style.background = COL[x.lead] || "var(--mute)";
    const solo = !x.jobs && (isBusy(x) || fresh(x.step_t || x.last, 30));
    const badge = x.running ? T("runningN", x.running) : x.queued ? T("waitingN", x.queued) : solo ? T("soloSide") : "";
    r.title = [sessTitle(x), x.project, wname(x.lead), x.app].filter(Boolean).join(" · ") + (x.failed ? " · " + T("problemsN", x.failed) : "");
    r.append(dot, h("span", "stx", null, [h("b", "", sessTitle(x)), h("span", "", (x.doing ? [plain(x.doing), ago(x.doing_t)] : x.step ? [cut(x.step, 60), ago(x.step_t || x.last)] : [x.app, ago(x.last)]).filter(Boolean).join(" · "))]));
    if (badge) r.appendChild(h("span", "sbad", badge));
    if (cls === "hid") { const u = btn("sx un", T("unhide"), e => { e.stopPropagation(); unhide(x.id); }); r.appendChild(u); }
    else { const xb = btn("sx", "×", e => { e.stopPropagation(); hideChats([x.id]); }, T("hide")); r.appendChild(xb); r.oncontextmenu = e => sideMenu(e, x); }
    if (solo && !x.running && !x.queued) r.classList.add("solo-s"); if (isBusy(x)) r.classList.add("busy");
    return r;
  };
  side.appendChild(row(null)); side.appendChild(h("div", "ssep"));
  const sorted = ss.slice().sort((a, b) => lastAct(b) - lastAct(a)), vis = sorted.filter(x => !isHidden(x)), hid = sorted.filter(isHidden);
  const recent = vis.filter(x => working(x) || nowMs() - lastAct(x) < 12 * 3600000), earlier = vis.filter(x => !recent.includes(x));
  recent.forEach(x => side.appendChild(row(x)));
  if (earlier.length) {
    side.appendChild(btn("sfold", (S.showEarlier ? "▾ " : "▸ ") + T("earlierN", earlier.length), () => { S.showEarlier = !S.showEarlier; render(); }));
    if (S.showEarlier) earlier.forEach(x => side.appendChild(row(x)));
  }
  if (!ss.length) side.appendChild(h("p", "smute", T("noChats")));
  const foot = h("div", "sfoot");
  if (vis.some(x => !working(x))) foot.appendChild(btn("slink", T("clearFinished"), () => hideChats(vis.filter(x => !working(x)).map(x => x.id))));
  foot.appendChild(btn("slink", T("clearHist"), () => sheet(T("clearHistT"), [[T("c7"), T("c7D"), () => cleanUp({ days: 7 })], [T("c1"), T("c1D"), () => cleanUp({ days: 1 })], [T("cAll"), T("cAllD"), () => cleanUp({ all: true })]])));
  if (hid.length) foot.appendChild(btn("slink", (S.showHidden ? T("hideHidden") : T("showHiddenN", hid.length)), () => { S.showHidden = !S.showHidden; render(); }));
  side.appendChild(foot);
  if (S.showHidden) hid.forEach(x => side.appendChild(row(x, "hid")));
}

// ---------- shared: worker state + action buttons ----------
function workerState(w, running) {
  const cool = w.cooldown_until && Date.parse(w.cooldown_until) > nowMs();
  if (!w.available && !cool) return { k: "off", t: w.reason ? T("offWhy", w.reason) : T("off") };
  if (cool) return { k: "cool", t: T("outUntil", whenTxt(w.cooldown_until)) };
  if (running) return { k: "work", t: T("working") };
  return { k: "free", t: T("idle") };
}
function retryMenu(j) {
  const d = h("details", "menu"), s = h("summary", "btn", T("tryAgain")), list = h("div", "mlist");
  const go = body => { d.open = false; act("/api/job/" + j.id + "/retry", body); };
  list.appendChild(btn("mi", T("sameAI"), () => go({ worker: "" })));
  workersAll().filter(w => w.id !== j.worker).forEach(w => { const b = btn("mi", T("onAI", w.label || w.id), () => go({ worker: w.id })); b.prepend(avatar(w.id)); list.appendChild(b); });
  list.appendChild(btn("mi", T("heavier"), () => go({ worker: j.worker, up: true })));
  d.append(s, list);
  return d;
}
function actions(j) {
  const box = h("div", "acts");
  if (j.status === "running") { const b = btn("btn quiet", T("stop"), () => act("/api/job/" + j.id + "/stop", {})); b.prepend(icon("stop")); box.appendChild(b); return box; }
  if (!FINAL.includes(j.status)) return box;
  if (S.reject[j.id]) {
    const inp = h("input"); inp.placeholder = T("notePh"); inp.maxLength = 300; inp.value = S.reject[j.id] === true ? "" : S.reject[j.id];
    const go = () => { delete S.reject[j.id]; act("/api/job/" + j.id + "/verify", { ok: false, note: inp.value }); };
    inp.onkeydown = e => { if (e.key === "Enter") go(); if (e.key === "Escape") { delete S.reject[j.id]; inp.blur(); S.sig = {}; render(); } };
    inp.oninput = () => { S.reject[j.id] = inp.value || true; };
    box.append(inp, btn("btn primary", T("send"), go), btn("btn", T("cancel"), () => { delete S.reject[j.id]; S.sig = {}; render(); }));
    setTimeout(() => inp.focus(), 0); return box;
  }
  if (j.status === "done") {
    box.append(h("span", "hint", T("leadChecks")), btn("btn subtle", T("accept"), () => act("/api/job/" + j.id + "/verify", { ok: true, note: "" })),
      btn("btn subtle", T("reject"), () => { S.reject[j.id] = true; S.sig = {}; render(); }));
  }
  box.appendChild(retryMenu(j));
  return box;
}
function ring(j, size) { // progress ring for time used
  const r = size / 2 - 2.5, c = 2 * Math.PI * r, s = sv("svg", { viewBox: "0 0 " + size + " " + size, width: size, height: size, class: "ring" });
  s.appendChild(sv("circle", { cx: size / 2, cy: size / 2, r, class: "rb" }));
  const f = sv("circle", { cx: size / 2, cy: size / 2, r, class: "rf", "stroke-dasharray": c.toFixed(1), "stroke-dashoffset": (c * (1 - Math.min(1, elapsed(j) / limitOf(j)))).toFixed(1), transform: "rotate(-90 " + size / 2 + " " + size / 2 + ")" });
  f.dataset.start = j.started || ""; f.dataset.lim = limitOf(j); f.dataset.c = c;
  s.appendChild(f);
  return s;
}
function timeLabel(j) { const t = h("span", "tm", fmtT(elapsed(j)) + " / " + fmtT(limitOf(j))); t.dataset.start = j.started || ""; t.dataset.lim = limitOf(j); t.title = T("timeTip"); return t; }
function sizeTag(j) { const s = h("span", "tag", tierTxt(j)); s.title = T("tierTip_" + j.tier); return s; }

// ---------- flow view (hero) ----------
// Built once per layout, then updated in place each poll: tokens are kept by job id and slide (FLIP) when they change AI, fly into Done when finished.
const F = { tok: {}, ghost: {}, traySig: "", known: null, track: {} };
const isToday = iso => { const d = new Date(iso); return !isNaN(d) && d.toDateString() === new Date(nowMs()).toDateString(); };
function follow(el) { if (el && el.isConnected && Date.now() - (S.userAt || 0) > 10000 && S.tab === "flow") el.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
function flash(el) { if (!el) return; el.classList.remove("fresh"); void el.offsetWidth; el.classList.add("fresh"); }
function availText(w) { // one plain sentence about whether this AI can take work
  const st = workerState(w, 0), n = w.label || w.id;
  if (st.k === "cool") return T("restingQ", n, whenTxt(w.cooldown_until));
  if (st.k === "off") return w.reason ? T("offR", n, w.reason) : T("offP", n);
  return T("freeP", n);
}
function renderFlow(force) {
  const root = $("v-flow"), lsig = JSON.stringify([LANG, S.session, S.project, innerWidth > 900, workersAll().map(w => w.id)]);
  if (force || S.sig.flow !== lsig || !root.querySelector(".stage")) {
    S.sig.flow = lsig; root.textContent = ""; F.tok = {}; F.ghost = {}; F.traySig = ""; F.known = null;
    const stage = h("div", "stage");
    const lead = h("div", "lead", null, [h("div", "ltop", null, [h("span", "lav"), h("div", "", null, [h("b", "lname"), h("span", "", T("leadSub"))]), h("span", "pill lcount")]), h("div", "lsteps")]); lead.id = "leadCard";
    stage.appendChild(h("div", "leadrow", null, [lead]));
    stage.appendChild(h("div", "today"));
    stage.appendChild(h("div", "solo"));
    const lanes = h("div", "lanes");
    workersAll().forEach(w => {
      const card = h("div", "aic"); card.dataset.w = w.id; card.style.setProperty("--c", wcol(w.id));
      card.append(h("div", "aih", null, [avatar(w.id, true), h("div", "", null, [h("b", "", w.label || w.id), h("span", "stw", null, [h("i", "sd"), h("span", "swt")])])]), h("div", "aib"), h("div", "aif"));
      lanes.appendChild(card);
    });
    stage.appendChild(h("div", "lbl wcap", T("workers")));
    stage.appendChild(lanes);
    stage.appendChild(h("div", "next", null, [h("span", "lbl", T("upNext"))]));
    stage.appendChild(h("div", "tray", null, [h("div", "lbl", T("finished")), h("div", "tlist")]));
    stage.append(sv("svg", { class: "wires" }), sv("svg", { class: "wires hops2" }), h("div", "wlabels"));
    root.appendChild(stage);
  }
  updateFlow(root.querySelector(".stage"));
}
function updateFlow(stage) {
  const jobs = jobsOf(), run = jobs.filter(j => j.status === "running"), queued = jobs.filter(j => j.status === "queued");
  const first = F.known === null, known = F.known || {};
  // lead + today strip
  const ln = (S.state.lead && S.state.lead.name) || "", lav = stage.querySelector(".lav");
  if (!lav.firstChild) lav.appendChild(avatar(ln, true));
  stage.querySelector(".lname").textContent = T("lead") + " · " + wname(ln);
  const counts = [run.length ? T("runningN", run.length) : "", queued.length ? T("waitingN", queued.length) : ""].filter(Boolean).join(" · ");
  const lc = stage.querySelector(".lcount"); lc.textContent = counts; lc.style.display = counts ? "" : "none";
  leadSteps(stage.querySelector(".lsteps"));
  const tt = S.state.totals || {}, td = jobsAll().filter(j => isToday(j.created || j.started)), sr = tt.success_rate;
  const today = stage.querySelector(".today"); today.textContent = "";
  today.append(h("span", "lbl", T("today")), h("span", "", T("todayJobs", tt.runs_today != null ? tt.runs_today : td.length)));
  if (tt.offloaded_tokens) today.appendChild(h("span", "", T("keptOff", fmtN(tt.offloaded_tokens))));
  if (sr != null) today.appendChild(h("span", "", T("successP", Math.round(sr * (sr <= 1 ? 100 : 1)) + "%")));
  // a chat that works without handing out jobs
  const solo = stage.querySelector(".solo"), ses = S.session && sessionsAll().find(x => x.id === S.session);
  // never say "all quiet" while a lead is busy: the Lead card already shows its live work
  const leadBusy = ses ? !!ses.busy : sessionsAll().some(x => x.busy);
  const soloOn = !leadBusy && !run.length && !queued.length && (!!ses && !jobs.length || !jobsAll().length);
  solo.style.display = soloOn ? "" : "none";
  if (soloOn) {
    solo.textContent = "";
    solo.append(h("b", "", ses ? T("soloTitle") : T("emptyFlow")), h("span", "", ses ? T("soloBody", workersAll().map(availText).join(" · ")) : T("emptyFlowHow")));
  }
  // AI cards: state + idle facts
  workersAll().forEach(w => {
    const card = stage.querySelector('.aic[data-w="' + w.id + '"]'); if (!card) return;
    const mine = run.filter(j => j.worker === w.id), st = workerState(w, mine.length);
    card.className = "aic " + st.k; card.querySelector(".swt").textContent = st.k === "free" && w.id === ln && isBusy(leadChat()) ? T("notWorker") : st.t;
    const foot = card.querySelector(".aif"), sig = JSON.stringify([LANG, st.k, w.reason, w.cooldown_until, mine.length, jobs.filter(j => j.worker === w.id).map(j => j.id + j.status)]);
    if (foot.dataset.sig === sig) return; foot.dataset.sig = sig; foot.textContent = "";
    if (mine.length) return;
    if (st.k === "cool") foot.appendChild(h("div", "av2 cool", T("outSub")));
    const mineAll = jobsAll().filter(j => j.worker === w.id && FINAL.includes(j.status)).sort((a, b) => String(b.ended || b.started).localeCompare(String(a.ended || a.started)));
    const last = mineAll[0];
    if (last) {
      const b = btn("lastj", null, () => openJob(last.id));
      b.append(h("span", "lbl", T("lastJob")), h("b", "", last.name), h("span", "", cut(firstLine(last.summary) || stLabel(last.status), 90)), h("span", "mut", [stLabel(last.status), modelLine(last), ago(last.ended || last.started)].filter(Boolean).join(" · ")));
      foot.appendChild(b);
    }
    const tdw = mineAll.filter(j => isToday(j.ended || j.started));
    if (tdw.length) foot.appendChild(h("div", "mut", T("todayN", tdw.length, fmtN(tdw.reduce((a, j) => a + ((j.tokens || {}).total || 0), 0)))));
  });
  // tokens: record where everything is, move, then slide from the old place
  const pre = {}; Object.keys(F.tok).forEach(id => { const e = F.tok[id]; if (e.isConnected) pre[id] = e.getBoundingClientRect(); });
  const want = {}, moved = [], born = [];
  const put = (j, parent) => {
    want[j.id] = 1;
    let e = F.tok[j.id]; const k = JSON.stringify([LANG, j.status, j.worker, j.group, j.after, j.name]);
    if (!e) { e = F.tok[j.id] = h("button", "tok"); e.type = "button"; e.onclick = () => openJob(j.id); e.dataset.id = j.id; if (!first && !known[j.id]) born.push(e); }
    if (e._k !== k) { e._k = k; fillToken(e, j); }
    if (e.parentNode !== parent) { if (e.parentNode && pre[j.id]) moved.push(j.id); parent.appendChild(e); }
  };
  workersAll().forEach(w => {
    const body = stage.querySelector('.aic[data-w="' + w.id + '"] .aib');
    run.filter(j => j.worker === w.id).sort((a, b) => hopsOf(a).length - hopsOf(b).length).forEach(j => put(j, body));
  });
  const next = stage.querySelector(".next"); queued.forEach(j => put(j, next)); next.style.display = queued.length ? "" : "none";
  const flyers = [];
  Object.keys(F.tok).forEach(id => { if (!want[id]) { const e = F.tok[id]; if (pre[id]) flyers.push({ id, r: pre[id], el: e }); e.remove(); delete F.tok[id]; } });
  // ghosts: where a job stopped on an AI before it moved on
  const gw = {}, ghosts = [];
  run.concat(queued).forEach(j => hopsOf(j).forEach((hp, i, arr) => {
    if (i >= arr.length - 1) return;
    const key = j.id + "|" + i, body = stage.querySelector('.aic[data-w="' + hp.worker + '"] .aib'); if (!body) return;
    gw[key] = 1; const oc = ocKey(hp.outcome);
    let g = F.ghost[key];
    if (!g) { g = F.ghost[key] = h("div", "tok ghost", null, [h("span", "gx", null, [icon(oc === "noquota" ? "wait" : "err")]), h("span", "tt", null, [h("b", "", j.name), h("span", "", T("oc_" + oc))])]); g.title = hp.note || ""; if (!first) flash(g); }
    if (g.parentNode !== body) body.appendChild(g);
    ghosts.push({ from: g, to: j.id, oc });
  }));
  Object.keys(F.ghost).forEach(k => { if (!gw[k]) { F.ghost[k].remove(); delete F.ghost[k]; } });
  stage._ghosts = ghosts;
  workersAll().forEach(w => { const c = stage.querySelector('.aic[data-w="' + w.id + '"]'); c.classList.toggle("has", !!c.querySelector(".aib").firstChild); });
  // done list
  renderTray(stage);
  // animate
  moved.forEach(id => { const e = F.tok[id], a = pre[id], b = e.getBoundingClientRect(); slide(e, a.left - b.left, a.top - b.top); flash(e); follow(e); });
  born.forEach(e => { flash(e); follow(e); });
  flyers.forEach(f => {
    const row = stage.querySelector('.ti[data-id="' + f.id + '"]'), c = f.el; c.classList.add("flyer");
    Object.assign(c.style, { position: "fixed", left: f.r.left + "px", top: f.r.top + "px", width: f.r.width + "px", height: f.r.height + "px", margin: 0 });
    document.body.appendChild(c);
    if (!row || !c.animate) { c.remove(); return; }
    const t = row.getBoundingClientRect();
    const an = c.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${t.left - f.r.left}px,${t.top - f.r.top}px) scale(.9)`, opacity: 0 }], { duration: 700, easing: "cubic-bezier(.25,.1,.25,1)" });
    let done = false; const end = () => { if (done) return; done = true; c.remove(); flash(row); follow(row); };
    an.onfinish = end; setTimeout(end, 900);
  });
  const k2 = {}; jobs.forEach(j => { k2[j.id] = 1; }); F.known = k2;
  drawWires();
  if (moved.length || flyers.length) setTimeout(drawWires, 720);
}
// what the lead itself is doing: the chat's current step and its recent milestones
const fresh = (iso, min) => iso && (nowMs() - Date.parse(iso)) / 60000 < min;
// the lead's own work (Claude Code hook): busy, doing, task, activity; older servers only send step/steps
const isBusy = x => !!x && (x.busy || (x.doing && fresh(x.doing_t, 10)));
const busyChats = () => sessionsAll().filter(isBusy).sort((a, b) => String(b.doing_t).localeCompare(String(a.doing_t)));
const leadChat = () => S.session ? sessionsAll().find(x => x.id === S.session) : busyChats()[0];
// ---------- story: the lead's steps on one horizontal line, handed-out jobs branching off it ----------
// plain words only: paths become file names, commands become what they do
function plain(t) {
  t = String(t || "").replace(/`/g, "").replace(/(?:[A-Za-z]:)?(?:[\w.~-]*[\/\\])+([\w.-]+)/g, "$1").trim();
  const m = t.match(/^(Running|\u00c7al\u0131\u015ft\u0131r\u0131yor):\s*(.*)$/i);
  if (m) t = /test/i.test(m[2]) ? T("pl_tests") : /build|make|cmake|compile|tsc|gradle/i.test(m[2]) ? T("pl_build") : T("pl_cmd");
  const h2 = t.match(/^Starting a helper:\s*(.*)$/i); if (h2) t = T("pl_helper", h2[1]);
  return cut(t, 48);
}
function stepKind(t) {
  t = String(t || "");
  if (/test/i.test(t)) return "test";
  if (/build|compil|derle/i.test(t)) return "build";
  if (/search|grep|find|look|ara/i.test(t)) return "search";
  if (/helper|subagent|agent|yard\u0131mc\u0131/i.test(t)) return "help";
  if (/edit|writ|fix|chang|updat|creat|add|d\u00fczen|yaz/i.test(t)) return "edit";
  if (/wait|bekl/i.test(t)) return "wait";
  if (/read|open|oku/i.test(t)) return "read";
  return "think";
}
function storySentence(ses, jobs) {
  const lead = wname((S.state.lead && S.state.lead.name) || ""), parts = [];
  if (ses && ses.task) parts.push(T("s_lead", lead, ses.task)); else parts.push(T("s_lead0", lead));
  if (ses && ses.doing) parts.push(T("s_now", plain(ses.doing)));
  if (jobs.length) {
    const said = jobs.filter(j => !FINAL.includes(j.status) || hopsOf(j).length > 1 || fresh(j.ended, 30)).sort((a, b) => (hopsOf(b).length > 1) - (hopsOf(a).length > 1)).slice(0, 3).map(j => {
      const hp = hopsOf(j), mv = hp.length > 1 ? hp[hp.length - 2] : null;
      if (mv) return T("s_moved", wname(mv.worker), T("oc_" + ocKey(mv.outcome)), wname(hp[hp.length - 1].worker), j.name);
      if (j.status === "running") return T("s_working", wname(j.worker), j.name);
      if (j.status === "queued") return T("s_waits", j.name);
      return T("s_finished", wname(j.worker), j.name, stLabel(j.status).toLowerCase());
    });
    if (said.length) parts.push(T("s_handed", jobs.length === 1 ? T("s_job1") : T("s_jobsN", jobs.length)) + " " + said.join("; ") + ".");
  }
  return parts.join(" ");
}
function story(ses, key) {
  const jobs = jobsAll().filter(j => ses && j.session === ses.id), box = h("div", "story");
  box.appendChild(h("p", "sentence", storySentence(ses, jobs)));
  const items = [];
  (ses && ses.activity && ses.activity.length ? ses.activity : ((ses && ses.steps) || [])).forEach(a => {
    const last = items[items.length - 1], txt = plain(a.text);
    if (last && last.kind === "step" && last.txt === txt) { last.n += a.n || 1; last.t = a.t; } else items.push({ kind: "step", t: a.t, txt, raw: a.text, n: a.n || 1 });
  });
  jobs.forEach(j => {
    items.push({ kind: "job", t: j.created || j.started, j });
    if (FINAL.includes(j.status) && j.ended) items.push({ kind: "back", t: j.ended, j });
  });
  items.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  const wrap = h("div", "trackwrap"), track = h("div", "track");
  items.slice(-20).forEach((it, i, arr) => {
    const n = h("div", "node k-" + it.kind + (i === arr.length - 1 ? " last" : ""));
    n.appendChild(h("time", "", ago(it.t)));
    if (it.kind === "step") {
      const k = stepKind(it.raw);
      n.append(h("span", "dot", null, [icon(k === "test" ? "done" : k === "build" ? "build" : k === "search" ? "find" : k)]), h("span", "lab", it.txt + (it.n > 1 ? " \u00d7" + it.n : "")));
      n.title = it.raw;
    } else {
      const j = it.j, b = btn("branch " + stCls(it.kind === "back" ? j.status : "run"), null, () => openJob(j.id));
      b.style.setProperty("--c", wcol(j.worker));
      b.append(h("b", "", (it.kind === "back" ? "\u2191 " : "\u2193 ") + j.name), h("span", "", it.kind === "back" ? stLabel(j.status) : T("s_to", hopsOf(j).map(x => wname(x.worker)).join(" \u2192 ") || T("st_queued"))));
      n.append(h("span", "dot jd"), b);
      n.style.setProperty("--c", wcol(j.worker));
    }
    track.appendChild(n);
  });
  if (!items.length) track.appendChild(h("div", "rest", T("noEvents")));
  wrap.appendChild(track); box.appendChild(wrap);
  // keep the newest step in view; a person scrolling sideways pauses this for 10 s
  const st = F.track[key] || (F.track[key] = { x: 0, pause: 0 });
  ["wheel", "pointerdown", "touchstart"].forEach(ev => wrap.addEventListener(ev, () => { st.pause = Date.now() + 10000; }, { passive: true }));
  wrap.addEventListener("scroll", () => { st.x = wrap.scrollLeft; }, { passive: true });
  wrap._follow = () => { if (Date.now() > st.pause && wrap.scrollWidth - wrap.clientWidth > wrap.scrollLeft + 2) { const far = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 400; wrap.scrollTo({ left: wrap.scrollWidth, behavior: far ? "auto" : "smooth" }); } };
  let added = 0; const fresh2 = {}; track.querySelectorAll(".node").forEach(n => { const k = n.textContent.replace(/d+ (min|h|d|dk|sa|g).*?(ago|önce)|just now|az önce/g, ""); if (st.keys && !st.keys[k]) { n.classList.add("new"); added++; } fresh2[k] = 1; }); st.keys = fresh2;
  setTimeout(() => {
    wrap.scrollLeft = st.x;
    if (Date.now() > st.pause) { const end = wrap.scrollWidth - wrap.clientWidth; if (end > st.x + 2) { if (added && st.seen) wrap.scrollTo({ left: end, behavior: "smooth" }); else wrap.scrollLeft = end; } }
    st.seen = 1;
  }, 30);
  return box;
}
function activityList(x, max, newestTop, seen) {
  const ol = h("ol", "lact"), items = (x.activity && x.activity.length ? x.activity : (x.steps || [])).slice().sort((a, b) => String(a.t).localeCompare(String(b.t))).slice(-max);
  if (newestTop) items.reverse();
  items.forEach(it => {
    const k = it.t + it.text, li = h("li", seen && !seen[k] && seen._init ? "new" : "", null, [h("span", "fi", null, [icon(lineKind(it.text || ""))]), richText(cut(it.text || "", 160)), it.n > 1 ? h("span", "rep", "\u00d7" + it.n) : null, h("time", "", ago(it.t))]);
    if (seen) seen[k] = 1; ol.appendChild(li);
  });
  if (seen) seen._init = 1;
  return ol;
}
function leadSteps(box) {
  const ss = sessionsAll(), ses = S.session && ss.find(x => x.id === S.session), busy = busyChats();
  const sig = JSON.stringify([LANG, S.session, ses ? [ses.busy, ses.doing, ses.task, ses.activity, ses.step, ses.steps] : ss.map(x => [x.id, x.busy, x.doing, x.step]), Math.floor(nowMs() / 10000)]);
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.textContent = "";
  const card = box.closest(".lead");
  const line = (live, text, meta, title, onclick) => { const r = h(onclick ? "button" : "div", "lstep" + (live ? " live" : ""), null, [h("i", "pdot"), title ? h("b", "", title) : null, h("span", "lt", text), h("time", "", meta)]); if (onclick) { r.type = "button"; r.onclick = onclick; } return r; };
  let hero = false;
  if (ses && (ses.doing || ses.task || (ses.activity || []).length)) {
    hero = true;
    box.appendChild(h("div", "lchat", sessTitle(ses)));
    F.seen = F.seen && F.seen._id === ses.id ? F.seen : { _id: ses.id };
    box.appendChild(story(ses, "flow"));
  } else if (ses) {
    if (ses.step) box.appendChild(line(fresh(ses.step_t, 10), ses.step, ago(ses.step_t), T("leadNow")));
    const past = (ses.steps || []).slice().sort((a, b) => String(b.t).localeCompare(String(a.t))).filter(x => x.text !== ses.step).slice(0, 5);
    if (past.length) { const ol = h("ol", "lpast"); past.forEach(x => ol.appendChild(h("li", "", null, [h("span", "lt", x.text), h("time", "", hhmm(x.t))]))); box.appendChild(ol); }
  } else {
    const rows = busy.length ? busy : ss.filter(x => x.step && fresh(x.step_t || x.last, 30));
    hero = busy.length > 0;
    rows.slice(0, 5).forEach(x => box.appendChild(line(isBusy(x) || fresh(x.step_t, 10), plain(x.doing || x.step), ago(x.doing_t || x.step_t), sessTitle(x), () => setSession(x.id))));
  }
  card.classList.toggle("hero", hero);
  box.style.display = box.firstChild ? "" : "none";
}
function slide(e, dx, dy) {
  if (!e.animate || (!dx && !dy)) return;
  e.style.zIndex = 5;
  const an = e.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 650, easing: "cubic-bezier(.25,.1,.25,1)" });
  an.onfinish = () => { e.style.zIndex = ""; drawWires(); };
}
function fillToken(e, j) {
  e.className = "tok " + j.status + (e.classList.contains("fresh") ? " fresh" : ""); e.style.setProperty("--c", wcol(j.worker)); e.title = firstLine(j.summary);
  e.textContent = "";
  const sub = [];
  if (j.status === "running") { e.appendChild(ring(j, 26)); sub.push(timeLabel(j)); }
  else e.appendChild(h("span", "gx", null, [icon("wait")]));
  if (j.group) { const r = h("span", "tag race", T("race")); r.title = T("raceTip"); sub.push(r); }
  if (j.status === "queued" && (j.after || []).length) { const o = jobById(j.after[0]); const w = h("span", "", T("waitsFor", o ? o.name : j.after[0])); w.title = T("waitsTip"); sub.push(w); }
  e.appendChild(h("span", "tt", null, [h("b", "", j.name), h("span", "", null, sub)]));
}
function token(j) { const e = h("button", "tok"); e.type = "button"; e.dataset.id = j.id; e.onclick = () => openJob(j.id); fillToken(e, j); return e; }
function renderTray(stage) {
  const jobs = jobsOf(), fin = jobs.filter(j => FINAL.includes(j.status)).sort((a, b) => String(b.ended || b.started).localeCompare(String(a.ended || a.started)));
  let list = fin.filter(j => isToday(j.ended || j.started)); if (!list.length) list = fin.slice(0, TRAY_MAX);
  const shown = S.trayAll ? list : list.slice(0, TRAY_MAX), group = !S.session && sessionsAll().length > 1;
  const sig = JSON.stringify([LANG, S.trayAll, group, shown.map(j => [j.id, j.status, j.session]), list.length, Math.floor(nowMs() / 60000)]);
  const tray = stage.querySelector(".tray"), box = tray.querySelector(".tlist");
  if (F.traySig === sig) return; F.traySig = sig;
  box.textContent = "";
  const row = j => {
    const hp = hopsOf(j), path = hp.length > 1 ? hp.map(x => wname(x.worker)).join(" → ") : wname(j.worker);
    const mark = h("span", "mk " + stCls(j.status), null, [icon(j.status === "verified" ? "done" : j.status === "done" ? "wait" : j.status === "killed" ? "stop" : "err")]);
    const b = btn("ti", null, () => openJob(j.id)); b.dataset.id = j.id;
    b.append(mark, h("span", "tt", null, [h("b", "", j.name), h("span", "", firstLine(j.summary) || stLabel(j.status))]), h("span", "tw", null, [h("span", "st " + stCls(j.status), stLabel(j.status)), h("span", "", [path, modelLine(j), ago(j.ended || j.started)].filter(Boolean).join(" · "))]));
    return b;
  };
  if (group) {
    const order = [], by = {};
    shown.forEach(j => { const k = j.session || ""; if (!by[k]) { by[k] = []; order.push(k); } by[k].push(j); });
    order.forEach(k => { const s = sessionsAll().find(x => x.id === k); box.appendChild(h("div", "tgrp", s ? sessTitle(s) : (by[k][0].project || T("chat")))); by[k].forEach(j => box.appendChild(row(j))); });
  } else shown.forEach(j => box.appendChild(row(j)));
  if (!list.length) box.appendChild(h("div", "rest pad2", T("emptyDone")));
  if (list.length > TRAY_MAX) box.appendChild(btn("more", S.trayAll ? T("showLess") : T("showMore", list.length - TRAY_MAX), () => { S.trayAll = !S.trayAll; render(); }));
}
function drawWires() {
  const stage = document.querySelector("#v-flow .stage"); if (!stage || !stage.isConnected || S.tab !== "flow") return;
  const svg = stage.querySelector(".wires"), top = stage.querySelector(".hops2"), labels = stage.querySelector(".wlabels"), R = stage.getBoundingClientRect();
  [svg, top].forEach(s => { s.setAttribute("width", R.width); s.setAttribute("height", R.height); s.setAttribute("viewBox", "0 0 " + R.width + " " + R.height); s.textContent = ""; });
  labels.textContent = "";
  const box = e => { const r = e.getBoundingClientRect(); return { x: r.left - R.left, y: r.top - R.top, w: r.width, h: r.height, cx: r.left - R.left + r.width / 2, cy: r.top - R.top + r.height / 2 }; };
  const defs = sv("defs"), mk = (id, cls) => { const m = sv("marker", { id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }); m.appendChild(sv("path", { d: "M1 1L9 5L1 9", class: cls })); return m; };
  defs.append(mk("ah", "ahp"), mk("ad", "adp")); svg.appendChild(defs); top.appendChild(defs.cloneNode(true));
  const lead = stage.querySelector("#leadCard"); if (!lead) return;
  const L = box(lead);
  stage.querySelectorAll(".aic").forEach(c => {
    const B = box(c), on = c.classList.contains("work"), y1 = L.y + L.h, y2 = B.y;
    const p = sv("path", { d: `M${L.cx} ${y1}C${L.cx} ${(y1 + y2) / 2},${B.cx} ${(y1 + y2) / 2},${B.cx} ${y2}`, class: "wire" + (on ? " on" : "") });
    p.style.setProperty("--c", wcol(c.dataset.w)); svg.appendChild(p);
  });
  (stage._ghosts || []).forEach(g => {
    const to = stage.querySelector('.aic .tok[data-id="' + g.to + '"]'); if (!to || !g.from.isConnected) return;
    const a = box(g.from), b = box(to), ca = box(g.from.closest(".aic")), cb = box(to.closest(".aic")), bot = Math.max(ca.y + ca.h, cb.y + cb.h) + 34;
    top.appendChild(sv("path", { d: `M${a.cx} ${a.y + a.h}C${a.cx} ${bot},${b.cx} ${bot},${b.cx} ${b.y + b.h + 2}`, class: "hop", "marker-end": "url(#ah)" }));
    const l = h("span", "hl", T("hop_" + g.oc)); l.style.left = (a.cx + b.cx) / 2 + "px"; l.style.top = bot - 8 + "px"; labels.appendChild(l);
  });
  stage.querySelectorAll(".next .tok").forEach(q => {
    const j = jobById(q.dataset.id); if (!j) return;
    (j.after || []).forEach(a => {
      const src = stage.querySelector('.aic .tok[data-id="' + a + '"]'); if (!src) return;
      const A = box(src), B = box(q);
      svg.appendChild(sv("path", { d: `M${A.cx} ${A.y + A.h}C${A.cx} ${(A.y + A.h + B.y) / 2},${B.cx} ${(A.y + A.h + B.y) / 2},${B.cx} ${B.y}`, class: "dep", "marker-end": "url(#ad)" }));
    });
  });
}

// ---------- timeline view: one line per chat flowing right, handed-out jobs branch off and merge back ----------
const TLZ = { m10: 600, h1: 3600, day: 0 }; // seconds shown across the screen; 0 = since midnight
const TLS = { zoom: "h1", pause: 0, x: -1, raf: 0 };
const tms = iso => { const v = Date.parse(iso); return isFinite(v) ? v : null; };
function tlModel() { // rows of chats with their steps and job branches, in ms
  const ss = sessionsAll(), now = nowMs(), dayStart = new Date(now).setHours(0, 0, 0, 0);
  const keyOf = j => j.session && ss.some(x => x.id === j.session) ? j.session : "";
  const ids = S.session ? [S.session] : ss.map(x => x.id).concat(jobsAll().some(j => !keyOf(j)) ? [""] : []);
  let n = 0;
  const rows = ids.map(id => {
    const ses = ss.find(x => x.id === id), lead = (ses && ses.lead) || (S.state.lead && S.state.lead.name) || "";
    const steps = ((ses && ses.activity && ses.activity.length ? ses.activity : (ses && ses.steps)) || []).map(a => ({ t: tms(a.t), text: a.text, n: a.n || 1 })).filter(a => a.t);
    const jobs = jobsAll().filter(j => keyOf(j) === id && (j.created || j.started)).map(j => {
      const t0 = tms(j.created) || tms(j.started), t1 = j.status === "running" || j.status === "queued" ? now : (tms(j.ended) || tms(j.started) || t0);
      return { j, t0, ts: tms(j.started) || t0, t1, open: !FINAL.includes(j.status) };
    }).sort((a, b) => a.t0 - b.t0);
    const lanes = []; // greedy lanes so bars never overlap
    jobs.forEach(b => { let k = lanes.findIndex(e => e < b.t0 - 30000); if (k < 0) { k = lanes.length; lanes.push(0); } lanes[k] = b.t1; b.lane = k; });
    n += steps.length + jobs.length;
    const first = Math.min(...steps.map(s => s.t), ...jobs.map(b => b.t0), ses ? (tms(ses.first) || now) : now);
    return { id, ses, title: ses ? sessTitle(ses) : T("tlOther"), lead, steps: steps.slice(-200), jobs, lanes: Math.max(1, lanes.length), first };
  }).filter(r => r.steps.length || r.jobs.length || (r.ses && isBusy(r.ses)));
  const t0 = Math.max(Math.min(...rows.map(r => r.first), now - 600000), now - 86400000);
  return { rows, now, t0, dayStart, n };
}
function renderTimeline() {
  const root = $("v-timeline");
  if (!root.querySelector(".tlbar")) {
    root.textContent = "";
    const seg = h("div", "seg tlzoom");
    [["m10", "z10"], ["h1", "z1h"], ["day", "zday"]].forEach(([k, l]) => { const b = btn("", T(l), () => { TLS.zoom = k; TLS.pause = 0; seg.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); renderTimeline(); }); b.dataset.k = k; seg.appendChild(b); });
    const now = btn("btn tlnow", T("tlNow"), () => { TLS.pause = 0; renderTimeline(true); });
    const wrap = h("div", "tlwrap"), names = h("div", "tlnames");
    wrap.addEventListener("wheel", e => {
      TLS.pause = Date.now() + 10000;
      if (e.ctrlKey) { e.preventDefault(); const o = ["m10", "h1", "day"], i = o.indexOf(TLS.zoom) + (e.deltaY > 0 ? 1 : -1); if (o[i]) { TLS.zoom = o[i]; renderTimeline(); } }
    }, { passive: false });
    ["pointerdown", "touchstart"].forEach(k => wrap.addEventListener(k, () => { TLS.pause = Date.now() + 10000; }, { passive: true }));
    wrap.addEventListener("scroll", () => { if (!TLS.raf) TLS.raf = requestAnimationFrame(() => { TLS.raf = 0; drawTimeline(false); }); }, { passive: true });
    root.append(h("div", "tlbar", null, [seg, h("span", "sp"), now]), h("div", "tlbox", null, [names, wrap]));
  }
  root.querySelectorAll(".tlzoom button").forEach(b => { b.classList.toggle("on", b.dataset.k === TLS.zoom); });
  drawTimeline(true);
}
function drawTimeline(follow) {
  const root = $("v-timeline"), wrap = root.querySelector(".tlwrap"), names = root.querySelector(".tlnames"); if (!wrap || S.tab !== "timeline") return;
  const M = tlModel(), W = Math.max(300, wrap.clientWidth), one = !!S.session;
  const span = (TLZ[TLS.zoom] || Math.max(3600, (M.now - M.dayStart) / 1000)) * 1000, pps = W / span;
  const t0 = TLS.zoom === "day" ? Math.min(M.t0, M.dayStart) : M.t0, tEnd = M.now + span * 0.15;
  const total = Math.min(200000, Math.max(W, (tEnd - t0) * pps)), X = t => (t - t0) * pps;
  const LH = one ? 34 : 24, top = 34;
  M.rows.forEach(r => { const ends = []; r.jobs.forEach(b => { // lanes in pixels so labels never overlap
    const x0 = X(b.t0), x1 = Math.max(X(b.t1) + 24, x0 + 26 + (b.j.name.length + (b.j.model || "").length + 3) * 6.4);
    let k = ends.findIndex(e => e < x0 - 6); if (k < 0) { k = ends.length; ends.push(0); } ends[k] = x1; b.lane = k; }); r.lanes = Math.max(1, ends.length); });
  let y = top; const rowsY = M.rows.map(r => { const ry = y + 22; y += 44 + r.lanes * LH; return ry; });
  const H = Math.max(y + 10, 160);
  if (follow && Date.now() > TLS.pause) wrap.scrollLeft = Math.max(0, total - W);
  const vx0 = wrap.scrollLeft - W * 0.5, vx1 = wrap.scrollLeft + W * 1.5, vis = (a, b) => b >= vx0 && a <= vx1;
  const svg = sv("svg", { width: total, height: H, class: "tlsvg" });
  const g = (cls) => { const e = sv("g", { class: cls }); svg.appendChild(e); return e; };
  const grid = g("tgrid"), links = g("tlinks"), mains = g("tmains"), bars = g("tbars"), marks = g("tmarks");
  // time axis
  const step = TLS.zoom === "m10" ? 60000 : TLS.zoom === "h1" ? 600000 : 3600000;
  for (let t = Math.ceil(t0 / step) * step; t < tEnd; t += step) {
    const x = X(t); if (!vis(x, x)) continue;
    grid.appendChild(sv("line", { x1: x, x2: x, y1: 22, y2: H, class: "tick" }));
    const lab = sv("text", { x: x + 4, y: 15, class: "tlab" }); lab.textContent = hhmm(new Date(t).toISOString()); grid.appendChild(lab);
  }
  let count = 0;
  const tip = (el, text) => { const t = sv("title"); t.textContent = text; el.appendChild(t); };
  M.rows.forEach((r, ri) => {
    const my = rowsY[ri], col = wcol(r.lead), xs = X(r.first), xe = X(r.ses && isBusy(r.ses) ? M.now : Math.max(r.first, ...r.steps.map(s => s.t), ...r.jobs.map(b => b.t1)));
    const ml = sv("line", { x1: Math.max(xs, vx0), x2: Math.min(xe, vx1), y1: my, y2: my, class: "mline" }); ml.style.stroke = col; mains.appendChild(ml);
    if (r.ses && isBusy(r.ses)) { const p = sv("circle", { cx: X(M.now), cy: my, r: 5, class: "mnow" }); p.style.fill = col; mains.appendChild(p); }
    r.steps.forEach((s, i) => {
      const x = X(s.t); if (!vis(x, x) || ++count > 300) return;
      const d = sv("circle", { cx: x, cy: my, r: one ? 4.5 : 3.5, class: "sdotl" }); d.style.stroke = col;
      tip(d, hhmm(new Date(s.t).toISOString()) + "  " + plain(s.text) + (s.n > 1 ? " ×" + s.n : ""));
      d.addEventListener("click", () => { S.selected = null; S.step = { row: r.id, i }; renderDrawer(); });
      marks.appendChild(d);
    });
    // races: bracket around sibling branches
    const groups = {}; r.jobs.forEach(b => { if (b.j.group) (groups[b.j.group] = groups[b.j.group] || []).push(b); });
    Object.values(groups).forEach(gs => { if (gs.length < 2) return; const x = Math.min(...gs.map(b => X(b.ts))) - 8, ys = gs.map(b => my + 22 + b.lane * LH);
      if (!vis(x, x)) return; links.appendChild(sv("path", { d: `M${x + 4} ${Math.min(...ys)}H${x}V${Math.max(...ys)}H${x + 4}`, class: "race" }));
      const t = sv("text", { x: x - 4, y: (Math.min(...ys) + Math.max(...ys)) / 2 + 4, class: "rlab", "text-anchor": "end" }); t.textContent = T("race"); links.appendChild(t); });
    r.jobs.forEach(b => {
      const j = b.j, by = my + 22 + b.lane * LH, xa = X(b.t0), xs2 = X(b.ts), xb = X(b.t1);
      if (!vis(xa, xb + 20) || ++count > 300) return;
      const grp = sv("g", { class: "br " + j.status }); grp.addEventListener("click", () => { S.step = null; openJob(j.id); });
      const hp = hopsOf(j), c0 = wcol((hp[0] && hp[0].worker) || j.worker);
      const off = sv("path", { d: `M${xa} ${my}C${xa + 10} ${my},${xa + 4} ${by},${xa + 14} ${by}`, class: "bcurve" }); off.style.stroke = c0; grp.appendChild(off);
      // one coloured segment per AI that held the job
      const segs = hp.length ? hp.map((x, i) => ({ w: x.worker, a: tms(x.started) || (i ? null : b.ts), z: tms(x.ended) || (i === hp.length - 1 ? b.t1 : null) })) : [{ w: j.worker, a: b.ts, z: b.t1 }];
      segs.forEach((s, i) => { if (!s.a) s.a = i ? segs[i - 1].z || b.ts : b.ts; if (!s.z) s.z = segs[i + 1] && segs[i + 1].a || b.t1; });
      segs.forEach((s, i) => {
        const x1 = Math.max(xa + 14, X(s.a)), x2 = Math.max(x1 + 2, X(s.z));
        const l = sv("line", { x1, x2, y1: by, y2: by, class: "bbar" + (j.status === "running" && i === segs.length - 1 ? " live" : "") }); l.style.stroke = wcol(s.w); grp.appendChild(l);
        if (i) { const t = sv("text", { x: x1 + 3, y: by + 15, class: "hoptag" }); t.textContent = "→ " + wname(s.w); grp.appendChild(t); }
      });
      const lab = sv("text", { x: xa + 18, y: by - 6, class: "blab" }); lab.textContent = j.name + (j.model ? " · " + j.model : "") + (j.effort ? " · " + j.effort : ""); grp.appendChild(lab);
      if (!b.open) {
        const back = sv("path", { d: `M${xb} ${by}C${xb + 10} ${by},${xb + 4} ${my},${xb + 14} ${my}`, class: "bcurve" }); back.style.stroke = wcol(j.worker); grp.appendChild(back);
        const mk = sv("text", { x: xb + 4, y: by + 4, class: "omark " + stCls(j.status) }); mk.textContent = { verified: "✓", done: "●", failed: "✕", rejected: "✕", killed: "⏹" }[j.status] || "●"; grp.appendChild(mk);
      }
      tip(grp, j.name + " — " + stLabel(j.status) + (hp.length > 1 ? " · " + hp.map(x => wname(x.worker)).join(" → ") : ""));
      bars.appendChild(grp);
      b.xy = { s: [xs2, by], e: [xb, by] };
    });
    r.jobs.forEach(b => (b.j.after || []).forEach(a => { const p = r.jobs.find(q => q.j.id === a); if (!p || !p.xy || !b.xy) return;
      links.appendChild(sv("path", { d: `M${p.xy.e[0]} ${p.xy.e[1]}C${p.xy.e[0] + 20} ${p.xy.e[1]},${b.xy.s[0] - 20} ${b.xy.s[1]},${b.xy.s[0]} ${b.xy.s[1]}`, class: "wait" })); }));
  });
  const nx = X(M.now); grid.appendChild(sv("line", { x1: nx, x2: nx, y1: 22, y2: H, class: "nowl" }));
  const nl = sv("text", { x: nx + 4, y: 15, class: "tlab nowt" }); nl.textContent = T("tlNow"); grid.appendChild(nl);
  const old = wrap.querySelector("svg"); if (old) old.replaceWith(svg); else wrap.appendChild(svg);
  if (follow && Date.now() > TLS.pause) { const end = Math.max(0, total - W); if (Math.abs(wrap.scrollLeft - end) > 2) wrap.scrollTo({ left: end, behavior: Math.abs(wrap.scrollLeft - end) > 600 ? "auto" : "smooth" }); }
  names.textContent = ""; names.style.height = H + "px";
  M.rows.forEach((r, i) => { const d = h("div", "tlname", null, [h("i", "sdot"), h("span", "", r.title)]); d.firstChild.style.background = wcol(r.lead); d.style.top = rowsY[i] - 10 + "px"; d.onclick = () => r.id && setSession(r.id); names.appendChild(d); });
  if (!M.rows.length) names.appendChild(h("div", "empty", null, [h("b", "", T("emptyFlow")), h("span", "", T("emptyFlowHow"))]));
}
function stepPanel(box) { // detail for one lead step on the timeline
  const r = tlModel().rows.find(x => x.id === S.step.row), s = r && r.steps[S.step.i];
  if (!s) { S.step = null; return false; }
  box.className = "open"; box.textContent = ""; box.dataset.sig = "";
  box.appendChild(h("div", "dh", null, [h("div", "", null, [h("span", "st wait", r.title), h("h3", "", plain(s.text))]), btn("x", "×", () => { S.step = null; renderDrawer(); }, T("close"))]));
  box.appendChild(h("p", "sum", hhmm(new Date(s.t).toISOString()) + " · " + ago(new Date(s.t).toISOString()) + (s.n > 1 ? " · ×" + s.n : "")));
  const near = (lab, x) => { if (x) box.appendChild(h("div", "sec", null, [h("div", "lbl", lab), h("p", "", hhmm(new Date(x.t).toISOString()) + "  " + plain(x.text))])); };
  near(T("tlBefore"), r.steps[S.step.i - 1]); near(T("tlAfter"), r.steps[S.step.i + 1]);
  return true;
}

// ---------- live view ----------
function renderLive() {
  const root = $("v-live"), jobs = jobsOf();
  const lc = leadChat();
  const sig = JSON.stringify([LANG, lc && [lc.id, lc.doing, lc.task, lc.activity], S.session, S.project, S.reject, workersAll().map(w => [w.id, w.available, w.cooldown_until]), jobs.map(j => [j.id, j.status, j.worker, !!(S.logs[j.id] || {}).got])]);
  if (S.sig.live === sig) { stickFeeds(); return; }
  S.sig.live = sig; root.textContent = "";
  if (lc && (lc.doing || (lc.activity || []).length)) {
    const ln = (S.state.lead && S.state.lead.name) || "";
    const lp = h("div", "panel leadp " + (isBusy(lc) ? "work" : "free"), null, [h("div", "aih", null, [avatar(ln, true), h("div", "", null, [h("b", "", T("leadOf", sessTitle(lc))), h("span", "stw", null, [h("i", "sd"), h("span", "", lc.doing ? plain(lc.doing) + " \u00b7 " + ago(lc.doing_t) : T("idle"))])])])]);
    lp.style.setProperty("--c", wcol(ln));
    lp.appendChild(story(lc, "live"));
    root.appendChild(lp);
    root.appendChild(h("div", "lbl wcap", T("workers")));
  }
  const grid = h("div", "grid");
  workersAll().forEach(w => {
    const mine = jobs.filter(j => j.worker === w.id), run = mine.filter(j => j.status === "running"), st = workerState(w, run.length);
    const last = mine.filter(j => FINAL.includes(j.status)).sort((a, b) => String(b.ended || b.started).localeCompare(String(a.ended || a.started)))[0];
    const p = h("div", "panel " + st.k, null, [h("div", "aih", null, [avatar(w.id, true), h("div", "", null, [h("b", "", w.label || w.id), h("span", "stw", null, [h("i", "sd"), h("span", "", st.t)])])])]);
    p.style.setProperty("--c", wcol(w.id));
    run.forEach(j => {
      const bar = h("div", "bar", null, [h("i")]); bar.firstChild.style.width = Math.min(100, elapsed(j) / limitOf(j) * 100) + "%"; bar.dataset.start = j.started || ""; bar.dataset.lim = limitOf(j);
      const head = btn("jhead", null, () => openJob(j.id));
      head.append(h("b", "", j.name), h("span", "meta", null, [sizeTag(j), j.group ? Object.assign(h("span", "tag race", T("race")), { title: T("raceTip") }) : null, h("span", "", j.model || ""), timeLabel(j)]));
      const L = S.logs[j.id] || {};
      const body = L.got ? feed(j.id) : h("div", "feed quiet", null, [h("span", "pulse"), h("span", "", L.asked ? T("workingSilent") : T("starting"))]);
      p.append(h("div", "job", null, [head, bar, body, actions(j)]));
    });
    if (!run.length) {
      p.appendChild(h("div", "rest", st.k === "free" ? T("idleSub") : ""));
      if (last) {
        const c = h("div", "job last", null, [h("span", "lbl", T("lastJob")),
          btn("jhead", null, () => openJob(last.id)), h("p", "sum", last.summary || T("noSummary")), actions(last)]);
        c.children[1].append(h("b", "", last.name), h("span", "st " + stCls(last.status), stLabel(last.status)));
        p.appendChild(c);
      }
    }
    grid.appendChild(p);
  });
  root.appendChild(grid);
  const q = jobs.filter(j => j.status === "queued");
  if (q.length) root.appendChild(h("div", "next", null, [h("span", "lbl", T("upNext"))].concat(q.map(token))));
  // what happened
  const names = {}; jobsAll().forEach(j => { names[j.id] = j; });
  const evs = ((S.state.events) || []).filter(e => !names[e.job] || ((!S.project || names[e.job].project === S.project) && (!S.session || names[e.job].session === S.session)))
    .slice().sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 8);
  const el = h("div", "events", null, [h("div", "lbl", T("events"))]);
  evs.forEach(e => el.appendChild(h("div", "ev " + (e.kind || ""), null, [h("time", "", hhmm(e.t)), h("span", "", null, [names[e.job] ? h("b", "", names[e.job].name) : null, h("span", "", e.text || "")])])));
  if (!evs.length) el.appendChild(h("div", "rest", T("noEvents")));
  root.appendChild(el);
  stickFeeds();
}
function stickFeeds() { Object.keys(S.feeds).forEach(id => { const f = S.feeds[id]; if (f.isConnected && f.dataset.stick !== "0") f.scrollTop = f.scrollHeight; }); }
function tick() { // live timers without a full render
  const upd = (e, fn) => { const st = Date.parse(e.dataset.start); if (isFinite(st)) fn((nowMs() - st) / 1000, +e.dataset.lim); };
  document.querySelectorAll(".tm[data-start]").forEach(e => upd(e, (el, lim) => { e.textContent = fmtT(el) + " / " + fmtT(lim); }));
  document.querySelectorAll(".rf[data-start]").forEach(e => upd(e, (el, lim) => { e.setAttribute("stroke-dashoffset", (e.dataset.c * (1 - Math.min(1, el / lim))).toFixed(1)); }));
  document.querySelectorAll(".bar[data-start]").forEach(e => upd(e, (el, lim) => { e.firstChild.style.width = Math.min(100, el / lim * 100) + "%"; e.classList.toggle("hot", el > lim); }));
}

// ---------- history view ----------
function renderHistory() {
  const root = $("v-history"), f = S.hf;
  const sig = JSON.stringify([LANG, S.session, S.project, f, jobsOf().map(j => [j.id, j.status, j.worker, (j.hops || []).length])]);
  if (S.sig.history === sig) return;
  S.sig.history = sig; root.textContent = "";
  const seg = h("div", "seg");
  [["all", "fAll"], ["running", "fRunning"], ["waiting", "fWaiting"], ["done", "fDone"], ["problems", "fProblems"]].forEach(([k, l]) => seg.appendChild(btn(f.st === k ? "on" : "", T(l), () => { f.st = k; render(); })));
  const ai = h("select"); [["", T("allAIs")]].concat(workersAll().map(w => [w.id, w.label || w.id])).forEach(([v, l]) => { const o = h("option", "", l); o.value = v; ai.appendChild(o); }); ai.value = f.ai;
  ai.onchange = () => { f.ai = ai.value; ai.blur(); render(); };
  const pr = h("select"), ps = [...new Set(jobsAll().map(j => j.project).filter(Boolean))].sort();
  [["", T("allProjects")]].concat(ps.map(p => [p, p])).forEach(([v, l]) => { const o = h("option", "", l); o.value = v; pr.appendChild(o); }); pr.value = S.project;
  pr.onchange = () => { S.project = pr.value; pr.blur(); render(); };
  const q = h("input", "search"); q.type = "search"; q.placeholder = T("search"); q.value = f.q;
  q.oninput = () => { f.q = q.value; S.sig.history = ""; const pos = q.selectionStart; q.blur(); render(); const n = root.querySelector(".search"); n.focus(); n.setSelectionRange(pos, pos); };
  root.appendChild(h("div", "filters", null, [seg, ai, ps.length > 1 ? pr : null, q]));
  const match = j => (f.st === "all" || (f.st === "running" && j.status === "running") || (f.st === "waiting" && j.status === "queued") || (f.st === "done" && ["done", "verified"].includes(j.status)) || (f.st === "problems" && PROBLEM.includes(j.status)))
    && (!f.ai || hopsOf(j).some(x => x.worker === f.ai)) && (!f.q || (j.name + " " + (j.summary || "")).toLowerCase().includes(f.q.toLowerCase()));
  const jobs = jobsOf().filter(match).sort((a, b) => String(b.created || b.started || "").localeCompare(String(a.created || a.started || "")));
  if (!jobs.length) { root.appendChild(h("div", "empty", null, [h("b", "", T("emptyHistory")), h("span", "", T("emptyHistoryHow"))])); return; }
  const tb = h("table", "hist"), hr = h("tr");
  [["cStatus", ""], ["cJob", ""], ["cAI", ""], ["cSize", "opt"], ["cTime", "opt"], ["cWhen", ""], ["cSummary", "wide"]].forEach(([k, c]) => hr.appendChild(h("th", c, T(k))));
  tb.appendChild(h("thead", "", null, [hr]));
  const body = h("tbody");
  jobs.forEach(j => {
    const who = h("td", "who"); hopsOf(j).forEach((x, i) => { if (i) who.append(h("span", "arr", "→")); const n = h("span", "wn", wname(x.worker)); n.style.color = wcol(x.worker); n.title = [x.model, x.outcome ? T("oc_" + ocKey(x.outcome)) : "", x.note].filter(Boolean).join(" · "); who.appendChild(n); });
    if (!j.worker && !hopsOf(j).length) who.textContent = "—";
    const sz = h("td", "opt", tierTxt(j)); sz.title = T("tierTip_" + j.tier);
    const tr = h("tr", j.id === S.selected ? "sel" : "", null, [h("td", "", null, [h("span", "st " + stCls(j.status), stLabel(j.status))]), h("td", "jn", null, [h("b", "", j.name), h("span", "", j.project || "")]), who, sz,
      h("td", "opt", j.started ? fmtT(elapsed(j)) : "—"), h("td", "when", ago(j.created || j.started)), h("td", "wide sum", cut(j.summary || "", 90))]);
    tr.onclick = () => openJob(j.id);
    body.appendChild(tr);
  });
  tb.appendChild(body); root.appendChild(h("div", "card tblwrap", null, [tb]));
}

// ---------- details drawer: the whole path of one job ----------
function openJob(id) { S.selected = id; S.sig.history = ""; loadSteps(id); render(); }
async function loadSteps(id) {
  const j = jobById(id); if (!j || !j.started) return;
  const D = S.dlog[id] || (S.dlog[id] = { lines: [], at: 0 });
  if (D.busy || (D.at && j.status !== "running" && FINAL.includes(j.status))) return;
  D.busy = true;
  try { const r = await api("GET", "/api/log?id=" + encodeURIComponent(id) + "&from=0"); D.lines = String(r.text || "").split("\n").map(cleanLine).filter(Boolean); D.at = Date.now(); } catch (e) {}
  D.busy = false;
  if (S.selected === id) { $("drawer").dataset.sig = ""; renderDrawer(); }
}
function timeline(j) {
  const it = [], add = (t, title, sub, kind, col) => it.push({ t, title, sub, kind, col });
  const h0 = (j.hops || [])[0], made = h0 && h0.started && (!j.created || h0.started < j.created) ? h0.started : j.created;
  add(made, T("tl_created"), [tierTxt(j), j.retry_of ? T("tl_retryOf", (jobById(j.retry_of) || {}).name || j.retry_of) : ""].filter(Boolean).join(" · "), "base");
  (j.after || []).forEach(a => { const d = jobById(a); add(d && d.ended, T("tl_waited", d ? d.name : a), "", "base"); });
  const hp = hopsOf(j), evs = ((S.state && S.state.events) || []).filter(e => e.job === j.id && e.kind !== "end" && e.kind !== "verify" && !(e.kind === "note" && /^queued/i.test(e.text || ""))).sort((a, b) => String(a.t).localeCompare(String(b.t)));
  if (Array.isArray(j.hops) && j.hops.length || !evs.length) {
    hp.forEach((x, i) => {
      add(x.started || (i === hp.length - 1 ? j.started : null), T("tl_started", wname(x.worker)), x.model || "", "start", wcol(x.worker));
      if (i < hp.length - 1) { add(x.ended, wname(x.worker) + " " + T("oc_" + ocKey(x.outcome)), x.note || "", "warn"); add(null, T("tl_moved", wname(hp[i + 1].worker)), "", "move", wcol(hp[i + 1].worker)); }
    });
  } else evs.forEach(e => add(e.t, e.text || e.kind, "", e.kind === "fallback" ? "warn" : e.kind === "start" ? "start" : "base", e.kind === "start" ? wcol(j.worker) : ""));
  const steps = j.status === "running" && S.feeds[j.id] ? [...S.feeds[j.id].querySelectorAll(".fl")].map(e => e.textContent) : ((S.dlog[j.id] || {}).lines || []);
  if (steps.length) it.push({ steps: steps.slice(-15) });
  if (j.status === "running") add(null, T("st_running"), timeTxt(j), "now", wcol(j.worker));
  else if (j.ended) add(j.ended, j.status === "killed" ? T("st_killed") : j.status === "failed" ? T("st_failed") : T("tl_finished"), j.started ? T("tl_took", fmtT(elapsed(j))) : "", j.status === "failed" || j.status === "killed" ? "bad" : "ok");
  if (j.status === "verified" || j.status === "rejected") add(null, stLabel(j.status), j.verify_note || "", j.status === "verified" ? "ok" : "bad");
  return it;
}
const timeTxt = j => fmtT(elapsed(j)) + " / " + fmtT(limitOf(j));
function renderDrawer() {
  const box = $("drawer");
  if (S.step && S.tab === "timeline" && !S.selected && stepPanel(box)) return;
  const j = jobById(S.selected);
  if (!j || S.tab === "stats" || S.tab === "settings") { box.className = ""; box.textContent = ""; box.dataset.sig = ""; return; }
  const D = S.dlog[j.id] || {}, sig = JSON.stringify([LANG, j, S.reject[j.id], D.at, j.status === "running" && S.feeds[j.id] ? S.feeds[j.id].childNodes.length : 0]);
  if (box.dataset.sig === sig && box.className === "open") return;
  const sc = box.scrollTop;
  box.dataset.sig = sig; box.className = "open"; box.textContent = "";
  const x = btn("x", "×", () => { S.selected = null; S.sig = {}; render(); }, T("close"));
  box.appendChild(h("div", "dh", null, [h("div", "", null, [h("span", "st " + stCls(j.status), stLabel(j.status)), h("h3", "", j.name)]), x]));
  box.appendChild(h("p", "sum", j.summary || T("noSummary")));
  box.appendChild(actions(j));
  const sec = (title, kid) => { if (kid) box.appendChild(h("div", "sec", null, [h("div", "lbl", title), kid])); };
  const ol = h("ol", "tl"); let prev = null;
  timeline(j).forEach(e => {
    if (e.steps) { const ul = h("ul", "steps"); e.steps.forEach(s => ul.appendChild(h("li", "", null, [h("span", "fi", null, [icon(lineKind(s))]), richText(s)]))); const dt = h("details", "tech", null, [h("summary", "", T("tl_steps") + " \u00b7 " + e.steps.length), ul]); ol.appendChild(h("li", "tls", null, [h("i", "tdot"), h("div", "", null, [dt])])); return; }
    const t = e.t && Date.parse(e.t), gap = t && prev ? (t - prev) / 1000 : null; if (t) prev = t;
    const dot = h("i", "tdot " + e.kind); if (e.col) dot.style.setProperty("--c", e.col);
    ol.appendChild(h("li", "", null, [dot, h("div", "", null, [h("div", "tlh", null, [h("b", "", e.title), h("time", "", (t ? hhmm(e.t) : "") + (gap > 5 ? "  +" + fmtT(gap) : ""))]), e.sub ? h("span", "", e.sub) : null])]));
  });
  sec(T("path"), ol);
  const links = ids => { if (!ids.length) return null; const c = h("div", "lnks"); ids.forEach(id => { const o = jobById(id); c.appendChild(btn("lnk", o ? o.name : id, () => openJob(id))); }); return c; };
  sec(T("neededBy"), links(jobsAll().filter(y => (y.after || []).includes(j.id)).map(y => y.id)));
  sec(T("retriedBy"), links(jobsAll().filter(y => y.retry_of === j.id).map(y => y.id)));
  if (j.warning) sec(T("warning"), h("p", "", j.warning));
  if ((j.changed || []).length) { const ul = h("ul", "files"); j.changed.forEach(f => ul.appendChild(h("li", "", null, [h("code", "", f)]))); sec(T("files") + " · " + j.changed.length, ul); }
  const t = j.tokens || {}, kv = h("dl", "kv");
  [[T("cSize"), tierTxt(j)], [T("model2"), j.model], [T("tokens"), t.total ? fmtN(t.total) : ""], [T("project"), j.project], [T("id"), j.id]].forEach(([a, b]) => { if (b) kv.append(h("dt", "", a), h("dd", "", b)); });
  sec(T("details"), kv);
  box.scrollTop = sc;
}

// ---------- stats view ----------
function renderStats() {
  const root = $("v-stats"), t = S.state.totals || {}, st = S.stats || { rows: [], suggestions: [] };
  const sig = JSON.stringify([LANG, t, st]); if (S.sig.stats === sig) return; S.sig.stats = sig;
  root.textContent = "";
  const tile = (n, l, sub) => h("div", "card tile", null, [h("div", "n", n), h("div", "tl", l), sub ? h("div", "ts", sub) : null]);
  const pct = v => v == null ? "–" : Math.round(v * (v <= 1 ? 100 : 1)) + "%";
  root.appendChild(h("div", "tiles", null, [tile(fmtN(t.offloaded_tokens), T("offloaded"), T("offloadedSub")), tile(pct(t.success_rate), T("success")), tile(t.runs_today == null ? "–" : String(t.runs_today), T("runsToday"))]));
  const tb = h("table", "hist"), hr = h("tr");
  ["worker", "model", "runs", "ok", "rate", "avgTime", "avgTok"].forEach(k => hr.appendChild(h("th", "", T(k))));
  tb.appendChild(h("thead", "", null, [hr]));
  const body = h("tbody");
  (st.rows || []).forEach(r => { const w = h("td", "", null, [avatar(r.worker), h("b", "", " " + wname(r.worker))]);
    body.appendChild(h("tr", "", null, [w, h("td", "", r.model), h("td", "", String(r.runs)), h("td", "", String(r.ok)), h("td", "", pct(r.rate)), h("td", "", fmtT(r.avg_seconds)), h("td", "", fmtN(r.avg_tokens))])); });
  if (!(st.rows || []).length) { const td = h("td", "", T("noStats")); td.colSpan = 7; body.appendChild(h("tr", "", null, [td])); }
  tb.appendChild(body); root.appendChild(h("div", "card tblwrap", null, [tb]));
  const ul = h("ul", "tips"); (st.suggestions || []).forEach(x => ul.appendChild(h("li", "", x)));
  root.appendChild(h("div", "card pad", null, [h("div", "lbl", T("suggestions")), (st.suggestions || []).length ? ul : h("span", "", T("noSugg"))]));
}

// ---------- settings view ----------
const saveTimers = {};
async function saveSettings(body, key) {
  S.saveMsg[key] = { t: "…" };
  try {
    const r = await api("POST", "/api/settings", body);
    if (r && r.error) throw new Error(r.error);
    if (r && r.workers) S.settings = r;
    S.saveMsg[key] = { t: "✓ " + T("saved"), ok: true };
    setTimeout(() => { if (S.saveMsg[key] && S.saveMsg[key].ok) { delete S.saveMsg[key]; render(); } }, 2000);
  } catch (e) { S.saveMsg[key] = { t: T("saveError") + ": " + (e.message || e) }; }
  render();
}
function renderSettings() {
  const root = $("v-settings"), st = S.settings;
  const sig = JSON.stringify([LANG, st, S.saveMsg]); if (S.sig.settings === sig) return; S.sig.settings = sig;
  root.textContent = "";
  if (!st) { root.appendChild(h("div", "empty", null, [h("b", "", T("noSettings"))])); return; }
  root.appendChild(h("h2", "", T("speed")));
  const cards = h("div", "speeds");
  [["fast", "speedFast", "speedFastD"], ["normal", "speedNormal", "speedNormalD"], ["auto", "speedAuto", "speedAutoD"]].forEach(([k, a, b]) => {
    const c = btn("card speed" + (st.speed === k ? " on" : ""), null, () => { st.speed = k; Object.keys(st.workers || {}).forEach(w => { st.workers[w] = Object.assign({}, PRESETS[k]); }); render(); saveSettings({ speed: k }, "speed"); });
    c.append(h("i", "radio"), h("b", "", T(a)), h("span", "", T(b))); cards.appendChild(c);
  });
  root.appendChild(cards);
  const sm = S.saveMsg.speed; if (sm) root.appendChild(h("div", "save" + (sm.ok ? " ok" : " err"), sm.t));
  root.appendChild(h("h2", "", T("perWorker")));
  const rows = h("div", "card wrows");
  workersAll().forEach(wk => {
    const cfg = (st.workers || {})[wk.id]; if (!cfg) return;
    const push = () => { clearTimeout(saveTimers[wk.id]); saveTimers[wk.id] = setTimeout(() => saveSettings({ worker: wk.id, subagents: cfg.subagents, max_subagents: cfg.max_subagents, max_parallel: cfg.max_parallel }, wk.id), 400); };
    const seg = h("div", "seg");
    ["off", "auto", "on"].forEach(m => seg.appendChild(btn(cfg.subagents === m ? "on" : "", T("sub_" + m), () => { cfg.subagents = m; if (m === "off") cfg.max_subagents = 0; else if (!cfg.max_subagents) cfg.max_subagents = 3; render(); push(); })));
    const stepper = (val, min, max, set, disabled) => {
      const m = btn("", "−", () => { set(val - 1); render(); push(); }), p = btn("", "+", () => { set(val + 1); render(); push(); });
      m.disabled = disabled || val <= min; p.disabled = disabled || val >= max;
      return h("div", "step" + (disabled ? " dis" : ""), null, [m, h("span", "", String(val)), p]);
    };
    const row = h("div", "wrow", null, [h("div", "wn", null, [avatar(wk.id, true), h("b", "", wk.label || wk.id)]),
      h("div", "fld", null, [h("span", "lbl", T("subagents")), seg]),
      h("div", "fld", null, [h("span", "lbl", T("maxSub")), stepper(cfg.max_subagents, 0, 16, v => { cfg.max_subagents = v; }, cfg.subagents === "off")]),
      h("div", "fld", null, [h("span", "lbl", T("maxPar")), stepper(cfg.max_parallel, 1, 8, v => { cfg.max_parallel = v; }, false)])]);
    const m = S.saveMsg[wk.id]; if (m) row.appendChild(h("span", "save" + (m.ok ? " ok" : " err"), m.t));
    rows.appendChild(row);
  });
  root.appendChild(rows);
  root.appendChild(h("p", "note", T("settingsNote")));
}

// ---------- main render ----------
function render() {
  if (!S.state) return;
  renderChrome(); renderSide();
  if (editing()) return; // never rebuild under a focused input
  if (S.tab === "live") renderLive();
  else if (S.tab === "flow") renderFlow();
  else if (S.tab === "timeline") renderTimeline();
  else if (S.tab === "history") renderHistory();
  else if (S.tab === "stats") renderStats();
  else renderSettings();
  renderDrawer();
  document.querySelectorAll(".view.on .trackwrap").forEach(w => w._follow && w._follow());
}

// ---------- boot ----------
(function boot() {
  const q = new URLSearchParams(location.search);
  S.demo = q.get("demo") === "1";
  let tab = q.get("tab");
  try { if (!tab) tab = localStorage.getItem("tb_tab"); } catch (e) {}
  tab = OLD_TAB[tab] || tab;
  S.tab = TABS.includes(tab) ? tab : "flow";
  document.documentElement.lang = LANG;
  try { S.session = localStorage.getItem("tb_session") || ""; S.side = localStorage.getItem("tb_side") !== "0"; } catch (e) {}
  if (q.get("session") != null) S.session = q.get("session");
  if (q.get("side") != null) { S.side = q.get("side") !== "0"; S.sideOpen = q.get("side") === "1"; }
  try { S.notif = "Notification" in window && Notification.permission === "granted"; } catch (e) { S.notif = false; }
  $("sideTg").onclick = () => {
    if (narrow()) S.sideOpen = !S.sideOpen;
    else { S.side = !S.side; try { localStorage.setItem("tb_side", S.side ? "1" : "0"); } catch (e) {} }
    renderChrome(); setTimeout(drawWires, 320);
  };
  ["wheel", "touchstart", "mousedown", "keydown"].forEach(k => $("main").addEventListener(k, () => { S.userAt = Date.now(); }, { passive: true }));
  $("scrim").onclick = () => { S.sideOpen = false; renderChrome(); };
  $("bell").onclick = bellClick;
  $("lang").onclick = () => { setLang(LANG === "en" ? "tr" : "en"); S.sig = {}; $("side").dataset.sig = ""; $("drawer").dataset.sig = ""; render(); };
  addEventListener("keydown", e => { if (e.key === "Escape" && S.selected) { S.selected = null; S.sig = {}; render(); } });
  let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { renderChrome(); if (S.tab === "flow") renderFlow(); if (S.tab === "timeline") renderTimeline(); }, 120); });
  if (q.get("job")) { S.selected = q.get("job"); setTimeout(() => loadSteps(S.selected), 300); }
  poll();
  setInterval(poll, 1500);
  setInterval(tick, 1000);
})();
