# 🐧 AI Workspace for Zorin OS

**AI Workspace** turns your Zorin OS PC into a **Claude-first** computer:

- ✨ **Ask Claude** (**Ctrl+Alt+A**): tell Claude what to do on the PC, in Persian or English.
  It can open apps, change settings, sort files and install apps.
  **It asks before each change**, and it never uses your password: when something needs it, Claude shows you the command to paste.
- 💬 **Claude app**: Claude in its own window, without tabs or address bar.
- 🇮🇷 **Persian ready**: Persian keyboard (switch with **Super+Space**) and the Vazirmatn font.
- 🔄 **Updates itself** every day and after every log-in. Claude Code updates with it.
- ↩️ **Undo any time**: app menu › **Undo AI Workspace**.

It's made for **Zorin OS 18** (it also works on Ubuntu 24.04 and other GNOME desktops).
It installs for your user only: **no password needed**.

---

## 🚀 Install

### Step 1: Open Terminal ⌨️
Press **Ctrl+Alt+T**.

✅ **Done when** a black window with a blinking cursor opens.

### Step 2: Paste one line ▶️
Copy this line, paste it into Terminal (**Ctrl+Shift+V**) and press **Enter**:

```bash
cd ~/Downloads && wget -O AI-Workspace.tar.gz https://github.com/aliihjt/ai-workspace/releases/download/linux-latest/AI-Workspace.tar.gz && tar -xzf AI-Workspace.tar.gz && bash AI-Workspace/Setup.sh
```

It takes about 5 minutes. Leave the window open.

✅ **Done when** the window says **All done** (green).

### Step 3: Sign in to Claude 🔑
1. Press **Ctrl+Alt+A** (or double-click **Ask Claude** on the Desktop).
   If the Desktop asks, click **Allow Launching** once.
2. Type `/login`, press **Enter**, and sign in with your Claude account in the browser that opens.
3. Open **Claude** (Desktop or app menu) and sign in there too.

✅ **Done when** you type *"open the Downloads folder"* in Ask Claude and the folder opens.

---

## 🧭 Everyday use
| You want to… | Do this |
|---|---|
| Ask Claude to do something | **Ctrl+Alt+A**, then type |
| Chat with Claude | **Claude** on the Desktop or in the app menu |
| Type in Persian | **Super+Space** switches the keyboard |
| Update now | app menu › **AI Workspace update** |
| See versions | in Terminal: `aiw status` |
| Remove AI Workspace | app menu › **Undo AI Workspace** |

## 🛟 Problems
| Problem | Fix |
|---|---|
| Setup says something "had problems" | Check the internet, then run `bash ~/Downloads/AI-Workspace/Setup.sh` again. It only redoes what's missing. |
| `aiw` or `claude`: "command not found" | Close Terminal and open it again (or log out and in once). |
| Ctrl+Alt+A does nothing | Use **Ask Claude** on the Desktop, or check Settings › Keyboard › Keyboard Shortcuts › Custom Shortcuts. |
| Claude can't connect | Claude needs the same connection you use for claude.ai now. |
| What did Setup do? | `~/.local/share/aiworkspace/setup-log.txt` |

## 🔧 How it works
| Part | Where |
|---|---|
| Setup | [`Setup.sh`](Setup.sh) › [`app/setup.sh`](app/setup.sh). Installs to `~/.local/share/aiworkspace`. |
| The `aiw` command | [`app/aiw`](app/aiw): status, update, ask, claude, undo |
| Claude Code | Downloaded straight from the npm registry (no Node.js, no Google servers) into `~/.local/share/aiworkspace/bin` |
| What Claude knows about this PC | [`app/claude/CLAUDE.md`](app/claude/CLAUDE.md). Your `~/AI/CLAUDE.md` imports it, and you can add your own notes there. |
| Claude window | A Chromium-type browser's app window if you have one, otherwise a separate Firefox profile with its toolbars hidden |
| Daily updates | a systemd user timer, `aiworkspace-update.timer` |
| Build | Every push runs the full setup on Ubuntu 24.04 (Zorin OS 18's base). `main` publishes `AI-Workspace.tar.gz`. |

Checks: `python3 -m unittest discover -s tests`.

*Earlier versions: a Fedora Silverblue image (until 2026-12-04) and a Windows app (until 2026-12-14) are in this repo's history.*
