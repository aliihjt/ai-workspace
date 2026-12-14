#!/bin/bash
# Tests "Claude in the desktop" on a real GNOME Shell without a screen (CI, and on a dev PC):
# starts a headless GNOME Shell, holds the Windows key with a virtual keyboard, asks questions,
# and saves screenshots. Run it inside a D-Bus session after Setup.sh:
#   dbus-run-session -- bash tools/desktop-test.sh SHOTS_FOLDER
# AIW_CLAUDE can point to a stand-in Claude (tests/fake_claude.py) so no account is needed.
# AIW_TEST_DARK=1 runs it with the dark theme (its pictures start with "dark-").
set -u
shots="${1:-shots}"
mkdir -p "$shots"
shots=$(cd "$shots" && pwd)
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME LIBGL_ALWAYS_SOFTWARE=1
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-$(mktemp -d)}"
prefix=''
if [ -n "${AIW_TEST_DARK:-}" ]; then
    prefix='dark-'
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
else
    gsettings reset org.gnome.desktop.interface color-scheme
fi
# a GNOME Shell from an earlier run must be gone first (it owns the org.gnome.Shell name until it exits)
for _ in $(seq 1 30); do
    gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.NameHasOwner org.gnome.Shell 2>/dev/null | grep -q true || break
    sleep 1
done
mkdir -p "${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace"
touch "${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/welcome-done"
gnome-shell --headless --wayland --no-x11 --virtual-monitor 1366x768 --unsafe-mode >"$shots/gnome-shell.log" 2>&1 &
shell=$!
trap 'kill $shell 2>/dev/null; wait $shell 2>/dev/null' EXIT

ev() {
    gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "$1"
}
shot() {
    gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell/Screenshot \
        --method org.gnome.Shell.Screenshot.Screenshot false false "$shots/$prefix$1" >/dev/null && echo "picture: $prefix$1"
}
claude() {
    gdbus call --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude \
        --method "org.aiworkspace.Claude.$1" "${@:2}" >/dev/null
}
key() {  # pressed|released: the Windows key on a virtual keyboard
    ev "const C = imports.gi.Clutter; globalThis._aiwKbd ??= C.get_default_backend().get_default_seat()
        .create_virtual_device(C.InputDeviceType.KEYBOARD_DEVICE);
        globalThis._aiwKbd.notify_keyval(GLib.get_monotonic_time(), C.KEY_Super_L,
        C.KeyState.${1^^}); 'ok'" >/dev/null
}
letter() {  # pressed|released: the E key
    ev "globalThis._aiwKbd.notify_keyval(GLib.get_monotonic_time(), imports.gi.Clutter.KEY_e,
        imports.gi.Clutter.KeyState.${1^^}); 'ok'" >/dev/null
}
visible() {
    gdbus introspect --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude --only-properties
}
fail() { echo "FAILED: $*"; failed=1; }
failed=0

for _ in $(seq 1 90); do ev 1 >/dev/null 2>&1 && break; sleep 1; done
# a slow (software-drawn) desktop finishes starting up, and loads extensions, a while later
for _ in $(seq 1 90); do
    [[ $(ev '!Main.layoutManager._startingUp && !!Main.extensionManager.lookup("claude@aiworkspace")') == *"'true'"* ]] && break
    sleep 1
done
sleep 3
# leave the overview GNOME opens at log-in (Zorin doesn't); try a few times while it settles
for _ in 1 2 3 4 5; do
    ev 'Main.overview.hide(); "ok"' >/dev/null
    sleep 1
    [[ $(ev 'Main.overview.visible') == *"'false'"* ]] && break
done

# shellcheck disable=SC2016  # JavaScript, not shell
state=$(ev 'const e = Main.extensionManager.lookup("claude@aiworkspace"); e ? `${e.state} ${e.error || ""}` : "missing"')
echo "extension: $state"
if [[ $state != *'"1 '* ]]; then
    fail "the extension is not running: $state"
    # shellcheck disable=SC2016  # JavaScript, not shell
    ev 'const m = Main.extensionManager; `mode=${Main.sessionMode.currentMode} allow=${Main.sessionMode.allowExtensions}
        init=${m._initialized} enabled=${m._enabled} known=[${[...m._extensions.keys()]}]
        userdir=${global.userdatadir} found=${GLib.file_test(global.userdatadir + "/extensions/claude@aiworkspace/metadata.json", GLib.FileTest.EXISTS)}
        disableUser=${global.settings.get_boolean("disable-user-extensions")} list=${global.settings.get_strv("enabled-extensions")}`'
    ls -la "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/"
fi

# 1) hold the Windows key: Claude opens, Zorin's menu / the overview does not
key pressed
sleep 0.9
key released
sleep 1.2
shot 1-hold-windows-key.png
[[ $(ev 'Main.overview.visible') == *"'false'"* ]] || fail 'holding the Windows key also opened the overview'
[[ $(gdbus introspect --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude --only-properties) == *'Visible = true'* ]] ||
    fail 'holding the Windows key did not open Claude'

[ -s "$HOME/AI/.screen/now.png" ] || fail 'no picture of the screen was taken when Claude opened'

# 1b) a shortcut with the Windows key held long (Windows+E): only the shortcut, never Claude too
claude Hide
sleep 0.8
key pressed
sleep 0.8
letter pressed
letter released
sleep 0.3
key released
sleep 1
[[ $(visible) == *'Visible = false'* ]] || fail 'Windows+E also opened Claude'
[[ $(ev 'Main.extensionManager.lookup("claude@aiworkspace").stateObj._smart?.visible') == *"'true'"* ]] &&
    fail 'Windows+E also opened the smart menu'

# 2) a question with an answer, 3) a change that needs Allow
claude Ask 'سلام، حالت چطوره؟'
sleep 3
shot 2-answer.png
claude Ask 'open my Downloads folder'
sleep 3
shot 3-allow.png
claude Hide
sleep 0.8

# 4) a question about the screen: Claude is told where the picture is
claude Ask 'what is this error on my screen?'
sleep 3
shot 4-screen-question.png
[[ $(ev 'Main.uiGroup.get_children().some(a => a.get_children?.().some(c => c.get_children?.().some(l => l.text === "I can see your screen.")))') == *"'true'"* ]] ||
    echo 'note: could not read the answer text back (the picture shows it)'
claude Hide
sleep 0.8

# 5) a short tap opens the smart menu (instead of Zorin's menu)
key pressed
sleep 0.15
key released
sleep 1.2
shot 5-smart-menu.png
[[ $(ev 'Main.extensionManager.lookup("claude@aiworkspace").stateObj._smart?.visible') == *"'true'"* ]] ||
    fail 'a short tap of the Windows key did not open the smart menu'
smart='Main.extensionManager.lookup("claude@aiworkspace").stateObj._smart'
ev "$smart._entry.set_text('12*7+3'); 'ok'" >/dev/null
sleep 0.8
shot 5b-smart-calculator.png
ev "$smart._entry.set_text('how do I change the wallpaper?'); 'ok'" >/dev/null
sleep 0.8
shot 5c-smart-question.png
ev "$smart._entry.set_text('set'); 'ok'" >/dev/null
sleep 0.8
shot 5d-smart-apps.png
ev "$smart.close(); 'ok'" >/dev/null
sleep 0.8
# with the smart menu off, a tap goes to the system's own menu (here GNOME's overview), once
ev 'Main.extensionManager.lookup("claude@aiworkspace").stateObj.setSetting("smartmenu", "off"); "ok"' >/dev/null
key pressed
sleep 0.15
key released
sleep 1.2
[[ $(ev 'Main.overview.visible') == *"'true'"* ]] || fail 'with the smart menu off, a tap did not reach the system menu'
[[ $(ev 'Main.extensionManager.lookup("claude@aiworkspace").stateObj._smart?.visible') == *"'true'"* ]] &&
    fail 'with the smart menu off, a tap still opened it'
ev 'Main.overview.hide(); Main.extensionManager.lookup("claude@aiworkspace").stateObj.setSetting("smartmenu", "on"); "ok"' >/dev/null
sleep 1

# 6) 4lii's Taste in the top-right system menu: the tile, its menu, and a switch that saves
taste='Main.extensionManager.lookup("claude@aiworkspace").stateObj._taste.toggle'
ev 'Main.panel.statusArea.quickSettings.menu.open(); "ok"' >/dev/null
sleep 1
shot 6-system-menu.png
ev "$taste.menu.open(); 'ok'" >/dev/null
sleep 1
shot 7-4liis-taste.png
[[ $(ev 'Main.layoutManager.uiGroup.get_children().filter(a => a.constructor.name === "St_DrawingArea" && a.visible).length') == *'"0"'* ]] &&
    fail 'no rainbow edge on the open menu'
# shellcheck disable=SC2016  # JavaScript, not shell
ev "const subs = $taste.menu._getMenuItems().filter(i => i.menu && i.setSubmenuShown);
    subs[1].setSubmenuShown(true); subs.length + ' groups'"
sleep 1
shot 8-4liis-taste-voice.png
ev "$taste._switches.glow.toggle(); 'ok'" >/dev/null
sleep 0.5
grep -q '^glow=off' "${XDG_CONFIG_HOME:-$HOME/.config}/aiworkspace/settings" || fail "4lii's Taste did not save a setting"
ev "$taste._switches.glow.toggle(); Main.panel.statusArea.quickSettings.menu.close(); 'ok'" >/dev/null
sleep 1

# 7) selected text goes with the next question (a chip shows it)
ev 'imports.gi.St.Clipboard.get_default().set_text(imports.gi.St.ClipboardType.PRIMARY, "Bonjour tout le monde"); "ok"' >/dev/null
claude Show false
sleep 1.5
shot 9-selected-text.png
claude Ask 'translate this'
sleep 3
shot 10-history.png
claude Hide
sleep 0.8

# 8) right-click a file › Ask Claude
gdbus call --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude \
    --method org.aiworkspace.Claude.AskAbout "['$HOME/Documents/report.pdf']" >/dev/null
sleep 1.5
shot 11-file.png
claude Hide
sleep 0.8

# 9) search: "Ask Claude: …" in the search results
ev 'Main.overview.show(); "ok"' >/dev/null
sleep 1.5
ev 'Main.overview.searchEntry.set_text("how do I change the wallpaper"); "ok"' >/dev/null
sleep 2.5
shot 12-search.png
[[ $(ev 'Main.overview.searchController._searchResults._providers.some(p => p.id === "claude@aiworkspace")') == *"'true'"* ]] ||
    fail 'Claude is not in the search results'
ev 'Main.overview.searchEntry.set_text(""); Main.overview.hide(); "ok"' >/dev/null
sleep 1

# 10) a reminder that is due (rainbow on the notification, the screen edges glow for a moment)
claude Remind 'Call mom · به مامان زنگ بزن'
sleep 1.5
shot 13-reminder.png
sleep 4

# 11) Claude working in the background (panel closed): soft rainbow at the screen edges
ext='Main.extensionManager.lookup("claude@aiworkspace").stateObj'
ev "$ext._setState('thinking'); 'ok'" >/dev/null
sleep 1.5
shot 14-claude-working.png
[[ $(ev "$ext._workGlow.visible") == *"'true'"* ]] || fail 'the screen edges do not glow while Claude works'
[[ $(ev 'Main.panel.statusArea["aiw-ai"]?._label.text') == *Thinking* ]] || fail 'the AI indicator does not show Claude working'
ev "$ext._setState('idle'); 'ok'" >/dev/null
sleep 0.5
[[ $(ev "$ext._workGlow.visible") == *"'false'"* ]] || fail 'the glow stayed after Claude finished'

# 12) the rainbow on accent colours: switched-on tiles, switches and sliders in the system menu
ev 'Main.panel.statusArea.quickSettings.menu.open(); "ok"' >/dev/null
sleep 1.5
shot 15-rainbow-accents.png
# shellcheck disable=SC2016  # JavaScript, not shell
[[ $(ev 'let n = 0; const walk = a => { if (a.get_style?.()?.includes("background-gradient-start")) n++; a.get_children().forEach(walk); };
    walk(Main.panel.statusArea.quickSettings.menu.box); `${n}`') != *'"0"'* ]] || fail 'no rainbow on the switched-on tiles'
ev 'Main.panel.statusArea.quickSettings.menu.close(); "ok"' >/dev/null
sleep 0.8

# 13) the rainbow in apps (GTK 4 and GTK 3)
grep -q 'AI Workspace rainbow' "${XDG_CONFIG_HOME:-$HOME/.config}/gtk-4.0/gtk.css" || fail 'apps did not get the rainbow'
here=$(cd "$(dirname "$0")" && pwd)
for v in 4 3; do
    gjs -m "$here/gtk-test.js" "$v" &
    app=$!
    sleep 5
    shot "16-apps-gtk$v.png"
    kill "$app" 2>/dev/null
    wait "$app" 2>/dev/null
done

# 14) the top bar like macOS: inside GNOME's top bar here, and its own bar where Zorin's taskbar is at the bottom
[[ $(ev 'Main.panel.statusArea["aiw-logo"] ? "yes" : "no"') == *yes* ]] || fail 'no 4lii menu in the top bar'
ev 'Main.panel.statusArea["aiw-logo"].menu.open(); "ok"' >/dev/null
sleep 1
shot 17-macbar-menu.png
ev 'Main.panel.statusArea["aiw-logo"].menu.close(); "ok"' >/dev/null
ev "Main.layoutManager.panelBox.hide(); $ext.setSetting('macbar', 'off'); $ext.setSetting('macbar', 'on'); 'ok'" >/dev/null
sleep 1.5
shot 18-macbar-own.png
[[ $(ev "!!$ext._macbar._bar") == *"'true'"* ]] || fail 'the macOS-style bar did not appear without a GNOME top bar'
ev "Main.layoutManager.panelBox.show(); $ext.setSetting('macbar', 'off'); $ext.setSetting('macbar', 'on'); 'ok'" >/dev/null
sleep 0.8

# 15) the welcome tour, step by step
gdbus call --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude \
    --method org.aiworkspace.Claude.Welcome >/dev/null
rm -f "${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/welcome-done"
for step in 1 2 3 4 5 6; do
    sleep 1.2
    shot "20-tour-$step.png"
    if [ "$step" = 2 ] || [ "$step" = 3 ]; then
        ev "($ext._tourAction.other || $ext._tourAction.main)(); 'ok'" >/dev/null  # skip sign-in / microphone
    else
        ev "$ext._tourAction.main(); 'ok'" >/dev/null
    fi
done
sleep 0.8
[ -f "${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/welcome-done" ] || fail 'the tour did not finish'

grep -E 'JS ERROR|claude@aiworkspace' "$shots/gnome-shell.log" | grep -v 'has been moved' | head -20
exit $failed
