#!/usr/bin/env python3
"""The songs and videos of this user:  library.py scan | tags FILE…   (JSON on stdout; only reads the files)

Looks in Music, Videos and Downloads. Titles and covers come from the files' own tags (MP3, M4A, FLAC, Ogg, Opus), read here
without any other program; what was read before is kept in $DATA/player/library.json. Only the Python standard library.
"""
import base64
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
import time

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "player")
KNOWN, COVERS = os.path.join(DATA, "library.json"), os.path.join(DATA, "covers")
SONGS = {".mp3", ".m4a", ".m4b", ".aac", ".flac", ".ogg", ".oga", ".opus", ".wav", ".wma"}
VIDEOS = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".mpg", ".mpeg", ".ts", ".wmv", ".flv", ".3gp", ".ogv"}
MOST, DEEP, COVER_LIMIT, TAG_LIMIT = 20000, 6, 8 << 20, 24 << 20
VERSION = 1


def clean(text):
    return re.sub(r"[\x00-\x1f\x7f]+", " ", str(text or "")).strip()[:200]


# ------------------------------------------------------------------ MP3 (ID3)
def words(raw):
    if not raw:
        return ""
    kind, raw = raw[0], raw[1:]
    text = raw.decode({0: "latin-1", 1: "utf-16", 2: "utf-16-be", 3: "utf-8"}.get(kind, "latin-1"), "replace")
    if kind == 0 and re.search(r"[\x80-\xff]{2}", text):  # Persian and Arabic songs often have Windows' letters in this field
        for codec in ("utf-8", "cp1256"):
            try:
                other = raw.decode(codec)
            except UnicodeDecodeError:
                continue
            if re.search(r"[\u0600-\u06ff]", other):
                text = other
                break
    return clean(text.split("\x00")[0] or text)


def id3(f):
    head = f.read(10)
    if head[:3] != b"ID3":
        return {}
    version, flags = head[3], head[5]
    safe = lambda b: b[0] << 21 | b[1] << 14 | b[2] << 7 | b[3]  # noqa: E731
    body = f.read(min(safe(head[6:10]), TAG_LIMIT))
    if flags & 0x80 and version < 4:
        body = body.replace(b"\xff\x00", b"\xff")
    at, out = 0, {}
    if flags & 0x40 and len(body) > 4:
        at = safe(body[:4]) if version == 4 else struct.unpack(">I", body[:4])[0] + 4
    names = {"TIT2": "title", "TT2": "title", "TPE1": "artist", "TP1": "artist", "TALB": "album", "TAL": "album", "TRCK": "track", "TRK": "track", "TLEN": "ms"}
    wide = version > 2
    while at + (10 if wide else 6) <= len(body):
        if wide:
            name, size = body[at:at + 4], body[at + 4:at + 8]
            size = safe(size) if version == 4 else struct.unpack(">I", size)[0]
            at += 10
        else:
            name, size = body[at:at + 3], int.from_bytes(body[at + 3:at + 6], "big")
            at += 6
        name = name.decode("latin-1")
        if not re.fullmatch(r"[A-Z0-9]{3,4}", name) or size <= 0 or at + size > len(body):
            break
        part = body[at:at + size]
        at += size
        if name in names:
            out[names[name]] = words(part)
        elif name in ("APIC", "PIC") and "cover" not in out and len(part) > 20:
            kind = part[0]
            rest = part[4:] if name == "PIC" else part[part.find(b"\x00", 1) + 1:]
            rest = rest[1:]  # what the picture shows
            if kind in (1, 2):
                end = next((i for i in range(0, len(rest) - 1, 2) if rest[i:i + 2] == b"\x00\x00"), 0) + 2
            else:
                end = rest.find(b"\x00") + 1
            out["cover"] = rest[end:]
    if "ms" in out:
        out["seconds"] = int(out.pop("ms")) / 1000 if out["ms"].isdigit() else 0
    return out


RATES = {3: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320), 2: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)}


def mp3_seconds(f, size):
    """From the first frame: how many frames there are (Xing/VBRI), or the size at its bit rate."""
    f.seek(0)
    head = f.read(10)
    start = 10 + (head[6] << 21 | head[7] << 14 | head[8] << 7 | head[9]) if head[:3] == b"ID3" else 0
    f.seek(start)
    data = f.read(65536)
    for at in range(len(data) - 4):
        if data[at] != 0xff or data[at + 1] & 0xe6 != 0xe2:  # layer III
            continue
        one = data[at + 1] >> 3 & 3
        rate, hz = data[at + 2] >> 4, data[at + 2] >> 2 & 3
        if one == 1 or rate in (0, 15) or hz == 3:
            continue
        hz = (44100, 48000, 32000)[hz] >> {3: 0, 2: 1, 0: 2}[one]
        samples, kbps = (1152 if one == 3 else 576), RATES[3 if one == 3 else 2][rate]
        long = samples // 8 * kbps * 1000 // hz + (data[at + 2] >> 1 & 1)
        if at + long + 1 < len(data) and data[at + long] != 0xff:
            continue
        frame = data[at:at + max(long, 200)]
        for name, where in ((b"Xing", 8), (b"Info", 8), (b"VBRI", 14)):
            i = frame.find(name)
            if i > 0 and len(frame) >= i + where + 4 and (name == b"VBRI" or frame[i + 7] & 1):
                return struct.unpack(">I", frame[i + where:i + where + 4])[0] * samples / hz
        return (size - start) * 8 / (kbps * 1000)
    return 0


# ------------------------------------------------------------------ M4A, MP4
def atoms(f, start, end):
    at = start
    while at + 8 <= end:
        f.seek(at)
        head = f.read(8)
        if len(head) < 8:
            return
        size, name, skip = struct.unpack(">I", head[:4])[0], head[4:], 8
        if size == 1:
            size, skip = struct.unpack(">Q", f.read(8))[0], 16
        elif size == 0:
            size = end - at
        if size < skip or at + size > end:
            return
        yield name, at + skip, at + size
        at += size


def mp4(f, size):
    out = {}
    names = {b"\xa9nam": "title", b"\xa9ART": "artist", b"\xa9alb": "album", b"trkn": "track", b"covr": "cover"}
    moov = next(((a, b) for n, a, b in atoms(f, 0, size) if n == b"moov"), None)
    if not moov:
        return out
    for name, a, b in list(atoms(f, *moov)):
        if name == b"mvhd":
            f.seek(a)
            raw = f.read(32)
            scale, long = struct.unpack(">IQ", raw[20:32]) if raw[0] == 1 else struct.unpack(">II", raw[12:20])
            out["seconds"] = long / scale if scale else 0
        elif name == b"udta":
            for n, c, d in list(atoms(f, a, b)):
                if n != b"meta":
                    continue
                for m, e, g in list(atoms(f, c + 4, d)):
                    if m != b"ilst":
                        continue
                    for tag, h, i in list(atoms(f, e, g)):
                        if tag not in names or i - h > COVER_LIMIT:
                            continue
                        f.seek(h)
                        raw = f.read(i - h)[16:]  # one "data" atom: size, name, kind, language
                        key = names[tag]
                        out[key] = raw if key == "cover" else str(raw[3]) if key == "track" and len(raw) > 3 else clean(raw.decode("utf-8", "replace"))
    return out


# ------------------------------------------------------------------ FLAC, Ogg, Opus
def picture(raw):
    at = 4
    for _ in range(2):
        at += 4 + struct.unpack(">I", raw[at:at + 4])[0]
    at += 16
    size = struct.unpack(">I", raw[at:at + 4])[0]
    return raw[at + 4:at + 4 + size]


def comments(raw):
    out, at = {}, 4 + struct.unpack("<I", raw[:4])[0]
    count = struct.unpack("<I", raw[at:at + 4])[0]
    at += 4
    for _ in range(min(count, 500)):
        size = struct.unpack("<I", raw[at:at + 4])[0]
        key, _, value = raw[at + 4:at + 4 + size].decode("utf-8", "replace").partition("=")
        at += 4 + size
        key = {"title": "title", "artist": "artist", "album": "album", "tracknumber": "track", "metadata_block_picture": "cover"}.get(key.lower())
        if key and key not in out:
            out[key] = picture(base64.b64decode(value)) if key == "cover" else clean(value)
    return out


def flac(f):
    out = {}
    f.seek(4)
    last = False
    while not last:
        head = f.read(4)
        if len(head) < 4:
            break
        last, kind, size = head[0] & 0x80, head[0] & 0x7f, int.from_bytes(head[1:], "big")
        if size > TAG_LIMIT or kind not in (0, 4, 6):
            f.seek(size, 1)
            continue
        raw = f.read(size)
        if kind == 0 and len(raw) >= 18:
            bits = int.from_bytes(raw[10:18], "big")
            hz = bits >> 44
            out["seconds"] = (bits & (1 << 36) - 1) / hz if hz else 0
        elif kind == 4:
            out = {**comments(raw), **out}
        elif kind == 6 and "cover" not in out:
            out["cover"] = picture(raw)
    return out


def ogg(f, size):
    """The first pages have the codec's head and the comments; the last page says how long it is."""
    f.seek(0)
    packets, part = [], b""
    while len(packets) < 2 and f.tell() < TAG_LIMIT:
        head = f.read(27)
        if len(head) < 27 or head[:4] != b"OggS":
            break
        for n in f.read(head[26]):
            part += f.read(n)
            if n < 255:
                packets.append(part)
                part = b""
    out, hz, skip = {}, 48000, 0
    if packets and packets[0][:7] == b"\x01vorbis":
        hz = struct.unpack("<I", packets[0][12:16])[0]
    elif packets and packets[0][:8] == b"OpusHead":
        skip = struct.unpack("<H", packets[0][10:12])[0]
    if len(packets) > 1:
        for mark in (b"\x03vorbis", b"OpusTags"):
            if packets[1].startswith(mark):
                out = comments(packets[1][len(mark):])
    f.seek(max(0, size - 65536))
    tail = f.read()
    i = tail.rfind(b"OggS")
    if i >= 0 and len(tail) >= i + 14:
        out["seconds"] = max(0, struct.unpack("<q", tail[i + 6:i + 14])[0] - skip) / (hz or 48000)
    return out


# ------------------------------------------------------------------ one file, all files
def from_name(path):
    """"Artist - Title.mp3", as most downloaded songs are called"""
    name = clean(re.sub(r"_+", " ", os.path.splitext(os.path.basename(path))[0]))
    name = re.sub(r"\s*[\[(](?:\d+|official[^\])]*|[^\])]*(?:\.(?:com|ir|org|net)|kbps)[^\])]*)[\])]\s*", " ", name, flags=re.I).strip() or name
    artist, dash, title = name.partition(" - ")
    return (title.strip() or name, artist.strip()) if dash else (name, "")


def save_cover(raw):
    if not raw or len(raw) > COVER_LIMIT or not raw.startswith((b"\xff\xd8", b"\x89PNG", b"RIFF")):
        return ""
    path = os.path.join(COVERS, hashlib.sha256(raw).hexdigest()[:32])
    if not os.path.exists(path):
        os.makedirs(COVERS, exist_ok=True)
        with open(path + ".new", "wb") as f:
            f.write(raw)
        os.replace(path + ".new", path)
    return path


def tags(path):
    info, end = {}, os.path.splitext(path)[1].lower()
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            mark = f.read(12)
            f.seek(0)
            if mark[:4] == b"fLaC":
                info = flac(f)
            elif mark[:4] == b"OggS":
                info = ogg(f, size)
            elif mark[4:8] == b"ftyp":
                info = mp4(f, size)
            elif end == ".mp3" or mark[:3] == b"ID3":
                info = id3(f)
                info["seconds"] = info.get("seconds") or mp3_seconds(f, size)
    except (OSError, ValueError, IndexError, struct.error, OverflowError):
        pass  # a broken tag: its name is enough
    title, artist = from_name(path)
    number = re.match(r"\d+", info.get("track") or "")
    if info.get("title"):
        title, artist = info["title"], ""  # the name was only a guess
    return {"path": path, "title": title, "artist": info.get("artist") or artist, "album": info.get("album", ""),
            "track": int(number[0]) if number else 0, "seconds": round(info.get("seconds") or 0), "cover": save_cover(info.get("cover"))}


def places():
    out = []
    for name, usual in (("MUSIC", "Music"), ("VIDEOS", "Videos"), ("DOWNLOAD", "Downloads")):
        try:
            path = subprocess.run(["xdg-user-dir", name], capture_output=True, text=True, timeout=5, check=False).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            path = ""
        home = os.path.expanduser("~")
        path = path if path and os.path.realpath(path) != os.path.realpath(home) else os.path.join(home, usual)  # one that is not set is the home folder
        if os.path.isdir(path) and path not in out:
            out.append(path)
    return out


def walk(top):
    """Files of these kinds; links to folders are not followed, hidden folders are left alone."""
    for folder, inside, names in os.walk(top):
        deep = folder[len(top):].count(os.sep)
        inside[:] = [] if deep >= DEEP else sorted(d for d in inside if not d.startswith("."))
        for name in sorted(names):
            end = os.path.splitext(name)[1].lower()
            if not name.startswith(".") and (end in SONGS or end in VIDEOS):
                yield os.path.join(folder, name), end in VIDEOS


def scan():
    try:
        with open(KNOWN, encoding="utf-8") as f:
            old = json.load(f)
        known = old["files"] if old.get("version") == VERSION else {}
    except (OSError, ValueError, KeyError):
        known = {}
    songs, videos, now = [], [], {}
    for top in places():
        for path, video in walk(top):
            if len(now) >= MOST or path in now:
                continue
            try:
                path.encode("utf-8")
                s = os.stat(path)
            except (OSError, UnicodeEncodeError):
                continue
            stamp = [int(s.st_mtime), s.st_size]
            had = known.get(path)
            if had and had["stamp"] == stamp and (not had.get("cover") or os.path.exists(had["cover"])):
                info = had
            elif video:
                info = {"path": path, "title": from_name(path)[0] if " - " not in os.path.basename(path) else clean(os.path.splitext(os.path.basename(path))[0]),
                        "folder": os.path.basename(os.path.dirname(path)), "stamp": stamp}
            else:
                info = {**tags(path), "stamp": stamp}
            now[path] = info
            (videos if video else songs).append(info)
    os.makedirs(DATA, exist_ok=True)
    with open(KNOWN + ".new", "w", encoding="utf-8") as f:
        json.dump({"version": VERSION, "time": int(time.time()), "files": now}, f, ensure_ascii=False)
    os.replace(KNOWN + ".new", KNOWN)
    # covers of songs that are gone
    used = {os.path.basename(s["cover"]) for s in songs if s["cover"]}
    if os.path.isdir(COVERS):
        for name in set(os.listdir(COVERS)) - used:
            if time.time() - os.path.getmtime(os.path.join(COVERS, name)) > 86400:
                os.remove(os.path.join(COVERS, name))
    return {"songs": songs, "videos": videos, "places": places()}


def main():
    if sys.argv[1:] == ["scan"]:
        print(json.dumps(scan(), ensure_ascii=False))
    elif sys.argv[1:2] == ["tags"] and len(sys.argv) > 2:
        print(json.dumps([tags(os.path.abspath(p)) for p in sys.argv[2:]], ensure_ascii=False))
    else:
        sys.exit("Usage: library.py scan | tags FILE…")


if __name__ == "__main__":
    main()
