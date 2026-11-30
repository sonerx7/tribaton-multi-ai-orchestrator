# Tribaton · Multi-AI Orchestrator

> **One lead AI conducts Claude Code, OpenAI Codex and Google Gemini as a team.** Smart model routing by job weight,
> token saving, automatic quota fallback, hard time limits and a live dashboard.
> Multi-agent orchestration for Claude, Codex and Gemini CLI / Antigravity.

**Yapımcı / geliştirici:** Soner Çakır · GitHub [@sonerx7](https://github.com/sonerx7)

**Bir lider AI, üç worker: Claude, Codex, Gemini.** Lider işi planlar, brief yazar, `tribaton`'ya verir. tribaton işin
ağırlığına göre o an açık ve en ucuz uygun AI'yi ve modeli seçer, süre sınırıyla çalıştırır, kota biterse
sıradakine geçer, token ve süreyi kaydeder. Lider sonucu kontrol eder ve kabul ya da red eder. Hepsini küçük bir
canlı pencerede izlersin.

```mermaid
flowchart LR
    U([Sen]) --> L{{Lider AI<br/>Claude · Codex · Gemini}}
    L -- brief + tier --> T[tribaton run]
    T -- light --> G1[Gemini Flash]
    T -- medium --> G2[Gemini Hydrogen]
    T -- heavy / code --> C[Codex]
    T -- review / son yedek --> CL[Claude]
    G1 & G2 & C & CL --> R[(~/.tribaton<br/>jobs · events · ledger)]
    R --> W[[tribaton ui<br/>canlı pencere]]
    R --> L
    L -- tribaton verify --> R
```

Neden: lider modelin kotası pahalı. Toplu okuma, araştırma, doküman, test taslağı gibi işler Gemini ve Codex'te
Claude kotasından yemez. Lider yalnız karar verir, brief yazar ve kontrol eder.

## İçindekiler

1. [Ne gerekir](#1-ne-gerekir)
2. [Kurulum: tek komut](#2-kurulum-tek-komut)
3. [Kurulumu AI'na yaptır](#3-kurulumu-aina-yaptır)
4. [Her AI için ayrı kurulum (elle)](#4-her-ai-için-ayrı-kurulum-elle)
5. [Kullanım](#5-kullanım)
6. [Canlı pencere](#6-canlı-pencere)
7. [Yönlendirme: hangi iş hangi AI'ye](#7-yönlendirme-hangi-iş-hangi-aiye)
8. [Güvenlik](#8-güvenlik)
9. [Sorun giderme](#9-sorun-giderme)
10. [Yapı](#10-yapı)

## 1. Ne gerekir

| Gerekli | Ne için | Kontrol |
| --- | --- | --- |
| Python 3.9+ | tribaton'nun kendisi (yalnız standart kütüphane, `pip install` yok) | `python --version` |
| En az bir AI CLI, giriş yapılmış | worker olarak çalışacak AI | `tribaton doctor` |
| Edge veya Chrome (isteğe bağlı) | küçük uygulama penceresi; yoksa normal tarayıcı sekmesi açılır | - |

AI CLI'ları (hangisi varsa o kullanılır, hepsi şart değil):

| AI | CLI | Kurulum | Giriş |
| --- | --- | --- | --- |
| Claude | `claude` (Claude Code) | https://docs.claude.com/claude-code | `claude` bir kez açıp giriş |
| Codex | `codex` | `npm i -g @openai/codex` | `codex login` |
| Gemini | `agy` (Antigravity CLI) **veya** `gemini` (Gemini CLI) | Antigravity kurulumu / `npm i -g @google/gemini-cli` | `agy` bir kez giriş / `gemini` bir kez giriş |

Gemini için `agy` varsa tribaton onu kullanır, çünkü Neon / Hydrogen / Flash modellerini hesabın listesinden seçebilir.
`agy` yoksa ya da model listelemiyorsa `gemini` CLI'ya düşer.

## 2. Kurulum: tek komut

```bash
git clone https://github.com/<hesabın>/tribaton.git
cd tribaton
```

**Windows (PowerShell):**

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

**macOS / Linux:**

```bash
sh install.sh
```

Kurulum şunları yapar ve başka hiçbir şeye dokunmaz:

- `tribaton` komutunu PATH'e ekler (Windows: kullanıcı PATH'ine `tribaton\bin`; macOS/Linux: `~/.local/bin/tribaton` linki).
- Her AI'ye lider adaptörünü yazar. Adaptör, `docs/LEAD.md` protokolünü gösteren kısa bir nottur:

  | AI | Nereye | Nasıl |
  | --- | --- | --- |
  | Claude Code | `~/.claude/skills/tribaton/SKILL.md` | yeni skill dosyası |
  | Codex | `~/.codex/AGENTS.md` | `<!-- tribaton:begin -->` ... `<!-- tribaton:end -->` bloğu eklenir, dosyanın geri kalanı korunur |
  | Gemini CLI / Antigravity | `~/.gemini/GEMINI.md` | aynı işaretli blok |

- **Global kural kontrolü:** `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` ve `~/AGENTS.md`
  içinde Tribaton'la çakışan kural arar (ör. "Codex yalnız ben söyleyince", "subagent kullanma"). Bulduğunu dosya ve
  satır numarasıyla yazar. Bir AI'yi kısıtlayan kural varsa o AI'yi `~/.tribaton/routing.json` içinde kapatır.
  Global dosyalara dokunmaz. Kuralı bilerek aşmak için: `--allow codex`.
- Sonunda `tribaton doctor` çalışır ve hangi AI'nin şu an iş alabildiğini yazar.

Seçenekler: `--only claude,codex` (yalnız bazıları), `--dry-run` (ne değişeceğini göster), `--allow codex,gemini` (global kurala rağmen açık tut), `--uninstall` (adaptörleri
ve PATH girdisini kaldır; `~/.tribaton` durumu kalır). Yeni bir terminal aç, sonra `tribaton doctor`.

## 3. Kurulumu AI'na yaptır

Repoyu klonla, klasörde AI'ni aç (Claude Code, Codex ya da Gemini CLI) ve şunu yapıştır:

> Bu klasör `tribaton`: lider AI'nin işleri Claude, Codex ve Gemini worker'larına dağıttığı bir sistem. README.md'yi
> oku. Sonra: (1) `python --version` ile Python 3.9+ olduğunu doğrula. (2) `python install.py --dry-run` çalıştır,
> çıktıyı bana göster. (3) Onaylarsam `python install.py` çalıştır. (4) `python tribaton.py doctor` çıktısındaki her
> `NO` satırı için README'nin 9. bölümündeki çözümü bana söyle; giriş gerektiren adımları benim yapmam gerekir,
> şifre ya da anahtar isteme. (5) `python -m unittest discover -s tests` çalıştır ve sonucu bildir.

Kurulumdan sonra herhangi bir AI'ye "bu işi tribaton ile dağıt" demen yeterli; adaptör protokolü ona okutur.

## 4. Her AI için ayrı kurulum (elle)

Kurulum script'i kullanmak istemezsen her parçayı elle koy. `<TRIBATON>` repo klasörünün tam yolu (eğik çizgiyle,
ör. `C:/Users/ben/tribaton`).

**Ortak (bir kez):** `<TRIBATON>/bin` klasörünü PATH'e ekle. Ya da her yerde `python <TRIBATON>/tribaton.py` yaz.

**Claude Code (lider olacaksa):**

1. `~/.claude/skills/tribaton/` klasörünü aç.
2. `adapters/claude/SKILL.md` dosyasını oraya kopyala, içindeki `{{TRIBATON_ROOT}}` yerine `<TRIBATON>` yaz.
3. Claude Code'u yeniden başlat. `/skills` listesinde `tribaton` görünür.

**Codex (lider olacaksa):**

1. `adapters/codex/AGENTS.md` içeriğini `~/.codex/AGENTS.md` sonuna ekle (dosya yoksa oluştur), `{{TRIBATON_ROOT}}` yerine
   `<TRIBATON>` yaz.
2. Codex sandbox'ı `~/.tribaton` yazmayı ve ağı kısıtlıyorsa `tribaton` komutuna bir kez izin ver.

**Gemini CLI / Antigravity (lider olacaksa):**

1. `adapters/gemini/GEMINI.md` içeriğini `~/.gemini/GEMINI.md` sonuna ekle, `{{TRIBATON_ROOT}}` yerine `<TRIBATON>` yaz.
2. Varsayılan modda shell komutları onay ister; `tribaton` için oturum başına bir kez izin ver.

**Yalnız worker olacaksa** hiçbir adaptör gerekmez: CLI kurulu ve giriş yapılmış olsun, yeter.

## 5. Kullanım

Lider AI bunları kendisi çalıştırır. Elle de kullanılabilir.

```bash
tribaton doctor                              # hangi AI açık, hangi modeller var (kısa hali: tb doctor)
tribaton pick --tier medium --kind code          # bu işi kim alır (çalıştırmadan)
tribaton run audit-docs --tier medium --kind docs --brief brief.md --minutes 15 --workdir .
tribaton status                                  # worker'lar ve son işler
tribaton show <id>                               # bir işin raporu
tribaton verify <id> --cmd "python -m pytest"    # kontrol: exit 0 = verified
tribaton verify <id> --reject "testler kırık"    # ya da elle
tribaton ui                                      # canlı pencere
tribaton note "faz 2 başladı"                    # pencerenin akışına not
tribaton reset                                   # kota bekleme sürelerini sıfırla
```

Brief şablonu (en fazla ~40 satır):

```
Goal: <tek cümle, istenen sonuç>
Read: <tam dosya / klasör yolları>
Edit: <worker'ın değiştirebileceği tek yerler; salt okuma ise "none">
Do not: <yapmayacakları>
Done when: <worker'ın çalıştırıp raporlayacağı komut ve beklenen sonuç>
Report: <son mesajda olması gerekenler>
```

`tribaton run` iş bitene kadar bekler ve tek satır JSON basar: `id`, `status`, `worker`, `model`, `seconds`, `tokens`, `out`.
Lider onu arka planda başlatır ve aynı anda birkaç iş yürütebilir. `--after <id>` bir işi diğerinin bitmesine bağlar;
pencerede bağımlılık oku olarak görünür.

Lider protokolünün tamamı: [docs/LEAD.md](docs/LEAD.md).

## 6. Canlı pencere

```bash
tribaton ui              # 460x760 küçük uygulama penceresi (Edge / Chrome --app)
tribaton ui --size 900x700
tribaton ui --browser    # normal tarayıcı sekmesi
```

- Üstte lider ve üç worker: açık mı, kaç iş yürütüyor, kota beklemesinde mi, harcadığı token.
- Ortada graf: lider düğümü, her AI için bir şerit, her iş bir kart (model, tier, durum, süre). Çalışan işin kenarı
  akar; `verified` yeşil, `failed`/`killed` kırmızı, `rejected` turuncu. Karta tıkla: rapor, token, zamanlar.
- Altta proje filtresi ve olay akışı (başladı, bitti, yedeğe geçti, doğrulandı, uyarı).

Pencere yalnız `127.0.0.1:7337` dinler (`TRIBATON_PORT` ile değişir), dışarıya açık değildir. Sunucu ilk `tribaton ui` ile
arka planda başlar. **VS Code içinde:** `Ctrl+Shift+P` > `Simple Browser: Show` > `http://127.0.0.1:7337`.
Demo verisiyle görmek için: `ui/index.html?demo=1` dosyasını tarayıcıda aç.

## 7. Yönlendirme: hangi iş hangi AI'ye

`config/routing.json` (kişisel kopya: `~/.tribaton/routing.json`, varsa o kazanır):

| Tier | Ne için | Sıra (ilk açık olan alır) |
| --- | --- | --- |
| `light` | arama, liste, format, basit kontrol | Gemini Flash > Gemini CLI > Claude Haiku |
| `medium` | rutin kod, doküman, denetim, araştırma | Gemini Hydrogen > Codex (medium) > Claude Sonnet |
| `heavy` | planlama isteyen çok adımlı iş, eleştiri | Codex (high) > Gemini Neon/Hydrogen > Claude Opus |

| `--kind` | Öne geçen |
| --- | --- |
| `code`, `test` | Codex |
| `research`, `docs`, `bulk` | Gemini |
| `review`, `design` | Claude |

- Gemini modelleri regex listesidir (`neon-high$|neon|hydrogen-high$`). tribaton bunları hesabın `agy models` listesiyle
  eşler; hesapta Neon yoksa sıradakini alır. Uydurma model adı hiç seçilmez.
- Claude worker, Claude lider ile aynı kotayı harcar; bu yüzden her tier'da son yedektir.
- Bir AI'yi tamamen kapatmak: `"enabled": {"codex": false}`.
- Kota bitince / giriş yoksa (ilk 2 dakikada `429`, `quota`, `rate limit`, `not logged in` gibi hata): o AI
  `cooldown_minutes` (30) dakika dinlenir, iş otomatik sıradakine geçer.

Bu makinede ölçülen (2026-11-30, aynı küçük iş, `light` tier):

| Worker | Model | Süre | Token |
| --- | --- | --- | --- |
| Gemini (agy) | gemini-3.8-flash-medium | 15 s | 19.8k |
| Claude | haiku | 10 s | 120.4k (çoğu cache okuma; kullanıcı CLAUDE.md ve eklentileri yüklenir) |
| Codex | varsayılan (gpt-6.2-sol) | 74 s | 27.8k |

## 8. Güvenlik

- **Hiçbir worker commit, push, tag, merge ya da pull request yapmaz.** Kural metni her brief'in başına eklenir
  ([rules/WORKER_RULES.md](rules/WORKER_RULES.md)). Claude için git yazma komutları `--disallowedTools` ile,
  Antigravity için [config/agy-settings.json](config/agy-settings.json) deny listesiyle de kapalıdır. Codex ve Gemini
  CLI'da yalnız kural metni ve kendi sandbox'ları vardır. İş sırasında git HEAD değişirse akışta uyarı çıkar.
- Worker'lar `.env` okumaz (Claude ve Antigravity'de deny listesi). Brief'e anahtar, `.env` değeri ya da kişisel veri
  yazma.
- Worker'lar izin sormadan çalışır (headless mod bunu gerektirir). Asıl sınır brief'in `Edit` satırı ve liderin
  sonradan diff kontrolüdür. Bu yüzden `tribaton verify` adımı atlanmaz.
- Her iş `--minutes` + 90 saniyede süreç ağacıyla birlikte öldürülür.

## 9. Sorun giderme

| Belirti | Çözüm |
| --- | --- |
| `tribaton: command not found` | Yeni terminal aç. Hâlâ yoksa `python <TRIBATON>/tribaton.py ...` kullan ya da PATH'i kontrol et. |
| doctor: `codex not signed in` | `codex login` |
| doctor: `agy lists no models` | `agy` ile bir kez giriş yap; kota bitmiş olabilir. `gemini` CLI kuruluysa o kullanılır. |
| doctor: `gemini CLI not signed in` | `gemini` bir kez çalıştırıp giriş yap ya da `GEMINI_API_KEY` ortam değişkenini ayarla. |
| doctor: `claude CLI not found` | Claude Code'u kur; worker olarak gerekmezse `"enabled": {"claude": false}`. |
| `no worker available` | Hepsi kapalı ya da kota beklemesinde. `tribaton doctor`, gerekirse `tribaton reset`. |
| İş `killed` | Süre yetmedi: işi böl ya da `--minutes` artır (en fazla `max_minutes`). |
| Pencere boş / `offline` | `tribaton serve` elle çalıştır, hata mesajına bak; port doluysa `TRIBATON_PORT=7400 tribaton ui`. |
| Codex lider, tribaton çalışmıyor | Codex sandbox'ı `~/.tribaton` yazmayı engelliyor: komuta bir kez izin ver. |

## 10. Yapı

```
tribaton.py                 CLI + yönlendirme + çalıştırıcı + pencere sunucusu (tek dosya, stdlib)
config/routing.json     tier / kind / model sırası, kota bekleme süresi
config/agy-settings.json Antigravity deny listesi
rules/WORKER_RULES.md   her işin başına eklenen worker kuralları
docs/LEAD.md            lider protokolü (tek kaynak; adaptörler buna işaret eder)
adapters/{claude,codex,gemini}/  her AI'nin lider adaptörü
ui/index.html           canlı pencere (tek dosya, kütüphane yok)
install.py / .ps1 / .sh kurulum
tests/                  çevrimdışı testler: python -m unittest discover -s tests
~/.tribaton/                durum: jobs/<id>/{job.json,brief.md,out.txt,raw.txt}, events.jsonl, ledger.tsv, workers.json
```

Yeni bir AI eklemek: `tribaton.py` içinde `probe`, `build_cmd`, `parse_output` fonksiyonlarına bir dal, `routing.json`'a
aday satırları, `adapters/<ai>/` altına adaptör ve `install.py` `TARGETS` girdisi.

---

**Tribaton** · Yapımcı ve geliştirici: **Soner Çakır** ([@sonerx7](https://github.com/sonerx7)) · © 2026 · Tüm hakları saklıdır.
