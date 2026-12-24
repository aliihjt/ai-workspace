#!/usr/bin/env python3
"""Cloud files in Files:  cloud.py list | add TYPE (JSON of the sign-in on stdin) | remove NAME | mount NAME | setup

Each cloud is a folder in ~/Cloud. rclone (its own release, checked, for this user only) shows it: files are fetched when they are
opened. A systemd user service per cloud keeps it there after a restart. Sign-ins stay on this PC, in a file only the owner can read.
"""
import configparser
import hashlib
import io
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile

HOME = os.path.expanduser("~")
DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local/share"), "aiworkspace", "cloud")
CONFIG = os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config")
UNITS = os.path.join(CONFIG, "systemd", "user")
RCLONE = os.path.join(DATA, "rclone")
CONF = os.path.join(DATA, "rclone.conf")
CACHE = os.path.join(DATA, "cache")
FOLDER = os.path.join(HOME, "Cloud")
VERSION = "1.76.1"
SHA256 = "76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31"
ZIP = f"rclone-v{VERSION}-linux-amd64.zip"
FROM = (f"https://github.com/rclone/rclone/releases/download/v{VERSION}/{ZIP}", f"https://downloads.rclone.org/v{VERSION}/{ZIP}")
# type: (name, how to sign in, rclone's own options)
KINDS = {
    "onedrive": ("OneDrive", "web", {}),
    "drive": ("Google Drive", "web", {"scope": "drive"}),
    "dropbox": ("Dropbox", "web", {}),
    "pcloud": ("pCloud", "web", {}),
    "mega": ("MEGA", "password", {}),
    "webdav": ("Nextcloud", "address", {"vendor": "nextcloud"}),
}
SIGN_IN_S = 300


def run(cmd, timeout=30, data=None):
    try:
        done = subprocess.run(cmd, input=data, capture_output=True, text=True, timeout=timeout, check=False)
        return done.returncode, done.stdout.strip(), done.stderr.strip()
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    except OSError as e:
        return 127, "", str(e)


def rclone(*args, timeout=30, data=None):
    return run([RCLONE, "--config", CONF, *args], timeout, data)


def setup():
    """Gets rclone the first time."""
    if os.access(RCLONE, os.X_OK):
        return ""
    if platform.machine() != "x86_64":
        return "This needs a 64-bit Intel or AMD processor."
    if not shutil.which("fusermount3") and not shutil.which("fusermount"):
        return "This system can’t show clouds as folders (FUSE is missing)."
    os.makedirs(DATA, mode=0o700, exist_ok=True)
    for url in FROM:
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                data = r.read(100_000_000)
        except OSError:
            continue
        if hashlib.sha256(data).hexdigest() != SHA256:
            continue
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            program = z.read(next(n for n in z.namelist() if n.endswith("/rclone")))
        fd, tmp = tempfile.mkstemp(dir=DATA)
        with os.fdopen(fd, "wb") as f:
            f.write(program)
        os.chmod(tmp, 0o755)
        os.replace(tmp, RCLONE)
        return ""
    return "The cloud helper could not be downloaded. Check the internet and try again."


# ------------------------------------------------------------------ what there is
def config():
    c = configparser.RawConfigParser(strict=False)
    c.optionxform = str
    try:
        c.read(CONF, encoding="utf-8")
    except configparser.Error:
        pass
    return c


def write(c):
    os.makedirs(DATA, mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=DATA)  # 0600
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        c.write(f)
    os.replace(tmp, CONF)


def unit(name):
    return "aiw-cloud-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") + ".service"


def listed():
    c = config()
    out = []
    for name in c.sections():
        kind = c[name].get("type", "")
        path = os.path.join(FOLDER, name)
        out.append({"name": name, "type": kind, "kind": KINDS.get(kind, (kind,))[0], "folder": path, "on": os.path.ismount(path)})
    return out


def bookmark(name, on):
    """In the side bar of Files."""
    path = os.path.join(CONFIG, "gtk-3.0", "bookmarks")
    line = f"file://{urllib.parse.quote(os.path.join(FOLDER, name))} {name}"
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        lines = []
    new = [x for x in lines if x != line] + ([line] if on else [])
    if new != lines:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write("".join(x + "\n" for x in new))


# ------------------------------------------------------------------ its folder
def mount_command(name):
    return [RCLONE, "--config", CONF, "mount", f"{name}:", os.path.join(FOLDER, name), "--vfs-cache-mode", "full", "--vfs-cache-max-size", "5G",
            "--cache-dir", CACHE, "--dir-cache-time", "5m", "--volname", name]


def mount(name):
    folder = os.path.join(FOLDER, name)
    os.makedirs(folder, exist_ok=True)
    os.makedirs(UNITS, exist_ok=True)
    quote = lambda s: '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%") + '"'
    fuse = shutil.which("fusermount3") or shutil.which("fusermount")
    with open(os.path.join(UNITS, unit(name)), "w", encoding="utf-8") as f:
        f.write(f"[Unit]\nDescription=4lii OS: {name} in Files\n\n[Service]\nType=notify\n"
                f"ExecStartPre=-{fuse} -uz {quote(folder)}\nExecStart={' '.join(quote(a) for a in mount_command(name))}\n"
                f"ExecStop=-{fuse} -u {quote(folder)}\nRestart=on-failure\nRestartSec=30\n\n[Install]\nWantedBy=default.target\n")
    run(["systemctl", "--user", "daemon-reload"])
    code, _, error = run(["systemctl", "--user", "enable", "--now", unit(name)], 40)
    if code:
        return error or "It could not be shown in Files."
    bookmark(name, True)
    return ""


def words(error):
    """rclone's last line, for people."""
    low = error.lower()
    if "401" in low or "unauthorized" in low or "incorrect password" in low or "couldn't login" in low or "object (typically, node or user) not found" in low:
        return "The name or the password is not right."
    if "no such host" in low or "timeout" in low or "timed out" in low or "connection refused" in low or "unreachable" in low:
        return "It can’t be reached from here. Check the internet and the address."
    return "It did not work: " + re.sub(r"^\S+ \S+ \w+ *: *", "", (error.splitlines() or ["no answer"])[-1])[:200]


def forget(name):
    c = config()
    c.remove_section(name)
    write(c)


def add(kind, sign):
    if kind not in KINDS:
        return {"error": "That cloud is not known."}
    error = setup()
    if error:
        return {"error": error}
    title, how, options = KINDS[kind]
    names, name, n = set(config().sections()), title, 2
    while name in names or os.path.exists(os.path.join(FOLDER, name)):
        name, n = f"{title} {n}", n + 1
    if how == "web":  # the browser opens; the sign-in happens at the cloud's own page
        code, _, error = rclone("config", "create", name, kind, *[x for o in options.items() for x in o], timeout=SIGN_IN_S)
        if code or "token" not in dict(config()[name] if config().has_section(name) else {}):
            forget(name)
            return {"error": "Nobody signed in, so nothing was added." if code == 124 else words(error)}
    else:
        user, password, address = (str(sign.get(k, "")).strip() for k in ("user", "password", "address"))
        if not user or not password:
            return {"error": "Fill in the name and the password."}
        code, hidden, _ = rclone("obscure", "-", data=password)
        if code or not hidden:
            return {"error": "The password could not be saved."}
        section = {"type": kind, **options, "user": user, "pass": hidden}
        if how == "address":
            if "://" not in address:
                address = "https://" + address
            u = urllib.parse.urlsplit(address)
            local = u.hostname in ("localhost", "127.0.0.1") or re.match(r"(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.", u.hostname or "")
            if not u.hostname or u.scheme not in ("http", "https") or re.search(r"\s", address):
                return {"error": "That is not a web address."}
            if u.scheme == "http" and not local:
                return {"error": "The address must begin with https, or your password could be read on the way."}
            # Nextcloud's own address is enough
            if re.search(r"/(dav|webdav)", u.path) and "remote.php" not in u.path:
                section["vendor"] = "other"
            section["url"] = address if re.search(r"/(remote\.php|dav|webdav)", u.path) else f"{address.rstrip('/')}/remote.php/dav/files/{urllib.parse.quote(user)}"
        if any("\n" in v or "\r" in v for v in section.values()):
            return {"error": "That can’t be used."}
        c = config()
        c[name] = section
        write(c)
    code, _, error = rclone("lsd", f"{name}:", "--contimeout", "15s", "--timeout", "20s", "--retries", "1", "--low-level-retries", "2", timeout=60)
    if code:
        forget(name)
        return {"error": words(error)}
    error = mount(name)
    if error:
        take_away(name)
        return {"error": "Signed in, but " + error}
    return {"name": name, "folder": os.path.join(FOLDER, name)}


def unsent(name):
    """Files that are still on their way to the cloud."""
    meta = os.path.join(CACHE, "vfsMeta", name)
    for folder, _, files in os.walk(meta):
        for file in files:
            try:
                with open(os.path.join(folder, file), encoding="utf-8") as f:
                    if json.load(f).get("Dirty"):
                        return True
            except (OSError, ValueError):
                pass
    return False


def take_away(name):
    run(["systemctl", "--user", "disable", "--now", unit(name)], 60)
    folder = os.path.join(FOLDER, name)
    for _ in range(20):
        if not os.path.ismount(folder):
            break
        time.sleep(0.25)
    try:
        os.unlink(os.path.join(UNITS, unit(name)))
    except OSError:
        pass
    run(["systemctl", "--user", "daemon-reload"])
    bookmark(name, False)
    forget(name)
    if not os.path.ismount(folder):
        for part in ("vfs", "vfsMeta"):
            shutil.rmtree(os.path.join(CACHE, part, name), ignore_errors=True)
        for path in (folder, FOLDER):  # only when they are empty
            try:
                os.rmdir(path)
            except OSError:
                break


def remove(name, lose=False):
    if name not in config().sections():
        return {"error": "There is no such cloud."}
    if unsent(name) and not lose:
        return {"error": "Some files are still on their way to the cloud. Try again in a moment.", "unsent": True}
    take_away(name)
    return {"name": name}


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "list"), sys.argv[2:]
    if what == "list":
        out = listed()
    elif what == "add" and rest:
        sign = {}
        if KINDS.get(rest[0], ("", "web"))[1] != "web":
            try:
                sign = json.loads(sys.stdin.read() or "{}")
            except ValueError:
                pass
        out = add(rest[0], sign if isinstance(sign, dict) else {})
    elif what == "remove" and rest:
        out = remove(rest[0], rest[1:] == ["--lose"])
    elif what == "remove-all":
        out = {"unsent": [n for n in (one["name"] for one in listed()) if remove(n).get("unsent")]}
        out = out if out["unsent"] else {"ok": True}
    else:
        sys.exit("Usage: cloud.py list | add TYPE | remove NAME")
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(1 if isinstance(out, dict) and "error" in out else 0)


if __name__ == "__main__":
    main()
