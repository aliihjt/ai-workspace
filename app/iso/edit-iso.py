#!/usr/bin/env python3
"""For make-iso.sh: edits the small files taken out of Zorin's ISO (start menus, name, the installer's lists, checksums).

edit-iso.py FOLDER VERSION SIZE LEAVE-OUT.txt [--keep PACKAGE…]

FOLDER has the files with their own names. VERSION is 4lii OS's. SIZE is what our layer adds to the disk, in bytes. The packages in LEAVE-OUT.txt join
the installer's own list of what it does not put on the disk; --keep takes some of them out of it again.
"""
import os
import re
import sys

# in the ISO: these files are changed or new, and make-iso.sh adds their checksums
CHANGED = ("casper/filesystem.manifest-remove", "casper/filesystem.size", "casper/initrd.zstd", "boot/grub/grub.cfg", "boot/grub/loopback.cfg",
           "isolinux/menuentries.cfg", ".disk/info", "HOW_TO_INSTALL.txt", "README.diskdefines",
           "boot/grub/themes/zorin/icons/zorin.png", "boot/grub/themes/zorin/icons/zorinos.png", "casper/filesystem.squashfs")

HOW_TO = """4lii OS

1. Start the PC from this USB stick (or start a virtual PC with this file).
2. Choose "Try or install 4lii OS".
3. Look around, then start the installer. It can erase the disk: copy your files to another place first.

https://aliihjt.github.io/ai-workspace/

4lii OS is an independent, free project. It is built on Zorin OS and Ubuntu, and is not made or endorsed by Zorin or Canonical.
Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd.
"""


def packages(text):
    return [line.split()[0].split(":")[0] for line in text.splitlines() if line.strip() and not line.startswith("#")]


def main():
    folder, version, size, leave = sys.argv[1:5]
    keep = set(sys.argv[6:]) if sys.argv[5:6] == ["--keep"] else set()

    def path(name):
        return os.path.join(folder, os.path.basename(name))

    def read(name):
        with open(path(name), encoding="utf-8") as f:
            return f.read()

    def write(name, text):
        with open(path(name), "w", encoding="utf-8") as f:
            f.write(text)

    for menu in ("grub.cfg", "loopback.cfg", "menuentries.cfg"):
        text = read(menu)
        if "Install Zorin OS" not in text or "initrd.zstd" not in text:
            sys.exit("The start menu looks different in this ISO.")
        write(menu, text.replace("Try or Install Zorin OS", "Try or install 4lii OS").replace("--class zorin", "--class 4lii"))

    # the installer takes its name from here ("Install 4lii OS 1"): the first word, with - for a space, and the number
    info = read("info")
    if not re.match(r"Zorin-OS \d+(\.\d+)* \S", info):
        sys.exit("The name of this ISO looks different.")
    write("info", re.sub(r"^Zorin-OS [\d.]+( Core)?", f"4lii-OS {version}", info))
    write("README.diskdefines", re.sub(r"Zorin OS( [\d.]+)?( Core)?", f"4lii OS {version}", read("README.diskdefines")))
    write("HOW_TO_INSTALL.txt", HOW_TO)

    there = set(packages(read("filesystem.manifest")))
    with open(leave, encoding="utf-8") as f:
        ours = [p for p in packages(f.read()) if p in there and p not in keep]
    if len(ours) < 10:
        sys.exit("Zorin's apps have other names in this ISO.")
    theirs = read("filesystem.manifest-remove").rstrip("\n").split("\n")
    write("filesystem.manifest-remove", "\n".join(dict.fromkeys(theirs + ours)) + "\n")
    write("filesystem.size", f"{int(read('filesystem.size')) + int(size)}\n")

    lines = [line for line in read("md5sum.txt").splitlines() if re.sub(r"^\./", "", line.split(None, 1)[1]) not in CHANGED]
    write("md5sum.txt", "\n".join(lines) + "\n")
    print(f"    {len(ours)} of Zorin's apps are left out: {' '.join(ours)}")


if __name__ == "__main__":
    main()
