#!/usr/bin/env python3
"""Browser: ungoogled Chromium with our start page, our colour and Claude beside the page.
  browser.py open [ADDRESS…] | get | get-now | state | default

Chromium comes from Flathub for this user only, after a click. Our own part is an extension (extension/, copied to
$DATA/browser/app with the theme's colour in it) and an ad blocker, uBlock Origin Lite. When someone clicks Claude there, the
page's words come out of the browser's sandbox through one small socket: only the question "about this page" fits
through it, and quick.py answers it without any tools. Nothing else of the PC can be reached from the browser.
"""
import base64
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import urllib.request
import zipfile

HOME = os.path.expanduser("~")
SHARE = os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local/share")
DATA = os.path.join(SHARE, "aiworkspace", "browser")
APP = os.path.join(DATA, "app")
HERE = os.path.dirname(os.path.abspath(__file__))
SETTINGS = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "aiworkspace", "settings")
ID = "io.github.ungoogled_software.ungoogled_chromium"
CONFIG = os.path.join(HOME, ".var", "app", ID, "config", "chromium")
FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo"
UNIT, LOG = "aiw-browser-get", os.path.join(DATA, "get.log")
SOCKETS = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or tempfile.gettempdir(), "aiworkspace-browser")
SOCKET = os.path.join(SOCKETS, "claude.sock")
HOST = "org.aiworkspace.claude"
BLOCK_VERSION = "2026.1204.2038"
BLOCK_URL = f"https://github.com/uBlockOrigin/uBOL-home/releases/download/{BLOCK_VERSION}/uBOLite_{BLOCK_VERSION}.chromium.zip"
BLOCK_SUM = "d50802f5ebbcd4b3a7d346f1e062e000db2bcf0557d9a314594383419d6038d4"
BLOCK = os.path.join(DATA, "ublock")
LIMIT = 200_000
ENGINE = {"short_name": "DuckDuckGo", "keyword": "duckduckgo.com", "url": "https://duckduckgo.com/?q={searchTerms}", "suggestions_url": "https://duckduckgo.com/ac/?q={searchTerms}&type=list",
          "favicon_url": "https://duckduckgo.com/favicon.ico", "id": "4100", "synced_guid": "4a11105e-0001-4000-8000-000000000001", "input_encodings": ["UTF-8"], "is_active": 1, "prepopulate_id": 0,
          "safe_for_autoreplace": False, "date_created": "0", "last_modified": "0", "last_visited": "0"}


def run(cmd, timeout=30):
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        return done.returncode == 0, done.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return False, ""


def settings():
    out = {}
    try:
        with open(SETTINGS, encoding="utf-8") as f:
            for line in f:
                key, _, value = line.strip().partition("=")
                out[key] = value
    except OSError:
        pass
    return out


# ------------------------------------------------------------------ getting it
def here():
    return any(os.path.isdir(os.path.join(d, "app", ID, "current", "active")) for d in (os.path.join(SHARE, "flatpak"), "/var/lib/flatpak"))


def state():
    busy = run(["systemctl", "--user", "is-active", UNIT])[1] in ("active", "activating")
    failed = False
    try:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            failed = not busy and f.read().rstrip().endswith("FAILED")
    except OSError:
        pass
    return {"here": here(), "busy": busy, "failed": failed, "flatpak": bool(shutil.which("flatpak"))}


def blocker():
    """uBlock Origin Lite (GPL-3.0), the version this file names"""
    if os.path.isfile(os.path.join(BLOCK, "manifest.json")):
        with open(os.path.join(BLOCK, "manifest.json"), encoding="utf-8") as f:
            if json.load(f).get("version") == BLOCK_VERSION:
                return
    with urllib.request.urlopen(BLOCK_URL, timeout=60) as r:
        data = r.read(60 << 20)
    if hashlib.sha256(data).hexdigest() != BLOCK_SUM:
        raise OSError("the ad blocker is not the file it should be")
    with tempfile.TemporaryDirectory(dir=DATA) as tmp:
        path = os.path.join(tmp, "z.zip")
        with open(path, "wb") as f:
            f.write(data)
        with zipfile.ZipFile(path) as z:
            z.extractall(os.path.join(tmp, "new"))  # zipfile keeps everything inside the folder
        shutil.rmtree(BLOCK, ignore_errors=True)
        os.rename(os.path.join(tmp, "new"), BLOCK)


def get():
    os.makedirs(DATA, exist_ok=True)
    if not shutil.which("flatpak"):
        return {"error": "This system has no Flatpak yet. Install it in Software first."}
    if state()["busy"]:
        return {"ok": True}
    ok = run(["systemd-run", "--user", "--collect", "--quiet", f"--unit={UNIT}", "python3", "-I", os.path.abspath(__file__), "get-now"])[0]
    return {"ok": True} if ok else {"error": "It could not start. Try again in a moment."}


def get_now():
    os.makedirs(DATA, exist_ok=True)
    with open(LOG, "w", encoding="utf-8") as log:
        done = 1
        for cmd in (["flatpak", "remote-add", "--user", "--if-not-exists", "flathub", FLATHUB], ["flatpak", "install", "--user", "-y", "--noninteractive", "flathub", ID]):
            done = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=False).returncode
            if done:
                break
        if not done:
            if settings().get("ownapps", "on") != "off":  # now it is here: the system's own browser leaves the app menu
                run(["python3", "-I", os.path.join(os.path.dirname(HERE), "system", "ownapps.py"), "on"], 60)
            try:
                blocker()
            except (OSError, ValueError, zipfile.BadZipFile) as e:
                log.write(f"no ad blocker: {e}\n")  # the browser works without it; it is tried again when it opens
        log.write("\nREADY" if not done else "\nFAILED")
    return {"ok": not done}


# ------------------------------------------------------------------ our part of it
def extension_id():
    with open(os.path.join(HERE, "extension", "manifest.json"), encoding="utf-8") as f:
        key = json.load(f)["key"]
    return "".join(chr(ord("a") + int(c, 16)) for c in hashlib.sha256(base64.b64decode(key)).hexdigest()[:32])


def accent():
    for name in ("gtk-4.0.css", "gtk-3.0.css"):
        try:
            with open(os.path.join(SHARE, "aiworkspace", "colours", name), encoding="utf-8") as f:
                m = re.search(r"@define-color (?:accent_bg_color|theme_selected_bg_color) (#[0-9a-fA-F]{6})", f.read())
                if m:
                    return m[1].lower()
        except OSError:
            pass
    return "#3a7bd5"


def prepare():
    """Our extension with today's colour, and the browser's own settings (only while it is closed)"""
    colour = accent()
    new = APP + ".new"
    shutil.rmtree(new, ignore_errors=True)
    os.makedirs(DATA, exist_ok=True)
    shutil.copytree(os.path.join(HERE, "extension"), new)
    shutil.copy(os.path.join(HERE, "host.py"), new)
    os.chmod(os.path.join(new, "host.py"), 0o755)
    with open(os.path.join(new, "colour.css"), "w", encoding="utf-8") as f:
        f.write(f":root {{ --accent: {colour}; }}\n")
    shutil.rmtree(APP, ignore_errors=True)
    os.rename(new, APP)

    hosts = os.path.join(CONFIG, "NativeMessagingHosts")
    os.makedirs(hosts, exist_ok=True)
    with open(os.path.join(hosts, f"{HOST}.json"), "w", encoding="utf-8") as f:
        json.dump({"name": HOST, "description": "Claude beside the page", "path": os.path.join(APP, "host.py"), "type": "stdio", "allowed_origins": [f"chrome-extension://{extension_id()}/"]}, f)

    path = os.path.join(CONFIG, "Default", "Preferences")
    try:
        with open(path, encoding="utf-8") as f:
            prefs = json.load(f)
    except FileNotFoundError:
        prefs = {}
    except (OSError, ValueError):
        return  # not ours to repair
    new_profile = not prefs
    # one colour, like the rest of the desktop (as a signed ARGB number)
    number = int("ff" + colour[1:], 16) - (1 << 32)
    theme = prefs.setdefault("browser", {}).setdefault("theme", {})
    if new_profile or theme.get("user_color2") == prefs.get("aiworkspace", {}).get("colour"):  # a colour the person chose in the browser stays
        theme.update({"user_color2": number, "color_variant2": 1, "color_scheme2": 0, "is_grayscale2": False})
        prefs.setdefault("extensions", {}).setdefault("theme", {})["system_theme"] = 0
        prefs["aiworkspace"] = {"colour": number}
    if new_profile:
        prefs["default_search_provider_data"] = {"template_url_data": ENGINE}
        prefs.setdefault("extensions", {})["pinned_extensions"] = [extension_id()]  # Claude's button is next to the address
        prefs.setdefault("bookmark_bar", {})["show_on_all_tabs"] = False
        prefs.setdefault("browser", {})["has_seen_welcome_page"] = True
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".aiw", "w", encoding="utf-8") as f:
        json.dump(prefs, f)
    os.replace(path + ".aiw", path)


def running():
    """The browser keeps a link named SingletonLock while it is open: host-process"""
    try:
        os.readlink(os.path.join(CONFIG, "SingletonLock"))
    except OSError:
        return False
    return ID in run(["flatpak", "ps", "--columns=application"], 10)[1]


# ------------------------------------------------------------------ Claude beside the page
def answer(raw):
    """One request from the browser › one JSON answer. Only questions about a page's words."""
    conf = settings()
    if conf.get("enabled", "on") != "on" or conf.get("aibrowser", "on") != "on":
        return {"ok": False, "error": "Claude is switched off here. Settings › 4lii’s Taste › Claude switches it on."}
    try:
        got = json.loads(raw)
        ask = {k: str(got.get(k) or "")[:n] for k, n in (("kind", 20), ("title", 300), ("site", 200), ("text", 80_000), ("question", 1000))}
        ask["before"] = [{k: str(b.get(k) or "")[:2000] for k in ("question", "answer")} for b in (got.get("before") or [])[-4:] if isinstance(b, dict)]
    except (ValueError, AttributeError, TypeError):
        return {"ok": False, "error": "That didn’t work. Try again."}
    try:
        done = subprocess.run([sys.executable, os.path.join(os.path.dirname(HERE), "assistant", "quick.py"), "page"], input=json.dumps(ask), capture_output=True, text=True, timeout=150, check=False)
        return json.loads(done.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"ok": False, "error": "That didn’t work. Try again."}


def serve(server, turns):
    while True:
        try:
            client, _ = server.accept()
        except OSError:
            return

        def one(client=client):
            with client:
                client.settimeout(20)
                raw = b""
                try:
                    while len(raw) <= LIMIT:
                        part = client.recv(65536)
                        if not part:
                            break
                        raw += part
                    if len(raw) > LIMIT or not turns.acquire(blocking=False):
                        reply = {"ok": False, "error": "Claude is still busy with the last question."}
                    else:
                        try:
                            reply = answer(raw)
                        finally:
                            turns.release()
                    client.sendall(json.dumps(reply).encode())
                except OSError:
                    pass
        threading.Thread(target=one, daemon=True).start()


def listen():
    os.makedirs(SOCKETS, mode=0o700, exist_ok=True)
    os.chmod(SOCKETS, 0o700)
    try:
        with socket.socket(socket.AF_UNIX) as probe:
            probe.connect(SOCKET)
        return None  # the first window's one is there
    except OSError:
        pass
    try:
        os.unlink(SOCKET)
    except FileNotFoundError:
        pass
    server = socket.socket(socket.AF_UNIX)
    server.bind(SOCKET)
    os.chmod(SOCKET, 0o600)
    server.listen(4)
    threading.Thread(target=serve, args=(server, threading.BoundedSemaphore(2)), daemon=True).start()
    return server


def command(addresses):
    parts = [APP] + ([BLOCK] if os.path.isfile(os.path.join(BLOCK, "manifest.json")) else [])
    return ["flatpak", "run", f"--filesystem={APP}:ro", f"--filesystem={BLOCK}:ro", "--filesystem=xdg-run/aiworkspace-browser", ID,
            f"--load-extension={','.join(parts)}", "--no-first-run", "--no-default-browser-check", *addresses]


def open_browser(args):
    # an address or a file, never an option of the browser
    addresses = [a if re.match(r"(?i)(https?|file|about|chrome):", a) else "file://" + os.path.abspath(a) if os.path.exists(a) else "https://" + a for a in args if a and not a.startswith("-")]
    if not here():
        os.execvp("gjs", ["gjs", "-m", os.path.join(HERE, "get.js"), *addresses])
    if not running():
        prepare()
        if not os.path.isdir(BLOCK):
            threading.Thread(target=quietly, args=(blocker,), daemon=True).start()  # there the next time
    listen()
    return subprocess.run(command(addresses), check=False).returncode


def quietly(work):
    try:
        work()
    except (OSError, ValueError, zipfile.BadZipFile):
        pass


def default():
    ok = run(["xdg-settings", "set", "default-web-browser", f"{ID}.desktop"])[0]
    return {"ok": ok}


def main():
    what, *rest = sys.argv[1:] or [""]
    if what == "open":
        sys.exit(open_browser(rest))
    if what not in ("get", "get-now", "state", "default") or rest:
        sys.exit("Usage: browser.py open [ADDRESS…] | get | state | default")
    print(json.dumps({"get": get, "get-now": get_now, "state": state, "default": default}[what]()))


if __name__ == "__main__":
    main()
