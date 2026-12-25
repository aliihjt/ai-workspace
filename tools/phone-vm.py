#!/usr/bin/env python3
"""tools/phone-test.py in a virtual PC (the machines of GitHub have no Bluetooth in their kernel).   phone-vm.py FOLDER"""
import importlib.util
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("face_test", os.path.join(ROOT, "tools", "face-test.py"))
vm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vm)  # its virtual PC: starting it, ssh
OUT = vm.OUT

os.makedirs(OUT, exist_ok=True)
run = lambda *a: subprocess.run(a, check=True, cwd=OUT)  # noqa: E731
run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", "key")
run("curl", "--retry", "8", "--retry-all-errors", "-sSfLo", "disk.qcow2", vm.IMAGE)
run("qemu-img", "resize", "-q", "disk.qcow2", "12G")
with open(f"{OUT}/key.pub", encoding="utf-8") as f, open(f"{OUT}/seed.txt", "w", encoding="utf-8") as g:
    g.write(f"#cloud-config\ndisable_root: false\nssh_pwauth: false\nusers:\n  - name: root\n    ssh_authorized_keys: ['{f.read().strip()}']\n")
run("cloud-localds", "seed.img", "seed.txt")
pc = vm.iso.PC("phone", "-drive", f"file={OUT}/disk.qcow2,if=virtio,format=qcow2,cache=unsafe", "-drive", f"file={OUT}/seed.img,if=virtio,format=raw",
               "-nic", "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22")
code = 1
try:
    vm.wait_ssh()
    subprocess.run(["scp", "-q", "-r", "-i", f"{OUT}/key", "-P", "2222", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
                    f"{ROOT}/app", f"{ROOT}/tests", f"{ROOT}/tools", "root@127.0.0.1:/opt/"], check=True)
    code, said = vm.ssh("""cloud-init status --wait >/dev/null; export DEBIAN_FRONTEND=noninteractive; apt-get update -q >/dev/null
        apt-get install -y -q --no-install-recommends bluez bluez-obexd pipewire pipewire-pulse pulseaudio-utils wireplumber libspa-0.2-bluetooth libspa-0.2-modules \
            python3-gi python3-venv dbus-user-session sudo linux-modules-extra-$(uname -r) >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; exit 1; }
        python3 -m venv /opt/v && /opt/v/bin/pip install -q bumble==0.0.236 || exit 1
        useradd -m -s /bin/bash -u 1001 sara; echo 'sara ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/sara
        modprobe -a bluetooth rfcomm hci_vhci || exit 1; systemctl start bluetooth; loginctl enable-linger sara; sleep 4""", 900)
    print(said, flush=True)
    if not code:
        # nobody sits at this PC: the sound system would leave Bluetooth alone
        code, said = vm.ssh("""mkdir -p ~/.config/wireplumber/bluetooth.lua.d
            echo 'bluez_monitor.properties["with-logind"] = false' > ~/.config/wireplumber/bluetooth.lua.d/60-no-screen.lua
            systemctl --user start pipewire pipewire-pulse wireplumber; cd /opt
            timeout 420 python3 tools/phone-test.py /opt/v/bin/python 2>&1""", 460, "sara")
        print(said, flush=True)
        print(vm.ssh("sed -r 's/\\x1b\\[[0-9;]*m//g' /tmp/radio.log | grep -E '^[0-9.]+ .*(ADVERTIS|CONNECTION_COMPLETE|CREATE_CONN)' | cut -c1-120 | tail -80", 60)[1], flush=True)
        if code:
            print(vm.ssh("n=$(grep -n 'CREATE_CONNECTION_COMMAND' /tmp/radio.log | grep -v LE_ | head -1 | cut -d: -f1); sed -r 's/\\x1b\\[[0-9;]*m//g' /tmp/radio.log | tail -n +${n:-1} | head -900", 60)[1], flush=True)
finally:
    pc.stop()
sys.exit(code)
