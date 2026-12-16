"use strict";
// Tribaton watch window. Views: Live, Flow (hero), History, Stats, Settings. No libraries; all data text goes in via textContent.
// ---------- constants & helpers ----------
const COL = { claude: "var(--claude)", codex: "var(--codex)", gemini: "var(--gemini)" };
const FINAL = ["done", "failed", "killed", "verified", "rejected"];
const PROBLEM = ["failed", "killed", "rejected"];
const TIER_LIMIT = { light: 300, medium: 900, heavy: 1800 }; // seconds; fallback only, jobs carry their own `minutes`
const MAX_LINES = 300, TRAY_MAX = 8;
const TABS = ["flow", "timeline", "history", "settings"];
const OLD_TAB = { overview: "flow", live: "flow", watch: "flow", tree: "flow", board: "history", stats: "history" };
const PRESETS = { normal: { subagents: "off", max_subagents: 0, max_parallel: 6 }, auto: { subagents: "auto", max_subagents: 3, max_parallel: 8 }, fast: { subagents: "on", max_subagents: 5, max_parallel: 12 } };
const NS = "http://www.w3.org/2000/svg";
const S = { open: {}, evOpen: false, state: null, stats: null, tab: "flow", project: "", session: "", selected: null, demo: false, offline: false, tOff: 0,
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
  eye: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  chev: "M9 6l6 6-6 6",
  eyeoff: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z M4 4l16 16",
  more: "M6 12h.01 M12 12h.01 M18 12h.01",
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
      j("w2", "choose-db-layout", "s1", "heavy", "claude", "opus", "running", 170, 0, "Comparing two database layouts.", { effort: "high", helpers: [{ id: "h1", text: "Scan the old tables", model: "haiku", done: true }, { id: "h2", text: "Check the indexes", model: "haiku", done: true }, { id: "h3", text: "Draft both layouts", model: "sonnet", done: false }], group: "race-1", subagents: "on", max_subagents: 3 }),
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
      j("f5", "old-probe", "s1", "light", "claude", "haiku", "killed", 2400, 30, "Stopped by the lead, no longer needed."),
      j("f6", "rename-config", "s2", "medium", "codex", "gpt-sol-medium", "done", 1300, 160, "Renamed the config keys to snake_case.", { changed: ["src/config.cs"],
        isolation: { mode: "worktree", state: "conflict", outside_edits: [], readonly_wrote: false, applied: null } }),
      j("f7", "fix-parser", "s1", "medium", "claude", "sonnet", "verified", 1700, 260, "Fixed the off-by-one in the query parser.", { changed: ["src/parser.py"], verify_note: "Tests pass.",
        check: { cmd: "python -m pytest tests/test_parser.py", rc: 0, tail: "collected 18 items\n\ntests/test_parser.py ..................  [100%]\n\n18 passed in 0.41s", passed: true },
        isolation: { mode: "worktree", state: "applied", outside_edits: [], readonly_wrote: false, applied: at(1420) },
        hops: [{ worker: "gemini", model: "gemini-3.8-flash", started: at(2100), ended: at(1720), outcome: "check failed", note: "the check failed: 2 tests",
          check: { cmd: "python -m pytest tests/test_parser.py", rc: 1, tail: "FAILED tests/test_parser.py::test_last_token - IndexError\nFAILED tests/test_parser.py::test_empty - AssertionError\n2 failed, 16 passed in 0.52s", passed: false } },
          { worker: "claude", model: "sonnet", started: at(1700), ended: at(1440), outcome: "done", note: "" }] })];
    // v3: where each job's changes stand (worktree isolation) and the automatic check
    const setIso = (id, x) => { jobs.find(q => q.id === id).isolation = Object.assign({ mode: "worktree", state: "waiting", outside_edits: [], readonly_wrote: false, applied: null }, x); };
    setIso("f2", { state: "applied", applied: at(1000) });
    setIso("f1", { state: "waiting", outside_edits: ["src/net.cs", "build/config.json"] });
    setIso("d1", { state: "nothing to apply" });
    setIso("f3", { state: "waiting", readonly_wrote: true });
    setIso("f4", { mode: "none", state: "nothing to apply" });
    jobs.find(q => q.id === "f2").check = { cmd: "python -m unittest", rc: 0, tail: "Ran 42 tests in 1.8s\n\nOK", passed: true };
    jobs.find(q => q.id === "f1").check = { cmd: "dotnet build", rc: 0, tail: "Build succeeded.\n    0 Warning(s)\n    0 Error(s)", passed: true };
    jobs.find(q => q.id === "f4").check = { cmd: "dotnet test", rc: 1, tail: "error: the editor is not running\nTest run aborted.", passed: false };
    this.meta = { s1: { title: "Router refactor", lead: "claude", app: "VS Code", project: "tribaton", ago: 20, busy: true, doing: "Running tests", doingAgo: 12, task: "Split the router refactor into parts and get every test green", activity: [[12, "Running tests"], [40, "Editing select.py", 3], [70, "Fix the route lookup"], [95, "Reading route.py"], [130, "Starting a helper: check the old routing rules"], [300, "Planning how to split the work"], [420, "Searching the code"], [500, "Reading the request"]], step: "Checking the router tests from Claude", steps: [[30, "Checking the router tests from Claude"], [250, "Moved the tests job to Claude (Gemini out of quota)"], [400, "Split the refactor into three jobs"], [900, "Read the router code"]] }, s2: { title: "Shop API crash", lead: "codex", app: "VS Code", project: "shop-api", ago: 420 }, s3: { title: "Docs clean-up", lead: "gemini", app: "Terminal", project: "tribaton", ago: 90, step: "Waiting for the link fixes", steps: [[90, "Waiting for the link fixes"], [700, "Checking every link in the docs"], [900, "Reading the guide"]] } };
    jobs.forEach(x => { const m = this.meta[x.session]; x.session_lead = m.lead; x.session_app = m.app; });
    const ev = (s, job, kind, text) => ({ t: at(s), job, kind, text });
    this.data = { now: iso(t), version: "demo", lead: { name: "claude", model: "opus" },
      workers: [{ id: "claude", label: "Claude", available: true, reason: "", models: ["haiku", "sonnet", "opus"], cooldown_until: null },
        { id: "codex", label: "Codex", available: true, reason: "", models: [], cooldown_until: null, missing_flags: ["--safe-mode"] },
        { id: "gemini", label: "Gemini", available: true, reason: "", models: [], cooldown_until: null }],
      jobs, events: [ev(95, "w3", "start", "Gemini started (flash, 5 min limit)"), ev(168, "w4", "start", "Codex started the race (high effort, 30 min limit)"),
        ev(170, "w2", "start", "Claude started the race (opus, 30 min limit)"), ev(250, "w1", "start", "Claude took the job over (sonnet, 15 min limit)"),
        ev(260, "w1", "fallback", "Gemini could not take it (out of quota); resting until 18:40, the job moves on"), ev(430, "f1", "end", "finished in 3 min 30 s on Claude"),
        ev(660, "f1", "fallback", "Codex hit its time limit, the job moves on"), ev(660, "d1", "verify", "The lead accepted scan-docs")],
      totals: { jobs: jobs.length, tokens_by_worker: { claude: 62700, codex: 51100, gemini: 48900 }, offloaded_tokens: 162700, runs_today: 11, success_rate: 0.82, claude_budget: { used: 1240000, limit: 2000000 } } };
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
    const rw = p.match(/^\/api\/worker\/([a-z]+)\/reactivate$/);
    if (rw && method === "POST") { d.workers.forEach(w => { if (rw[1] === "all" || w.id === rw[1]) { w.cooldown_until = null; w.available = true; } }); return { ok: true }; }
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
    const m = p.match(/^\/api\/job\/([^/]+)\/(stop|retry|verify|apply|revert)$/), job = m && d.jobs.find(x => x.id === m[1]);
    if (!job) return { ok: false };
    const isoj = job.isolation;
    if (m[2] === "apply") {
      if (!isoj || isoj.mode !== "worktree" || !["waiting", "conflict"].includes(isoj.state)) return { error: "nothing to apply" };
      if (isoj.state === "conflict") return { error: "your files changed since; apply by hand" };
      Object.assign(isoj, { state: "applied", applied: this.iso(Date.now()) }); return { ok: true };
    }
    if (m[2] === "revert") {
      if (!isoj || isoj.state !== "applied") return { error: "not applied" };
      isoj.state = "reverted"; return { ok: true };
    }
    if (m[2] === "verify" && isoj && isoj.state === "waiting" && !body.ok && body.note === "discarded") isoj.state = "discarded";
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
  const ac = typeof AbortController === "function" ? new AbortController() : null, to = ac && setTimeout(() => ac.abort(), 8000); // a hung server must not stall the poll loop
  if (ac) opt.signal = ac.signal;
  let r; try { r = await fetch(url, opt); } finally { clearTimeout(to); }
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function act(path, body) { try { await api("POST", path, body); } catch (e) {} S.sig = {}; poll(); }

// ---------- polling ----------
// one request at a time: a call while one is in flight is folded into it
let polling = null;
function poll() { if (!polling) polling = pollOnce().finally(() => { polling = null; }); return polling; }
function pollLoop() { poll().finally(() => setTimeout(pollLoop, S.offline && !S.demo ? 5000 : 1500)); }
function pruneLogs() { // forget logs and feeds of jobs the server no longer lists, so memory stays flat
  const ids = new Set(((S.raw && S.raw.jobs) || []).map(j => j.id));
  Object.keys(S.logs).forEach(id => { if (!ids.has(id)) delete S.logs[id]; });
  Object.keys(S.feeds).forEach(id => { if (!ids.has(id) && !S.feeds[id].isConnected) delete S.feeds[id]; });
  Object.keys(S.dlog).forEach(id => { if (!ids.has(id)) delete S.dlog[id]; });
}
async function pollOnce() {
  try {
    S.raw = S.state = await api("GET", "/api/state");
    S.offline = false;
    S.tOff = S.demo ? 0 : (Date.parse(S.state.now) - Date.now()) || 0;
  } catch (e) {
    if (!S.state || S.demo) { S.demo = true; S.offline = true; S.tOff = 0; S.raw = S.state = Demo.api("GET", "/api/state"); }
    else S.offline = true;
  }
  if (S.state && S.state.settings) S.settings = S.state.settings;
  else if (!S.settings && !S.settingsTried) { S.settingsTried = true; try { S.settings = await api("GET", "/api/settings"); } catch (e) {} }
  pruneLogs();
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
      if (r.text) { const first = !L.got; L.got = true; appendLog(j.id, r.text); if (first && S.tab === "flow") render(); }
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
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { clearInterval(flashTimer); document.title = T("title"); } });
function bellClick() { try { if ("Notification" in window) Notification.requestPermission().then(p => { S.notif = p === "granted"; renderChrome(); }); } catch (e) {} }

// ---------- chrome: top bar + sidebar ----------
const narrow = () => innerWidth < 800;
function setTab(tab) {
  S.tab = tab; S.selected = null; S.step = null;
  try { localStorage.setItem("tb_tab", tab); } catch (e) {}
  render();
}
function renderChrome() {
  const m = $("mode"); m.textContent = "";
  const cur = S.session && ((S.raw && S.raw.sessions) || []).find(x => x.id === S.session);
  if (cur) { const c = btn("showchip", null, () => setSession(""), T("allChats")); c.append(h("span", "", T("showing", sessFull(cur))), h("b", "", "\u00d7")); m.appendChild(c); }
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
  document.body.classList.toggle("tab-tl", S.tab === "timeline");
  document.body.classList.toggle("side-off", !narrow() && !S.side);
  document.body.classList.toggle("side-open", narrow() && S.sideOpen);
}
const chatName = x => String(x.title || "").replace(/<[^>]*>/g, "").replace(/[[^]]*]?/g, "").trim();
const projName = x => x.project || "";
const sessFull = x => [projName(x), chatName(x)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ") || x.id;
const sessTitle = x => String(x.title || "").replace(/<[^>]*>/g, "").replace(/[[^]]*]?/g, "").trim() || x.project || x.id;
// the sidebar keeps a fixed order (first seen); new activity only marks a row with a dot until it is opened
const SORD = (() => { try { return JSON.parse(localStorage.getItem("tb_sord") || "[]") || []; } catch (e) { return []; } })();
const SEEN = (() => { try { return JSON.parse(localStorage.getItem("tb_seen") || "{}") || {}; } catch (e) { return {}; } })();
const saveSide = () => { try { localStorage.setItem("tb_sord", JSON.stringify(SORD)); localStorage.setItem("tb_seen", JSON.stringify(SEEN)); } catch (e) {} };
function setSession(id) { const x = sessionsAll().find(y => y.id === id) || ((S.raw && S.raw.sessions) || []).find(y => y.id === id); if (x) { SEEN[id] = lastAct(x); saveSide(); } S.session = id; S.sideOpen = false; try { localStorage.setItem("tb_session", id); } catch (e) {} render(); }
// sidebar: recent chats on top, older ones folded, hidden ones kept aside (per browser)
const HID = (() => { try { return JSON.parse(localStorage.getItem("tb_hidden") || "{}") || {}; } catch (e) { return {}; } })();
const saveHid = () => { try { localStorage.setItem("tb_hidden", JSON.stringify(HID)); } catch (e) {} };
const working = x => !!(x.running || x.queued || isBusy(x));
const lastAct = x => Math.max(tms(x.doing_t) || 0, tms(x.step_t) || 0, tms(x.last) || 0);
const HIDP = (() => { try { return JSON.parse(localStorage.getItem("tb_hidproj") || "{}") || {}; } catch (e) { return {}; } })(); // hidden project folders (hides their future chats too)
const OPENP = (() => { try { return JSON.parse(localStorage.getItem("tb_projopen") || "{}") || {}; } catch (e) { return {}; } })(); // explicit open/closed per project
const saveProj = () => { try { localStorage.setItem("tb_hidproj", JSON.stringify(HIDP)); localStorage.setItem("tb_projopen", JSON.stringify(OPENP)); } catch (e) {} };
const projKey = x => projName(x) || "—";
function isHidden(x) { return !!HID[x.id] || !!HIDP[projKey(x)]; } // hidden stays hidden; new activity only marks the eye button
function hideProject(k) { HIDP[k] = Date.now(); saveProj(); S.session = S.session && sessionsAll().some(y => y.id === S.session) ? S.session : ""; $("side").dataset.sig = ""; render(); }
function unhideProject(k) { delete HIDP[k]; saveProj(); $("side").dataset.sig = ""; render(); }
function hideChats(ids) { ids.forEach(id => { HID[id] = Date.now(); if (S.session === id) S.session = ""; }); saveHid(); $("side").dataset.sig = ""; render(); }
function unhide(id) { delete HID[id]; saveHid(); $("side").dataset.sig = ""; render(); }
function sideMenu(e, x) {
  e.preventDefault(); closeMenu();
  const m = h("div", "cmenu"); m.id = "cmenu";
  m.append(isHidden(x) ? btn("mi", T("unhide"), () => { closeMenu(); unhide(x.id); }) : btn("mi", T("hide"), () => { closeMenu(); hideChats([x.id]); }), btn("mi", T("hideIdle"), () => { closeMenu(); hideChats(sessionsAll().filter(y => !working(y)).map(y => y.id)); }), btn("mi bad", T("removeGood"), () => { closeMenu(); removeSheet(x); }));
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
  items.forEach(([lab, sub, fn, actionLabel]) => {
    const go = btn("btn danger", actionLabel || T("confirm"), () => { closeSheet(); fn(); });
    card.appendChild(h("div", "sheetrow", null, [h("div", "", null, [h("b", "", lab), h("span", "", sub)]), go]));
  });
  card.appendChild(btn("btn", T("cancel"), closeSheet));
  bg.appendChild(card); document.body.appendChild(bg);
}
function removeSheet(x) { // delete this chat's history in Tribaton only; optionally stop tracking it
  closeSheet();
  const bg = h("div", "sheetbg"); bg.id = "sheet"; bg.onclick = e => { if (e.target === bg) closeSheet(); };
  const cb = h("input"); cb.type = "checkbox"; cb.checked = true;
  const card = h("div", "sheetc", null, [h("h3", "", sessTitle(x)), h("p", "sheetp", T("removeGoodD")), h("label", "sheetck", null, [cb, h("span", "", T("stopTrack"))]),
    h("div", "acts", null, [btn("btn", T("cancel"), closeSheet), btn("btn danger", T("confirm"), () => { closeSheet(); cleanUp({ session: x.id, ignore: cb.checked }); })])]);
  bg.appendChild(card); document.body.appendChild(bg);
}
function closeSheet() { const e = $("sheet"); if (e) e.remove(); }
function closeMenu() { const m = $("cmenu"); if (m) m.remove(); }

// ---------- v3: isolation (worktree changes), automatic checks, budget ----------
const ISO_KEY = { applied: "applied", waiting: "waiting", conflict: "conflict", reverted: "reverted", "nothing to apply": "nothing", discarded: "discarded" };
const ISO_CLS = { applied: "ok", waiting: "chk", conflict: "bad", reverted: "wait", nothing: "wait", discarded: "wait", none: "wait" };
function isoKey(j) { // "" while the job still runs (pending) or when the server sends no isolation
  const i = j && j.isolation; if (!i) return "";
  return i.mode === "none" ? "none" : ISO_KEY[i.state] || "";
}
const isoSig = j => [isoKey(j), ((j.isolation || {}).outside_edits || []).length, !!(j.isolation || {}).readonly_wrote, j.check ? [j.check.passed, j.check.cmd] : 0, fixedOnRetry(j)];
function isoChip(j) {
  const k = isoKey(j); if (!k) return null;
  const c = h("span", "st iso " + ISO_CLS[k] + (k === "none" ? " muted" : ""), T("iso_" + k)); c.dataset.iso = k;
  c.title = k === "none" ? T("isoNoneTip") : k === "conflict" ? T("isoConflictHint") : k === "applied" && j.isolation.applied ? whenTxt(j.isolation.applied) : "";
  return c;
}
function gWarn(j) { const w = isoWarnings(j).map(e => e.textContent); if (!w.length) return null; const e = h("span", "gwarn", "⚠"); e.title = w.join(" · "); e.setAttribute("aria-label", e.title); return e; }
function isoWarnings(j) {
  const i = j.isolation || {}, out = [];
  if ((i.outside_edits || []).length) out.push(h("div", "isowarn", T("outsideEditsWarn", i.outside_edits.join(", "))));
  if (i.readonly_wrote) out.push(h("div", "isowarn", T("readonlyWroteWarn")));
  return out;
}
function fixedOnRetry(j) { // the check failed once, then a later hop (or the retry job) passed it
  const c = j && j.check; if (!c) return false;
  if (c.fixed) return true;
  if (c.passed) return hopsOf(j).some(x => x.check && x.check.passed === false);
  const r = jobsAll().find(x => x.retry_of === j.id);
  return !!(r && r.check && r.check.passed);
}
function checkLine(j, full) {
  const c = j.check; if (!c || !c.cmd) return null;
  const ok = !!c.passed, line = h("div", "chkline " + (ok ? "ok" : "bad"), null, [h("span", "ci", ok ? "✓" : "✕"), h("span", "ct", T(ok ? "checkPassed" : "checkFailed", c.cmd))]);
  line.title = c.cmd + (c.rc != null ? "  (rc " + c.rc + ")" : "");
  if (fixedOnRetry(j)) line.appendChild(h("span", "st ok fix", T("fixedOnRetry")));
  if (!full) return line;
  const box = h("div", "chkbox", null, [line]);
  const prev = hopsOf(j).filter(x => x.check && x.check.passed === false).map(x => x.check);
  const tails = prev.concat([c]).filter(x => x.tail);
  tails.forEach((x, i) => box.appendChild(h("details", "tech chktail", null, [h("summary", "", T("checkTail") + (x.rc != null ? " · rc " + x.rc : "") + (tails.length > 1 && i < tails.length - 1 ? " · " + T("checkFailed", x.cmd || c.cmd) : "")), h("pre", "", x.tail)])));
  return box;
}
function closePop() { const p = $("pop"); if (p) { if (p._off) p._off(); p.remove(); } }
function confirmPop(anchor, text, okLabel, fn, danger) { // small popover under the button
  closePop();
  const p = h("div", "pop", null, [h("p", "", text), h("div", "acts", null, [btn("btn", T("cancel"), closePop), btn("btn " + (danger ? "danger" : "primary"), okLabel, () => { closePop(); fn(); })])]);
  p.id = "pop"; p.setAttribute("role", "dialog"); document.body.appendChild(p);
  const r = anchor.getBoundingClientRect(), w = p.offsetWidth, ht = p.offsetHeight;
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  p.style.top = (r.bottom + 6 + ht > innerHeight ? Math.max(8, r.top - ht - 6) : r.bottom + 6) + "px";
  const out = e => { if (!p.contains(e.target)) closePop(); }, esc = e => { if (e.key === "Escape") closePop(); };
  setTimeout(() => { addEventListener("pointerdown", out, true); addEventListener("keydown", esc); }, 0);
  p._off = () => { removeEventListener("pointerdown", out, true); removeEventListener("keydown", esc); };
}
async function isoAct(j, what) {
  const path = "/api/job/" + j.id + "/" + (what === "discard" ? "verify" : what), body = what === "discard" ? { ok: false, note: "discarded" } : {};
  let r = null;
  try { r = await api("POST", path, body); } catch (e) { toast(T("actionFail", e.message || e)); return; }
  if (!r || r.error || r.ok === false) toast(T("actionFail", (r && r.error) || "?"));
  else toast(T(what === "apply" ? "appliedToast" : what === "revert" ? "revertedToast" : "discardedToast"));
  S.sig = {}; F.traySig = ""; $("drawer").dataset.sig = ""; poll();
}
function isoButtons(j, withRevert) { // waiting|conflict -> Apply (+ Discard when waiting); applied -> Revert
  const k = isoKey(j), i = j.isolation || {}, box = h("div", "isoacts");
  const ask = (txt, lbl, what, danger) => e => { e.stopPropagation(); confirmPop(e.currentTarget, txt, lbl, () => isoAct(j, what), danger); };
  if (k === "waiting" || k === "conflict") {
    const txt = k === "conflict" ? T("confirmApplyConflict") : (i.outside_edits || []).length || i.readonly_wrote ? T("confirmApplyOutside") : T("confirmApplyT");
    box.appendChild(btn("btn subtle sm", k === "conflict" ? T("applyRetry") : T("apply"), ask(txt, T("apply"), "apply")));
    if (k === "waiting") box.appendChild(btn("btn quiet sm", T("discard"), ask(T("confirmDiscardT"), T("discard"), "discard", true)));
  } else if (k === "applied" && withRevert) box.appendChild(btn("btn quiet sm", T("revert"), ask(T("confirmRevertT"), T("revert"), "revert", true)));
  box.addEventListener("pointerdown", e => e.stopPropagation());
  return box.firstChild ? box : null;
}
function isoBar(j) { // drawer: chip, conflict hint, warnings, actions
  const k = isoKey(j); if (!k) return null;
  const top = h("div", "isotop", null, [isoChip(j), k === "conflict" ? h("span", "isohint", T("isoConflictHint")) : k === "none" ? h("span", "isohint", T("isoNoneTip")) : null, isoButtons(j, true)]);
  return h("div", "isobar", null, [top].concat(isoWarnings(j)));
}
const fmtB = n => fmtN(n).replace(/\.0(?=[kM]$)/, "");
function budgetLine() {
  const b = S.state && S.state.totals && S.state.totals.claude_budget; if (!b || !b.limit) return null;
  const p = Math.max(0, (b.used || 0) / b.limit), bar = h("span", "bbar", null, [h("i")]);
  bar.firstChild.style.width = Math.min(100, p * 100).toFixed(1) + "%";
  const e = h("div", "budget" + (p >= 1 ? " full" : p > 0.8 ? " warn" : ""), null, [h("span", "", T("claudeBudget", fmtB(b.used || 0), fmtB(b.limit))), bar]);
  e.title = Math.round(p * 100) + "%";
  return e;
}
function renderSide() {
  const side = $("side"), ss = (S.raw && S.raw.sessions) || sessionsAll(); // the sidebar sees hidden chats too
  if (S.session && ss.length && !ss.some(x => x.id === S.session)) S.session = "";
  const sig = JSON.stringify([LANG, S.session, S.showHidden, S.showEarlier, S.flat, OPENP, S.sortRecent, SEEN, HID, HIDP, ss.map(x => (x.helpers || []).filter(y => !y.done).length), ss.map(x => [x.id, x.title, x.running, x.queued, x.failed, x.step, x.doing, isBusy(x), ago(x.doing_t || x.step_t || x.last)])]);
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
    const doing = (x.doing ? [plain(x.doing), ago(x.doing_t)] : x.step ? [cut(x.step, 60), ago(x.step_t || x.last)] : [x.app, ago(x.last)]).filter(Boolean).join(" · ");
    const p1 = !S.flat ? (chatName(x) || projName(x) || x.id) : (projName(x) || chatName(x) || x.id), p2 = S.flat && projName(x) && chatName(x) !== projName(x) ? chatName(x) : ""; // in a folder the project name is redundant
    if (lastAct(x) > (SEEN[x.id] || 0) && S.session !== x.id) r.appendChild(h("i", "snew"));
    const nh = (x.helpers || []).filter(y => !y.done).length;
    r.append(dot, h("span", "stx", null, [h("b", "", p1), p2 ? h("span", "scn", p2) : null, h("span", "sdo", (nh ? T("helpersRun", nh) + " · " : "") + doing)])); r.title = sessFull(x) + (doing ? "\n" + doing : "");
    if (badge) { const b = h("span", "sbad2" + (x.running ? " run" : x.queued ? " wait" : ""), x.running ? String(x.running) : x.queued ? String(x.queued) : ""); b.title = badge; r.appendChild(b); }
    if (cls === "hid") { r.appendChild(h("span", "hidmark", null, [icon("eyeoff")])); r.oncontextmenu = e => sideMenu(e, x); }
    else { const xb = btn("sx", "×", e => { e.stopPropagation(); hideChats([x.id]); }, T("hide")); r.appendChild(xb); r.oncontextmenu = e => sideMenu(e, x); }
    if (solo && !x.running && !x.queued) r.classList.add("solo-s"); if (isBusy(x)) r.classList.add("busy");
    return r;
  };
  side.appendChild(row(null)); side.appendChild(h("div", "ssep"));
  let grew = false; ss.forEach(x => { if (!SORD.includes(x.id)) { SORD.push(x.id); grew = true; } if (SEEN[x.id] == null) { SEEN[x.id] = lastAct(x); grew = true; } }); if (grew) saveSide();
  const sorted = S.sortRecent ? ss.slice().sort((a, b) => lastAct(b) - lastAct(a)) : ss.slice().sort((a, b) => SORD.indexOf(a.id) - SORD.indexOf(b.id)), hid = sorted.filter(isHidden), vis = sorted.filter(x => S.showHidden || !isHidden(x));
  const recent = vis.filter(x => working(x) || nowMs() - lastAct(x) < 12 * 3600000), earlier = vis.filter(x => !recent.includes(x));
  const put = x => side.appendChild(row(x, isHidden(x) ? "hid" : ""));
  if (!S.flat) { // default: collapsible project folders
    const groups = {}; vis.forEach(x => { const k = projKey(x); (groups[k] = groups[k] || []).push(x); });
    Object.keys(groups).forEach(k => {
      const g = groups[k], nrun = g.filter(working).length, hp = !!HIDP[k], open = k in OPENP ? !!OPENP[k] : nrun > 0;
      const fr = h("div", "sfolder" + (open ? " open" : "") + (hp ? " hid" : ""));
      fr.tabIndex = 0; fr.setAttribute("role", "button"); fr.title = k;
      const tog = () => { OPENP[k] = !open; saveProj(); $("side").dataset.sig = ""; render(); };
      fr.onclick = tog; fr.onkeydown = e => { if (e.key === "Enter") tog(); };
      const hb = btn("sfx", null, e => { e.stopPropagation(); hp ? unhideProject(k) : hideProject(k); }, hp ? T("unhideProj") : T("hideProj")); hb.appendChild(icon(hp ? "eye" : "eyeoff"));
      fr.oncontextmenu = e => { e.preventDefault(); closeMenu(); const m = h("div", "cmenu"); m.id = "cmenu"; m.appendChild(btn("mi", hp ? T("unhideProj") : T("hideProj"), () => { closeMenu(); hp ? unhideProject(k) : hideProject(k); })); Object.assign(m.style, { left: Math.min(e.clientX, innerWidth - 220) + "px", top: e.clientY + "px" }); document.body.appendChild(m); setTimeout(() => addEventListener("click", closeMenu, { once: true }), 0); };
      fr.append(icon("chev", "schev"), icon("folder", "sfico"), h("b", "sfn", k), h("span", "sfc", String(g.length)));
      if (nrun) fr.appendChild(h("span", "sbad2 run", String(nrun)));
      fr.appendChild(hb);
      side.appendChild(fr);
      if (open) g.forEach(put);
    });
  } else recent.forEach(put);
  if (S.flat && earlier.length) {
    side.appendChild(btn("sfold", (S.showEarlier ? "▾ " : "▸ ") + T("earlierN", earlier.length), () => { S.showEarlier = !S.showEarlier; render(); }));
    if (S.showEarlier) earlier.forEach(put);
  }
  if (!ss.length) side.appendChild(h("p", "smute", T("noChats")));
  const foot = h("div", "sbottom");
  const eye = btn("rbtn" + (S.showHidden ? " on" : ""), null, () => { S.showHidden = !S.showHidden; try { localStorage.setItem("tb_showhid", S.showHidden ? "1" : "0"); } catch (e) {} render(); }, S.showHidden ? T("hideHidden") : T("showHiddenN", hid.length));
  eye.appendChild(icon(S.showHidden ? "eye" : "eyeoff")); if (hid.length) eye.appendChild(h("span", "rcount", String(hid.length))); if (hid.some(x => lastAct(x) > HID[x.id])) { eye.appendChild(h("i", "rnew")); eye.title += " · " + T("hidNew"); }
  const more = btn("rbtn", null, e => {
    e.stopPropagation(); closeMenu();
    const m = h("div", "cmenu"); m.id = "cmenu"; const r = more.getBoundingClientRect();
    const idle = vis.filter(x => !working(x) && !isHidden(x));
    if (idle.length) m.appendChild(btn("mi", T("clearFinished"), () => { closeMenu(); hideChats(idle.map(x => x.id)); }));
    m.appendChild(btn("mi", (S.sortRecent ? "✓ " : "") + T("sortRecent"), () => { closeMenu(); S.sortRecent = !S.sortRecent; try { localStorage.setItem("tb_sortrecent", S.sortRecent ? "1" : "0"); } catch (e) {} $("side").dataset.sig = ""; render(); }));
    m.appendChild(btn("mi", (S.flat ? "✓ " : "") + T("flatList"), () => { closeMenu(); S.flat = !S.flat; try { localStorage.setItem("tb_flat", S.flat ? "1" : "0"); } catch (e) {} $("side").dataset.sig = ""; render(); }));
    m.appendChild(btn("mi", T("clearHist"), () => { closeMenu(); sheet(T("clearHistT"), [[T("c7"), T("c7D"), () => cleanUp({ days: 7 })], [T("c1"), T("c1D"), () => cleanUp({ days: 1 })], [T("cAll"), T("cAllD"), () => cleanUp({ all: true })]]); }));
    Object.assign(m.style, { left: r.left + "px", top: Math.max(8, r.top - 8 - 90) + "px" });
    document.body.appendChild(m); setTimeout(() => addEventListener("click", closeMenu, { once: true }), 0);
  }, T("moreActions"));
  more.appendChild(icon("more"));
  foot.append(eye, more);
  side.appendChild(foot);
}

// ---------- shared: worker state + action buttons ----------
function workerState(w, running) {
  const cool = w.cooldown_until && Date.parse(w.cooldown_until) > nowMs();
  if (!w.available && !cool) return { k: "off", t: w.reason ? T("offWhy", w.reason) : T("off") };
  if (cool && running) return { k: "work", t: T("outFinishing", running) + " · " + T("outUntil", whenTxt(w.cooldown_until)) }; // quota hit, but a job still finishes
  if (cool) return { k: "cool", t: T("outUntil", whenTxt(w.cooldown_until)) };
  if (running) return { k: "work", t: T("working") };
  return { k: "free", t: T("idle") };
}
function retryMenu(j) {
  const d = h("details", "menu"), s = h("summary", "btn", T("tryAgain")), list = h("div", "mlist");
  const go = body => { d.open = false; act("/api/job/" + j.id + "/retry", body); };
  if (j.worker) list.appendChild(btn("mi", T("sameAI"), () => go({ worker: j.worker })));
  workersAll().filter(w => w.id !== j.worker).forEach(w => { const b = btn("mi", T("onAI", w.label || w.id), () => go({ worker: w.id })); b.prepend(avatar(w.id)); list.appendChild(b); });
  if (j.tier !== "heavy") list.appendChild(btn("mi", T("heavier"), () => go({ worker: "", up: true })));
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
  if (!S.settings || !j.session || chatMode(S.settings, j.session).enabled) box.appendChild(retryMenu(j));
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
const F = { tok: {}, ghost: {}, traySig: "", known: null, track: {}, scrub: {} };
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
  const lnm = stage.querySelector(".lname"); lnm.textContent = T("lead") + " · " + wname(ln); if (S.settings && S.settings.auto_delegate) lnm.appendChild(h("span", "autochip", T("autoDelOn")));
  const counts = [run.length ? T("runningN", run.length) : "", queued.length ? T("waitingN", queued.length) : ""].filter(Boolean).join(" · ");
  const lc = stage.querySelector(".lcount"); lc.textContent = counts; lc.style.display = counts ? "" : "none";
  leadSteps(stage.querySelector(".lsteps"));
  const tt = S.state.totals || {}, td = jobsAll().filter(j => isToday(j.created || j.started)), sr = tt.success_rate;
  const today = stage.querySelector(".today"); today.textContent = "";
  // one chat selected (or chats hidden): count only what is shown; otherwise the server totals
  const scoped = !!S.session || (S.raw && S.raw !== S.state), js = jobsOf(), fin = js.filter(j => FINAL.includes(j.status) && isToday(j.ended || j.started));
  const nJobs = scoped ? js.filter(j => isToday(j.created || j.started)).length : (tt.runs_today != null ? tt.runs_today : td.length);
  const toks = scoped ? js.filter(j => isToday(j.created || j.started)).reduce((a, j) => a + ((j.tokens || {}).total || 0), 0) : tt.offloaded_tokens;
  const rate = scoped ? (fin.length ? fin.filter(j => j.status === "verified" || j.status === "done").length / fin.length : null) : sr;
  today.append(h("span", "lbl", T("today")), h("span", "", T("todayJobs", nJobs)));
  if (toks) today.appendChild(h("span", "", T("keptOff", fmtN(toks))));
  if (rate != null) today.appendChild(h("span", "", T("successP", Math.round(rate * (rate <= 1 ? 100 : 1)) + "%")));
  { const old = stage.querySelector(".budget"), nb = budgetLine(); if (old) old.remove(); if (nb) today.after(nb); }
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
    const mine = run.filter(j => j.worker === w.id), shown = new Set(jobs.map(j => j.id));
    const elsewhere = ((S.raw && S.raw.jobs) || []).filter(j => j.status === "running" && j.worker === w.id && !shown.has(j.id));
    const st = workerState(w, mine.length + elsewhere.length);
    card.className = "aic " + st.k + (!mine.length && elsewhere.length ? " other" : ""); card.querySelector(".aih b").textContent = (w.label || w.id) + (mine[0] && modelLine(mine[0]) ? " \u00b7 " + modelLine(mine[0]) : ""); card.querySelector(".swt").textContent = st.k === "free" && w.id === ln && isBusy(leadChat()) ? T("notWorker") : st.t;
    const foot = card.querySelector(".aif"), sig = JSON.stringify([LANG, st.k, w.reason, w.cooldown_until, mine.length, elsewhere.map(j => j.id), jobs.filter(j => j.worker === w.id).map(j => j.id + j.status)]);
    if (foot.dataset.sig === sig) return; foot.dataset.sig = sig; foot.textContent = "";
    if (mine.length) return;
    if (elsewhere.length) { // no details from another chat (it may be hidden): where, and how far along
      elsewhere.forEach(j => { const ses = ((S.raw && S.raw.sessions) || []).find(x => x.id === j.session), hid = ses && isHidden(ses);
        const t = hid ? T("otherChat0") : T("otherChat", [ses ? projName(ses) || chatName(ses) : j.project, j.name].filter(Boolean).join(" · "));
        const r = h("div", "otherjob", null, [ring(j, 18), h("span", "", t)]); r.style.setProperty("--c", wcol(w.id)); foot.appendChild(r); });
      return;
    }
    if (st.k === "cool") foot.append(h("div", "av2 cool", T("outSub")), btn("btn subtle react", T("reactShort"), () => reactivate(w.id), T("reactD")));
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
    let e = F.tok[j.id]; const k = JSON.stringify([LANG, j.status, j.worker, j.group, j.after, j.name, (j.helpers || []).map(x => x.done)]);
    if (!e) { e = F.tok[j.id] = h("button", "tok"); e.type = "button"; e.onclick = () => { const jj = jobById(j.id); if (jj && jj.status === "running") { S.open[j.id] = !S.open[j.id]; render(); } else openJob(j.id); }; e.dataset.id = j.id; if (!first && !known[j.id]) born.push(e); }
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
  // a running job opened inline shows its live steps right under it
  stage.querySelectorAll(".tokx").forEach(x => { if (!S.open[x.dataset.id] || !F.tok[x.dataset.id] || !F.tok[x.dataset.id].isConnected) x.remove(); });
  run.forEach(j => {
    const e = F.tok[j.id]; if (!e || !S.open[j.id]) return; e.classList.add("open");
    let x = e.nextSibling && e.nextSibling.classList && e.nextSibling.classList.contains("tokx") ? e.nextSibling : null;
    if (!x) { x = h("div", "tokx"); x.dataset.id = j.id; e.after(x); }
    const L = S.logs[j.id] || {}, k = (L.got ? 1 : 0) + "|" + LANG;
    if (x.dataset.k !== k) { x.dataset.k = k; x.textContent = "";
      x.append(L.got ? feed(j.id) : h("div", "feed quiet", null, [h("span", "pulse"), h("span", "", L.asked ? T("workingSilent") : T("starting"))]),
        h("div", "acts", null, [btn("btn quiet", T("stop"), () => act("/api/job/" + j.id + "/stop", {})), btn("btn quiet", T("details"), () => openJob(j.id))])); }
  });
  Object.keys(F.tok).forEach(id => { if (!S.open[id]) F.tok[id].classList.remove("open"); });
  renderTray(stage);
  renderEvents(stage);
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
    const said = jobs.filter(j => j.worker || hopsOf(j).length).filter(j => !FINAL.includes(j.status) || hopsOf(j).length > 1 || fresh(j.ended, 30)).sort((a, b) => (hopsOf(b).length > 1) - (hopsOf(a).length > 1)).slice(0, 3).map(j => {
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
// what was going on at one moment: the lead's step then, and the jobs that were running then
function storyAt(ses, jobs, at) {
  const acts = ((ses && ses.activity && ses.activity.length ? ses.activity : (ses && ses.steps)) || []).filter(a => tms(a.t) <= at).sort((a, b) => tms(a.t) - tms(b.t));
  const step = acts.length ? plain(acts[acts.length - 1].text) : "";
  const lead = wname((ses && ses.lead) || (S.state.lead && S.state.lead.name) || "");
  const busy = jobs.filter(j => { const a = tms(j.started), z = tms(j.ended) || nowMs(); return a && a <= at && z >= at; })
    .map(j => { const hp = hopsOf(j).find(x => (tms(x.started) || 0) <= at && (tms(x.ended) || nowMs()) >= at); return T("s_working", wname(hp ? hp.worker : j.worker), j.name); });
  return T("s_at", hhmm(new Date(at).toISOString()), step ? T("s_atLead", lead, step) : T("s_lead0", lead)) + (busy.length ? " " + busy.join("; ") + "." : "");
}
function story(ses, key) {
  const jobs = jobsAll().filter(j => ses && j.session === ses.id), box = h("div", "story");
  const sentence = h("p", "sentence"), wrap = h("div", "trackwrap");
  box.append(sentence, wrap);
  const st = F.track[key] || (F.track[key] = { x: 0, pause: 0 });
  const acts = ((ses && ses.activity && ses.activity.length ? ses.activity : (ses && ses.steps)) || []).map(a => ({ t: tms(a.t), text: a.text, n: a.n || 1 })).filter(a => a.t).sort((a, b) => a.t - b.t);
  const fill = () => {
    const at = F.scrub[key];
    sentence.textContent = at ? storyAt(ses, jobs, at) : storySentence(ses, jobs); sentence.title = sentence.textContent;
    box.classList.toggle("past", !!at);
    const items = [];
    acts.filter(a => !at || a.t <= at).forEach(a => {
      const last = items[items.length - 1], txt = plain(a.text);
      if (last && last.kind === "step" && last.txt === txt) { last.n += a.n; last.t = a.t; } else items.push({ kind: "step", t: a.t, txt, raw: a.text, n: a.n });
    });
    jobs.forEach(j => {
      const c = tms(j.created || j.started); if (c && (!at || c <= at)) items.push({ kind: "job", t: c, j });
      const e = tms(j.ended); if (FINAL.includes(j.status) && e && (!at || e <= at)) items.push({ kind: "back", t: e, j });
    });
    items.sort((a, b) => a.t - b.t);
    const track = h("div", "track");
    items.slice(-20).forEach((it, i, arr) => {
      const n = h("div", "node k-" + it.kind + (i === arr.length - 1 ? " last" : ""));
      n.appendChild(h("time", "", at ? hhmm(new Date(it.t).toISOString()) : ago(new Date(it.t).toISOString())));
      if (it.kind === "step") {
        const k = stepKind(it.raw);
        n.append(h("span", "dot", null, [icon(k === "test" ? "done" : k === "build" ? "build" : k === "search" ? "find" : k)]), h("span", "lab", it.txt + (it.n > 1 ? " ×" + it.n : "")));
        n.title = it.raw;
      } else {
        const j = it.j, b = btn("branch " + stCls(it.kind === "back" ? j.status : "run"), null, () => openJob(j.id));
        b.style.setProperty("--c", wcol(j.worker));
        b.append(h("b", "", (it.kind === "back" ? "↑ " : "↓ ") + j.name), h("span", "", it.kind === "back" ? stLabel(j.status) : T("s_to", hopsOf(j).map(x => wname(x.worker)).join(" → ") || T("st_queued"))));
        n.append(h("span", "dot jd"), b);
        n.style.setProperty("--c", wcol(j.worker));
      }
      track.appendChild(n);
    });
    if (!items.length) track.appendChild(h("div", "rest", T("noEvents")));
    let added = 0; const k2 = {}; track.querySelectorAll(".node").forEach(n => { const k = n.querySelector(".lab, .branch b"); const kk = (k ? k.textContent : "") + n.className; if (st.keys && !st.keys[kk] && !at) { n.classList.add("new"); added++; } k2[kk] = 1; }); st.keys = k2;
    wrap.textContent = ""; wrap.appendChild(track);
    setTimeout(() => {
      wrap.scrollLeft = st.x;
      if (at || Date.now() > st.pause) { const end = wrap.scrollWidth - wrap.clientWidth; if (end > wrap.scrollLeft + 2) { if (added && st.seen) wrap.scrollTo({ left: end, behavior: "smooth" }); else wrap.scrollLeft = end; } }
      st.seen = 1;
    }, 30);
  };
  ["wheel", "pointerdown", "touchstart"].forEach(ev => wrap.addEventListener(ev, () => { st.pause = Date.now() + 10000; }, { passive: true }));
  wrap.addEventListener("scroll", () => { st.x = wrap.scrollLeft; }, { passive: true });
  wrap._follow = () => { if (!F.scrub[key] && Date.now() > st.pause && wrap.scrollWidth - wrap.clientWidth > wrap.scrollLeft + 2) { const far = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 400; wrap.scrollTo({ left: wrap.scrollWidth, behavior: far ? "auto" : "smooth" }); } };
  // playback: scrub through the chat's whole history, step by step, then back to live
  if (acts.length > 1) {
    const n = acts.length, idxOf = () => { const at = F.scrub[key]; if (!at) return n - 1; let i = acts.findIndex(a => a.t > at); return i < 0 ? n - 1 : Math.max(0, i - 1); };
    const range = h("input", "scrub"); range.type = "range"; range.min = 0; range.max = n - 1; range.step = 1; range.value = idxOf();
    const go = i => { i = Math.max(0, Math.min(n - 1, i)); range.value = i; F.scrub[key] = i >= n - 1 ? null : acts[i].t; live.classList.toggle("on", !F.scrub[key]); cur.textContent = F.scrub[key] ? hhmm(new Date(acts[i].t).toISOString()) : ""; fill(); };
    range.oninput = () => go(+range.value);
    range.onkeydown = e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); go(+range.value + (e.key === "ArrowRight" ? 1 : -1)); } };
    const prev = btn("pbtn", "◀", () => go(idxOf() - 1), T("stepBack")), next = btn("pbtn", "▶", () => go(idxOf() + 1), T("stepFwd"));
    const live = btn("pbtn live" + (F.scrub[key] ? "" : " on"), null, () => { range.blur(); go(n - 1); }, T("liveNow")); live.append(h("i", "ldotp"), h("span", "", T("liveNow")));
    const cur = h("span", "pcur", F.scrub[key] ? hhmm(new Date(F.scrub[key]).toISOString()) : "");
    box.appendChild(h("div", "playbar", null, [prev, next, h("span", "pend", hhmm(new Date(acts[0].t).toISOString())), range, h("span", "pend", hhmm(new Date(acts[n - 1].t).toISOString())), cur, live]));
  }
  fill();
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
  const sig = JSON.stringify([LANG, S.session, ses ? [ses.busy, ses.doing, ses.task, ses.activity, ses.step, ses.steps, (ses.helpers || []).map(x => [x.text, x.done])] : ss.map(x => [x.id, x.busy, x.doing, x.step]), Math.floor(nowMs() / 10000)]);
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.textContent = "";
  const card = box.closest(".lead");
  const line = (live, text, meta, title, onclick) => { const r = h(onclick ? "button" : "div", "lstep" + (live ? " live" : ""), null, [h("i", "pdot"), title ? h("b", "", title) : null, h("span", "lt", text), h("time", "", meta)]); if (onclick) { r.type = "button"; r.onclick = onclick; } return r; };
  let hero = false;
  if (ses && (ses.doing || ses.task || (ses.activity || []).length)) {
    hero = true;
    box.appendChild(h("div", "lchat", sessFull(ses)));
    F.seen = F.seen && F.seen._id === ses.id ? F.seen : { _id: ses.id };
    box.appendChild(story(ses, "flow"));
    if ((ses.helpers || []).length) { const hl = helperLines({ helpers: ses.helpers.slice().sort((a, b) => String(b.started || "").localeCompare(String(a.started || ""))) }); hl.classList.add("leadhelpers"); box.appendChild(hl); }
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
function renderEvents(stage) { // the one "What happened" list, folded by default
  let d = stage.querySelector(".events"); if (!d) { d = h("details", "events"); d.open = !!S.evOpen; d.ontoggle = () => { S.evOpen = d.open; }; stage.appendChild(d); }
  const names = {}; jobsAll().forEach(j => { names[j.id] = j; });
  const evs = ((S.state.events) || []).filter(e => !names[e.job] || ((!S.project || names[e.job].project === S.project) && (!S.session || names[e.job].session === S.session)))
    .slice().sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 10);
  const sig = JSON.stringify([LANG, evs.map(e => e.t + e.text)]); if (d.dataset.sig === sig) return; d.dataset.sig = sig; d.textContent = "";
  d.appendChild(h("summary", "lbl", T("events")));
  evs.forEach(e => d.appendChild(h("div", "ev " + (e.kind || ""), null, [h("time", "", hhmm(e.t)), h("span", "", null, [names[e.job] ? h("b", "", names[e.job].name) : null, h("span", "", plain(e.text || ""))])])));
  if (!evs.length) d.appendChild(h("div", "rest", T("noEvents")));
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
  const tt = h("span", "tt", null, [h("b", "", j.name), h("span", "", null, sub)]); e.appendChild(tt);
  if (j.status === "running") helperLines(j, tt);
}
function token(j) { const e = h("button", "tok"); e.type = "button"; e.dataset.id = j.id; e.onclick = () => openJob(j.id); fillToken(e, j); return e; }
async function reactivate(id) {
  try { const r = await api("POST", "/api/worker/" + id + "/reactivate", {}); if (r && r.ok === false) throw 0; toast(T("backInTeam", id === "all" ? T("allAIs") : wname(id))); } catch (e) { toast(T("reactFail")); }
  S.sig = {}; poll();
}
function renderTray(stage) {
  const jobs = jobsOf(), fin = jobs.filter(j => FINAL.includes(j.status)).sort((a, b) => String(b.ended || b.started).localeCompare(String(a.ended || a.started)));
  let list = fin.filter(j => isToday(j.ended || j.started)); if (!list.length) list = fin.slice(0, TRAY_MAX);
  const shown = S.trayAll ? list : list.slice(0, TRAY_MAX), group = !S.session && sessionsAll().length > 1;
  const sig = JSON.stringify([LANG, S.trayAll, group, shown.map(j => [j.id, j.status, j.session, isoSig(j)]), list.length, Math.floor(nowMs() / 60000)]);
  const tray = stage.querySelector(".tray"), box = tray.querySelector(".tlist");
  if (F.traySig === sig) return; F.traySig = sig;
  box.textContent = "";
  const row = j => {
    const hp = hopsOf(j), path = hp.length > 1 ? hp.map(x => wname(x.worker)).join(" → ") : wname(j.worker);
    const mark = h("span", "mk " + stCls(j.status), null, [icon(j.status === "verified" ? "done" : j.status === "done" ? "wait" : j.status === "killed" ? "stop" : "err")]);
    const b = btn("ti", null, () => openJob(j.id)); b.dataset.id = j.id;
    b.append(mark, h("span", "tt", null, [h("b", "", j.name), h("span", "", firstLine(j.summary) || stLabel(j.status))]), h("span", "tw", null, [h("span", "twc", null, [isoChip(j), h("span", "st " + stCls(j.status), stLabel(j.status))]), checkLine(j), h("span", "", [path, modelLine(j), ago(j.ended || j.started)].filter(Boolean).join(" · "))]));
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
const TLS = { zoom: "fit", pause: 0, x: -1, raf: 0 };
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
    const first = steps.length || jobs.length ? Math.min(...steps.map(s => s.t), ...jobs.map(b => b.t0)) : ses ? (tms(ses.first) || now) : now;
    return { id, ses, title: ses ? sessTitle(ses) : T("tlOther"), lead, steps: steps.slice(-200), jobs, lanes: Math.max(1, lanes.length), first };
  }).filter(r => r.steps.length || r.jobs.length || (r.ses && isBusy(r.ses)));
  const t0 = Math.max(Math.min(...rows.map(r => r.first), now - 600000), now - 86400000);
  return { rows, now, t0, dayStart, n };
}
// ---------- journeys: each job as one row of connected step cards, read left to right ----------
function helperLines(j, box) { // "↳ Scan tests · haiku" with a spinner while running, ✓ when done
  const hs = j.helpers || []; if (!hs.length) return null;
  const run = hs.filter(x => !x.done).length, list = h("div", "helpers", null, [h("span", "hsum", T("helpersN", hs.length, run))]);
  if (hs.length > 6) setTimeout(() => list.appendChild(h("span", "mut", T("moreN", hs.length - 6))));
  hs.slice(0, 6).forEach(x => list.appendChild(h("div", "hl2" + (x.done ? " done" : ""), null, [h("i", x.done ? "hok" : "hspin", x.done ? "✓" : ""), h("span", "", "↳ " + plain(x.text) + (x.model ? " · " + x.model : ""))])));
  if (box) box.appendChild(list);
  return list;
}
const helpersText = j => (j.helpers || []).map(x => "↳ " + plain(x.text) + (x.model ? " · " + x.model : "") + (x.done ? " ✓" : " …")).join("\n");
function renderJourneys(box) {
  const jobs = jobsOf().filter(j => j.created || j.started).sort((a, b) => String(b.created || b.started).localeCompare(String(a.created || a.started)));
  const sig = JSON.stringify([LANG, S.session, jobs.map(j => [j.id, j.status, j.worker, (j.hops || []).length, (j.helpers || []).map(x => x.done), j.verify_note, retrySig(j)]), Math.floor(nowMs() / 15000)]);
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.textContent = "";
  if (!jobs.length) { box.appendChild(h("div", "empty", null, [h("b", "", T("emptyFlow")), h("span", "", T("emptyFlowHow"))])); return; }
  const groups = [], by = {};
  jobs.forEach(j => { const k = j.session || ""; if (!by[k]) { by[k] = []; groups.push(k); } by[k].push(j); });
  groups.forEach(k => {
    const ses = sessionsAll().find(x => x.id === k);
    const sec = h("section", "jsec", null, [h("div", "jvh", null, [h("i", "sdot"), h("b", "", ses ? sessTitle(ses) : (by[k][0].project || T("tlOther"))), h("span", "", T("jobsN", by[k].length))])]);
    sec.querySelector(".sdot").style.background = ses ? wcol(ses.lead) : "var(--mute)";
    by[k].forEach(j => sec.appendChild(journey(j)));
    box.appendChild(sec);
  });
}
function journey(j) {
  const row = h("div", "jrow" + (S.selected === j.id ? " sel" : "")), cards = h("div", "jcards");
  const card = (cls, col, kids, title) => { const c = btn("jcard " + cls, null, () => openJob(j.id), title); if (col) c.style.setProperty("--c", col); kids.forEach(x => x && c.appendChild(x)); cards.appendChild(c); return c; };
  const arrow = () => cards.appendChild(h("span", "jarrow", "→"));
  // 1. the lead hands it out
  const lead = (S.state.lead && S.state.lead.name) || "";
  card("lead", wcol(lead), [h("span", "jk", T("lead") + " · " + hhmm(j.created || j.started)), h("b", "", j.name), h("span", "jd", tierTxt(j) + ((j.after || []).length ? "" : ""))], firstLine(j.summary));
  (j.after || []).forEach(a => { const o = jobById(a); cards.lastChild.appendChild(h("span", "jchip", T("afterX", o ? o.name : a))); });
  // 2. each AI that held it
  const hp = hopsOf(j);
  hp.forEach((x, i) => {
    arrow();
    const last = i === hp.length - 1, oc = ocKey(x.outcome), running = last && j.status === "running";
    const a = tms(x.started) || (last ? tms(j.started) : null), z = tms(x.ended) || (last && j.ended ? tms(j.ended) : null);
    const dur = a ? fmtT(((z || nowMs()) - a) / 1000) : "";
    const meta = [x.model || (last ? j.model : ""), last && j.effort ? T("effortW") + " " + j.effort : ""].filter(Boolean).join(" · ");
    const outTxt = running ? T("st_running") + " · " + dur : !last ? "✕ " + T("oc_" + oc) + (z ? " " + hhmm(new Date(z).toISOString()) : "") : FINAL.includes(j.status) ? (j.status === "failed" || j.status === "killed" ? "✕ " : "✓ ") + (dur || "") : T("st_queued");
    const c = card("ai" + (running ? " live" : "") + (!last ? " moved" : ""), wcol(x.worker), [h("span", "jk", wname(x.worker) + (meta ? " · " + meta : "")), h("b", "", outTxt)], x.note || "");
    if (last) helperLines(j, c);
  });
  if (!hp.length) { arrow(); card("ai wait", "var(--faint)", [h("span", "jk", T("upNext")), h("b", "", T("st_queued"))]); }
  // 3. the lead's check
  if (["verified", "rejected", "done"].includes(j.status)) {
    arrow();
    card("check " + stCls(j.status), "", [h("span", "jk", T("lead")), h("b", "", j.status === "verified" ? T("accBy") : j.status === "rejected" ? T("rejBy") : T("st_done"))], j.verify_note || "");
  }
  const rl = retryLine(j); if (rl) { const c = h("div", "jcard retryinfo"); c.appendChild(rl); cards.appendChild(h("span", "jarrow amber", "↻")); cards.appendChild(c); }
  if (j.retry_of) { const o = jobById(j.retry_of); cards.firstChild.appendChild(h("span", "jchip amber", T("retryOfX", o ? o.name : j.retry_of))); }
  row.appendChild(cards);
  return row;
}
// ---------- graph: one canvas per chat; edges only mean real relations (lead hands out, "after", retry) ----------
const GR = {};
const GOPT = (() => { const d = { mode: "compact", st: "all", q: "", dir: "lr", hideOld: false }; let o = d; try { o = Object.assign(d, JSON.parse(localStorage.getItem("tb_graph") || "{}"), { q: "" }); } catch (e) {} const u = new URLSearchParams(location.search).get("graph"); if (u === "expanded" || u === "compact") o.mode = u; return o; })();
const saveGopt = () => { try { localStorage.setItem("tb_graph", JSON.stringify(Object.assign({}, GOPT, { q: "" }))); } catch (e) {} };
const GW = 250, GH = 196, GGAP = 70, GROW = 22;
const GSTAT = { running: ["running"], failed: ["failed", "killed", "rejected"], done: ["done", "verified"] };
const GPOS = (() => { try { return JSON.parse(localStorage.getItem("tb_gpos") || "{}") || {}; } catch (e) { return {}; } })();
const gKey = id => (id || "-") + "|" + GOPT.mode + "|" + GOPT.dir;
const gMoved = id => GPOS[gKey(id)] || {};
const saveGpos = () => { try { localStorage.setItem("tb_gpos", JSON.stringify(GPOS)); } catch (e) {} };
function gFilter(jobs) {
  const now = nowMs();
  return jobs.filter(j => (GOPT.st === "all" || (GSTAT[GOPT.st] || []).includes(j.status) || (GOPT.st === "running" && j.status === "queued"))
    && (!GOPT.q || j.name.toLowerCase().includes(GOPT.q.toLowerCase()))
    && !(GOPT.hideOld && FINAL.includes(j.status) && now - (tms(j.ended) || now) > 3600000));
}
function gToolbar(box) {
  const bar = h("div", "gbar");
  const seg = (items, cur, set) => { const s = h("div", "seg"); items.forEach(([k, l]) => s.appendChild(btn(cur === k ? "on" : "", T(l), () => { set(k); saveGopt(); box.dataset.sig = ""; renderGraph(box); }))); return s; };
  bar.append(seg([["compact", "gCompact"], ["expanded", "gExpanded"]], GOPT.mode, v => GOPT.mode = v),
    seg([["all", "fAll"], ["running", "fRunning"], ["failed", "gFailed"], ["done", "fDone"]], GOPT.st, v => GOPT.st = v));
  const q = h("input", "gsearch"); q.type = "search"; q.placeholder = T("search"); q.value = GOPT.q;
  q.oninput = () => { GOPT.q = q.value; box.querySelectorAll(".gsec").forEach(s => s.dataset.fsig = ""); renderGraph(box, true); };
  bar.append(q, btn("btn subtle", GOPT.dir === "lr" ? T("gDirLR") : T("gDirTB"), () => { GOPT.dir = GOPT.dir === "lr" ? "tb" : "lr"; saveGopt(); box.dataset.sig = ""; renderGraph(box); }, T("gDir")),
    btn("btn subtle" + (GOPT.hideOld ? " on" : ""), T("gHideOld"), () => { GOPT.hideOld = !GOPT.hideOld; saveGopt(); box.dataset.sig = ""; renderGraph(box); }),
    btn("btn subtle", T("gReset"), () => { Object.keys(GPOS).forEach(k => delete GPOS[k]); saveGpos(); box.dataset.sig = ""; renderGraph(box); }, T("gResetD")));
  const leg = h("div", "glegend");
  [["running", "st_running"], ["verified", "st_verified"], ["done", "toCheck"], ["failed", "st_failed"], ["rejected", "st_rejected"], ["queued", "st_queued"]].forEach(([k, l]) => leg.appendChild(h("span", "lg s-" + k, T(l))));
  bar.appendChild(leg);
  return bar;
}
// why a job failed, in plain words, and whether it was tried again
function failReason(j) {
  const hp = hopsOf(j), last = hp[hp.length - 1] || {}, txt = [last.note, firstLine(j.summary), j.warning].filter(Boolean).join(' ');
  if (/quota|resource_exhausted|429/i.test(txt) || ocKey(last.outcome) === 'noquota') return T('r_quota');
  if (/no worker|no ai|not available|cooling/i.test(txt)) return T('r_noai');
  if (/time limit|timed out|timeout/i.test(txt) || ocKey(last.outcome) === 'time') return T('r_time');
  if (/test/i.test(txt)) return T('r_tests');
  return cut(firstLine(j.summary) || last.note || '', 70);
}
function retryLine(j) {
  if (!['failed', 'killed', 'rejected'].includes(j.status)) return null;
  const box = h('div', 'gfail'), why = failReason(j); if (why) box.appendChild(h('span', 'why', why));
  const r = jobsAll().find(x => x.retry_of === j.id);
  if (r) { const b = btn('lnk2', '→ ' + T('triedAs', r.name) + ' ' + (r.status === 'verified' ? '✓ ' : '') + stLabel(r.status), e => { e.stopPropagation(); openJob(r.id); }); box.appendChild(b); }
  else box.appendChild(h('span', 'mut', T('notRetried')));
  return box;
}
const retrySig = j => { const r = jobsAll().find(x => x.retry_of === j.id); return r ? r.id + r.status : ''; };
function graphNode(j) { // compact card: header, one slot per AI, helpers, verdict
  const n = h("div", "gnode s-" + j.status);
  n.style.setProperty("--c", wcol(j.worker));
  n.append(h("i", "pin in"), h("i", "pin out"));
  const tick = j.status === "verified" ? "✓ " : j.status === "failed" || j.status === "killed" ? "✕ " : "";
  n.appendChild(h("div", "gh", null, [h("b", "", j.name), h("span", "st " + stCls(j.status), tick + stLabel(j.status))]));
  n.appendChild(h("div", "gsz", tierTxt(j)));
  const hp = hopsOf(j);
  hp.forEach((x, i) => {
    const last = i === hp.length - 1, act = last && j.status === "running", oc = ocKey(x.outcome);
    const a = tms(x.started) || (last ? tms(j.started) : null), z = tms(x.ended) || (last && j.ended ? tms(j.ended) : null);
    const mark = act ? "" : !last ? "✕ " + T("oc_" + oc) : j.status === "killed" ? "⏹" : j.status === "failed" ? "✕" : FINAL.includes(j.status) ? "✓" : "";
    const slot = h("div", "gslot" + (act ? " act" : "") + (!last ? " moved" : ""), null, [h("i", "gchip"), h("span", "gm", [wname(x.worker), x.model || (last ? j.model : ""), last && j.effort ? T("effortW") + " " + j.effort : ""].filter(Boolean).join(" · ")), h("span", "go", (mark ? mark + " " : "") + (a ? fmtT(((z || nowMs()) - a) / 1000) : ""))]);
    slot.firstChild.style.background = wcol(x.worker);
    n.appendChild(slot);
    if (last) { const hl = helperLines(j); if (hl) n.appendChild(hl); }
  });
  if (!hp.length) n.appendChild(h("div", "gslot wait", null, [h("i", "gchip"), h("span", "gm", T("st_queued"))]));
  const v = j.status === "verified" ? T("accBy") : j.status === "rejected" ? T("rejBy") : j.status === "done" ? T("toCheck") : "";
  if (v) n.appendChild(h("div", "gfoot " + stCls(j.status), v));
  const rl = retryLine(j); if (rl) n.appendChild(rl);
  const ik = isoKey(j), cl = checkLine(j);
  if (ik || cl) n.appendChild(h("div", "giso", null, [cl, ik ? h("div", "gisor", null, [isoChip(j), gWarn(j), isoButtons(j)]) : null]));
  n.onclick = () => openJob(j.id);
  return n;
}
function graphGroup(j) { // expanded: the job as a frame with start ● → one task per AI → end ◉ (lead verdict)
  const g = h("div", "ggroup s-" + j.status), row = h("div", "gflow");
  g.appendChild(h("div", "ggh", null, [h("b", "", j.name), h("span", "st " + stCls(j.status), stLabel(j.status)), h("span", "gsz", tierTxt(j))]));
  row.appendChild(h("span", "bstart", null, [h("i"), h("small", "", T("lead"))]));
  const hp = hopsOf(j);
  hp.forEach((x, i) => {
    const last = i === hp.length - 1, oc = ocKey(x.outcome), act = last && j.status === "running";
    row.appendChild(h("span", "bflow", i ? (oc ? "" : "") : ""));
    if (i) { const prevOc = ocKey(hp[i - 1].outcome); row.lastChild.textContent = T("hand_" + (prevOc === "noquota" ? "quota" : prevOc === "time" ? "time" : "other")); row.lastChild.classList.add("lab"); }
    const a = tms(x.started) || (last ? tms(j.started) : null), z = tms(x.ended) || (last && j.ended ? tms(j.ended) : null);
    const task = h("span", "btask" + (act ? " act" : "") + (!last ? " moved" : ""), null, [h("b", "", wname(x.worker)), h("small", "", [x.model || (last ? j.model : ""), last && j.effort ? T("effortW") + " " + j.effort : ""].filter(Boolean).join(" · ")), h("small", "go", (!last ? "✕ " + T("oc_" + oc) : act ? T("st_running") : FINAL.includes(j.status) ? (j.status === "failed" || j.status === "killed" ? "✕" : "✓") : "") + (a ? " · " + fmtT(((z || nowMs()) - a) / 1000) : ""))]);
    task.style.setProperty("--c", wcol(x.worker));
    if (last && (j.helpers || []).length) task.appendChild(h("small", "bhelp", T("helpersX", j.helpers.length)));
    row.appendChild(task);
  });
  if (!hp.length) { row.appendChild(h("span", "bflow")); row.appendChild(h("span", "btask wait", null, [h("b", "", T("st_queued"))])); }
  row.appendChild(h("span", "bflow"));
  const verdict = j.status === "verified" ? T("accBy") : j.status === "rejected" ? T("rejBy") : j.status === "done" ? T("toCheck") : j.status === "running" ? "" : stLabel(j.status);
  row.appendChild(h("span", "bend s-" + j.status, null, [h("i"), h("small", "", verdict || "…")]));
  g.append(h("i", "pin in"), h("i", "pin out"), row);
  const rl = retryLine(j); if (rl) g.appendChild(rl);
  const ik = isoKey(j), cl = checkLine(j);
  if (ik || cl) g.appendChild(h("div", "giso", null, [cl, ik ? h("div", "gisor", null, [isoChip(j), gWarn(j), isoButtons(j)]) : null]));
  g.onclick = () => openJob(j.id);
  return g;
}
function gLayout(st, jobs, sizeOf) { // positions by start time; parallel starts stack; "after"/retry push right
  const lr = GOPT.dir === "lr", pos = {};
  let col = -1, lastT = -1e15, colEnd = {};
  if (GOPT.mode === "expanded") { // one row per job, in start order
    let y = 0; jobs.forEach(j => { const s = sizeOf(j); pos[j.id] = lr ? { x: 260, y } : { x: y, y: 160 }; y += (lr ? s.h : s.w) + 26; }); return pos;
  }
  jobs.forEach(j => {
    const t = tms(j.created || j.started) || 0;
    let c = t - lastT < 60000 ? col : col + 1;
    (j.after || []).concat(j.retry_of ? [j.retry_of] : []).forEach(a => { if (pos[a]) c = Math.max(c, pos[a].c + 1); });
    const r = colEnd[c] || 0; colEnd[c] = r + 1;
    pos[j.id] = { c, r }; col = Math.max(col, c); lastT = t;
  });
  Object.values(pos).forEach(p => { if (lr) { p.x = 270 + p.c * (GW + GGAP); p.y = p.r * (GH + GROW); } else { p.x = p.r * (GW + 30); p.y = 150 + p.c * (GH + 50); } });
  return pos;
}
function renderGraph(box, quick) {
  if (!box.querySelector(".gbar")) { box.textContent = ""; box.appendChild(gToolbar(box)); box.appendChild(h("div", "gsecs")); }
  const tsig = JSON.stringify([LANG, GOPT.mode, GOPT.st, GOPT.dir, GOPT.hideOld]);
  if (box.dataset.sig !== tsig && !quick) { box.dataset.sig = tsig; const old = box.querySelector(".gbar"), nb = gToolbar(box); old.replaceWith(nb); box.querySelector(".gsecs").textContent = ""; Object.keys(GR).forEach(k => delete GR[k]); }
  const secs = box.querySelector(".gsecs"), ss = sessionsAll();
  const ids = S.session ? [S.session] : [...new Set(jobsOf().map(j => j.session || ""))];
  secs.querySelectorAll(".gsec").forEach(s => { if (!ids.includes(s.dataset.id)) s.remove(); });
  if (!ids.length) { if (!secs.firstChild) secs.appendChild(h("div", "empty", null, [h("b", "", T("emptyFlow")), h("span", "", T("emptyFlowHow"))])); return; }
  ids.forEach(id => {
    const ses = ss.find(x => x.id === id), all = jobsOf().filter(j => (j.session || "") === id).sort((a, b) => String(a.created || a.started).localeCompare(String(b.created || b.started)));
    const jobs = gFilter(all), st = GR[id] || (GR[id] = { nodes: {}, view: null });
    let wrap = secs.querySelector('.gsec[data-id="' + CSS.escape(id) + '"]');
    if (!wrap) wrap = buildCanvas(secs, id, ses, st, ids.length === 1);
    wrap.querySelector(".gcount").textContent = T("jobsN", jobs.length) + (jobs.length < all.length ? " / " + all.length : "");
    const world = wrap.querySelector(".gworld"), edges = world.querySelector(".gedges"), lr = GOPT.dir === "lr";
    world.classList.toggle("tb", !lr);
    // lead start node
    if (!st.nodes.__lead) {
      const ln = (ses && ses.lead) || (S.state.lead && S.state.lead.name) || "";
      const L = h("div", "gnode glead", null, [h("i", "pin out"), h("div", "gh", null, [avatar(ln), h("b", "", T("lead") + " · " + wname(ln))]), h("div", "gsz", ses && ses.task ? cut(ses.task, 90) : T("leadSub"))]);
      L.style.setProperty("--c", wcol(ln)); world.appendChild(L); st.nodes.__lead = L;
    }
    const lead = st.nodes.__lead; lead.classList.toggle("s-running", !!(ses && isBusy(ses)));
    // job nodes kept by id; refreshed only when their facts change
    const keep = {};
    jobs.forEach(j => {
      keep[j.id] = 1;
      const k = JSON.stringify([LANG, GOPT.mode, retrySig(j), j.status, j.worker, j.hops, (j.helpers || []).map(x => [x.done, x.text]), j.effort, j.model, j.verify_note, isoSig(j)]);
      let n = st.nodes[j.id];
      if (!n || n._k !== k) {
        const nn = GOPT.mode === "expanded" ? graphGroup(j) : graphNode(j); nn._k = k; nn.dataset.id = j.id;
        if (n) n.replaceWith(nn); else { if (st.ready) nn.classList.add("gin"); world.appendChild(nn); }
        n = st.nodes[j.id] = nn;
        nn.addEventListener("mouseenter", () => { wrap.classList.add("hov"); edges.querySelectorAll('[data-a="' + j.id + '"],[data-b="' + j.id + '"]').forEach(e => e.classList.add("on")); });
        nn.addEventListener("mouseleave", () => { wrap.classList.remove("hov"); edges.querySelectorAll(".on").forEach(e => e.classList.remove("on")); });
      }
      n.classList.toggle("sel", S.selected === j.id);
    });
    Object.keys(st.nodes).forEach(id2 => { if (id2 !== "__lead" && !keep[id2]) { st.nodes[id2].remove(); delete st.nodes[id2]; } });
    const pos = gLayout(st, jobs, j => ({ w: st.nodes[j.id].offsetWidth || GW, h: st.nodes[j.id].offsetHeight || GH }));
    let maxX = 0, maxY = 0;
    const mv = gMoved(id), taken = Object.keys(mv).filter(k => st.nodes[k]).map(k => ({ x: mv[k].x, y: mv[k].y, w: st.nodes[k].offsetWidth || GW, h: st.nodes[k].offsetHeight || GH }));
    const hit = (x, y, w, hh) => taken.some(r => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + hh > r.y);
    jobs.forEach(j => { const n = st.nodes[j.id], p = pos[j.id]; if (!isFinite(p.x)) p.x = 0; if (!isFinite(p.y)) p.y = 0;
      if (mv[j.id]) { p.x = mv[j.id].x; p.y = mv[j.id].y; } else { let g = 0; while (hit(p.x, p.y, n.offsetWidth || GW, n.offsetHeight || GH) && g++ < 40) p.y += GH + GROW; } // never under a moved card
      n.style.left = p.x + "px"; n.style.top = p.y + "px"; });
    if (mv.__lead) { lead.style.left = mv.__lead.x + "px"; lead.style.top = mv.__lead.y + "px"; }
    else { jobs.forEach(j => { const n = st.nodes[j.id]; maxX = Math.max(maxX, n.offsetLeft + n.offsetWidth); maxY = Math.max(maxY, n.offsetTop + n.offsetHeight); });
      if (lr) { lead.style.left = "10px"; lead.style.top = Math.max(0, maxY / 2 - 40) + "px"; } else { lead.style.left = Math.max(0, maxX / 2 - 100) + "px"; lead.style.top = "0px"; } }
    st.redraw = () => {
    maxX = 0; maxY = 0; jobs.forEach(j => { const n = st.nodes[j.id]; maxX = Math.max(maxX, n.offsetLeft + n.offsetWidth); maxY = Math.max(maxY, n.offsetTop + n.offsetHeight); });
    maxX = Math.max(maxX, lead.offsetLeft + lead.offsetWidth); maxY = Math.max(maxY, lead.offsetTop + lead.offsetHeight);
    const Wd = maxX + 40, Ht = maxY + 30;
    world.style.width = Wd + "px"; world.style.height = Ht + "px";
    edges.setAttribute("width", Wd); edges.setAttribute("height", Ht); edges.textContent = "";
    const out = el => lr ? { x: el.offsetLeft + el.offsetWidth, y: el.offsetTop + 24 } : { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight };
    const inn = el => lr ? { x: el.offsetLeft, y: el.offsetTop + 24 } : { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop };
    const edge = (a, b, cls, ia, ib, label) => {
      const p = out(a), q = inn(b), d = lr ? Math.max(40, (q.x - p.x) / 2) : Math.max(30, (q.y - p.y) / 2);
      const path = lr ? `M${p.x} ${p.y}C${p.x + d} ${p.y},${q.x - d} ${q.y},${q.x} ${q.y}` : `M${p.x} ${p.y}C${p.x} ${p.y + d},${q.x} ${q.y - d},${q.x} ${q.y}`;
      const e = sv("path", { d: path, class: "gedge " + cls, "marker-end": "url(#gm-" + (cls.includes("bad") ? "bad" : "n") + ")" }); e.dataset.a = ia; e.dataset.b = ib; edges.appendChild(e);
      if (label) { const t = sv("text", { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - 6, class: "glab " + cls, "text-anchor": "middle" }); t.textContent = label; t.dataset.a = ia; t.dataset.b = ib; edges.appendChild(t); }
    };
    const defs = sv("defs"); defs.innerHTML = '<marker id="gm-n" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1L9 5L0 9z" fill="#8e8e93"/></marker><marker id="gm-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1L9 5L0 9z" fill="#ff6961"/></marker>'; edges.appendChild(defs);
    jobs.forEach(j => {
      const n = st.nodes[j.id], bad = ["failed", "killed"].includes(j.status), stc = (j.status === "running" ? " flow" : "") + (bad ? " bad" : "");
      edge(lead, n, "hand" + stc, "__lead", j.id);
      (j.after || []).forEach(a => { if (st.nodes[a]) edge(st.nodes[a], n, "dep", a, j.id, T("gAfter")); });
      if (j.retry_of && st.nodes[j.retry_of]) edge(st.nodes[j.retry_of], n, "retry", j.retry_of, j.id, T("triedAgain"));
    });
    };
    st.redraw();
    if (!st.view || st.fitAgain) { st.fitAgain = false; fitGraph(st, wrap, jobs); } else { applyView(st, wrap); ensureVisible(st, wrap); }
    st.ready = true;
  });
}
function buildCanvas(secs, id, ses, st, tall) {
  const wrap = h("div", "gsec"); wrap.dataset.id = id;
  const cv = h("div", "gcanvas" + (tall ? " tall" : "")), world = h("div", "gworld"), edges = sv("svg", { class: "gedges" }), mini = h("div", "gmini");
  const zoomBy = f => { const r = cv.getBoundingClientRect(); zoomAt(st, wrap, r.width / 2, r.height / 2, f); };
  const zl = h("span", "gzl");
  const zoom = h("div", "gzoom", null, [btn("pbtn", "−", () => zoomBy(1 / 1.2), T("zoomOut")), zl, btn("pbtn", "+", () => zoomBy(1.2), T("zoomIn")), btn("pbtn", T("zfit"), () => { st.view = null; fitGraph(st, wrap); })]);
  const head = h("div", "jvh", null, [h("i", "sdot"), h("b", "", ses ? sessTitle(ses) : T("tlOther")), h("span", "gcount")]);
  head.querySelector(".sdot").style.background = ses ? wcol(ses.lead) : "var(--mute)";
  world.appendChild(edges); cv.append(world, zoom, mini); wrap.append(head, cv); secs.appendChild(wrap);
  // pan: starts only after 3 px, so a plain click still opens a card; the click after a pan is swallowed
  let drag = null;
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (!cv.clientWidth) return; if (!st.view || st.fitAgain) { st.fitAgain = false; fitGraph(st, wrap); } else ensureVisible(st, wrap); }).observe(cv);
  cv.addEventListener("pointerdown", e => { if (!st.view) return; if (e.button || e.target.closest(".gzoom, .gmini, .lnk2, .isoacts")) return;
    const node = e.target.closest(".gnode, .ggroup"), nid = node ? (node.classList.contains("glead") ? "__lead" : node.dataset.id) : null;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: st.view.x, vy: st.view.y, on: false, node: nid ? node : null, nid, nx: node ? node.offsetLeft : 0, ny: node ? node.offsetTop : 0 }; });
  cv.addEventListener("pointermove", e => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on && Math.hypot(dx, dy) > 3) { drag.on = true; st.dragging = true; try { cv.setPointerCapture(drag.id); } catch (x) {} cv.classList.add(drag.node ? "moving" : "grab"); if (drag.node) drag.node.classList.add("dragging"); }
    if (!drag.on) return;
    if (drag.node) { // move the card; snap to 8 px unless Alt is held; edges follow
      let x = drag.nx + dx / st.view.k, y = drag.ny + dy / st.view.k; if (!e.altKey) { x = Math.round(x / 8) * 8; y = Math.round(y / 8) * 8; }
      drag.node.style.left = x + "px"; drag.node.style.top = y + "px"; drag.mx = x; drag.my = y; if (st.redraw) st.redraw();
    } else { st.view.x = drag.vx + dx; st.view.y = drag.vy + dy; applyView(st, wrap); }
  });
  const end = () => { if (drag && drag.on) { cv._panned = Date.now(); cv.classList.remove("grab", "moving");
      if (drag.node) { drag.node.classList.remove("dragging"); const k = gKey(id); (GPOS[k] = GPOS[k] || {})[drag.nid] = { x: drag.mx, y: drag.my }; saveGpos(); applyView(st, wrap); } }
    drag = null; st.dragging = false; };
  cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
  cv.addEventListener("click", e => { if (cv._panned && Date.now() - cv._panned < 250) { e.stopPropagation(); e.preventDefault(); } }, true);
  cv.addEventListener("wheel", e => { e.preventDefault(); if (!st.view) return; const r = cv.getBoundingClientRect(); zoomAt(st, wrap, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  return wrap;
}
function ensureVisible(st, wrap) { // if no card is on screen (after a resize, filter or bad pan), centre on the content
  const cv = wrap.querySelector(".gcanvas"), v = st.view; if (!v || !cv.clientWidth || st.dragging) return;
  const ns = Object.values(st.nodes).filter(n => n.isConnected && n.offsetWidth); if (!ns.length) return;
  const x0 = Math.min(...ns.map(n => n.offsetLeft)), y0 = Math.min(...ns.map(n => n.offsetTop)), x1 = Math.max(...ns.map(n => n.offsetLeft + n.offsetWidth)), y1 = Math.max(...ns.map(n => n.offsetTop + n.offsetHeight));
  const W = cv.clientWidth, H = cv.clientHeight, sx0 = v.x + x0 * v.k, sx1 = v.x + x1 * v.k, sy0 = v.y + y0 * v.k, sy1 = v.y + y1 * v.k;
  if (sx1 < 40 || sx0 > W - 40 || sy1 < 40 || sy0 > H - 40) { v.x = W / 2 - (x0 + x1) / 2 * v.k; v.y = H / 2 - (y0 + y1) / 2 * v.k; applyView(st, wrap); }
}
function zoomAt(st, wrap, px, py, f) {
  if (!st.view) return;
  const k0 = st.view.k, k = Math.min(2, Math.max(0.25, k0 * f));
  st.view.x = px - (px - st.view.x) * k / k0; st.view.y = py - (py - st.view.y) * k / k0; st.view.k = k; applyView(st, wrap);
}
function fitGraph(st, wrap, jobs) { // never smaller than 0.7: if it does not fit, show the newest / running part
  const cv = wrap.querySelector(".gcanvas"), world = wrap.querySelector(".gworld");
  if (!cv.clientWidth || !cv.clientHeight) { st.fitAgain = true; return; } // hidden or not laid out yet: fit later
  const W = cv.clientWidth, H = cv.clientHeight, ww = parseFloat(world.style.width) || 800, wh = parseFloat(world.style.height) || 400;
  let k = Math.min(1.1, (W - 40) / ww, (H - 40) / wh), x, y;
  if (k >= 0.7) { x = (W - ww * k) / 2; y = (H - wh * k) / 2; }
  else {
    k = 0.7;
    const live = Object.values(st.nodes).filter(n => n.classList.contains("s-running") && !n.classList.contains("glead"));
    const pick = live.length ? live : Object.values(st.nodes).filter(n => !n.classList.contains("glead")).sort((a, b) => (b.offsetLeft + b.offsetTop) - (a.offsetLeft + a.offsetTop)).slice(0, 1);
    const fx = pick.length ? Math.max(...pick.map(n => n.offsetLeft + n.offsetWidth)) : ww, fy = pick.length ? Math.min(...pick.map(n => n.offsetTop)) : 0;
    x = ww * k < W ? (W - ww * k) / 2 : Math.max(W - 30 - ww * k, Math.min(30, W - 30 - fx * k));
    y = wh * k < H ? (H - wh * k) / 2 : Math.max(H - 30 - wh * k, Math.min(30, H / 2 - (fy + 100) * k)); // never leave empty space past the content
  }
  st.view = { k, x, y }; applyView(st, wrap);
}
function applyView(st, wrap) {
  if (!st.view || ![st.view.x, st.view.y, st.view.k].every(isFinite)) { st.view = null; return fitGraph(st, wrap); }
  const v = st.view, world = wrap.querySelector(".gworld"), cv = wrap.querySelector(".gcanvas"), mini = wrap.querySelector(".gmini");
  world.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})`;
  const zl = wrap.querySelector(".gzl"); if (zl) zl.textContent = Math.round(v.k * 100) + "%";
  const ww = parseFloat(world.style.width) || 1, wh = parseFloat(world.style.height) || 1, s = Math.min(170 / ww, 96 / wh);
  const m = sv("svg", { width: Math.max(40, ww * s), height: Math.max(24, wh * s) });
  Object.keys(st.nodes).forEach(id => { const n = st.nodes[id]; if (!n.isConnected) return; const r = sv("rect", { x: n.offsetLeft * s, y: n.offsetTop * s, width: Math.max(3, n.offsetWidth * s), height: Math.max(3, n.offsetHeight * s), rx: 2, class: "mn" }); r.style.fill = n.style.getPropertyValue("--c") || "var(--mute)"; m.appendChild(r); });
  m.appendChild(sv("rect", { x: -v.x / v.k * s, y: -v.y / v.k * s, width: cv.clientWidth / v.k * s, height: cv.clientHeight / v.k * s, class: "mv" }));
  m.onclick = e => { const r = m.getBoundingClientRect(); v.x = cv.clientWidth / 2 - (e.clientX - r.left) / s * v.k; v.y = cv.clientHeight / 2 - (e.clientY - r.top) / s * v.k; applyView(st, wrap); };
  mini.textContent = ""; mini.appendChild(m);
}
function renderTimeline() {
  const root = $("v-timeline");
  if (!TLS.mode) { try { TLS.mode = localStorage.getItem("tb_tlmode") || "g"; } catch (e) { TLS.mode = "g"; } }
  if (!root.querySelector(".tvhead")) {
    root.textContent = "";
    const seg = h("div", "seg tvmode");
    [["g", "graph"], ["j", "listV"], ["c", "chart"]].forEach(([k, l]) => { const b = btn("", T(l), () => { TLS.mode = k; try { localStorage.setItem("tb_tlmode", k); } catch (e) {} renderTimeline(); }); b.dataset.k = k; seg.appendChild(b); });
    root.append(h("div", "tvhead", null, [seg]), h("div", "gv"), h("div", "jv"), h("div", "cv"));
  }
  root.querySelectorAll(".tvmode button").forEach(b => b.classList.toggle("on", b.dataset.k === TLS.mode));
  ["g", "j", "c"].forEach(m => root.classList.toggle("mode-" + m, TLS.mode === m));
  if (TLS.mode === "c") renderChart(); else if (TLS.mode === "j") renderJourneys(root.querySelector(".jv")); else renderGraph(root.querySelector(".gv"));
}
function renderChart() {
  const root = $("v-timeline").querySelector(".cv");
  if (!root.querySelector(".tlbar")) {
    root.textContent = "";
    const seg = h("div", "seg tlzoom");
    [["fit", "zfit"], ["m10", "z10"], ["h1", "z1h"], ["day", "zday"]].forEach(([k, l]) => { const b = btn("", T(l), () => { TLS.zoom = k; TLS.pause = 0; renderTimeline(); }); b.dataset.k = k; seg.appendChild(b); });
    const now = btn("btn tlnow", T("tlNow"), () => { TLS.pause = 0; drawTimeline(true); });
    const wrap = h("div", "tlwrap"), names = h("div", "tlnames"), mini = h("div", "tlmini");
    wrap.append(h("div", "tlaxis"), h("div", "tlbody"));
    wrap.addEventListener("wheel", e => {
      TLS.pause = Date.now() + 10000;
      if (e.ctrlKey) { e.preventDefault(); const o = ["m10", "h1", "fit", "day"], i = o.indexOf(TLS.zoom) + (e.deltaY > 0 ? 1 : -1); if (o[i]) { TLS.zoom = o[i]; renderTimeline(); } }
    }, { passive: false });
    ["pointerdown", "touchstart"].forEach(k => wrap.addEventListener(k, () => { TLS.pause = Date.now() + 10000; }, { passive: true }));
    wrap.addEventListener("scroll", () => { names.scrollTop = wrap.scrollTop; if (!TLS.raf) TLS.raf = requestAnimationFrame(() => { TLS.raf = 0; drawTimeline(false); }); }, { passive: true });
    const pan = e => { const r = mini.getBoundingClientRect(), f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); TLS.pause = Date.now() + 10000; if (TLS.map) wrap.scrollLeft = TLS.map(f) - wrap.clientWidth / 2; };
    mini.addEventListener("pointerdown", e => { pan(e); mini.setPointerCapture(e.pointerId); mini.onpointermove = pan; });
    mini.addEventListener("pointerup", () => { mini.onpointermove = null; });
    root.append(h("div", "tlbar", null, [seg, now]), h("div", "tlbox", null, [names, wrap]), mini);
  }
  root.querySelectorAll(".tlzoom button").forEach(b => { b.classList.toggle("on", b.dataset.k === TLS.zoom); });
  drawTimeline(true);
}
// swimlanes: per chat a header, a thin lead track, then one row per worker; jobs are straight bars, packed so nothing overlaps
function drawTimeline(follow) {
  if (TLS.mode !== "c") return;
  const root = $("v-timeline"), wrap = root.querySelector(".tlwrap"), names = root.querySelector(".tlnames"), mini = root.querySelector(".tlmini");
  if (!wrap || S.tab !== "timeline") return;
  const M = tlModel(), now = M.now, W = Math.max(300, wrap.clientWidth);
  const lastOf = r => Math.max(r.first, ...r.steps.map(s => s.t), ...r.jobs.map(b => b.t1), r.ses && isBusy(r.ses) ? now : 0);
  const rows = M.rows.filter(r => lastOf(r) > now - 86400000 && (r.id || r.jobs.some(b => b.open)));
  const firstAct = rows.length ? Math.min(...rows.map(r => Math.min(...r.steps.map(s => s.t), ...r.jobs.map(b => b.t0), lastOf(r)))) : now - 3600000;
  let span;
  if (TLS.zoom === "fit") span = Math.max(300000, now - firstAct) * 1.08;
  else if (TLS.zoom === "day") span = Math.max(3600000, now - M.dayStart) * 1.04;
  else span = TLZ[TLS.zoom] * 1000;
  const padL = 16, padR = 56, pps = (W - padL - padR) / span;
  const t0 = (TLS.zoom === "fit" ? now - span : Math.min(firstAct - 60000, now - span)) - padL / pps, tEnd = now + padR / pps;
  const total = Math.max(W, Math.min(240000, (tEnd - t0) * pps)), X = t => (t - t0) * pps;
  const HEAD = 36, LEAD = 24, ROW = 28, BAR = 20, GAP = 14;
  const workerOrder = workersAll().map(w => w.id);
  // build sections: segments per worker row, greedy interval packing per worker
  let y = 8;
  const secs = rows.map(r => {
    const segs = [];
    r.jobs.forEach(b => {
      const j = b.j; if (!j.worker && !hopsOf(j).length) return;
      const hp = hopsOf(j);
      const list = hp.length ? hp.map((x, i) => ({ w: x.worker, a: tms(x.started) || (i ? null : b.ts), z: tms(x.ended) || (i === hp.length - 1 ? b.t1 : null), oc: x.outcome })) : [{ w: j.worker, a: b.ts, z: b.t1 }];
      list.forEach((s, i) => { if (!s.a) s.a = i ? list[i - 1].z || b.ts : b.ts; if (!s.z) s.z = list[i + 1] && list[i + 1].a || b.t1; });
      list.forEach((s, i) => segs.push({ b, j, w: s.w, a: s.a, z: Math.max(s.z, s.a), last: i === list.length - 1, first: i === 0, oc: s.oc, idx: i, n: list.length }));
    });
    const ws = [...new Set(segs.map(s => s.w))].sort((a, b) => workerOrder.indexOf(a) - workerOrder.indexOf(b));
    const lanes = {}; // worker -> lane end positions in px
    segs.sort((p, q) => p.a - q.a).forEach(s => {
      const x0 = X(s.a), xe = Math.max(X(s.z), x0 + 26), out = (xe - x0 - 14 - (FINAL.includes(s.j.status) ? 14 : 0)) / 7 < s.j.name.length; // name does not fit inside: put it beside the bar
      const lw = Math.min(s.j.name.length, 28) * 7.2, left = out && xe + 10 + lw > total - 4;
      const x1 = out && !left ? xe + 10 + lw : xe; s.out = out; s.left = left; s.xe = xe; const xs0 = left ? x0 - lw - 10 : x0;
      const L = lanes[s.w] || (lanes[s.w] = []);
      let k = L.findIndex(e => e <= xs0 - 6); if (k < 0) { k = L.length; L.push(0); } L[k] = x1; s.lane = k; s.x0 = x0; s.x1 = xe; s.xl = x1;
    });
    const sec = { r, segs, ws, y, leadY: y + HEAD + LEAD / 2, rowsY: {} };
    let yy = y + HEAD + LEAD;
    sec.lanes = {}; ws.forEach(w => { sec.rowsY[w] = yy; sec.lanes[w] = lanes[w].length; yy += lanes[w].length * ROW; });
    sec.h = yy - y; y = yy + GAP;
    return sec;
  });
  const H = Math.max(wrap.clientHeight - 30, y);
  if (follow && Date.now() > TLS.pause) wrap.scrollLeft = Math.max(0, total - W);
  const vx0 = wrap.scrollLeft - W * 0.5, vx1 = wrap.scrollLeft + W * 1.5, vis = (a, b) => b >= vx0 && a <= vx1;
  const sel = S.selected;
  const svg = sv("svg", { width: total, height: H, class: "tlsvg" + (sel ? " has-sel" : "") });
  const g = cls => { const e = sv("g", { class: cls }); svg.appendChild(e); return e; };
  const grid = g("tgrid"), back = g("tback"), ticks = g("tticks"), bars = g("tbars"), over = g("tover");
  // time grid + sticky axis
  const stepMs = [60000, 120000, 300000, 600000, 900000, 1800000, 3600000, 7200000].find(s => s * pps >= 90) || 7200000;
  const axis = sv("svg", { width: total, height: 30, class: "axsvg" });
  for (let t = Math.ceil(t0 / stepMs) * stepMs; t < tEnd; t += stepMs) {
    const x = X(t); if (!vis(x, x)) continue;
    grid.appendChild(sv("line", { x1: x, x2: x, y1: 0, y2: H, class: "tick" }));
    if (Math.abs(x - X(now)) < 70) continue; // keep the "now" label readable
    const lab = sv("text", { x: x + 5, y: 19, class: "tlab" }); lab.textContent = hhmm(new Date(t).toISOString()); axis.appendChild(lab);
    axis.appendChild(sv("line", { x1: x, x2: x, y1: 24, y2: 30, class: "tick" }));
  }
  const nx = X(now);
  grid.appendChild(sv("line", { x1: nx, x2: nx, y1: 0, y2: H, class: "nowl" }));
  axis.appendChild(sv("circle", { cx: nx, cy: 26, r: 4, class: "nowp" }));
  const nl = sv("text", { x: nx - 6, y: 19, class: "tlab nowt", "text-anchor": "end" }); nl.textContent = T("tlNow"); axis.appendChild(nl);
  const tip = (el, text) => { const t = sv("title"); t.textContent = text; el.appendChild(t); };
  const segEnd = {};
  let count = 0;
  secs.forEach(sec => {
    const r = sec.r, col = wcol(r.lead), ly = sec.leadY;
    back.appendChild(sv("line", { x1: Math.max(X(r.first), 0), x2: Math.min(X(lastOf(r)), total), y1: ly, y2: ly, class: "lhair" }));
    if (r.ses && isBusy(r.ses)) { const p = sv("circle", { cx: X(now), cy: ly, r: 4, class: "lnow" }); p.style.fill = col; back.appendChild(p); }
    r.steps.forEach((s, i) => {
      const x = X(s.t); if (!vis(x, x) || ++count > 400) return;
      const d = sv("circle", { cx: x, cy: ly, r: 3, class: "ldot" }); d.style.fill = col;
      tip(d, hhmm(new Date(s.t).toISOString()) + "  " + plain(s.text) + (s.n > 1 ? " ×" + s.n : ""));
      d.addEventListener("click", () => { S.selected = null; S.step = { row: r.id, i }; renderDrawer(); });
      over.appendChild(d);
    });
    if (secs.indexOf(sec) % 2) back.appendChild(sv("rect", { x: 0, y: sec.y - GAP / 2, width: total, height: sec.h + GAP, class: "zebra" }));
    if (secs.indexOf(sec)) back.appendChild(sv("line", { x1: 0, x2: total, y1: sec.y - GAP / 2, y2: sec.y - GAP / 2, class: "secsep" }));
    back.appendChild(sv("line", { x1: 0, x2: total, y1: ly + LEAD / 2, y2: ly + LEAD / 2, class: "rowsep" }));
    sec.ws.forEach(w => { const n = sec.lanes[w]; for (let k = 1; k <= n; k++) { const yy = sec.rowsY[w] + k * ROW; back.appendChild(sv("line", { x1: 0, x2: total, y1: yy, y2: yy, class: k === n ? "rowsep" : "rowsep2" })); } });
    // race: soft shared background behind sibling bars
    const groups = {}; sec.segs.forEach(s => { if (s.j.group && s.first) (groups[s.j.group] = groups[s.j.group] || []).push(s); });
    Object.values(groups).forEach(gs => { if (gs.length < 2) return;
      const x0 = Math.min(...gs.map(s => s.x0)) - 4, x1 = Math.max(...gs.map(s => s.x1)) + 4, ys = gs.map(s => sec.rowsY[s.w] + s.lane * ROW);
      const rc = sv("rect", { x: x0, y: Math.min(...ys) + 1, width: x1 - x0, height: Math.max(...ys) - Math.min(...ys) + ROW - 2, rx: 8, class: "raceb" }); tip(rc, T("raceTip")); back.appendChild(rc); });
    sec.segs.forEach(s => {
      if (!vis(s.x0, s.x1) || ++count > 400) return;
      const j = s.j, yb = sec.rowsY[s.w] + s.lane * ROW + (ROW - BAR) / 2, wdt = s.x1 - s.x0, on = sel === j.id;
      const gg = sv("g", { class: "bar" + (on ? " sel" : "") + (j.status === "running" && s.last ? " live" : "") });
      gg.addEventListener("click", () => { S.step = null; openJob(j.id); });
      const rc = sv("rect", { x: s.x0, y: yb, width: wdt, height: BAR, rx: 6, class: "brect" }); rc.style.fill = wcol(s.w); gg.appendChild(rc);
      if (j.status === "running" && s.last) gg.appendChild(sv("rect", { x: s.x0, y: yb, width: wdt, height: BAR, rx: 6, class: "sheen" }));
      const icon2 = s.last && FINAL.includes(j.status) ? ({ verified: "✓", done: "•", failed: "✕", rejected: "✕", killed: "■" }[j.status] || "•") : "";
      const room = Math.floor((wdt - 14 - (icon2 ? 14 : 0)) / 7);
      if (s.out) { const left = s.left; const t = sv("text", { x: left ? s.x0 - 6 : s.x1 + 6, y: yb + 15, class: "btext out", "text-anchor": left ? "end" : "start" }); t.textContent = cut(j.name, 28); gg.appendChild(t); }
      else if (room >= 3) { const t = sv("text", { x: s.x0 + 8, y: yb + 15, class: "btext" }); t.textContent = cut(j.name, room); gg.appendChild(t); }
      if (icon2 && wdt >= 22) { const t = sv("text", { x: s.x1 - 9, y: yb + 15, class: "bicon", "text-anchor": "middle" }); t.textContent = icon2; gg.appendChild(t); }
      tip(gg, j.name + (j.model ? " · " + j.model : "") + (j.effort ? " · " + j.effort : "") + " — " + stLabel(j.status) + (s.n > 1 ? " · " + hopsOf(j).map(x => wname(x.worker)).join(" → ") : ""));
      bars.appendChild(gg);
      // delegation: a straight tick from the lead track to where the job began
      if (s.first) { const tk = sv("line", { x1: s.x0 + 0.5, x2: s.x0 + 0.5, y1: ly + 4, y2: yb, class: "dtick" + (on ? " on" : "") }); tk.style.stroke = col; ticks.appendChild(tk); }
      // a hop: small badge at the end and a straight connector to the next row
      if (!s.last) {
        const nx2 = s.x1; const bd = sv("text", { x: nx2 + 4, y: yb + BAR + (ROW - BAR) / 2 + 3, class: "qbadge" }); bd.textContent = s.oc && ocKey(s.oc) === "noquota" ? T("quota") : T("oc_" + ocKey(s.oc)); over.appendChild(bd);
        segEnd[j.id + "|" + s.idx] = { x: nx2, y: yb + BAR / 2 };
      }
      if (!s.first) { const p = segEnd[j.id + "|" + (s.idx - 1)]; if (p) ticks.appendChild(sv("path", { d: `M${p.x} ${p.y}H${Math.max(p.x, s.x0) + 0.5}V${yb + BAR / 2}`, class: "hopc" + (on ? " on" : "") })); }
      segEnd[j.id + "|end"] = { x: s.x1, y: yb + BAR / 2 }; if (s.first) segEnd[j.id + "|start"] = { x: s.x0, y: yb + BAR / 2 };
    });
  });
  // waits-for: only for the selected job, as a straight elbow
  if (sel) { const j = jobById(sel); (j && j.after || []).forEach(a => { const p = segEnd[a + "|end"], q = segEnd[sel + "|start"]; if (p && q) over.appendChild(sv("path", { d: `M${p.x} ${p.y}H${(p.x + q.x) / 2}V${q.y}H${q.x}`, class: "waitl" })); }); }
  const body = wrap.querySelector(".tlbody"), axd = wrap.querySelector(".tlaxis");
  const old = body.querySelector("svg"); if (old) old.replaceWith(svg); else body.appendChild(svg);
  const oa = axd.querySelector("svg"); if (oa) oa.replaceWith(axis); else axd.appendChild(axis);
  if (follow && Date.now() > TLS.pause) { const end = Math.max(0, total - W); if (Math.abs(wrap.scrollLeft - end) > 2) wrap.scrollTo({ left: end, behavior: Math.abs(wrap.scrollLeft - end) > 600 ? "auto" : "smooth" }); }
  // left column: section headers, "Lead", and worker names aligned with their rows
  const nsig = JSON.stringify([LANG, secs.map(s => [s.r.id, s.r.title, s.y, s.ws, s.rowsY, s.r.ses && [s.r.ses.doing, isBusy(s.r.ses), s.r.ses.running]]), H]);
  if (names.dataset.sig !== nsig) {
    names.dataset.sig = nsig; names.textContent = "";
    const inner = h("div", "tlnin"); inner.style.height = H + 30 + "px";
    secs.forEach(sec => {
      const r = sec.r, ses = r.ses, hd = h("div", "tlhead" + (r.id && S.session === r.id ? " on" : "") + (ses && isHidden(ses) ? " dim" : ""));
      hd.style.top = 30 + sec.y + "px"; hd.style.setProperty("--c", wcol(r.lead));
      hd.append(h("div", "tlt", null, [h("i", "sdot" + (ses && isBusy(ses) ? " live" : "")), h("b", "", r.title)]), h("span", "tld", ses && ses.doing ? plain(ses.doing) : T("lead") + " · " + wname(r.lead)));
      hd.onclick = () => r.id && setSession(S.session === r.id ? "" : r.id);
      inner.appendChild(hd);
      const ll = h("div", "tlrow lrow", T("lead")); ll.style.top = 30 + sec.leadY - 9 + "px"; inner.appendChild(ll);
      sec.ws.forEach(w => { const wl = h("div", "tlrow", wname(w)); wl.style.top = 30 + sec.rowsY[w] + (ROW - 18) / 2 + "px"; wl.style.borderBottom = "0"; wl.style.color = wcol(w); inner.appendChild(wl); });
    });
    if (!secs.length) inner.appendChild(h("div", "empty", null, [h("b", "", T("emptyFlow")), h("span", "", T("emptyFlowHow"))]));
    names.appendChild(inner);
  }
  names.scrollTop = wrap.scrollTop;
  // mini-map
  const ms = Math.max(M.dayStart, Math.min(firstAct, now - 3600000) - 1800000), me = now + 600000, mw = Math.max(200, mini.clientWidth - 32 - 380), mx = t => (t - ms) / (me - ms) * mw;
  const msvg = sv("svg", { width: mw, height: 40, class: "mmap" });
  rows.forEach((r, i) => { const yy = 8 + (i + 0.5) * (26 / Math.max(1, rows.length));
    const l = sv("line", { x1: mx(Math.max(ms, r.first)), x2: mx(lastOf(r)), y1: yy, y2: yy, class: "mml" }); l.style.stroke = wcol(r.lead); msvg.appendChild(l);
    r.jobs.forEach(b => { if (b.t1 < ms) return; const q = sv("line", { x1: mx(Math.max(ms, b.ts)), x2: Math.max(mx(Math.max(ms, b.ts)) + 2, mx(b.t1)), y1: yy, y2: yy, class: "mmb" }); q.style.stroke = wcol(b.j.worker); msvg.appendChild(q); }); });
  const vt0 = t0 + wrap.scrollLeft / pps, vt1 = vt0 + W / pps;
  msvg.appendChild(sv("rect", { x: mx(Math.max(ms, vt0)), y: 2, width: Math.max(6, mx(Math.min(me, vt1)) - mx(Math.max(ms, vt0))), height: 36, rx: 6, class: "mwin" }));
  const om = mini.querySelector("svg"); if (om) om.replaceWith(msvg); else mini.appendChild(msvg);
  TLS.map = f => X(ms + f * (me - ms));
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
  const sig = JSON.stringify([LANG, S.session, S.project, f, jobsOf().map(j => [j.id, j.status, j.worker, (j.hops || []).length, isoSig(j)])]);
  if (S.sig.history === sig) return;
  S.sig.history = sig; root.textContent = "";
  { const js = jobsOf(), td = js.filter(j => isToday(j.created || j.started)), fin = js.filter(j => FINAL.includes(j.status)), good = fin.filter(j => j.status === "verified" || j.status === "done").length;
    const tk = js.reduce((a, j) => a + ((j.tokens || {}).total || 0), 0), cell = (n, l) => h("div", "hs", null, [h("b", "", n), h("span", "", l)]);
    root.appendChild(h("div", "hstrip", null, [cell(String(td.length), T("runsToday")), cell(fin.length ? Math.round(good / fin.length * 100) + "%" : "\u2013", T("success")), cell(fmtN(tk), T("offloaded"))])); }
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
    const tr = h("tr", j.id === S.selected ? "sel" : "", null, [h("td", "stc", null, [h("span", "st " + stCls(j.status), stLabel(j.status)), isoChip(j)]), h("td", "jn", null, [h("b", "", j.name), h("span", "", j.project || "")]), who, sz,
      h("td", "opt", j.started ? fmtT(elapsed(j)) : "—"), h("td", "when", ago(j.created || j.started)), h("td", "wide sum", null, [h("span", "", cut(j.summary || "", 90)), checkLine(j)])]);
    tr.onclick = () => openJob(j.id); tr.title = [modelLine(j), helpersText(j)].filter(Boolean).join("\n");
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
  if (!j || S.tab === "settings") { box.className = ""; box.textContent = ""; box.dataset.sig = ""; return; }
  const D = S.dlog[j.id] || {}, sig = JSON.stringify([LANG, j, S.settings?.chats?.[j.session], S.reject[j.id], D.at, retrySig(j), j.status === "running" && S.feeds[j.id] ? S.feeds[j.id].childNodes.length : 0]);
  if (box.dataset.sig === sig && box.className === "open") return;
  const sc = box.scrollTop;
  box.dataset.sig = sig; box.className = "open"; box.textContent = "";
  const x = btn("x", "×", () => { S.selected = null; S.sig = {}; render(); }, T("close"));
  box.appendChild(h("div", "dh", null, [h("div", "", null, [h("div", "dchips", null, [h("span", "st " + stCls(j.status), stLabel(j.status)), isoChip(j)]), h("h3", "", j.name)]), x]));
  box.appendChild(h("p", "sum", j.summary || T("noSummary")));
  if (j.assessment) box.appendChild(workloadSummary(j));
  { const ib = isoBar(j); if (ib) box.appendChild(ib); const cl = checkLine(j, true); if (cl) box.appendChild(cl); }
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
  if ((j.helpers || []).length) sec(T("helpersT"), helperLines(j));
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

// ---------- settings view ----------
const saveTimers = {}, workerDrafts = {};
async function saveSettings(body, key, revision = S.settings.revision) {
  if (S.settings.optimizer) return updateSettings(body, key, null, revision);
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
  const chatSig = (S.state.sessions || []).map(r => [r.id, r.title, r.project, r.lead]);
  const sig = JSON.stringify([LANG, st, S.session, chatSig, workerDrafts, S.state.metrics, S.saveMsg, workersAll().map(w => [w.id, w.missing_flags])]); if (S.sig.settings === sig) return; S.sig.settings = sig;
  root.textContent = "";
  if (!st) { root.appendChild(h("div", "empty", null, [h("b", "", T("noSettings"))])); return; }
  if (st.optimizer) {
    renderChatSettings(root, st);
    renderOptimizer(root, st);
  }
  const previousSections = root.childElementCount;
  { // auto-delegate: the lead's self-contained helper jobs go to the worker AIs
    const on = !!st.auto_delegate, sw = btn("switch" + (on ? " on" : ""), null, () => { saveSettings({ auto_delegate: !on }, "auto"); }, T("autoDel"));
    sw.setAttribute("role", "switch"); sw.setAttribute("aria-checked", on ? "true" : "false"); sw.appendChild(h("i"));
    const card = h("div", "card autodel", null, [h("div", "", null, [h("b", "", T("autoDel")), h("p", "", T("autoDelD"))]), sw]);
    root.appendChild(card);
    const am = S.saveMsg.auto; if (am) root.appendChild(h("div", "save" + (am.ok ? " ok" : " err"), am.t));
  }
  if (st.new_chats) { // new chats: may every chat delegate, or only the chats turned on one by one
    const on = st.new_chats !== "off", sw = btn("switch" + (on ? " on" : ""), null, () => { saveSettings({ new_chats: on ? "off" : "on" }, "newChats"); }, T("newChats"));
    sw.setAttribute("role", "switch"); sw.setAttribute("aria-checked", on ? "true" : "false"); sw.appendChild(h("i"));
    root.appendChild(h("div", "card autodel", null, [h("div", "", null, [h("b", "", T("newChats")), h("p", "", T("newChatsD"))]), sw]));
    const nm = S.saveMsg.newChats; if (nm) root.appendChild(h("div", "save" + (nm.ok ? " ok" : " err"), nm.t));
  }
  root.appendChild(h("h2", "", T("speed")));
  const cards = h("div", "speeds");
  [["fast", "speedFast", "speedFastD"], ["normal", "speedNormal", "speedNormalD"], ["auto", "speedAuto", "speedAutoD"]].forEach(([k, a, b]) => {
    const c = btn("card speed" + (st.speed === k ? " on" : ""), null, () => { saveSettings({ speed: k }, "speed"); });
    c.append(h("i", "radio"), h("b", "", T(a)), h("span", "", T(b))); cards.appendChild(c);
  });
  root.appendChild(cards);
  const sm = S.saveMsg.speed; if (sm) root.appendChild(h("div", "save" + (sm.ok ? " ok" : " err"), sm.t));
  root.appendChild(h("h2", "", T("perWorker")));
  const rows = h("div", "card wrows");
  workersAll().forEach(wk => {
    const mf = (wk.missing_flags || []).filter(Boolean), flagWarn = mf.length ? h("div", "flagwarn", T("missingFlagsWarn", mf.join(", "))) : null;
    const saved = (st.workers || {})[wk.id]; if (!saved) { if (flagWarn) rows.appendChild(h("div", "wrow", null, [h("div", "wn", null, [avatar(wk.id, true), h("b", "", wk.label || wk.id)]), flagWarn])); return; }
    const draft = workerDrafts[wk.id];
    const cfg = { ...(draft && draft.revision === st.revision ? draft.cfg : saved) };
    const push = () => {
      clearTimeout(saveTimers[wk.id]);
      workerDrafts[wk.id] = {revision:st.revision, cfg};
      render();
      saveTimers[wk.id] = setTimeout(() => {
        delete workerDrafts[wk.id];
        saveSettings({ worker: wk.id, subagents: cfg.subagents, max_subagents: cfg.max_subagents, max_parallel: cfg.max_parallel }, wk.id, st.revision);
      }, 400);
    };
    const seg = h("div", "seg");
    ["off", "auto", "on"].forEach(m => seg.appendChild(btn(cfg.subagents === m ? "on" : "", T("sub_" + m), () => { cfg.subagents = m; if (m === "off") cfg.max_subagents = 0; else if (!cfg.max_subagents) cfg.max_subagents = 3; push(); })));
    const stepper = (val, min, max, set, disabled) => {
      const m = btn("", "−", () => { set(val - 1); push(); }), p = btn("", "+", () => { set(val + 1); push(); });
      m.disabled = disabled || val <= min; p.disabled = disabled || val >= max;
      return h("div", "step" + (disabled ? " dis" : ""), null, [m, h("span", "", String(val)), p]);
    };
    const row = h("div", "wrow", null, [h("div", "wn", null, [avatar(wk.id, true), h("b", "", wk.label || wk.id)]),
      h("div", "fld", null, [h("span", "lbl", T("subagents")), seg]),
      h("div", "fld", null, [h("span", "lbl", T("maxSub")), stepper(cfg.max_subagents, 0, 16, v => { cfg.max_subagents = v; }, cfg.subagents === "off")]),
      h("div", "fld", null, [h("span", "lbl", T("maxPar")), stepper(cfg.max_parallel, 1, 20, v => { cfg.max_parallel = v; }, false)]),
      h("div", "fld react", null, [h("span", "lbl", T("account")), btn("btn subtle", T("reactivate"), () => reactivate(wk.id), T("reactD")), h("span", "mut", T("reactD"))])]);
    const m = S.saveMsg[wk.id]; if (m) row.appendChild(h("span", "save" + (m.ok ? " ok" : " err"), m.t));
    if (flagWarn) row.appendChild(flagWarn);
    rows.appendChild(row);
  });
  root.appendChild(rows);
  root.appendChild(h("p", "note", T("settingsNote")));
  if (st.pending) Array.from(root.children).slice(previousSections).forEach(el => {
    el.querySelectorAll("button:not(.react button)").forEach(b => { b.disabled = true; });
  });
}

// ---------- main render ----------
// one filter for every view: hidden chats drop out of sessions, jobs, events and counts (eye on = keep them)
function applyHidden(d) {
  if (!d || !Array.isArray(d.sessions)) return d;
  const hid = new Set(d.sessions.filter(x => isHidden(x)).map(x => x.id));
  if (S.showHidden || !hid.size) return d;
  const jobs = (d.jobs || []).filter(j => !hid.has(j.session)), keep = new Set(jobs.map(j => j.id));
  const gone = (d.jobs || []).length - jobs.length;
  return Object.assign({}, d, { sessions: d.sessions.filter(x => !hid.has(x.id)), jobs,
    events: (d.events || []).filter(e => !hid.has(e.session) && (!e.job || keep.has(e.job) || !(d.jobs || []).some(j => j.id === e.job))),
    totals: Object.assign({}, d.totals, { jobs: d.totals && d.totals.jobs != null ? d.totals.jobs - gone : jobs.length }) });
}
function render() {
  if (S.raw) S.state = applyHidden(S.raw);
  if (!S.state) return;
  renderChrome(); renderSide();
  if (editing()) return; // never rebuild under a focused input
  if (S.tab === "flow") renderFlow();
  else if (S.tab === "timeline") renderTimeline();
  else if (S.tab === "history") renderHistory();
  else renderSettings();
  renderDrawer();
  document.querySelectorAll(".view.on .trackwrap").forEach(w => w._follow && w._follow());
}

// ---------- self-test (?demo=1&selftest=1): render every tab in both languages; the result goes to the title ----------
async function selfTest() {
  const errs = [], wait = ms => new Promise(r => setTimeout(r, ms));
  addEventListener("error", e => errs.push(e.message || "error"));
  addEventListener("unhandledrejection", e => errs.push(String(e.reason)));
  const need = (ok, what) => { if (!ok) throw new Error(what); };
  const q = sel => document.querySelector(sel), qa = sel => document.querySelectorAll(sel);
  try {
    S.session = ""; S.project = ""; S.showHidden = true; GOPT.st = "all"; GOPT.hideOld = false; GOPT.mode = "compact"; TLS.mode = "g";
    const keys = ["iso_applied", "iso_waiting", "iso_conflict", "iso_reverted", "iso_nothing", "iso_discarded", "iso_none", "isoNoneTip", "isoConflictHint", "apply", "applyRetry", "discard", "revert",
      "confirmApplyT", "confirmApplyOutside", "confirmApplyConflict", "confirmRevertT", "confirmDiscardT", "appliedToast", "revertedToast", "discardedToast", "actionFail",
      "checkPassed", "checkFailed", "fixedOnRetry", "checkTail", "outsideEditsWarn", "readonlyWroteWarn", "claudeBudget", "missingFlagsWarn"];
    keys.forEach(k => need(I18N.en[k] && I18N.tr[k], "missing text " + k));
    await poll();
    for (const lang of ["tr", "en"]) {
      setLang(lang); S.sig = {}; $("side").dataset.sig = ""; $("drawer").dataset.sig = "";
      for (const tab of TABS) {
        setTab(tab); await wait(30);
        need($("v-" + tab).classList.contains("on") && $("v-" + tab).childNodes.length, lang + ": tab " + tab + " is empty");
      }
    }
    setTab("flow"); await wait(30);
    const bud = q("#v-flow .budget"); need(bud && bud.textContent.includes("1.2M / 2M") && q("#v-flow .budget .bbar i"), "budget line");
    need(q("#v-flow .tray .iso"), "Done list chip");
    setTab("timeline"); await wait(60);
    need(q("#v-timeline .giso .iso"), "graph card chip");
    need(q('#v-timeline .giso .isoacts'), "graph card Apply");
    setTab("history"); await wait(30);
    ["applied", "waiting", "conflict", "nothing", "none"].forEach(k => need(q('#v-history .iso[data-iso="' + k + '"]'), "History chip " + k));
    need(q('#v-history .iso[data-iso="none"]').title === T("isoNoneTip"), "No isolation tooltip");
    need(q("#v-history .chkline.ok") && q("#v-history .chkline.bad") && q("#v-history .chkline .fix"), "History check lines");
    setTab("settings"); await wait(30);
    need(q("#v-settings .flagwarn") && q("#v-settings .flagwarn").textContent.includes("--safe-mode"), "missing flags warning");
    setTab("history");
    const drawer = id => { openJob(id); $("drawer").dataset.sig = ""; renderDrawer(); return $("drawer"); };
    let d = drawer("f7");
    need(d.querySelector(".dchips .iso.ok") && d.querySelector(".chkbox .fix") && d.querySelectorAll(".chkbox .chktail pre").length === 2, "drawer check + fixed on retry");
    need([...d.querySelectorAll(".isoacts button")].map(b => b.textContent).join() === T("revert"), "drawer Revert");
    d = drawer("f1");
    need(d.querySelector(".isowarn") && d.querySelector(".isowarn").textContent.includes("src/net.cs, build/config.json"), "outside edits warning");
    need([...d.querySelectorAll(".isoacts button")].map(b => b.textContent).join() === [T("apply"), T("discard")].join(), "drawer Apply + Discard");
    d.querySelector(".isoacts button").click(); need(q("#pop"), "confirm popover"); q("#pop .btn.primary").click(); need(!q("#pop"), "popover closes");
    await wait(30); need(jobById("f1").isolation.state === "applied" && q("#toast") && q("#toast").textContent === T("appliedToast"), "apply + toast");
    d = drawer("f6");
    need(d.querySelector(".isohint") && [...d.querySelectorAll(".isoacts button")].map(b => b.textContent).join() === T("applyRetry"), "conflict hint + Apply retry");
    await isoAct(jobById("f6"), "apply"); need(q("#toast").textContent.startsWith(T("actionFail", "").trim().slice(0, 5)), "failed apply toast");
    d = drawer("f3"); need(d.querySelector(".isowarn") && d.querySelector(".isowarn").textContent === T("readonlyWroteWarn"), "read-only warning");
    await isoAct(jobById("f3"), "discard"); need(jobById("f3").isolation.state === "discarded" && jobById("f3").status === "rejected", "discard");
    await isoAct(jobById("f2"), "revert"); need(jobById("f2").isolation.state === "reverted", "revert");
    d = drawer("f2"); need(d.querySelector('.iso[data-iso="reverted"]'), "reverted chip");
    S.selected = null; render();
    need(!errs.length, "page error: " + errs[0]);
    document.title = "SELFTEST OK";
  } catch (e) { document.title = "SELFTEST FAIL: " + (e && e.message || e); }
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
  try { S.sortRecent = localStorage.getItem("tb_sortrecent") === "1"; S.flat = localStorage.getItem("tb_flat") === "1"; S.showHidden = localStorage.getItem("tb_showhid") === "1"; S.session = localStorage.getItem("tb_session") || ""; S.side = localStorage.getItem("tb_side") !== "0"; } catch (e) {}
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
  if (S.demo && q.get("selftest") === "1") { selfTest(); return; }
  pollLoop();
  setInterval(tick, 1000);
})();
