#!/usr/bin/env python3
"""Games:  games.py status | hud | install | open [steam|big|settings] | pause PID | continue | paused

Steam comes from Flathub, for this user only (no password). Windows games run through Steam's own Proton. The numbers on
a game and the frame limit are MangoHud, which reads its file again while a game runs.
"""
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
CONFIG = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
HUD = os.path.join(CONFIG, "MangoHud", "MangoHud.conf")
BEFORE = os.path.join(DATA, "MangoHud.before")
PAUSED = os.path.join(DATA, "paused-game.json")
LOG = os.path.join(DATA, "steam-install.log")
UNIT = "aiw-steam-install"
MARK = "# 4lii OS (Settings > Games)"
STEAM = "com.valvesoftware.Steam"
LAYER = "org.freedesktop.Platform.VulkanLayer.MangoHud"
# never stopped: Steam itself and the desktop
NEVER = {"steam", "steamwebhelper", "steam.sh", "reaper", "gnome-shell", "Xwayland", "systemd", "dbus-daemon", "dbus-broker", "pipewire"}


def run(cmd, timeout=20):
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        return done.returncode == 0, done.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return False, ""


def settings():
    out = {}
    try:
        with open(os.path.join(CONFIG, "aiworkspace", "settings"), encoding="utf-8") as f:
            for line in f:
                key, _, value = line.strip().partition("=")
                out[key] = value
    except OSError:
        pass
    return out


# ------------------------------------------------------------------ Steam
def steam():
    """Where Steam is: flatpak, system or ''."""
    if shutil.which("flatpak") and run(["flatpak", "info", STEAM])[0]:
        return "flatpak"
    return "system" if shutil.which("steam") else ""


def branch():
    ok, runtime = run(["flatpak", "info", "--show-runtime", STEAM])
    return runtime.rsplit("/", 1)[-1] if ok and "/" in runtime else ""


def has_layer(kind):
    if kind == "flatpak":
        return run(["flatpak", "info", f"{LAYER}//{branch()}"])[0]
    return kind == "system" and bool(shutil.which("mangohud"))


def installing():
    return run(["systemctl", "--user", "is-active", UNIT])[1] in ("active", "activating")


def status():
    kind = steam()
    last = ""
    try:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            last = ([line.strip() for line in f if line.strip()] or [""])[-1][:160]
    except OSError:
        pass
    return {"steam": kind, "flatpak": bool(shutil.which("flatpak")), "numbers": has_layer(kind), "installing": installing(), "last": last}


def notify(text):
    run(["notify-send", "-i", "applications-games-symbolic", "Games", text])


def install(now=False):
    """In the background, so that Settings can be closed."""
    if not shutil.which("flatpak"):
        return {"error": "This system has no Flatpak. Get Steam from its app store."}
    if not now:
        if not installing():
            os.makedirs(DATA, exist_ok=True)
            with open(LOG, "w", encoding="utf-8") as f:
                f.write("Starting…\n")
            ok, _ = run(["systemd-run", "--user", "--collect", f"--unit={UNIT}", "python3", "-I", os.path.abspath(__file__), "install-now"])
            if not ok:
                return {"error": "The download could not start."}
        return status()
    with open(LOG, "a", encoding="utf-8") as log:
        def step(*cmd):
            log.flush()
            return subprocess.run(["flatpak", *cmd], stdout=log, stderr=subprocess.STDOUT, check=False).returncode == 0
        step("remote-add", "--user", "--if-not-exists", "flathub", "https://dl.flathub.org/repo/flathub.flatpakrepo")
        done = bool(steam()) or step("install", "--user", "-y", "--noninteractive", "flathub", STEAM)
        if done and steam() == "flatpak" and not has_layer("flatpak"):
            step("install", "--user", "-y", "--noninteractive", "flathub", f"{LAYER}//{branch()}")
        log.write("Steam is ready.\n" if done else "Steam could not be downloaded. Check the internet and try again; it goes on where it stopped.\n")
    hud()
    notify("Steam is ready. Open it in Settings › Games or in the app menu." if done else "Steam could not be downloaded. Try again in Settings › Games.")
    return status()


def steam_runs():
    return run(["pgrep", "-u", str(os.getuid()), "-x", "steam"])[0]


def open_steam(what):
    kind = steam()
    if not kind:
        return {"error": "Steam is not installed yet: Settings › Games."}
    args = {"big": ["steam://open/bigpicture"] if steam_runs() else ["-gamepadui"], "settings": ["steam://open/settings"]}.get(what, [])
    cmd = ["flatpak", "run", STEAM, *args] if kind == "flatpak" else ["steam", *args]
    env = dict(os.environ)
    if kind == "system" and shutil.which("mangohud") and wanted():
        env["MANGOHUD"] = "1"
    subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, env=env)
    return {"ok": True}


# ------------------------------------------------------------------ the numbers on a game, and the frame limit
def wanted():
    conf = settings()
    limit = conf.get("fpslimit", "0")
    return conf.get("fpsshow", "off") == "on" or (limit.isdigit() and int(limit) > 0)


def hud_text(show, limit):
    lines = [MARK, f"fps_limit={limit}"]
    if show:
        lines += ["position=top-left", "font_size=22", "round_corners=10", "background_alpha=0.45", "table_columns=3", "fps", "frametime=0",
                  "frame_timing=0", "gpu_stats", "gpu_temp", "cpu_stats", "cpu_temp", "vram", "ram"]
    else:
        lines += ["no_display"]
    return "\n".join(lines) + "\n"


def hud(off=False):
    """Writes MangoHud's file from the settings. A file the person made is kept, and comes back when both are off."""
    conf = settings()
    show, limit = conf.get("fpsshow", "off") == "on", conf.get("fpslimit", "0")
    limit = int(limit) if limit.isdigit() else 0
    if off:
        show, limit = False, 0
    try:
        with open(HUD, encoding="utf-8") as f:
            old = f.read()
    except OSError:
        old = None
    ours = old is not None and old.startswith(MARK)
    if show or limit:
        os.makedirs(os.path.dirname(HUD), exist_ok=True)
        os.makedirs(DATA, exist_ok=True)
        if old is not None and not ours:
            with open(BEFORE, "w", encoding="utf-8") as f:
                f.write(old)
        with open(HUD, "w", encoding="utf-8") as f:
            f.write(hud_text(show, limit))
    elif ours:
        if os.path.exists(BEFORE):
            shutil.move(BEFORE, HUD)
        else:
            # a game that is open reads the file again, so it is emptied, not deleted
            with open(HUD, "w", encoding="utf-8") as f:
                f.write(hud_text(False, 0))
    if shutil.which("flatpak") and steam() == "flatpak":
        if show or limit:
            run(["flatpak", "override", "--user", "--env=MANGOHUD=1", STEAM])
        elif ours:
            run(["flatpak", "override", "--user", "--unset-env=MANGOHUD", STEAM])
    return {"numbers": show, "limit": limit}


# ------------------------------------------------------------------ pause a game: its processes stand still
def stat(pid):
    """(name, parent, start time) or None"""
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
            text = f.read()
        name, rest = text[text.index("(") + 1:text.rindex(")")], text[text.rindex(")") + 2:].split()
        return name, int(rest[1]), rest[19]
    except (OSError, ValueError, IndexError):
        return None


def game_id(pid):
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            found = re.search(rb"(?:^|\0)Steam(?:Game|App)Id=([1-9]\d*)", f.read())
        return found[1].decode() if found else ""
    except OSError:
        return ""


def mine():
    out = {}
    for name in os.listdir("/proc"):
        if name.isdigit():
            try:
                if os.stat(f"/proc/{name}").st_uid == os.getuid() and (s := stat(name)):
                    out[int(name)] = s
            except OSError:
                pass
    return out


def family(pid, procs):
    """The game's own processes: all with its Steam number, or the process and what it started."""
    ident = game_id(pid)
    if ident:
        found = {p for p in procs if game_id(p) == ident}
    else:
        found, more = {pid}, True
        while more:
            more = {p for p, (_, parent, _s) in procs.items() if parent in found and p not in found}
            found |= more
    return sorted(p for p in found if procs[p][0] not in NEVER and p != os.getpid())


def pause(pid):
    procs = mine()
    if pid <= 1 or pid not in procs or procs[pid][0] in NEVER:
        return {"error": "That is not a game."}
    resume()
    pids = family(pid, procs)
    os.makedirs(DATA, exist_ok=True)
    with open(PAUSED, "w", encoding="utf-8") as f:  # first: whatever happens, they can be found again
        json.dump({"pids": [[p, procs[p][2]] for p in pids], "at": int(time.time())}, f)
    for p in pids:
        try:
            os.kill(p, signal.SIGSTOP)
        except OSError:
            pass
    return {"pids": pids}


def paused():
    try:
        with open(PAUSED, encoding="utf-8") as f:
            known = json.load(f)["pids"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    return [p for p, start in known if (s := stat(p)) and s[2] == start]  # a number that was given to a new process is not ours


def resume():
    pids = paused()
    for p in pids:
        try:
            os.kill(p, signal.SIGCONT)
        except OSError:
            pass
    if os.path.exists(PAUSED):
        os.unlink(PAUSED)
    return {"pids": pids}


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "status"), sys.argv[2:]
    if what == "pause" and rest and rest[0].isdigit():
        out = pause(int(rest[0]))
    elif what in ("status", "hud", "hud-off", "install", "continue", "paused", "open", "install-now"):
        out = {"status": status, "hud": hud, "hud-off": lambda: hud(True), "install": install, "continue": resume, "paused": lambda: {"pids": paused()},
               "open": lambda: open_steam(rest[0] if rest else "steam"), "install-now": lambda: install(True)}[what]()
    else:
        sys.exit("Usage: aiw games status | install | open [steam|big|settings] | pause PID | continue")
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(1 if "error" in out else 0)


if __name__ == "__main__":
    main()
