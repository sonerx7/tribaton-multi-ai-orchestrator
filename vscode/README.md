# Tribaton – Multi-AI Orchestrator for VS Code

Let one Claude Code or Codex chat delegate jobs to Claude, Codex and Gemini workers, and turn it on or off per chat with a single click.

![Tribaton dashboard](https://raw.githubusercontent.com/sonerx7/tribaton-multi-ai-orchestrator/main/docs/img/hero.png)

Tribaton is a Python CLI that lets one lead AI chat, such as Claude Code, delegate jobs to Claude, Codex or Gemini worker CLIs. This extension is the control surface inside VS Code. It does not replace the CLI: Tribaton must be installed.

## What you get

- **Editor title bar button.** A Tribaton button sits next to the Claude Code button. One click turns Tribaton on or off for this chat only (Claude Code or Codex). Other chats are not affected.
- **Icon states.** Colored icon: on. Grey icon: off. Clock icon: a change is waiting for running jobs.
- **Status bar item.** Shows off, on with the profile name, running and waiting job counts for this chat, or pending. The tooltip shows the chat title, short id, profile, jobs, the lead's current step, and links to toggle, the menu and the dashboard.

## Which chat is "this chat"

- If a Claude Code chat is the active editor tab, its tab title is matched to the chat's title.
- Otherwise (chat in the sidebar), it is the chat in this folder where you typed last.
- The status bar tooltip always names the chat it controls.
- **Choose another chat** pins a chat for this window. **Follow the active chat** removes the pin.

## New chats

With "New chats: off", new chats start off. With "on", every chat may delegate unless you turn it off. The setting is stored in Tribaton. Change it from the menu or with `tribaton chat --default off|on`.

Turning a chat on starts Tribaton if it is not running (`tribaton.startOnEnable`, default true).

## Menu

Click the status bar item to:

- turn Tribaton on or off for this chat
- set the profile for this chat: Auto, Economy, Balanced, Quality
- apply or cancel a waiting change
- choose another chat, or follow the active chat
- set new chats on or off
- start a new chat with Claude or Codex as lead; Tribaton turns on in it when you send its first message
- open the Tribaton dashboard (jobs, workers, this chat's settings) in a VS Code tab
- stop Tribaton (all chats) or start it
- refresh

## Running jobs are never stopped

If the chat has running jobs when you change it, choose **Apply when they finish** (recommended) or **Apply to new jobs now**.

## Requirements

- Tribaton 4.2 or later and Python 3.9+
- The Claude Code or Codex extension, for chats

Not installed yet? Run the command **Tribaton: Install Tribaton**. It opens a terminal with the install commands typed in but not run: `git clone https://github.com/sonerx7/tribaton-multi-ai-orchestrator.git` into `~/Documents/tribaton`, then `python install.py`. Review them and press Enter.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `tribaton.scriptPath` | auto | Absolute path to Tribaton, when auto-discovery fails |
| `tribaton.pythonPath` | auto | Absolute path to Python, when auto-discovery fails |
| `tribaton.editorButton` | true | Show the title-bar button |
| `tribaton.statusBar` | true | Show the status bar item |
| `tribaton.startOnEnable` | true | Start Tribaton when you turn a chat on |
| `tribaton.dashboardIn` | vscode | Open the dashboard in a VS Code tab (`vscode`) or a browser window (`browser`) |
| `tribaton.language` | auto | `auto`, `en` or `tr` |

## Privacy

The extension calls no model and sends nothing over the network. To find which chat you are in, it reads only the title and the last prompt time of each chat of the open folder: Claude Code chats under `~/.claude/projects`, Codex threads of the last three weeks under `~/.codex/sessions` (a Codex thread has no stored title, so the first words of its first prompt stand in). It keeps nothing else from those files and sends nothing anywhere. Tribaton state lives in `~/.tribaton`.

## Limits

- Disabled in untrusted workspaces.
- Codex chats are found by their last prompt; Codex threads started by Tribaton's own workers (`codex exec`) are skipped.
- Gemini CLI and Antigravity chats are not detected automatically. Run `tribaton session "Title"` in such a chat once; it then appears in **Choose another chat**.

---

## Türkçe

Tribaton, tek bir lider AI sohbetinin (örneğin Claude Code) işleri Claude, Codex veya Gemini işçi CLI'larına devretmesini sağlayan bir Python CLI'dır. Bu eklenti, o sohbetler için VS Code içinde bir kontrol yüzeyidir. Tribaton'un kurulu olması gerekir.

- **Başlık çubuğu düğmesi:** Claude Code düğmesinin yanındaki Tribaton düğmesi, yalnızca bu Claude Code sohbeti için Tribaton'u açar veya kapatır. Renkli simge: açık. Gri: kapalı. Saat: çalışan işler bitince uygulanacak bir değişiklik bekliyor.
- **"Bu sohbet" nasıl bulunur:** Aktif sekme bir Claude Code sohbetiyse sekme başlığı sohbet başlığıyla eşleşir. Değilse (kenar çubuğu) bu klasörde en son yazdığınız sohbet seçilir. Durum çubuğu ipucu hangi sohbeti yönettiğini her zaman yazar. "Başka sohbet seç" bu pencere için sabitler, "Aktif sohbeti izle" sabitlemeyi kaldırır.
- **Yeni sohbetler:** "Yeni sohbetler: kapalı" seçiliyse kapalı başlar; "açık" ise siz kapatmadıkça her sohbet iş devredebilir. Menüden veya `tribaton chat --default off|on` ile değişir. Sohbeti açmak, çalışmıyorsa Tribaton'u başlatır (`tribaton.startOnEnable`).
- **Menü:** Aç/kapat, bu sohbetin profili, bekleyen değişikliği uygula veya iptal et, sohbet seç, yeni sohbet varsayılanı, lider Claude veya Codex ile yeni sohbet (ilk mesajda Tribaton açılır), Tribaton paneli (VS Code sekmesinde), Tribaton'u durdur/başlat, yenile.
- **Çalışan işler:** Değişiklik sırasında iş varsa "Bitince uygula" (önerilen) veya "Yeni işlere şimdi uygula" seçilir. Çalışan işler asla durdurulmaz.
- **Gereksinimler:** Tribaton 4.2+ ve Python 3.9+; sohbetler için Claude Code veya Codex eklentisi. **Tribaton: Install Tribaton** komutu kurulum komutlarını terminale yazar ama çalıştırmaz; inceleyip Enter'a basarsınız.
- **Gizlilik:** Eklenti model çağırmaz, ağa veri göndermez. Hangi sohbette olduğunuzu bulmak için açık klasörün sohbetlerinden yalnızca başlığı ve son mesaj zamanını okur: Claude Code için `~/.claude/projects`, Codex için son üç haftanın `~/.codex/sessions` kayıtları (Codex başlık saklamadığı için ilk mesajın ilk kelimeleri başlık olur). Başka bir şey tutmaz, hiçbir yere göndermez. Tribaton durumu `~/.tribaton` içindedir.
- **Sınırlar:** Güvenilmeyen çalışma alanlarında devre dışıdır. Codex sohbetleri son mesaja göre bulunur; Tribaton'un kendi Codex işçi işleri (`codex exec`) sayılmaz. Gemini CLI ve Antigravity sohbetleri otomatik bulunmaz: o sohbette bir kez `tribaton session "Başlık"` çalıştırınca **Başka sohbet seç** listesinde görünür.
