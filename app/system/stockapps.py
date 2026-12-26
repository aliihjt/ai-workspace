#!/usr/bin/env python3
"""The stock apps of 4lii OS that Zorin OS does not have yet:  stockapps.py list | get ID | open ID

Telegram, VS Code and Spotify come from Flathub, for this user only (no password). Photopea is a website as an app (webapps.py).
Nothing is loaded before the person clicks "Get"; an app that is on the PC already, from anywhere, is just opened.
"""
import json
import os
import shutil
import subprocess
import sys

DATA = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
HERE = os.path.dirname(os.path.abspath(__file__))
FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo"
APPS = {
    "telegram": {"name": "Telegram", "about": "Messages and channels", "size": "about 130 MB", "icon": "org.telegram.desktop", "sign": "mail-send-symbolic",
                 "flatpak": "org.telegram.desktop", "entries": ("org.telegram.desktop", "telegram-desktop", "telegramdesktop", "telegram-desktop_telegram-desktop")},
    "code": {"name": "Visual Studio Code", "about": "Code editor from Microsoft, not open source", "size": "about 270 MB", "icon": "com.visualstudio.code", "sign": "utilities-terminal-symbolic",
             "flatpak": "com.visualstudio.code", "entries": ("com.visualstudio.code", "code", "code_code")},
    "spotify": {"name": "Spotify", "about": "Music, with your own account. Not open source; Iran is not on Spotify’s list of countries", "size": "about 160 MB",
                "icon": "com.spotify.Client", "sign": "folder-music-symbolic", "flatpak": "com.spotify.Client", "entries": ("com.spotify.Client", "spotify", "spotify_spotify")},
    "photopea": {"name": "Photopea", "about": "Edits photos and PSD files like Photoshop. A website with ads, needs the internet", "size": "",
                 "icon": "applications-graphics", "sign": "applications-graphics-symbolic", "web": "https://www.photopea.com/"},
}


def run(cmd, timeout=30):
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        return done.returncode == 0, done.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return False, ""


def unit(key):
    return f"aiw-app-{key}"


def log_of(key):
    return os.path.join(DATA, "aiworkspace", f"app-{key}.log")


def web(*args):
    try:
        return json.loads(run([sys.executable, "-I", os.path.join(HERE, "webapps.py"), *args])[1])
    except ValueError:
        return None


def entry(app):
    """The app-menu entry of an app that is here already, or ''."""
    folders = [DATA, os.path.join(DATA, "flatpak/exports/share"), "/var/lib/flatpak/exports/share", "/var/lib/snapd/desktop",
               *(os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":")]
    return next((name for name in app["entries"] for d in folders if os.path.exists(os.path.join(d, "applications", f"{name}.desktop"))), "")


def here(app):
    if "web" in app:
        return next((a["id"] for a in web("list") or [] if a.get("url") == app["web"]), "")
    return entry(app)


def state(key):
    app = APPS[key]
    busy = "web" not in app and run(["systemctl", "--user", "is-active", unit(key)])[1] in ("active", "activating")
    failed = False
    try:
        with open(log_of(key), encoding="utf-8", errors="replace") as f:
            failed = not busy and f.read().rstrip().endswith("FAILED")
    except OSError:
        pass
    return {"id": key, **{k: app[k] for k in ("name", "about", "size", "icon", "sign")}, "here": bool(here(app)), "busy": busy, "failed": failed}


def get(key):
    app = APPS[key]
    if here(app):
        return state(key)
    if "web" in app:
        got = web("add", app["web"], app["name"])
        return state(key) if got and "error" not in got else {"error": "The site did not answer. Check the internet and try again."}
    if not shutil.which("flatpak"):
        return {"error": f"This system has no Flatpak. Get {app['name']} from its app store."}
    if not state(key)["busy"]:
        # as a service of the person, so that Settings can be closed
        os.makedirs(os.path.dirname(log_of(key)), exist_ok=True)
        if not run(["systemd-run", "--user", "--collect", f"--unit={unit(key)}", "python3", "-I", os.path.abspath(__file__), "get-now", key])[0]:
            return {"error": "The download could not start."}
    return state(key)


def get_now(key):
    app = APPS[key]
    with open(log_of(key), "w", encoding="utf-8") as log:
        def step(*cmd):
            log.flush()
            return subprocess.run(["flatpak", *cmd], stdout=log, stderr=subprocess.STDOUT, check=False).returncode == 0
        done = step("remote-add", "--user", "--if-not-exists", "flathub", FLATHUB) and \
            step("install", "--user", "-y", "--noninteractive", "flathub", app["flatpak"])
        log.write("\nREADY" if done else "\nFAILED")
    run(["notify-send", "-i", app["icon"] if done else "dialog-warning-symbolic", app["name"],
         "It is ready, in the menu." if done else "It could not be downloaded. Try again in Settings › Tools."])
    return {"ok": done}


def open_app(key):
    app = APPS[key]
    found = here(app)
    if not found:
        return {"error": f"{app['name']} is not on this PC yet: Settings › Tools."}
    if "web" in app:
        cmd = [os.path.expanduser("~/.local/bin/aiw"), "webapp", "open", found]
    elif found == app["flatpak"] and shutil.which("flatpak"):
        cmd = ["flatpak", "run", found]  # its menu entry may be unknown to the desktop until the next log-in
    else:
        cmd = ["gtk-launch", found]
    subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {"ok": True}


def main():
    what, key = (sys.argv[1:] + ["list", ""])[:2] if len(sys.argv) < 3 else sys.argv[1:3]
    if what == "list":
        out = [state(k) for k in APPS]
    elif what in ("get", "get-now", "open") and key in APPS:
        out = {"get": get, "get-now": get_now, "open": open_app}[what](key)
    else:
        sys.exit(f"Usage: aiw apps list | get ID | open ID   ({', '.join(APPS)})")
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(1 if "error" in out else 0)


if __name__ == "__main__":
    main()
