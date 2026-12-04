# AI Workspace — notes for Claude

- A Windows app (Windows 10 and 11) that turns the owner's PC into a Claude-first computer:
  Setup.bat › app/setup.ps1 installs to %LOCALAPPDATA%\AIWorkspace. README.md has the steps.
- Owner: Persian-speaking, in Iran, not a developer. Answer in simple English with a short Persian summary;
  give numbered copy-paste steps with a "✅ done when …" check. Ask when a request is unclear.
- Google servers are blocked for the owner; GitHub works. Nothing may depend on Google
  (Claude Code comes from the npm registry, fonts and Fedora Pad from GitHub).
- Scripts run in Windows PowerShell 5.1: no PowerShell 7-only syntax; .ps1 files are UTF-8 with BOM and CRLF.
  Prefer per-user installs (no admin). Never change the firewall or Defender; never touch disks/partitions.
- Fedora Pad (tablet, iPhone) lives in github.com/aliihjt/Android-as-ubuntu-keyboard; setup runs its
  windows\setup.ps1. Fix Fedora Pad code there, not here.
- CI runs the whole setup on windows-latest and uploads desktop screenshots; only `main` publishes
  releases/download/windows-latest/AI-Workspace.zip, which installed PCs update from daily.
- Checks: `python3 -m unittest discover -s tests`.
- The retired Linux version (Fedora Silverblue image) is in git history before 2026-12-04's Windows switch.
