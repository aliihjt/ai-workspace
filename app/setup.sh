#!/bin/bash
# AI Workspace for Zorin OS: turns this PC into a Claude-first computer (run ./Setup.sh).
# Everything it does is written to ~/.local/share/aiworkspace/setup-log.txt
# It installs for this user only: no sudo, no password.
SRC="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
# shellcheck source=app/common.sh
. "$SRC/common.sh"

if [ "$(id -u)" = 0 ]; then
    echo 'Run Setup.sh without sudo: 4lii OS installs for your own user.'
    exit 1
fi
mkdir -p "$DATA"
take_lock wait
exec > >(tee "$DATA/setup-log.txt") 2>&1
problems=()

printf '\033[1m4lii OS: setup. About 10 minutes, needs internet.\033[0m\n'

step '1/8  Copy 4lii OS to this PC'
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
    ok "Claude chat window ($(basename "$b" .sh))"
elif command -v firefox >/dev/null; then
    firefox_profile >/dev/null
    ok 'Claude chat window (Firefox)'
fi

step '4/8  Voice: Claude hears you, talks back, and answers to "Hey Claude"'
install_sound_tools || problems+=('sound tools')
install_voice || problems+=('voice')

step '5/8  App menu and the Ctrl+Alt+A shortcut'
mkdir -p "$APPS"
ask_icon="$APP/assets/ai-workspace-ask.svg"
icon="$APP/assets/ai-workspace.svg"
# One app in the app menu: Settings, for the computer and for Claude. The other entries stay for shortcuts and window icons, but hidden.
hidden='NoDisplay=true'
write_desktop "$APPS/aiworkspace-home.desktop" 'Settings' \
    'This computer and Claude: Wi-Fi, display, sound, themes, chats, memory, PC health' "$LOCALBIN/aiw home settings" \
    org.gnome.Settings false "Keywords=claude;ai;assistant;siri;home;voice;chat;memory;settings;taste;theme;icons;preferences;health;update;wifi;internet;network;bluetooth;display;screen;sound;volume;battery;power;mouse;touchpad;keyboard;language;time;privacy;printer;account;password;
StartupWMClass=org.aiworkspace.Home
StartupNotify=true
Actions=ask;talk;taste;health;

[Desktop Action ask]
Name=Ask Claude
Exec=$LOCALBIN/aiw show

[Desktop Action talk]
Name=Talk and chats
Exec=$LOCALBIN/aiw home talk

[Desktop Action taste]
Name=4lii's Taste
Exec=$LOCALBIN/aiw home taste

[Desktop Action health]
Name=This PC
Exec=$LOCALBIN/aiw home health"
write_desktop "$APPS/aiworkspace-ask.desktop" 'Ask Claude' \
    'Tell Claude what to do on this PC (or hold the Windows key)' "$LOCALBIN/aiw show" "$ask_icon" false "$hidden"
write_desktop "$APPS/aiworkspace-claude.desktop" 'Claude' 'Chat with Claude' "$LOCALBIN/aiw claude" "$icon" false \
    "$hidden"$'\nStartupWMClass=AIWorkspaceClaude'
write_desktop "$APPS/aiworkspace-shots.desktop" 'Screenshot' 'Draw on a screenshot' "$LOCALBIN/aiw shot %f" \
    applets-screenshooter false "$hidden"$'\nStartupWMClass=org.aiworkspace.Shots'
write_desktop "$APPS/aiworkspace-rename.desktop" 'Rename files' 'Many names at once' "$LOCALBIN/aiw rename %F" \
    document-edit false "$hidden"$'\nStartupWMClass=org.aiworkspace.Rename'
write_desktop "$APPS/aiworkspace-studio.desktop" 'Ready to post' 'Pictures and videos ready to post or send' "$LOCALBIN/aiw studio %F" \
    image-x-generic false "$hidden"$'\nStartupWMClass=org.aiworkspace.Studio'
app_signs on
CATEGORIES='AudioVideo;Audio;Video;Player;' write_desktop "$APPS/aiworkspace-player.desktop" 'Player' 'Your music and videos' "$LOCALBIN/aiw play %F" \
    org.aiworkspace.Player false "Keywords=music;video;song;film;movie;mp3;album;play;
StartupWMClass=org.aiworkspace.Player
StartupNotify=true
MimeType=audio/mpeg;audio/mp4;audio/x-m4a;audio/aac;audio/flac;audio/ogg;audio/x-vorbis+ogg;audio/x-opus+ogg;audio/opus;audio/x-wav;audio/vnd.wave;video/mp4;video/x-matroska;video/webm;video/quicktime;video/x-msvideo;video/mpeg;video/ogg;video/3gpp;"
CATEGORIES='Network;Email;' write_desktop "$APPS/aiworkspace-mail.desktop" 'Mail' 'Your email and contacts' "$LOCALBIN/aiw mail %u" \
    org.aiworkspace.Mail false "Keywords=email;mail;inbox;message;letter;gmail;contacts;address book;people;
StartupWMClass=org.aiworkspace.Mail
StartupNotify=true
MimeType=x-scheme-handler/mailto;text/vcard;text/x-vcard;"
CATEGORIES='Graphics;Viewer;' write_desktop "$APPS/aiworkspace-photos.desktop" 'Photos' 'Your pictures' "$LOCALBIN/aiw photos %F" \
    org.aiworkspace.Photos false "Keywords=picture;image;photo;gallery;album;crop;
StartupWMClass=org.aiworkspace.Photos
StartupNotify=true
MimeType=image/jpeg;image/png;image/gif;image/webp;image/svg+xml;image/bmp;image/tiff;image/avif;image/heif;"
CATEGORIES='Office;Viewer;' write_desktop "$APPS/aiworkspace-documents.desktop" 'Documents' 'Read and mark PDFs' "$LOCALBIN/aiw documents %f" \
    org.aiworkspace.Documents false "Keywords=pdf;book;read;document;paper;
StartupWMClass=org.aiworkspace.Documents
StartupNotify=true
MimeType=application/pdf;"
write_desktop "$APPS/aiworkspace-notes.desktop" 'Notes' 'Notes and text files' "$LOCALBIN/aiw notes %f" \
    org.aiworkspace.Notes false "Keywords=note;text;write;editor;list;memo;txt;
StartupWMClass=org.aiworkspace.Notes
StartupNotify=true
MimeType=text/plain;text/markdown;"
write_desktop "$APPS/aiworkspace-calculator.desktop" 'Calculator' 'Sums, units and money' "$LOCALBIN/aiw calculator" \
    org.aiworkspace.Calculator false "Keywords=calculate;sum;math;convert;units;currency;
StartupWMClass=org.aiworkspace.Calculator
StartupNotify=true"
write_desktop "$APPS/aiworkspace-clock.desktop" 'Clock' 'Alarms, timers and other cities' "$LOCALBIN/aiw clock" \
    org.aiworkspace.Clock false "Keywords=alarm;timer;stopwatch;time;world;
StartupWMClass=org.aiworkspace.Clock
StartupNotify=true"
CATEGORIES='AudioVideo;Video;Recorder;' write_desktop "$APPS/aiworkspace-camera.desktop" 'Camera' 'Photos, videos and sound recordings' "$LOCALBIN/aiw camera" \
    org.aiworkspace.Camera false "Keywords=photo;video;webcam;selfie;record;sound;microphone;
StartupWMClass=org.aiworkspace.Camera
StartupNotify=true"
# the name of Chromium's own entry: links and the dock find it there, and there is only one icon
CATEGORIES='Network;WebBrowser;' write_desktop "$APPS/io.github.ungoogled_software.ungoogled_chromium.desktop" 'Browser' 'Websites, with Claude beside the page' \
    "$LOCALBIN/aiw browse %U" org.aiworkspace.Browser false "Keywords=web;internet;website;chromium;chrome;browser;
StartupNotify=true
StartupWMClass=chromium-browser
MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;application/xhtml+xml;"
write_desktop "$APPS/aiworkspace-undo.desktop" 'Undo 4lii OS' 'Remove 4lii OS from this PC' \
    "$LOCALBIN/aiw undo --wait" "$APP/assets/4lii.svg" true "$hidden"
# GNOME's own Settings leaves the app menu; its button in the top-right menu opens ours too (aiw undo brings it back)
if command -v gnome-control-center >/dev/null; then
    write_desktop "$APPS/org.gnome.Settings.desktop" 'Settings' 'Settings of this computer and Claude' \
        "$LOCALBIN/aiw home settings" org.gnome.Settings false "$hidden"
    one_settings on
fi
install_phone_service
# separate icons of older versions: all of it is in Settings now
rm -f "$APPS/aiworkspace-taste.desktop" "$APPS/aiworkspace-health.desktop" "$APPS/aiworkspace-update.desktop"
# Settings goes in the dock once (if it is taken out later, it stays out)
if [ ! -e "$DATA/home-pinned" ] && favs=$(gsettings get org.gnome.shell favorite-apps 2>/dev/null); then
    if [[ $favs != *"'aiworkspace-home.desktop'"* ]]; then
        if [[ $favs == *'[]'* ]]; then favs="['aiworkspace-home.desktop']"; else favs="${favs%]}, 'aiworkspace-home.desktop']"; fi
        gsettings set org.gnome.shell favorite-apps "$favs" 2>/dev/null
    fi
    : >"$DATA/home-pinned"
fi
# GNOME's Settings was in the dock too: once is enough
if favs=$(gsettings get org.gnome.shell favorite-apps 2>/dev/null) &&
    [[ $favs == *"'aiworkspace-home.desktop'"* && $favs == *"'org.gnome.Settings.desktop'"* ]]; then
    favs=${favs//", 'org.gnome.Settings.desktop'"/}
    gsettings set org.gnome.shell favorite-apps "${favs//"'org.gnome.Settings.desktop', "/}" 2>/dev/null
fi
update-desktop-database "$APPS" >/dev/null 2>&1
# our own apps in the place of the system's (Settings › 4lii's Taste › Look; off brings them back)
if [ "$(setting ownapps)" = on ]; then python3 -I "$APP/system/ownapps.py" on; fi
# Claude lives in the desktop now, not as icons on it (older versions put two there)
desk=$(desktop_dir)
rm -f "$desk/aiworkspace-ask.desktop" "$desk/aiworkspace-claude.desktop"
if set_hotkey; then
    ok 'Ctrl+Alt+A opens Claude too'
else
    problems+=('Ctrl+Alt+A')
    warn 'Could not add the Ctrl+Alt+A shortcut (no GNOME settings found).'
fi
ok 'App menu: Settings (this computer and everything about Claude)'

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
    if [ -e "$AUTO_OFF" ]; then ok 'Automatic updates are off, as you chose'
    else ok '4lii OS checks for updates every day and after every log-in'; fi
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
