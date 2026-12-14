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
exec > >(tee "$DATA/setup-log.txt") 2>&1
problems=()

printf '\033[1mAI Workspace: setup. About 5 minutes, needs internet.\033[0m\n'
echo 'AI Workspace - راه‌اندازی، حدود ۵ دقیقه'

step '1/6  Copy AI Workspace to this PC'
if [ "$SRC" != "$APP" ]; then
    install_app_from "$SRC" || problems+=('copy')
fi
ok "$APP"

step '2/6  Ask Claude (Claude Code: Claude does things on this PC)'
install_claude_code || problems+=('Claude Code')
install_commands
init_ai_folder
ok "Claude's folder: $AI"
command -v git >/dev/null || warn 'Tip: Git is not installed. Claude works without it (Claude can install it for you later).'

step '3/6  Claude app'
if b=$(app_browser); then
    ok "Claude in its own window ($b)"
elif command -v firefox >/dev/null; then
    firefox_profile >/dev/null
    ok 'Claude in its own window (Firefox)'
else
    ok 'Claude in your web browser'
fi

step '4/6  App menu, Desktop and the Ctrl+Alt+A shortcut'
mkdir -p "$APPS"
ask_icon="$APP/assets/ai-workspace-ask.svg"
icon="$APP/assets/ai-workspace.svg"
write_desktop "$APPS/aiworkspace-ask.desktop" 'Ask Claude' \
    'Tell Claude what to do on this PC (it asks before each change)' "$LOCALBIN/aiw ask" "$ask_icon" true \
    'Keywords=claude;ai;assistant;'
write_desktop "$APPS/aiworkspace-claude.desktop" 'Claude' 'Chat with Claude' "$LOCALBIN/aiw claude" "$icon" false \
    'StartupWMClass=AIWorkspaceClaude'
write_desktop "$APPS/aiworkspace-update.desktop" 'AI Workspace update' 'Get the newest AI Workspace now' \
    "$LOCALBIN/aiw update --wait" "$icon" true
write_desktop "$APPS/aiworkspace-undo.desktop" 'Undo AI Workspace' 'Remove AI Workspace from this PC' \
    "$LOCALBIN/aiw undo --wait" "$icon" true
update-desktop-database "$APPS" >/dev/null 2>&1
desk=$(desktop_dir)
mkdir -p "$desk"
for f in aiworkspace-ask aiworkspace-claude; do
    cp "$APPS/$f.desktop" "$desk/$f.desktop"
    gio set "$desk/$f.desktop" metadata::trusted true 2>/dev/null  # lets the Desktop start it with a double-click
done
if set_hotkey; then
    ok 'Ctrl+Alt+A opens Ask Claude'
else
    problems+=('Ctrl+Alt+A')
    warn 'Could not add the Ctrl+Alt+A shortcut (no GNOME settings found).'
fi
ok 'App menu (Ask Claude, Claude, AI Workspace update, Undo AI Workspace) and the Desktop'

step '5/6  Persian: keyboard and the Vazirmatn font'
if add_persian_keyboard; then
    ok 'Persian keyboard (switch with Super+Space)'
else
    warn 'Could not add the Persian keyboard: add it in Settings › Keyboard › Input Sources.'
fi
install_vazirmatn || problems+=('Vazirmatn')

step '6/6  Daily updates'
if install_timer; then
    ok 'AI Workspace checks for updates every day and after every log-in'
else
    problems+=('daily updates')
    warn 'Could not turn on the daily update (systemd user timer).'
fi

echo
if [ ${#problems[@]} -eq 0 ]; then
    printf '\033[32mAll done. Press Ctrl+Alt+A (or Ask Claude on the Desktop) and tell Claude what to do.\n'
    printf 'The first time, type /login and sign in with your Claude account.\033[0m\n'
else
    list=$(printf '%s, ' "${problems[@]}")
    printf '\033[31mDone, but these had problems: %s. Check the internet and run Setup.sh again.\033[0m\n' "${list%, }"
fi
echo 'تموم شد. Ctrl+Alt+A رو بزن و به Claude بگو چه کار کنه.'
exit ${#problems[@]}
