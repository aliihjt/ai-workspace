**The whole system, for a PC without Zorin OS.** This is a beta: it was installed and started in a virtual PC before it was put here, but it has seen few real PCs.

⚠️ **Installing can erase the disk.** Copy your files to another place first. "Try 4lii OS" starts it from the USB stick and changes nothing.

**You need:** a 64-bit Intel or AMD PC with 4 GB of memory and 40 GB of disk, and an empty USB stick of 8 GB or more (it will be erased).

### 1. Download
**Easiest, one file:** the ISO from [SourceForge](@SF@), with `check-on-windows.bat` or the `.sha256` file to check it. Then go on with step 3.

**From here, in parts:** all three parts (`.iso.001`, `.iso.002`, `.iso.003`) and `join-on-windows.bat` from **Assets** below, into one empty folder.

### 2. Join them
- **Windows:** double-click `join-on-windows.bat`. It joins the parts and checks the result. If Windows warns about it, choose More info, then Run anyway.
- **Linux:** open a terminal in that folder and paste:
```bash
cat 4lii-OS-@V@.iso.0?? > 4lii-OS-@V@.iso && sha256sum -c 4lii-OS-@V@.iso.sha256
```
✅ Done when it says **OK**. If not, a part is damaged: download the parts again.

### 3. Make the USB stick
- **Windows:** with [Rufus](https://github.com/pbatard/rufus/releases): choose the stick and the ISO, then Start.
- **Linux:** open the ISO with **Disks** (Restore Disk Image) and choose the stick.

### 4. Start from it
Restart with the stick in, and open the start menu of your PC (often F12, F9, F8 or Esc). Choose **Try or install 4lii OS**.

After the installation, Claude Code downloads by itself when there is internet. Claude needs an account that includes Claude Code; everything else works without one.

**Tell us how it went:** [write here](https://github.com/aliihjt/ai-workspace/issues), with the name of your PC and its graphics card.

SHA-256 of the whole ISO: `@SUM@`

---
Free software (GPL-3.0 and the licences of its packages, in `/usr/share/doc`). Built on Zorin OS and Ubuntu, not made or endorsed by them or by Anthropic. Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd. Source code: this repository (`app/iso` shows how the ISO is made), https://packages.zorinos.com and https://archive.ubuntu.com/ubuntu. How it was tested: @RUN@
