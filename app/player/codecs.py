#!/usr/bin/env python3
"""The part GStreamer needs for more kinds of music and videos (AAC, H.264, H.265 …):  codecs.py get
From the system's own package servers, unpacked for this user only in $DATA/player/codecs; `aiw play` looks there."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "system"))
import unpack  # noqa: E402

HOME = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "player", "codecs")


def main():
    if sys.argv[1:] != ["get"]:
        sys.exit("Usage: codecs.py get")
    try:
        os.makedirs(HOME, exist_ok=True)
        unpack.get(HOME, ["gstreamer1.0-libav"])
        with open(os.path.join(HOME, "libraries"), "w", encoding="utf-8") as f:
            f.write(unpack.libraries(HOME))
        print(json.dumps({"ok": True}))
    except (unpack.Failed, OSError) as e:
        print(json.dumps({"error": str(e)}))


if __name__ == "__main__":
    main()
