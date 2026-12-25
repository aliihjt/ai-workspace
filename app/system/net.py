#!/usr/bin/env python3
"""The internet connection: another DNS server and the low-data mode. Only NetworkManager's own settings of the network in use, as this user.

    net.py state                JSON: {network, device, dns, servers, low, metered}
    net.py dns ID|ADDRESSES     sets the DNS server of this network ("auto": the one from before)
    net.py low on|off           the network counts as limited: updates, cloud files and backups of the system wait
"""
import ipaddress
import json
import os
import re
import subprocess
import sys

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
DNS_FILE, LOW_FILE = os.path.join(DATA, "dns.json"), os.path.join(DATA, "low-data.json")
SERVERS = {
    "cloudflare": ("Cloudflare", "Quick", ["1.1.1.1", "1.0.0.1"], ["2606:4700:4700::1111", "2606:4700:4700::1001"]),
    "quad9": ("Quad9", "Stops known dangerous sites", ["9.9.9.9", "149.112.112.112"], ["2620:fe::fe", "2620:fe::9"]),
    "adguard": ("AdGuard", "Stops many ads", ["94.140.14.14", "94.140.15.15"], ["2a10:50c0::ad1:ff", "2a10:50c0::ad2:ff"]),
    "shecan": ("Shecan", "Iranian, for services that close Iran out", ["178.22.122.100", "185.51.200.2"], []),
    "electro": ("Electro", "Iranian, for games and services", ["78.157.42.100", "78.157.42.101"], []),
    "radar": ("Radar Game", "Iranian, for games", ["10.202.10.10", "10.202.10.11"], []),
}
KEYS = ("ipv4.dns", "ipv4.ignore-auto-dns", "ipv6.dns", "ipv6.ignore-auto-dns")


class Failed(Exception):
    pass


def run(*args):
    try:
        p = subprocess.run(args, capture_output=True, text=True, timeout=60, env=dict(os.environ, LC_ALL="C"), check=False)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise Failed(str(e)) from e
    if p.returncode:
        raise Failed(re.sub(r"^Error: ", "", (p.stderr or p.stdout).strip().split("\n")[-1]) or "It did not work.")
    return p.stdout


def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def write(path, what):
    os.makedirs(DATA, exist_ok=True)
    with open(path + ".new", "w", encoding="utf-8") as f:
        json.dump(what, f, ensure_ascii=False)
    os.replace(path + ".new", path)


def network():
    """(uuid, name, device) of the network that carries the internet; a VPN lies on top of one, so it is not meant"""
    for line in run("nmcli", "-t", "-e", "yes", "-f", "UUID,TYPE,DEVICE,NAME", "connection", "show", "--active").splitlines():
        uuid, kind, device, name = re.split(r"(?<!\\):", line, maxsplit=3)
        if kind in ("802-11-wireless", "802-3-ethernet", "gsm", "cdma", "bluetooth"):
            return uuid, re.sub(r"\\(.)", r"\1", name), device
    raise Failed("No network is connected.")


def get(uuid, *keys):
    out = run("nmcli", "-g", ",".join(keys), "-e", "no", "connection", "show", uuid).split("\n")
    return dict(zip(keys, (v.strip() for v in out)))


def put(uuid, device, values):
    run("nmcli", "connection", "modify", uuid, *(x for k, v in values.items() for x in (k, v)))
    try:
        run("nmcli", "device", "reapply", device)       # without losing the connection
    except Failed:
        run("nmcli", "connection", "up", uuid)


def dns(wish):
    uuid, _name, device = network()
    saved = read(DNS_FILE)
    if wish == "auto":
        before = saved.pop(uuid, {}).get("before") or dict(zip(KEYS, ("", "no", "", "no")))
        put(uuid, device, before)
    else:
        if wish in SERVERS:
            four, six = SERVERS[wish][2:]
        else:
            try:
                all_ = [ipaddress.ip_address(a) for a in re.split(r"[\s,;]+", wish.strip()) if a]
            except ValueError as e:
                raise Failed("That is not an address like 1.1.1.1.") from e
            four, six = [str(a) for a in all_ if a.version == 4], [str(a) for a in all_ if a.version == 6]
            if not four and not six:
                raise Failed("Write one or two addresses.")
        before = saved.get(uuid, {}).get("before") or get(uuid, *KEYS)
        # both kinds stop asking the provider's server, or half of the questions would still go there
        put(uuid, device, dict(zip(KEYS, (" ".join(four), "yes", " ".join(six), "yes"))))
        saved[uuid] = {"before": before, "dns": wish}
    write(DNS_FILE, saved)


def clouds():
    out = run("systemctl", "--user", "list-units", "--plain", "--no-legend", "--state=active,activating", "aiw-cloud-*.service")
    return [line.split()[0] for line in out.splitlines() if line.strip()]


def low(on):
    saved = read(LOW_FILE)
    if on:
        uuid, _name, device = network()
        if saved.get("on"):
            low(False)
            saved = {}
        before = get(uuid, "connection.metered")["connection.metered"]
        put(uuid, device, {"connection.metered": "yes"})
        paused = []
        try:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import cloud
            names = {cloud.unit(n): n for n in cloud.config().sections()}
            for unit in clouds():
                if not cloud.unsent(names.get(unit, "")):       # what is still on its way goes first
                    run("systemctl", "--user", "stop", unit)
                    paused.append(unit)
        except (Failed, ImportError):
            pass
        write(LOW_FILE, {"on": True, "uuid": uuid, "device": device, "before": before, "paused": paused})
        return
    try:
        if saved.get("uuid"):
            run("nmcli", "connection", "modify", saved["uuid"], "connection.metered", saved.get("before") or "unknown")
            run("nmcli", "device", "reapply", saved.get("device", ""))
    except Failed:
        pass    # another network by now, or this one was deleted
    for unit in saved.get("paused", []):
        try:
            run("systemctl", "--user", "start", "--no-block", unit)
        except Failed:
            pass
    write(LOW_FILE, {"on": False})


def state():
    out = {"servers": [{"id": k, "name": v[0], "about": v[1]} for k, v in SERVERS.items()], "low": bool(read(LOW_FILE).get("on")), "network": "", "dns": "auto"}
    try:
        uuid, out["network"], out["device"] = network()
        out["dns"] = read(DNS_FILE).get(uuid, {}).get("dns", "auto")
        out["metered"] = run("nmcli", "-g", "GENERAL.METERED", "device", "show", out["device"]).strip()
    except Failed:
        pass
    return out


def main():
    args = sys.argv[1:]
    try:
        if args[:1] == ["dns"] and len(args) == 2:
            dns(args[1])
        elif args[:1] == ["low"] and args[1:] in (["on"], ["off"]):
            low(args[1] == "on")
        elif args != ["state"]:
            print(__doc__)
            return 1
        print(json.dumps(state(), ensure_ascii=False))
    except Failed as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
