#!/bin/bash
# AI Workspace for Zorin OS: turns this PC into a Claude-first computer (run ./Setup.sh).
# Everything it does is written to ~/.local/share/aiworkspace/setup-log.txt
# It installs for this user only: no sudo, no password.
SRC="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
# shellcheck source=app/common.sh
. "$SRC/common.sh"

if [ "$(id -u)" = 0 ]; then
    echo 'Run Setup.sh without sudo: AI Workspace installs for your own user.'
    exit 1
fi
mkdir -p "$DATA"
take_lock wait
exec > >(tee "$DATA/setup-log.txt") 2>&1
problems=()

printf '\033[1mAI Workspace: setup. About 10 minutes, needs internet.\033[0m\n'

step '1/8  Copy AI Workspace to this PC'
if [ "$SRC" != "$APP" ]; then
    install_app_from "$SRC" || problems+=('copy')
fi
ok "$APP"

step '2/8  Ask Claude (Claude Code: Claude does things on this PC)'
install_claude_code || problems+=('Claude Code')
install_commands
init_ai_folder
ok "Claude's folder: $AI"
command -v git >/dev/null || warn 'Tip: Git is not installed. Claude works without it (Claude can install it for you later).'

step '3/8  Claude in the desktop (hold the Windows key)'
if install_extension; then
    ok 'Claude is part of the desktop: hold the Windows key (after you log out and in once)'
else
    problems+=('Claude in the desktop')
    warn 'Could not add Claude to the desktop (no GNOME Shell settings found).'
fi
if b=$(app_browser); then
    ok "Claude chat window ($b)"
elif command -v firefox >/dev/null; then
    firefox_profile >/dev/null
    ok 'Claude chat window (Firefox)'
fi

step '4/8  Voice: Claude hears you, talks back, and answers to "Hey Claude"'
install_voice || problems+=('voice')

step '5/8  App menu and the Ctrl+Alt+A shortcut'
mkdir -p "$APPS"
ask_icon="$APP/assets/ai-workspace-ask.svg"
icon="$APP/assets/ai-workspace.svg"
write_desktop "$APPS/aiworkspace-ask.desktop" 'Ask Claude' \
    'Tell Claude what to do on this PC (or hold the Windows key)' "$LOCALBIN/aiw show" "$ask_icon" false \
    'Keywords=claude;ai;assistant;siri;'
write_desktop "$APPS/aiworkspace-claude.desktop" 'Claude' 'Chat with Claude' "$LOCALBIN/aiw claude" "$icon" false \
    'StartupWMClass=AIWorkspaceClaude'
# AI Home: everything about Claude in one app, voice first
write_desktop "$APPS/aiworkspace-home.desktop" 'AI Home' \
    'Talk to Claude, your chats, memory, Customize your OS and PC health, all in one place' "$LOCALBIN/aiw home" \
    "$icon" false $'Keywords=claude;ai;assistant;siri;home;voice;chat;memory;\nStartupWMClass=org.aiworkspace.Home'
# AI Home goes in the dock once (if it is taken out later, it stays out)
if [ ! -e "$DATA/home-pinned" ] && favs=$(gsettings get org.gnome.shell favorite-apps 2>/dev/null); then
    if [[ $favs != *"'aiworkspace-home.desktop'"* ]]; then
        if [[ $favs == *'[]'* ]]; then favs="['aiworkspace-home.desktop']"; else favs="${favs%]}, 'aiworkspace-home.desktop']"; fi
        gsettings set org.gnome.shell favorite-apps "$favs" 2>/dev/null
    fi
    : >"$DATA/home-pinned"
fi
# 4lii's Taste: Claude's settings window, with the other Settings apps
CATEGORIES='Settings;DesktopSettings;GTK;' write_desktop "$APPS/aiworkspace-taste.desktop" "4lii's Taste" \
    'Settings for Claude in the desktop: voice, privacy, rainbow, top bar' "$LOCALBIN/aiw taste" "$icon" false \
    'Keywords=settings;claude;ai;rainbow;taste;preferences;'
write_desktop "$APPS/aiworkspace-health.desktop" 'PC Health Check' \
    'Claude checks why the PC is slow, hot or full, and tells you what to do' "$LOCALBIN/aiw health ask" "$icon" false \
    'Keywords=health;slow;doctor;checkup;memory;disk;nvidia;driver;temperature;'
write_desktop "$APPS/aiworkspace-update.desktop" 'AI Workspace update' 'Get the newest AI Workspace now' \
    "$LOCALBIN/aiw update --wait" "$icon" true
write_desktop "$APPS/aiworkspace-undo.desktop" 'Undo AI Workspace' 'Remove AI Workspace from this PC' \
    "$LOCALBIN/aiw undo --wait" "$icon" true
update-desktop-database "$APPS" >/dev/null 2>&1
# Claude lives in the desktop now, not as icons on it (older versions put two there)
desk=$(desktop_dir)
rm -f "$desk/aiworkspace-ask.desktop" "$desk/aiworkspace-claude.desktop"
if set_hotkey; then
    ok 'Ctrl+Alt+A opens Claude too'
else
    problems+=('Ctrl+Alt+A')
    warn 'Could not add the Ctrl+Alt+A shortcut (no GNOME settings found).'
fi
ok 'App menu: Ask Claude, Claude, AI Workspace update, Undo AI Workspace'

step '6/8  Persian: keyboard and the Vazirmatn font'
if add_persian_keyboard; then
    ok 'Persian keyboard (switch with Super+Space)'
else
    warn 'Could not add the Persian keyboard: add it in Settings › Keyboard › Input Sources.'
fi
install_vazirmatn || problems+=('Vazirmatn')

step '7/8  Mac look: a dark macOS-style theme and the Mac cursor (from GitHub)'
install_mac_look || problems+=('Mac look')

step '8/8  Daily updates'
if install_timer; then
    ok 'AI Workspace checks for updates every day and after every log-in'
else
    problems+=('daily updates')
    warn 'Could not turn on the daily update (systemd user timer).'
fi

echo
if [ ${#problems[@]} -eq 0 ]; then
    printf '\033[32mAll done. Log out and in once. Then hold the Windows key and talk to Claude.\n'
    printf 'The first time, sign in: type  claude  here, press Enter, then type /login\033[0m\n'
else
    list=$(printf '%s, ' "${problems[@]}")
    printf '\033[31mDone, but these had problems: %s. Check the internet and run Setup.sh again.\033[0m\n' "${list%, }"
fi
echo 'Log out and in once, then hold the Windows key and talk to Claude.'
exit ${#problems[@]}
