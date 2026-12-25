#!/usr/bin/env python3
"""The iPhone's part with the real Bluetooth programs of Ubuntu 24.04 (kernel, BlueZ, WirePlumber) and a virtual iPhone (tools/phone/iphone.py).
Run by build.yml with the input phone=true, as a person with sudo and a user session, never on a PC in use: it takes over its Bluetooth.
    phone-test.py PYTHON-WITH-BUMBLE"""
import json
import os
import queue
import subprocess
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tests"))
from test_phone import ASK, SERVER  # noqa: E402

PYTHON, HOME = "/usr/bin/python3", os.path.expanduser("~")
problems, saw, seen = [], queue.Queue(), []


def check(what, good, more=""):
    print(f"{'ok  ' if good else 'BAD '} {what} {more if not good else ''}", flush=True)
    if not good:
        problems.append(what)
    return good


def sh(command):
    r = subprocess.run(command, shell=True, capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()


def ask(method, *args, dest="org.aiworkspace.Phone", path="/org/aiworkspace/Phone", interface=None):
    p = subprocess.run([PYTHON, "-c", ASK, "session", dest, path, interface or dest, method, *args], capture_output=True, text=True, timeout=20)
    if p.returncode:
        return {"failed": p.stderr.strip().splitlines()[-1]}
    got = json.loads(p.stdout)
    return got[0] if got else None


def state():
    got = ask("State")
    return json.loads(got) if isinstance(got, str) else {}


def until(what, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        got = what()
        if got:
            return got
        time.sleep(0.3)
    return None


def heard(what, seconds=20, **more):
    """Waits for something the virtual iPhone saw."""
    end = time.time() + seconds
    while True:
        for one in seen:
            if one["saw"] == what and all(one.get(k) == v for k, v in more.items()):
                seen.remove(one)
                return one
        try:
            one = saw.get(timeout=max(0.01, end - time.time()))
        except queue.Empty:
            return None
        print("   iPhone:", json.dumps(one, ensure_ascii=False), flush=True)
        seen.append(one)


def main():
    iphone = subprocess.Popen(["sudo", sys.argv[1], os.path.join(ROOT, "tools", "phone", "iphone.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def read():
        for line in iphone.stdout:
            saw.put(json.loads(line))
    threading.Thread(target=read, daemon=True).start()

    def tell(order, **more):
        iphone.stdin.write(f"{order} {json.dumps(more)}\n")
        iphone.stdin.flush()

    print("1) the radio and the desktop", flush=True)
    if not check("the virtual iPhone is there", heard("ready", 30)):
        return
    until(lambda: "Controller" in sh("bluetoothctl list"))
    sh("bluetoothctl power on")
    print(sh("bluetoothctl show; uname -r; bluetoothctl version; wireplumber --version | head -2"))
    sh("systemctl --user restart wireplumber")  # it was there before the radio, unlike on a real PC
    check("before: the sound system has the calls", until(lambda: "Handsfree " in sh("bluetoothctl show")), sh("journalctl --user -u wireplumber --no-pager | tail"))
    notes = subprocess.Popen([PYTHON, "-c", SERVER], stdout=subprocess.PIPE, text=True)
    check("a desktop for notifications", notes.stdout.readline().strip() == "ready")
    service = subprocess.Popen([PYTHON, os.path.join(ROOT, "app", "phone", "phone.py"), "serve"])
    check("the service sees Bluetooth", until(lambda: state().get("bluetooth") == "on"), state())

    print("2) pairing", flush=True)
    ask("Pair")
    tell("tap")
    mine = until(lambda: heard("pc", 0.1) and None or state().get("confirm"), 40)
    theirs = heard("code", 10)
    check("both show the same code", mine and theirs and mine["code"] == theirs["code"], (mine, theirs, state()))
    ask("Confirm", "true")
    check("paired", heard("paired", 30, encrypted=True), state())
    check("notifications and media are on", until(lambda: (s := state()).get("notifications") and s.get("media")), state())
    check("the phone is known by its own address", json.load(open(f"{HOME}/.local/share/aiworkspace/phone/phone.json"))["address"] == "AA:BB:CC:00:11:22",
          open(f"{HOME}/.local/share/aiworkspace/phone/phone.json").read())
    check("the PC can't be seen by others any more", "Discoverable: no" in sh("bluetoothctl show"))

    print("3) notifications and media", flush=True)
    tell("note", uid=1, app="com.burbn.instagram", name="Instagram", title="علی", text="سلام! " + "long " * 80)
    sent = until(lambda: json.loads(ask("Sent", dest="org.freedesktop.Notifications", path="/org/freedesktop/Notifications")))
    check("a notification comes whole", sent and sent[0]["app"] == "Instagram · iPhone" and sent[0]["title"] == "علی" and sent[0]["text"].rstrip().endswith("long") and len(sent[0]["text"]) > 390, sent)
    if sent:
        ask("Press", str(sent[0]["id"]), "no", dest="org.freedesktop.Notifications", path="/org/freedesktop/Notifications")
        check("its button works on the phone", heard("action", uid=1, yes=False))
    tell("music", **{"0_0": "Spotify", "0_1": "1,1.0,12", "0_2": "0.5", "2_0": "Googoosh", "2_1": "Album", "2_2": "A long title that does not fit in one piece", "2_3": "200"})
    check("what plays, with a long title", until(lambda: (state().get("music") or {}).get("title") == "A long title that does not fit in one piece"), state().get("music"))
    ask("Pause", dest="org.mpris.MediaPlayer2.aiw_phone", path="/org/mpris/MediaPlayer2", interface="org.mpris.MediaPlayer2.Player")
    check("pause reaches the phone", heard("media", command=1))

    print("4) calls", flush=True)
    for _ in range(3):  # the phone may ask once more for its other kind of Bluetooth
        if until(lambda: state().get("calls") or state().get("confirm"), 40) and state().get("confirm"):
            print("   a second question:", state()["confirm"], flush=True)
            ask("Confirm", "true")
        if state().get("calls"):
            break
    if check("calls are connected", state().get("calls"), (state(), sh("bluetoothctl info AA:BB:CC:00:11:22"))):
        tell("ring", number="+989121234567")
        check("an incoming call", until(lambda: (state().get("call") or {}).get("number") == "+989121234567"), state())
        ask("Answer")
        check("answered on the phone", heard("answered"))
        check("the call is on", until(lambda: (state().get("call") or {}).get("state") == "active"), state())
        check("its sound comes to the PC", heard("sound", 10) and until(lambda: state().get("here")), state())
        time.sleep(3)
        check("the sound stays", state().get("here"), state())
        ask("HangUp")
        check("hung up", heard("over") and until(lambda: state().get("call") is None), state())
        silence = heard("silence", 10)
        check("sound went to the phone too", silence and silence["heard"] > 8000, silence)
        ask("Call", "021 8877 6655")
        check("a call from the PC", heard("dial") and until(lambda: (state().get("call") or {}).get("out")), state())
        tell("over")
        until(lambda: state().get("call") is None)
        recent = json.loads(ask("Recent"))
        check("both calls are in the list", len(recent) == 2 and recent[1]["seconds"] >= 2, recent)

    print("5) away and back", flush=True)
    tell("away")
    check("away", until(lambda: not state().get("notifications") and not state().get("near")), state())
    tell("back")
    check("back by itself", heard("back", 40, encrypted=True) and until(lambda: state().get("notifications")), state())
    tell("note", uid=1, app="a.b", name="B", title="again", text="after")
    sent = lambda: json.loads(ask("Sent", dest="org.freedesktop.Notifications", path="/org/freedesktop/Notifications"))  # noqa: E731
    check("notifications again", until(lambda: len(sent()) == 2), sent())

    print("6) forget", flush=True)
    ask("Forget")
    check("forgotten", until(lambda: "AA:BB:CC:00:11:22" not in sh("bluetoothctl devices")), sh("bluetoothctl devices"))
    check("the sound system has the calls again", until(lambda: "Handsfree " in sh("bluetoothctl show")), sh("bluetoothctl show"))
    service.terminate()
    notes.terminate()
    iphone.stdin.close()


main()
print(sh("journalctl --user -u wireplumber --no-pager | tail -20; sudo journalctl -u bluetooth --no-pager | tail -60; sudo dmesg | grep -i blue | tail"))
sys.exit(f"Not right: {'; '.join(problems)}" if problems else 0)
