#!/usr/bin/env python3
"""Alarms and timers of Clock. Each is a timer of the person's own systemd, so it rings also when Clock is closed.

    alarms.py list                              all, as JSON
    alarms.py add TIME [DAYS] [NAME]            07:30, days: once | daily | sat,sun,…
    alarms.py set < JSON                        an alarm of Clock: {id?, time, days: [0 = Sunday…], name, on}
    alarms.py on|off|remove ID
    alarms.py timer SECONDS [NAME]              rings once
    alarms.py ring ID                           (systemd) opens Clock and rings

Kept in $DATA/clock.json. The PC has to be on: one that sleeps rings when it wakes up, and only says so when it is late."""
import datetime
import fcntl
import json
import os
import re
import secrets
import subprocess
import sys
import time

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
FILE = os.path.join(DATA, "clock.json")
UNITS = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "systemd", "user")
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
LATE_S = 10 * 60


def load():
    try:
        with open(FILE, encoding="utf-8") as f:
            got = json.load(f)
        return {"alarms": list(got.get("alarms") or []), "timers": list(got.get("timers") or []), "cities": list(got.get("cities") or [])}
    except (OSError, ValueError, AttributeError, TypeError):
        return {"alarms": [], "timers": [], "cities": []}


def save(all_):
    os.makedirs(DATA, exist_ok=True)
    fd = os.open(FILE + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(all_, f, ensure_ascii=False, indent=1)
    os.replace(FILE + ".new", FILE)


def systemctl(*args):
    try:
        return subprocess.run(["systemctl", "--user", *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20, check=False).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def drop(id_):
    systemctl("disable", "--now", f"aiw-clock-{id_}.timer")
    for end in ("timer", "service"):
        try:
            os.unlink(os.path.join(UNITS, f"aiw-clock-{id_}.{end}"))
        except FileNotFoundError:
            pass


def put(id_, when):
    os.makedirs(UNITS, exist_ok=True)
    with open(os.path.join(UNITS, f"aiw-clock-{id_}.service"), "w", encoding="utf-8") as f:
        f.write(f'[Unit]\nDescription=4lii OS clock\n\n[Service]\nType=simple\nExecStart=/usr/bin/python3 -I "{APP}/apps/alarms.py" ring {id_}\n')
    with open(os.path.join(UNITS, f"aiw-clock-{id_}.timer"), "w", encoding="utf-8") as f:
        f.write(f"[Unit]\nDescription=4lii OS clock at {when}\n\n[Timer]\nOnCalendar={when}\nAccuracySec=1s\n\n[Install]\nWantedBy=timers.target\n")
    systemctl("daemon-reload")
    return systemctl("enable", "--now", f"aiw-clock-{id_}.timer")


def upcoming(alarm, now=None):
    now, (hour, minute) = now or datetime.datetime.now(), map(int, alarm["time"].split(":"))
    for i in range(8):
        at = (now + datetime.timedelta(days=i)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        if at > now and (not alarm["days"] or (at.weekday() + 1) % 7 in alarm["days"]):
            return at
    return None


def calendar(alarm):
    """systemd's words for when it rings"""
    if alarm["days"]:
        return f"{','.join(DAYS[d] for d in alarm['days'])} *-*-* {alarm['time']}:00"
    return upcoming(alarm).strftime("%Y-%m-%d %H:%M:%S")


def clean(a):
    clock, id_ = str(a.get("time") or ""), str(a.get("id") or secrets.token_hex(4))
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", clock) or not re.fullmatch(r"[\w-]{1,40}", id_, re.ASCII):
        raise ValueError("time")
    days = sorted({int(d) for d in a.get("days") or [] if 0 <= int(d) < 7})
    return {"id": id_, "time": clock, "days": days, "name": re.sub(r"\s+", " ", str(a.get("name") or "")).strip()[:80], "on": a.get("on") is not False}


def set_alarm(all_, alarm):
    alarm = clean(alarm)
    others = [a for a in all_["alarms"] if a.get("id") != alarm["id"]]
    all_["alarms"] = sorted([*others, alarm], key=lambda a: a["time"])
    drop(alarm["id"])
    alarm["rings"] = not alarm["on"] or put(alarm["id"], calendar(alarm))
    return alarm


def timer(all_, seconds, name=""):
    seconds = int(seconds)
    if not 1 <= seconds <= 86400:
        raise ValueError("seconds")
    end = time.time() + seconds
    new = {"id": "t" + secrets.token_hex(4), "end": round(end, 2), "seconds": seconds, "name": re.sub(r"\s+", " ", name).strip()[:80]}
    all_["timers"].append(new)
    new["rings"] = put(new["id"], datetime.datetime.fromtimestamp(round(end)).strftime("%Y-%m-%d %H:%M:%S"))
    return new


def words_to_days(text):
    text = text.lower()
    if text in ("", "once"):
        return []
    if text in ("daily", "every", "everyday", "every-day"):
        return list(range(7))
    return [[d.lower() for d in DAYS].index(w[:3]) for w in re.split(r"[ ,]+", text) if w]


def ring(all_, id_):
    """What rings, and is it late? A one-time alarm is off afterwards."""
    now, item, late = datetime.datetime.now(), None, 0
    for a in all_["alarms"]:
        if a.get("id") == id_:
            item = a
            hour, minute = map(int, a["time"].split(":"))
            at = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            late = ((now if at <= now else now + datetime.timedelta(days=1)) - at).total_seconds()
            if not a["days"]:
                a["on"] = False
                drop(id_)
    for t in all_["timers"][:]:
        if t.get("id") == id_:
            item, late = t, time.time() - t["end"]
            all_["timers"].remove(t)
            drop(id_)
    return item, late


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "list"), sys.argv[2:]
    os.makedirs(DATA, exist_ok=True)
    show = None
    with open(os.path.join(DATA, "clock.lock"), "w", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        all_ = load()
        try:
            if what == "list":
                all_["timers"] = [t for t in all_["timers"] if t["end"] > time.time() - LATE_S]
                print(json.dumps(all_, ensure_ascii=False))
                return
            if what == "add" and rest:
                hour, _, minute = rest[0].partition(":")
                made = set_alarm(all_, {"time": f"{int(hour):02}:{int(minute or 0):02}", "days": words_to_days(rest[1] if len(rest) > 1 else ""), "name": " ".join(rest[2:])})
                print(json.dumps(made, ensure_ascii=False))
            elif what == "set":
                print(json.dumps(set_alarm(all_, json.load(sys.stdin)), ensure_ascii=False))
            elif what in ("on", "off") and rest:
                alarm = next(a for a in all_["alarms"] if a["id"] == rest[0])
                print(json.dumps(set_alarm(all_, {**alarm, "on": what == "on"}), ensure_ascii=False))
            elif what == "remove" and rest:
                if any(x.get("id") == rest[0] for x in all_["alarms"] + all_["timers"]):
                    drop(rest[0])
                for kind in ("alarms", "timers"):
                    all_[kind] = [x for x in all_[kind] if x.get("id") != rest[0]]
                print(json.dumps({"ok": True}))
            elif what == "cities":
                all_["cities"] = [str(c)[:60] for c in json.load(sys.stdin)][:24]
                print(json.dumps({"ok": True}))
            elif what == "timer" and rest:
                print(json.dumps(timer(all_, rest[0], " ".join(rest[1:])), ensure_ascii=False))
            elif what == "remove-all":  # aiw undo
                for x in all_["alarms"] + all_["timers"]:
                    drop(x["id"])
                return
            elif what == "ring" and rest:
                show = ring(all_, rest[0])
            else:
                sys.exit(__doc__)
        except (ValueError, KeyError, TypeError, StopIteration, AttributeError):
            sys.exit("I don't understand that. For example:  aiw alarm add 07:30 daily Wake up")
        save(all_)
    if show and show[0]:
        item, late = show
        kind = "timer" if "seconds" in item else "alarm"
        name = item["name"] or ("Timer" if kind == "timer" else "Alarm")
        if late > LATE_S:
            os.execvp("notify-send", ["notify-send", "-i", "alarm-symbolic", "-a", "Clock", f"You missed: {name}", f"It was for {item.get('time') or 'earlier'}. This PC was off or asleep."])
        os.execv(os.path.join(APP, "aiw"), ["aiw", "clock", "--ring", json.dumps({"id": item["id"], "kind": kind, "name": item["name"], "time": item.get("time", "")}, ensure_ascii=False)])


if __name__ == "__main__":
    main()
