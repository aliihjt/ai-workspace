#!/bin/bash
# Sign in with your face, with Gaze (github.com/GunduLabs/gaze). It needs the password, so it never runs by itself: the person starts it
# (`aiw face on`, `off`, `login on`, `login off`, which call it with sudo).
#   face.sh on FOLDER   |   face.sh login on|off   |   face.sh off
# The password must always work. So the face gets a way of its own (/etc/pam.d/gdm-face, a new file) and no sign-in file the system has is
# changed: that is checked at the end, and if one did change, everything is put back. The face opens the lock screen, and the
# log-in screen if the person wants that too; it is never asked for the admin password (sudo).
set -u
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C DEBIAN_FRONTEND=noninteractive

HERE=$(dirname "$(readlink -f "$0")")
STATE=/var/lib/4lii-os-face
PACKAGES=(gaze gaze-gui gaze-gnome-extension)
# with this file in place, the next update of any sign-in package would put the face in front of every password. It is kept
# in another folder: everything in pam-configs is read, whatever its name
PROFILE=/usr/share/pam-configs/gaze
ASIDE=/usr/share/4lii-os-face
OFFLINE=/etc/systemd/system/gazed.service.d
LOGIN=/etc/dconf/db/gdm.d/95-4lii-face
GREETERS=(/etc/dconf/profile/gdm /etc/dconf/profile/Debian-gdm)

say() { echo "  $*"; }
signin_files() { find /etc/pam.d -type f ! -name gdm-face -exec sha256sum {} + | sort -k 2; }
packages_now() { dpkg-query -W -f '${db:Status-Abbrev} ${Package}\n' | sed -n 's/^ii  *//p' | sort; }

fits() {  # says why not
    if ! grep -qx 'UBUNTU_CODENAME=noble' /etc/os-release || [ "$(dpkg --print-architecture)" != amd64 ]; then
        say 'Face: this program is made for Zorin OS 18 and Ubuntu 24.04 on a normal PC, and this system is another one.'
    elif ! grep -qw avx2 /proc/cpuinfo; then
        say 'Face: the processor of this PC is too old for it (it has no AVX2).'
    elif ! compgen -G '/dev/video*' >/dev/null; then
        say 'Face: no camera was found. Connect it, or switch it on (some laptops have a key or a slider for it), then try again.'
    elif [ ! -e /etc/pam.d/gdm-password ]; then
        say 'Face: this system has another log-in screen, which the program does not know.'
    else
        return 0
    fi
    return 1
}

face_off() {
    local f extra
    rm -f "$LOGIN"
    systemctl disable --now gazed >/dev/null 2>&1
    if ! apt-get purge -y "${PACKAGES[@]}" >>"$STATE/log" 2>&1; then
        dpkg --purge "${PACKAGES[@]}" >>"$STATE/log" 2>&1 || { say "The program could not be removed. Details: $STATE/log"; return 1; }
    fi
    if [ -f "$STATE/packages" ]; then  # what came with it goes too, but only if nothing else needs it by now
        mapfile -t extra < <(comm -13 "$STATE/packages" <(packages_now) | comm -12 - "$STATE/came")
        if [ ${#extra[@]} -gt 0 ] && [ "$(apt-get -s purge "${extra[@]}" 2>/dev/null | grep -c '^Purg ')" = ${#extra[@]} ]; then
            apt-get purge -y "${extra[@]}" >>"$STATE/log" 2>&1
        fi
    fi
    dpkg-divert --remove --no-rename "$PROFILE" >/dev/null 2>&1
    rm -rf "$ASIDE" "$OFFLINE"
    systemctl daemon-reload >/dev/null 2>&1
    if grep -rqs pam_gaze /etc/pam.d; then pam-auth-update --package >>"$STATE/log" 2>&1; fi  # never leave a line without its program
    rm -rf /etc/gaze /var/lib/gaze /var/cache/gaze  # the faces too
    for f in "${GREETERS[@]}"; do [ -e "$STATE/had$(tr / - <<<"$f")" ] || rm -f "$f"; done
    [ -e "$STATE/had-profiles" ] || rmdir /etc/dconf/profile 2>/dev/null
    dconf update 2>/dev/null
    if [ -f "$STATE/signin" ] && ! signin_files | cmp -s - "$STATE/signin"; then
        say 'Note: some sign-in files changed since the face was set up (an update can do that). Your password works as before.'
    fi
    rm -rf "$STATE"
}

face_on() {  # FOLDER with the files of files.txt
    local src=$1 work sum name _ f
    fits || return 1
    if [ -d "$STATE" ]; then
        say 'Face: it is set up already.'
        return 0
    fi
    if dpkg-query -W gaze >/dev/null 2>&1; then
        say 'Face: Gaze is on this PC already, and not from 4lii OS, so it is left as it is.'
        return 1
    fi
    # the files are checked again here, where only the system can change them
    work=$(mktemp -d)
    chmod 755 "$work"
    while read -r sum name _; do
        if ! cp "$src/$name" "$work/$name" 2>/dev/null || ! echo "$sum  $work/$name" | sha256sum -c --quiet - >/dev/null 2>&1; then
            say "Face: $name did not arrive in one piece. Nothing was changed: please try again."
            rm -rf "$work"
            return 1
        fi
    done <"$HERE/files.txt"

    install -d -m 700 "$STATE"
    signin_files >"$STATE/signin"
    packages_now >"$STATE/packages"
    : >"$STATE/came"
    [ -d /etc/dconf/profile ] && touch "$STATE/had-profiles"
    for f in "${GREETERS[@]}"; do [ -e "$f" ] && touch "$STATE/had$(tr / - <<<"$f")"; done

    install -d -m 755 /etc/gaze
    touch /etc/gaze/pam.optout  # Gaze: do not add yourself to the password's files
    install -d -m 755 "$ASIDE"
    dpkg-divert --add --rename --divert "$ASIDE/gaze.pam" "$PROFILE" >/dev/null 2>&1
    # the face program never gets to the internet: its models are here already, and nothing about a face can leave
    install -d -m 755 "$OFFLINE"
    printf '[Service]\nRestrictAddressFamilies=\nRestrictAddressFamilies=AF_UNIX AF_NETLINK\nIPAddressDeny=any\n' >"$OFFLINE/4lii-os.conf"
    dpkg-deb --fsys-tarfile "$work/gaze.deb" | tar -xO ./usr/share/gaze/config.toml >/etc/gaze/config.toml
    # the faces are locked with the security chip; a PC without one keeps them in a folder only the system can read
    [ -e /dev/tpmrm0 ] || sed -i 's/^encrypt_templates = true/encrypt_templates = false/' /etc/gaze/config.toml
    install -d -m 700 /var/cache/gaze
    python3 -I -c 'import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    for name in ("det_500m.onnx", "w600k_mbf.onnx"):
        with open(f"/var/cache/gaze/{name}", "wb") as f:
            f.write(z.read(name))' "$work/faces.zip"
    cp "$work/minifasnet_v2.onnx" /var/cache/gaze/
    chmod 600 /var/cache/gaze/*

    say 'Putting the program in. This takes a minute or two.'
    apt-get update >"$STATE/log" 2>&1
    apt-get install -y --no-install-recommends --no-remove "$work/gaze.deb" "$work/gaze-gui.deb" "$work/gaze-gnome-extension.deb" >>"$STATE/log" 2>&1
    f=$?
    rm -rf "$work"
    comm -13 "$STATE/packages" <(packages_now) >"$STATE/came"
    if [ $f = 0 ] && signin_files | cmp -s - "$STATE/signin" && [ -s /etc/pam.d/gdm-face ] && [ ! -e "$PROFILE" ] && [ -e "$ASIDE/gaze.pam" ]; then
        dconf update
        systemctl enable gazed >/dev/null 2>&1
        systemctl restart gazed >/dev/null 2>&1
        say 'Face: the program is on. Your password works everywhere, as before.'
        return 0
    fi
    cp "$STATE/log" /var/log/4lii-face.log 2>/dev/null
    say 'Face: it did not work, so everything is put back. Details: /var/log/4lii-face.log'
    face_off
    return 1
}

face_login() {  # on | off
    if [ "$1" = on ]; then
        [ -d "$STATE" ] || { say 'Face: set it up first.'; return 1; }
        printf '[org/gnome/shell/extensions/gaze]\nenable-face-authentication=true\n' >"$LOGIN"
    else
        rm -f "$LOGIN"
    fi
    if ! dconf update; then
        rm -f "$LOGIN"
        dconf update
        say 'Log-in screen: it did not work, so it is as it was.'
        return 1
    fi
    say "Log-in screen: the face is $1. You see it the next time you log in."
}

[ "$(id -u)" = 0 ] || { echo 'Start this with: aiw face on'; exit 1; }
case "${1:-} ${2:-}" in
    'on '?*) face_on "$2" ;;
    'login on' | 'login off') face_login "$2" ;;
    'off ')
        [ -d "$STATE" ] || { say 'Face: it is not set up.'; exit 0; }
        face_off && say 'The face is off, and what it knew of your face is deleted. The sign-in is as it was before.'
        ;;
    *)
        echo 'Usage: face.sh on FOLDER | login on | login off | off'
        exit 1
        ;;
esac
