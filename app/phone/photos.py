#!/usr/bin/env python3
"""New photos and videos of an iPhone on the cable › ~/Pictures/iPhone/2026-12/. Only copies: nothing on the phone changes.

    photos.py run [--from FOLDER]     JSON lines: {"say"}, {"done", "of"}, at the end {"end": true, "new", "folder", "error"?}

The iPhone comes as a camera or a file system through GNOME's own gvfs. What came once is remembered in $DATA/phone/photos.json,
so a picture that was deleted here does not come back."""
import json
import os
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
KNOWN = os.path.join(DATA, "phone", "photos.json")
KINDS = {".jpg", ".jpeg", ".heic", ".heif", ".png", ".gif", ".webp", ".dng", ".tif", ".tiff", ".mov", ".mp4", ".m4v", ".3gp"}
ASKS = "standard::name,standard::type,standard::size,time::modified"
SPARE = 500 * 1000 * 1000                     # what stays free on this PC


def say(**what):
    print(json.dumps(what, ensure_ascii=False), flush=True)


def safe(name):
    name = os.path.basename(name.replace("\0", "")).lstrip(".")
    return name[:200] or "photo"


def found(folder, depth=0):
    """Every picture and video under a folder: (file, name, size, time)."""
    try:
        for info in folder.enumerate_children(ASKS, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, None):
            child, name = folder.get_child(info.get_name()), info.get_name()
            if info.get_file_type() == Gio.FileType.DIRECTORY:
                if depth < 4 and not name.startswith("."):
                    yield from found(child, depth + 1)
            elif info.get_file_type() == Gio.FileType.REGULAR and os.path.splitext(name)[1].lower() in KINDS:
                yield child, safe(name), info.get_size(), info.get_attribute_uint64("time::modified")
    except GLib.Error as e:
        if depth == 0:
            raise
        print(e.message, file=sys.stderr)


def pictures(root):
    """The camera's folder, wherever it is on this kind of connection."""
    todo = [(root, 0)]
    while todo:
        folder, depth = todo.pop(0)
        if folder.get_child("DCIM").query_exists(None):
            return folder.get_child("DCIM")
        if depth < 2:
            try:
                todo += [(folder.get_child(i.get_name()), depth + 1) for i in folder.enumerate_children(ASKS, Gio.FileQueryInfoFlags.NONE, None)
                         if i.get_file_type() == Gio.FileType.DIRECTORY]
            except GLib.Error:
                pass
    return None


def roots():
    """The iPhone's connections, the camera one first; it is opened when it is not yet."""
    monitor, loop = Gio.VolumeMonitor.get(), GLib.MainLoop()
    for volume in monitor.get_volumes():
        root = volume.get_activation_root()
        uri = root.get_uri() if root else ""
        if uri.startswith(("gphoto2:", "afc:")) and "iphone" in (volume.get_name() + uri).lower() and not volume.get_mount():
            volume.mount(Gio.MountMountFlags.NONE, None, None, lambda *_: loop.quit())
            GLib.timeout_add_seconds(20, loop.quit)
            loop.run()
    uris = {}
    for mount in monitor.get_mounts():
        uri = mount.get_root().get_uri()
        if uri.startswith(("gphoto2:", "afc:")) and "iphone" in (mount.get_name() + uri).lower():
            uris[uri] = mount.get_root()
    return [uris[u] for u in sorted(uris, key=lambda u: not u.startswith("gphoto2:"))]


def bring(folder, target):
    try:
        with open(KNOWN, encoding="utf-8") as f:
            known = set(json.load(f))
    except (OSError, ValueError):
        known = set()
    everything = list(found(folder))
    new = [(f, name, size, at) for f, name, size, at in everything if f"{name}|{size}|{at}" not in known]
    say(say="Looking for new ones…" if not new else f"{len(new)} new", done=0, of=len(new))
    came, error = 0, ""

    def remember():
        os.makedirs(os.path.dirname(KNOWN), mode=0o700, exist_ok=True)
        with open(KNOWN + ".new", "w", encoding="utf-8") as f:
            json.dump(sorted(known), f)
        os.replace(KNOWN + ".new", KNOWN)
    for file, name, size, at in new:
        month = os.path.join(target, time.strftime("%Y-%m", time.localtime(at or time.time())))
        os.makedirs(month, exist_ok=True)
        space = os.statvfs(month)
        if space.f_bavail * space.f_frsize < size + SPARE:
            error = "This PC is almost full, so the rest stayed on the iPhone."
            break
        stem, end = os.path.splitext(name)
        path, n = os.path.join(month, name), 2
        while os.path.lexists(path) and os.path.getsize(path) != size:
            path, n = os.path.join(month, f"{stem} ({n}){end}"), n + 1
        if not os.path.lexists(path):
            part = path + ".part"
            try:
                file.copy(Gio.File.new_for_path(part), Gio.FileCopyFlags.OVERWRITE | Gio.FileCopyFlags.TARGET_DEFAULT_PERMS, None, None, None)
                if size and os.path.getsize(part) != size:
                    raise OSError("cut off")
                os.utime(part, (at or time.time(),) * 2)
                os.replace(part, path)
            except (GLib.Error, OSError) as e:
                print(e, file=sys.stderr)
                if os.path.exists(part):
                    os.remove(part)
                if not folder.query_exists(None):
                    error = "The iPhone went away. Plug it in and start again: it goes on from here."
                    break
                error = "Some did not come. Start again to try those."
                continue
            came += 1
        known.add(f"{name}|{size}|{at}")
        if came % 20 == 0:
            remember()
        say(done=came, of=len(new))
    remember()
    say(end=True, new=came, folder=target, **({"error": error} if error else {}))
    return 0


def main():
    if sys.argv[1:2] != ["run"]:
        print(__doc__)
        return 1
    pictures_folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) or os.path.expanduser("~/Pictures")
    target = os.path.join(pictures_folder, "iPhone")
    if sys.argv[2:3] == ["--from"]:
        places = [Gio.File.new_for_path(sys.argv[3])]
    else:
        say(say="Looking for the iPhone…")
        places = roots()
    if not places:
        say(end=True, new=0, error="No iPhone on the cable. Plug it in, unlock it, and tap Trust on it.")
        return 1
    for root in places:
        folder = pictures(root)
        if folder:
            try:
                return bring(folder, target)
            except GLib.Error as e:
                print(e.message, file=sys.stderr)
    say(end=True, new=0, error="The iPhone does not show its photos. Unlock it, tap Trust or Allow on it, and try again.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
