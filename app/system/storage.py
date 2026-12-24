#!/usr/bin/env python3
"""What fills this PC, and clearing what is safe to clear (AI Home › This PC › Storage).

  aiw storage                 what takes the room, in words
  aiw storage --json          the same for AI Home
  aiw storage clean ID...     clears some of: trash thumbnails browsers downloads tools
Only this person's own files: nothing of the system, no password. "downloads" and big files go to the Trash;
the others are copies that apps make again. Python's standard library only.
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import time

HOME = os.path.expanduser("~")
CACHE = os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache")
SHARE = os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local", "share")
MB = 1024 ** 2
BIG = 200 * MB
OLD_DAYS = 90
SCAN_S = 40  # a very full disk: show what was found until then

BROWSERS = {  # the program's name while it runs → its caches
    "firefox": [f"{CACHE}/mozilla"], "brave": [f"{CACHE}/BraveSoftware"], "chrome": [f"{CACHE}/google-chrome"],
    "chromium": [f"{CACHE}/chromium"], "msedge": [f"{CACHE}/microsoft-edge"]}
TOOLS = [f"{CACHE}/pip", f"{CACHE}/yarn", f"{CACHE}/go-build", f"{CACHE}/uv", f"{HOME}/.npm/_cacache"]


def user_dir(name):
    try:
        out = subprocess.run(["xdg-user-dir", name], capture_output=True, text=True, timeout=5).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        out = ""
    return out if out and out != HOME else os.path.join(HOME, name.title() + ("s" if name == "DOWNLOAD" else ""))


def size_of(path, deadline=None, big=None):
    """Bytes on the disk under path; links are not followed and other disks not entered."""
    try:
        top = os.lstat(path)
    except OSError:
        return 0
    if not stat.S_ISDIR(top.st_mode):
        return top.st_blocks * 512
    total, todo = 0, [path]
    while todo and (deadline is None or time.monotonic() < deadline):
        try:
            with os.scandir(todo.pop()) as entries:
                for e in entries:
                    try:
                        s = e.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if stat.S_ISDIR(s.st_mode):
                        if s.st_dev == top.st_dev:
                            todo.append(e.path)
                        continue
                    total += s.st_blocks * 512
                    if big is not None and stat.S_ISREG(s.st_mode) and s.st_size >= BIG:
                        big.append({"path": e.path, "bytes": s.st_blocks * 512, "time": int(s.st_mtime)})
        except OSError:
            continue
    return total


def running():
    names = set()
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{pid}/comm", encoding="utf-8", errors="replace") as f:
                names.add(f.read().strip().lower())
        except OSError:
            continue
    return names


def old_downloads():
    """What was put in Downloads more than 90 days ago and not changed since."""
    limit = time.time() - OLD_DAYS * 86400
    try:
        with os.scandir(user_dir("DOWNLOAD")) as entries:
            return [e.path for e in entries if not e.name.startswith(".")
                    and max(e.stat(follow_symlinks=False).st_mtime, e.stat(follow_symlinks=False).st_ctime) < limit]
    except OSError:
        return []


def browser_dirs():
    """(caches that can go, are some in use now)"""
    names = running()
    free, busy = [], False
    for program, dirs in BROWSERS.items():
        there = [d for d in dirs if os.path.isdir(d)]
        if there and any(program in n for n in names):
            busy = True
        else:
            free += there
    return free, busy


def cleanable():
    browsers, busy = browser_dirs()
    rows = [
        ("trash", "Trash", "Files you deleted. They are gone for good.", [f"{SHARE}/Trash"]),
        ("thumbnails", "Small pictures of files", "Files makes them again when it needs them", [f"{CACHE}/thumbnails"]),
        ("browsers", "Browser copies of web pages",
         "Pages load a little slower once; you stay signed in" + (". Close the open browser to clear it too" if busy else ""), browsers),
        ("downloads", f"Downloads older than {OLD_DAYS} days", "They go to the Trash, so you can still take them back", old_downloads()),
        ("tools", "Copies kept by developer tools", "pip, npm and others download them again", TOOLS),
    ]
    out = [{"id": i, "title": t, "about": a, "bytes": sum(size_of(p) for p in paths), "paths": paths} for i, t, a, paths in rows]
    return [r for r in out if r["bytes"] >= MB]


def scan():
    deadline = time.monotonic() + SCAN_S
    disk = shutil.disk_usage(HOME)
    big, folders, hidden = [], [], 0
    with os.scandir(HOME) as entries:
        for e in sorted(entries, key=lambda x: x.name):
            if e.is_symlink():
                continue
            if e.name.startswith("."):
                hidden += size_of(e.path, deadline)
            elif e.is_dir(follow_symlinks=False):
                folders.append([e.name, size_of(e.path, deadline, big)])
            else:
                size = size_of(e.path)
                if size >= BIG:
                    big.append({"path": e.path, "bytes": size, "time": int(e.stat().st_mtime)})
    folders.append(["Apps’ own files (hidden)", hidden])
    return {"disk": [disk.used, disk.used + disk.free], "folders": [f for f in sorted(folders, key=lambda f: -f[1]) if f[1] >= MB][:8],
            "clean": [{k: v for k, v in r.items() if k != "paths"} for r in cleanable()],
            "big": sorted(big, key=lambda b: -b["bytes"])[:12], "partial": time.monotonic() >= deadline}


def empty(path):
    """Deletes what is inside a folder; a folder that is only a link to another place is left alone."""
    if os.path.islink(path) or not os.path.isdir(path):
        return
    for name in os.listdir(path):
        p = os.path.join(path, name)
        if os.path.isdir(p) and not os.path.islink(p):
            shutil.rmtree(p, ignore_errors=True)
        else:
            try:
                os.unlink(p)
            except OSError:
                pass


def clean(ids):
    freed = 0
    for row in cleanable():
        if row["id"] not in ids:
            continue
        if row["id"] == "downloads":
            for path in row["paths"]:
                subprocess.run(["gio", "trash", "--", path], check=False, stderr=subprocess.DEVNULL)
        elif row["id"] == "trash":
            for part in ("files", "info", "expunged"):
                empty(os.path.join(row["paths"][0], part))
            freed += row["bytes"]
        else:
            for path in row["paths"]:
                empty(path)
            freed += row["bytes"]
    return freed


def words(size):
    return f"{size / 1024 ** 3:.1f} GB" if size >= 1024 ** 3 else f"{size / MB:.0f} MB"


def main(argv):
    if argv and argv[0] == "clean":
        known = {"trash", "thumbnails", "browsers", "downloads", "tools"}
        if not argv[1:] or not set(argv[1:]) <= known:
            print("Usage: aiw storage clean " + "|".join(sorted(known)))
            return 1
        print(f"Freed {words(clean(set(argv[1:])))}")
        return 0
    found = scan()
    if "--json" in argv:
        print(json.dumps(found))
        return 0
    print(f"Disk: {words(found['disk'][0])} of {words(found['disk'][1])} used")
    for title, rows in (("Folders", [[n, b, ""] for n, b in found["folders"]]),
                        ("Can be cleared (aiw storage clean ID)", [[r["title"], r["bytes"], r["id"]] for r in found["clean"]]),
                        ("Big files", [[b["path"].replace(HOME, "~"), b["bytes"], ""] for b in found["big"]])):
        print(f"\n{title}")
        for name, size, note in rows or [["nothing", 0, ""]]:
            print(f"  {words(size):>9}  {name}{'   [' + note + ']' if note else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
