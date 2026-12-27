# AI Workspace for Zorin OS: shared by setup.sh and aiw (sourced, not run).
# shellcheck shell=bash disable=SC2034  # the variables are used by the scripts that source it

DATA="${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace"
PATH="$PATH:$DATA/sound/bin"  # install_sound_tools
AUTO_OFF="$DATA/auto-update-off"
APP="$DATA/app"
BIN="$DATA/bin"
AI="$HOME/AI"
LOCALBIN="$HOME/.local/bin"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
FONTS="${XDG_DATA_HOME:-$HOME/.local/share}/fonts/vazirmatn"
RELEASE_TGZ='https://github.com/aliihjt/ai-workspace/releases/download/linux-latest/AI-Workspace.tar.gz'
LATEST='https://github.com/aliihjt/ai-workspace/releases/download/linux-latest/latest.txt'  # the version and what is new
TIMER='aiworkspace-update.timer'
KEYS='org.gnome.settings-daemon.plugins.media-keys'
KEY_PATH='/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/aiworkspace-ask/'
MARK='# AI Workspace'
EXT_UUID='claude@aiworkspace'
EXTENSIONS="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
VOICE="$DATA/voice"
SHERPA_VERSION='v1.13.8'   # speech engine (k2-fsa/sherpa-onnx on GitHub); CI tests hearing, talking and the wake word with it

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ok() { printf '    \033[32mOK: %s\033[0m\n' "$*"; }
warn() { printf '    \033[33m%s\033[0m\n' "$*"; }

desktop_dir() {
    local d
    d=$(xdg-user-dir DESKTOP 2>/dev/null)
    if [ -z "$d" ] || [ "$d" = "$HOME" ]; then d="$HOME/Desktop"; fi
    printf '%s\n' "$d"
}

# curl if it is there, otherwise wget (Zorin and Ubuntu always have wget, not always curl).
# AIW_NO_CURL=1 tries the wget way (the tests use it).
has_curl() { [ -z "${AIW_NO_CURL:-}" ] && command -v curl >/dev/null; }

get() {  # url: prints the page
    if has_curl; then curl -fsSL --connect-timeout 30 -A 'AIWorkspace-setup' "$1"
    else wget -qO- --timeout=30 -U 'AIWorkspace-setup' "$1"; fi
}

# Shows progress, resumes a broken download and gives up on a stalled link instead of hanging.
download() {  # url out
    local try
    rm -f "$2"
    for try in 1 2 3 4 5; do
        if has_curl; then
            curl -fL --connect-timeout 30 --speed-limit 1024 --speed-time 60 -C - -A 'AIWorkspace-setup' \
                --progress-bar -o "$2" "$1" && return 0
        else
            wget -q --show-progress --progress=bar:force:noscroll --timeout=60 -c -U 'AIWorkspace-setup' \
                -O "$2" "$1" && return 0
        fi
        warn "Download stopped, trying again ($try/5)..."
        sleep 3
    done
    return 1
}

# The tag GitHub's ".../releases/latest" page redirects to (no API call, so no rate limit)
latest_tag() {  # owner/repo
    local url tag
    if has_curl; then
        url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$1/releases/latest" 2>/dev/null)
    else
        url=$(wget -q -S --max-redirect=0 -O /dev/null "https://github.com/$1/releases/latest" 2>&1 |
            sed -n 's/^ *[Ll]ocation: *//p' | tr -d '\r' | tail -1)
    fi
    tag=${url##*/}
    if [ -z "$url" ] || [ "$tag" = latest ]; then  # then GitHub's API (60 calls an hour per address)
        tag=$(get "https://api.github.com/repos/$1/releases/latest" 2>/dev/null |
            python3 -c 'import json, sys; print(json.load(sys.stdin)["tag_name"])' 2>/dev/null)
    fi
    [ -n "$tag" ] && printf '%s\n' "$tag"
}

# Swap a new copy of the app in with two renames: a script that is running keeps reading its old file.
install_app_from() {  # folder that holds the new app/
    rm -rf "$APP.new" "$APP.old"
    cp -a "$1" "$APP.new" || return 1
    chmod +x "$APP.new/aiw" "$APP.new/setup.sh" "$APP.new/browser/chromium.sh"
    if [ -d "$APP" ]; then mv "$APP" "$APP.old"; fi
    mv "$APP.new" "$APP"
    rm -rf "$APP.old"
}

# Claude Code ("Ask Claude") straight from the npm registry: no Node.js and no Google servers.
# It updates with AI Workspace, not through its own updater (the claude wrapper turns that off).
install_claude_code() {
    local exe="$BIN/claude" v arch tgz tmp have
    mkdir -p "$BIN"
    # the first log-in on a PC installed from our ISO: Claude Code is not in the ISO (it is not free software), and nobody should wait
    # for it now. "aiw get-claude" gets it right after (first-login.sh), or the first time somebody needs it
    if [ -n "${AIW_FROM_ISO:-}" ]; then ok 'Claude Code comes after the log-in'; return 0; fi
    v=$(get 'https://registry.npmjs.org/@anthropic-ai/claude-code/latest' |
        python3 -c 'import json, sys; print(json.load(sys.stdin)["version"])' 2>/dev/null)
    if [ -z "$v" ]; then
        warn 'Could not reach the npm registry.'
        [ -x "$exe" ]
        return
    fi
    if [ -x "$exe" ]; then
        have=$("$exe" --version 2>/dev/null)
        if [[ $have == "$v"* ]]; then ok "Claude Code $v"; return 0; fi
    fi
    case "$(uname -m)" in
        x86_64) arch=linux-x64 ;;
        aarch64 | arm64) arch=linux-arm64 ;;
        *) warn "Claude Code has no build for $(uname -m)."; return 1 ;;
    esac
    tgz="$DATA/claude-$v.tgz"
    tmp="$DATA/claude-unpack"
    echo "    Downloading Claude Code $v (about 100 MB)..."
    if download "https://registry.npmjs.org/@anthropic-ai/claude-code-$arch/-/claude-code-$arch-$v.tgz" "$tgz" &&
        rm -rf "$tmp" && mkdir -p "$tmp" && tar -xzf "$tgz" -C "$tmp" &&
        cp "$tmp/package/claude" "$exe.new" && chmod +x "$exe.new" && mv -f "$exe.new" "$exe"; then
        ok "Claude Code $v"
        rm -rf "$tgz" "$tmp"
        return 0
    fi
    warn 'Claude Code download failed.'
    rm -rf "$tgz" "$tmp" "$exe.new"
    [ -x "$exe" ]
}

# ~/.local/bin/claude and ~/.local/bin/aiw, and ~/.local/bin on PATH in new terminals
install_commands() {
    mkdir -p "$LOCALBIN"
    local w="$LOCALBIN/claude"
    if [ -e "$w" ] && ! grep -q "$MARK" "$w" 2>/dev/null; then
        mv "$w" "$w.before-aiw"   # someone's own Claude Code: kept, and put back by "aiw undo"
    fi
    cat >"$w" <<EOF
#!/bin/bash
$MARK: Claude Code, kept up to date by AI Workspace (not by its own updater)
export DISABLE_AUTOUPDATER=1
[ -x "$BIN/claude" ] || "$LOCALBIN/aiw" get-claude >&2 || exit 1
exec "$BIN/claude" "\$@"
EOF
    chmod +x "$w"
    ln -sfn "$APP/aiw" "$LOCALBIN/aiw"
    touch "$HOME/.bashrc"
    if ! grep -q "$MARK" "$HOME/.bashrc"; then
        # shellcheck disable=SC2016  # written as is: .bashrc expands it
        printf '\ncase ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac  %s\n' \
            "$MARK" >>"$HOME/.bashrc"
    fi
}

# Claude's folder: its PC guide comes from the app, so it updates with the app
init_ai_folder() {
    mkdir -p "$AI/.claude"
    if [ ! -f "$AI/CLAUDE.md" ]; then
        printf '@%s\n\n# My own notes for Claude (add anything here)\n' "${APP/#$HOME/\~}/claude/CLAUDE.md" >"$AI/CLAUDE.md"
    fi
    if [ ! -f "$AI/.claude/settings.json" ]; then
        cp "$APP/claude/.claude/settings.json" "$AI/.claude/settings.json"
    fi
}

# A browser that can open Claude as its own app window (Chromium family), if there is one
app_browser() {
    local b
    for b in chromium chromium-browser brave-browser brave-origin-stable microsoft-edge vivaldi google-chrome; do
        if command -v "$b" >/dev/null; then printf '%s\n' "$b"; return 0; fi
    done
    # our own Browser's Chromium
    b=io.github.ungoogled_software.ungoogled_chromium
    if [ -d "$HOME/.local/share/flatpak/app/$b" ] || [ -d "/var/lib/flatpak/app/$b" ]; then printf '%s\n' "$APP/browser/chromium.sh"; return 0; fi
    return 1
}

# Firefox (Zorin's browser) has no app mode: a separate profile with its toolbars hidden does the same.
firefox_profile() {  # [folder for a normal Firefox, folder for the Snap one, first page]
    local p="${1:-$DATA/firefox-claude}"
    # Firefox from the Snap store can't open hidden folders in home
    if readlink -f "$(command -v firefox)" | grep -q '^/snap/'; then p="${2:-$HOME/snap/firefox/common/aiworkspace-claude}"; fi
    mkdir -p "$p/chrome"
    cat >"$p/user.js" <<'EOF'
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.homepage", "about:blank");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.firstRunURL", "");
EOF
    cat >"$p/chrome/userChrome.css" <<'EOF'
/* AI Workspace: Claude in its own window, without tabs or address bar */
#TabsToolbar, #nav-bar, #PersonalToolbar, #sidebar-box, #sidebar-main { visibility: collapse !important; }
EOF
    printf '%s\n' "$p"
}

open_claude() {
    local b
    # the official Claude app (Linux beta: chats, projects and memory of the Claude account) when it is installed
    if command -v claude-desktop >/dev/null; then
        nohup claude-desktop >/dev/null 2>&1 &
    elif b=$(app_browser); then
        nohup "$b" --app=https://claude.ai/new --class=AIWorkspaceClaude >/dev/null 2>&1 &
    elif command -v firefox >/dev/null; then
        nohup firefox --no-remote --class AIWorkspaceClaude --name AIWorkspaceClaude \
            --profile "$(firefox_profile)" https://claude.ai/new >/dev/null 2>&1 &
    else
        xdg-open https://claude.ai/new >/dev/null 2>&1 &
    fi
}

# A website in a window of its own (app/system/webapps.py makes its entry in the app menu)
open_webapp() {  # id address
    local b
    if b=$(app_browser); then
        nohup "$b" --app="$2" --class="aiweb-$1" >/dev/null 2>&1 &
    elif command -v firefox >/dev/null; then
        nohup firefox --no-remote --class "aiweb-$1" --name "aiweb-$1" \
            --profile "$(firefox_profile "$DATA/webapps/$1" "$HOME/snap/firefox/common/aiweb-$1")" "$2" >/dev/null 2>&1 &
    else
        xdg-open "$2" >/dev/null 2>&1 &
    fi
}

# LocalSend: files to phones and PCs over your own Wi-Fi. The project's own release from GitHub, checked, for this user only.
LOCALSEND_VERSION='1.18.0'
LOCALSEND_SHA256='5054f970dda73787a95fcd706dac62cdfb810ff4bde8c5a20f1332ee5d908afb'
localsend_ready() { [ -x "$DATA/localsend/localsend_app" ] && [ "$(cat "$DATA/localsend/VERSION" 2>/dev/null)" = "$LOCALSEND_VERSION" ]; }
install_localsend() {
    local tmp
    tmp=$(mktemp -d)
    if download "https://github.com/localsend/localsend/releases/download/v$LOCALSEND_VERSION/LocalSend-$LOCALSEND_VERSION-linux-x86-64.tar.gz" "$tmp/a.tar.gz" &&
        echo "$LOCALSEND_SHA256  $tmp/a.tar.gz" | sha256sum -c --quiet - >/dev/null 2>&1 &&
        mkdir "$tmp/app" && tar -xzf "$tmp/a.tar.gz" -C "$tmp/app" && [ -x "$tmp/app/localsend_app" ]; then
        echo "$LOCALSEND_VERSION" >"$tmp/app/VERSION"
        rm -rf "${DATA:?}/localsend"
        mkdir -p "$DATA" "$APPS" "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"
        mv "$tmp/app" "$DATA/localsend"
        cp "$DATA/localsend/data/flutter_assets/assets/img/logo-256.png" \
            "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps/localsend.png" 2>/dev/null
        cat >"$APPS/org.localsend.localsend_app.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=LocalSend
Comment=Send files to phones and PCs on your Wi-Fi
Exec="$LOCALBIN/aiw" send %F
Icon=localsend
Terminal=false
Categories=Network;FileTransfer;
StartupWMClass=org.localsend.localsend_app
EOF
    fi
    rm -rf "$tmp"
    localsend_ready
}

# Our own apps have a sign of their own; icons.js puts it on a tile in the theme's colour
app_signs() {  # on|undo
    local to="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" sign kind
    for sign in "$APP"/assets/apps/*.svg; do
        kind=scalable
        if [[ $sign == *-symbolic.svg ]]; then kind=symbolic; fi
        if [ "${1:-}" = undo ]; then
            rm -f "$to/$kind/apps/${sign##*/}"
        else
            mkdir -p "$to/$kind/apps"
            cp --remove-destination "$sign" "$to/$kind/apps/"
        fi
    done
}

write_desktop() {  # file name comment exec icon terminal [extra lines]   (CATEGORIES=… for another menu group)
    cat >"$1" <<EOF
[Desktop Entry]
Type=Application
Name=$2
Comment=$3
Exec=$4
Icon=$5
Terminal=$6
Path=$AI
Categories=${CATEGORIES:-Utility;}
${7:-}
EOF
    chmod +x "$1"
}

# One Settings app: every way into GNOME's own (its pages in the top-right menu, a right-click on the desktop, Zorin's look
# window) opens ours. Copies in the person's own folder only; `one_settings undo` takes them away.
SETTINGS_PAGES='wifi=network bluetooth=network network=network wwan=network display=display color=display sound=sound notifications=notify power=power
mouse=mouse keyboard=keyboard region=keyboard datetime=time universal-access=access privacy=privacy background=themes ubuntu=taste
system=more users=more applications=more printers=more online-accounts=more sharing=more multitasking=more search=more about=about info-overview=about'
one_settings() {  # [undo]
    local pair from own off
    for pair in $SETTINGS_PAGES; do
        own="$APPS/gnome-${pair%%=*}-panel.desktop"
        if [ "${1:-}" = undo ]; then
            [ -f "$own" ] && grep -q "$LOCALBIN/aiw" "$own" && rm -f "$own"
            continue
        fi
        from="/usr/share/applications/${own##*/}"
        [ -f "$from" ] || continue
        [ -e "$own" ] && ! grep -q "$LOCALBIN/aiw" "$own" && continue  # the person's own
        sed -e "s|^Exec=.*|Exec=$LOCALBIN/aiw home ${pair#*=}|" -e '/^DBusActivatable/d' "$from" >"$own"
    done
    own="$APPS/zorin-appearance.desktop"
    if [ "${1:-}" = undo ]; then
        [ -f "$own" ] && grep -q '^X-4lii=' "$own" && rm -f "$own"
    elif [ -f /usr/share/applications/zorin-appearance.desktop ] && [ ! -e "$own" ]; then
        sed -e '/^NoDisplay=/d' -e '0,/^\[Desktop Entry\]/s//[Desktop Entry]\nNoDisplay=true\nX-4lii=hidden/' /usr/share/applications/zorin-appearance.desktop >"$own"
    fi
    # its results in GNOME's search lead to the other window too
    off=$(gsettings get org.gnome.desktop.search-providers disabled 2>/dev/null) || return 0
    if [ "${1:-}" = undo ]; then
        [ -e "$DATA/settings-search-off" ] || return 0
        rm -f "$DATA/settings-search-off"
        off=${off//", 'org.gnome.Settings.desktop'"/}
        off=${off//"'org.gnome.Settings.desktop', "/}
        off=${off//"'org.gnome.Settings.desktop'"/}
        [[ $off == '[]' ]] && off='@as []'
    elif [[ $off == *org.gnome.Settings.desktop* ]]; then
        return 0
    else
        : >"$DATA/settings-search-off"
        if [[ $off == *'[]'* ]]; then off="['org.gnome.Settings.desktop']"; else off="${off%]}, 'org.gnome.Settings.desktop']"; fi
    fi
    gsettings set org.gnome.desktop.search-providers disabled "$off" 2>/dev/null
    return 0
}

# Ctrl+Alt+A: a GNOME custom shortcut (Zorin's desktop is GNOME)
set_hotkey() {
    local list k="$KEYS.custom-keybinding:$KEY_PATH"
    list=$(gsettings get "$KEYS" custom-keybindings 2>/dev/null) || return 1
    if [[ $list != *"$KEY_PATH"* ]]; then
        if [[ $list == *'[]'* ]]; then list="['$KEY_PATH']"; else list="${list%]}, '$KEY_PATH']"; fi
        gsettings set "$KEYS" custom-keybindings "$list" || return 1
    fi
    gsettings set "$k" name 'Ask Claude' &&
        gsettings set "$k" command "$LOCALBIN/aiw show" &&
        gsettings set "$k" binding '<Control><Alt>a'
}

unset_hotkey() {
    local list
    list=$(gsettings get "$KEYS" custom-keybindings 2>/dev/null) || return 0
    list=${list//", '$KEY_PATH'"/}
    list=${list//"'$KEY_PATH', "/}
    list=${list//"'$KEY_PATH'"/}
    if [[ $list == *'[]'* ]]; then list='@as []'; fi
    gsettings set "$KEYS" custom-keybindings "$list"
    dconf reset -f "$KEY_PATH" 2>/dev/null
    return 0
}

# Persian keyboard next to the one already there (switch with Super+Space)
add_persian_keyboard() {
    local src
    src=$(gsettings get org.gnome.desktop.input-sources sources 2>/dev/null) || return 1
    if [[ $src == *"'ir'"* ]]; then return 0; fi
    if [[ $src == *'[]'* ]]; then  # nothing chosen yet: the keyboard the system was installed with, then Persian
        local first
        first=$(sed -nE 's/^XKBLAYOUT="?([a-z]+).*/\1/p' /etc/default/keyboard 2>/dev/null)
        if [ "$first" = ir ]; then first=us; fi
        src="[('xkb', '${first:-us}'), ('xkb', 'ir')]"
    else
        src="${src%]}, ('xkb', 'ir')]"
    fi
    gsettings set org.gnome.desktop.input-sources sources "$src"
}

# The Mac look: WhiteSur, a macOS-style theme by Vince Liu (github.com/vinceliuice), dark variant + Mac cursors.
# Ready-made files only (no build, no installer script): unpacked into the user's themes and icons folders.
MAC_TAG='2026-09-10'
MAC_CURSORS_REF='e190baf618ed95ee217d2fd45589bd309b37672b'
mac_look_ready() {
    [ -f "$DATA/mac/VERSION" ] && [ "$(cat "$DATA/mac/VERSION")" = "$MAC_TAG" ] &&
        [ -f "$HOME/.local/share/themes/WhiteSur-Dark/index.theme" ]
}
install_mac_look() {
    if mac_look_ready; then ok 'Mac look'; return 0; fi
    local tmp rc
    tmp=$(mktemp -d) || return 1
    mac_look_files "$tmp"
    rc=$?
    rm -rf "${tmp:?}"
    return $rc
}
mac_look_files() {  # tmp
    local tmp=$1 themes="$HOME/.local/share/themes" icons="$HOME/.local/share/icons" res out
    if ! download "https://github.com/vinceliuice/WhiteSur-gtk-theme/archive/refs/tags/$MAC_TAG.tar.gz" "$tmp/gtk.tar.gz" ||
        ! tar -xzf "$tmp/gtk.tar.gz" -C "$tmp" --wildcards '*/release/WhiteSur-Dark.tar.xz'; then
        warn 'The Mac look could not be downloaded (GitHub). Run Setup.sh again later.'
        return 1
    fi
    mkdir -p "$themes" "$icons" "$DATA/mac"
    rm -rf "${themes:?}/WhiteSur-Dark" "${DATA:?}/mac/gtk4"
    tar -xJf "$tmp"/*/release/WhiteSur-Dark.tar.xz -C "$themes" || { warn 'The Mac theme could not be unpacked.'; return 1; }
    # GTK 4 apps (Settings, Files…) read the theme from ~/.config/gtk-4.0/gtk.css: unpack its styles and pictures
    while IFS= read -r res; do
        out="$DATA/mac/gtk4/${res#/org/gnome/theme/}"
        mkdir -p "$(dirname "$out")"
        gresource extract "$themes/WhiteSur-Dark/gtk-4.0/gtk.gresource" "$res" >"$out" || return 1
    done < <(gresource list "$themes/WhiteSur-Dark/gtk-4.0/gtk.gresource")
    if download "https://github.com/vinceliuice/WhiteSur-cursors/archive/$MAC_CURSORS_REF.tar.gz" "$tmp/cursors.tar.gz" &&
        tar -xzf "$tmp/cursors.tar.gz" -C "$tmp" --wildcards '*/dist'; then
        rm -rf "${icons:?}/WhiteSur-cursors"
        cp -r "$tmp"/WhiteSur-cursors-*/dist "$icons/WhiteSur-cursors"
    else
        warn 'The Mac cursor could not be downloaded; the rest of the Mac look is there.'
    fi
    echo "$MAC_TAG" >"$DATA/mac/VERSION"
    ok "Mac look (WhiteSur $MAC_TAG)"
}
restore_shortcuts() {  # Windows+V opens the notification list again, as GNOME has it
    if [ -f "$DATA/super-v-was-notifications" ]; then
        gsettings set org.gnome.shell.keybindings toggle-message-tray "['<Super>v', '<Super>m']" 2>/dev/null
        rm -f "$DATA/super-v-was-notifications"
    fi
    if [ -f "$DATA/super-h-was-minimize" ]; then  # and Windows+H minimizes the window again
        gsettings set org.gnome.desktop.wm.keybindings minimize "['<Super>h']" 2>/dev/null
        rm -f "$DATA/super-h-was-minimize"
    fi
}
MADE_THEMES="$DATA/themes"  # the ones Claude made (aiw theme make)
is_made_theme() { [[ ${1:-} =~ ^my-[a-z0-9-]+$ ]] && [ -f "$MADE_THEMES/$1.json" ]; }

remove_theme() {  # puts back the wallpaper, colours and icons from before a theme was chosen (themes.js)
    local schema key value
    [ -f "$DATA/theme/previous" ] || return 0
    while read -r schema key value; do
        [ -n "$key" ] && gsettings set "$schema" "$key" "$value" 2>/dev/null
    done <"$DATA/theme/previous"
    rm -rf "${DATA:?}/theme"
}
remove_colours() {  # the icon theme from before our app icons, and Claude's sign (_syncColours in extension.js)
    local icons="${XDG_DATA_HOME:-$HOME/.local/share}/icons" now
    now=$(gsettings get org.gnome.desktop.interface icon-theme 2>/dev/null)
    if [[ $now == "'AIWorkspace-"* ]] && [ -s "$DATA/colours/icons-before" ]; then
        gsettings set org.gnome.desktop.interface icon-theme "$(cat "$DATA/colours/icons-before")" 2>/dev/null
    fi
    rm -rf "$icons"/AIWorkspace-* "$icons"/hicolor/scalable/apps/aiworkspace{,-4lii}.svg "${DATA:?}/colours" "${DATA:?}/rainbow"
}
remove_daylight() {  # the light or dark look from before "Light by day, dark by night" (extension.js)
    local key value
    if [ -f "$DATA/daylight/previous" ]; then
        while IFS='=' read -r key value; do
            [ -n "$key" ] && gsettings set org.gnome.desktop.interface "$key" "$value" 2>/dev/null
        done <"$DATA/daylight/previous"
    fi
    rm -rf "${DATA:?}/daylight"
}
remove_mode() {  # a mode was on (controls.js): notifications and the night light as before
    [ -f "$DATA/mode.json" ] || return 0
    python3 - "$DATA/mode.json" <<'EOF' | while read -r schema key value; do gsettings set "$schema" "$key" "$value" 2>/dev/null; done
import json, sys
for schema, key, before, _during in json.load(open(sys.argv[1], encoding="utf-8")).get("old", []):
    print(schema, key, str(before).lower())
EOF
    rm -f "$DATA/mode.json"
}
boot_logo_on() { [ -d /usr/share/plymouth/themes/4lii ] || [ -e /usr/share/gdm/dconf/95-4lii-os ]; }

# sign in with your face (app/face/face.sh does the part that needs the password; here is only what belongs to the person)
FACE_UUID='gaze@gundulabs.com'
FACE_SCHEMA='org.gnome.shell.extensions.gaze'
FACE_APP="$APPS/com.gundulabs.Gaze.desktop"
face_on_pc() { [ -e /etc/pam.d/gdm-face ] && [ -d /var/lib/4lii-os-face ]; }
get_face_files() {  # into $DATA/face; face.sh checks them again
    local sum name url
    rm -rf "${DATA:?}/face"
    mkdir -p "$DATA/face"
    while read -r sum name url; do
        echo "Getting $name..."
        download "$url" "$DATA/face/$name" && echo "$sum  $DATA/face/$name" | sha256sum -c --quiet - >/dev/null 2>&1 || return 1
    done <"$APP/face/files.txt"
}
face_in_desktop() {  # the lock screen; the program's window opens from Settings, so it needs no place in the app menu
    local list
    list=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null) || return 1
    if [[ $list != *"'$FACE_UUID'"* ]]; then
        if [[ $list == *'[]' ]]; then list="['$FACE_UUID']"; else list="${list%]}, '$FACE_UUID']"; fi
        gsettings set org.gnome.shell enabled-extensions "$list" || return 1
    fi
    gsettings set "$FACE_SCHEMA" enable-face-authentication true || return 1
    printf '[Desktop Entry]\nType=Application\nName=Gaze\nExec=gaze-gui\nIcon=com.gundulabs.Gaze\nNoDisplay=true\n' >"$FACE_APP"
}
face_out_of_desktop() {
    local list
    if list=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null) && [[ $list == *"'$FACE_UUID'"* ]]; then
        list=${list//", '$FACE_UUID'"/}
        list=${list//"'$FACE_UUID', "/}
        list=${list//"'$FACE_UUID'"/}
        [[ $list == '[]' ]] && list='@as []'
        gsettings set org.gnome.shell enabled-extensions "$list" 2>/dev/null
    fi
    dconf reset -f /org/gnome/shell/extensions/gaze/ 2>/dev/null
    rm -f "$FACE_APP"
}

remove_mac_look() {  # puts back the look from before, Zorin's taskbar too
    local line
    if [ -f "$DATA/mac/previous" ]; then
        while IFS='=' read -r key value; do
            [ -n "$key" ] && gsettings set org.gnome.desktop.interface "$key" "$value" 2>/dev/null
        done <"$DATA/mac/previous"
        rm -f "$DATA/mac/previous"
    fi
    if [ -f "$DATA/mac/taskbar-was-on" ]; then
        line=$(cat "$DATA/mac/taskbar-was-on")
        gnome-extensions enable "${line/#on/zorin-taskbar@zorinos.com}" 2>/dev/null
        rm -f "$DATA/mac/taskbar-was-on"
    fi
    for line in gtk-3.0 gtk-4.0; do
        [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/$line/gtk.css" ] &&
            sed -i '/AI Workspace Mac look/d' "${XDG_CONFIG_HOME:-$HOME/.config}/$line/gtk.css"
    done
    rm -rf "$HOME/.local/share/themes/WhiteSur-Dark" "$HOME/.local/share/icons/WhiteSur-cursors" "${DATA:?}/mac"
}

install_vazirmatn() {
    if ls "$FONTS"/Vazirmatn-*.ttf >/dev/null 2>&1; then ok 'Vazirmatn'; return 0; fi
    local tag zip="$DATA/vazirmatn.zip"
    tag=$(latest_tag rastikerdar/vazirmatn) || { warn 'Could not reach GitHub for Vazirmatn.'; return 1; }
    if download "https://github.com/rastikerdar/vazirmatn/releases/download/$tag/vazirmatn-$tag.zip" "$zip" &&
        mkdir -p "$FONTS" &&
        python3 - "$zip" "$FONTS" <<'EOF'
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    for n in z.namelist():
        b = os.path.basename(n)
        if "fonts/ttf/" in n and b.startswith("Vazirmatn-") and b.endswith(".ttf"):
            with open(os.path.join(sys.argv[2], b), "wb") as f:
                f.write(z.read(n))
EOF
    then
        fc-cache -f "$FONTS" >/dev/null 2>&1
        rm -f "$zip"
        ok "Vazirmatn $tag"
        return 0
    fi
    rm -f "$zip"
    warn 'Vazirmatn could not be installed.'
    return 1
}

# Daily at 13:00 (or later that day if the PC was off) and at every log-in. Not right now: setup just did it.
install_timer() {  # with automatic updates off, only the service is written: Update now starts it
    mkdir -p "$UNITS"
    cat >"$UNITS/aiworkspace-update.service" <<EOF
[Unit]
Description=Keep 4lii OS and Claude Code up to date
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=$APP/aiw update --by-itself

[Install]
WantedBy=default.target
EOF
    cat >"$UNITS/$TIMER" <<EOF
[Unit]
Description=Check for 4lii OS updates every day and after log-in

[Timer]
OnCalendar=*-*-* 13:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
    systemctl --user daemon-reload 2>/dev/null || return 1
    [ -e "$AUTO_OFF" ] && return 0
    systemctl --user enable aiworkspace-update.service >/dev/null 2>&1 &&
        systemctl --user enable --now "$TIMER" >/dev/null 2>&1
}

# Claude in the desktop: a GNOME Shell extension (hold the Windows key). It turns on at the next log-in.
# the iPhone's part starts when the desktop or Settings asks it something; one that runs already makes way for the new version
PHONE_SERVICE="${XDG_DATA_HOME:-$HOME/.local/share}/dbus-1/services/org.aiworkspace.Phone.service"
install_phone_service() {
    mkdir -p "$(dirname "$PHONE_SERVICE")"
    printf '[D-BUS Service]\nName=org.aiworkspace.Phone\nExec=%s phone serve\n' "$LOCALBIN/aiw" >"$PHONE_SERVICE"
    gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.ReloadConfig >/dev/null 2>&1
    busctl --user --auto-start=no call org.aiworkspace.Phone /org/aiworkspace/Phone org.aiworkspace.Phone Restart >/dev/null 2>&1
    return 0
}

install_extension() {
    mkdir -p "$EXTENSIONS"
    ln -sfn "$APP/shell/$EXT_UUID" "$EXTENSIONS/$EXT_UUID"
    # the shortcuts (Windows+V, Windows+Shift+S, Windows+H) are settings of the extension: GNOME reads them compiled
    glib-compile-schemas "$APP/shell/$EXT_UUID/schemas" || return 1
    local list
    list=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null) || return 1
    if [[ $list != *"'$EXT_UUID'"* ]]; then
        if [[ $list == *'[]'* ]]; then list="['$EXT_UUID']"; else list="${list%]}, '$EXT_UUID']"; fi
        gsettings set org.gnome.shell enabled-extensions "$list" || return 1
    fi
    gsettings set org.gnome.shell disable-user-extensions false 2>/dev/null
    [ -n "${AIW_FROM_ISO:-}" ] && return 0  # GNOME starts after this
    gnome-extensions enable "$EXT_UUID" >/dev/null 2>&1   # works right away only if the desktop already knows it
    return 0
}

remove_extension() {
    local list
    gnome-extensions disable "$EXT_UUID" >/dev/null 2>&1
    if list=$(gsettings get org.gnome.shell enabled-extensions 2>/dev/null); then
        list=${list//", '$EXT_UUID'"/}
        list=${list//"'$EXT_UUID', "/}
        list=${list//"'$EXT_UUID'"/}
        if [[ $list == *'[]'* ]]; then list='@as []'; fi
        gsettings set org.gnome.shell enabled-extensions "$list"
    fi
    rm -f "$EXTENSIONS/$EXT_UUID"
}

extension_on() {
    [ -e "$EXTENSIONS/$EXT_UUID/extension.js" ] &&
        [[ $(gsettings get org.gnome.shell enabled-extensions 2>/dev/null) == *"'$EXT_UUID'"* ]]
}

voice_ready() {
    [ -x "$VOICE/sherpa/bin/sherpa-onnx-offline" ] && [ -f "$VOICE/whisper/base-encoder.int8.onnx" ] &&
        [ -f "$VOICE/whisper/base-decoder.int8.onnx" ] && [ -f "$VOICE/whisper/base-tokens.txt" ]
}

hearing_accurate_ready() {
    [ -f "$VOICE/whisper-small/small-encoder.int8.onnx" ] && [ -f "$VOICE/whisper-small/small-decoder.int8.onnx" ] &&
        [ -f "$VOICE/whisper-small/small-tokens.txt" ]
}

speak_ready() {
    [ -x "$VOICE/sherpa/bin/sherpa-onnx-offline-tts" ] && [ -f "$VOICE/tts/fa.onnx" ] && [ -f "$VOICE/tts/en.onnx" ] &&
        [ -d "$VOICE/tts/espeak-ng-data" ]
}

wake_ready() {
    [ -x "$VOICE/sherpa/bin/sherpa-onnx-keyword-spotter" ] && [ -f "$VOICE/kws/encoder.int8.onnx" ] &&
        [ -f "$VOICE/kws/tokens.txt" ]
}

SHERPA_RELEASES='https://github.com/k2-fsa/sherpa-onnx/releases/download'

# download and unpack a .tar.bz2 from sherpa-onnx's GitHub releases into a fresh folder
fetch_sherpa() {  # path-in-releases folder
    local tmp="$DATA/download.tar.bz2"
    rm -rf "$2" && mkdir -p "$2" &&
        download "$SHERPA_RELEASES/$1" "$tmp" &&
        tar -xjf "$tmp" -C "$2" --strip-components=1
    local rc=$?
    rm -f "$tmp"
    return $rc
}

# pactl, paplay and parecord, at the end of PATH (the system's own come first)
install_sound_tools() {  # SOUND_TOOLS=always: also when this PC has them (for the ISO)
    local to="$DATA/sound/bin"
    if [ -x "$to/paplay" ] || { [ "${SOUND_TOOLS:-}" != always ] && command -v pactl >/dev/null && command -v parecord >/dev/null; }; then ok 'Sound tools'; return 0; fi
    if python3 "$(dirname "${BASH_SOURCE[0]}")/system/soundtools.py" "$to"; then ok 'Sound tools'; return 0; fi
    warn 'The sound tools could not be downloaded (Settings › Sound needs them). Update the system once and start this again.'
    return 1
}

# Voice, all on this PC (no Google, works offline), from sherpa-onnx's GitHub releases:
#   hearing: OpenAI's Whisper "base" (about 200 MB) and "small" (about 640 MB, much better Persian),
#   talking back: Piper voices for Persian and English
#   (about 135 MB), "Hey Claude": a small keyword spotter (about 17 MB).
install_voice() {
    if [ "$(uname -m)" != x86_64 ]; then warn "Voice has no build for $(uname -m) yet: type instead."; return 1; fi
    local tmp="$DATA/unpack" failed=0
    if [ "$(cat "$VOICE/sherpa/VERSION" 2>/dev/null)" != "$SHERPA_VERSION" ] ||
        ! [ -x "$VOICE/sherpa/bin/sherpa-onnx-offline-tts" ] || ! [ -x "$VOICE/sherpa/bin/sherpa-onnx-keyword-spotter" ] ||
        ! [ -x "$VOICE/sherpa/bin/sherpa-onnx-offline" ]; then
        echo '    Downloading the speech engine (about 30 MB)...'
        if fetch_sherpa "$SHERPA_VERSION/sherpa-onnx-$SHERPA_VERSION-linux-x64-shared.tar.bz2" "$tmp"; then
            mkdir -p "$VOICE/sherpa/bin" "$VOICE/sherpa/lib"
            rm -f "$VOICE"/sherpa/lib/*
            cp --remove-destination "$tmp"/lib/* "$VOICE/sherpa/lib/"
            for b in sherpa-onnx-offline sherpa-onnx-offline-tts sherpa-onnx-keyword-spotter; do
                cp --remove-destination "$tmp/bin/$b" "$VOICE/sherpa/bin/"
            done
            echo "$SHERPA_VERSION" >"$VOICE/sherpa/VERSION"
        else
            warn 'The speech engine could not be installed.'
            failed=1
        fi
    fi
    if ! voice_ready; then
        echo '    Downloading the hearing model (about 200 MB, once)...'
        if fetch_sherpa asr-models/sherpa-onnx-whisper-base.tar.bz2 "$tmp"; then
            mkdir -p "$VOICE/whisper"
            cp --remove-destination "$tmp"/base-encoder.int8.onnx "$tmp"/base-decoder.int8.onnx "$tmp"/base-tokens.txt "$VOICE/whisper/"
        else
            failed=1
        fi
    fi
    if ! hearing_accurate_ready; then
        echo '    Downloading the accurate hearing model for Persian (about 640 MB, once)...'
        if fetch_sherpa asr-models/sherpa-onnx-whisper-small.tar.bz2 "$tmp"; then
            mkdir -p "$VOICE/whisper-small"
            cp --remove-destination "$tmp"/small-encoder.int8.onnx "$tmp"/small-decoder.int8.onnx "$tmp"/small-tokens.txt "$VOICE/whisper-small/"
        else
            failed=1
        fi
    fi
    mkdir -p "$VOICE/tts"
    if ! [ -f "$VOICE/tts/fa.onnx" ] || ! [ -d "$VOICE/tts/espeak-ng-data" ]; then
        echo '    Downloading the Persian voice (about 70 MB, once)...'
        if fetch_sherpa tts-models/vits-piper-fa_IR-amir-medium.tar.bz2 "$tmp"; then
            cp --remove-destination "$tmp/fa_IR-amir-medium.onnx" "$VOICE/tts/fa.onnx"
            cp --remove-destination "$tmp/tokens.txt" "$VOICE/tts/fa-tokens.txt"
            rm -rf "$VOICE/tts/espeak-ng-data"
            cp -r "$tmp/espeak-ng-data" "$VOICE/tts/"
        else
            failed=1
        fi
    fi
    # "kristin" is in the public domain, so it may be in our ISO. A PC that has the voice from before ("amy", its licence is not clear) keeps it.
    if ! [ -f "$VOICE/tts/en.onnx" ]; then
        echo '    Downloading the English voice (about 70 MB, once)...'
        if fetch_sherpa tts-models/vits-piper-en_US-kristin-medium.tar.bz2 "$tmp"; then
            cp --remove-destination "$tmp/en_US-kristin-medium.onnx" "$VOICE/tts/en.onnx"
            cp --remove-destination "$tmp/tokens.txt" "$VOICE/tts/en-tokens.txt"
            echo kristin >"$VOICE/tts/en-voice"
        else
            failed=1
        fi
    fi
    if ! wake_ready; then
        echo '    Downloading "Hey Claude" (about 17 MB, once)...'
        if fetch_sherpa kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2 "$tmp"; then
            mkdir -p "$VOICE/kws"
            for part in encoder decoder joiner; do
                cp --remove-destination "$tmp/$part-epoch-12-avg-2-chunk-16-left-64.int8.onnx" "$VOICE/kws/$part.int8.onnx"
            done
            cp --remove-destination "$tmp/tokens.txt" "$VOICE/kws/tokens.txt"
        else
            failed=1
        fi
    fi
    rm -rf "$tmp"
    voice_ready && ok 'Claude hears you (Persian and English, offline)'
    hearing_accurate_ready && ok 'Accurate hearing for Persian'
    speak_ready && ok 'Claude talks back (Persian and English voices, offline)'
    wake_ready && ok 'Say "Hey Claude" (offline)'
    if [ $failed = 0 ] && voice_ready && hearing_accurate_ready && speak_ready && wake_ready; then return 0; fi
    warn 'Some voice parts could not be downloaded. Run Setup again later.'
    return 1
}

SETTINGS_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/aiworkspace/settings"

setting() {  # key: prints on|off (everything is on unless turned off)
    local v
    v=$(sed -n "s/^$1=//p" "$SETTINGS_FILE" 2>/dev/null | tail -1)
    case "$v" in off | 0 | no | false) echo off ;; *) echo on ;; esac
}

set_setting() {  # key on|off
    mkdir -p "$(dirname "$SETTINGS_FILE")"
    touch "$SETTINGS_FILE"
    sed -i "/^$1=/d" "$SETTINGS_FILE"
    echo "$1=$2" >>"$SETTINGS_FILE"
}

# One setup or update at a time (the daily update must not swap files while setup runs)
take_lock() {  # wait|now
    [ -n "${AIW_LOCKED:-}" ] && return 0
    mkdir -p "$DATA"
    exec 9>"$DATA/.lock"
    if [ "$1" = now ]; then flock -n 9; else flock 9; fi && export AIW_LOCKED=1
}

# Reminders and timers: a systemd user timer each, kept across restarts (Persistent=true).
# The text is in $REMINDERS/ID ("when|text"); when it is due, "aiw notify-reminder ID" shows it.
REMINDERS="$DATA/reminders"

add_reminder() {  # "YYYY-MM-DD HH:MM:SS" text
    local id
    id="aiw-remind-$(date +%s)-$RANDOM"
    mkdir -p "$REMINDERS" "$UNITS"
    printf '%s|%s\n' "$1" "$2" >"$REMINDERS/$id"
    cat >"$UNITS/$id.service" <<EOF
[Unit]
Description=4lii OS reminder

[Service]
Type=oneshot
ExecStart=$APP/aiw notify-reminder $id
EOF
    cat >"$UNITS/$id.timer" <<EOF
[Unit]
Description=4lii OS reminder at $1

[Timer]
OnCalendar=$1
Persistent=true
AccuracySec=1s

[Install]
WantedBy=timers.target
EOF
    systemctl --user daemon-reload 2>/dev/null
    systemctl --user enable --now "$id.timer" >/dev/null 2>&1 || return 1
    printf '%s\n' "$id"
}

remove_reminder() {  # id
    local id="${1:?}"
    case "$id" in aiw-remind-*) ;; *) return 1 ;; esac
    systemctl --user disable --now "$id.timer" >/dev/null 2>&1
    rm -f "${UNITS:?}/$id.timer" "${UNITS:?}/$id.service" "${REMINDERS:?}/$id"
    systemctl --user daemon-reload 2>/dev/null
}

# "Customize your OS how you want" (4lii's Taste): every change Claude makes there is a GNOME setting changed with
# `aiw tweak set`, and kept here (one file per change: date, what, schema, key, old value, new value) so it can be undone
TWEAKS="$DATA/tweaks"

tweak_set() {  # schema key value "what it does"
    local schema="${1:?}" key="${2:?}" value="${3?}" what="${4:-$2}" old new id
    old=$(gsettings get "$schema" "$key" 2>&1) || { echo "There is no setting $schema $key: $old"; return 1; }
    gsettings set "$schema" "$key" "$value" || return 1
    new=$(gsettings get "$schema" "$key" 2>/dev/null)
    mkdir -p "$TWEAKS"
    id="tweak-$(date +%s%N)"
    printf '%s\n' "$(date '+%Y-%m-%d %H:%M')" "${what//$'\n'/ }" "$schema" "$key" "$old" "$new" >"$TWEAKS/$id"
    echo "Changed: $what"
    echo "To undo it: Settings › Customize, or  aiw tweak undo $id"
}

tweak_undo() {  # id
    local id="${1:?}" t
    case "$id" in tweak-*) ;; *) return 1 ;; esac
    [ -f "$TWEAKS/$id" ] || { echo "No change $id"; return 1; }
    mapfile -t t <"$TWEAKS/$id"
    gsettings set "${t[2]}" "${t[3]}" "${t[4]}" || return 1
    rm -f "${TWEAKS:?}/$id"
    echo "Undone: ${t[1]}"
}

tweak_ids() {  # newest first
    local f
    for f in "$TWEAKS"/tweak-*; do [ -f "$f" ] && basename "$f"; done | sort -r
}
