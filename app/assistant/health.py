#!/usr/bin/env python3
"""`aiw health`: a quick, read-only check of this PC, in words a person understands.

It only looks: memory, disk space, what is using the processor right now, heat, the NVIDIA driver, failed
services, waiting updates, the battery and recent errors. Nothing is changed and no password is needed.
Claude runs it when someone asks "why is my PC slow?" and explains the result (assistant.py, PC_HELP).

  aiw health          the report
  aiw health --json   the same facts for programs
Only the Python standard library is used.
"""
import glob
import json
import os
import shutil
import subprocess
import sys
import time

HOME = os.path.expanduser("~")
GB = 1024 ** 3


def run(cmd, timeout=6):
    """A read-only command's output ("" when it isn't there or fails)."""
    if not shutil.which(cmd[0]):
        return ""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                           env=dict(os.environ, LC_ALL="C.UTF-8", LANG="C.UTF-8"))
        return r.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def read(path, default=""):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().strip()
    except OSError:
        return default


def meminfo():
    info = {}
    for line in read("/proc/meminfo").splitlines():
        key, _, value = line.partition(":")
        parts = value.split()
        if parts and parts[0].isdigit():
            info[key] = int(parts[0]) * 1024
    return {"total": info.get("MemTotal", 0), "available": info.get("MemAvailable", info.get("MemFree", 0)),
            "swap_total": info.get("SwapTotal", 0), "swap_free": info.get("SwapFree", 0)}


def _proc_times():
    """pid -> (name, processor ticks used so far, memory in bytes)"""
    page = os.sysconf("SC_PAGE_SIZE")
    out = {}
    for stat in glob.glob("/proc/[0-9]*/stat"):
        try:
            with open(stat, encoding="utf-8", errors="replace") as f:
                data = f.read()
            name = data[data.index("(") + 1:data.rindex(")")]
            fields = data[data.rindex(")") + 2:].split()
            out[stat.split("/")[2]] = (name, int(fields[11]) + int(fields[12]), int(fields[21]) * page)
        except (OSError, ValueError, IndexError):
            continue
    return out


# names a person knows, for the many helper processes of big apps
FRIENDLY = {"Isolated Web Co": "firefox", "Web Content": "firefox", "WebExtensions": "firefox",
            "Privileged Cont": "firefox", "RDD Process": "firefox", "Socket Process": "firefox",
            "Utility Process": "firefox", "chrome": "chromium", "chromium-browse": "chromium",
            "gnome-shell": "gnome-shell (the desktop)", "Xorg": "Xorg (the display)"}


def busiest(seconds=1.0):
    """What uses the processor and memory now, apps' helper processes added together."""
    first = _proc_times()
    time.sleep(seconds)
    second = _proc_times()
    ticks = os.sysconf("SC_CLK_TCK")
    apps = {}
    for pid, (name, used, rss) in second.items():
        if not rss:  # the kernel's own threads
            continue
        name = FRIENDLY.get(name, name)
        cpu = max(0, used - first.get(pid, (name, used, 0))[1]) / ticks / seconds * 100
        app = apps.setdefault(name, {"name": name, "cpu": 0.0, "memory": 0, "count": 0})
        app["cpu"] += cpu
        app["memory"] += rss
        app["count"] += 1
    by_cpu = sorted(apps.values(), key=lambda a: -a["cpu"])[:5]
    by_memory = sorted(apps.values(), key=lambda a: -a["memory"])[:5]
    for a in apps.values():
        a["cpu"] = round(a["cpu"], 1)
    return by_cpu, by_memory


def folder_size(path, deadline):
    """Bytes in a folder, counting until the deadline (big folders: at least this much)."""
    total = 0
    stack = [path]
    while stack and time.time() < deadline:
        try:
            with os.scandir(stack.pop()) as it:
                for entry in it:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_blocks * 512
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def disks():
    seen = set()
    out = []
    for name, path in (("System", "/"), ("Home", HOME)):
        try:
            dev = os.stat(path).st_dev
            if dev in seen:
                continue
            seen.add(dev)
            u = shutil.disk_usage(path)
            out.append({"name": name, "path": path, "total": u.total, "free": u.free,
                        "used_percent": round(100 * (u.total - u.free) / u.total) if u.total else 0})
        except OSError:
            continue
    return out


def big_folders():
    """Folders that are often big and safe to tidy: the trash, caches, downloads."""
    deadline = time.time() + 3
    out = []
    for name, path in (("Trash", os.path.join(HOME, ".local", "share", "Trash")),
                       ("App caches", os.path.join(HOME, ".cache")),
                       ("Downloads", os.path.join(HOME, "Downloads"))):
        if os.path.isdir(path):
            out.append({"name": name, "path": path, "size": folder_size(path, deadline)})
    return out


def temperatures():
    """The hottest sensors (°C)."""
    temps = []
    for zone in glob.glob("/sys/class/thermal/thermal_zone*"):
        value = read(os.path.join(zone, "temp"))
        if value.lstrip("-").isdigit():
            temps.append({"name": read(os.path.join(zone, "type"), "sensor"), "celsius": round(int(value) / 1000)})
    for sensor in glob.glob("/sys/class/hwmon/hwmon*/temp*_input"):
        value = read(sensor)
        if value.lstrip("-").isdigit():
            hw = os.path.dirname(sensor)
            label = read(sensor.replace("_input", "_label")) or read(os.path.join(hw, "name"), "sensor")
            temps.append({"name": label, "celsius": round(int(value) / 1000)})
    temps = [t for t in temps if 5 < t["celsius"] < 130]  # leave out broken readings
    return sorted(temps, key=lambda t: -t["celsius"])[:4]


def graphics():
    """The graphics card and its driver. An NVIDIA card without NVIDIA's driver makes the PC slow."""
    nvidia_card = False
    names = []
    for dev in glob.glob("/sys/bus/pci/devices/*"):
        if not read(os.path.join(dev, "class")).startswith("0x03"):
            continue
        vendor = read(os.path.join(dev, "vendor"))
        names.append({"0x10de": "NVIDIA", "0x8086": "Intel", "0x1002": "AMD"}.get(vendor, vendor))
        nvidia_card = nvidia_card or vendor == "0x10de"
    info = {"cards": names, "nvidia_card": nvidia_card,
            "nvidia_driver": os.path.isdir("/sys/module/nvidia"), "nouveau": os.path.isdir("/sys/module/nouveau"),
            "session": os.environ.get("XDG_SESSION_TYPE", "")}
    smi = run(["nvidia-smi", "--query-gpu=name,driver_version,temperature.gpu,utilization.gpu,memory.used,memory.total",
               "--format=csv,noheader,nounits"])
    if smi:
        parts = [p.strip() for p in smi.splitlines()[0].split(",")]
        if len(parts) == 6:
            keys = ("name", "driver", "celsius", "busy_percent", "memory_used_mb", "memory_total_mb")
            info["nvidia"] = dict(zip(keys, parts))
    return info


def failed_services():
    out = []
    for scope in ([], ["--user"]):
        text = run(["systemctl", *scope, "--failed", "--no-legend", "--plain", "--no-pager"])
        for line in text.splitlines():
            if line.split():
                out.append(line.split()[0])
    return out


def updates():
    """Waiting updates (None when it can't tell)."""
    check = "/usr/lib/update-notifier/apt-check"
    if os.access(check, os.X_OK):
        try:
            r = subprocess.run([check], capture_output=True, text=True, timeout=20)
            total, _, security = r.stderr.strip().partition(";")
            if total.isdigit():
                return {"total": int(total), "security": int(security) if security.isdigit() else 0}
        except (OSError, subprocess.SubprocessError):
            pass
    text = run(["apt", "list", "--upgradable"], timeout=20)
    if text:
        return {"total": sum(1 for line in text.splitlines() if "/" in line), "security": None}
    return None


def battery():
    for bat in glob.glob("/sys/class/power_supply/BAT*"):
        info = {"percent": read(os.path.join(bat, "capacity")), "status": read(os.path.join(bat, "status"))}
        full = read(os.path.join(bat, "energy_full")) or read(os.path.join(bat, "charge_full"))
        design = read(os.path.join(bat, "energy_full_design")) or read(os.path.join(bat, "charge_full_design"))
        if full.isdigit() and design.isdigit() and int(design):
            info["health_percent"] = round(100 * int(full) / int(design))
        return info
    return None


def recent_errors():
    """Serious errors since the PC was switched on (only those this user may read)."""
    text = run(["journalctl", "-b", "-p", "3", "-q", "--no-pager", "-o", "cat"], timeout=8)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    unique = list(dict.fromkeys(lines))
    return {"count": len(lines), "last": [line[:160] for line in unique[-5:]]}


def gather(sample=1.0):
    by_cpu, by_memory = busiest(sample)
    load = read("/proc/loadavg", "0 0 0").split()
    uptime = read("/proc/uptime", "0").split()[0]
    os_name = ""
    for line in read("/etc/os-release").splitlines():
        if line.startswith("PRETTY_NAME="):
            os_name = line.split("=", 1)[1].strip('"')
    return {
        "system": os_name, "kernel": os.uname().release, "uptime_days": round(float(uptime) / 86400, 1),
        "cpus": os.cpu_count() or 1, "load": [float(x) for x in load[:3]],
        "memory": meminfo(), "busiest": by_cpu, "biggest": by_memory,
        "disks": disks(), "folders": big_folders(), "temperatures": temperatures(), "graphics": graphics(),
        "failed": failed_services(), "updates": updates(), "battery": battery(), "errors": recent_errors(),
    }


def size(n):
    return f"{n / GB:.1f} GB" if n >= GB / 10 else f"{n / 1024 ** 2:.0f} MB"


def verdicts(f):
    """What a person should know, most important first: (level, text) with level "bad", "warn" or "ok"."""
    out = []
    g = f.get("graphics") or {}
    if g.get("nvidia_card") and not g.get("nvidia_driver"):
        out.append(("bad", "The NVIDIA card runs without NVIDIA's driver" + (" (on the basic nouveau driver)"
                    if g.get("nouveau") else "") + ": games, videos and the desktop are slower. Install it in "
                    "Software & Updates › Additional Drivers (the recommended NVIDIA driver), then restart."))
    mem = f.get("memory") or {}
    if mem.get("total"):
        free = 100 * mem["available"] / mem["total"]
        if free < 10:
            out.append(("bad", f"Memory is almost full ({size(mem['available'])} free of {size(mem['total'])}). "
                        "Close apps or browser tabs you don't need."))
        elif free < 20:
            out.append(("warn", f"Memory is getting full ({size(mem['available'])} free of {size(mem['total'])})."))
    if mem.get("swap_total"):
        used = mem["swap_total"] - mem["swap_free"]
        if used > mem["swap_total"] * 0.5 and used > GB / 2:
            out.append(("warn", f"The PC is using {size(used)} of disk as extra memory (swap), which is slow."))
    for d in f.get("disks") or []:
        if d["used_percent"] >= 95:
            out.append(("bad", f"The {d['name'].lower()} disk is almost full: {size(d['free'])} free. "
                        "Empty the trash and delete big files you don't need."))
        elif d["used_percent"] >= 85:
            out.append(("warn", f"The {d['name'].lower()} disk is {d['used_percent']}% full ({size(d['free'])} free)."))
    for folder in f.get("folders") or []:
        if folder["size"] >= 5 * GB:
            out.append(("warn", f"{folder['name']} holds {size(folder['size'])} ({folder['path']})."))
    cpus = f.get("cpus") or 1
    load = (f.get("load") or [0])[0]
    if load > cpus * 1.5:
        out.append(("bad", f"The processor is overloaded (load {load:.1f} on {cpus} cores)."))
    elif load > cpus * 0.9:
        out.append(("warn", f"The processor is busy (load {load:.1f} on {cpus} cores)."))
    for app in (f.get("busiest") or [])[:2]:
        if app["cpu"] >= 50 * max(1, cpus / 4):
            out.append(("warn", f"{app['name']} is using a lot of the processor right now ({app['cpu']:.0f}%)."))
    hot = (f.get("temperatures") or [{}])[0]
    nv = g.get("nvidia") or {}
    gpu_hot = int(nv["celsius"]) if str(nv.get("celsius", "")).isdigit() else 0
    if hot.get("celsius", 0) >= 90 or gpu_hot >= 90:
        out.append(("bad", f"It is very hot ({max(hot.get('celsius', 0), gpu_hot)} °C). Check that the fans "
                    "turn and the air vents are free of dust."))
    elif hot.get("celsius", 0) >= 80 or gpu_hot >= 83:
        out.append(("warn", f"It is warm ({max(hot.get('celsius', 0), gpu_hot)} °C)."))
    if f.get("failed"):
        out.append(("warn", "Some background services failed: " + ", ".join(f["failed"][:5]) + "."))
    up = f.get("updates")
    if up and up.get("security"):
        out.append(("warn", f"{up['security']} security updates are waiting: open Software Updater."))
    elif up and up.get("total", 0) >= 30:
        out.append(("warn", f"{up['total']} updates are waiting: open Software Updater."))
    if (f.get("uptime_days") or 0) >= 7:
        out.append(("warn", f"The PC has been on for {f['uptime_days']:.0f} days without a restart. "
                    "A restart often makes it quicker."))
    bat = f.get("battery") or {}
    if bat.get("health_percent") and bat["health_percent"] < 60:
        out.append(("warn", f"The battery holds only {bat['health_percent']}% of what it did when new."))
    if not any(level == "bad" for level, _ in out):
        out.append(("ok", "Nothing serious found." if out else "Everything looks healthy."))
    return out


def render(f):
    mark = {"bad": "❌", "warn": "⚠️ ", "ok": "✅"}
    lines = ["PC health check (only looked, changed nothing)", ""]
    lines += [f"{mark[level]} {text}" for level, text in verdicts(f)]
    mem = f["memory"]
    lines += ["", "Details",
              f"  System: {f['system'] or 'Linux'} (kernel {f['kernel']}), on for {f['uptime_days']} days",
              f"  Processor: {f['cpus']} cores, load {' / '.join(f'{x:.1f}' for x in f['load'])} (1 / 5 / 15 min)",
              f"  Memory: {size(mem['available'])} free of {size(mem['total'])}" +
              (f", swap used {size(mem['swap_total'] - mem['swap_free'])} of {size(mem['swap_total'])}"
               if mem["swap_total"] else "")]
    for d in f["disks"]:
        lines.append(f"  {d['name']} disk ({d['path']}): {d['used_percent']}% full, {size(d['free'])} free")
    if f["folders"]:
        lines.append("  Folders: " + ", ".join(f"{x['name']} {size(x['size'])}" for x in f["folders"]))
    lines.append("  Using the processor now: " + (", ".join(
        f"{a['name']} {a['cpu']:.0f}%" for a in f["busiest"] if a["cpu"] >= 1) or "nothing much"))
    lines.append("  Using the most memory: " + ", ".join(
        f"{a['name']} {size(a['memory'])}" + (f" ({a['count']} processes)" if a["count"] > 1 else "")
        for a in f["biggest"]))
    if f["temperatures"]:
        lines.append("  Temperature: " + ", ".join(f"{t['name']} {t['celsius']} °C" for t in f["temperatures"]))
    g = f["graphics"]
    driver = ("NVIDIA driver loaded" if g["nvidia_driver"] else "nouveau driver" if g["nouveau"]
              else "no NVIDIA driver") if g["nvidia_card"] else ""
    lines.append(f"  Graphics: {', '.join(g['cards']) or 'unknown'}" + (f" ({driver})" if driver else "") +
                 (f", {g['session']} session" if g["session"] else ""))
    nv = g.get("nvidia")
    if nv:
        lines.append(f"  NVIDIA: {nv['name']}, driver {nv['driver']}, {nv['celsius']} °C, {nv['busy_percent']}% busy, "
                     f"memory {nv['memory_used_mb']} / {nv['memory_total_mb']} MB")
    if f["battery"]:
        b = f["battery"]
        lines.append(f"  Battery: {b['percent']}% ({b['status']})" +
                     (f", health {b['health_percent']}%" if b.get("health_percent") else ""))
    up = f["updates"]
    lines.append("  Updates waiting: " + ("unknown" if up is None else str(up["total"]) +
                 (f" ({up['security']} security)" if up.get("security") else "")))
    lines.append("  Failed services: " + (", ".join(f["failed"]) or "none"))
    lines.append(f"  Serious errors since start: {f['errors']['count']}")
    lines += [f"    {line}" for line in f["errors"]["last"]]
    return "\n".join(lines)


def main():
    facts = gather()
    if "--json" in sys.argv[1:]:
        print(json.dumps(dict(facts, verdicts=verdicts(facts)), ensure_ascii=False, indent=1))
    else:
        print(render(facts))


if __name__ == "__main__":
    main()
