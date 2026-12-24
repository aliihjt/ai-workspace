#!/usr/bin/env python3
"""Tries an ISO of make-iso.sh in virtual PCs, with a picture every few seconds. Needs qemu, ovmf, cloud-image-utils (and /dev/kvm).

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
USER_DATA = """#cloud-config
autoinstall:
  version: 1
  source: {id: ubuntu-desktop}
  locale: en_US.UTF-8
  keyboard: {layout: us}
  timezone: Asia/Tehran
  identity: {hostname: test-pc, username: sara, realname: Sara, password: "%s"}
  storage: {layout: {name: direct}}
  updates: security
  late-commands:
    - sed -i 's/^\\[daemon\\]/[daemon]\\nAutomaticLoginEnable=true\\nAutomaticLogin=sara/' /target/etc/gdm3/custom.conf
    - |
      cat > /target/etc/systemd/system/check.service <<'EOF'
      [Unit]
      After=graphical.target
      [Service]
      ExecStart=/bin/bash /root/check.sh
      [Install]
      WantedBy=graphical.target
      EOF
    - |
      cat > /target/root/check.sh <<'EOF'
      sleep 100
      exec >/dev/ttyS0 2>&1
      h=/home/sara; d=$h/.local/share/aiworkspace
      echo "CHECK version $(cat $d/app/version.txt)"
      for p in $d/app/aiw $d/voice/whisper/base-encoder.int8.onnx $d/bin/claude $h/.local/share/themes/WhiteSur-Dark/index.theme \\
          $h/.local/bin/aiw $h/AI/CLAUDE.md $h/.config/systemd/user/aiworkspace-update.timer; do
          if [ -e $p ]; then echo "CHECK ok $p"; else echo "CHECK missing $p"; fi; done
      echo "CHECK not hers: $(find $h -not -user sara | wc -l)"
      as() { runuser -u sara -- env XDG_RUNTIME_DIR=/run/user/$(id -u sara) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u sara)/bus "$@"; }
      echo "CHECK claude $(as $h/.local/bin/claude --version)"
      echo "CHECK extension $(as gnome-extensions info claude@aiworkspace | tr '\\n' ' ')"
      echo "CHECK dock $(as gnome-extensions info ubuntu-dock@ubuntu.com | grep -i state)"
      echo "CHECK boot $(update-alternatives --query default.plymouth | grep Value) $(lsinitramfs /boot/initrd.img | grep -c themes/4lii/)"
      echo "CHECK upgrade offer $(grep Prompt /etc/update-manager/release-upgrades)"
      echo "CHECK problems $(grep -a 'had problems' $d/setup-log.txt)"
      as journalctl --user -b -u 4lii-first-login.service --no-pager | tail -5 | sed 's/^/CHECK log /'
      journalctl -b --no-pager | grep -a "JS ERROR\\|Claude (AI" | head -8 | sed 's/^/CHECK js /'
      as $h/.local/bin/aiw home about & sleep 25; echo "CHECK end"
      EOF
    - curtin in-target -- systemctl enable check.service
  shutdown: poweroff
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
        """The logs of the live system, on the serial port (its person "ubuntu" has no password)."""
        self.keys("ctrl-alt-f3")
        time.sleep(5)
        self.type("ubuntu\n")
        time.sleep(6)
        self.type('sudo sh -c "cat /proc/cmdline /var/log/installer/*log; journalctl -b --no-pager" > /tmp/l; sudo cp /tmp/l /dev/ttyS0\n')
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
    for _ in range(10):  # the installer's pages, for their look: "Next" (it stops by itself where something must be typed)
        pc.click(0.843, 0.898)
        pc.run(5, 4)
    pc.logs()
    pc.stop()

    print("2) install", flush=True)
    subprocess.run(["cp", "/usr/share/OVMF/OVMF_VARS_4M.fd", VARS], check=True)
    subprocess.run(["qemu-img", "create", "-q", "-f", "qcow2", DISK, "40G"], check=True)
    password = subprocess.run(["openssl", "passwd", "-6", "test"], capture_output=True, text=True, check=True).stdout.strip()
    with open(f"{OUT}/user-data", "w", encoding="utf-8") as f:
        f.write(USER_DATA % password)
    subprocess.run(["cloud-localds", f"{OUT}/seed.img", f"{OUT}/user-data"], check=True)
    disk = ["-drive", f"file={DISK},if=virtio,format=qcow2,cache=unsafe"]
    pc = PC("install", *firmware, *disk, "-cdrom", ISO, "-drive", f"file={OUT}/seed.img,if=virtio,format=raw")
    time.sleep(12)  # the start menu: "e", then "autoinstall" at the end of the kernel's line, so that the installer asks nothing
    pc.keys("e", "down", "down", "down", "ctrl-e")
    pc.type(" autoinstall")
    pc.picture()
    pc.keys("ctrl-x")
    done = pc.run(1500, 20)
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
    pc.run(420, 4, lambda: "CHECK end" in said())
    pc.picture()
    time.sleep(1)
    pc.stop()
    checks = re.findall(r"CHECK .*", said())
    print("\n".join(checks))
    for f in (DISK, VARS, f"{OUT}/seed.img", f"{OUT}/user-data"):
        os.unlink(f)
    text = "\n".join(checks)
    good = "CHECK end" in text and "missing" not in text and "not hers: 0" in text and re.search(r"extension .*State: (ACTIVE|ENABLED)", text) \
        and re.search(r"boot .*4lii.plymouth [1-9]", text) and "Prompt=never" in text
    sys.exit(0 if good else "Something is not right on the installed PC.")


if __name__ == "__main__":
    main()
