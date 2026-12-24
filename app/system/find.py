#!/usr/bin/env python3
"""Files in the home folder for the menu's search:  find.py WORDS  ->  [{"path", "inside"}], best first.

By name with a walk of its own (nothing has to be indexed), then by what is written in them when the system's
index (tracker3) is there. Hidden folders are left out, links are not followed, and it stops after a moment.
"""
import heapq
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse

MOST, SECONDS = 8, 1.6
SKIP = {"node_modules", "__pycache__", "snap", "lost+found"}


def plain(text):
    """Small letters; Arabic ye and kaf like the Persian ones."""
    return text.casefold().replace("ي", "ی").replace("ك", "ک").replace("\u200c", " ")


def by_name(home, words, seconds=SECONDS):
    end, found, todo, n = time.monotonic() + seconds, [], [(0, home)], 0
    while todo and time.monotonic() < end:
        depth, folder = todo.pop(0)  # the nearest folders first
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for e in entries:
            if e.name.startswith(".") or e.name in SKIP:
                continue
            try:
                is_dir = e.is_dir(follow_symlinks=False)
                name = plain(e.name)
                if all(w in name for w in words):
                    age = (time.time() - e.stat(follow_symlinks=False).st_mtime) / 86400
                    score = (name.startswith(words[0])) * 3 + (os.path.splitext(name)[0] == " ".join(words)) * 4 - depth * 0.4 - min(age, 365) / 120
                    n += 1
                    heapq.heappush(found, (score, n, e.path))
                    if len(found) > MOST:
                        heapq.heappop(found)
                if is_dir:
                    todo.append((depth + 1, e.path))
            except OSError:
                continue
    return [path for _, _, path in sorted(found, reverse=True)]


def by_plan(home, groups, types=(), after=0.0, before=0.0, seconds=SECONDS):
    """Files for a plan made from the person's words (quick.py find). groups: each one is a list of words that mean the
    same; types: endings without a dot, "folder" for folders; after, before: when it was last changed (0: any time)."""
    end, found, todo, n = time.monotonic() + seconds, [], [(0, home, "")], 0
    groups = [[plain(w) for w in g] for g in groups]
    while todo and time.monotonic() < end:
        depth, folder, above = todo.pop(0)
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for e in entries:
            if e.name.startswith(".") or e.name in SKIP:
                continue
            try:
                is_dir, name = e.is_dir(follow_symlinks=False), plain(e.name)
                if is_dir:
                    todo.append((depth + 1, e.path, f"{above} {name}"[-300:]))
                ending = "folder" if is_dir else os.path.splitext(name)[1][1:]
                changed = e.stat(follow_symlinks=False).st_mtime
                if (types and ending not in types) or (is_dir and not types) or (after and changed < after) or (before and changed > before):
                    continue
                here = sum(any(w in name for w in g) for g in groups)
                near = sum(any(w in above for w in g) for g in groups if not any(w in name for w in g))
                if groups and not here + near:
                    continue
                n += 1
                score = here * 3 + near * 1.5 - min((time.time() - changed) / 86400, 365) / 300 - depth * 0.1
                heapq.heappush(found, (score, n, e.path))
                if len(found) > MOST:
                    heapq.heappop(found)
            except OSError:
                continue
    return [path for _, _, path in sorted(found, reverse=True)]


def by_text(home, words):
    try:
        out = subprocess.run(["tracker3", "search", "--files", "--disable-snippets", "--disable-color", "--limit", str(MOST), "--", *words],
                             capture_output=True, text=True, timeout=2, check=False).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    paths = [urllib.parse.unquote(u[7:]) for u in re.findall(r"file://\S+", out)]
    return [p for p in paths if p.startswith(home + "/") and "/." not in p[len(home):] and os.path.exists(p)]


def main():
    words = plain(" ".join(sys.argv[1:])).split()
    if not words or len("".join(words)) < 2:
        print("[]")
        return
    home = os.path.expanduser("~")
    names = by_name(home, words)
    inside = [p for p in by_text(home, words) if p not in names][:4]
    print(json.dumps([{"path": p, "inside": False} for p in names] + [{"path": p, "inside": True} for p in inside], ensure_ascii=False))


if __name__ == "__main__":
    main()
