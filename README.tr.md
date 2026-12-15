# Tribaton · Türkçe Kullanım Kılavuzu

İngilizce ana belge için: [README.md](README.md)

![Tek lead. Üç AI. Sıfır boşa giden kota.](docs/img/hero.png)

## 4.1 · Sohbet bazlı yönetim

[VS Code durum çubuğu eklentisi](vscode/README.md) veya Tribaton panelindeki **Ayarlar** üzerinden sohbeti seç.
Kapattığında yeni yardımcı görevler engellenir. Aktif işlerin bitmesini bekleyebilir veya yeni görevler için hemen uygulayabilirsin.
Durum çubuğu seçtiğin kimliği hatırlar. Üçüncü taraf eklentilerinde sekme değiştirince sohbeti kendin seç.

- `tribaton chat` geçerli sohbetin durumunu gösterir.
- `tribaton chat off` ve `tribaton chat on` yalnızca bu sohbeti etkiler.
- `tribaton chat economy`, `balanced`, `quality` veya `inherit` ile otomatik görev profilini seç.
- `tribaton chat activate --confirm` bekleyen kararı yeni işler için hemen uygular. `tribaton chat cancel --confirm` iptal eder.
- `tribaton ui --settings --session ID` seçili sohbetin ayarlarını açar.

Öncelik sırası görevde belirtilen profil, sohbet, proje, genel profildir. Elle verilen görev seviyesi korunur.
Sohbet anahtarı, `tribaton on/off` ile yönetilen genel Claude bağlantısı ve panel sunucusundan bağımsızdır.

## 4.0 · İş yüküne göre model seçimi

`tribaton plan --brief is.md --kind code` ile kararın gerekçesini model çağırmadan gör.
`tribaton run ozellik --tier auto --brief is.md --kind code` ile çalıştır.
Panelde **Ayarlar** bölümünden profili seç, proje bazında değiştir veya modülleri açıp kapat.
Aktif iş varsa **Bitince uygula** seçeneğini kullan. **Zorla uygula** yeni işlerin ayarını hemen değiştirir.
Çalışan işler başladıkları ayarlarla tamamlanır. [Kılavuz ve sınırlar](docs/ADAPTIVE.md).

## Ne işe yarar?

- Tek bir lead AI, Claude Code, OpenAI Codex ve Google Gemini'yi tek bir ekip gibi yönetir.
- Lead pahalı kotayı korur. Toplu okuma, araştırma, doküman ve test taslağı gibi işleri daha ucuz worker'lara verir.
- Her işi uygun worker'a yönlendirir, zaman limiti koyar. Bir worker'ın kotası biterse sıradaki devralır.
- Süre ve token kaydı tutar.
- Küçük bir pencerede (watch tower) tüm AI'ları canlı izlersiniz.

## Nasıl çalışır?

1. Lead, işi kısa bir brief olarak yazar.
2. Tribaton işin ağırlığına göre (light / medium / heavy tier) bir AI seçer.
3. Worker işi canlı çalıştırır. Zaman limiti vardır. Çalışamazsa sıradaki AI devralır (fallback).
4. Lead sonucu dosyalar üzerinden kontrol eder (`tribaton verify`).

![Nasıl çalışır: brief, seç, canlı çalıştır, kontrol et](docs/img/how-it-works.png)

## Kurulum

Gereken: Python 3.9+ ve oturumu açık en az bir AI CLI (Claude, Codex veya Gemini).

```bash
git clone https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git tribaton
cd tribaton
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

macOS / Linux:

```bash
sh install.sh
```

Kurulum sonunda yeni bir terminal açın.

Kurulum şunları yapar, başka bir şey yapmaz:

- `tribaton` ve kısa adı `tb` komutlarını PATH'e ekler (Windows kullanıcı PATH'i veya `~/.local/bin` içinde link).
- Her AI için kısa bir lead adapter yazar: `~/.claude/skills/tribaton/SKILL.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`. Codex ve Gemini dosyalarında yalnızca işaretli blok eklenir, dosyanın geri kalanı korunur.
- Claude Code için üç küçük hook ekler (`~/.claude/settings.json`): liderin kendi çalışması (dosya düzenleme, test
  çalıştırma, yardımcı başlatma) pencerede canlı görünür. Token harcamaz, sohbete hiçbir şey yazmaz. Sizin hook'larınıza
  dokunulmaz, yedek alınır; `--uninstall` kaldırır.
- `tribaton doctor` çalıştırır, hangi AI'ların şu an çalışabildiğini gösterir.

Global kural kontrolü: Kurulum `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` ve `~/AGENTS.md` dosyalarında Tribaton ile çakışan kuralları arar. Örnek: "Codex'i yalnızca ben söylersem kullan". Bulduklarını dosya ve satır numarasıyla yazar. Böyle bir kuralla kısıtlanan AI, `~/.tribaton/routing.json` içinde kapatılır. Global dosyalarınız değiştirilmez.

- AI'ı yine de açık tutmak için: `--allow codex`
- Kaldırmak için: `--uninstall` (adapter'lar ve PATH girişi silinir, `~/.tribaton` içindeki geçmişiniz kalır)

Diğer seçenekler: `--only claude,codex`, `--dry-run`, `--allow codex,gemini`.

## Açma / kapatma

| Ne yapmak istiyorsunuz? | Nasıl? |
| --- | --- |
| Hepsini başlatmak | `tribaton on` (Claude Code'da `/tribaton on`): AI'ları kontrol eder, pencereyi açar, adresi yazar |
| Hepsini kapatmak | `tribaton off` (Claude Code'da `/tribaton off`): pencere sunucusunu kapatır, çalışan işler kendi biter |
| Pencereyi açmak | `tribaton ui` |
| Hangi adresi kullanır? | `127.0.0.1:7337` (yalnızca bu bilgisayardan erişilir) |
| Pencereyi kapatmak | Pencereyi kapatmanız yeterli. İşler çalışmaya devam eder. |
| Arka plandaki sunucuyu durdurmak | `tribaton ui --stop` (çalışan işler etkilenmez). Portu değiştirmek için `TRIBATON_PORT` kullanılır. |
| Tek bir işi durdurmak | `tribaton stop <id>` veya penceredeki Stop düğmesi |
| Bir AI'ı kapatmak | `~/.tribaton/routing.json` içinde `"enabled": {"codex": false}` |
| Geçmişi temizlemek | `tribaton clean --days 7` (7 günden eski biten işler), `tribaton clean --all` (takibe sıfırdan başla); çalışan işler ve istatistik kalır. Eski geçmiş zaten 14 günde bir kendiliğinden silinir. |
| Her şeyi kaldırmak | `python install.py --uninstall`, sonra `~/.tribaton` klasörünü silin |

## Günlük kullanım

AI'ınıza şunu söyleyin: "bu işi tribaton ile dağıt". Adapter, AI'ın protokolü ([docs/LEAD.md](docs/LEAD.md)) okumasını sağlar.

Her sohbet ayrı bir session'dır. Pencerede tanıyabilmek için ona ad verin:

```bash
tribaton session "payment refactor"
```

En çok kullanılan komutlar (lead bunları kendisi çalıştırır, siz de çalıştırabilirsiniz):

```bash
tribaton doctor                                   # hangi AI'lar açık, hangi modelleri listeliyor
tribaton pick --tier medium --kind code           # bu işi kim alırdı (deneme)
tribaton run audit-docs --tier medium --kind docs --brief brief.md --minutes 15 --workdir .
tribaton race review-api --tier heavy --workers gemini,codex --brief review.md --readonly
tribaton status                                   # worker'lar ve son işler
tribaton show <id>                                # tek bir iş ve raporu
tribaton stop <id>                                # çalışan işi durdur
tribaton retry <id> --worker claude               # briefi aynı veya başka AI'da yeniden çalıştır
tribaton verify <id> --cmd "python -m pytest"     # exit 0 = doğrulandı
tribaton verify <id> --reject "tests fail"        # veya elle reddet
tribaton stats                                    # model başına başarı oranı, süre, token + öneriler
tribaton ui                                       # watch tower penceresi
tribaton session "payment refactor"               # bu sohbetin session adı
tribaton settings --speed fast                    # fast | normal | auto
tribaton settings --worker codex --subagents off --parallel 1
tribaton note "phase 2 started"                   # pencerenin akışına bir satır
tribaton reset                                    # kota bekleme sürelerini temizle
```

Brief en fazla yaklaşık 40 satır olmalıdır:

```
Goal: <tek cümle, istenen sonuç>
Read: <tam dosya veya klasörler>
Edit: <worker'ın değiştirebileceği tek dosya veya klasörler; yalnızca okuma işi için "none">
Do not: <yapılmayacaklar>
Done when: <worker'ın çalıştıracağı komut ve beklenen sonuç>
Report: <son mesajda ne olmalı>
```

## Pencere

```bash
tribaton ui
tribaton ui --size 1400x860
tribaton ui --browser
```

**Genel Bakış** - Liderin hikâyesi (ne üzerinde çalışıyor, şu an ne yapıyor, her iş nereye gitti) kayan bir çizgide; altında worker kartları, çalışan işe tıklayınca canlı adımları açılır.

![Canlı](docs/img/feature-watch.png)

**Akış (Flow)** - Lider, üç AI ve aralarında yer değiştiren işler; bir işe tıklayınca baştan sona yolu açılır. İşlerin soy ağacı: bağımlılıklar, yeniden denemeler, race grupları, fallback zinciri ve değişen dosyalar.

![Yolculuklar](docs/img/feature-tree.png)

**Board** - Lead, her AI için bir şerit ve her iş bir düğüm olarak görünür. Düğmeye tıklayınca rapor, token ve deneme sayısı açılır.

**Geçmiş** - Tüm işler bir tabloda; üstte bugünün sayıları: iş, başarı oranı, liderden alınan token.

![Geçmiş](docs/screenshots/history.png)

**Settings** - Hız modu, AI başına subagent modu, subagent sınırı ve aynı anda çalışan iş sınırı.

![Settings](docs/img/feature-settings.png)

Pencerenin üstündeki session çubuğunda her sohbet için bir çip vardır. Birini seçince tüm görünümler o sohbete göre süzülür.

![Sohbetler](docs/img/feature-sessions.png)

## Hız modları

`tribaton settings --speed fast` gibi ayarlanır, Settings sekmesinden de değiştirilebilir.

| Mod | Anlamı |
| --- | --- |
| `normal` | Her worker tek başına çalışır. |
| `fast` | Worker'lar işi kendi subagent'larıyla böler, aynı anda daha fazla iş çalışır. |
| `auto` | Her worker kendisi karar verir. |

## Token tasarrufu

Worker'lar sizin global talimatlarınız, plugin'leriniz, hook'larınız ve MCP sunucularınız olmadan başlar (lean worker). Yazarın makinesinde ölçüldü (2026-11-30, tek küçük "say ok" istemi):

| Worker | Tam profil | Lean profil (varsayılan) | Tasarruf |
| --- | --- | --- | --- |
| Claude | 62.9k input token | 8.3k | %87 |
| Codex | 23.4k token | 5.4k | %77 |

Tribaton üzerinden gerçek küçük işler (bir dosya yaz, doğrula): Claude 120k -> 27.7k token. Codex 27.8k token / 74 s -> 20.3k / 12 s. Antigravity için henüz lean anahtarı yoktur. Lean modu kapatmak için `"lean_workers": false`.

## Sorun giderme

| Belirti | Çözüm |
| --- | --- |
| `tribaton: command not found` | Yeni bir terminal açın veya `python <TRIBATON>/tribaton.py` kullanın. macOS/Linux'ta `~/.local/bin` PATH'te olmalı. |
| doctor: `codex not signed in` | `codex login` |
| Codex başka pencerede oturumdan düşüyor (`refresh token was revoked`) | Tüm Codex kopyaları tek oturum dosyasını paylaşır; ikisi aynı anda yenilerse oturum iptal edilir. Bir kez `tribaton codex-login` çalıştırın: worker'lar ayrı oturum açar, editör eklentisinin oturumuna hiç dokunmaz (aynı hesap olabilir). Ayrıca Codex başlatmaları aralıklıdır (`codex_start_gap_s`, 15 sn). |
| Bir sohbet "Another chat ... changed" uyarısıyla düzenlemeyi durdurdu | Başka bir sohbet bu dosyayı son 5 dakikada değiştirdi (`edit_hold_min`). Claude dosyayı yeniden okur ve size söyler; ikinci denemede düzenler. Bir Tribaton işinin tuttuğu dosya iş bitene kadar kapalıdır. |
| doctor: `agy lists no models` | `agy` ile bir kez oturum açın. Kota bitmiş olabilir. Kuruluysa Gemini CLI kullanılır. |
| doctor: `gemini CLI not signed in` | `gemini` komutunu bir kez çalıştırıp oturum açın veya `GEMINI_API_KEY` tanımlayın. |
| doctor: `disabled in routing.json` | Kurulumda bir global kural bu AI'ı kısıtlamış. Açmak için `python install.py --allow <ai>` komutunu yeniden çalıştırın. |
| `no worker available` | Hepsi kapalı veya bekleme süresinde. `tribaton doctor` çalıştırın, gerekirse `tribaton reset`. |
| İş `killed` | Zaman limiti doldu. İşi bölün veya `--minutes` değerini artırın (`max_minutes` sınırına kadar). |
| Pencere boş veya `offline` | `tribaton serve` çalıştırıp hatayı okuyun. Port doluysa `TRIBATON_PORT=7400 tribaton ui`. |
| Lead olarak Codex, tribaton'ı çalıştıramıyor | Sandbox `~/.tribaton` erişimini engelliyor. Komuta bir kez izin verin. |

---

**Tribaton** · Yazar: Soner Çakır ([@sonerx7](https://github.com/sonerx7)) · Lisans: AGPL-3.0 ve Commons Clause. Özgürce kullanabilir, inceleyebilir ve geliştirebilirsiniz. Değiştirilen veya barındırılan her kopya aynı koşullarla açık kaynak kalmalıdır. Satışı yasaktır.
