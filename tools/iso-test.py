#!/usr/bin/env python3
"""Tries an ISO of make-iso.sh in virtual PCs, with a picture every few seconds. Needs qemu, ovmf, xorriso, cpio (and /dev/kvm).

iso-test.py ISO FOLDER   1) the live system from the start menu, 2) an install without questions on an empty virtual disk,
                         3) that disk starts, the new person is logged in by itself, and what the first log-in did is checked.
"""
import json
import os
import re
import socket
import subprocess
import sys
import time

ISO, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
DISK, VARS = f"{OUT}/disk.qcow2", f"{OUT}/vars.fd"
# the answers for Zorin's installer, so that it asks nothing
ANSWERS = """d-i debian-installer/locale string en_US.UTF-8
d-i keyboard-configuration/layoutcode string us
d-i keyboard-configuration/xkb-keymap select us
d-i time/zone string Asia/Tehran
d-i clock-setup/utc boolean true
d-i partman-auto/disk string /dev/vda
d-i partman-auto/method string regular
d-i partman-auto/choose_recipe select atomic
d-i partman-partitioning/confirm_write_new_label boolean true
d-i partman/choose_partition select finish
d-i partman/confirm boolean true
d-i partman/confirm_nooverwrite boolean true
d-i netcfg/get_hostname string test-pc
d-i passwd/user-fullname string Sara
d-i passwd/username string sara
d-i passwd/user-password password test
d-i passwd/user-password-again password test
d-i passwd/auto-login boolean true
d-i user-setup/allow-password-weak boolean true
d-i user-setup/encrypt-home boolean false
d-i preseed/early_command string cp /after.sh /check.sh /root/root/
ubiquity ubiquity/use_nonfree boolean true
ubiquity ubiquity/install_oem boolean false
ubiquity ubiquity/secureboot_key password
ubiquity ubiquity/download_updates boolean false
ubiquity ubiquity/minimal_install boolean false
ubiquity ubiquity/summary note
ubiquity ubiquity/success_command string sh /root/after.sh
"""
AFTER = """cp /root/check.sh /target/root/check.sh
cat > /target/etc/systemd/system/check.service <<'EOF'
[Unit]
After=graphical.target
[Service]
ExecStart=/bin/bash /root/check.sh
EOF
mkdir -p /target/etc/systemd/system/graphical.target.wants
ln -s ../check.service /target/etc/systemd/system/graphical.target.wants/
grep -h . /var/log/syslog /var/log/installer/debug 2>/dev/null | tail -400 > /dev/ttyS0
journalctl -b --no-pager | grep -a "ubiquity\\|4lii" | tail -200 > /dev/ttyS0
sync
systemd-run --on-active=15 systemctl poweroff
"""
CHECK = """sleep 100
exec >/dev/ttyS0 2>&1
h=/home/sara; d=$h/.local/share/aiworkspace; app=/opt/4lii-os/app
echo "CHECK version $(cat $d/app/version.txt)"
for p in $d/app/aiw $d/voice/whisper/base-encoder.int8.onnx $h/.local/share/themes/WhiteSur-Dark/index.theme \\
    $h/.local/bin/aiw $h/AI/CLAUDE.md $h/.config/systemd/user/aiworkspace-update.timer $d/browser/ublock/manifest.json; do
    if [ -e $p ]; then echo "CHECK ok $p"; else echo "CHECK missing $p"; fi; done
echo "CHECK not hers: $(find $h -not -user sara | wc -l)"
as() { runuser -u sara -- env XDG_RUNTIME_DIR=/run/user/$(id -u sara) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u sara)/bus XDG_CURRENT_DESKTOP=zorin:GNOME "$@"; }
echo "CHECK claude in the ISO: $(ls -d $app/../seed/.local/share/aiworkspace/bin 2>/dev/null | wc -l) $(as timeout 300 $h/.local/bin/claude --version)"
echo "CHECK rights $(getcap /usr/bin/ping) $(as ping -c1 -W2 127.0.0.1 | grep -c '1 received')"
echo "CHECK extension $(as gnome-extensions info claude@aiworkspace | tr '\\n' ' ')"
echo "CHECK sound $(as bash -c ". $d/app/common.sh; pactl info 2>&1 | grep 'Server Name'; command -v parecord" | tr '\\n' ' ')"
echo "CHECK taskbar $(as gnome-extensions info zorin-taskbar@zorinos.com | grep -i state)"
echo "CHECK boot $(update-alternatives --query default.plymouth | grep Value) $(lsinitramfs /boot/initrd.img | grep -c themes/4lii/)"
echo "CHECK upgrade offer $(grep Prompt /etc/update-manager/release-upgrades)"
echo "CHECK problems $(grep -a 'had problems' $d/setup-log.txt)"
left=; for p in $(grep -v '^#' $app/iso/leave-out.txt); do dpkg-query -W -f '${Status}' $p 2>/dev/null | grep -q 'ok installed' && left="$left $p"; done
echo "CHECK still there:$left;"
echo "CHECK packages broken: $(dpkg --audit | wc -l) $(apt-get check 2>&1 | grep -c '^E:')"
echo "CHECK only live: $(ls -d /usr/lib/4lii-os /usr/share/ubiquity-slideshow /usr/lib/ubiquity 2>/dev/null | tr '\\n' ' ')"
echo "CHECK browser $(as timeout 60 flatpak run io.github.ungoogled_software.ungoogled_chromium --version 2>&1 | tail -1) in $(du -sm /var/lib/flatpak | cut -f1) MB"
for k in image/png application/pdf text/plain x-scheme-handler/https x-scheme-handler/mailto audio/mpeg; do echo "CHECK opens $k $(as xdg-mime query default $k)"; done
echo "CHECK dock list $(as gsettings get org.gnome.shell favorite-apps)"
echo "CHECK disk $(df -m / | tail -1)"
echo "CHECK name $(lsb_release -is) / $(lsb_release -ds) / $(head -1 /etc/issue) / $(dpkg-query -W -f '${Version}' base-files)"
echo "CHECK menu $(grep -o "^menuentry '[^']*'" /boot/grub/grub.cfg | tr '\\n' ' ') EFI: $(ls /boot/efi/EFI | tr '\\n' ' ')"
echo "CHECK old names: $(grep -rlE '^(Name|Comment|GenericName)[^=]*=.*Zorin' /usr/share/applications /usr/share/wayland-sessions /usr/share/xsessions /etc/xdg/autostart /etc/skel $h/.config/autostart 2>/dev/null | tr '\\n' ' ')$(grep -l 'Zorin OS' /etc/issue* /etc/legal /etc/lsb-release /etc/os-release /boot/grub/grub.cfg | tr '\\n' ' ');"
echo "CHECK sources $(python3 -c 'from aptsources import distro, sourceslist; d = distro.get_distro(); d.get_sources(sourceslist.SourcesList()); print(d.id, d.source_template.name)' 2>&1 | tail -1)"
(apt-get update -q && apt-get install -y -q --reinstall base-files) >/tmp/apt.txt 2>&1; echo "CHECK after an update: $? $(grep PRETTY /etc/os-release) $(head -1 /etc/issue) asked: $(grep -c 'Configuration file' /tmp/apt.txt) warnings: $(grep -c '^[WE]:' /tmp/apt.txt);"
echo "CHECK security updates $(timeout 90 unattended-upgrade --dry-run -v 2>&1 | grep -ao 'Allowed origins are.*' | head -1)"
echo "CHECK net $(nmcli -t -f CONNECTIVITY general)"
as journalctl --user -b -u 4lii-first-login.service --no-pager | tail -5 | sed 's/^/CHECK log /'
journalctl -b --no-pager | grep -a "JS ERROR\\|Claude (AI" | head -8 | sed 's/^/CHECK js /'
as $h/.local/bin/aiw home about & sleep 25; as gnome-control-center system about & sleep 12; echo "CHECK end"
"""


class PC:
    def __init__(self, name, *args):
        self.name, self.n = name, 0
        sock = f"{OUT}/{name}.mon"
        if os.path.exists(sock):
            os.unlink(sock)
        kvm = os.access("/dev/kvm", os.W_OK)
        self.proc = subprocess.Popen(
            ["qemu-system-x86_64", "-m", "6144", "-smp", str(min(4, os.cpu_count())), "-vga", "std", "-display", "none",
             "-accel", "kvm" if kvm else "tcg,thread=multi", "-cpu", "host" if kvm else "max", "-monitor", f"unix:{sock},server,nowait",
             "-serial", f"file:{OUT}/{name}.serial", "-usb", "-device", "usb-tablet", "-qmp", f"unix:{sock}.qmp,server,nowait", *args])
        time.sleep(2)
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.connect(sock)

    def picture(self):
        self.n += 1
        self.sock.send(f"screendump {OUT}/{self.name}-{self.n:03}.ppm\n".encode())

    def run(self, seconds, every, until=lambda: False):
        end = time.time() + seconds
        while time.time() < end and self.proc.poll() is None and not until():
            time.sleep(every)
            if self.proc.poll() is None:
                self.picture()
        time.sleep(1)
        return self.proc.poll()

    def keys(self, *names):
        for name in names:
            self.sock.send(f"sendkey {name}\n".encode())
            time.sleep(0.12)

    def type(self, text):
        special = {" ": "spc", "-": "minus", "/": "slash", ".": "dot", "\n": "ret", "*": "shift-8", ">": "shift-dot", "=": "equal",
                   '"': "shift-apostrophe", ";": "semicolon", "$": "shift-4", "|": "shift-backslash", "&": "shift-7"}
        self.keys(*[special.get(c) or (f"shift-{c.lower()}" if c.isupper() else c) for c in text])

    def click(self, x, y):
        """x and y: 0 to 1, of the screen's width and height."""
        def say(what, **arguments):
            qmp.sendall((json.dumps({"execute": what, "arguments": arguments}) + "\n").encode())
            time.sleep(0.2)
        with socket.socket(socket.AF_UNIX) as qmp:
            qmp.connect(f"{OUT}/{self.name}.mon.qmp")
            say("qmp_capabilities")
            say("input-send-event", events=[{"type": "abs", "data": {"axis": a, "value": int(v * 32767)}} for a, v in (("x", x), ("y", y))])
            for down in (True, False):
                say("input-send-event", events=[{"type": "btn", "data": {"button": "left", "down": down}}])

    def logs(self):
        """The logs of the live system, on the serial port (its person "live" has no password)."""
        self.keys("ctrl-alt-f3")
        time.sleep(5)
        self.type("live\n")
        time.sleep(6)
        self.type('sudo sh -c "cat /proc/cmdline /proc/mounts; ls /rofs/opt; cat /var/log/installer/*; journalctl -b --no-pager" > /tmp/l; sudo cp /tmp/l /dev/ttyS0\n')
        time.sleep(40)
        self.picture()

    def stop(self):
        if self.proc.poll() is None:
            self.proc.terminate()
        self.proc.wait()


def main():
    os.makedirs(OUT, exist_ok=True)
    firmware = ["-drive", "if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd", "-drive", f"if=pflash,format=raw,file={VARS}"]
    subprocess.run(["cp", "/usr/share/OVMF/OVMF_VARS_4M.fd", VARS], check=True)

    print("1) the live system", flush=True)
    subprocess.run(["qemu-img", "create", "-q", "-f", "qcow2", DISK, "40G"], check=True)  # empty, only for the installer's pages
    pc = PC("live", *firmware, "-cdrom", ISO, "-boot", "d", "-drive", f"file={DISK},if=virtio,format=qcow2")
    pc.run(200, 8)
    pc.click(0.706, 0.563)  # "Install 4lii OS"
    pc.run(12, 4)
    for _ in range(8):  # the installer's pages, for their look: "Next" (it stops by itself where something must be typed)
        pc.click(0.815, 0.788)
        pc.run(5, 4)
    pc.logs()
    pc.stop()

    print("2) install", flush=True)
    subprocess.run(["cp", "/usr/share/OVMF/OVMF_VARS_4M.fd", VARS], check=True)
    subprocess.run(["qemu-img", "create", "-q", "-f", "qcow2", DISK, "40G"], check=True)
    disk = ["-drive", f"file={DISK},if=virtio,format=qcow2,cache=unsafe"]
    # the ISO's own first files, with the answers at their end
    extra = f"{OUT}/extra"
    os.makedirs(extra, exist_ok=True)
    for name, text in (("preseed.cfg", ANSWERS), ("after.sh", AFTER), ("check.sh", CHECK)):
        with open(f"{extra}/{name}", "w", encoding="utf-8") as f:
            f.write(text)
    subprocess.run(["xorriso", "-osirrox", "on", "-indev", ISO, "-extract", "/casper/vmlinuz", f"{OUT}/vmlinuz", "-extract", "/casper/initrd.zstd", f"{OUT}/initrd"],
                   check=True, stderr=subprocess.DEVNULL)
    subprocess.run(["chmod", "u+w", f"{OUT}/vmlinuz", f"{OUT}/initrd"], check=True)
    subprocess.run(f"truncate -s %4 '{OUT}/initrd' && cd '{extra}' && find . | cpio -o -H newc -R 0:0 --quiet >> '{OUT}/initrd'", shell=True, check=True)
    # not -cdrom: the firmware does not wake up an old (IDE) drive when it gets the kernel from outside
    drive = ["-device", "virtio-scsi-pci", "-device", "scsi-cd,drive=cd", "-drive", f"id=cd,if=none,media=cdrom,readonly=on,format=raw,file={ISO}"]
    pc = PC("install", *firmware, *disk, *drive, "-kernel", f"{OUT}/vmlinuz", "-initrd", f"{OUT}/initrd",
            "-append", "automatic-ubiquity debug-ubiquity noprompt quiet splash ---")
    done = pc.run(2400, 20)  # it loads updates from the internet, and that can be slow
    if done != 0:
        pc.logs()
        pc.stop()
        sys.exit("The install did not finish.")

    print("3) the installed PC", flush=True)
    pc = PC("pc", *firmware, *disk)
    serial = f"{OUT}/pc.serial"

    def said():
        with open(serial, encoding="utf-8", errors="replace") as f:
            return f.read()
    pc.run(540, 4, lambda: "CHECK end" in said())
    pc.picture()
    time.sleep(1)
    pc.stop()
    checks = re.findall(r"CHECK .*", said())
    print("\n".join(checks))
    for f in (DISK, VARS, f"{OUT}/vmlinuz", f"{OUT}/initrd"):
        os.unlink(f)
    text = "\n".join(checks)
    good = "CHECK end" in text and "missing" not in text and "still there:;" in text and re.search(r"claude in the ISO: 0 \d+\.\d+", text) and re.search(r"rights .*cap_net_raw.* 1", text) and "broken: 0 0" in text and re.search(r"browser (Ungoogled )?Chromium \d+", text) and "not hers: 0" in text and re.search(r"extension .*State: (ACTIVE|ENABLED)", text) \
        and re.search(r"boot .*4lii.plymouth [1-9]", text) and "Prompt=never" in text and re.search(r"sound .*Server Name.*/parecord", text) \
        and "old names: ;" in text and re.search(r"menu menuentry .4lii OS.* EFI: .*ubuntu", text) and "sources 4lii noble" in text \
        and re.search(r"after an update: 0 PRETTY_NAME=.4lii OS.*asked: 0 warnings: 0;", text) and re.search(r"security updates .*noble-security", text)
    sys.exit(0 if good else "Something is not right on the installed PC.")


if __name__ == "__main__":
    main()
