#!/usr/bin/env python3
"""Live captions: what this PC is playing, as text, on this PC only.  captions.py [--english]

Listens to the sound output (never the microphone), cuts it where people pause, and hears each piece with the offline
Whisper of the assistant. Writes one JSON line each: {"state": …}, {"text": …}, {"error": …}. Ends with its input.
"""
import array
import json
import math
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import assistant  # noqa: E402  pylint: disable=wrong-import-position

RATE, CHUNK = 16000, 3200          # 100 ms of 16-bit mono
QUIET, PAUSE, LONGEST, SHORTEST = 0.004, 4, 60, 6   # loudness; tenths of a second


def say(**fields):
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def player_sound():
    if os.environ.get("AIW_CAPTIONS"):  # tests play a file
        return os.environ["AIW_CAPTIONS"].split()
    if shutil.which("parecord"):
        return ["parecord", "--device=@DEFAULT_MONITOR@", "--raw", "--rate=16000", "--channels=1", "--format=s16le", "--latency-msec=100"]
    if shutil.which("pw-record"):
        return ["pw-record", "-P", "{ stream.capture.sink=true }", "--rate", "16000", "--channels", "1", "--format", "s16", "-"]
    return None


def pieces(read):
    """Cuts the sound: a piece ends at a short pause, or after a few seconds of talking without one."""
    audio, quiet = bytearray(), 0
    while True:
        chunk = read(CHUNK)
        if not chunk:
            if len(audio) >= SHORTEST * CHUNK:
                yield bytes(audio)
            return
        samples = array.array("h", chunk[: len(chunk) // 2 * 2])
        loud = math.sqrt(sum(s * s for s in samples) / max(1, len(samples))) / 32768 > QUIET
        if not audio and not loud:
            continue
        audio += chunk
        quiet = 0 if loud else quiet + 1
        if quiet >= PAUSE or len(audio) >= LONGEST * CHUNK:
            if len(audio) - quiet * CHUNK >= SHORTEST * CHUNK:
                yield bytes(audio)
            audio, quiet = bytearray(), 0


def main():
    conf = assistant.settings()
    english = "--english" in sys.argv
    cmd, hearing = player_sound(), conf.get("hearing", "accurate")
    if not cmd or not assistant.voice_files(hearing):
        say(error="Voice isn't installed. Run 4lii OS's Setup.sh again.")
        return
    todo = queue.Queue()
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def listen():
        for piece in pieces(proc.stdout.read):
            while todo.qsize() >= 2:  # this PC can't keep up: rather miss a sentence than fall behind
                try:
                    todo.get_nowait()
                except queue.Empty:
                    break
            todo.put(piece)
        todo.put(None)

    def watch():  # the desktop closes our input when the captions are turned off
        sys.stdin.read()
        proc.terminate()
        os._exit(0)

    threading.Thread(target=listen, daemon=True).start()
    if "--test" not in sys.argv:
        threading.Thread(target=watch, daemon=True).start()
    say(state="listening")
    slow, last = 0, ""
    while (piece := todo.get()) is not None:
        fd, path = tempfile.mkstemp(prefix="aiw-captions-", suffix=".wav")
        os.close(fd)
        began = time.monotonic()
        try:
            with wave.open(path, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(RATE)
                w.writeframes(piece)
            text = assistant.clean_heard(assistant.transcribe(path, hearing, conf.get("hearlang", "auto") if not english else "auto",
                                                              task="translate" if english else "transcribe"))
        except (OSError, subprocess.SubprocessError):
            text = ""
        finally:
            os.unlink(path)
        slow = slow + 1 if time.monotonic() - began > len(piece) / RATE / 2 else 0
        if slow >= 2 and hearing != "fast":  # too slow with the accurate one
            hearing = "fast"
        if text and text != last:  # Whisper repeats itself on music
            say(text=text)
            last = text
    proc.wait()


if __name__ == "__main__":
    main()
