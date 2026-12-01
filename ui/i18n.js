"use strict";
// UI strings, English + Turkish. Use T(key, ...args); {0} placeholders. Plain, friendly words, no jargon.
const I18N = {
  en: {
    title:"Tribaton", live:"Live", flow:"Overview", showing:"Showing: {0}", history:"History", stats:"Stats", settings:"Settings",
    chats:"Chats", allChats:"All chats", allChatsSub:"Everything at once", toggleSide:"Show or hide chats", noChats:"No chats yet.",
    runningN:"{0} working", waitingN:"{0} waiting", problemsN:"{0} need a look", jobsN:"{0} jobs",
    lead:"Lead", leadSub:"hands out the jobs and checks the results", working:"Working", idle:"Free", ready:"Free, ready for a job",
    outUntil:"Resting until {0}", outSub:"ran out of quota", off:"Off", offWhy:"Off: {0}",
    upNext:"Up next", waitsFor:"waits for {0}", waitsTip:"Starts when the job it waits for is finished", finished:"Done",
    emptyFlow:"All quiet. Nothing is running.", emptyFlowHow:"Ask your AI: “split this work with Tribaton.” Jobs show up here as they start.",
    emptyDone:"Finished jobs land here.",
    hop_noquota:"ran out of quota → passed on", hop_failed:"got stuck → passed on", hop_time:"too slow → passed on", hop_stopped:"stopped → passed on",
    race:"race", raceTip:"A race: two AIs answer the same question, the lead keeps the better answer.",
    st_queued:"Waiting", st_running:"Working", st_done:"Finished · lead to check", st_verified:"Accepted", st_failed:"Failed", st_killed:"Stopped", st_rejected:"Sent back",
    oc_running:"working", oc_done:"finished", oc_noquota:"ran out of quota", oc_failed:"got stuck", oc_stopped:"was stopped", oc_time:"ran out of time",
    tier_light:"Small", tier_medium:"Normal", tier_heavy:"Big",
    tierTip_light:"Small job: a quick, light model, about 5 minutes", tierTip_medium:"Normal job: a medium model, about 15 minutes", tierTip_heavy:"Big job: the strongest model, up to 30 minutes",
    timeTip:"Time used of the job's time limit",
    stop:"Stop", accept:"Accept", reject:"Send back", tryAgain:"Try again", sameAI:"Same AI again", onAI:"Give it to {0}", heavier:"Use a bigger model",
    notePh:"What should change? (short note)", send:"Send", cancel:"Cancel",
    workingSilent:"Working quietly. This AI tells what it did when it finishes.", starting:"Getting started…", lastJob:"Last job", effortW:"effort", helpersOn:"helpers on", idleSub:"Nothing to do right now.",
    events:"What happened", noEvents:"Nothing has happened yet.", showDetails:"Details",
    fAll:"All", fRunning:"Working", fWaiting:"Waiting", fDone:"Done", fProblems:"Need a look", search:"Search jobs", allAIs:"All AIs", allProjects:"All projects",
    cStatus:"Status", cJob:"Job", cAI:"Who", cSize:"Size", cTime:"Took", cWhen:"When", cSummary:"Result",
    emptyHistory:"No jobs here.", emptyHistoryHow:"Ask your AI to hand a job to Tribaton, or clear the filters.",
    offloaded:"Work taken off the lead", offloadedSub:"tokens the lead did not spend", success:"Jobs that worked", runsToday:"Jobs today",
    suggestions:"Tips", noSugg:"No tips yet.", worker:"AI", model:"Model", runs:"Jobs", ok:"Worked", rate:"Rate", avgTime:"Avg time", avgTok:"Avg tokens", noStats:"No numbers yet. They appear after the first jobs.",
    speed:"How hard should the AIs work?", speedFast:"Fast", speedFastD:"Each AI uses helpers and runs several jobs at once.", speedNormal:"Normal", speedNormalD:"One job at a time per AI, no helpers.", speedAuto:"Auto", speedAutoD:"Each AI decides for itself.",
    perWorker:"Each AI", subagents:"Helpers (subagents)", maxSub:"Most helpers", maxPar:"Jobs at once", sub_off:"Off", sub_auto:"Auto", sub_on:"On",
    settingsNote:"Claude: “Off” is enforced (its helper tool is blocked). Codex and Gemini get it as an instruction.",
    saved:"saved", saveError:"could not save", noSettings:"Settings are not available from this server.",
    details:"Details", close:"Close", project:"Project", chat:"Chat", tokens:"tokens", path:"Who worked on it", files:"Files changed",
    dependsOn:"Waits for", neededBy:"Needed by", retryOf:"Retry of", retriedBy:"Tried again as", summary:"Result", verifyNote:"Lead's note", warning:"Warning", noSummary:"(no result text)", id:"Job id", model2:"Model",
    notify:"Turn on notifications", notifyOn:"Notifications on", notifyDenied:"Notifications blocked", demo:"Demo", offline:"Offline · demo",
    justNow:"just now", agoM:"{0} min ago", agoH:"{0} h ago", agoD:"{0} d ago", jobFinal:"{0}: {1} ({2})", soloSide:"working on its own", soloTitle:"This chat is working on its own", soloBody:"The lead does the work itself right now. {0}. Jobs appear here when the lead hands one out.",
    restingQ:"{0} is resting until {1} (quota)", offR:"{0} is off ({1})", offP:"{0} is off", freeP:"{0} is free", restUntil:"Resting until {0}: out of quota",
    today:"Today", todayJobs:"{0} jobs", keptOff:"{0} tokens kept off the lead", successP:"{0} worked", todayN:"Today: {0} done · {1} tokens",
    showMore:"Show {0} more", showLess:"Show less", leadChecks:"The lead checks this. You can too:", leadNow:"Now", leadSteps:"Recent steps", leadIdle:"Waiting for your next message",
    tl_created:"Handed out", tl_retryOf:"retry of {0}", tl_waited:"Waited for {0}", tl_started:"{0} started", tl_moved:"Moved to {0}", tl_finished:"Finished", tl_took:"took {0}", tl_steps:"Steps",
    workers:"Workers", notWorker:"Not used as a worker right now", leadOf:"Lead · {0}",
    s_lead:"{0} (lead) is working on: \u201c{1}\u201d.", s_lead0:"{0} (lead) is working.", s_now:"Now: {0}.", s_handed:"It handed {0} out:", s_job1:"1 job", s_jobsN:"{0} jobs", s_moved:"{0} {1}, so {2} took over {3}", s_working:"{0} is working on {1}", s_waits:"{0} waits for its turn", s_finished:"{0} finished {1} ({2})", s_to:"to {0}", pl_tests:"Running tests", pl_build:"Building", pl_cmd:"Running a command", pl_helper:"Helper: {0}",
    timeline:"Journeys", tlNow:"Now", zfit:"Fit", quota:"quota", z10:"10 min", z1h:"1 hour", zday:"Today", tlOther:"Other jobs", tlBefore:"Before", tlAfter:"After", hide:"Hide", hideIdle:"Hide all idle", unhide:"Unhide", earlierN:"Earlier ({0})", clearFinished:"Clear finished", showHiddenN:"Show hidden chats ({0})", hideHidden:"Hide hidden chats", moreActions:"More",
    removeGood:"Remove from Tribaton…", removeGoodD:"Deletes this chat's history in Tribaton only. Your chat and files are not touched.", stopTrack:"Stop tracking this chat", hidNew:"a hidden chat has new activity", outFinishing:"Out of quota · {0} job finishing", clearHist:"Clear history\u2026", clearHistT:"Clear history", c7:"Older than 7 days", c7D:"Deletes finished jobs and quiet chats older than a week.", c1:"Older than 1 day", c1D:"Deletes finished jobs and quiet chats older than a day.", cAll:"Start fresh from now", cAllD:"Deletes all finished history. Running work and stats are kept.", confirm:"Delete", removedN:"Removed {0} jobs and {1} chats", cleanFail:"Could not clear the history.",
    s_at:"At {0}, {1}.", s_atLead:"{0} (lead): {1}", liveNow:"Live", stepBack:"One step back", stepFwd:"One step forward", helpersN:"{0} helpers, {1} running", helpersT:"Helpers", afterX:"after {0}", accBy:"Accepted by the lead", rejBy:"Sent back by the lead", journeys:"Journeys", chart:"Chart", reactivate:"Reactivate (I switched account)", reactShort:"Reactivate · I switched account", reactD:"Use after signing in with another account: the AI can take jobs again.", backInTeam:"{0} is back in the team", reactFail:"Could not reactivate.", account:"Account",
    graph:"Graph", listV:"List", toCheck:"Lead to check",
    gCompact:"Compact", gExpanded:"Expanded", gFailed:"Failed", gDirLR:"Left → right", gDirTB:"Top → bottom", gDir:"Layout direction", gHideOld:"Hide finished over 1 h", gAfter:"after", retryLbl2:"retry", hand_quota:"out of quota → handed over", hand_time:"time limit → continued", hand_other:"handed over", helpersX:"helpers ×{0}", zoomIn:"Zoom in", zoomOut:"Zoom out",
    r_quota:"out of quota", r_noai:"no AI was free", r_time:"time limit", r_tests:"tests failed", triedAs:"tried again as {0}", notRetried:"not retried yet", triedAgain:"tried again", retryOfX:"retry of {0}",
    gReset:"Reset layout", gResetD:"Put every card back where Tribaton placed it",
    groupProj:"Group chats by project",
    sortRecent:"Sort by recent activity", helpersRun:"{0} helpers", moreN:"+{0} more",
    autoDel:"Auto-delegate to Gemini/Codex", autoDelD:"While Tribaton is on, a Claude lead's self-contained helper jobs go to the worker AIs instead of Claude subagents. Lookups and helpers that need the chat's context still run.", autoDelOn:"auto-delegate on",
    otherChat:"Working for another chat · {0}", otherChat0:"Working for another chat",
    langBtn:"TR"
  },
  tr: {
    title:"Tribaton", live:"Canlı", flow:"Genel bakış", showing:"Gösterilen: {0}", history:"Geçmiş", stats:"İstatistik", settings:"Ayarlar",
    chats:"Sohbetler", allChats:"Tüm sohbetler", allChatsSub:"Hepsi bir arada", toggleSide:"Sohbetleri göster ya da gizle", noChats:"Henüz sohbet yok.",
    runningN:"{0} çalışıyor", waitingN:"{0} bekliyor", problemsN:"{0} bakılmalı", jobsN:"{0} iş",
    lead:"Lider", leadSub:"işleri dağıtır, sonuçları kontrol eder", working:"Çalışıyor", idle:"Boşta", ready:"Boşta, iş bekliyor",
    outUntil:"{0} saatine kadar dinleniyor", outSub:"kotası bitti", off:"Kapalı", offWhy:"Kapalı: {0}",
    upNext:"Sırada", waitsFor:"bekliyor: {0}", waitsTip:"Beklediği iş bitince başlar", finished:"Bitenler",
    emptyFlow:"Her şey sakin. Çalışan iş yok.", emptyFlowHow:"AI'ına şunu söyle: “bu işi Tribaton ile böl.” İşler başladıkça burada görünür.",
    emptyDone:"Biten işler buraya düşer.",
    hop_noquota:"kotası bitti → devretti", hop_failed:"takıldı → devretti", hop_time:"yavaş kaldı → devretti", hop_stopped:"durduruldu → devretti",
    race:"yarış", raceTip:"Yarış: iki AI aynı soruyu cevaplar, lider iyi olanı seçer.",
    st_queued:"Bekliyor", st_running:"Çalışıyor", st_done:"Bitti · lider kontrol edecek", st_verified:"Kabul edildi", st_failed:"Başarısız", st_killed:"Durduruldu", st_rejected:"Geri gönderildi",
    oc_running:"çalışıyor", oc_done:"bitirdi", oc_noquota:"kotası bitti", oc_failed:"takıldı", oc_stopped:"durduruldu", oc_time:"süresi doldu",
    tier_light:"Küçük", tier_medium:"Normal", tier_heavy:"Büyük",
    tierTip_light:"Küçük iş: hızlı, hafif model, yaklaşık 5 dakika", tierTip_medium:"Normal iş: orta model, yaklaşık 15 dakika", tierTip_heavy:"Büyük iş: en güçlü model, en fazla 30 dakika",
    timeTip:"İşin süre sınırından kullanılan",
    stop:"Durdur", accept:"Kabul et", reject:"Geri gönder", tryAgain:"Yeniden dene", sameAI:"Aynı AI ile", onAI:"{0} yapsın", heavier:"Daha büyük model",
    notePh:"Ne değişmeli? (kısa not)", send:"Gönder", cancel:"Vazgeç",
    workingSilent:"Sessizce çalışıyor. Bu AI ne yaptığını bitince anlatır.", starting:"Başlıyor…", lastJob:"Son iş", effortW:"efor", helpersOn:"yardımcılar", idleSub:"Şu an yapacak işi yok.",
    events:"Neler oldu", noEvents:"Henüz bir şey olmadı.", showDetails:"Ayrıntı",
    fAll:"Hepsi", fRunning:"Çalışan", fWaiting:"Bekleyen", fDone:"Biten", fProblems:"Bakılmalı", search:"İş ara", allAIs:"Tüm AI'lar", allProjects:"Tüm projeler",
    cStatus:"Durum", cJob:"İş", cAI:"Kim", cSize:"Boy", cTime:"Süre", cWhen:"Ne zaman", cSummary:"Sonuç",
    emptyHistory:"Burada iş yok.", emptyHistoryHow:"AI'ından bir işi Tribaton'a vermesini iste ya da filtreleri temizle.",
    offloaded:"Liderden alınan iş", offloadedSub:"liderin harcamadığı token", success:"Başarılı işler", runsToday:"Bugünkü işler",
    suggestions:"İpuçları", noSugg:"Henüz ipucu yok.", worker:"AI", model:"Model", runs:"İş", ok:"Başarılı", rate:"Oran", avgTime:"Ort. süre", avgTok:"Ort. token", noStats:"Henüz sayı yok. İlk işlerden sonra görünür.",
    speed:"AI'lar ne kadar yüklü çalışsın?", speedFast:"Hızlı", speedFastD:"Her AI yardımcı kullanır, aynı anda birkaç iş yapar.", speedNormal:"Normal", speedNormalD:"Her AI bir seferde tek iş yapar, yardımcı yok.", speedAuto:"Otomatik", speedAutoD:"Her AI kendisi karar verir.",
    perWorker:"Her AI", subagents:"Yardımcılar (alt ajan)", maxSub:"En fazla yardımcı", maxPar:"Aynı anda iş", sub_off:"Kapalı", sub_auto:"Oto", sub_on:"Açık",
    settingsNote:"Claude: “Kapalı” zorlanır (yardımcı aracı engellenir). Codex ve Gemini bunu talimat olarak alır.",
    saved:"kaydedildi", saveError:"kaydedilemedi", noSettings:"Bu sunucudan ayarlar alınamadı.",
    details:"Ayrıntılar", close:"Kapat", project:"Proje", chat:"Sohbet", tokens:"token", path:"Kimler çalıştı", files:"Değişen dosyalar",
    dependsOn:"Beklediği", neededBy:"Bunu bekleyen", retryOf:"Tekrarı", retriedBy:"Yeniden denendi", summary:"Sonuç", verifyNote:"Liderin notu", warning:"Uyarı", noSummary:"(sonuç metni yok)", id:"İş kimliği", model2:"Model",
    notify:"Bildirimleri aç", notifyOn:"Bildirimler açık", notifyDenied:"Bildirimler engelli", demo:"Demo", offline:"Çevrimdışı · demo",
    justNow:"az önce", agoM:"{0} dk önce", agoH:"{0} sa önce", agoD:"{0} g önce", jobFinal:"{0}: {1} ({2})", soloSide:"kendi çalışıyor", soloTitle:"Bu sohbet kendi başına çalışıyor", soloBody:"Şu an işi lider kendisi yapıyor. {0}. Lider bir iş verdiğinde burada görünür.",
    restingQ:"{0} {1} saatine kadar dinleniyor (kota)", offR:"{0} kapalı ({1})", offP:"{0} kapalı", freeP:"{0} boşta", restUntil:"{0} saatine kadar dinleniyor: kota bitti",
    today:"Bugün", todayJobs:"{0} iş", keptOff:"liderden {0} token alındı", successP:"{0} başarılı", todayN:"Bugün: {0} iş · {1} token",
    showMore:"{0} tane daha göster", showLess:"Daha az göster", leadChecks:"Bunu lider kontrol eder. Sen de bakabilirsin:", leadNow:"Şimdi", leadSteps:"Son adımlar", leadIdle:"Sonraki mesajını bekliyor",
    tl_created:"İş verildi", tl_retryOf:"{0} işinin tekrarı", tl_waited:"Bekledi: {0}", tl_started:"{0} başladı", tl_moved:"{0} devraldı", tl_finished:"Bitti", tl_took:"{0} sürdü", tl_steps:"Adımlar",
    workers:"İşçiler", notWorker:"Şu an işçi olarak kullanılmıyor", leadOf:"Lider · {0}",
    s_lead:"{0} (lider) \u015funun \u00fczerinde \u00e7al\u0131\u015f\u0131yor: \u201c{1}\u201d.", s_lead0:"{0} (lider) \u00e7al\u0131\u015f\u0131yor.", s_now:"\u015eu an: {0}.", s_handed:"{0} da\u011f\u0131tt\u0131:", s_job1:"1 i\u015f", s_jobsN:"{0} i\u015f", s_moved:"{0} {1}, {3} i\u015fini {2} devrald\u0131", s_working:"{0}, {1} \u00fczerinde \u00e7al\u0131\u015f\u0131yor", s_waits:"{0} s\u0131ras\u0131n\u0131 bekliyor", s_finished:"{0}, {1} i\u015fini bitirdi ({2})", s_to:"\u2192 {0}", pl_tests:"Testler \u00e7al\u0131\u015f\u0131yor", pl_build:"Derleniyor", pl_cmd:"Komut \u00e7al\u0131\u015f\u0131yor", pl_helper:"Yard\u0131mc\u0131: {0}",
    timeline:"Yolculuklar", tlNow:"\u015eimdi", zfit:"Sığdır", quota:"kota", z10:"10 dk", z1h:"1 saat", zday:"Bug\u00fcn", tlOther:"Di\u011fer i\u015fler", tlBefore:"\u00d6nce", tlAfter:"Sonra", hide:"Gizle", hideIdle:"Bo\u015ftakilerin hepsini gizle", unhide:"G\u00f6ster", earlierN:"Daha eski ({0})", clearFinished:"Bitenleri temizle", showHiddenN:"Gizli sohbetleri g\u00f6ster ({0})", hideHidden:"Gizli sohbetleri gizle", moreActions:"Di\u011fer",
    removeGood:"Tribaton'dan kaldır…", removeGoodD:"Yalnızca bu sohbetin Tribaton'daki geçmişini siler. Sohbetin ve dosyaların etkilenmez.", stopTrack:"Bu sohbeti izlemeyi bırak", hidNew:"gizli bir sohbette yeni etkinlik var", outFinishing:"Kotası bitti · {0} iş bitiriliyor", clearHist:"Ge\u00e7mi\u015fi temizle\u2026", clearHistT:"Ge\u00e7mi\u015fi temizle", c7:"7 g\u00fcnden eski", c7D:"Bir haftadan eski biten i\u015fleri ve sessiz sohbetleri siler.", c1:"1 g\u00fcnden eski", c1D:"Bir g\u00fcnden eski biten i\u015fleri ve sessiz sohbetleri siler.", cAll:"\u015eimdiden temiz ba\u015fla", cAllD:"Biten t\u00fcm ge\u00e7mi\u015fi siler. \u00c7al\u0131\u015fan i\u015fler ve istatistikler kal\u0131r.", confirm:"Sil", removedN:"{0} i\u015f ve {1} sohbet silindi", cleanFail:"Ge\u00e7mi\u015f temizlenemedi.",
    s_at:"{0} saatinde: {1}.", s_atLead:"{0} (lider): {1}", liveNow:"Canl\u0131", stepBack:"Bir ad\u0131m geri", stepFwd:"Bir ad\u0131m ileri", helpersN:"{0} yard\u0131mc\u0131, {1} \u00e7al\u0131\u015f\u0131yor", helpersT:"Yard\u0131mc\u0131lar", afterX:"{0} sonras\u0131", accBy:"Lider kabul etti", rejBy:"Lider geri g\u00f6nderdi", journeys:"Yolculuklar", chart:"Grafik", reactivate:"Yeniden etkinle\u015ftir (hesap de\u011fi\u015ftirdim)", reactShort:"Yeniden etkinleştir · hesap değiştirdim", reactD:"Ba\u015fka bir hesapla girdikten sonra kullan: AI yeniden i\u015f alabilir.", backInTeam:"{0} ekibe geri d\u00f6nd\u00fc", reactFail:"Yeniden etkinle\u015ftirilemedi.", account:"Hesap",
    graph:"Grafik ağı", listV:"Liste", toCheck:"Lider kontrol edecek",
    gCompact:"Sıkı", gExpanded:"Ayrıntılı", gFailed:"Başarısız", gDirLR:"Soldan sağa", gDirTB:"Yukarıdan aşağı", gDir:"Yön", gHideOld:"1 saatten eski bitenleri gizle", gAfter:"sonra", retryLbl2:"tekrar", hand_quota:"kota bitti → devredildi", hand_time:"süre doldu → devam", hand_other:"devredildi", helpersX:"yardımcı ×{0}", zoomIn:"Yakınlaştır", zoomOut:"Uzaklaştır",
    r_quota:"kota bitti", r_noai:"boşta AI yoktu", r_time:"süre doldu", r_tests:"testler geçmedi", triedAs:"yeniden denendi: {0}", notRetried:"henüz yeniden denenmedi", triedAgain:"yeniden denendi", retryOfX:"{0} işinin tekrarı",
    gReset:"Yerleşimi sıfırla", gResetD:"Tüm kartları Tribaton'un koyduğu yere geri al",
    groupProj:"Sohbetleri projeye göre grupla",
    sortRecent:"Son etkinliğe göre sırala", helpersRun:"{0} yardımcı", moreN:"+{0} daha",
    autoDel:"Gemini/Codex'e otomatik devret", autoDelD:"Tribaton açıkken Claude liderin kendi başına yapılabilen yardımcı işleri Claude alt ajanları yerine işçi AI'lara gider. Arama ve sohbetin bağlamına ihtiyaç duyan yardımcılar yine çalışır.", autoDelOn:"otomatik devir açık",
    otherChat:"Başka bir sohbette çalışıyor · {0}", otherChat0:"Başka bir sohbette çalışıyor",
    langBtn:"EN"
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
