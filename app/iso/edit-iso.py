#!/usr/bin/env python3
"""For make-iso.sh: edits the installer's list, the start menu and the list of checksums taken out of Ubuntu's ISO.

edit-iso.py FOLDER LAYER SIZE BASE.iso   prints the files to rename in the ISO, one "FROM TO" per line.

The installer puts layers on top of each other by their names: a.squashfs, a.b.squashfs, a.b.c.squashfs. So our layer
(minimal.standard.4lii) goes on Ubuntu's full desktop, and what comes after it (languages, the live system) gets our name in it.
"""
import os
import re
import subprocess
import sys

UNDER = "minimal.standard"  # Ubuntu's full desktop


def names_in(iso):
    out = subprocess.run(["xorriso", "-indev", iso, "-lsl", "/casper/"], capture_output=True, text=True, check=True).stdout
    return re.findall(r"^-.*'([^']+)'$", out, re.M)


def main():
    folder, layer, size, iso = sys.argv[1:5]

    def path(name):
        return os.path.join(folder, name)

    def read(name):
        with open(path(name), encoding="utf-8") as f:
            return f.read()

    def write(name, text):
        with open(path(name), "w", encoding="utf-8") as f:
            f.write(text)

    # the installer: one choice, the full desktop with our layer
    entries = re.split(r"(?m)^(?=- )", read("install-sources.yaml"))
    full = [e for e in entries if f"path: {UNDER}.squashfs" in e]
    if len(full) != 1:
        sys.exit("The installer's list looks different in this ISO.")
    entry = full[0]
    entry = re.sub(r"default: \w+", "default: true", entry)
    entry = re.sub(r"(?m)^(    en: )A .*$", r"\g<1>The desktop with Claude built in, on top of Ubuntu.", entry)
    entry = re.sub(r"(?m)^(    en: )Ubuntu Desktop$", r"\g<1>4lii OS", entry)
    entry = entry.replace(f"path: {UNDER}.squashfs", f"path: {layer}.squashfs")
    entry = re.sub(r"size: (\d+)", lambda m: f"size: {int(m[1]) + int(size)}", entry)
    write("install-sources.yaml", entry)

    grub = read("grub.cfg")
    write("grub.cfg", grub.replace("Try or Install Ubuntu", "Try or install 4lii OS").replace("Ubuntu (safe graphics)", "4lii OS (safe graphics)"))

    # the name in the installer ("Install 4lii OS 24.04"); the build number at the end stays
    info = re.sub(r'^\S+ (\d+\.\d+)[^"]*"', r'4lii OS \1 "', read("info"))
    if not info.startswith("4lii OS "):
        sys.exit("The name of this ISO looks different.")
    write("info", info)

    moves = {}
    for name in names_in(iso):
        rest = name[len(UNDER) + 1:]
        if name.startswith(UNDER + ".") and rest not in ("squashfs", "size", "manifest"):
            moves[f"/casper/{name}"] = f"/casper/{layer}.{rest}"
    if f"/casper/{UNDER}.live.squashfs" not in moves:
        sys.exit("The live system was not found in this ISO.")
    changed = ("/casper/install-sources.yaml", "/casper/initrd", "/boot/grub/grub.cfg", "/.disk/info")  # make-iso.sh adds their new checksums
    lines = []
    for line in read("md5sum.txt").splitlines():
        md5, name = line.split(None, 1)
        name = name.lstrip(".")
        if name not in changed:
            lines.append(f"{md5}  .{moves.get(name, name)}\n")
    write("md5sum.txt", "".join(lines))
    for old, new in moves.items():
        print(old, new)


if __name__ == "__main__":
    main()
