#!/usr/bin/python3
"""Runs inside the browser's sandbox: hands one question of our extension to the socket of browser.py, and the answer back
(Chromium's native messaging: a length of 4 bytes, then JSON)."""
import json
import os
import socket
import struct
import sys


def main():
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        return
    raw = sys.stdin.buffer.read(struct.unpack("=I", head)[0])
    reply = b""
    try:
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(170)
            s.connect(os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "aiworkspace-browser", "claude.sock"))
            s.sendall(raw)
            s.shutdown(socket.SHUT_WR)
            while part := s.recv(65536):
                reply += part
        json.loads(reply)
    except (OSError, ValueError):
        reply = json.dumps({"ok": False, "error": "Claude can’t be reached. Close the browser and open it again."}).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(reply)) + reply)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
