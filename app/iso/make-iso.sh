#!/bin/bash
# Makes the ISO of 4lii OS, from Zorin OS's own ISO (aiw iso).
#   make-iso.sh [ZORIN.iso]      the ISO goes to ~/Downloads/4lii-OS-<version>.iso (or $OUT)
# Nothing of this PC is changed and no password is needed. Zorin's file casper/filesystem.squashfs is written again without its signs
# (rebuild.py). On top come
#   casper/zz-4lii.squashfs        what a new PC gets too: /opt/4lii-os, the first-log-in service, the boot theme, the log-in logo
#   casper/zz-4lii-live.squashfs   only for the live system: our Browser, and what the installer needs to put it all on the disk (live/)
# and the apps of Zorin that ours replace are not put on the disk (leave-out.txt).
set -euo pipefail
umask 022  # the folders of the layers become folders of the new system
HERE="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
SRC="$(dirname "$HERE")"
WORK="${WORK:-$HOME/.cache/4lii-iso}"
OUT="${OUT:-$HOME/Downloads/4lii-OS-$(tr ' ' - <"$SRC/VERSION").iso}"
RELEASES='https://mirrors.edge.kernel.org/zorinos-isos/18'  # one of the servers on zorin.com/os/mirrors
CHROMIUM='io.github.ungoogled_software.ungoogled_chromium'
BLUE='#2b8fd6'

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

missing=()
for pair in xorriso:xorriso mksquashfs:squashfs-tools gjs:gjs cpio:cpio python3:python3 flatpak:flatpak zstd:zstd; do
    command -v "${pair%%:*}" >/dev/null || missing+=("${pair##*:}")
done
[ ${#missing[@]} = 0 ] || stop "First install the tools (needs your password), then start this again:
    sudo apt install ${missing[*]}"
mkdir -p "$WORK" "$(dirname "$OUT")"
rm -f "$WORK"/ubuntu-*-desktop-amd64.iso  # what this script downloaded when it was still built on Ubuntu's
free=$(($(stat -f -c '%a * %S' "$WORK")))
[ "$free" -gt $((25 * 1024 ** 3)) ] || stop "This needs about 25 GB of free space in $WORK."

# where this PC has 4lii OS: its voice and theme files are used, so they are not downloaded again
mine="${XDG_DATA_HOME:-$HOME/.local/share}"

say "1/5  Zorin OS's ISO"
base=${1:-}
if [ -z "$base" ]; then
    # shellcheck source=app/common.sh
    sums=$(. "$SRC/common.sh"; get "$RELEASES/SHA256SUMS.txt") || stop 'No internet connection to mirrors.edge.kernel.org.'
    name=$(grep -o 'Zorin-OS-18[0-9.]*-Core-64-bit\(-r[0-9]*\)\?\.iso' <<<"$sums" | sort -V | tail -n 1)
    sum=$(grep -F "  $name" <<<"$sums" | cut -d' ' -f1)
    base="$WORK/$name"
    if ! echo "$sum  $base" | sha256sum -c --quiet 2>/dev/null; then
        echo "    Downloading $name (about 4 GB, once; it goes on where it stopped if you start this again)..."
        if command -v curl >/dev/null; then curl -fL -C - --retry 20 --retry-delay 5 --progress-bar -o "$base" "$RELEASES/$name"
        else wget -c --tries=20 -q --show-progress -O "$base" "$RELEASES/$name"; fi || stop 'The download stopped. Start this again: it goes on from there.'
        echo "$sum  $base" | sha256sum -c --quiet || { rm -f "$base"; stop 'The downloaded file was damaged, so it was deleted. Start this again.'; }
    fi
fi
[ -f "$base" ] || stop "There is no file $base."
echo "    $base"
# Zorin's system is read from inside the ISO, without taking it out
at=$(xorriso -indev "$base" -find /casper/filesystem.squashfs -exec report_lba 2>/dev/null | sed -n 's/^File data lba: *[0-9]* *, *\([0-9]*\) .*/\1/p')
[ -n "$at" ] || stop 'This is not an ISO of Zorin OS 18.'
from_zorin() { unsquashfs -o $((at * 2048)) -n -q -f -no-xattrs -d "$1" "$base" "${@:2}" >>"$WORK/log" 2>&1 || true; }
: >"$WORK/log"

say '2/5  Voice, themes and the Browser'
seed="$WORK/seed"
mkdir -p "$seed/.local/share/aiworkspace"
rm -rf "$seed/.local/share/aiworkspace/bin"  # Claude Code is not free software: the new PC gets it from its maker (aiw get-claude)
for part in voice mac/gtk4 mac/VERSION; do
    from="$mine/aiworkspace/$part" to="$seed/.local/share/aiworkspace/$part"
    if [ -e "$from" ] && [ ! -e "$to" ]; then mkdir -p "$(dirname "$to")"; cp -rL "$from" "$to"; fi
done
# the English voice from before 2026-12-27 has no clear licence, so it may not be in an ISO for others: install_voice gets the new one
[ -f "$seed/.local/share/aiworkspace/voice/tts/en-voice" ] || rm -f "$seed"/.local/share/aiworkspace/voice/tts/en{.onnx,-tokens.txt}
for part in themes/WhiteSur-Dark icons/WhiteSur-cursors fonts/vazirmatn; do
    if [ -e "$mine/$part" ] && [ ! -e "$seed/.local/share/$part" ]; then
        mkdir -p "$(dirname "$seed/.local/share/$part")"
        cp -rL "$mine/$part" "$seed/.local/share/$part"
    fi
done
# what is not there yet comes from the internet, with Setup's own steps, into the seed folder
(
    export HOME="$seed"
    unset XDG_DATA_HOME XDG_CONFIG_HOME
    # shellcheck source=app/common.sh
    . "$SRC/common.sh"
    SOUND_TOOLS=always install_sound_tools && install_voice && install_mac_look && install_vazirmatn
) || stop 'Some files could not be downloaded. Check the internet and start this again.'
# our Browser's Chromium, put into Zorin's own Flatpak folder. Without it Zorin's browser stays, so that there is always one.
export FLATPAK_USER_DIR="$WORK/flatpak"
if [ "$(cat "$WORK/flatpak.from" 2>/dev/null)" != "$at $(basename "$base")" ]; then
    rm -rf "$FLATPAK_USER_DIR" "$WORK/zorin"
    from_zorin "$WORK/zorin" var/lib/flatpak
    mv "$WORK/zorin/var/lib/flatpak" "$FLATPAK_USER_DIR" && chmod -R u+w "$FLATPAK_USER_DIR" && echo "$at $(basename "$base")" >"$WORK/flatpak.from"
fi
echo '    Browser (about 700 MB, once)...'
keep=()
for _ in 1 2 3; do
    flatpak --user install -y --noninteractive --or-update flathub "$CHROMIUM" >>"$WORK/log" 2>&1 || true
    [ ! -e "$FLATPAK_USER_DIR/app/$CHROMIUM/current/active/files" ] || break
done
if [ -e "$FLATPAK_USER_DIR/app/$CHROMIUM/current/active/files" ]; then
    XDG_DATA_HOME="$seed/.local/share" python3 -B - "$SRC/browser" <<'EOF' || echo '    The ad blocker comes later, at the first start of the Browser.'
import os, sys
sys.path.insert(0, sys.argv[1])
import browser
os.makedirs(browser.DATA, exist_ok=True)
browser.blocker()
EOF
else
    keep=(--keep brave-origin brave-keyring)
    printf '\033[33m    The Browser could not be downloaded, so Brave stays in this ISO.\033[0m\n'
fi

say '3/5  The layer of 4lii OS'
iso="$WORK/iso" root="$WORK/root" live="$WORK/live"
rm -rf "$iso" "$root" "$live" "$WORK/base"
mkdir -p "$iso" "$root"/{opt/4lii-os,usr/share/4lii-os,usr/share/gdm/dconf,etc/alternatives}
files=(casper/filesystem.manifest casper/filesystem.manifest-remove casper/filesystem.size casper/initrd.zstd boot/grub/grub.cfg
    boot/grub/loopback.cfg isolinux/menuentries.cfg .disk/info HOW_TO_INSTALL.txt README.diskdefines md5sum.txt)
extract=()
for f in "${files[@]}"; do extract+=(-extract "/$f" "$iso/$(basename "$f")"); done
xorriso -osirrox on -indev "$base" "${extract[@]}" >>"$WORK/log" 2>&1 || stop "This is not an ISO of Zorin OS 18. Details: $WORK/log"
chmod -R u+w "$iso"
cp -r "$SRC" "$root/opt/4lii-os/app"
rm -rf "$root/opt/4lii-os/app/assistant/__pycache__"
chmod +x "$root"/opt/4lii-os/app/{aiw,setup.sh,browser/chromium.sh,iso/*.sh}
mkdir -p "$root/opt/4lii-os/seed/.local/share"
for part in aiworkspace/voice aiworkspace/sound aiworkspace/mac themes icons fonts; do
    mkdir -p "$(dirname "$root/opt/4lii-os/seed/.local/share/$part")"
    cp -rl "$seed/.local/share/$part" "$root/opt/4lii-os/seed/.local/share/$part"
done
if [ -d "$seed/.local/share/aiworkspace/browser/ublock" ]; then
    mkdir -p "$root/opt/4lii-os/copy/.local/share/aiworkspace/browser"
    cp -r "$seed/.local/share/aiworkspace/browser/ublock" "$root/opt/4lii-os/copy/.local/share/aiworkspace/browser/"
fi
printf 'theme=ocean\n' >"$root/opt/4lii-os/settings"
units="$root/usr/lib/systemd/user"
install -D -m 644 "$HERE/first-login.service" "$units/4lii-first-login.service"
mkdir -p "$units/gnome-session-pre.target.wants"
ln -s ../4lii-first-login.service "$units/gnome-session-pre.target.wants/"
# the boot theme and the log-in logo, as `aiw boot on` makes them (so `aiw boot off` takes them away again)
theme="$root/usr/share/plymouth/themes/4lii"
gjs -m "$SRC/boot/draw.js" "$theme" "$BLUE"
alternatives=var/lib/dpkg/alternatives/default.plymouth
from_zorin "$WORK/base" "$alternatives"
[ -f "$WORK/base/$alternatives" ] || stop "The boot theme list was not found in Zorin's ISO. Details: $WORK/log"
mkdir -p "$root/$(dirname "$alternatives")"
python3 - "$WORK/base/$alternatives" "$root/$alternatives" <<'EOF'
import sys
lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
lines[0] = "manual"
# state, link, a name and a link for each file that goes along, an empty line; then each theme: file, number, a line for each of those
head = lines.index("")
lines[head + 1:head + 1] = ["/usr/share/plymouth/themes/4lii/4lii.plymouth", "50"] + [""] * ((head - 2) // 2)
open(sys.argv[2], "w", encoding="utf-8").write("\n".join(lines))
EOF
ln -s /usr/share/plymouth/themes/4lii/4lii.plymouth "$root/etc/alternatives/default.plymouth"
cp "$SRC/assets/4lii-login.svg" "$root/usr/share/4lii-os/login.svg"
cp "$SRC/assets/wallpapers/ocean.jpg" "$root/usr/share/4lii-os/login.jpg"
printf "%s\n" '[org/gnome/login-screen]' "logo='/usr/share/4lii-os/login.svg'" '' '[com/ubuntu/login-screen]' \
    "background-picture-uri='file:///usr/share/4lii-os/login.jpg'" "background-size='cover'" "background-repeat='no-repeat'" >"$root/usr/share/gdm/dconf/95-4lii-os"
# no "Upgrade to a newer system" window: 4lii OS is made for this one's GNOME
mkdir -p "$root/etc/update-manager"
printf '[DEFAULT]\nPrompt=never\n' >"$root/etc/update-manager/release-upgrades"
# the name and the signs of the system are ours (names.py: what, and what stays). An update of a system package can not bring Zorin's back.
brand="$root/usr/share/4lii-os/brand"
version=$(cut -d. -f1 "$SRC/VERSION")
gjs -m "$SRC/boot/draw.js" "$brand/pictures" "$BLUE" signs
cp "$SRC/assets/4lii-login.svg" "$brand/pictures/login.svg"
cp "$SRC/assets/4lii-symbolic.svg" "$brand/pictures/symbolic.svg"
cp "$SRC/assets/wallpapers/ocean.jpg" "$brand/pictures/wallpaper.jpg"
install -m 755 "$HERE/names.py" "$brand/names.py"
echo "$version" >"$brand/version"
mapfile -t theirs < <(python3 "$HERE/names.py" paths)
from_zorin "$WORK/base" "${theirs[@]}"
left=$(python3 "$HERE/names.py" build "$WORK/base" "$root" "$live" "$version") || stop "Zorin's names could not be changed in this ISO."
[ "$left" = '[]' ] || printf '\033[33m    Not changed, as this ISO is different there: %s\033[0m\n' "$left"
mkdir -p "$root"/{etc/apt/apt.conf.d,etc/default/grub.d,usr/bin,usr/lib/NetworkManager/conf.d,usr/share/applications,usr/share/pixmaps} \
    "$root"/usr/share/{icons/hicolor/scalable/apps,icons/hicolor/symbolic/apps,grub/themes/zorin/icons}
cat >"$root/etc/apt/apt.conf.d/90-4lii-os" <<'EOF'
// around every update: the settings files of packages are as dpkg knows them, and afterwards the system has 4lii OS's name again
DPkg::Pre-Invoke {"[ ! -f /usr/share/4lii-os/brand/names.py ] || python3 -I /usr/share/4lii-os/brand/names.py before || true";};
DPkg::Post-Invoke {"[ ! -f /usr/share/4lii-os/brand/names.py ] || python3 -I /usr/share/4lii-os/brand/names.py after || true";};
EOF
# The start menu of the PC says 4lii OS. Everything else that asks (grub-install, shim) must get "Ubuntu": the signed start program
# only looks in EFI/ubuntu, and with another folder the PC would not start.
cat >"$root/etc/default/grub.d/4lii-os.cfg" <<'EOF'
case "$0" in
    *grub-mkconfig) GRUB_DISTRIBUTOR='4lii OS' ;;
    *) GRUB_DISTRIBUTOR='Ubuntu' ;;
esac
EOF
printf '[connectivity]\nuri=http://connectivity-check.ubuntu.com/\n' >"$root/usr/lib/NetworkManager/conf.d/21-connectivity-4lii-os.conf"
# where Zorin's desktop opens its own look app, our Settings opens
cat >"$root/usr/bin/4lii-os-settings" <<'EOF'
#!/bin/sh
[ -x "$HOME/.local/bin/aiw" ] && exec "$HOME/.local/bin/aiw" home "${1:-taste}"
exec gnome-control-center
EOF
chmod 755 "$root/usr/bin/4lii-os-settings"
printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=4lii OS Settings' 'Exec=4lii-os-settings' 'Icon=4lii-os' 'NoDisplay=true' >"$root/usr/share/applications/4lii-os-settings.desktop"
sed 's/^Exec=.*/& updates/' "$root/usr/share/applications/4lii-os-settings.desktop" >"$root/usr/share/applications/org.aiworkspace.os.updates.desktop"
cp "$brand/pictures/sign.svg" "$root/usr/share/icons/hicolor/scalable/apps/4lii-os.svg"
cp "$brand/pictures/sign.svg" "$root/usr/share/pixmaps/4lii-os.svg"
cp "$SRC/assets/4lii-symbolic.svg" "$root/usr/share/icons/hicolor/symbolic/apps/4lii-os-settings-symbolic.svg"
cp "$brand/pictures/sign-32.png" "$root/usr/share/grub/themes/zorin/icons/4lii.png"
printf '%s\n' '4lii OS is an independent, free project (GPL-3.0): https://aliihjt.github.io/ai-workspace/' \
    'It is built on Zorin OS and Ubuntu, and is not made or endorsed by Zorin or Canonical, nor connected with them.' \
    'Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd. Ubuntu is a registered trademark of Canonical Ltd.' \
    'Voices: amir (CC0) and kristin (public domain) from Piper. Hearing: Whisper by OpenAI (MIT), sherpa-onnx by the k2-fsa project (Apache 2.0).' \
    'Look: WhiteSur theme (MIT) and WhiteSur cursors (GPL-3.0) by Vince Liu, https://github.com/vinceliuice. Font: Vazirmatn by the Vazirmatn project (OFL 1.1).' \
    'Browser: ungoogled-chromium (BSD-3-Clause; https://github.com/ungoogled-software/ungoogled-chromium), Chromium has its own list at chrome://credits.' \
    'Ad blocker: uBlock Origin Lite by Raymond Hill (GPL-3.0, https://github.com/uBlockOrigin/uBOL-home). Speech parts: eSpeak NG (GPL-3.0, https://github.com/espeak-ng/espeak-ng), ONNX Runtime by Microsoft (MIT).' \
    'The texts of these licences are in /usr/share/4lii-os/licenses.' \
    'The licence of each package is in /usr/share/doc. Their source code: https://packages.zorinos.com and https://archive.ubuntu.com/ubuntu ("apt source NAME"), and for' \
    '4lii OS itself: https://github.com/aliihjt/ai-workspace. How this system was made from them: app/iso in that place.' >"$root/usr/share/4lii-os/NOTICE"
# what comes without its licence's text in its own folder has it here
mkdir -p "$root/usr/share/4lii-os/licenses"
cp "$HERE"/licenses/*.txt "$root/usr/share/4lii-os/licenses/"
cp "$SRC/LICENSE" "$root/usr/share/4lii-os/licenses/GPL-3.0.txt"
rm -rf "$WORK"/*.squashfs
pack() { mksquashfs "$1" "$WORK/$2" -all-root -comp zstd -no-xattrs -quiet -no-progress >>"$WORK/log"; echo "    $2: $(du -h "$WORK/$2" | cut -f1)"; }
pack "$root" zz-4lii.squashfs

say '4/5  The live system, the installer and the start menu'
mkdir -p "$live"/{usr/share/applications,usr/lib/4lii-os,usr/lib/ubiquity/target-config,usr/lib/systemd/system/graphical.target.wants,var/lib}
install -m 755 "$HERE/live/layer.sh" "$live/usr/lib/4lii-os/layer.sh"
install -m 755 "$HERE/live/60-4lii" "$live/usr/lib/ubiquity/target-config/60-4lii"
install -m 644 "$HERE/live/4lii-layer.service" "$live/usr/lib/systemd/system/4lii-layer.service"
ln -s ../4lii-layer.service "$live/usr/lib/systemd/system/graphical.target.wants/"
python3 "$HERE/installer.py" "$SRC/assets" "$live/usr/share/ubiquity-slideshow/slides/index.html" "$BLUE"
# not on the disk later (leave-out.txt), so not in the app menu of the live system
for app in zorin-appearance zorin-connect com.zorin.desktop.upgrader org.gnome.Shell.Extensions.ZorinConnect org.gnome.Shell.Extensions.ZorinConnect.Preferences; do
    printf '[Desktop Entry]\nType=Application\nName=-\nExec=true\nNoDisplay=true\n' >"$live/usr/share/applications/$app.desktop"
done
if [ ${#keep[@]} = 0 ]; then cp -al "$FLATPAK_USER_DIR" "$live/var/lib/flatpak"; fi
pack "$live" zz-4lii-live.squashfs
echo "    The system is written again without Zorin's signs (some minutes)..."
python3 -B "$HERE/rebuild.py" system "$base" $((at * 2048)) "$WORK/filesystem.squashfs" "$root" "$live" || stop "Zorin's signs could not be taken out of this ISO."
python3 -B "$HERE/rebuild.py" initrd "$iso/initrd.zstd" || stop "Zorin's signs could not be taken out of this ISO."
python3 "$HERE/edit-iso.py" "$iso" "$version" "$(($(du -sb "$root" | cut -f1) + $(du -sb "$live" | cut -f1)))" "$HERE/leave-out.txt" "${keep[@]}"
gjs -m "$SRC/boot/draw.js" "$WORK/menu" "$BLUE" menu
# the first files of the live system get the boot theme
early="$WORK/early"
rm -rf "$early"
mkdir -p "$early/usr/share/plymouth/themes" "$early/etc"
cp "$live/etc/casper.conf" "$early/etc/"  # the name of the live person and PC is read here
cp -r "$theme" "$early/usr/share/plymouth/themes/"
ln -s /usr/share/plymouth/themes/4lii/4lii.plymouth "$early/usr/share/plymouth/themes/default.plymouth"
truncate -s %4 "$iso/initrd.zstd"
(cd "$early" && find . | cpio -o -H newc -R 0:0 --quiet) >>"$iso/initrd.zstd"

say '5/5  The ISO'
mv "$WORK"/{zz-4lii,zz-4lii-live,filesystem}.squashfs "$iso/"
for f in 4lii zorin zorinos; do cp "$WORK/menu/4lii.png" "$iso/$f.png"; done
map=(-map "$iso/md5sum.txt" /md5sum.txt)
for f in "${files[@]}" casper/filesystem.squashfs casper/zz-4lii.squashfs casper/zz-4lii-live.squashfs boot/grub/themes/zorin/icons/{4lii,zorin,zorinos}.png; do
    case "$f" in md5sum.txt | casper/filesystem.manifest) continue ;; esac
    printf '%s  ./%s\n' "$(md5sum "$iso/$(basename "$f")" | cut -d' ' -f1)" "$f" >>"$iso/md5sum.txt"
    map+=(-map "$iso/$(basename "$f")" "/$f")
done
rm -f "$OUT"
xorriso -indev "$base" -outdev "$OUT" -boot_image any replay -overwrite on "${map[@]}" \
    -volid 4LII_OS >>"$WORK/log" 2>&1 || stop "The ISO could not be written. Details: $WORK/log"
rm -rf "$iso" "$root" "$live" "$early" "$WORK/base" "$WORK/menu" "$WORK/zorin"
printf '\n\033[32mDone: %s (%s)\033[0m\n' "$OUT" "$(du -h "$OUT" | cut -f1)"
echo 'Write it to a USB stick, or try it in a virtual PC. Installing it on a real PC can erase its disk.'
