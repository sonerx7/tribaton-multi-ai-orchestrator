"use strict";
const vscode = require("vscode");
const fs = require("node:fs");
const {invoke, selected, profiles, mode, describe, clean, command, belongs} = require("./client");

function activate(context) {
  const {window, workspace, commands} = vscode;
  const bar = window.createStatusBarItem("tribaton.chat", vscode.StatusBarAlignment.Right, 90);
  bar.name = "Tribaton";
  bar.command = "tribaton.menu";
  bar.text = "$(organization) Tribaton";
  bar.show();
  const binding = "tribaton.selectedChat";
  let id = context.workspaceState.get(binding);
  let data, generation = 0, timer, watcher, watched, disposed = false;
  const run = (args, input) => invoke(workspace.getConfiguration("tribaton"), args, input);

  function draw() {
    const row = selected(data, id);
    if (!row) {
      bar.text = "$(organization) Tribaton · Sohbet seç";
      bar.tooltip = "Tribaton için bir sohbet seç. Seçim diğer eklentilerin aktif sekmesini izlemez.";
      return;
    }
    const icon = row.chat.pending ? "clock" : row.chat.enabled ? "organization" : "circle-slash";
    const label = row.chat.pending ? "Bekliyor" : !row.chat.enabled ? "Kapalı" :
      !data.optimizer || !data.routing ? "Açık" : mode(row);
    bar.text = "$(" + icon + ") Tribaton · " + label + " · " + clean(row.id).slice(-5);
    bar.tooltip = [describe(row), clean(row.lead) + " · " + clean(row.project),
      "Sohbet yönlendirmesi " + (row.chat.enabled ? "açık" : "kapalı"),
      "Genel Claude bağlantısı " + (data.hooks ? "açık" : "kapalı"),
      "Seçim bu pencereye sabit. Sekme değişince sohbeti buradan seç."].join("\n");
  }

  function schedule() {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(() => refresh().catch(() => {}), 450);
  }

  function watch(home) {
    if (!home || watched === home) return;
    watcher?.close();
    try {
      const local = fs.watch(home, {persistent:false}, (_, file) => {
        if (file === "settings.json" || file === "on") schedule();
      });
      watcher = local;
      watched = home;
      local.on("error", () => {
        local.close();
        if (watcher === local) watched = undefined;
      });
    } catch { watched = undefined; } // Menu and window focus also refresh the state.
  }

  async function refresh() {
    clearTimeout(timer);
    const request = ++generation;
    try {
      const d = JSON.parse(await run(["chat", "--list"]));
      if (!Array.isArray(d.chats)) throw new Error("Tribaton 4.1 veya üstü gerekli.");
      if (disposed || request !== generation) return;
      data = d;
      watch(d.home);
      draw();
    } catch (e) {
      if (request === generation && !disposed) {
        data = undefined;
        bar.text = "$(warning) Tribaton";
        bar.tooltip = e.message;
      }
      throw e;
    }
  }

  async function choose() {
    const roots = (workspace.workspaceFolders || []).filter(f => f.uri.scheme === "file").map(f => f.uri.fsPath);
    const rows = data.chats.slice().sort((a,b) => Number(belongs(b.folder, roots)) - Number(belongs(a.folder, roots)));
    const choices = rows.map(row => ({
      label: (row.id === id ? "$(check) " : "") + describe(row),
      description: [clean(row.lead), clean(row.project), mode(row)].filter(Boolean).join(" · "),
      detail: (row.scope === "window" ? "Pencere ve klasör · " : "") + clean(row.folder) + " · " + clean(row.id),
      row
    }));
    if (id) choices.unshift({label:"$(close) Sohbet seçimini kaldır", clear:true});
    if (!choices.length) {
      await window.showInformationMessage("Kayıtlı sohbet yok. İlgili sohbette tribaton session komutuyla başlık kaydet.");
      return;
    }
    const picked = await window.showQuickPick(choices, {
      title:"Tribaton · Bu pencerede yönetilecek sohbet", placeHolder:"Sohbet adı veya kimliği", matchOnDetail:true, matchOnDescription:true
    });
    if (!picked) return;
    id = picked.row?.id;
    await context.workspaceState.update(binding, id);
    draw();
    return picked.row;
  }

  async function apply(row, patch, op) {
    const send = async action => JSON.parse(await run(["chat", "--request"], command(row, patch, action)));
    const title = describe(row);
    if (op === "cancel") {
      await send(op);
    } else if (op === "activate") {
      const yes = "Yeni işler için zorla uygula";
      if (await window.showWarningMessage(title, {modal:true, detail:"Çalışan işler eski ayarlarla devam eder."}, yes) !== yes) return;
      await send(op);
    } else {
      const preview = await send("preview");
      if (!preview.risk) return;
      const ids = preview.risk.ids;
      let action = "defer";
      if (ids.length) {
        const wait = "Bitince uygula", force = "Yeni işler için zorla uygula";
        const answer = await window.showWarningMessage(title, {modal:true, detail:
          ids.length + " aktif veya sıradaki iş var. Beklemek önerilir. Zorla uygulama mevcut işleri durdurmaz.\n" +
          ids.slice(0, 4).join(", ")}, wait, force);
        if (!answer) return;
        action = answer === force ? "force" : "defer";
      }
      await send(action);
    }
    await refresh();
  }

  const openSettings = row => run(["ui", "--settings", ...(row ? ["--session=" + row.id] : [])]);

  async function menu(row) {
    const items = [];
    if (row) {
      const chat = row.chat;
      if (chat.pending) {
        const target = chat.pending.target;
        items.push({label:"$(clock) Bekliyor · " + (target.enabled ? profiles[target.profile] : "Kapalı"),
          description:"Yeni işler için zorla uygula…", go:() => apply(row, {}, "activate")},
          {label:"$(discard) Bekleyen değişikliği iptal et", go:() => apply(row, {}, "cancel")});
      } else {
        items.push({label:chat.enabled ? "$(circle-slash) Bu sohbette kapat" : "$(play) Bu sohbette aç",
          description:row.scope === "window" ? "Bu pencere ve klasördeki ortak kimlik" : clean(row.id).slice(-8),
          go:() => apply(row, {enabled:!chat.enabled})});
        if (chat.enabled && data.optimizer && data.routing) {
          for (const [profile, name] of Object.entries(profiles)) {
            items.push({label:(chat.profile === profile ? "$(check) " : "") + name,
              description:profile === "inherit" ? "Proje veya genel profil" : "Bu sohbet · otomatik görevler",
              go:() => apply(row, {profile})});
          }
        }
      }
    }
    items.push({label:"$(list-selection) " + (row ? "Sohbet değiştir" : "Sohbet seç"), go:async () => {
      const chosen = await choose();
      if (chosen) await menu(chosen);
    }}, {label:"$(settings-gear) Ayarlara git", go:() => openSettings(row)},
    {label:"$(refresh) Durumu yenile", go:refresh});
    const chosen = await window.showQuickPick(items, {title:"Tribaton · " + (row ? describe(row) : "Sohbet seçilmedi"),
      placeHolder:"Yalnızca seçtiğin sohbet etkilenir"});
    if (chosen) await chosen.go();
  }

  const register = (name, fn) => context.subscriptions.push(commands.registerCommand("tribaton." + name, async () => {
    try {
      await refresh();
      if (data) return await fn(selected(data, id));
    } catch (e) {
      schedule();
      const settings = "Eklenti ayarları";
      if (await window.showErrorMessage("Tribaton · " + e.message, settings) === settings)
        await commands.executeCommand("workbench.action.openSettings", "@ext:sonerx7.tribaton");
    }
  }));
  register("menu", menu);
  register("select", choose);
  register("settings", openSettings);
  register("refresh", () => data.version);
  register("toggle", async row => {
    if (!row || row.chat.pending || row.scope === "window") return menu(row);
    const confirm = row.chat.enabled ? "Kapat" : "Aç";
    if (await window.showInformationMessage(describe(row), {modal:true}, confirm) === confirm)
      await apply(row, {enabled:!row.chat.enabled});
  });
  context.subscriptions.push(bar, window.onDidChangeWindowState(e => { if (e.focused) schedule(); }),
    workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration("tribaton")) schedule(); }),
    {dispose() { disposed = true; watcher?.close(); clearTimeout(timer); }});
  refresh().catch(() => {});
}

module.exports = {activate};
