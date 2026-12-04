# 🪟 AI Workspace for Windows

**AI Workspace** turns your Windows PC into a **Claude-first** computer:

- ✨ **Ask Claude** (**Ctrl+Alt+A**): tell Claude what to do on the PC, in Persian or English.
  It can open apps, change settings, sort files, install apps and send files to your tablet.
  **It asks before each change.**
- 💬 **Claude app**: the official Claude app if Windows can install it, otherwise Claude in its own window.
- 📱 **Fedora Pad is included**: your tablet and iPhone become keyboard, trackpad and second screen.
- 🇮🇷 **Persian ready**: Persian keyboard and the Vazirmatn font.
- 🔄 **Updates itself** every day and at every log-in. Claude Code updates with it.
- ↩️ **Undo any time**: Start menu › AI Workspace › **Undo AI Workspace**.

It works on **Windows 10 and Windows 11**. You don't need an administrator password for most of it.

> **Not sure which Windows you have?** Press **Win+R**, type `winver`, press **Enter**.

---

## 🚀 Install

### Step 1: Download 📥
Download **[AI-Workspace.zip](https://github.com/aliihjt/ai-workspace/releases/download/windows-latest/AI-Workspace.zip)**.

✅ **Done when** `AI-Workspace.zip` is in your **Downloads** folder.

### Step 2: Unzip 📂
Right-click `AI-Workspace.zip` › **Extract All…** › **Extract**.

✅ **Done when** a folder **AI-Workspace** opens and you see **Setup.bat** in it.

### Step 3: Run the setup ▶️
Double-click **Setup.bat**.
- If Windows says **"Windows protected your PC"**: click **More info** › **Run anyway**.
- It takes about 10 minutes. Leave the black window open.
- When Fedora Pad asks *"Add the Persian keyboard…? (Y/n)"*, press **Enter**.
- If Windows asks *"Do you want to allow this app to make changes?"* (for Git or Python), click **Yes**.

✅ **Done when** the window says **All done** (green). Press any key to close it.

### Step 4: Sign in to Claude 🔑
1. Press **Ctrl+Alt+A** (or double-click **Ask Claude** on the Desktop).
2. Type `/login`, press **Enter**, and sign in with your Claude account in the browser that opens.
3. Open **Claude** (Desktop or Start menu) and sign in there too.

✅ **Done when** you type *"open the Downloads folder"* in Ask Claude and the folder opens.

### Step 5: The tablet 📱
Plug in the tablet and tap **Allow** on it. Fedora Pad installs its app on the tablet.

✅ **Done when** the Fedora Pad app opens on the tablet.

---

## 🧭 Everyday use
| You want to… | Do this |
|---|---|
| Ask Claude to do something | **Ctrl+Alt+A**, then type |
| Chat with Claude | **Claude** on the Desktop or in Start |
| Update now | Start › AI Workspace › **AI Workspace update** |
| See versions | in a terminal: `powershell -File $env:LOCALAPPDATA\AIWorkspace\app\aiw.ps1 status` |
| Remove AI Workspace | Start › AI Workspace › **Undo AI Workspace** |

## 🛟 Problems
| Problem | Fix |
|---|---|
| Setup says something "had problems" | Check the internet, then double-click **Setup.bat** again. It only redoes what's missing. |
| Ctrl+Alt+A does nothing | Use **Ask Claude** on the Desktop. The key works only while that Start menu shortcut exists. |
| Claude can't connect | Claude needs the same connection you use for claude.ai now. |
| What did Setup do? | `%LOCALAPPDATA%\AIWorkspace\setup-log.txt` |

## 🔧 How it works
| Part | Where |
|---|---|
| Setup | [`Setup.bat`](Setup.bat) › [`app/setup.ps1`](app/setup.ps1). Installs to `%LOCALAPPDATA%\AIWorkspace`. |
| The `aiw` command | [`app/aiw.ps1`](app/aiw.ps1): status, update, ask, claude, undo |
| Claude Code | Downloaded straight from the npm registry (no Node.js, no Google servers) into `%LOCALAPPDATA%\AIWorkspace\bin` |
| What Claude knows about this PC | [`app/claude/CLAUDE.md`](app/claude/CLAUDE.md). Your `~\AI\CLAUDE.md` imports it, and you can add your own notes there. |
| Fedora Pad | From [its own repo](https://github.com/aliihjt/Android-as-ubuntu-keyboard) (`windows\setup.ps1`) |
| Build | Every push runs the full setup on a GitHub Windows PC, with pictures of the desktop (Actions › run › **screenshots**). `main` publishes `AI-Workspace.zip`. |

Checks: `python -m unittest discover -s tests`.

*The Linux version (a Fedora Silverblue image) was retired on 2026-12-04. It is still in this repo's history.*
