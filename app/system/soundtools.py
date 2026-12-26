#!/usr/bin/env python3
"""pactl, paplay and parecord in a folder of ours: Zorin OS has PipeWire, but not these small tools for it.

soundtools.py FOLDER    (install_sound_tools in common.sh)

Settings › Sound, the recorder, background sounds and hearing use them. It is Ubuntu's own package: apt downloads and checks it, and
only its two programs are copied. No root, nothing in the system changes.
"""
import glob
import os
import shutil
import subprocess
import sys
import tempfile

PACKAGE = "pulseaudio-utils"


def main():
    to = sys.argv[1]
    os.makedirs(to, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="4lii-sound-") as tmp:
        quiet = {"cwd": tmp, "stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "check": True}
        try:
            subprocess.run(["apt-get", "download", PACKAGE], **quiet)
            subprocess.run(["dpkg", "-x", glob.glob(os.path.join(tmp, "*.deb"))[0], os.path.join(tmp, "root")], **quiet)
            for name in ("pactl", "pacat"):
                new = os.path.join(to, name + ".new")
                shutil.copy(os.path.join(tmp, "root", "usr", "bin", name), new)
                os.replace(new, os.path.join(to, name))
        except (OSError, IndexError, subprocess.CalledProcessError):
            return 1
    for name in ("parec", "parecord", "paplay"):  # one program, which looks at its name
        if not os.path.lexists(os.path.join(to, name)):
            os.symlink("pacat", os.path.join(to, name))
    return 0


if __name__ == "__main__":
    sys.exit(main())
