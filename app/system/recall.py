#!/usr/bin/env python3
"""Screen memory: what was on the screen, as words with a small picture, only on this PC and only while it is on (off at first).

    recall.py add               reads {app, title, id, path} (a picture of the window in front), reads its words, keeps them
    recall.py find [WORDS]      JSON: [{id, time, app, title, bit, picture}], the newest first
    recall.py state             JSON: {count, since, bytes}
    recall.py forget MINUTES|all|ID N
"""
import json
import os
import re
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

HOME = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "recall")
KEEP_DAYS, WIDE, SHOW = 14, 900, 60


def clean(text):
    return text.replace("ي", "ی").replace("ك", "ک").replace("\u200c", " ")


def database():
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    os.chmod(HOME, 0o700)
    db = sqlite3.connect(os.path.join(HOME, "words.db"), timeout=20)
    db.execute("PRAGMA secure_delete = ON")     # what is forgotten is overwritten, not only marked
    db.execute("CREATE TABLE IF NOT EXISTS seen (id INTEGER PRIMARY KEY, time INTEGER, app TEXT, title TEXT, words TEXT)")
    db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(title, body, content='')")
    os.chmod(os.path.join(HOME, "words.db"), 0o600)
    return db


def drop(db, where, args=()):
    gone = db.execute(f"SELECT id, title, words FROM seen WHERE {where}", args).fetchall()
    for number, title, words in gone:
        db.execute("INSERT INTO search(search, rowid, title, body) VALUES ('delete', ?, ?, ?)", (number, clean(title), clean(words)))
        db.execute("DELETE FROM seen WHERE id = ?", (number,))
        try:
            os.unlink(picture(number))
        except OSError:
            pass
    if gone:    # the index keeps deleted words until its parts are put together again
        db.execute("INSERT INTO search(search) VALUES ('optimize')")
    db.commit()


def picture(number):
    return os.path.join(HOME, f"{number}.jpg")


def add(what, read=None):
    path = what["path"]
    try:
        if read is None:
            import ocr
            os.nice(19)
            read = lambda p: ocr.read(p, *ocr.command(), quick=True)
        words = read(path).strip()[:20_000]
        db = database()
        drop(db, "time < ?", (time.time() - KEEP_DAYS * 86400,))
        last = db.execute("SELECT id, title, words FROM seen ORDER BY id DESC LIMIT 1").fetchone()
        now = set(re.findall(r"\w{3,}", words))
        if last and last[1] == what["title"]:   # nearly the same as a moment ago: the newer one stays
            before = set(re.findall(r"\w{3,}", last[2]))
            if len(now & before) >= 0.8 * max(1, len(now | before)):
                drop(db, "id = ?", (last[0],))
        if not words and not what["title"]:
            return
        number = db.execute("INSERT INTO seen(time, app, title, words) VALUES (?, ?, ?, ?)", (int(time.time()), what["app"], what["title"], words)).lastrowid
        db.execute("INSERT INTO search(rowid, title, body) VALUES (?, ?, ?)", (number, clean(what["title"]), clean(words)))
        small(path, picture(number))
        db.commit()
    finally:
        os.unlink(path)


def small(path, out):
    import gi
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import GdkPixbuf
    p = GdkPixbuf.Pixbuf.new_from_file(path)
    if p.get_width() > WIDE:
        p = p.scale_simple(WIDE, max(1, round(p.get_height() * WIDE / p.get_width())), GdkPixbuf.InterpType.BILINEAR)
    if p.get_has_alpha():
        p = p.composite_color_simple(p.get_width(), p.get_height(), GdkPixbuf.InterpType.NEAREST, 255, 8, 0x202020, 0x202020)
    fd = os.open(out, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(p.save_to_bufferv("jpeg", ["quality"], ["62"])[1])


def find(text):
    db = database()
    wanted = re.findall(r"\w+", clean(text))
    if wanted:
        ask = lambda join: db.execute("SELECT seen.id, time, app, seen.title, seen.words FROM search JOIN seen ON seen.id = search.rowid WHERE search MATCH ? ORDER BY time DESC LIMIT ?",
                                      (join.join(f'"{w}"*' for w in wanted), SHOW)).fetchall()
        rows = ask(" ") or ask(" OR ")
    else:
        rows = db.execute("SELECT id, time, app, title, words FROM seen ORDER BY time DESC LIMIT ?", (SHOW,)).fetchall()
    out = []
    for number, when, app, title, words in rows:
        flat = re.sub(r"\s+", " ", words)
        at = min((i for i in (clean(flat).lower().find(w.lower()) for w in wanted) if i >= 0), default=0)
        out.append({"id": number, "time": when, "app": app, "title": title, "bit": flat[max(0, at - 50):at + 110].strip(), "picture": picture(number)})
    return out


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else ""), sys.argv[2:]
    if what == "add":
        add(json.load(sys.stdin))
    elif what == "find":
        print(json.dumps(find(" ".join(rest)), ensure_ascii=False))
    elif what == "state":
        db = database()
        count, since = db.execute("SELECT count(*), min(time) FROM seen").fetchone()
        print(json.dumps({"count": count, "since": since, "bytes": sum(f.stat().st_size for f in os.scandir(HOME))}))
    elif what == "forget" and rest:
        db = database()
        if rest[0] == "all":
            drop(db, "1")
            db.execute("VACUUM")
        elif rest[0] == "ID":
            drop(db, "id = ?", (int(rest[1]),))
        else:
            drop(db, "time > ?", (time.time() - int(rest[0]) * 60,))
        print("{}")
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
