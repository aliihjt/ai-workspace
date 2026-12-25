#!/usr/bin/env python3
"""Which app uses the camera. The kernel tells when a camera is opened or closed (inotify), so nothing is asked in between.
Writes a line of JSON for each change: {"camera": ["firefox", …]} (program names). Ends when its input closes."""
import ctypes
import glob
import json
import os
import re
import select
import struct
import subprocess
import sys
import time

OPEN, CLOSE, CREATE, ATTRIB = 0x20, 0x08 | 0x10, 0x100, 0x04
GO_BETWEENS = {"pipewire", "wireplumber", "pipewire-media-session"}


def cameras():
    return glob.glob("/dev/video[0-9]*")


def holders(devices):
    """The programs of this user that have one of the devices open: {name: pid}"""
    out, wanted = {}, set(devices)
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            for fd in os.listdir(f"/proc/{pid}/fd"):
                if os.readlink(f"/proc/{pid}/fd/{fd}") in wanted:
                    with open(f"/proc/{pid}/comm", encoding="utf-8", errors="replace") as f:
                        out[name_of(pid, f.read().strip())] = int(pid)
                    break
        except OSError:
            pass    # gone, or not ours
    return out


def name_of(pid, comm):
    """A browser's camera process is called "VideoCapture" or "MainThread"; its program file says who it is"""
    if comm in GO_BETWEENS:
        return comm
    try:
        exe = os.path.basename(os.readlink(f"/proc/{pid}/exe")).removesuffix(" (deleted)")
        return comm if re.match(r"python|gjs|node|electron|bwrap", exe) else exe
    except OSError:
        return comm


def through_pipewire(dump):
    """Apps that get a camera's picture through PipeWire (it holds the camera then)"""
    nodes, links, clients = {}, [], {}
    for o in dump:
        info = o.get("info") or {}
        props = info.get("props") or {}
        if o.get("type", "").endswith(":Node"):
            nodes[o["id"]] = props
        elif o.get("type", "").endswith(":Link"):
            links.append((info.get("output-node-id"), info.get("input-node-id")))
        elif o.get("type", "").endswith(":Client"):
            clients[o["id"]] = props
    out = set()
    for source, sink in links:
        if nodes.get(source, {}).get("media.class") == "Video/Source" and (nodes[source].get("device.api") or "").startswith(("v4l2", "libcamera")):
            app = {**clients.get(nodes.get(sink, {}).get("client.id"), {}), **nodes.get(sink, {})}
            out.add(app.get("application.process.binary") or app.get("application.name") or app.get("node.name") or "An app")
    return out


def using():
    found = set(holders(cameras()))
    if found & GO_BETWEENS:
        found -= GO_BETWEENS
        try:
            found |= through_pipewire(json.loads(subprocess.run(["pw-dump"], capture_output=True, timeout=5, check=True).stdout))
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    return sorted(found)


def main():
    libc = ctypes.CDLL(None, use_errno=True)
    watch = libc.inotify_init1(0o2000000)
    libc.inotify_add_watch(watch, b"/dev", CREATE | ATTRIB)
    seen, last = set(), None

    def look():
        nonlocal last
        for path in cameras():
            if path not in seen and libc.inotify_add_watch(watch, path.encode(), OPEN | CLOSE) >= 0:
                seen.add(path)
        seen.intersection_update(cameras())
        now = using()
        if now != last:
            last = now
            print(json.dumps({"camera": now}), flush=True)

    look()
    while True:
        ready, _, _ = select.select([watch, sys.stdin], [], [])
        if sys.stdin in ready and not sys.stdin.buffer.read1(100):
            return
        if watch in ready:
            data, at, ours = os.read(watch, 65536), 0, False
            while at < len(data):
                _wd, _mask, _cookie, length = struct.unpack_from("iIII", data, at)
                name = data[at + 16:at + 16 + length].rstrip(b"\0")
                ours |= not name or name.startswith(b"video")
                at += 16 + length
            if ours:
                time.sleep(0.4)     # it is opened and closed a few times while an app looks for its camera
                look()


if __name__ == "__main__":
    main()
