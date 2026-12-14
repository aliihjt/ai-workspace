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
- CI runs the whole setup on ubuntu-24.04; only `main` publishes
  releases/download/linux-latest/AI-Workspace.tar.gz, which installed PCs update from daily.
- Checks: `python3 -m unittest discover -s tests`, `shellcheck -x Setup.sh app/setup.sh app/aiw app/common.sh`.
- Earlier versions are in git history: Fedora Silverblue image (before 2026-12-04), Windows app (before 2026-12-14).
