#!/usr/bin/env python3
"""The pictures of this PC for Photos. Only reads; small copies go where all of GNOME keeps them (~/.cache/thumbnails).

    photolib.py scan             JSON: {"photos": [[path, seconds when it was taken, bytes], …]}, the newest first
    photolib.py thumbs           a path a line on stdin › {"path", "thumb"} a line (thumb "" when it can't be read)
    photolib.py about FILE       when, camera, place, size"""
import hashlib
import json
import os
import struct
import sys
import time
import urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "files"))
import photos  # noqa: E402
import tidy  # noqa: E402

KNOWN = os.path.join(tidy.DATA, "gallery", "dates.json")
CACHE = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.join(tidy.HOME, ".cache"), "thumbnails", "large")
SIDE = 256
WANTED = {0x010F: "maker", 0x0110: "model", 0x9003: "taken", 0x829A: "shutter", 0x829D: "aperture", 0x8827: "iso", 0x920A: "zoom"}


def exif(path):
    """The few facts a camera writes in a JPEG. Broken files give less, never an error."""
    try:
        with open(path, "rb") as f:
            head = f.read(256 * 1024)
    except OSError:
        return {}
    if head[:2] != b"\xff\xd8":
        return {}
    at, data = 2, b""
    while at + 4 <= len(head) and head[at] == 0xFF:
        kind, size = head[at + 1], int.from_bytes(head[at + 2:at + 4], "big")
        if kind == 0xE1 and head[at + 4:at + 10] == b"Exif\0\0":
            data = head[at + 10:at + 2 + size]
            break
        if kind == 0xDA or size < 2:
            break
        at += 2 + size
    order = {b"II": "<", b"MM": ">"}.get(data[:2])
    if not order:
        return {}
    out, place = {}, {}

    def value(kind, count, raw):
        size = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8}.get(kind)
        if not size or count > 4096:
            return None
        if size * count > 4:
            start = struct.unpack(order + "I", raw)[0]
            raw = data[start:start + size * count]
        if kind == 2:
            return raw[:count].split(b"\0")[0].decode("utf-8", "replace").strip()
        if kind in (5, 10):
            pair = struct.unpack(order + ("II" if kind == 5 else "ii") * count, raw[:8 * count])
            return [a / b if b else 0 for a, b in zip(pair[::2], pair[1::2])]
        return struct.unpack(order + {1: "B", 3: "H", 4: "I"}[kind], raw[:size])[0]

    def table(start, names, into, deep=0):
        count = struct.unpack(order + "H", data[start:start + 2])[0]
        for i in range(min(count, 200)):
            row = data[start + 2 + 12 * i:start + 14 + 12 * i]
            if len(row) < 12:
                return
            tag, kind, many = struct.unpack(order + "HHI", row[:8])
            if tag in (0x8769, 0x8825) and deep == 0:
                inner = struct.unpack(order + "I", row[8:])[0]
                table(inner, WANTED if tag == 0x8769 else {1: "ns", 2: "lat", 3: "ew", 4: "lon"}, out if tag == 0x8769 else place, 1)
            elif tag in names:
                got = value(kind, many, row[8:])
                if got not in (None, ""):
                    into[names[tag]] = got
    try:
        table(struct.unpack(order + "I", data[4:8])[0], WANTED, out)
    except (struct.error, IndexError, KeyError):
        pass
    try:
        lat, lon = (sum(part / 60 ** i for i, part in enumerate(place[k])) for k in ("lat", "lon"))
        if len(place["lat"]) == 3 and (lat or lon):
            out["place"] = [round(-lat if place.get("ns") == "S" else lat, 5), round(-lon if place.get("ew") == "W" else lon, 5)]
    except (KeyError, TypeError):
        pass
    return out


def taken(path, changed):
    try:
        return int(time.mktime(time.strptime(exif(path).get("taken", "")[:19], "%Y:%m:%d %H:%M:%S")))
    except (ValueError, OverflowError, TypeError):
        return changed


def scan():
    try:
        with open(KNOWN, encoding="utf-8") as f:
            known = json.load(f)
        known = known if isinstance(known, dict) else {}
    except (OSError, ValueError):
        known = {}
    out, new = [], {}
    for path, (changed, size) in photos.pictures().items():
        old = known.get(path)
        at = old[2] if isinstance(old, list) and old[:2] == [changed, size] else taken(path, changed)
        new[path] = [changed, size, at]
        out.append([path, at, size])
    if new != known:
        os.makedirs(os.path.dirname(KNOWN), mode=0o700, exist_ok=True)
        with open(KNOWN + ".new", "w", encoding="utf-8") as f:
            json.dump(new, f)
        os.replace(KNOWN + ".new", KNOWN)
    out.sort(key=lambda p: -p[1])
    return {"photos": out}


def thumb(path):
    """The small picture of a file, the one Files uses too (freedesktop's rules: name, time and place inside it)"""
    import gi
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import GdkPixbuf, GLib
    uri = "file://" + urllib.parse.quote(path, safe="/!$&'()*+,;=:@~-._")
    small = os.path.join(CACHE, hashlib.md5(uri.encode(), usedforsecurity=False).hexdigest() + ".png")
    changed = int(os.path.getmtime(path))
    try:
        if os.path.getmtime(small) >= changed:
            return small
    except OSError:
        pass
    try:
        picture = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, SIDE, SIDE, True).apply_embedded_orientation()
        os.makedirs(CACHE, mode=0o700, exist_ok=True)
        made = f"{small}.{os.getpid()}"
        picture.savev(made, "png", ["tEXt::Thumb::URI", "tEXt::Thumb::MTime"], [uri, str(changed)])
        os.chmod(made, 0o600)
        os.replace(made, small)
        return small
    except (GLib.Error, OSError):
        return ""


def about(path):
    facts = exif(path)
    return {"taken": facts.get("taken", ""), "camera": " ".join(dict.fromkeys(f"{facts.get('maker', '')} {facts.get('model', '')}".split())), "place": facts.get("place"),
            "shutter": (facts.get("shutter") or [0])[0], "aperture": (facts.get("aperture") or [0])[0], "iso": facts.get("iso", 0), "bytes": os.path.getsize(path)}


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "scan":
        print(json.dumps(scan()))
    elif what == "about" and len(sys.argv) == 3:
        print(json.dumps(about(sys.argv[2])))
    elif what == "thumbs":
        for line in sys.stdin:
            path = line.rstrip("\n")
            try:
                small = thumb(path)
            except OSError:
                small = ""
            print(json.dumps({"path": path, "thumb": small}), flush=True)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
