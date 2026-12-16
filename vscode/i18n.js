"use strict";
// Runtime strings in English and Turkish. `tribaton.language` picks one; "auto" follows VS Code's display language.
const strings = {
  en: {
    on: "on", off: "off", pending: "waiting", stopped: "stopped",
    barOff: "Tribaton: off", barOn: "Tribaton: {0}", barPending: "Tribaton: waiting", barStopped: "Tribaton: stopped",
    barNoChat: "Tribaton", barSetup: "Tribaton: setup", barError: "Tribaton",
    running: "{0} running", queued: "{0} waiting", failed: "{0} failed",
    srcTab: "the chat in the active tab", srcRecent: "the chat where you typed last", srcPinned: "pinned to this window",
    noChat: "No Claude Code chat in this folder yet. Start one, then use the button.",
    untitled: "New chat",
    tipChat: "Chat", tipProfile: "Profile", tipJobs: "Jobs", tipStep: "Lead step", tipTribaton: "Tribaton",
    tipRunning: "running", tipNotRunning: "not running", tipNone: "none",
    tipToggleOn: "Turn on for this chat", tipToggleOff: "Turn off for this chat", tipMenu: "Menu", tipDashboard: "Dashboard",
    tipNewChats: "New chats start {0}",
    profiles: {inherit: "Auto", economy: "Economy", balanced: "Balanced", quality: "Quality"},
    profileInherit: "Project or global profile", profileChat: "This chat · automatic jobs",
    menuTitle: "Tribaton · {0}", menuNoChat: "Tribaton · no chat", menuHint: "Only this chat changes",
    turnOn: "Turn on for this chat", turnOff: "Turn off for this chat",
    pendingItem: "Waiting · {0}", applyNow: "Apply to new jobs now…", cancelPending: "Cancel the waiting change",
    pickChat: "Choose another chat…", follow: "Follow the active chat", followDetail: "Remove the pin",
    newChatsOn: "New chats: on", newChatsOff: "New chats: off",
    newChatsOnDetail: "Every chat may delegate until you turn it off", newChatsOffDetail: "A chat delegates only after you turn it on",
    dashboard: "Open the dashboard", dashboardDetail: "Jobs, workers and this chat's settings, in a VS Code tab",
    stopAll: "Stop Tribaton (all chats)", startAll: "Start Tribaton", refresh: "Refresh",
    extSettings: "Extension settings",
    pickTitle: "Tribaton · chat for this window", pickPlaceholder: "Chat title or id",
    pickLast: "last prompt {0}", pickCurrent: "current",
    justNow: "just now", minutes: "{0} min ago", hours: "{0} h ago", days: "{0} d ago",
    jobsActive: "{0} running or queued job(s) in this chat. Waiting is recommended; applying now never stops them.",
    waitApply: "Apply when they finish", forceApply: "Apply to new jobs now",
    forceDetail: "Running jobs keep their old settings.",
    turnedOn: "Tribaton is on for: {0}", turnedOff: "Tribaton is off for: {0}", queuedChange: "Change waits for running jobs: {0}",
    otherChat: "Another chat",
    starting: "Starting Tribaton…", stoppingAll: "Stop Tribaton for every chat? Running jobs finish on their own.", stop: "Stop",
    notFound: "Tribaton was not found. Install it, or set tribaton.scriptPath.", install: "Install Tribaton",
    tooOld: "Tribaton 4.1 or later is required.", needNewer: "Tribaton 4.2 or later is needed for this.",
    installTerminal: "Tribaton install", installNote: "Review the commands in the terminal, then press Enter.",
    lead_claude: "Claude", lead_codex: "Codex",
    newChatWith: "New chat · {0} leads", newChatDetail: "Tribaton turns on in it",
    armed: "New {0} chat: Tribaton turns on when you send its first message", leadMissing: "The {0} extension is not installed.",
    error: "Tribaton · {0}"
  },
  tr: {
    on: "açık", off: "kapalı", pending: "bekliyor", stopped: "durdu",
    barOff: "Tribaton: kapalı", barOn: "Tribaton: {0}", barPending: "Tribaton: bekliyor", barStopped: "Tribaton: durdu",
    barNoChat: "Tribaton", barSetup: "Tribaton: kurulum", barError: "Tribaton",
    running: "{0} çalışıyor", queued: "{0} sırada", failed: "{0} hatalı",
    srcTab: "aktif sekmedeki sohbet", srcRecent: "en son yazdığın sohbet", srcPinned: "bu pencereye sabit",
    noChat: "Bu klasörde henüz Claude Code sohbeti yok. Bir sohbet başlat, sonra düğmeyi kullan.",
    untitled: "Yeni sohbet",
    tipChat: "Sohbet", tipProfile: "Profil", tipJobs: "İşler", tipStep: "Lider adımı", tipTribaton: "Tribaton",
    tipRunning: "çalışıyor", tipNotRunning: "çalışmıyor", tipNone: "yok",
    tipToggleOn: "Bu sohbette aç", tipToggleOff: "Bu sohbette kapat", tipMenu: "Menü", tipDashboard: "Panel",
    tipNewChats: "Yeni sohbetler {0} başlar",
    profiles: {inherit: "Otomatik", economy: "Ekonomik", balanced: "Dengeli", quality: "Kalite"},
    profileInherit: "Proje veya genel profil", profileChat: "Bu sohbet · otomatik işler",
    menuTitle: "Tribaton · {0}", menuNoChat: "Tribaton · sohbet yok", menuHint: "Yalnızca bu sohbet değişir",
    turnOn: "Bu sohbette aç", turnOff: "Bu sohbette kapat",
    pendingItem: "Bekliyor · {0}", applyNow: "Yeni işler için hemen uygula…", cancelPending: "Bekleyen değişikliği iptal et",
    pickChat: "Başka sohbet seç…", follow: "Aktif sohbeti izle", followDetail: "Sabitlemeyi kaldır",
    newChatsOn: "Yeni sohbetler: açık", newChatsOff: "Yeni sohbetler: kapalı",
    newChatsOnDetail: "Kapatana kadar her sohbet iş devredebilir", newChatsOffDetail: "Sohbet yalnızca sen açınca iş devreder",
    dashboard: "Paneli aç", dashboardDetail: "İşler, işçiler ve bu sohbetin ayarları, VS Code sekmesinde",
    stopAll: "Tribaton'u durdur (tüm sohbetler)", startAll: "Tribaton'u başlat", refresh: "Yenile",
    extSettings: "Eklenti ayarları",
    pickTitle: "Tribaton · bu pencerenin sohbeti", pickPlaceholder: "Sohbet başlığı veya kimliği",
    pickLast: "son mesaj {0}", pickCurrent: "şu anki",
    justNow: "az önce", minutes: "{0} dk önce", hours: "{0} sa önce", days: "{0} gün önce",
    jobsActive: "Bu sohbette {0} çalışan veya sıradaki iş var. Beklemek önerilir; hemen uygulamak onları durdurmaz.",
    waitApply: "Bitince uygula", forceApply: "Yeni işler için hemen uygula",
    forceDetail: "Çalışan işler eski ayarlarla devam eder.",
    turnedOn: "Tribaton açık: {0}", turnedOff: "Tribaton kapalı: {0}", queuedChange: "Değişiklik çalışan işleri bekliyor: {0}",
    otherChat: "Başka sohbet",
    starting: "Tribaton başlatılıyor…", stoppingAll: "Tribaton tüm sohbetlerde durdurulsun mu? Çalışan işler kendiliğinden biter.",
    stop: "Durdur",
    notFound: "Tribaton bulunamadı. Kur veya tribaton.scriptPath ayarını gir.", install: "Tribaton'u kur",
    tooOld: "Tribaton 4.1 veya üstü gerekli.", needNewer: "Bunun için Tribaton 4.2 veya üstü gerekli.",
    installTerminal: "Tribaton kurulumu", installNote: "Terminaldeki komutları kontrol et, sonra Enter'a bas.",
    lead_claude: "Claude", lead_codex: "Codex",
    newChatWith: "Yeni sohbet · lider {0}", newChatDetail: "Tribaton bu sohbette açık başlar",
    armed: "Yeni {0} sohbeti: ilk mesajını gönderince Tribaton açılır", leadMissing: "{0} eklentisi kurulu değil.",
    error: "Tribaton · {0}"
  }
};

function pick(setting, display) {
  if (setting === "en" || setting === "tr") return setting;
  return String(display || "").toLowerCase().startsWith("tr") ? "tr" : "en";
}

// t("running", 2) -> "2 running"
function make(lang) {
  const table = strings[lang] || strings.en;
  const t = (key, ...args) => String(table[key] ?? strings.en[key] ?? key).replace(/\{(\d)\}/g, (_, i) => args[i] ?? "");
  t.profiles = table.profiles;
  t.lang = lang;
  return t;
}

function ago(t, ms, now = Date.now()) {
  const m = Math.floor((now - ms) / 60000);
  if (!ms || m < 1) return t("justNow");
  if (m < 60) return t("minutes", m);
  if (m < 48 * 60) return t("hours", Math.floor(m / 60));
  return t("days", Math.floor(m / 1440));
}

module.exports = {strings, pick, make, ago};
