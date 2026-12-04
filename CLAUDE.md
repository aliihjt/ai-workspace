# AI Workspace — notes for Claude

- The owner's own Linux for their laptop: Fedora Silverblue 44 image + Claude + Fedora Pad. Guide: README.md.
- Owner: Persian-speaking, in Iran, not a developer. Answer in simple English with a short Persian summary;
  give numbered copy-paste steps with a "✅ done when …" check. Ask when a request is unclear.
- Google servers are blocked for the owner; GitHub works. Nothing on the laptop may depend on Google.
- The laptop dual-boots Windows: never touch other partitions; scripts never change the firewall.
- Fedora Pad (tablet, iPhone, hub) lives in github.com/aliihjt/Android-as-ubuntu-keyboard. The image
  clones its `main` at build time; fix Fedora Pad code there, not here.
- `files/` is copied onto the system as is (same paths). Every push builds and checks the image;
  only `main` (and the nightly run) publishes ghcr.io/aliihjt/ai-workspace:44.
- Checks: `python3 -m unittest discover -s tests` and `ruff check .`.
