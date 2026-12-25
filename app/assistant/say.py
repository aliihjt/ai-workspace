#!/usr/bin/env python3
"""Reads a text aloud (from its input), Persian and English, on this PC. A sentence at a time, so it starts soon and can be long;
the next one is made while one plays. Ends when it was all said, or on SIGTERM. Exit 3: there is no voice yet."""
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from assistant import player, speakable, synthesize, tts_files  # noqa: E402

LONGEST, MOST = 260, 60_000


def parts(text):
    """Pieces a voice can say in one breath; a new one also where the language changes from line to line"""
    out = []
    for line in re.split(r"\n+", text[:MOST]):
        now = ""
        for sentence in re.split(r"(?<=[.!?؟…;؛:])(?=\s)", line):
            while len(sentence) > LONGEST:
                cut = max(sentence.rfind("،", 0, LONGEST), sentence.rfind(",", 0, LONGEST), sentence.rfind(" ", 0, LONGEST))
                cut = cut + 1 if cut > 0 else LONGEST
                out.append(now + sentence[:cut])
                now, sentence = "", sentence[cut:]
            if len(now) + len(sentence) > LONGEST:
                out.append(now)
                now = ""
            now += sentence
        out.append(now)
    return [p for p in (speakable(o) for o in out) if re.search(r"\w", p)]


def main():
    if not (tts_files("fa") or tts_files("en")) or not player():
        return 3
    pieces, ready, playing = parts(sys.stdin.read()), queue.Queue(maxsize=2), [None]

    with tempfile.TemporaryDirectory(prefix="aiw-say-") as folder:
        def stop(*_):
            if playing[0]:
                playing[0].terminate()
            shutil.rmtree(folder, ignore_errors=True)
            os._exit(0)
        signal.signal(signal.SIGTERM, stop)

        def make():
            for i, piece in enumerate(pieces):
                path = os.path.join(folder, f"{i}.wav")
                ready.put(path if synthesize(piece, path) else None)
            ready.put("")
        threading.Thread(target=make, daemon=True).start()
        while (path := ready.get()) != "":
            if path:
                playing[0] = subprocess.Popen(player() + [path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                playing[0].wait()
                os.unlink(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
