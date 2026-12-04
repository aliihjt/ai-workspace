# 🖥️ AI Workspace — your own Linux for the laptop

**AI Workspace** is Fedora with Claude at the centre. It works like ChromeOS:

- 🔄 **Updates itself.** GitHub builds a fresh copy every night. The laptop downloads it in the
  background and uses it after the next restart.
- ⏪ **One-step undo.** The previous version always stays. If an update breaks something, you go back.
- ✨ **Claude everywhere.** There's a **Claude** window and **Ask Claude** (Ctrl+Alt+Space).
  Ask Claude can open apps, change settings, sort files, install apps and send files to the tablet.
  It asks before each change.
- 📱 **Fedora Pad is already inside.** Plug in the tablet and it works.
- 🇮🇷 **Persian ready.** The Persian keyboard is there from the start (Ctrl+Super+Space switches language).
  The Vazirmatn font is included.
- 🍎 **macOS look**, like now. 🪟 **Windows stays.** Use the **Restart to Windows** app.

## 🧱 What it is made of
| Layer | What |
|---|---|
| Core | **Fedora Silverblue 44**: Fedora's image edition (Linux kernel, GNOME on Wayland) |
| Updates | `rpm-ostree`: a whole new copy each time, the previous copy kept for undo |
| Added | Claude window (Chromium), Claude Code ("Ask Claude"), Fedora Pad, Persian, macOS look, the `ai-workspace` command |
| Built by | GitHub Actions ([`build.yml`](.github/workflows/build.yml)) from [`Containerfile`](Containerfile), every night. Fedora Pad comes from [its own repo](https://github.com/aliihjt/Android-as-ubuntu-keyboard) (`main`). The laptop downloads it from `ghcr.io/aliihjt/ai-workspace:44`. |

**One difference from normal Fedora:** `sudo dnf install` does not work. Get apps from **Software**
(Flathub), or ask Claude to install them.

---

## 🚀 Install (replaces your Fedora, keeps Windows)

### Step 1 — Back up your files 💾
Plug in a USB disk or external drive (with enough free space). In the Terminal:
```bash
ls /run/media/$USER/
```
This shows the drive's name. Put it in place of `DRIVE` below, then run:
```bash
rsync -a --info=progress2 --exclude .cache ~/ "/run/media/$USER/DRIVE/home-backup/"
```
✅ **Done when** the command ends without errors and `ls "/run/media/$USER/DRIVE/home-backup/Documents"` shows your files.

### Step 2 — Make the installer USB stick 🔌
Use a **different** USB stick (8 GB or more). **Everything on it will be erased.**
```bash
sudo dnf install -y mediawriter
```
Open **Fedora Media Writer**. Choose **Download automatically**, then **Fedora Silverblue** (under
*Atomic Desktops*), version **44**, then your USB stick. Click **Write**.
✅ **Done when** Media Writer says **Finished**.

### Step 3 — Install Fedora Silverblue 🧑‍💻
1. Restart the laptop. While it starts, press the boot-menu key (usually **F12**; on some laptops
   **F9**, **F11** or **Esc**). Pick the USB stick.
2. Choose **Install Fedora Silverblue**.
3. When it asks **where** to install, pick the option that **keeps Windows**. It may be called
   *Share disk with other operating system* or *Reclaim space*. **Delete only the old Fedora parts**:
   - ❌ delete: the big **btrfs** part (named *fedora*) and the small **ext4** part (*/boot*, about 1 GB)
   - ✅ keep: **ntfs** (Windows), **EFI System** (100–600 MB), and anything named *Recovery*
4. **Not sure?** Stop, take a photo of the screen and send it to me before you click anything.
5. Finish the install and restart. Remove the USB stick.

✅ **Done when** the laptop starts into Fedora and you have created your user (use the same user name as before).

### Step 4 — Turn it into AI Workspace ✨
Connect to Wi-Fi. Open **Terminal** and run:
```bash
rpm-ostree rebase ostree-unverified-registry:ghcr.io/aliihjt/ai-workspace:44
```
It downloads about 3 GB. Then:
```bash
systemctl reboot
```
✅ **Done when** Settings › System › About says **AI Workspace (Fedora 44)**.

### Step 5 — First log-in 🧩
A window called **AI Workspace first setup** opens by itself.
- Type your password once when it asks.
- It sets up Fedora Pad, the macOS look and Claude. This takes about 5 minutes.
- At the end, **log out and back in**.

✅ **Done when** the window says **All done**. If it reports a problem, check the internet, then run `ai-workspace setup`.

### Step 6 — Put your files back 📂
With the backup drive plugged in:
```bash
for d in Documents Downloads Pictures Music Videos Desktop; do
  rsync -a --info=progress2 "/run/media/$USER/DRIVE/home-backup/$d/" ~/"$d"/
done
```
✅ **Done when** your files are back in Files.

### Step 7 — Claude and the tablet 🤝
1. Press **Ctrl+Alt+Space**. "Ask Claude" opens. Type `/login` and sign in with your Claude account.
2. Open **Claude** in the Dock and sign in there too.
3. Plug in the tablet. The setup window printed a **new password** for the screen. In **Windows App**
   on the tablet, edit the PC `127.0.0.1` and put in that password.
   You can see the password again with: `cat ~/.config/tabletdesk/rdp-password`

✅ **Done when** Ask Claude answers "open Files" by opening Files, and the tablet shows the laptop screen.

---

## 🧭 Everyday use
| You want to… | Do this |
|---|---|
| Ask Claude to do something | **Ctrl+Alt+Space** (or **Ask Claude** in the Dock) and type, in Persian or English |
| Chat with Claude | **Claude** in the Dock |
| See your version / if an update is waiting | `ai-workspace status` |
| Update now | `ai-workspace update`, then restart |
| Undo the last update | `ai-workspace rollback`, then restart. Or pick the older entry in the start-up menu. |
| Go to Windows | **Restart to Windows** app (or `ai-workspace windows`) |
| Run the first setup again | `ai-workspace setup` |
| Install an app | **Software** app, or ask Claude |

## 🛟 Problems
| Problem | Fix |
|---|---|
| Step 4 says *unauthorized* or *denied* | The image isn't public yet. On GitHub: your profile › **Packages** › **ai-workspace** › **Package settings** › **Change visibility** › **Public**. |
| Windows is not in the start-up menu | Use **Restart to Windows**, or press the boot-menu key (F12…) while the laptop starts |
| Something broke after an update | `ai-workspace rollback`, then restart |
| Claude can't connect | Claude needs the same connection you use for claude.ai now |
| Fedora Pad doesn't start | `journalctl --user -u tabletdesk -n 50`, or ask Claude: "why isn't Fedora Pad working?" |

## 🔧 For developers
- Build locally: `podman build -t ai-workspace .`
- Checks: `python3 -m unittest discover -s tests`
- Every push builds and checks the image. Pushes to `main` and the nightly run publish `:44`, `:latest`
  and a dated tag such as `:44-20261204`. To pin a day: `rpm-ostree rebase ostree-unverified-registry:ghcr.io/aliihjt/ai-workspace:44-20261204`.
- Files added to the system live in [`files/`](files), with the same paths as on the laptop.
- Claude's instructions for controlling the PC: [`files/usr/share/ai-workspace/claude/CLAUDE.md`](files/usr/share/ai-workspace/claude/CLAUDE.md).
  Each person's `~/AI/CLAUDE.md` imports it and can add their own notes.
