#!/usr/bin/env python3
"""The people of the system's own Contacts app, as vCards on the way out (only read; Mail's "Bring them here")."""
import glob
import os
import sqlite3
import sys
import urllib.parse

ROOT = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "evolution", "addressbook")
CACHE = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache"), "evolution", "addressbook")


def cards(path):
    """The place of the cards has other names in other versions: look for the columns that hold some."""
    out = []
    try:
        db = sqlite3.connect(f"file:{urllib.parse.quote(path)}?mode=ro", uri=True, timeout=3)
        for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
            quoted = '"' + table.replace('"', '""') + '"'
            for col in [c[1] for c in db.execute(f"PRAGMA table_info({quoted})")]:
                if col.lower() in ("vcard", "ecacheobj"):
                    out += [str(v) for (v,) in db.execute(f'SELECT "{col}" FROM {quoted}') if v and "BEGIN:VCARD" in str(v)]
        db.close()
    except sqlite3.Error:
        pass
    return out


def main():
    for root in (ROOT, CACHE):
        for path in sorted(glob.glob(os.path.join(root, "**", "*.db"), recursive=True)):
            for card in cards(path):
                sys.stdout.write(card.strip() + "\r\n")


if __name__ == "__main__":
    main()
