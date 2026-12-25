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
# the light run keeps Zorin's own look (the Mac look is dark); the dark run tests the Mac look
settings="${XDG_CONFIG_HOME:-$HOME/.config}/aiworkspace/settings"
mkdir -p "$(dirname "$settings")"
touch "$settings"
sed -i '/^maclook=/d' "$settings"
if [ -n "${AIW_TEST_DARK:-}" ]; then
    prefix='dark-'
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
    echo 'maclook=on' >>"$settings"
else
    gsettings reset org.gnome.desktop.interface color-scheme
    echo 'maclook=off' >>"$settings"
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

ext='Main.extensionManager.lookup("claude@aiworkspace").stateObj'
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
# with voice it is push to talk: it listened while the key was held, letting go asked Claude
if [[ $(ev "$ext._hasVoice()") == *"'true'"* ]]; then
    [[ $(ev "$ext._lastPush") == *answered* ]] || fail "letting go of the Windows key did not end listening: $(ev "$ext._lastPush")"
fi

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

# 6) 4lii's Taste: a page of Settings, not a tile in the top-right menu
# shellcheck disable=SC2016  # JavaScript, not shell
[[ $(ev 'let n = 0; const walk = a => { if (typeof a.title === "string" && a.title.includes("Taste")) n++;
    a.get_children?.().forEach(walk); }; walk(Main.panel.statusArea.quickSettings.menu.box); `${n}`') == *'"0"'* ]] ||
    fail "4lii's Taste is still in the top-right menu"
# Settings is a separate app the desktop starts: give it the screen this test runs on
gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
    --method org.freedesktop.DBus.UpdateActivationEnvironment \
    "{'XDG_RUNTIME_DIR': '$XDG_RUNTIME_DIR', 'WAYLAND_DISPLAY': 'wayland-0', 'XDG_SESSION_TYPE': 'wayland',
      'HOME': '$HOME', 'XDG_CONFIG_HOME': '${XDG_CONFIG_HOME:-$HOME/.config}',
      'XDG_DATA_HOME': '${XDG_DATA_HOME:-$HOME/.local/share}'}" >/dev/null
ev "$ext.openTaste(); 'ok'" >/dev/null
for _ in $(seq 1 30); do
    [[ $(ev 'global.get_window_actors().some(a => a.meta_window.title?.includes("Taste"))') == *"'true'"* ]] && break
    sleep 1
done
sleep 2
shot 7-4liis-taste.png
[[ $(ev 'global.get_window_actors().some(a => a.meta_window.title?.includes("Taste"))') == *"'true'"* ]] ||
    fail "Settings did not open at 4lii's Taste"
# a change from the window (D-Bus Set) is saved and applied at once
claude Set glow off
sleep 0.5
grep -q '^glow=off' "${XDG_CONFIG_HOME:-$HOME/.config}/aiworkspace/settings" || fail "4lii's Taste did not save a setting"
[[ $(ev "$ext.conf.glow") == *off* ]] || fail "4lii's Taste did not apply a setting"
claude Set glow on
[[ $(gdbus call --session --dest org.aiworkspace.Claude --object-path /org/aiworkspace/Claude \
    --method org.aiworkspace.Claude.Flags) == *'{'* ]] || fail 'no voice flags for the settings window'
ev 'global.get_window_actors().forEach(a => a.meta_window.title?.includes("Taste") &&
    a.meta_window.delete(global.get_current_time())); "ok"' >/dev/null
sleep 1

# 6b) 4lii's Taste › "Customize your OS how you want": the page, a change Claude made with its Undo button
tweaks="${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/tweaks"
mkdir -p "$tweaks"
printf '%s\n' '2026-12-15 10:00' 'Make the text bigger' org.gnome.desktop.interface text-scaling-factor 1.0 1.25 \
    >"$tweaks/tweak-1"
ev "$ext.openTaste('customize'); 'ok'" >/dev/null
for _ in $(seq 1 30); do
    [[ $(ev 'global.get_window_actors().some(a => a.meta_window.title?.includes("Customize"))') == *"'true'"* ]] && break
    sleep 1
done
sleep 2
shot 7b-customize.png
[[ $(ev 'global.get_window_actors().some(a => a.meta_window.title?.includes("Customize"))') == *"'true'"* ]] ||
    fail 'Settings did not open at Customize'
ev 'global.get_window_actors().forEach(a => a.meta_window.title?.includes("Customize") &&
    a.meta_window.delete(global.get_current_time())); "ok"' >/dev/null
rm -f "$tweaks/tweak-1"
sleep 1
# a request from the page: Claude opens with it
claude Customize 'Make the text bigger'
sleep 1.5
[[ $(ev "$ext._turn?.question ?? ''") == *'text bigger'* ]] || fail 'Customize did not ask Claude'
shot 7c-customize-asked.png
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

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

# 10) a reminder that is due (an edge around the notification, the screen edges glow for a moment)
claude Remind 'Call mom'
sleep 1.5
shot 13-reminder.png
sleep 4

# 11) Claude working in the background (panel closed): a soft glow at the screen edges
ev "$ext._setState('thinking'); 'ok'" >/dev/null
sleep 1.5
shot 14-claude-working.png
[[ $(ev "$ext._workGlow.visible") == *"'true'"* ]] || fail 'the screen edges do not glow while Claude works'
[[ $(ev 'Main.panel.statusArea["aiw-ai"]?._label.text') == *Thinking* ]] || fail 'the AI indicator does not show Claude working'
ev "$ext._setState('idle'); 'ok'" >/dev/null
sleep 0.5
[[ $(ev "$ext._workGlow.visible") == *"'false'"* ]] || fail 'the glow stayed after Claude finished'
# Claude stuck "thinking" with no word for minutes: the glow must not stay on the screen
ev "$ext._setState('thinking'); $ext._lastHelperAt = GLib.get_monotonic_time() / 1e6 - 600; $ext._syncWorkGlow(); 'ok'" >/dev/null
sleep 0.3
[[ $(ev "$ext._workGlow.visible") == *"'false'"* ]] || fail 'the glow stays on when Claude is stuck'
ev "$ext._lastHelperAt = GLib.get_monotonic_time() / 1e6; $ext._setState('idle'); 'ok'" >/dev/null

# 12) one colour, the theme's: the style sheet made from it, on switched-on tiles, switches and sliders
# (one tile is switched on for the picture: Dark Style)
# shellcheck disable=SC2016  # JavaScript, not shell
ev 'const walk = a => [a, ...(a.get_children?.() ?? []).flatMap(walk)];
    globalThis._aiwTile = walk(Main.panel.statusArea.quickSettings.menu.box).find(a => a.title === "Dark Style");
    if (globalThis._aiwTile) { globalThis._aiwWas = _aiwTile.checked; _aiwTile.checked = true; } "ok"' >/dev/null
ev "Main.panel.statusArea.quickSettings.menu.open(); 'ok'" >/dev/null
sleep 1.5
shot 15-theme-colour.png
[[ $(ev "imports.gi.St.ThemeContext.get_for_stage(global.stage).get_theme().get_custom_stylesheets().some(f => f.get_path().endsWith('colours/shell.css'))") == *"'true'"* ]] ||
    fail 'the colours of the theme are not loaded'
# shellcheck disable=SC2016  # JavaScript, not shell
[[ $(ev "const own = $ext._cc._tiles.find(t => t.item[0] === 'dark').actor; const [, c] = own.get_theme_node().lookup_color('background-color', false) ?? []; const t = own.get_theme_node().get_background_color();
    const hex = x => x ? '#' + [x.red, x.green, x.blue].map(v => v.toString(16).padStart(2, '0')).join('') : ''; [hex(c), hex(t)].includes($ext._accent)") == *"'true'"* ]] || fail 'a switched-on tile is not in the colour of the theme'
ev 'Main.panel.statusArea.quickSettings.menu.close(); if (globalThis._aiwTile) _aiwTile.checked = _aiwWas; "ok"' >/dev/null
sleep 0.8
# nothing left behind once the menu closed: no edge
# (a notification still on the screen keeps its own edge)
[[ $(ev "$ext._edges._frames.has(Main.panel.statusArea.quickSettings.menu.box)") == *"'false'"* ]] || fail 'an edge stayed after the menu closed'

# 13) the same colour in apps (GTK 4 and GTK 3)
grep -q 'AI Workspace colours' "${XDG_CONFIG_HOME:-$HOME/.config}/gtk-4.0/gtk.css" || fail 'apps did not get the colours'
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

# 16) the Mac dock: at the bottom, icons zoom under the pointer, off and on again
# shellcheck disable=SC2016  # JavaScript, not shell
[[ $(ev "!!$ext._dock && $ext._dock.actor.get_n_children() > 3") == *"'true'"* ]] || fail 'no Mac dock'
[[ $(ev "const b = $ext._dock.actor, m = Main.layoutManager.primaryMonitor, [, y] = b.get_transformed_position();
    m.y + m.height - (y + b.height) < 20") == *"'true'"* ]] || fail 'the dock is not at the bottom'
shot 21-dock.png
# its Apps button opens the same menu as a tap of the Windows key, with every app in it; again closes it
ev "$ext._dock._items[0].button.emit('clicked', 1); 'ok'" >/dev/null
sleep 0.8
[[ $(ev "$ext._smart.visible && !Main.overview.visible") == *"'true'"* ]] || fail 'the Apps button did not open the smart menu'
shot 21b-dock-apps.png
ev "$ext._smart.showAllApps(); 'ok'" >/dev/null
sleep 1
shot 21c-all-apps.png
[[ $(ev "$ext._smart._all && $ext._smart._body.get_n_children() === 3") == *"'true'"* ]] || fail 'All apps did not open'
ev "$ext._smart._refresh(); $ext.openAppsMenu(); 'ok'" >/dev/null
sleep 0.5
[[ $(ev "$ext._smart.visible") == *"'false'"* ]] || fail 'the Apps button did not close the menu'
ev "const C = imports.gi.Clutter; globalThis._aiwPtr ??= C.get_default_backend().get_default_seat()
    .create_virtual_device(C.InputDeviceType.POINTER_DEVICE);
    const b = $ext._dock.actor, [x, y] = b.get_transformed_position();
    _aiwPtr.notify_absolute_motion(GLib.get_monotonic_time(), x + b.width * 0.35, y + b.height / 2); 'ok'" >/dev/null
sleep 1
shot 22-dock-zoom.png
[[ $(ev "$ext._dock._items.some(i => i.icon.scale_x > 1.2)") == *"'true'"* ]] || fail 'the dock icons did not zoom'
ev "_aiwPtr.notify_absolute_motion(GLib.get_monotonic_time(), 400, 300); 'ok'" >/dev/null
claude Set macdock off
sleep 0.5
[[ $(ev "!!$ext._dock") == *"'false'"* ]] || fail 'the dock did not go away when turned off'
claude Set macdock on
sleep 0.5
[[ $(ev "!!$ext._dock") == *"'true'"* ]] || fail 'the dock did not come back'
# the panel sits above the dock, with things to try
ev "$ext.newConversation(); $ext._clearChips(); $ext.show(false); 'ok'" >/dev/null
sleep 1.2
shot 23-panel-examples.png
[[ $(ev "$ext._examples.visible") == *"'true'"* ]] || fail 'no example questions in a new conversation'
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

# 17) the Mac look (dark run): the Mac theme for apps, then Zorin's look back when it's off
if [ -n "${AIW_TEST_DARK:-}" ] && [ -f "${XDG_DATA_HOME:-$HOME/.local/share}/themes/WhiteSur-Dark/index.theme" ]; then
    [[ $(sleep 0.5; gsettings get org.gnome.desktop.interface gtk-theme) == *WhiteSur-Dark* ]] || fail 'the Mac look is not on'
    grep -q 'AI Workspace Mac look' "${XDG_CONFIG_HOME:-$HOME/.config}/gtk-4.0/gtk.css" ||
        fail 'GTK 4 apps do not get the Mac look'
    gjs -m "$here/gtk-test.js" 4 >/dev/null 2>&1 &
    app=$!
    sleep 3
    shot 24-mac-look-app.png
    kill "$app" 2>/dev/null
    wait "$app" 2>/dev/null
    claude Set maclook off
    sleep 0.5
    [[ $(sleep 0.5; gsettings get org.gnome.desktop.interface gtk-theme) != *WhiteSur* ]] || fail 'the look from before did not come back'
    grep -q 'AI Workspace Mac look' "${XDG_CONFIG_HOME:-$HOME/.config}/gtk-4.0/gtk.css" &&
        fail 'the Mac look stayed in GTK 4 apps'
    claude Set maclook on
    sleep 0.5
    [[ $(sleep 0.5; gsettings get org.gnome.desktop.interface gtk-theme) == *WhiteSur-Dark* ]] || fail 'the Mac look did not come back on'
elif [ -n "${AIW_TEST_DARK:-}" ]; then
    echo 'note: the Mac look files are not installed here; skipped its check'
fi

# 18) clipboard history (Windows+V): keeps what you copy, opens with the list
ev "imports.gi.St.Clipboard.get_default().set_text(imports.gi.St.ClipboardType.CLIPBOARD, 'Copied for the test'); 'ok'" >/dev/null
sleep 0.6
[[ $(ev "$ext._clip.items.includes('Copied for the test')") == *"'true'"* ]] || fail 'clipboard history did not keep a copy'
claude Clipboard
sleep 1
shot 25-clipboard.png
[[ $(ev "$ext._clip.open") == *"'true'"* ]] || fail 'clipboard history did not open'
ev "$ext._clip._popup.close(); 'ok'" >/dev/null
[[ $(sleep 0.3; gsettings get org.gnome.shell.keybindings toggle-message-tray) != *'<Super>v'* ]] ||
    fail 'Windows+V still opens the notification list'

# 19) ask about part of the screen (Windows+Shift+S): drag a box, Claude opens with a picture of it
claude AskArea
sleep 0.6
[[ $(ev "!!$ext._areaPicker") == *"'true'"* ]] || fail 'the screen picker did not open'
ev "const p = $ext._areaPicker; p._x0 = 330; p._y0 = 180; p._update(760, 440); 'ok'" >/dev/null
sleep 0.4
shot 26-area-picker.png
ev "$ext._areaPicker.pick(330, 180, 430, 260); 'ok'" >/dev/null
sleep 2
test -s "$HOME/AI/.screen/area.png" || fail 'no picture of the part of the screen'
[[ $(ev "!!$ext._chipItems?.area") == *"'true'"* ]] || fail 'no chip for the part of the screen'
shot 27-ask-area.png
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

# 20) one Control Center: GNOME's own menu opens, with Ask Claude in it; off: it is gone
ev "Main.panel.statusArea.quickSettings.menu.open(); 'ok'" >/dev/null
sleep 1
shot 28-control-center.png
[[ $(ev "Main.panel.statusArea.quickSettings.menu.isOpen") == *"'true'"* ]] || fail 'the Control Center did not open'
# shellcheck disable=SC2016  # JavaScript, not shell
tiles='let n = 0; const walk = a => { if (a.mapped && a.style_class?.includes("aiw-cc-ai-entry")) n++;
    a.get_children?.().forEach(walk); }; walk(Main.panel.statusArea.quickSettings.menu.box); `${n}`'
[[ $(ev "$tiles") == *'"1"'* ]] || fail "Claude is not in the Control Center: $(ev "$tiles")"
# Claude in it: what he may change is a list without his own rights, a change is done and undone
[[ $(ev "$ext._cc.controls.forClaude([]).some(c => /access|set:(screen|memory|bridge|selection)$/.test(c.id))") == *"'false'"* ]] || fail 'Claude may change his own rights from the Control Center'
ev "globalThis._aiwList = $ext._cc.controls.forClaude([]); $ext._cc._do({say: 'Done', changes: [{id: 'dnd', value: 'on'}]}, _aiwList, $ext._cc._pages[0]); 'ok'" >/dev/null
sleep 0.5
[[ $(ev "$ext._cc.controls.get('dnd').get().on && $ext._cc.said.back.length === 1") == *"'true'"* ]] || fail 'Claude did not change a control'
ev "$ext._cc.undo(); 'ok'" >/dev/null
[[ $(ev "$ext._cc.controls.get('dnd').get().on") == *"'false'"* ]] || fail 'what Claude changed did not go back'
# its pages, the list of all switches, changing it, and a menu of GNOME's inside it that goes back where it was
for page in 1 2 3 4 5; do
    ev "$ext._cc.at = $page; $ext._cc._show(); 'ok'" >/dev/null
    sleep 0.6
    shot "28-control-center-$page.png"
done
[[ $(ev "$ext._cc._rows.length > 60") == *"'true'"* ]] || fail 'the switches are not all in the Control Center'
ev "$ext._cc.at = 0; $ext._cc._edit(true); 'ok'" >/dev/null
sleep 0.6
shot 28-control-center-edit.png
ev "$ext._cc._edit(false); $ext._cc.openMenu($ext._part_modes._tile.menu, 'Mode'); 'ok'" >/dev/null
sleep 0.6
[[ $(ev "$ext._part_modes._tile.menu.box.mapped") == *"'true'"* ]] || fail 'the menu of a tile did not open in the Control Center'
ev "$ext._part_modes._tile.menu.close(false); 'ok'" >/dev/null
[[ $(ev "$ext._part_modes._tile.menu.actor.get_parent() === Main.panel.statusArea.quickSettings.menu._overlay") == *"'true'"* ]] || fail 'the menu of a tile did not go back'
claude Set maccc off
sleep 0.3
[[ $(ev "$ext._cc === null") == *"'true'"* ]] || fail 'the Control Center did not go back to normal'
[[ $(ev "$tiles") == *0* ]] || fail "Claude stayed in the Control Center: $(ev "$tiles")"
claude Set maccc on
ev "Main.panel.statusArea.quickSettings.menu.close(); 'ok'" >/dev/null
sleep 0.5

# 21) voice typing (Windows+H): a pill while it listens, the words are pasted where the cursor is
[[ $(gsettings get org.gnome.desktop.wm.keybindings minimize) != *'<Super>h'* ]] || fail 'Windows+H still minimizes the window'
claude VoiceTyping
sleep 0.3
[[ $(ev "$ext._dictation.active") == *"'true'"* ]] || fail 'the voice typing pill did not open'
ev "$ext._dictation.cancel(); 'ok'" >/dev/null  # the pill's close button
[[ $(sleep 0.3; ev "$ext._dictation.active") == *"'false'"* ]] || fail 'the voice typing pill did not go away'
sleep 1
ev "const d = $ext._dictation; d._build(); d.update({type: 'dictation', state: 'listening'});
    d.update({type: 'dictation', level: 0.6}); 'ok'" >/dev/null
sleep 0.5
shot 29-voice-typing.png
ev "$ext._handle({type: 'dictated', text: 'Typed by voice'}); 'ok'" >/dev/null
sleep 0.5
shot 30-voice-typed.png
[[ $(ev "$ext._clip.items.includes('Typed by voice ')") == *"'true'"* ]] || fail 'voice typing did not paste the words'
claude Set dictation off
[[ $(sleep 0.5; gsettings get org.gnome.desktop.wm.keybindings minimize) == *'<Super>h'* ]] ||
    fail 'Windows+H did not minimize again with voice typing off'
claude Set dictation on

# 22) PC health check: Claude is asked (the real one runs `aiw health` and explains it)
claude Action health
sleep 1.5
[[ $(ev "$ext._turn?.question ?? ''") == *'health'* ]] || fail 'the PC health check did not ask Claude'
shot 31-pc-health.png
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

# 23) voice first, like Siri: a wave while it listens, your words and a short answer; ⌨ to type
ev "$ext.newConversation(); $ext._clearChips(); $ext.show(false); 'ok'" >/dev/null
sleep 1.5  # the panel opens once the picture of the screen is taken
ev "$ext._setTyping(false); $ext._setState('listening'); $ext._wave.setLevel(0.7); 'ok'" >/dev/null
sleep 0.8
[[ $(ev "$ext._voice.visible && !$ext._inputRow.visible") == *"'true'"* ]] || fail 'the voice-first panel did not show the wave'
shot 32-voice-first.png
ev "$ext._setState('idle'); $ext._newTurn('What time is it in Tehran?');
    $ext._turn.a.text = 'It is 9:40 in the evening in Tehran.'; $ext._turn.a.show(); $ext._syncExamples(); 'ok'" >/dev/null
sleep 0.8
[[ $(ev "$ext._voice.visible && $ext._turn.box.visible && $ext._thread.get_children().filter(c => c.visible).length === 1") == *"'true'"* ]] ||
    fail 'voice mode did not show only the question and answer of now'
shot 33-voice-answer.png
ev "$ext._keyboardButton.emit('clicked', 1); 'ok'" >/dev/null
sleep 0.5
[[ $(ev "$ext._inputRow.visible && !$ext._voice.visible") == *"'true'"* ]] || fail 'the keyboard button did not switch to typing'
shot 34-keyboard.png
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

# 24) Settings: everything about Claude in one app, voice first; asked there, the answer comes back there
aiw_home="${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/app/home/home.js"
gjs -m "$aiw_home" --quiet &
home_app=$!
sleep 5
kill -0 "$home_app" 2>/dev/null || fail 'Settings did not start'
shot 35-ai-home.png
[[ $(ev "$ext._homeActive") == *"'true'"* ]] || fail 'Settings did not tell the desktop it is in front'
claude HomeAsk 'سلام، حالت چطوره؟'
sleep 4
[[ $(visible) == *'Visible = false'* ]] || fail 'asking in Settings opened the panel too'
shot 36-ai-home-answer.png
claude NewConversation
kill "$home_app" 2>/dev/null
wait "$home_app" 2>/dev/null
sleep 0.5

# 25) "What did I miss?": the notifications waiting in GNOME's list; after time away, an offer to sum them up
ev "Main.notify('Sara', 'Are you coming tomorrow?'); Main.notify('Updates ready', '3 apps can be updated');
    Main.notify('Calendar', 'Dentist at 17:00'); 'ok'" >/dev/null
sleep 1
[[ $(ev "$ext.missedCount() >= 3") == *"'true'"* ]] || fail "the waiting notifications were not counted: $(ev "$ext.missedCount()")"
ev "$ext._saveNotifications(); 'ok'" >/dev/null
grep -q 'Dentist at 17:00' "${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/notifications.json" ||
    fail 'the waiting notifications were not saved for Claude'
echo 0 >"${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace/missed-seen"
ev "$ext._nudgeMissed(); 'ok'" >/dev/null
sleep 0.8
[[ $(ev "!!$ext._missedNote") == *"'true'"* ]] || fail 'coming back to many notifications did not offer a summary'
shot 37-missed-offer.png
ev "$ext._nudgeMissed(); 'ok'" >/dev/null  # once: not again for the same notifications
ev "$ext.whatDidIMiss(); 'ok'" >/dev/null
sleep 2
[[ $(ev "$ext._turn?.question ?? ''") == *'What did I miss'* ]] || fail '“What did I miss?” did not ask Claude'
[[ $(ev "$ext._turn?.a.text ?? ''") == *Sara* ]] || fail 'Claude did not get every waiting notification'
shot 38-what-did-i-miss.png
ev "$ext.hide(); 'ok'" >/dev/null
sleep 0.5

# 26) live conversation: after a spoken answer Claude listens again; “thanks” closes the panel
ev "$ext.newConversation(); $ext.show(false); 'ok'" >/dev/null
sleep 1.5
ev "$ext._setTyping(false); $ext._newTurn('What is the weather like?');
    $ext._turn.a.text = 'Sunny and 18 degrees in Tehran.'; $ext._turn.a.show();
    $ext._handle({type: 'live', on: true}); $ext._setState('listening'); $ext._wave.setLevel(0.5); 'ok'" >/dev/null
sleep 0.8
[[ $(ev "$ext._voiceText.text") == *thanks* ]] || fail "the live conversation hint did not show: $(ev "$ext._voiceText.text")"
shot 39-live-conversation.png
ev "$ext._setState('idle'); $ext._handle({type: 'live', on: false, bye: true}); 'ok'" >/dev/null
sleep 1.5
[[ $(visible) == *'Visible = false'* ]] || fail 'saying “thanks” did not close the panel'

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

# 16) turned off and on again: nothing left on the screen, nothing touched after GNOME destroyed it
criticals=$(grep -c 'Gjs-CRITICAL' "$shots/gnome-shell.log")
ev 'Main.panel.statusArea.quickSettings.menu.open(); "ok"' >/dev/null
sleep 1
ev 'Main.extensionManager.disableExtension("claude@aiworkspace"); "ok"' >/dev/null
sleep 1.5
# shellcheck disable=SC2016  # JavaScript, not shell
[[ $(ev 'const n = Main.layoutManager.uiGroup.get_children().filter(a => a.constructor.$gtype?.name === "StDrawingArea").length; `${n}`') == *'"0"'* ]] ||
    fail 'edges stayed on the screen after the extension was turned off'
ev 'Main.panel.statusArea.quickSettings.menu.close(); Main.extensionManager.enableExtension("claude@aiworkspace"); "ok"' >/dev/null
sleep 2
[[ $(ev 'Main.extensionManager.lookup("claude@aiworkspace").state') == *"'1'"* ]] || fail 'the extension did not come back on'
[ "$(grep -c 'Gjs-CRITICAL' "$shots/gnome-shell.log")" = "$criticals" ] ||
    fail "GNOME Shell warned about destroyed objects: $(grep -A3 'Gjs-CRITICAL' "$shots/gnome-shell.log" | tail -4)"

# 17) the lock screen, really locked: our look, Ask Claude, and a question that waits (not sent) until it is unlocked
# (a test computer without a log-in service says so when the password page asks for it)
lock_warnings() { grep 'CRITICAL' "$shots/gnome-shell.log" | grep -v 'reauthentication channel'; }
criticals=$(lock_warnings | wc -l)
ev 'import("resource:///org/gnome/shell/ui/screenShield.js").then(m => (globalThis.shield = Main.screenShield ?? new m.ScreenShield())); "ok"' >/dev/null
sleep 1
ev 'shield.lock(false); "ok"' >/dev/null
sleep 1.5
ev 'shield._longLightbox.lightOff(); shield._shortLightbox.lightOff(); "ok"' >/dev/null
sleep 1
[[ $(ev "[$ext._enabled, !!$ext._lock?._ask, shield._dialog.has_style_class_name('aiw-lock')].join()") == *false,true,true* ]] ||
    fail 'the lock screen does not have our look, or Claude did not stop'
shot 40-lock-screen.png
ev "$ext._lock._ask._voice = false; $ext._lock._ask.open(); 'ok'" >/dev/null
sleep 0.8
shot 41-lock-ask.png
ev "$ext._lock._ask._last = 'open my files'; $ext._lock._ask._after.emit('clicked', 1); 'ok'" >/dev/null
sleep 1.2
[[ $(ev "[!!$ext._lock._ask._card, shield._dialog._activePage === shield._dialog._promptBox].join()") == *false,true* ]] || fail 'the password page did not open'
shot 42-lock-password.png
# GNOME does this while locked, when another extension is not for the lock screen
ev "$ext.disable(); $ext.enable(); 'ok'" >/dev/null
[[ $(ev 'shield._dialog._clock.get_children().filter(a => a.has_style_class_name?.("aiw-lock-sign")).length') == *"'1'"* ]] || fail 'the lock screen has its parts twice'
ev 'shield.deactivate(false); "ok"' >/dev/null
sleep 3
[[ $(ev "[$ext._enabled, !!$ext._lock, $ext._entry.get_text(), $ext._state].join()") == *"true,false,open my files,idle"* ]] ||
    fail "after unlocking: $(ev "[$ext._enabled, !!$ext._lock, $ext._entry.get_text(), $ext._state].join()")"
[ "$(lock_warnings | wc -l)" = "$criticals" ] ||
    fail "GNOME Shell warned on the lock screen: $(lock_warnings | tail -4)"

grep -E 'JS ERROR|claude@aiworkspace' "$shots/gnome-shell.log" | grep -v 'has been moved' | head -20
exit $failed
