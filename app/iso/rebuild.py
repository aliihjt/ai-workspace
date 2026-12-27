#!/usr/bin/env python3
"""For make-iso.sh: writes the big files of the ISO again without Zorin's signs, so they are not even inside, under our layer.

    rebuild.py system ISO PLACE OUT LAYER LIVE     the system (casper/filesystem.squashfs begins at byte PLACE of ISO)
    rebuild.py initrd FILE                         the first files of the live system

The system is not unpacked: that needs root, or owners and rights are lost. unsquashfs writes the list of all files with their
contents behind it, some lines of the list are taken out or point to our file, and mksquashfs makes a new system of that.
"""
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import names  # noqa: E402

# photos from paid collections (Unsplash+, Freepik): their licence is for the one who paid. names.py takes them off the list too
PAID = names.PAID
OUT = re.compile("|".join((
    r"[^\n]*/(?!Zorin[A-Z][A-Za-z]*(-Dark|-Light)?\.svg$)[^/]*zorin[^/]*\.(svg|png|jpg|webp|webm|gif|ico|pdf)$",  # not the plain colours of the background
    r"usr/share/help/[^/]+/(gnome-help|zorin[^/]*)/.*",                    # Zorin's handbook (leave-out.txt)
    r"usr/share/(zorin-os-tour|plymouth/themes/zorin-logo)/.*\.(png|svg|webm|jpg)$",
    r"usr/share/ubiquity-slideshow/slides/.*",                             # the installer's slides: ours are one page (installer.py)
    r"usr/share/backgrounds/(" + "|".join(map(re.escape, PAID)) + r")$",
    r"usr/share/sounds/zorin/stereo/bell\.ogg$",                           # only for non-commercial use; the common one plays instead
)), re.IGNORECASE)
# these programs have a right of their own, which is not in the list
RIGHTS = {
    "usr/bin/ping": "0100000200200000000000000000000000000000",
    "usr/bin/mtr-packet": "0100000200200000000000000000000000000000",
    "usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-ptp-helper": "0100000200148000000000000000000000000000",
    "usr/lib/snapd/snap-confine": "00000002cf002c01000000000000000000000000",
}
LINE = re.compile(r"((?:\\.|[^\\ ])+) (.)(?: (.*))?$")


def edit(lines, ours):
    """The new list. ours(name) is our file for that name, or None."""
    out, gone, links = [], set(), []
    for line in lines:
        m = LINE.match(line)
        if not m:
            sys.exit(f"The list of files has a line that is not known: {line[:120]}")
        path, kind, rest = m.groups()
        name = re.sub(r"\\(.)", r"\1", path)
        mine = ours(name) if kind == "R" else None
        if mine:
            time, mode, uid, gid = rest.split(" ")[:4]
            line = f"{path} F {time} {mode} {uid} {gid} cat {shlex.quote(mine)}"
        elif kind != "D" and OUT.match(name):
            gone.add(name)
            continue
        elif kind == "L":
            links.append((name, re.sub(r"\\(.)", r"\1", rest)))
        out.append(line)
        if name in RIGHTS:
            out.append(f"{path} x security.capability=0x{RIGHTS[name]}")
    broken = [name for name, target in links if target in gone]
    if broken:
        sys.exit(f"These files are links to one that is taken out: {broken[:5]}")
    return out, gone


def system(iso, place, target, layer, live):
    slides = "usr/share/ubiquity-slideshow/slides/index.html"

    def ours(name):
        for folder in ([live] if name in names.LIVE or name == slides else [layer]):
            path = os.path.join(folder, name)
            if os.path.isfile(path) and not os.path.islink(path):
                return path
        return None

    old = subprocess.Popen(["unsquashfs", "-o", place, "-no-xattrs", "-pf", "-", iso], stdout=subprocess.PIPE)
    lines = []
    for raw in old.stdout:
        line = raw.decode("utf-8", "surrogateescape").rstrip("\n")
        if line == "#":
            break
        lines.append(line)
    if len(lines) < 100000:
        sys.exit("The system in this ISO could not be read.")
    out, gone = edit(lines, ours)
    new = subprocess.Popen(["mksquashfs", "-", target, "-pf", "-", "-comp", "zstd", "-noappend", "-quiet", "-no-progress"],
                           stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
    new.stdin.write(("\n".join(out) + "\n#\n").encode("utf-8", "surrogateescape"))
    shutil.copyfileobj(old.stdout, new.stdin, 1 << 20)
    new.stdin.close()
    if new.wait() or old.wait():
        sys.exit("The new system could not be written.")
    changed = sum(" F " in line for line in out)
    print(f"    {len(gone)} files with Zorin's signs, tour and handbook are taken out, {changed} are ours now")


def entries(data, at=0):
    """The files of a cpio archive: (name, first byte, byte after it). The last one is TRAILER!!!"""
    while data[at:at + 6] == b"070701":
        size, length = int(data[at + 54:at + 62], 16), int(data[at + 94:at + 102], 16)
        name = data[at + 110:at + 110 + length - 1].decode("utf-8", "surrogateescape")
        end = ((at + 110 + length + 3) & ~3) + ((size + 3) & ~3)
        yield name, at, end
        if name == "TRAILER!!!":
            return
        at = end


# how the part with everything is packed: its first bytes, and the programs for it (Zorin 18's is gzip, whatever the file is called)
PACKED = {b"\x1f\x8b": ("gzip", "-9n"), b"\x28\xb5\x2f\xfd": ("zstd", "-q", "-19", "-T0")}


def run(*command, data):
    return subprocess.run(command, input=data, stdout=subprocess.PIPE, check=True).stdout


def initrd(path):
    with open(path, "rb") as f:
        data = f.read()
    main = 0  # first come small archives for the processor, as they are; then the packed one with everything
    while data[main:main + 6] == b"070701":
        for _, _, main in entries(data, main):
            pass
        while data[main:main + 1] == b"\0":
            main += 1
    packer = next((command for first, command in PACKED.items() if data.startswith(first, main)), None)
    if not packer:
        sys.exit("The first files of the live system are packed in another way in this ISO.")
    inner = run(packer[0], "-dc", data=data[main:])
    out, gone = bytearray(), 0
    for name, start, end in entries(inner):
        if OUT.match(name.removeprefix("./")):
            gone += 1
        else:
            out += inner[start:end]
    out += bytes(-len(out) % 512)
    with tempfile.NamedTemporaryFile(dir=os.path.dirname(path) or ".", delete=False) as f:
        f.write(data[:main] + run(*packer, "-c", data=bytes(out)))
    os.chmod(f.name, 0o644)
    os.replace(f.name, path)
    print(f"    the start: {gone} pictures of Zorin are taken out")


if __name__ == "__main__":
    if sys.argv[1:2] == ["system"] and len(sys.argv) == 7:
        system(*sys.argv[2:])
    elif sys.argv[1:2] == ["initrd"] and len(sys.argv) == 3:
        initrd(sys.argv[2])
    else:
        sys.exit(__doc__)
