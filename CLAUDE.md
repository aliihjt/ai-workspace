# AI Workspace — notes for Claude

- A Zorin OS 18 app (Ubuntu 24.04 base, GNOME) that turns the owner's PC into a Claude-first computer:
  Setup.sh › app/setup.sh installs to ~/.local/share/aiworkspace. README.md has the steps. The PC has an NVIDIA card.
- Owner: Persian-speaking, in Iran, not a developer. Answer in simple English with a short Persian summary;
  give numbered copy-paste steps with a "✅ done when …" check. Ask when a request is unclear.
- Google servers are blocked for the owner; GitHub works. Nothing may depend on Google
  (Claude Code comes from the npm registry, fonts from GitHub).
- Scripts are bash with LF line ends and must pass ShellCheck. Per-user installs only: no sudo in the scripts.
  Never change the firewall; never touch disks/partitions.
- Fedora Pad is not part of the Zorin version (the owner's choice).
- "Claude in the desktop" must feel like part of the OS, like Siri (the owner's wish): hold the Windows key (a tap
  still opens Zorin's menu), glowing screen edges, a panel at the bottom, voice + typing, Allow / Don't allow.
  It is the GNOME Shell extension app/shell/claude@aiworkspace (GNOME 46 ESM) + app/assistant/assistant.py
  (stdlib only; Claude Code stream-json with --permission-prompt-tool stdio; offline voice with sherpa-onnx Whisper).
  Also: "Hey Claude" (offline keyword spotter, app/assistant/wake-words.txt), talking back (Piper fa/en), and a
  screen picture (~/AI/.screen/now.png) offered to Claude. All options live in "4lii's Taste" (owner's name for it),
  a Quick Settings tile in the top-right system menu (grouped submenus); settings file ~/.config/aiworkspace/settings,
  also `aiw set`. More: Whisper small for Persian ("Hearing: Accurate"), selected text (PRIMARY) and right-click files
  (app/nautilus/Ask Claude) as context, reminders (`aiw remind`, persistent systemd user timers), memory
  (~/AI/memory.md in the system prompt), quick actions (--allowedTools list in assistant.py), panel history
  ($DATA/history.json), an in-shell search provider ("Ask Claude: …"), and the rainbow (owner's wish): RainbowLayer
  draws moving rainbow edges on every shell PopupMenu (InjectionManager on open) and notification banner, plus a
  background EdgeGlow while Claude works with the panel closed.
  tools/desktop-test.sh tests it on a headless GNOME Shell and takes screenshots.
- CI runs the whole setup on ubuntu-24.04; only `main` publishes
  releases/download/linux-latest/AI-Workspace.tar.gz, which installed PCs update from daily.
- Checks: `python3 -m unittest discover -s tests`, `shellcheck -x Setup.sh app/setup.sh app/aiw app/common.sh`,
  `dbus-run-session -- bash tools/desktop-test.sh shots` (needs gnome-shell).
- Earlier versions are in git history: Fedora Silverblue image (before 2026-12-04), Windows app (before 2026-12-14).
