#!/usr/bin/env python3
"""Our own apps in the place of Zorin's (Settings › 4lii's Taste › Our own apps):

    ownapps.py on      Zorin's apps that ours replace leave the app menu, and files open in ours
    ownapps.py off     all as it was
    ownapps.py state   JSON

Nothing is removed (that would need the password): a copy of the app's entry in the person's own folder says NoDisplay, and only
copies with our mark are ever taken away. What opened a kind of file before is kept in $DATA/ownapps.json. The browsers go only when
our Browser is there, as it is fetched at its first start."""
import json
import os
import re
import subprocess
import sys

SHARE = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
DATA = os.path.join(SHARE, "aiworkspace")
APPS = os.path.join(SHARE, "applications")
KEPT = os.path.join(DATA, "ownapps.json")
MARK = "X-4lii-Own=hidden"
CHROMIUM = "io.github.ungoogled_software.ungoogled_chromium"
OURS = {  # ours: Zorin's
    "photos": ["org.gnome.eog", "org.gnome.Loupe", "org.gnome.Shotwell", "shotwell"],
    "documents": ["org.gnome.Evince", "org.gnome.Papers"],
    "notes": ["org.gnome.TextEditor", "org.gnome.gedit"],
    "calculator": ["org.gnome.Calculator"],
    "clock": ["org.gnome.clocks"],
    "camera": ["org.gnome.Snapshot", "org.gnome.Cheese", "org.gnome.SoundRecorder"],
    "player": ["org.gnome.Rhythmbox3", "rhythmbox", "org.gnome.Totem"],
    "mail": ["org.gnome.Evolution", "org.gnome.Contacts"],
    "settings": ["org.gnome.Calendar", "org.gnome.Weather", "org.gnome.Characters", "org.gnome.baobab", "org.gnome.SystemMonitor", "gnome-system-monitor", "webapp-manager"],
    "browser": ["brave-origin", "com.brave.Origin", "brave-browser", "com.brave.Browser", "firefox", "firefox_firefox", "org.mozilla.firefox"],
}
ENTRY = {"browser": CHROMIUM, "settings": "aiworkspace-home"}


def folders():
    return [os.path.join(d, "applications") for d in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if d and os.path.realpath(d) != os.path.realpath(SHARE)] \
        + ["/var/lib/flatpak/exports/share/applications", "/var/lib/snapd/desktop/applications"]


def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return ""


def ours(name):
    """Is our app there to take the place?"""
    if name == "browser":
        return os.path.isdir(os.path.expanduser(f"~/.local/share/flatpak/app/{CHROMIUM}")) or os.path.isdir(f"/var/lib/flatpak/app/{CHROMIUM}")
    return os.path.exists(os.path.join(APPS, f"{ENTRY.get(name, 'aiworkspace-' + name)}.desktop"))


def hide(id_):
    mine = os.path.join(APPS, f"{id_}.desktop")
    if os.path.lexists(mine):
        return MARK in read(mine)  # the person's own entry stays as it is
    text = next(filter(None, (read(os.path.join(d, f"{id_}.desktop")) for d in folders())), "")
    if "[Desktop Entry]" not in text:
        return False
    text = re.sub(r"^NoDisplay=.*\n?", "", text, flags=re.M).replace("[Desktop Entry]", f"[Desktop Entry]\nNoDisplay=true\n{MARK}", 1)
    with open(mine, "w", encoding="utf-8") as f:
        f.write(text)
    return True


def show(id_):
    mine = os.path.join(APPS, f"{id_}.desktop")
    if MARK in read(mine):
        os.unlink(mine)


def mime(*args):
    try:
        return subprocess.run(["xdg-mime", *args], capture_output=True, text=True, timeout=20, check=False).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def kinds(name):
    got = re.search(r"^MimeType=(.+)$", read(os.path.join(APPS, f"{ENTRY.get(name, 'aiworkspace-' + name)}.desktop")), re.M)
    return [k for k in got[1].split(";") if k] if got else []


def favourites(swap):
    """The dock: Zorin's app out, ours in at its place"""
    try:
        now = subprocess.run(["gsettings", "get", "org.gnome.shell", "favorite-apps"], capture_output=True, text=True, timeout=10, check=False).stdout
        have = re.findall(r"'([^']+)'", now)
        want = list(dict.fromkeys(swap.get(a, a) for a in have))
        if want != have:
            subprocess.run(["gsettings", "set", "org.gnome.shell", "favorite-apps", "[" + ", ".join(f"'{a}'" for a in want) + "]"], timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired):
        pass


def load():
    try:
        with open(KEPT, encoding="utf-8") as f:
            got = json.load(f)
        return {"opened": dict(got["opened"]), "dock": dict(got["dock"])}
    except (OSError, ValueError, KeyError, TypeError):
        return {"opened": {}, "dock": {}}


def on():
    kept, swap, gone = load(), {}, {}
    for name, theirs in OURS.items():
        if not ours(name):
            continue
        entry = f"{ENTRY.get(name, 'aiworkspace-' + name)}.desktop"
        for id_ in theirs:
            if hide(id_) and name != "settings":
                swap[f"{id_}.desktop"] = entry
            elif name != "settings" and not os.path.lexists(os.path.join(APPS, f"{id_}.desktop")) and not any(os.path.exists(os.path.join(d, f"{id_}.desktop")) for d in folders()):
                gone[f"{id_}.desktop"] = entry  # not installed (our ISO leaves them out), but the dock of a new person still names it
        for kind in kinds(name):
            if kind in kept["opened"]:
                continue  # done once: what the person chooses later stays
            before = mime("query", "default", kind)
            kept["opened"][kind] = before
            if before != entry:
                mime("default", entry, kind)
    favourites({**gone, **swap})
    kept["dock"].update({new: old for old, new in swap.items()})
    os.makedirs(DATA, exist_ok=True)
    with open(KEPT, "w", encoding="utf-8") as f:
        json.dump(kept, f, indent=1)


def off():
    kept = load()
    mine = {f"{ENTRY.get(n, 'aiworkspace-' + n)}.desktop" for n in OURS}
    for theirs in OURS.values():
        for id_ in theirs:
            show(id_)
    for kind, before in kept["opened"].items():
        now = mime("query", "default", kind)
        if now not in mine:
            continue  # chosen by the person since then
        if not before or before in mine:  # nothing was chosen before: Zorin's app for it
            theirs = OURS[next(n for n in OURS if f"{ENTRY.get(n, 'aiworkspace-' + n)}.desktop" == now)]
            before = next((f"{i}.desktop" for i in theirs if any(kind in read(os.path.join(d, f"{i}.desktop")) for d in folders())), "")
        if before:
            mime("default", before, kind)
    favourites({new: old for new, old in kept["dock"].items()})
    if os.path.exists(KEPT):
        os.unlink(KEPT)


def main():
    what = sys.argv[1] if len(sys.argv) == 2 else ""
    if what in ("on", "off"):
        {"on": on, "off": off}[what]()
        try:
            subprocess.run(["update-desktop-database", APPS], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60, check=False)
        except (OSError, subprocess.TimeoutExpired):
            pass  # only a list that makes looking up faster
    elif what == "state":
        print(json.dumps({"on": os.path.exists(KEPT), "hidden": [i for ids in OURS.values() for i in ids if MARK in read(os.path.join(APPS, f"{i}.desktop"))]}))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
