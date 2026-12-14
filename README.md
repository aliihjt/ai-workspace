# 🐧 AI Workspace for Zorin OS

**AI Workspace** turns your Zorin OS PC into a **Claude-first** computer:

- ✨ **Claude is part of the desktop, like Siri**: **hold the Windows key**. The screen edges glow and Claude rises from the bottom.
  **Talk** (Persian or English) or **type**. A short tap of the Windows key still opens the Zorin menu.
  Claude can open apps, change settings, sort files and install apps.
  **It asks before each change** (Allow / Don't allow), and it never uses your password: when something needs it, Claude shows you the command to paste.
- 🎙️ **Voice works on your PC**: speech-to-text runs offline (no Google, no cloud).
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

It takes about 10 minutes (it downloads about 450 MB, most of it for voice). Leave the window open.

✅ **Done when** the window says **All done** (green).

### Step 3: Sign in to Claude 🔑
1. In the same Terminal, type `claude` and press **Enter**.
2. Type `/login`, press **Enter**, and sign in with your Claude account in the browser that opens.
3. When it says you're signed in, close Terminal.

✅ **Done when** Claude shows a `>` prompt after signing in.

### Step 4: Log out and in once 🔄
Click the power icon › **Log Out**, then log in again. This turns on Claude in the desktop.

✅ **Done when** you **hold the Windows key** for a second, the screen edges glow, and saying *"open the Downloads folder"* opens it after you click **Allow**.

---

## 🧭 Everyday use
| You want to… | Do this |
|---|---|
| Ask Claude to do something | **Hold the Windows key**, then talk or type (or **Ctrl+Alt+A**) |
| Stop talking / close | **Esc**, or click outside |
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
| Holding the Windows key does nothing | Log out and in once after Setup. Still nothing: open the **Extensions** app and turn on **Claude**. |
| Claude didn't hear me | Check the microphone in Settings › Sound › Input. Speak after the edges glow; it stops when you pause. |
| Ctrl+Alt+A does nothing | Check Settings › Keyboard › Keyboard Shortcuts › Custom Shortcuts. |
| Claude can't connect | Claude needs the same connection you use for claude.ai now. |
| What did Setup do? | `~/.local/share/aiworkspace/setup-log.txt` |

## 🔧 How it works
| Part | Where |
|---|---|
| Setup | [`Setup.sh`](Setup.sh) › [`app/setup.sh`](app/setup.sh). Installs to `~/.local/share/aiworkspace`. |
| The `aiw` command | [`app/aiw`](app/aiw): status, update, ask, claude, undo |
| Claude Code | Downloaded straight from the npm registry (no Node.js, no Google servers) into `~/.local/share/aiworkspace/bin` |
| What Claude knows about this PC | [`app/claude/CLAUDE.md`](app/claude/CLAUDE.md). Your `~/AI/CLAUDE.md` imports it, and you can add your own notes there. |
| Claude in the desktop | A GNOME Shell extension, [`app/shell/claude@aiworkspace`](app/shell/claude@aiworkspace): the glow, the panel, holding the Windows key. Follows Zorin's light/dark theme and accent colour. |
| The assistant behind it | [`app/assistant/assistant.py`](app/assistant/assistant.py): talks to Claude Code (stream-json, with your Allow / Don't allow) and listens to the microphone |
| Voice | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) with the Whisper *base* model, both from GitHub, in `~/.local/share/aiworkspace/voice`. Runs offline. |
| Claude chat window | A Chromium-type browser's app window if you have one, otherwise a separate Firefox profile with its toolbars hidden |
| Daily updates | a systemd user timer, `aiworkspace-update.timer` |
| Build | Every push runs the full setup on Ubuntu 24.04 (Zorin OS 18's base), checks the voice, and tests the desktop part on a real GNOME Shell with pictures (Actions › run › **screenshots**). `main` publishes `AI-Workspace.tar.gz`. |

Checks: `python3 -m unittest discover -s tests`. The desktop part: `dbus-run-session -- bash tools/desktop-test.sh shots`.

*Earlier versions: a Fedora Silverblue image (until 2026-12-04) and a Windows app (until 2026-12-14) are in this repo's history.*
