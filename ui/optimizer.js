"use strict";
// UI only. The server re-evaluates risk under the admission lock on every write.
function language(tr, en) { return LANG === "tr" ? tr : en; }

function optimizerLabels() {
  const l = language;
  return {
    chat: [l("Seçili sohbet", "Selected chat")],
    enabled: [l("Akıllı yönetim", "Adaptive engine"), l("Otomatik görevlerin modüllerini birlikte açar veya kapatır. Elle seçilen seviyeler korunur.", "Master switch for auto jobs. Manual tiers stay unchanged.")],
    routing: [l("İş yüküne göre model", "Workload routing"), l("Dosya kapsamı, risk, bağımlılıklar ve doğrulama yöntemini değerlendirir.", "Scores scope, risk, dependencies and verification.")],
    compact: [l("Kısa görev devri", "Compact handoff"), l("Tekrarlanan günlükleri ayıklar. İlk görev metni ve kontroller korunur.", "Deduplicates logs without removing the brief or checks.")],
    helpers: [l("Yardımcı ajan sınırı", "Adaptive helper cap"), l("Hafif işte yardımcı kullanmaz. Orta işte en çok bir, ağır işte en çok üç yardımcı önerir. Mevcut sınırları yükseltmez.", "No helpers on light tasks. Caps medium at one and heavy at three, respecting lower limits.")],
    roles: [l("Göreve özel roller", "Specialist roles"), l("İş türüne göre kısa uzman talimatı ekler. Ek ajan başlatmaz.", "Adds a role based on task type without starting more workers.")],
    escalate: [l("Seviye yükseltme", "Escalation"), l("Kontrol başarısızsa sonraki denemede daha güçlü bir seviye arar. Kota tüketimi artabilir.", "Can raise the tier after a failed check. May use more quota.")],
    duplicates: [l("Tekrarlanan görevleri engelle", "Block duplicates"), l("Aynı oturumdaki eş zamanlı, aynı salt okunur analizleri durdurur.", "Blocks concurrent identical read-only analysis in one session.")],
    learning: [l("Geçmişten seçim", "History-based selection"), l("Yeterli kanıt varsa aynı seviyede daha az token kullanan modeli öne alır.", "Prefers lower token use within a tier when supported by verified history.")],
    profile: [l("Profil", "Profile")], projects: [l("Proje profili", "Project profile")],
    workers: [l("Ajan sınırları", "Worker limits")], speed: [T("speed")], auto_delegate: [T("autoDel")], new_chats: [T("newChats")],
    daily_target: [l("Günlük token uyarısı", "Daily token alert")]
  };
}

function changeNames(keys) {
  const labels = optimizerLabels();
  return keys.map(k => (labels[k] || [k])[0]).join(", ");
}

function riskSheet(ids, changes, defer, force) {
  const l = language;
  const notice = changes.includes("chat") ? l("Yalnızca seçili sohbetin yeni görevleri etkilenir.", "Only new jobs for the selected chat change.") : l("Mevcut işler kendi ayarlarıyla sürer. Yeni görevler farklı kaynak sınırları ve modeller kullanabilir.",
                   "Current jobs keep their settings. New jobs may use different models and resource limits.");
  const names = ids.slice(0, 4).map(id => {
    const j = (S.state.jobs || []).find(x => x.id === id);
    return j ? cut(j.name, 32) : id;
  }).join(", ");
  const title = l("Etkilenen işler", "Affected jobs") + " (" + ids.length + ")";
  const rows = [];
  if (defer) rows.push([l("Bitince uygula · Önerilen", "Apply after completion · Recommended"), changeNames(changes), defer, l("Sıraya al", "Queue")]);
  rows.push([l("Yeni işler için zorla uygula", "Force for new jobs"), notice, force, l("Uygula", "Apply")]);
  sheet(title + " · " + names, rows);
  const first = $("sheet").querySelector(".sheetrow button");
  if (defer && first) { first.className = "btn"; first.focus(); }
}

async function updateSettings(body, key, action, revision) {
  const l = language;
  const send = (op, confirm = false) => api("POST", "/api/settings", { ...body, action: op, revision, confirm });
  try {
    if (!action) {
      const preview = await send("preview");
      const risk = preview.risk;
      if (risk && risk.ids.length) {
        S.settings = S.state.settings = { ...preview };
        S.sig.settings = "";
        delete S.settings.risk;
        render();
        return riskSheet(risk.ids, risk.changes,
          () => updateSettings(body, key, "defer", revision),
          () => updateSettings(body, key, "force", revision));
      }
    }
    const st = await send(action || "defer", !!action);
    S.settings = S.state.settings = st;
    S.saveMsg[key] = { ok: true, t: st.pending ? l("Sıraya alındı", "Queued") : T("saved") };
    setTimeout(() => { if (S.saveMsg[key] && S.saveMsg[key].ok) { delete S.saveMsg[key]; render(); } }, 2300);
  } catch (e) {
    S.saveMsg[key] = { t: l("Ayar değişmedi. Güncel durumu kontrol edip tekrar dene.", "Settings unchanged. Refresh and retry.") };
    S.sig.settings = "";
    poll();
  }
  render();
}

function chatMode(st, sid) {
  return st.chats && Object.prototype.hasOwnProperty.call(st.chats, sid)
    ? st.chats[sid] : {enabled:true, profile:"inherit", revision:0};
}

async function updateChat(row, chat, patch, action) {
  const send = op => api("POST", "/api/chat", { ...patch, session:row.id, revision:chat.revision, action:op,
    confirm:["activate","cancel","force"].includes(op) });
  const l = language;
  try {
    if (!action) {
      const preview = await send("preview");
      if (!preview.risk) return;
      if (preview.risk.ids.length) {
        return riskSheet(preview.risk.ids, ["chat"],
          () => updateChat(row, chat, patch, "defer"), () => updateChat(row, chat, patch, "force"));
      }
    }
    const result = await send(action || "defer");
    toast(result.pending ? l("Sohbet ayarı sıraya alındı", "Chat change queued") : T("saved"));
  } catch {
    toast(l("Sohbet ayarı değişmedi. Güncel durumu kontrol et.", "Chat setting unchanged. Check the latest state."));
  } finally {
    poll();
  }
}

function renderChatSettings(root, st) {
  const l = language, sessions = S.state.sessions || [];
  const panel = h("div", "card chatControl");
  const row = sessions.find(item => item.id === S.session);
  const picker = h("select", "chatPicker");
  picker.setAttribute("aria-label", l("Sohbet seç", "Choose chat"));
  const option = (key, title) => { const el = h("option", "", title); el.value = key; return el; };
  picker.appendChild(option("", l("Sohbet seç…", "Choose chat…")));
  sessions.filter(r => r.id !== "unknown").forEach(r => picker.appendChild(option(r.id,
    [r.title || r.project, r.lead, r.id.slice(-8)].filter(Boolean).join(" · "))));
  picker.value = row ? row.id : "";
  picker.onchange = () => { picker.blur(); setSession(picker.value); };
  root.appendChild(h("h2", "", l("Sohbet ayarları", "Chat settings")));
  panel.appendChild(picker);
  root.appendChild(panel);
  if (!row || row.id === "unknown") return;
  const chat = chatMode(st, row.id), pending = chat.pending;
  const toggle = btn("switch" + (chat.enabled ? " on" : ""), null,
    () => updateChat(row, chat, {enabled:!chat.enabled}), l("Görev dağıtımı", "Delegation"));
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-checked", String(chat.enabled));
  toggle.setAttribute("aria-label", toggle.title);
  toggle.appendChild(h("i"));
  toggle.disabled = !!pending;
  const label = row.scope === "window" ? l("Ortak pencere ve klasör", "Shared window and folder") : l("Yalnızca bu sohbet", "Only this chat");
  panel.appendChild(h("div", "optRow", null, [h("div", "", null, [h("b", "", label),
    h("p", "", chat.enabled ? l("Yeni görevler kabul edilir.", "New jobs allowed.") :
      l("Yeni görevler duraklatıldı. Mevcut işler devam eder.", "New jobs paused. Existing jobs continue."))]), toggle]));
  const profiles = {inherit:l("Genel veya proje", "Inherit"), economy:l("Ekonomik", "Economy"),
    balanced:l("Dengeli", "Balanced"), quality:l("Kalite", "Quality")};
  const select = h("select", "optLimit");
  select.setAttribute("aria-label", l("Sohbet profili", "Chat profile"));
  Object.entries(profiles).forEach(([key, value]) => select.appendChild(option(key, value)));
  select.value = chat.profile;
  select.disabled = !!pending || !chat.enabled || !st.optimizer.enabled || !st.optimizer.routing;
  select.onchange = () => {
    const profile = select.value;
    select.value = chat.profile; select.blur();
    updateChat(row, chat, {profile});
  };
  panel.appendChild(h("div", "optRow", null, [h("b", "", l("Otomatik görev profili", "Auto job profile")), select]));
  if (pending) {
    const ids = pending.remaining || pending.ids;
    const target = pending.target.enabled ? profiles[pending.target.profile] : l("Kapalı", "Off");
    panel.appendChild(h("div", "optWarn", null, [h("b", "", l("Bekliyor", "Pending") + " · " + target),
      h("p", "", ids.join(", ")), btn("btn", T("cancel"), () => updateChat(row, chat, {}, "cancel")),
      btn("btn subtle", l("Zorla uygula…", "Force apply…"), () => riskSheet(ids, ["chat"], null,
        () => updateChat(row, chat, {}, "activate")))]));
  }
}

function renderOptimizer(root, st) {
  const l = language, o = st.optimizer, labels = optimizerLabels(), pending = st.pending;
  const set = patch => updateSettings({ optimizer: patch }, "optimizer", null, st.revision);
  const title = h("div", "optTitle", null, [h("h2", "", l("Genel görev ayarları", "Global task settings")), h("b", "mut", "v" + st.version)]);
  if (st.rollback && !pending) title.appendChild(btn("btn subtle", l("Önceki ayara dön", "Restore previous"), () =>
    updateSettings({ rollback: true }, "optimizer", null, st.revision)));
  root.appendChild(title);
  if (pending) {
    const box = h("div", "card optWarn", null, [
      h("b", "", l("İşlerin bitmesi bekleniyor", "Waiting for jobs") + " · " + changeNames(pending.changes)),
      h("p", "", (pending.remaining || pending.ids).join(", ")),
      btn("btn", l("Beklemeyi iptal et", "Cancel pending"), () => updateSettings({}, "optimizer", "cancel", st.revision)),
      btn("btn subtle", l("Zorla uygula…", "Force apply…"), () => riskSheet(pending.remaining || pending.ids, pending.changes, null,
        () => updateSettings({}, "optimizer", "activate", st.revision)))
    ]);
    root.appendChild(box);
  }
  const msg = S.saveMsg.optimizer;
  if (msg) root.appendChild(h("div", "save " + (msg.ok ? "ok" : "err"), msg.t));
  const section = h("fieldset", "optSection");
  section.disabled = !!pending;
  const row = (key, control) => h("div", "optRow", null, [
    h("div", "", null, [h("b", "", labels[key][0]), h("p", "", labels[key][1])]), control]);
  const toggle = key => {
    const sw = btn("switch" + (o[key] ? " on" : ""), null, () => set({ [key]: !o[key] }), labels[key][0]);
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", labels[key][0]);
    sw.setAttribute("aria-checked", String(o[key]));
    sw.disabled = key !== "enabled" && !o.enabled;
    sw.appendChild(h("i"));
    return row(key, sw);
  };
  section.appendChild(h("div", "card", null, [toggle("enabled")]));
  section.appendChild(h("p", "note", l("Profil ve modüller --tier auto ile çalışır. Testler ve kota sınırları her profilde korunur.",
    "Profiles and modules apply to --tier auto. Checks and quota limits remain in effect.")));
  const profiles = h("div", "speeds");
  [
    ["economy", l("Ekonomik", "Economy"), l("Dar kapsamlı ve doğrulanabilir düzenlemelerde hafif model.", "Light for bounded, checkable edits.")],
    ["balanced", l("Dengeli", "Balanced"), l("Belirsiz işlerde orta, yüksek riskte ağır.", "Medium when uncertain, heavy for high risk.")],
    ["quality", l("Kalite", "Quality"), l("Karmaşık işlerde güçlü modele daha erken geçer.", "Earlier escalation for complex tasks.")]
  ].forEach(([key, label, detail]) => {
    const c = btn("card speed" + (o.profile === key ? " on" : ""), null, () => set({ profile: key }));
    c.disabled = !o.enabled || !o.routing;
    c.setAttribute("aria-pressed", String(o.profile === key));
    c.append(h("i", "radio"), h("b", "", label), h("span", "", detail));
    profiles.appendChild(c);
  });
  section.appendChild(profiles);
  const projects = new Set(Object.keys(o.projects));
  const directoryKey = path => /^[A-Za-z]:[\\/]/.test(path) ? path.replaceAll("/", "\\").toLowerCase() : path;
  (S.state.jobs || []).forEach(j => { if (j.workdir) projects.add(directoryKey(j.workdir)); });
  if (projects.size) {
    const details = h("details", "card optProjects");
    details.appendChild(h("summary", "", l("Projeye göre profil", "Project overrides")));
    [...projects].sort().forEach(path => {
      const select = h("select", "optLimit");
      select.setAttribute("aria-label", path);
      [["", l("Genel", "Inherit")], ["economy", l("Ekonomik", "Economy")], ["balanced", l("Dengeli", "Balanced")],
       ["quality", l("Kalite", "Quality")]].forEach(([value, label]) => {
        const option = h("option", "", label); option.value = value; select.appendChild(option);
      });
      select.value = o.projects[path] || "";
      select.disabled = !o.enabled || !o.routing;
      select.onchange = () => {
        const next = { ...o.projects };
        if (select.value) next[path] = select.value; else delete next[path];
        select.blur();
        set({ projects: next });
      };
      details.appendChild(h("div", "optRow", null, [h("span", "", path), select]));
    });
    section.appendChild(details);
  }
  section.appendChild(h("div", "card", null, Object.keys(o).filter(k => k !== "enabled" && typeof o[k] === "boolean").map(toggle)));
  const target = h("input", "optLimit");
  target.type = "number"; target.min = 0; target.max = 1e12; target.value = o.daily_target;
  target.setAttribute("aria-label", labels.daily_target[0]);
  target.onchange = () => { if (target.checkValidity()) { target.blur(); set({ daily_target: Number(target.value) }); } };
  labels.daily_target.push(l("0 kapatır. Uyarı görevleri durdurmaz.", "0 disables the alert. Jobs are never interrupted."));
  section.appendChild(h("div", "card", null, [row("daily_target", target)]));
  root.appendChild(section);
  const m = S.state.metrics;
  if (!m) return;
  const report = h("div", "card optReport");
  report.appendChild(h("b", "", l("Görünen tamamlanmış işler", "Visible finished jobs") + " · " + m.jobs));
  const grid = h("div", "optGrid");
  [[m.total, l("Bildirilen token", "Reported tokens")], [m.cached, l("Önbellekten okunan", "Cache reads")],
   [m.retry_tokens, l("Ek deneme tokenları", "Retry tokens")], [m.verified, l("Doğrulanan", "Verified")],
   [m.missing, l("Ölçülmeyen deneme", "Unmetered attempts")], [m.duplicates, l("Engellenen tekrar", "Duplicates blocked")]]
    .forEach(([v, label]) => grid.appendChild(h("div", "", null, [h("b", "", v.toLocaleString(LANG)), h("span", "", label)])));
  report.appendChild(grid);
  report.appendChild(h("p", "note", l("Son 200 kayıttaki görünür işler. Lider tüketimi hariç. Eksik ölçümler tasarruf sayılmaz.",
    "Visible jobs in the latest 200 records. Excludes lead usage. Missing data is not counted as savings.")));
  if (o.daily_target) report.appendChild(h("p", m.today >= o.daily_target ? "optWarn" : "note",
    l("Bugün", "Today") + " · " + m.today.toLocaleString(LANG) + " / " + o.daily_target.toLocaleString(LANG)));
  root.appendChild(report);
}

function workloadSummary(job) {
  const a = job.assessment, l = language;
  const tr = {security:"güvenlik", integrity:"veri bütünlüğü", systems:"sistem riski", critical:"kritik",
    design:"tasarım", review:"inceleme", broad:"geniş kapsam", directory:"klasör kapsamı", many_files:"çok dosya",
    multiple_files:"birden fazla dosya", cross_module:"farklı klasörler", large_context:"büyük bağlam",
    dependencies:"bağımlılıklar", complex:"karmaşık değişiklik", write:"dosya düzenleme", unknown_scope:"belirsiz kapsam",
    no_check:"otomatik kontrol yok", disabled:"yönlendirme kapalı", bounded:"dar kapsam", standard:"standart",
    light:"hafif",medium:"orta",heavy:"ağır",economy:"ekonomik",balanced:"dengeli",quality:"kalite"};
  const name = key => l(tr[key] || key, key.replace(/_/g, " "));
  return h("div", "optDecision", null, [
    h("b", "", l("İlk seçim", "Initial choice") + " · " + name(a.tier) + " · " + name(a.profile) + " · v" + job.settings_version),
    h("p", "", a.reasons.map(name).join(", ")),
    h("p", "", a.scope.files + l(" dosya veya yol", " files or paths") + " · " + a.dependencies + l(" bağımlılık", " dependencies")),
    ...(job.hops || []).map(hop => h("p", "", [hop.worker, hop.model, hop.effort, hop.tier && name(hop.tier),
      hop.usage && hop.usage.total ? hop.usage.total.toLocaleString(LANG) + " token" : l("ölçüm yok", "unmetered")].filter(Boolean).join(" · ")))
  ]);
}
