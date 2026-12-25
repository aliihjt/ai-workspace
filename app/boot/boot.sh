#!/bin/bash
# The boot logo and the logo of the log-in screen. The only part of 4lii OS that needs the password, so it never runs by itself:
# the person starts it (`aiw boot on` or `aiw boot off`, which call it with sudo).
#   boot.sh on FOLDER LOGO PICTURE   |   boot.sh off
# It edits no file of the system: a boot theme of its own is added and chosen with update-alternatives (Zorin's stays), and one more
# settings file goes next to the log-in screen's own ones. Only the newest kernel's boot files are made again; the older kernel
# in the boot menu (Advanced options) keeps the ones it has. If anything goes wrong, it puts everything back.
set -u
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

THEME=/usr/share/plymouth/themes/4lii
LINK=/usr/share/plymouth/themes/default.plymouth
STATE=/var/lib/4lii-os
LOGIN_LOGO=/usr/share/4lii-os/login.svg
LOGIN_PICTURE=/usr/share/4lii-os/login.jpg
LOGIN_CONF=/usr/share/gdm/dconf/95-4lii-os

say() { echo "  $*"; }
newest() { find /boot -maxdepth 1 -name 'initrd.img-*' -printf '%f\n' | sed 's/^initrd.img-//' | linux-version sort | tail -n 1; }

rebuild() {  # the boot files of the newest kernel; update-initramfs replaces them only after the new ones are complete
    say 'Making the boot files. This takes about a minute: please leave the PC on.'
    update-initramfs -u >"$STATE/log" 2>&1
}

choose_before() {  # the boot theme from before
    local before=''
    [ -f "$STATE/before" ] && before=$(cat "$STATE/before")
    update-alternatives --remove default.plymouth "$THEME/4lii.plymouth" >/dev/null 2>&1
    if [ -n "$before" ] && [ -f "$before" ]; then update-alternatives --set default.plymouth "$before" >/dev/null 2>&1; fi
}

boot_on() {  # FOLDER with the pictures of draw.js
    local src=$1 now kernel size free f
    if ! command -v update-initramfs >/dev/null || ! command -v plymouth >/dev/null; then
        say 'Boot logo: this system starts in another way, so it is left as it is.'
        return 1
    fi
    [ -e "$(plymouth --get-splash-plugin-path)/two-step.so" ] || { say 'Boot logo: the package plymouth-theme-spinner is missing.'; return 1; }
    for f in 4lii.plymouth watermark.png throbber-0001.png entry.png bullet.png lock.png; do
        [ -s "$src/$f" ] || { say "Boot logo: $f was not made."; return 1; }
    done
    kernel=$(newest)
    [ -n "$kernel" ] || { say 'Boot logo: no boot files were found in /boot.'; return 1; }
    size=$(stat -c %s "/boot/initrd.img-$kernel")
    free=$(($(stat -f -c '%a * %S' /boot)))
    [ "$free" -gt $((size * 3 / 2)) ] || { say 'Boot logo: /boot is too full. Remove old kernels first (sudo apt autoremove).'; return 1; }

    now=$(update-alternatives --query default.plymouth 2>/dev/null)
    if [[ $now != *"Value: $THEME/"* ]]; then
        rm -f "$STATE/before"  # empty: the system chose by itself, and will again
        [[ $now == *'Status: manual'* ]] && sed -n 's/^Value: //p' <<<"$now" >"$STATE/before"
    fi
    rm -rf "$THEME"
    install -d -m 755 "$THEME"
    install -m 644 "$src"/*.png "$src/4lii.plymouth" "$THEME/"
    if update-alternatives --install "$LINK" default.plymouth "$THEME/4lii.plymouth" 50 >/dev/null 2>&1 &&
        update-alternatives --set default.plymouth "$THEME/4lii.plymouth" >/dev/null 2>&1 &&
        rebuild && lsinitramfs "/boot/initrd.img-$kernel" 2>/dev/null | grep -q 'plymouth/themes/4lii/watermark.png'; then
        say 'Boot logo: on.'
        return 0
    fi
    say "Boot logo: it did not work, so the one from before comes back. Details: $STATE/log"
    cp "$STATE/log" "$STATE/log-failed" 2>/dev/null
    choose_before
    rm -rf "$THEME"
    rebuild || say 'The boot files could not be made again. The old ones are still there.'
    return 1
}

login_on() {  # LOGO PICTURE
    local test
    if [ ! -d /usr/share/gdm/dconf ] || ! command -v dconf >/dev/null; then
        say 'Log-in screen: this system uses another one, so it is left as it is.'
        return 1
    fi
    install -D -m 644 "$1" "$LOGIN_LOGO"
    install -m 644 "$2" "$LOGIN_PICTURE"
    # the picture is Ubuntu's own setting for its log-in screen; a system without it just doesn't read that part
    {
        printf '[org/gnome/login-screen]\nlogo='\''%s'\''\n\n' "$LOGIN_LOGO"
        printf '[com/ubuntu/login-screen]\nbackground-picture-uri='\''file://%s'\''\n' "$LOGIN_PICTURE"
        printf 'background-size='\''cover'\''\nbackground-repeat='\''no-repeat'\''\n'
    } >"$LOGIN_CONF"
    # the log-in screen reads these files at the next start: they must be right now
    test=$(mktemp)
    if dconf compile "$test" /usr/share/gdm/dconf 2>/dev/null; then
        rm -f "$test"
        say 'Log-in screen: on.'
        return 0
    fi
    rm -f "$test" "$LOGIN_CONF" "$LOGIN_LOGO" "$LOGIN_PICTURE"
    say 'Log-in screen: it did not work, so it is as it was.'
    return 1
}

[ "$(id -u)" = 0 ] || { echo 'Start this with: aiw boot on'; exit 1; }
case "${1:-}" in
    on)
        if [ $# != 4 ] || [ ! -s "$4" ]; then echo 'Usage: boot.sh on FOLDER LOGO PICTURE'; exit 1; fi
        install -d -m 755 "$STATE"
        done_one=1
        login_on "$3" "$4" && done_one=0
        boot_on "$2" && done_one=0
        [ $done_one = 0 ] && say 'You see it the next time the PC starts.'
        exit $done_one
        ;;
    off)
        install -d -m 755 "$STATE"
        rm -f "$LOGIN_CONF" "$LOGIN_LOGO" "$LOGIN_PICTURE"
        rmdir /usr/share/4lii-os 2>/dev/null
        if [ -d "$THEME" ]; then
            choose_before
            if ! rebuild; then
                say "The boot files could not be made again. Details: $STATE/log. The PC still starts; try once more later."
                exit 1
            fi
            rm -rf "$THEME"
        fi
        rm -rf "$STATE"
        say 'The boot logo and the log-in screen are as they were before 4lii OS.'
        ;;
    *)
        echo 'Usage: boot.sh on FOLDER LOGO PICTURE | off'
        exit 1
        ;;
esac
