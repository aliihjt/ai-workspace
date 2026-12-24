#!/usr/bin/env python3
"""How this PC is doing right now, one JSON line every 2 seconds, for the Control Center (controls.js).

It runs only while the Control Center is open and only reads /proc and /sys. Python's standard library, nothing else.
  {"cpu": 12, "memory": [used, total], "heat": 54, "net": [down, up], "procs": {pid: [parent, cpu %, bytes]}}
"""
import glob
import json
import os
import sys
import time

EVERY_S = 2
PAGE = os.sysconf("SC_PAGE_SIZE")
CORES = os.cpu_count() or 1
TICKS = os.sysconf("SC_CLK_TCK")
# the processor's own sensors first: a disk or a charger is not what "Heat" means
CPU_SENSORS = ("coretemp", "k10temp", "zenpower", "x86_pkg_temp", "cpu_thermal", "acpitz")


def read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().strip()
    except OSError:
        return ""


def cpu_times():
    """(all, idle) ticks since the PC started"""
    numbers = [int(x) for x in read("/proc/stat").split("\n")[0].split()[1:9]]
    return sum(numbers), numbers[3] + numbers[4]


def memory():
    info = {}
    for line in read("/proc/meminfo").splitlines():
        key, _, value = line.partition(":")
        info[key] = int(value.split()[0]) * 1024
    return [info["MemTotal"] - info.get("MemAvailable", info["MemFree"]), info["MemTotal"]]


def heat_sensors():
    """The files with the processor's temperature (they don't change while this runs)."""
    found = {}
    for hw in glob.glob("/sys/class/hwmon/hwmon*"):
        found.setdefault(read(hw + "/name"), []).extend(glob.glob(hw + "/temp*_input"))
    for zone in glob.glob("/sys/class/thermal/thermal_zone*"):
        found.setdefault(read(zone + "/type"), []).append(zone + "/temp")
    return next((found[name] for name in CPU_SENSORS if found.get(name)), [])


def heat(sensors):
    values = [int(v) / 1000 for v in map(read, sensors) if v.lstrip("-").isdigit()]
    values = [v for v in values if 5 < v < 130]  # broken readings
    return round(max(values)) if values else 0


def net_bytes():
    """(received, sent) of the real network cards: a VPN's traffic goes through them too and must not count twice."""
    cards = []
    for line in read("/proc/net/dev").splitlines()[2:]:
        name, _, rest = line.partition(":")
        fields = rest.split()
        cards.append((name.strip(), int(fields[0]), int(fields[8])))
    real = [c for c in cards if os.path.exists(f"/sys/class/net/{c[0]}/device")]
    real = real or [c for c in cards if c[0] != "lo"]
    return sum(c[1] for c in real), sum(c[2] for c in real)


def processes():
    """pid -> (parent, processor ticks used so far, memory that is its own)"""
    out = {}
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
                data = f.read()
            with open(f"/proc/{pid}/statm", encoding="ascii") as f:
                resident, shared = map(int, f.read().split()[1:3])
            fields = data[data.rindex(")") + 2:].split()
            out[pid] = (int(fields[1]), int(fields[11]) + int(fields[12]), (resident - shared) * PAGE)
        except (OSError, ValueError, IndexError):
            continue  # it ended meanwhile
    return out


def main():
    sensors = heat_sensors()
    at, cpu, net, procs = time.monotonic(), cpu_times(), net_bytes(), processes()
    wait = 0.4
    while True:
        time.sleep(wait)
        wait = EVERY_S
        at2, cpu2, net2, procs2 = time.monotonic(), cpu_times(), net_bytes(), processes()
        passed = max(at2 - at, 0.05)
        ticks = max(cpu2[0] - cpu[0], 1)
        print(json.dumps({
            "cpu": round(100 * (1 - (cpu2[1] - cpu[1]) / ticks)),
            "memory": memory(),
            "heat": heat(sensors),
            "net": [max(0, round((b - a) / passed)) for a, b in zip(net, net2)],
            "procs": {pid: [parent, round(100 * max(0, used - procs.get(pid, (0, used))[1]) / TICKS / passed / CORES, 1), own]
                      for pid, (parent, used, own) in procs2.items()},
        }, separators=(",", ":")), flush=True)
        at, cpu, net, procs = at2, cpu2, net2, procs2


if __name__ == "__main__":
    try:
        main()
    except (BrokenPipeError, KeyboardInterrupt):
        sys.stderr.close()
