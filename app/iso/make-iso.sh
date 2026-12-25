#!/bin/bash
# Makes an ISO with 4lii OS in it, from Ubuntu's own ISO (aiw iso). For trying it out: do not share the file yet.
#   make-iso.sh [UBUNTU.iso]      the ISO goes to ~/Downloads/4lii-OS-test.iso (or $OUT)
# Nothing of this PC is changed and no password is needed. Ubuntu's files stay as they are: 4lii OS is one more layer
# (a squashfs with /opt/4lii-os, the first-log-in service, the boot theme and the log-in logo) that the installer adds on top.
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
SRC="$(dirname "$HERE")"
WORK="${WORK:-$HOME/.cache/4lii-iso}"
OUT="${OUT:-$HOME/Downloads/4lii-OS-test.iso}"
RELEASES='https://releases.ubuntu.com/24.04'
LAYER='minimal.standard.4lii'

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

missing=()
for pair in xorriso:xorriso mksquashfs:squashfs-tools gjs:gjs cpio:cpio python3:python3; do
    command -v "${pair%%:*}" >/dev/null || missing+=("${pair##*:}")
done
[ ${#missing[@]} = 0 ] || stop "First install the tools (needs your password), then start this again:
    sudo apt install ${missing[*]}"
mkdir -p "$WORK" "$(dirname "$OUT")"
free=$(($(stat -f -c '%a * %S' "$WORK")))
[ "$free" -gt $((20 * 1024 ** 3)) ] || stop "This needs about 20 GB of free space in $WORK."

# where this PC has 4lii OS: its voice and theme files are used, so they are not downloaded again
mine="${XDG_DATA_HOME:-$HOME/.local/share}"

say "1/5  Ubuntu's ISO"
base=${1:-}
if [ -z "$base" ]; then
    # shellcheck source=app/common.sh
    sums=$(. "$SRC/common.sh"; get "$RELEASES/SHA256SUMS") || stop 'No internet connection to releases.ubuntu.com.'
    name=$(grep -o 'ubuntu-[0-9.]*-desktop-amd64\.iso' <<<"$sums" | sort -V | tail -n 1)
    sum=$(grep -F "*$name" <<<"$sums" | cut -d' ' -f1)
    base="$WORK/$name"
    if ! echo "$sum  $base" | sha256sum -c --quiet 2>/dev/null; then
        echo "    Downloading $name (about 6 GB, once; it goes on where it stopped if you start this again)..."
        if command -v curl >/dev/null; then curl -fL -C - --retry 20 --retry-delay 5 --progress-bar -o "$base" "$RELEASES/$name"
        else wget -c --tries=20 -q --show-progress -O "$base" "$RELEASES/$name"; fi || stop 'The download stopped. Start this again: it goes on from there.'
        echo "$sum  $base" | sha256sum -c --quiet || { rm -f "$base"; stop 'The downloaded file was damaged, so it was deleted. Start this again.'; }
    fi
fi
[ -f "$base" ] || stop "There is no file $base."
echo "    $base"

say '2/5  Claude Code, voice and themes'
seed="$WORK/seed"
mkdir -p "$seed/.local/share/aiworkspace"
for part in voice bin mac/gtk4 mac/VERSION; do
    from="$mine/aiworkspace/$part" to="$seed/.local/share/aiworkspace/$part"
    if [ -e "$from" ] && [ ! -e "$to" ]; then mkdir -p "$(dirname "$to")"; cp -rL "$from" "$to"; fi
done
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
    install_claude_code && install_voice && install_mac_look && install_vazirmatn
) || stop 'Some files could not be downloaded. Check the internet and start this again.'

say '3/5  The layer of 4lii OS'
iso="$WORK/iso" root="$WORK/root"
rm -rf "$iso" "$root"
mkdir -p "$iso" "$root"/{opt/4lii-os,usr/share/4lii-os,usr/share/gdm/dconf,etc/alternatives}
xorriso -osirrox on -indev "$base" -extract /casper/install-sources.yaml "$iso/install-sources.yaml" \
    -extract /boot/grub/grub.cfg "$iso/grub.cfg" -extract /casper/initrd "$iso/initrd" -extract /md5sum.txt "$iso/md5sum.txt" \
    -extract /.disk/info "$iso/info" \
    -extract /casper/minimal.squashfs "$iso/minimal.squashfs" >"$WORK/log" 2>&1 || stop "This is not an ISO of Ubuntu Desktop 24.04. Details: $WORK/log"
chmod -R u+w "$iso"
cp -r "$SRC" "$root/opt/4lii-os/app"
rm -rf "$root/opt/4lii-os/app/assistant/__pycache__"
chmod +x "$root"/opt/4lii-os/app/{aiw,setup.sh,iso/*.sh}
mkdir -p "$root/opt/4lii-os/seed/.local/share"
for part in aiworkspace/voice aiworkspace/bin aiworkspace/mac themes icons fonts; do
    mkdir -p "$(dirname "$root/opt/4lii-os/seed/.local/share/$part")"
    cp -rl "$seed/.local/share/$part" "$root/opt/4lii-os/seed/.local/share/$part"
done
printf 'theme=ocean\n' >"$root/opt/4lii-os/settings"
units="$root/usr/lib/systemd/user"
install -D -m 644 "$HERE/first-login.service" "$units/4lii-first-login.service"
mkdir -p "$units/gnome-session-pre.target.wants"
ln -s ../4lii-first-login.service "$units/gnome-session-pre.target.wants/"
# the boot theme and the log-in logo, as `aiw boot on` makes them (so `aiw boot off` takes them away again)
theme="$root/usr/share/plymouth/themes/4lii"
gjs -m "$SRC/boot/draw.js" "$theme" '#2b8fd6'
alternatives=var/lib/dpkg/alternatives/default.plymouth
unsquashfs -n -q -f -no-xattrs -d "$WORK/base" "$iso/minimal.squashfs" "$alternatives" usr/bin/glib-compile-schemas usr/bin/gjs-console >>"$WORK/log" 2>&1 || true
[ -f "$WORK/base/$alternatives" ] || stop "The boot theme list was not found in Ubuntu's ISO. Details: $WORK/log"
mkdir -p "$root/$(dirname "$alternatives")"
python3 - "$WORK/base/$alternatives" "$root/$alternatives" <<'EOF'
import sys
lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
lines[0] = "manual"
end = lines.index("", 3)  # the themes end at an empty line
lines[end:end] = ["/usr/share/plymouth/themes/4lii/4lii.plymouth", "50"]
open(sys.argv[2], "w", encoding="utf-8").write("\n".join(lines))
EOF
ln -s /usr/share/plymouth/themes/4lii/4lii.plymouth "$root/etc/alternatives/default.plymouth"
cp "$SRC/assets/4lii-login.svg" "$root/usr/share/4lii-os/login.svg"
cp "$SRC/assets/wallpapers/ocean.jpg" "$root/usr/share/4lii-os/login.jpg"
printf "%s\n" '[org/gnome/login-screen]' "logo='/usr/share/4lii-os/login.svg'" '' '[com/ubuntu/login-screen]' \
    "background-picture-uri='file:///usr/share/4lii-os/login.jpg'" "background-size='cover'" "background-repeat='no-repeat'" >"$root/usr/share/gdm/dconf/95-4lii-os"
# no "Upgrade to a newer Ubuntu" window: 4lii OS is made for this one's GNOME
mkdir -p "$root/etc/update-manager"
printf '[DEFAULT]\nPrompt=never\n' >"$root/etc/update-manager/release-upgrades"
# the installer in the look of 4lii OS: its colour, sign and slides
python3 "$HERE/installer.py" "$SRC/assets" "$root/usr/share/desktop-provision" '#2b8fd6'
rm -f "$iso/$LAYER.squashfs"
mksquashfs "$root" "$iso/$LAYER.squashfs" -all-root -comp zstd -no-xattrs -quiet -no-progress >>"$WORK/log"
echo "    $(du -h "$iso/$LAYER.squashfs" | cut -f1)"

say '4/5  The installer and the start menu'
python3 "$HERE/edit-iso.py" "$iso" "$LAYER" "$(du -sb "$root" | cut -f1)" "$base" >"$iso/moves"
# the live system: its first files get the boot theme and the name of the layer to start
early="$WORK/early"
rm -rf "$early"
mkdir -p "$early/conf/conf.d" "$early/usr/share/plymouth/themes"
cp -r "$theme" "$early/usr/share/plymouth/themes/"
ln -s /usr/share/plymouth/themes/4lii/4lii.plymouth "$early/usr/share/plymouth/themes/default.plymouth"
printf 'LAYERFS_PATH=%s.live.squashfs\n' "$LAYER" >"$early/conf/conf.d/default-layer.conf"
# the ISO's name is 4lii OS now; without this the live system would name its user after it
printf 'export FLAVOUR=Ubuntu\n' >"$early/conf/conf.d/4lii-os.conf"
truncate -s %4 "$iso/initrd"
(cd "$early" && find . | cpio -o -H newc -R 0:0 --quiet) >>"$iso/initrd"

say '5/5  The ISO'
moves=()
while read -r from to; do moves+=(-mv "$from" "$to" --); done <"$iso/moves"
(cd "$iso" && for f in casper/install-sources.yaml boot/grub/grub.cfg casper/initrd "casper/$LAYER.squashfs" .disk/info; do
    printf '%s  ./%s\n' "$(md5sum "$(basename "$f")" | cut -d' ' -f1)" "$f"
done >>md5sum.txt)
rm -f "$OUT"
xorriso -indev "$base" -outdev "$OUT" -boot_image any replay -overwrite on "${moves[@]}" \
    -map "$iso/install-sources.yaml" /casper/install-sources.yaml -map "$iso/grub.cfg" /boot/grub/grub.cfg \
    -map "$iso/initrd" /casper/initrd -map "$iso/$LAYER.squashfs" "/casper/$LAYER.squashfs" -map "$iso/md5sum.txt" /md5sum.txt \
    -map "$iso/info" /.disk/info \
    -volid 4LII_OS >>"$WORK/log" 2>&1 || stop "The ISO could not be written. Details: $WORK/log"
rm -rf "$iso" "$root" "$early" "$WORK/base"
printf '\n\033[32mDone: %s (%s)\033[0m\n' "$OUT" "$(du -h "$OUT" | cut -f1)"
echo 'Try it in a virtual PC. Installing it on a real PC can erase its disk.'
