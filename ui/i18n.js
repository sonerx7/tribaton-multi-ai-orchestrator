"use strict";
// UI strings, English + Turkish. Use T(key, ...args); {0} placeholders.
const I18N = {
  en: {
    tree:"Tree", sessions:"Sessions", compact:"Compact", filesChanged:"{0} files changed", waitingName:"waiting for {0}", retryLbl:"retry", changed:"Changed files",
    dependsOn:"Depends on", neededBy:"Needed by", retryOf:"Retry of", retriedBy:"Retried by", noSession:"no session", justNow:"just now", agoM:"{0}m ago", agoH:"{0}h ago", agoD:"{0}d ago",
    sessAll:"All sessions", treeEmpty:"No jobs to show", failedN:"{0} failed", runningN:"{0} running", queuedN:"{0} queued",
    settings:"Settings", subagents:"subagents", queue:"Queue", waitingFor:"waiting for", saved:"saved", saveError:"could not save", noSettings:"Settings are not available from this server.",
    speed:"Speed", speedFast:"Fast", speedFastD:"many subagents, quick work", speedNormal:"Normal", speedNormalD:"one worker each, no subagents", speedAuto:"Auto", speedAutoD:"each worker decides",
    perWorker:"Per AI", maxSub:"Max subagents", maxPar:"Max parallel jobs", sub_off:"off", sub_auto:"auto", sub_on:"on",
    settingsNote:"Claude: off is enforced (its subagent tool is blocked). Codex and Gemini: passed as an instruction in the brief.",
    watch:"Watch", board:"Board", stats:"Stats", lead:"Lead", project:"Project", all:"All", jobs:"jobs", tokens:"tokens",
    available:"available", cooling:"cooling until {0}", off:"off", idle:"Idle", idleSub:"Nothing running. Waiting for the lead.",
    lastJob:"Last job", workingEnd:"working — this CLI reports at the end", waitingLog:"waiting for output…",
    stop:"Stop", retryOn:"Retry on", sameWorker:"same worker", retry:"Retry", accept:"Accept", reject:"Reject",
    notePh:"Why? (short note)", send:"Send", cancel:"Cancel", limit:"limit", elapsed:"elapsed",
    offloaded:"Offloaded from the lead", success:"Success rate", runsToday:"Runs today", suggestions:"Suggestions",
    noSugg:"No suggestions yet.", worker:"Worker", model:"Model", runs:"Runs", ok:"OK", rate:"Rate", avgTime:"Avg time", avgTok:"Avg tokens",
    noStats:"No stats yet.", details:"Details", summary:"Summary", tries:"Tries", verifyNote:"Verify note", warning:"Warning",
    noJobs:"No jobs yet", noSummary:"(no summary)", more:"+{0} more", close:"Close", events:"Events", noEvents:"No events yet.",
    notify:"Enable notifications", notifyOn:"Notifications on", notifyDenied:"Notifications blocked", demo:"DEMO", offline:"offline",
    inTok:"in", outTok:"out", total:"total", after:"after", group:"race", reasonNone:"unavailable", live:"live",
    st_queued:"queued", st_running:"running", st_done:"done", st_failed:"failed", st_killed:"killed", st_verified:"verified", st_rejected:"rejected",
    ev_start:"start", ev_end:"end", ev_fallback:"fallback", ev_verify:"verify", ev_note:"note",
    tier_light:"light", tier_medium:"medium", tier_heavy:"heavy", jobFinal:"{0} — {1} on {2}", title:"Tribaton"
  },
  tr: {
    tree:"A\u011fa\u00e7", sessions:"Oturumlar", compact:"S\u0131k", filesChanged:"{0} dosya de\u011fi\u015fti", waitingName:"bekliyor: {0}", retryLbl:"tekrar", changed:"De\u011fi\u015fen dosyalar",
    dependsOn:"Buna ba\u011fl\u0131", neededBy:"Bunu bekleyen", retryOf:"Tekrar\u0131:", retriedBy:"Tekrarlayan", noSession:"oturum yok", justNow:"az \u00f6nce", agoM:"{0} dk \u00f6nce", agoH:"{0} sa \u00f6nce", agoD:"{0} g \u00f6nce",
    sessAll:"T\u00fcm oturumlar", treeEmpty:"G\u00f6sterilecek i\u015f yok", failedN:"{0} ba\u015far\u0131s\u0131z", runningN:"{0} \u00e7al\u0131\u015f\u0131yor", queuedN:"{0} s\u0131rada",
    settings:"Ayarlar", subagents:"alt ajan", queue:"S\u0131ra", waitingFor:"bekliyor:", saved:"kaydedildi", saveError:"kaydedilemedi", noSettings:"Bu sunucudan ayarlar al\u0131namad\u0131.",
    speed:"H\u0131z", speedFast:"H\u0131zl\u0131", speedFastD:"\u00e7ok alt ajan, h\u0131zl\u0131 i\u015f", speedNormal:"Normal", speedNormalD:"her i\u015f\u00e7i tek ba\u015f\u0131na, alt ajan yok", speedAuto:"Otomatik", speedAutoD:"her i\u015f\u00e7i kendi karar verir",
    perWorker:"Yapay zek\u00e2 ba\u015f\u0131na", maxSub:"En fazla alt ajan", maxPar:"En fazla paralel i\u015f", sub_off:"kapal\u0131", sub_auto:"oto", sub_on:"a\u00e7\u0131k",
    settingsNote:"Claude: kapal\u0131 zorlan\u0131r (alt ajan arac\u0131 engellenir). Codex ve Gemini: brief i\u00e7inde talimat olarak iletilir.",
    watch:"Gözetle", board:"Pano", stats:"İstatistik", lead:"Lider", project:"Proje", all:"Hepsi", jobs:"iş", tokens:"token",
    available:"müsait", cooling:"{0} saatine kadar dinleniyor", off:"kapalı", idle:"Boşta", idleSub:"Çalışan iş yok. Lider bekleniyor.",
    lastJob:"Son iş", workingEnd:"çalışıyor — bu CLI sonucu en sonda bildirir", waitingLog:"çıktı bekleniyor…",
    stop:"Durdur", retryOn:"Yeniden dene:", sameWorker:"aynı işçi", retry:"Tekrarla", accept:"Kabul", reject:"Reddet",
    notePh:"Neden? (kısa not)", send:"Gönder", cancel:"Vazgeç", limit:"sınır", elapsed:"geçen",
    offloaded:"Lidere yük olmadan", success:"Başarı oranı", runsToday:"Bugünkü çalışma", suggestions:"Öneriler",
    noSugg:"Henüz öneri yok.", worker:"İşçi", model:"Model", runs:"Çalışma", ok:"Başarılı", rate:"Oran", avgTime:"Ort. süre", avgTok:"Ort. token",
    noStats:"Henüz istatistik yok.", details:"Ayrıntılar", summary:"Özet", tries:"Denemeler", verifyNote:"Doğrulama notu", warning:"Uyarı",
    noJobs:"Henüz iş yok", noSummary:"(özet yok)", more:"+{0} daha", close:"Kapat", events:"Olaylar", noEvents:"Henüz olay yok.",
    notify:"Bildirimleri aç", notifyOn:"Bildirimler açık", notifyDenied:"Bildirimler engelli", demo:"DEMO", offline:"çevrimdışı",
    inTok:"gir", outTok:"çık", total:"toplam", after:"sonra", group:"yarış", reasonNone:"kullanılamıyor", live:"canlı",
    st_queued:"sırada", st_running:"çalışıyor", st_done:"bitti", st_failed:"başarısız", st_killed:"durduruldu", st_verified:"doğrulandı", st_rejected:"reddedildi",
    ev_start:"başladı", ev_end:"bitti", ev_fallback:"yedek", ev_verify:"doğrulama", ev_note:"not",
    tier_light:"hafif", tier_medium:"orta", tier_heavy:"ağır", jobFinal:"{0} — {1}, {2}", title:"Tribaton"
  }
};
let LANG = "en";
function detectLang() {
  let l = "";
  try { l = (new URLSearchParams(location.search).get("lang") || localStorage.getItem("tb_lang") || "").toLowerCase(); } catch (e) {}
  if (l !== "en" && l !== "tr") l = /^tr/i.test(navigator.language || "") ? "tr" : "en";
  LANG = l;
}
function setLang(l) {
  LANG = l;
  try { localStorage.setItem("tb_lang", l); } catch (e) {}
  document.documentElement.lang = l;
}
function T(key) {
  let s = (I18N[LANG] && I18N[LANG][key]) || I18N.en[key] || key;
  for (let i = 1; i < arguments.length; i++) s = s.split("{" + (i - 1) + "}").join(String(arguments[i]));
  return s;
}
detectLang();
