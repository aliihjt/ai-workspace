#!/bin/bash
# The first log-in of a person on a PC installed from our ISO: the same Setup as on any other PC, without the downloads.
# The big files (voice, themes) stay in /opt/4lii-os and are linked, so a second person does not need them again;
# an update puts its own file in the place of a link. Works without internet.
OPT=/opt/4lii-os
mkdir -p "$HOME/.config/aiworkspace"
cp -rsn "$OPT/seed/." "$HOME/"
[ ! -d "$OPT/copy" ] || cp -rn "$OPT/copy/." "$HOME/"  # no links: the Browser's sandbox does not see /opt
cp -n "$OPT/settings" "$HOME/.config/aiworkspace/settings"
[ -e "$HOME/.config/gnome-initial-setup-done" ] || echo yes >"$HOME/.config/gnome-initial-setup-done"  # our welcome tour does it
if [ -d /cdrom/casper ]; then  # the live system: the installer is what it is for, so no welcome tour in front of it
    mkdir -p "$HOME/.local/share/aiworkspace"
    date +%F >"$HOME/.local/share/aiworkspace/welcome-done"
fi
AIW_FROM_ISO=1 bash "$OPT/app/setup.sh" </dev/null
# Claude Code is not in the ISO: it comes from its maker, unchanged, as soon as there is internet. In the live system only when it is needed.
if [ ! -d /cdrom/casper ]; then
    systemd-run --user --quiet --collect --unit=aiworkspace-get-claude -p Restart=on-failure -p RestartSec=60 \
        "$HOME/.local/bin/aiw" get-claude
fi
exit 0
