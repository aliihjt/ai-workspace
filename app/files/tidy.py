#!/usr/bin/env python3
"""Tidy up: a folder for each file in Downloads, and files that are there twice. It only suggests; Settings › Files moves what the person chose.

    tidy.py downloads           JSON: [{path, name, size, to, kind}]
    tidy.py move                reads [{path, to}] from its input, moves them, and keeps a list for undo: {moved, errors}
    tidy.py undo                puts the last moved ones back: {moved, errors}
    tidy.py twice               JSON: {groups: [{size, paths}], waste}, the largest first; the same content, not only the same name"""
import hashlib
import json
import os
import re
import shutil
import sys
import time

HOME = os.path.expanduser("~")
DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local/share"), "aiworkspace")
UNDO = os.path.join(DATA, "tidied.json")
KINDS = [
    ("Pictures", "PICTURES", "", "jpg jpeg png gif webp heic heif bmp tif tiff svg avif raw cr2 nef"),
    ("Videos", "VIDEOS", "", "mp4 mkv avi mov webm m4v flv wmv mpg mpeg 3gp ts srt sub ass"),
    ("Music", "MUSIC", "", "mp3 flac ogg m4a wav aac opus wma mid"),
    ("Documents", "DOCUMENTS", "", "pdf doc docx odt rtf txt md xls xlsx ods csv ppt pptx odp epub djvu mobi pages numbers key"),
    ("Archives", "DOWNLOAD", "Archives", "zip rar 7z tar gz tgz xz bz2 zst"),
    ("Apps and disks", "DOWNLOAD", "Apps", "deb appimage flatpakref run exe msi iso img apk dmg jar rpm snap"),
]
PARTIAL = re.compile(r"\.(part|crdownload|download|opdownload|tmp)$", re.I)
QUIET_S = 10 * 60          # a file that changed a moment ago may still be in use
SMALLEST, MOST = 100_000, 60_000


def user_dir(name):
    try:
        with open(os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "user-dirs.dirs"), encoding="utf-8") as f:
            found = re.search(rf'^XDG_{name}_DIR="(.*)"', f.read(), re.M)
        if found:
            return found[1].replace("$HOME", HOME)
    except OSError:
        pass
    return os.path.join(HOME, {"DOWNLOAD": "Downloads"}.get(name, name.capitalize()))


def downloads():
    folder, out = user_dir("DOWNLOAD"), []
    if os.path.realpath(folder) == os.path.realpath(HOME) or not os.path.isdir(folder):
        return []
    for f in sorted(os.scandir(folder), key=lambda f: f.name.lower()):
        if f.name.startswith(".") or not f.is_file(follow_symlinks=False) or PARTIAL.search(f.name):
            continue
        info = f.stat(follow_symlinks=False)
        if time.time() - max(info.st_mtime, info.st_ctime) < QUIET_S:
            continue
        end = f.name.rsplit(".", 1)[-1].lower() if "." in f.name else ""
        for kind, where, inside, ends in KINDS:
            if end in ends.split():
                to = os.path.join(user_dir(where), inside).rstrip("/")
                if to != folder and os.path.realpath(to) != os.path.realpath(HOME):
                    out.append({"path": f.path, "name": f.name, "size": info.st_size, "to": to, "kind": kind})
                break
    return out


def free_name(folder, name):
    first, dot, end = name.partition(".") if name.endswith((".tar.gz", ".tar.xz", ".tar.bz2")) else name.rpartition(".")
    if not dot or not first:
        first, dot, end = name, "", ""
    path, n = os.path.join(folder, name), 2
    while os.path.lexists(path):
        path, n = os.path.join(folder, f"{first} ({n}){dot}{end}"), n + 1
    return path


def inside_home(path):
    return os.path.isabs(path) and os.path.realpath(os.path.dirname(path)).startswith(os.path.realpath(HOME))


def move(list_):
    moved, errors = [], []
    for item in list_:
        old, folder = item["path"], item["to"]
        try:
            if not inside_home(old) or not inside_home(os.path.join(folder, "x")) and not os.path.isdir(folder):
                raise OSError("not in your home folder")
            os.makedirs(folder, exist_ok=True)
            new = free_name(folder, os.path.basename(old))
            shutil.move(old, new)
            moved.append({"from": old, "path": new})
        except OSError as e:
            errors.append(f"{os.path.basename(old)}: {e.strerror or e}")
    if moved:
        os.makedirs(DATA, exist_ok=True)
        with open(UNDO, "w", encoding="utf-8") as f:
            json.dump(moved, f, ensure_ascii=False)
    return {"moved": len(moved), "errors": errors}


def undo():
    try:
        with open(UNDO, encoding="utf-8") as f:
            list_ = json.load(f)
    except (OSError, ValueError):
        return {"moved": 0, "errors": ["There is nothing to put back."]}
    moved, errors = 0, []
    for item in list_:
        try:
            os.makedirs(os.path.dirname(item["from"]), exist_ok=True)
            shutil.move(item["path"], free_name(os.path.dirname(item["from"]), os.path.basename(item["from"])))
            moved += 1
        except OSError as e:
            errors.append(f"{os.path.basename(item['path'])}: {e.strerror or e}")
    os.unlink(UNDO)
    return {"moved": moved, "errors": errors}


def fingerprint(path, whole):
    h = hashlib.blake2b(digest_size=20)
    with open(path, "rb") as f:
        if not whole:
            h.update(f.read(65536))
            f.seek(max(0, os.fstat(f.fileno()).st_size - 65536))
            h.update(f.read())
        else:
            while part := f.read(1 << 20):
                h.update(part)
    return h.digest()


def twice():
    sizes, seen, count = {}, set(), 0
    for top in dict.fromkeys(user_dir(n) for n in ("DOWNLOAD", "DOCUMENTS", "PICTURES", "VIDEOS", "MUSIC", "DESKTOP")):
        if os.path.realpath(top) == os.path.realpath(HOME):
            continue
        for folder, dirs, files in os.walk(top):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__") and not os.path.ismount(os.path.join(folder, d))]
            if ".git" in os.listdir(folder):    # a project: its files belong where they are
                dirs[:] = []
                continue
            for name in files:
                path = os.path.join(folder, name)
                try:
                    info = os.lstat(path)
                except OSError:
                    continue
                if name.startswith(".") or not os.path.isfile(path) or os.path.islink(path) or info.st_size < SMALLEST or (info.st_dev, info.st_ino) in seen:
                    continue
                seen.add((info.st_dev, info.st_ino))    # two names of one file take no room twice
                sizes.setdefault(info.st_size, []).append(path)
                count += 1
                if count >= MOST:
                    break
    groups = []
    for size, paths in sizes.items():
        parts = [paths] if len(paths) > 1 else []
        for whole in (False, True):
            next_ = []
            for part in parts:
                by = {}
                for path in part:
                    try:
                        by.setdefault(fingerprint(path, whole), []).append(path)
                    except OSError:
                        pass
                next_ += [p for p in by.values() if len(p) > 1]
            parts = next_
        # the first one stays by default: the oldest, and not the one in Downloads
        groups += [{"size": size, "paths": sorted(p, key=lambda x: (x.startswith(user_dir("DOWNLOAD") + "/"), bool(re.search(r"\(\d+\)|copy", os.path.basename(x), re.I)), os.path.getmtime(x)))} for p in parts]
    groups.sort(key=lambda g: -g["size"] * (len(g["paths"]) - 1))
    return {"groups": groups, "waste": sum(g["size"] * (len(g["paths"]) - 1) for g in groups)}


def main():
    what = sys.argv[1] if len(sys.argv) == 2 else ""
    if what == "downloads":
        out = downloads()
    elif what == "move":
        out = move(json.load(sys.stdin))
    elif what == "undo":
        out = undo()
    elif what == "twice":
        out = twice()
    else:
        print(__doc__)
        return 1
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
