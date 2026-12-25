#!/usr/bin/env python3
"""Hears one question and ends (the lock screen, where the assistant itself does not run). Offline, as everywhere.
Out: JSON lines: level, state, heard, error. In: a line "stop" = use what was said so far. SIGTERM = forget it."""
import os
import signal
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from assistant import Listener, settings  # noqa: E402


def main():
    ears = Listener(lambda text, spoken: None, settings())
    signal.signal(signal.SIGTERM, lambda *_: ears.cancel())

    def commands():
        for line in sys.stdin:
            if line.strip() == "stop":
                ears.stop()
    threading.Thread(target=commands, daemon=True).start()
    ears.start("test")  # "test": the words are only told, nothing is asked
    while ears.busy():
        ears.thread.join(0.2)
    sys.stdout.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
