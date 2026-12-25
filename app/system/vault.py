#!/usr/bin/env python3
"""The locked folder: ~/Locked is there only while it is open. Its files are kept encrypted in ~/.4lii-locked with gocryptfs (from Ubuntu's own
packages, unpack.py). Without the password or the recovery key nobody can read them, we neither. No root.

vault.py status        {"program", "made", "open", "where"}
vault.py get           gets gocryptfs
vault.py make          the new password on stdin › {"key": the recovery key, shown this one time}
vault.py open          the password on stdin
vault.py lock [--now]  --now: also while an app still has a file of it open
vault.py password      two lines on stdin: the old password (or the recovery key), the new one
The password never is an argument (every program can read those) and is written nowhere."""
import hashlib
import json
import os
import pty
import re
import shutil
import subprocess
import sys
import threading
import time
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import unpack  # noqa: E402

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
CACHE = os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache")
HOME = os.path.join(DATA, "vault")  # only the program; the files are not in our folder, so taking 4lii OS away never takes them
SAFE, OPEN = os.path.expanduser("~/.4lii-locked"), os.path.expanduser("~/Locked")
UNIT, IDLE = "aiw-locked", "30m"
KEY = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{8}){7}")
LEAST = 6


def program():
    own = os.path.join(HOME, "root", "usr", "bin", "gocryptfs")
    return own if os.path.exists(own) else shutil.which("gocryptfs")


def is_made():
    return os.path.exists(os.path.join(SAFE, "gocryptfs.conf"))


def is_open():
    return os.path.ismount(OPEN)


def need():
    if not program():
        raise unpack.Failed("The locked folder’s program is not here yet.")
    return program()


def run(args, words, **more):
    return subprocess.run([need(), "-q", *args], input=words, capture_output=True, text=True, **more)


def good(password):
    if len(password) < LEAST:
        raise unpack.Failed(f"The password needs {LEAST} letters or more.")
    return password


def make(password):
    good(password)
    if is_made():
        raise unpack.Failed("There is a locked folder already.")
    os.makedirs(SAFE, mode=0o700, exist_ok=True)
    if os.listdir(SAFE):
        raise unpack.Failed(f"{SAFE} is not empty.")
    ours, its = pty.openpty()  # it only tells its key to a terminal
    done = subprocess.run([need(), "-init", "-nosyslog", SAFE], input=(password + "\n").encode(), stdout=its, stderr=subprocess.DEVNULL)
    os.close(its)
    said = b""
    try:
        while piece := os.read(ours, 4096):
            said += piece
    except OSError:  # the end of a terminal
        pass
    os.close(ours)
    if done.returncode or not is_made():
        raise unpack.Failed("The locked folder could not be made.")
    key = KEY.search(re.sub(r"\x1b\[[0-9;]*m|\s+", "", said.decode(errors="replace")))
    return key.group() if key else ""


def open_it(password):
    if is_open():
        return
    if not is_made():
        raise unpack.Failed("Make the locked folder first, in Settings › Privacy.")
    if os.path.isdir(OPEN) and os.listdir(OPEN):
        raise unpack.Failed("There is another folder with the name “Locked” in your home folder. Rename that one first.")
    os.makedirs(OPEN, mode=0o700, exist_ok=True)
    runtime = os.environ.get("XDG_RUNTIME_DIR") or DATA
    pipe = os.path.join(runtime, f"aiw-locked-{os.getpid()}")  # the password goes through a pipe, never into a file
    os.mkfifo(pipe, 0o600)
    argv = [need(), "-q", "-fg", "-nosyslog", "-idle", IDLE, "-passfile", pipe, SAFE, OPEN]
    # in a unit of the session: it is locked again when the person logs out
    unit = ["systemd-run", "--user", "--quiet", "--collect", "--wait", f"--unit={UNIT}", "-p", "KillSignal=SIGINT"]
    systemd = subprocess.run(["systemctl", "--user", "show-environment"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0 if shutil.which("systemctl") else False
    task = subprocess.Popen([*(unit if systemd else []), *argv], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    def give():
        try:
            with open(pipe, "w", encoding="utf-8") as f:
                f.write(password + "\n")
        except OSError:
            pass
    threading.Thread(target=give, daemon=True).start()
    try:
        until = time.monotonic() + 20
        while time.monotonic() < until:
            if is_open():
                return
            if task.poll() is not None:
                break
            time.sleep(0.05)
    finally:
        os.unlink(pipe)
    code = task.poll()
    if code is None:
        subprocess.run(["systemctl", "--user", "stop", UNIT] if systemd else ["kill", str(task.pid)], stderr=subprocess.DEVNULL)
    tidy_place()
    raise unpack.Failed("That is not the password." if code == 12 else "The locked folder did not open.")


def tidy_place():
    try:
        os.rmdir(OPEN)  # only when it is empty
    except OSError:
        pass


def traces():
    """The small pictures and the "recent files" of what is in the folder, so that they do not tell what is in it."""
    gone, n = 0, 0
    small = [os.path.join(CACHE, "thumbnails", d) for d in ("normal", "large", "x-large", "xx-large")]
    for folder, _dirs, files in os.walk(OPEN):
        for name in files:
            n += 1
            if n > 50000:
                break
            sum_ = hashlib.md5(("file://" + quote(os.path.join(folder, name), safe="/:!$&'()*+,;=@~")).encode(), usedforsecurity=False).hexdigest()
            for d in small:
                try:
                    os.unlink(os.path.join(d, sum_ + ".png"))
                    gone += 1
                except OSError:
                    pass
    recent = os.path.join(os.path.dirname(DATA), "recently-used.xbel")
    try:
        with open(recent, encoding="utf-8") as f:
            text = f.read()
        less = forget(text, "file://" + quote(OPEN))
        if less != text:
            with open(recent + ".aiw", "w", encoding="utf-8") as f:
                f.write(less)
            os.chmod(recent + ".aiw", 0o600)
            os.replace(recent + ".aiw", recent)
    except (OSError, UnicodeDecodeError):
        pass
    return gone


def forget(text, place):
    return re.sub(r'[ \t]*<bookmark href="' + re.escape(place) + r'(?:/[^"]*)?".*?</bookmark>\n?', "", text, flags=re.S)


def lock(now=False):
    if not is_open():
        tidy_place()
        return
    traces()
    tool = shutil.which("fusermount3") or shutil.which("fusermount")
    done = subprocess.run([tool, "-u", OPEN], capture_output=True, text=True)
    if done.returncode and now:
        done = subprocess.run([tool, "-u", "-z", OPEN], capture_output=True, text=True)
    if done.returncode:
        raise unpack.Failed("An app still has a file of it open. Close that one first.")
    tidy_place()


def change(old, new):
    good(new)
    key = KEY.fullmatch(old.strip().lower())
    done = run(["-passwd", *(["-masterkey", "stdin"] if key else []), SAFE], (key.group() if key else old) + "\n" + new + "\n")
    if done.returncode:
        raise unpack.Failed("That recovery key is not right." if key else "The old password is not right.")


def main(args):
    what = args[0] if args else "status"
    words = sys.stdin.readline().rstrip("\n") if what in ("make", "open", "password") else ""
    out = {}
    try:
        if what == "get":
            if not program():
                os.makedirs(HOME, exist_ok=True)
                unpack.get(HOME, ["gocryptfs"])
        elif what == "make":
            out["key"] = make(words)
            open_it(words)
        elif what == "open":
            open_it(words)
        elif what == "lock":
            lock("--now" in args)
        elif what == "password":
            change(words, sys.stdin.readline().rstrip("\n"))
        elif what != "status":
            sys.exit(__doc__)
    except (unpack.Failed, OSError) as e:
        out["error"] = str(e)
    print(json.dumps({**out, "program": bool(program()), "made": is_made(), "open": is_open(), "where": OPEN}, ensure_ascii=False))
    return 1 if "error" in out else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
