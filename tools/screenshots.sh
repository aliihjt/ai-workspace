#!/bin/bash
# Pictures of the real AI Workspace desktop, taken on a virtual screen (no laptop needed).
# CI runs it inside the freshly built image:
#   podman run --rm -v "$PWD:/src:ro" -v "$PWD/shots:/shots" ai-workspace:test bash /src/tools/screenshots.sh /shots
set -u
OUT=${1:-/shots}
# a private session bus for the desktop (only for these pictures, not part of the system)
command -v dbus-run-session >/dev/null || dnf -y -q install /usr/bin/dbus-run-session >/dev/null
# and the system bus a real laptop has (GNOME Shell needs it to start)
mkdir -p /run/dbus && dbus-daemon --system --fork
mkdir -p "$OUT" && chmod 777 "$OUT"
id demo >/dev/null 2>&1 || useradd -m demo
uid=$(id -u demo)
export XDG_RUNTIME_DIR=/run/user/$uid
install -d -o demo -m 700 "$XDG_RUNTIME_DIR"
exec runuser -u demo -- env HOME=/home/demo USER=demo XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" LANG=en_US.UTF-8 \
  dbus-run-session -- bash "$(dirname "$0")/screenshots-session.sh" "$OUT"
