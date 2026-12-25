#!/usr/bin/env python3
"""The iPhone's screen in a window of this PC: AirPlay, over the own Wi-Fi, with UxPlay (a free program of its own, GPL).

    screen.py run       gets UxPlay the first time, then waits for the phone. JSON lines: {"say"}, {"pin", "name"}, {"end": true, "error"?}

UxPlay comes from Ubuntu's own package servers (apt checks its signature) and is only unpacked, into $DATA/uxplay: no root, nothing in the
system changes. It stops when this program is stopped, or when whoever started it is gone (its stdin closes)."""
import json
import os
import random
import re
import select
import shutil
import signal
import socket
import subprocess
import sys

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
HOME = os.path.join(DATA, "uxplay")
ROOT = os.path.join(HOME, "root")
WANTED = ["uxplay", "gstreamer1.0-libav", "gstreamer1.0-plugins-bad", "gstreamer1.0-plugins-good"]


def say(**what):
    print(json.dumps(what, ensure_ascii=False), flush=True)


class Failed(Exception):
    pass


def get():
    """Download and unpack what is not in the system: the packages apt would install."""
    say(say="Getting UxPlay for the first time, about 20 MB…")
    plan = subprocess.run(["apt-get", "-s", "--no-install-recommends", "install", *WANTED], capture_output=True, text=True, env=dict(os.environ, LC_ALL="C"), stdin=subprocess.DEVNULL)
    names = [m for m in re.findall(r"^Inst (\S+)", plan.stdout, re.M) if re.fullmatch(r"[a-z0-9][a-z0-9.+-]*(:[a-z0-9]+)?", m)]
    if plan.returncode or not any(n.startswith("uxplay") for n in names):
        raise Failed("This PC’s list of software doesn’t have UxPlay. Update the system once (Settings › Updates) and try again.")
    debs, new = os.path.join(HOME, "debs"), ROOT + ".new"
    for folder in (debs, new):
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
    if subprocess.run(["apt-get", "download", *names], cwd=debs, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL).returncode:
        raise Failed("The download did not work. Is the internet on? Try again in a moment.")
    for deb in sorted(os.listdir(debs)):
        if subprocess.run(["dpkg", "-x", os.path.join(debs, deb), new], stdin=subprocess.DEVNULL).returncode:
            raise Failed("Unpacking did not work.")
    shutil.rmtree(debs)
    shutil.rmtree(ROOT, ignore_errors=True)
    os.replace(new, ROOT)


def command():
    """What to run: the system's own UxPlay if there is one, else ours."""
    if shutil.which("uxplay"):
        return ["uxplay"], dict(os.environ)
    program = os.path.join(ROOT, "usr", "bin", "uxplay")
    if not os.path.exists(program):
        get()
    libs = next((d.path for d in os.scandir(os.path.join(ROOT, "usr", "lib")) if d.name.endswith("-linux-gnu")), "")
    system = os.path.join("/usr/lib", os.path.basename(libs), "gstreamer-1.0")
    env = dict(os.environ, LD_LIBRARY_PATH=libs, GST_PLUGIN_SYSTEM_PATH=f"{system}:{libs}/gstreamer-1.0", GST_REGISTRY=os.path.join(HOME, "registry"))
    return [program], env


def main():
    if sys.argv[1:2] != ["run"]:
        print(__doc__)
        return 1
    if not os.path.exists("/run/avahi-daemon/socket") and not os.environ.get("AIW_TEST"):
        say(end=True, error="The part that makes this PC visible on the Wi-Fi (Avahi) is not running.")
        return 1
    try:
        run, env = command()
    except (Failed, OSError) as e:
        say(end=True, error=str(e))
        return 1
    # a code, or anyone on the Wi-Fi could show something here; a phone that gave it once is known from then on
    pin, name = f"{random.SystemRandom().randrange(10000):04d}", re.sub(r"[^\w .-]", "", socket.gethostname())[:40] or "4lii OS"
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    program = subprocess.Popen([*run, "-n", name, "-nh", "-pin", pin, "-reg", os.path.join(HOME, "phones")], env=env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    def stop(*_):
        program.terminate()
    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, stop)
    os.set_blocking(program.stdout.fileno(), False)
    say(pin=pin, name=name)
    last, watch, shown = b"", [program.stdout, sys.stdin], False
    while program.poll() is None:
        ready = select.select(watch, [], [], 1)[0]
        if sys.stdin in ready and not os.read(0, 1024):
            stop()
            watch.remove(sys.stdin)
        if program.stdout in ready:
            got = os.read(program.stdout.fileno(), 65536)
            if not got:
                watch.remove(program.stdout)
                continue
            last = (last + got)[-4000:]
            if b"raop_rtp_mirror" in got or b"Begin streaming" in got or b"Accepted" in got:
                if not shown:
                    shown = True
                    say(say="The iPhone is connected")
    code, stopped = program.returncode, program.returncode in (-signal.SIGTERM, 0)
    if not stopped:
        print(last.decode(errors="replace"), file=sys.stderr)
    say(end=True, **({} if stopped else {"error": f"UxPlay stopped by itself ({code})."}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
