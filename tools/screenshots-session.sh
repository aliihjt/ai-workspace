#!/bin/bash
# The desktop session for tools/screenshots.sh: GNOME Shell on a 1440x900 virtual screen.
set -u
OUT=$1
FP=/usr/share/ai-workspace/fedora-pad/host
PAD=(--dest org.gnome.Shell --object-path /io/github/aliihjt/TabletDesk)
DOCK_SCHEMAS=/usr/share/gnome-shell/extensions/dash-to-dock@micxgx.gmail.com/schemas

# Fedora Pad's GNOME helper can photograph the screen (its Snapshot method)
EXT=$HOME/.local/share/gnome-shell/extensions/tabletdesk@aliihjt.github.io
mkdir -p "$EXT" && cp "$FP/gnome-extension/metadata.json" "$FP/gnome-extension/extension.js" "$EXT/"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['tabletdesk@aliihjt.github.io']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'   # no GNOME Tour

start_shell() {
  gnome-shell --headless --virtual-monitor 1440x900 >>/tmp/shell.log 2>&1 &
  SHELL_PID=$!
  for _ in $(seq 90); do
    gdbus introspect --session "${PAD[@]}" >/dev/null 2>&1 && return 0
    sleep 1
  done
  echo "GNOME Shell did not start:"; tail -40 /tmp/shell.log; return 1
}
stop_shell() { kill "$SHELL_PID" 2>/dev/null; wait "$SHELL_PID" 2>/dev/null; }
snap() {  # snap <name> [seconds to wait first]
  sleep "${2:-4}"
  if gdbus call --session "${PAD[@]}" --method io.github.aliihjt.TabletDesk.Snapshot | grep -q true; then
    install -m 644 "$XDG_RUNTIME_DIR/fedorapad-screen.png" "$OUT/$1.png" && echo "📸 $1"
  else
    echo "no picture for $1"
  fi
}

start_shell || exit 1
snap 1-first-start 6
stop_shell

# what the first-login setup does for the look (needs internet, like on the laptop)
bash "$FP/macos-look.sh" >/tmp/look.log 2>&1 || { echo "macos-look.sh had problems:"; tail -20 /tmp/look.log; }
gsettings set org.gnome.shell enabled-extensions \
  "$(gsettings get org.gnome.shell enabled-extensions | sed "s/]$/, 'tabletdesk@aliihjt.github.io']/; s/\[, /[/")"
gsettings --schemadir "$DOCK_SCHEMAS" set org.gnome.shell.extensions.dash-to-dock disable-overview-on-startup true 2>/dev/null
start_shell || exit 1
snap 2-desktop 8

ai-workspace ask-window >/tmp/ask.log 2>&1 &
snap 3-ask-claude 12

# a laptop unlocks the keyring when you log in; here there is no log-in, so unlock it by hand
printf '' | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1
chromium-browser --ozone-platform=wayland --no-sandbox --no-first-run --app=https://claude.ai/new >/tmp/chromium.log 2>&1 &
snap 4-claude-window 15
stop_shell
ls -la "$OUT"
