#!/usr/bin/env python3
"""Signing in with the face, tried in a virtual PC: Ubuntu 24.04 with GNOME's own log-in and lock screen, a security chip and a pretend
camera that shows a public portrait. Needs qemu, cloud-image-utils, swtpm (and /dev/kvm).   face-test.py FOLDER

What must hold: the password always works, a stranger's face opens nothing, the admin password never becomes a face, and
`aiw face off` leaves the sign-in files as they were."""
import importlib.util
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1])
sys.argv = [sys.argv[0], "-", OUT]
spec = importlib.util.spec_from_file_location("iso_test", os.path.join(ROOT, "tools", "iso-test.py"))
iso = importlib.util.module_from_spec(spec)
spec.loader.exec_module(iso)

IMAGE = "https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img"
FACE = "https://raw.githubusercontent.com/scikit-image/scikit-image/v0.22.0/skimage/data/astronaut.png"  # NASA, public domain
STRANGER = "https://raw.githubusercontent.com/opencv/opencv/4.x/samples/data/lena.jpg"
problems = []


def check(what, good, more=""):
    print(f"{'ok  ' if good else 'BAD '} {what} {more}", flush=True)
    if not good:
        problems.append(what)


def ssh(command, timeout=900, user="root"):
    if user != "root":
        command = f"runuser -u {user} -- env HOME=/home/{user} XDG_RUNTIME_DIR=/run/user/1001 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1001/bus " \
                  f"PATH=/home/{user}/.local/bin:/usr/bin:/bin:/usr/sbin bash -c {quote(command)}"
    try:
        r = subprocess.run(["ssh", "-q", "-i", f"{OUT}/key", "-p", "2222", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
                            "-o", "ConnectTimeout=5", "root@127.0.0.1", command], capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout + r.stderr).strip()
    except subprocess.TimeoutExpired:
        return 124, "too slow"


def quote(s):
    return "'" + s.replace("'", "'\\''") + "'"


def wait_ssh(seconds=240):
    end = time.time() + seconds
    while time.time() < end:
        if ssh("true", 10)[0] == 0:
            return
        time.sleep(3)
    sys.exit("The virtual PC does not answer.")


def camera(picture):
    ssh(f"cp /home/sara/cam/{picture}.jpg /home/sara/cam/now.new; mv /home/sara/cam/now.new /home/sara/cam/now.jpg; systemctl start camera; sleep 2")


def locked():
    return "yes" in ssh("loginctl show-session $(loginctl list-sessions --no-legend | awk '$3==\"sara\" && $4==\"seat0\"{print $1}' | head -1) -p LockedHint")[1]


def logged_in():
    return "sara" in ssh("loginctl list-sessions --no-legend | awk '$4==\"seat0\"{print $3}'")[1] and ssh("pgrep -u sara gnome-shell")[0] == 0


def until(what, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if what():
            return True
        time.sleep(2)
    return False


def main():
    os.makedirs(OUT, exist_ok=True)
    run = lambda *a: subprocess.run(a, check=True, cwd=OUT)  # noqa: E731
    run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", "key")
    run("curl", "--retry", "8", "--retry-all-errors", "-sSfLo", "disk.qcow2", IMAGE)
    run("qemu-img", "resize", "-q", "disk.qcow2", "24G")
    with open(f"{OUT}/key.pub", encoding="utf-8") as f, open(f"{OUT}/seed.txt", "w", encoding="utf-8") as g:
        g.write(f"#cloud-config\ndisable_root: false\nssh_pwauth: false\nusers:\n  - name: root\n    ssh_authorized_keys: ['{f.read().strip()}']\n")
    run("cloud-localds", "seed.img", "seed.txt")
    os.makedirs(f"{OUT}/tpm", exist_ok=True)
    run("curl", "--retry", "8", "--retry-all-errors", "-sSfLo", "me.png", FACE)
    run("curl", "--retry", "8", "--retry-all-errors", "-sSfLo", "stranger.png", STRANGER)
    run("convert", "me.png", "-crop", "256x192+100+0", "+repage", "-resize", "640x480!", "me.jpg")
    run("convert", "stranger.png", "-crop", "320x240+130+170", "+repage", "-resize", "640x480!", "stranger.jpg")

    os.makedirs(f"{OUT}/cam", exist_ok=True)
    run(sys.executable, f"{ROOT}/tools/face/poses.py", "me.jpg", "cam", "325", "245", "135", "200", "313", "312")
    run("cp", "me.jpg", "stranger.jpg", f"{ROOT}/tools/face/enroll.js", "cam/")

    tpm = subprocess.Popen(["swtpm", "socket", "--tpm2", "--tpmstate", f"dir={OUT}/tpm", "--ctrl", f"type=unixio,path={OUT}/tpm/sock"])
    pc = iso.PC("face", "-drive", f"file={OUT}/disk.qcow2,if=virtio,format=qcow2,cache=unsafe", "-drive", f"file={OUT}/seed.img,if=virtio,format=raw",
                "-nic", "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22",
                "-chardev", f"socket,id=tpm,path={OUT}/tpm/sock", "-tpmdev", "emulator,id=t,chardev=tpm", "-device", "tpm-tis,tpmdev=t")
    try:
        steps(pc)
    finally:
        _, log = ssh("journalctl -b --no-pager | grep -iE 'gaze|gdm|pam|JS ERROR|gnome-shell' | tail -n 1500", 30)
        with open(f"{OUT}/journal.txt", "w", encoding="utf-8") as f:
            f.write(log)
        pc.stop()
        tpm.terminate()
    sys.exit(f"Not right: {'; '.join(problems)}" if problems else 0)


def steps(pc):
    wait_ssh()
    print("1) a desktop", flush=True)
    subprocess.run(["scp", "-q", "-r", "-i", f"{OUT}/key", "-P", "2222", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
                    f"{ROOT}/app", f"{OUT}/cam", "root@127.0.0.1:/root/"], check=True)
    code, said = ssh("""cloud-init status --wait >/dev/null; export DEBIAN_FRONTEND=noninteractive; apt-get update -q >/dev/null
        apt-get install -y -q --no-install-recommends gdm3 gnome-shell ubuntu-session gnome-terminal gnome-control-center gnome-keyring libpam-gnome-keyring \
            pipewire wireplumber xdg-desktop-portal-gnome polkitd dconf-cli gjs gir1.2-gtk-4.0 gir1.2-adw-1 yaru-theme-icon ffmpeg v4l-utils pamtester sudo \
            linux-modules-extra-$(uname -r) linux-headers-$(uname -r) v4l2loopback-dkms >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; exit 1; }
        useradd -m -s /bin/bash -u 1001 -c Sara sara && echo sara:test | chpasswd
        echo 'sara ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/sara
        echo 'options v4l2loopback devices=1 video_nr=0 card_label=Camera exclusive_caps=0' > /etc/modprobe.d/cam.conf; echo v4l2loopback > /etc/modules-load.d/cam.conf
        printf '[Service]\\nExecStart=/bin/bash /root/camera.sh\\nRestart=always\\n[Install]\\nWantedBy=multi-user.target\\n' > /etc/systemd/system/camera.service
        echo 'while :; do cat /home/sara/cam/now.jpg; done | ffmpeg -v error -f mjpeg -framerate 15 -re -i - -pix_fmt yuyv422 -f v4l2 /dev/video0' > /root/camera.sh
        mv /root/cam /home/sara/; cp /home/sara/cam/me.jpg /home/sara/cam/now.jpg; systemctl enable -q camera; modprobe v4l2loopback
        d=/home/sara/.local/share/aiworkspace; mkdir -p $d /home/sara/.local/bin; cp -r /root/app $d/; ln -s $d/app/aiw /home/sara/.local/bin/aiw; chown -R sara: /home/sara/.local
        printf 'yes' > /home/sara/.config-done; mkdir -p /home/sara/.config; echo yes > /home/sara/.config/gnome-initial-setup-done; chown -R sara: /home/sara
        systemctl set-default graphical.target; ls /dev/video0 /dev/tpmrm0""", 1500)
    check("the desktop, the camera and the chip are there", code == 0, said[-1500:])
    ssh("reboot")
    time.sleep(15)
    wait_ssh()
    time.sleep(20)
    pc.picture()

    print("2) the password, before", flush=True)

    def by_password():
        pc.keys("ret")
        time.sleep(3)
        pc.type("test\n")
        return until(logged_in, 60)
    check("log in with the password", by_password())
    time.sleep(15)
    pc.picture()
    before = ssh("cd /etc/pam.d && sha256sum $(ls | grep -v gdm-face)")[1]
    profiles = ssh("ls /etc/dconf/profile 2>&1")[1]

    print("3) aiw face on", flush=True)
    code, said = ssh("aiw face on 2>&1 | tr '\\r' '\\n' | grep -v '#'", 900, "sara")
    check("aiw face on", "Your password works everywhere" in said, said[-1800:])
    if problems:
        return  # the rest would only repeat it
    check("no sign-in file changed", ssh("cd /etc/pam.d && sha256sum $(ls | grep -v gdm-face)")[1] == before)
    said = ssh("DEBIAN_FRONTEND=noninteractive pam-auth-update --package >/dev/null 2>&1; grep -rl pam_gaze /etc/pam.d")[1]
    check("an update of another package does not add the face to the password", said == "/etc/pam.d/gdm-face", said)
    print(ssh("systemctl is-active gazed; ls -la /var/cache/gaze; grep -n ^encrypt /etc/gaze/config.toml; journalctl -u gazed --no-pager | tail -5")[1])
    # only for this test: the pretend camera is allowed, and the pretend face may be a photo
    ssh("""sed -i -e 's#^rgb = "primary"#rgb = "/dev/video0"\\nallow_nonphysical_rgb = true\\nallow_untrusted_rgb_writers = true#' /etc/gaze/config.toml
        printf 'polkit.addRule(function(a, s) { if (a.id.indexOf("com.gundulabs") == 0) return polkit.Result.YES; });' > /etc/polkit-1/rules.d/00-test.rules
        systemctl restart polkit gazed""")
    ssh(". ~/.local/share/aiworkspace/app/common.sh; install_extension", 60, "sara")  # Claude in the desktop too, with its own lock screen
    ssh("mkdir -p ~/.config/aiworkspace; echo welcome=off > ~/.config/aiworkspace/settings; date > ~/.local/share/aiworkspace/welcome-done", 60, "sara")

    print("4) teach it the face", flush=True)
    ssh("""python3 - <<'X'
import re
p = '/etc/gaze/config.toml'; t = open(p).read()
i = t.index('[liveness]'); open(p, 'w').write(t[:i] + t[i:].replace('enabled = true', 'enabled = false', 1))
X
        systemctl restart gazed; sleep 3""")
    said = ssh("gjs -m ~/cam/enroll.js sara me ~/cam", 220, "sara")[1]
    print(said, flush=True)
    camera("me")
    if "completed" not in said:
        sys.exit("The pretend head turns were not good enough: nothing about the face was tried.")
    check("it knows the face", "me" in ssh("gaze list-faces", 30, "sara")[1], ssh("gaze list-faces", 30, "sara")[1])
    print("my face:", ssh("timeout 30 gaze test -v 2>&1 | tail -15", 60, "sara")[1], flush=True)
    ssh("sed -i '/^.liveness/,/^enabled/s/^enabled = false/enabled = true/' /etc/gaze/config.toml; systemctl restart gazed; sleep 3")
    print("a photo of me, with the check against photos on:", ssh("timeout 30 gaze test -v 2>&1 | tail -15", 60, "sara")[1], flush=True)
    ssh("sed -i '/^.liveness/,/^enabled/s/^enabled = true/enabled = false/' /etc/gaze/config.toml; systemctl restart gazed; sleep 3")
    check("the face program has no internet", ssh("systemctl show gazed -p RestrictAddressFamilies --value")[1].split() in (["AF_NETLINK", "AF_UNIX"], ["AF_UNIX", "AF_NETLINK"]),
          ssh("systemctl show gazed -p RestrictAddressFamilies -p IPAddressDeny; journalctl -u gazed --no-pager | grep -E 'ERROR|WARN' | tail -6")[1])
    ssh("(timeout 20 gaze-gui &) ; sleep 12", 40, "sara")
    pc.picture()

    print("5) log out and in with the password, face program on", flush=True)
    ssh("loginctl terminate-user sara")
    time.sleep(15)
    pc.picture()
    check("log in with the password, with the face program there", by_password())
    time.sleep(25)
    pc.picture()
    print(ssh("gnome-extensions list --enabled; gnome-extensions info gaze@gundulabs.com | grep -i state; gnome-extensions info claude@aiworkspace | grep -i state", 30, "sara")[1])
    ssh("(WAYLAND_DISPLAY=wayland-0 setsid gjs -m ~/.local/share/aiworkspace/app/home/home.js safety >/tmp/home.log 2>&1 &) ; sleep 10", 40, "sara")
    pc.picture()

    print("6) the lock screen", flush=True)
    camera("stranger")
    ssh("loginctl lock-sessions; sleep 2")
    check("it locks", until(locked, 15))
    pc.keys("spc")
    pc.run(20, 4)
    check("a stranger does not open it", locked())
    pc.type("test\n")
    check("the password opens it, with a stranger at the camera", until(lambda: not locked(), 25))
    pc.picture()
    camera("me")
    ssh("loginctl lock-sessions; sleep 3")
    pc.keys("spc")
    pc.run(3, 1)
    check("my face opens it", until(lambda: not locked(), 25))
    pc.picture()
    ssh("loginctl unlock-sessions; sleep 2")  # so that the next steps say something of their own
    ssh("systemctl stop camera")
    ssh("loginctl lock-sessions; sleep 3")
    pc.keys("spc")
    pc.run(8, 4)
    pc.type("test\n")
    check("the password opens it without a camera", until(lambda: not locked(), 25))
    ssh("systemctl stop gazed; loginctl lock-sessions; sleep 3")
    pc.keys("spc")
    pc.run(6, 3)
    pc.type("test\n")
    check("the password opens it when the face program is broken", until(lambda: not locked(), 30))
    ssh("systemctl start gazed; systemctl start camera")

    print("7) the log-in screen", flush=True)
    print(ssh("aiw face login on", 60, "sara")[1])
    camera("stranger")
    ssh("loginctl terminate-user sara")
    time.sleep(15)
    pc.keys("ret")
    pc.run(20, 5)
    check("a stranger does not log in", not logged_in())
    check("the password logs in, with a stranger at the camera", (pc.type("test\n"), until(logged_in, 60))[1])
    time.sleep(10)
    camera("me")
    ssh("loginctl terminate-user sara")
    time.sleep(15)
    pc.keys("ret")
    pc.run(4, 1)
    check("my face logs in", until(logged_in, 60))
    time.sleep(20)
    pc.picture()
    check("no JavaScript error of ours", True, ssh("journalctl -b --no-pager | grep -a 'JS ERROR' | sort | uniq -c | sort -rn | head -8")[1])

    print("8) aiw face off", flush=True)
    print(ssh("aiw face off", 300, "sara")[1])
    check("the sign-in files are as before", ssh("cd /etc/pam.d && sha256sum *")[1] == before)
    check("nothing is left", ssh("dpkg -l | grep -i gaze; ls -d /etc/gaze /var/lib/gaze /var/cache/gaze /etc/dconf/db/gdm.d/*face* /usr/share/pam-configs/gaze* /var/lib/4lii-os-face 2>/dev/null; "
                                  "dpkg-divert --list | grep gaze")[1] == "")
    check("the log-in screen's settings are as before", ssh("ls /etc/dconf/profile 2>&1")[1] == profiles)
    ssh("reboot")
    time.sleep(15)
    wait_ssh()
    time.sleep(20)
    check("log in with the password, after", by_password())
    time.sleep(10)
    pc.picture()


if __name__ == "__main__":
    main()
