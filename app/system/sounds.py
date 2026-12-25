#!/usr/bin/env python3
"""Background sounds, made on this PC from noise: nothing is downloaded, nothing is recorded.

    sounds.py rain|sea|wind|fire|cafe    plays it without an end, until its input closes (or the program is stopped)

Each one is made once (a few seconds of work) and kept in $DATA/sounds; its end runs into its beginning, so no gap is heard."""
import array
import math
import os
import random
import shutil
import subprocess
import sys
import threading

RATE = 22050
LONG, JOIN = 24, 3    # seconds, and how many of them the end and the beginning share
FOLDER = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "sounds")
VERSION = 1


def swell(n, slowest, quickest, r):
    """A slow line between 0 and 1 that comes and goes, one value for each sample."""
    points, at = [(0, r.random())], 0
    while at < n:
        at += int(r.uniform(quickest, slowest) * RATE)
        points.append((at, r.random()))
    out = array.array("f", bytes(4 * n))
    for (a, x), (b, y) in zip(points, points[1:]):
        for i in range(a, min(b, n)):
            t = (i - a) / (b - a)
            out[i] = x + (y - x) * t * t * (3 - 2 * t)
    return out


def rain(n, r):
    out, low, deep = array.array("f", bytes(4 * n)), 0.0, 0.0
    gust = swell(n, 7, 3, r)
    for i in range(n):
        x = r.random() * 2 - 1
        low += 0.45 * (x - low)
        deep += 0.02 * (x - deep)
        out[i] = (low - deep) * (0.34 + 0.14 * gust[i])
    for _ in range(LONG * 38):    # drops that are near
        at, size, pitch = r.randrange(n - 900), r.uniform(0.05, 0.3) ** 1.5, r.uniform(900, 3800)
        for i in range(700):
            out[at + i] += size * math.exp(-i / 110) * math.sin(6.283 * pitch * i / RATE * (1 + i / 4000))
    return out


def sea(n, r):
    out, low, high, deep = array.array("f", bytes(4 * n)), 0.0, 0.0, 0.0
    waves, at = array.array("f", bytes(4 * n)), -4 * RATE
    while at < n:    # each wave comes slowly, breaks, and runs back
        long, tall = int(r.uniform(6, 9) * RATE), r.uniform(0.6, 1)
        for i in range(max(0, -at), min(long, n - at)):
            t = i / long
            waves[at + i] += tall * ((t / 0.4) ** 2.4 if t < 0.4 else ((1 - t) / 0.6) ** 1.7)
        at += int(long * r.uniform(0.6, 0.8))
    for i in range(n):
        x, w = r.random() * 2 - 1, min(waves[i], 1.2)
        low += (0.03 + 0.16 * w) * (x - low)
        high += 0.5 * (x - high)
        deep += 0.008 * (x - deep)
        out[i] = low * (0.5 + 1.3 * w) + (high - low) * 0.1 * w * w + deep * 1.6
    return out


def wind(n, r):
    out, a, b = array.array("f", bytes(4 * n)), 0.0, 0.0
    strong, turn = swell(n, 5, 1.5, r), swell(n, 4, 1, r)
    for i in range(n):    # noise through a filter that wanders
        f = 2 * math.sin(math.pi * (170 + 520 * strong[i] * (0.5 + turn[i])) / RATE)
        high = (r.random() * 2 - 1) - b - 0.32 * a
        a += f * high
        b += f * a
        out[i] = (a * 0.5 + b * 0.4) * (0.25 + 0.9 * strong[i])
    return out


def fire(n, r):
    out, low, deep = array.array("f", bytes(4 * n)), 0.0, 0.0
    burn = swell(n, 2, 0.4, r)
    for i in range(n):
        x = r.random() * 2 - 1
        low += 0.06 * (x - low)
        deep += 0.006 * (x - deep)
        out[i] = (low - deep) * (0.5 + 0.5 * burn[i]) + deep * 2.4
    for _ in range(LONG * 11):    # crackles, some of them in groups
        at = r.randrange(n - 4000)
        for _again in range(r.choice((1, 1, 1, 2, 4))):
            size, short = r.uniform(0.08, 0.75) ** 1.8, r.uniform(12, 70)
            for i in range(300):
                out[at + i] += size * math.exp(-i / short) * (r.random() * 2 - 1)
            at = min(at + r.randrange(200, 900), n - 400)
    return out


def cafe(n, r):
    """People who talk at other tables: voices without words, dull as through a room, and a cup now and then."""
    half = n // 2 + 1
    room = array.array("f", bytes(4 * half))
    rate = RATE / 2
    for _voice in range(9):
        pitch, loud, i = r.choice((r.uniform(95, 140), r.uniform(170, 230))), r.uniform(0.35, 1), int(r.uniform(0, 1.5) * rate)
        phase = 0.0
        y = [[0.0, 0.0], [0.0, 0.0]]
        while i < half:
            if r.random() < 0.13:    # listening now
                i += int(r.uniform(0.7, 3) * rate)
                continue
            long = int(r.uniform(0.09, 0.26) * rate)
            tone, first, second = pitch * r.uniform(0.85, 1.2), r.uniform(300, 750), r.uniform(850, 1900)
            parts = [(2 * k * math.cos(6.283 * f / rate), -k * k, 1 - k) for f, k in ((first, 0.965), (second, 0.955))]
            for j in range(min(long, half - i)):
                phase += tone / rate
                if phase >= 1:
                    phase -= 1
                x = (1 - 2 * phase) * 0.6 + (r.random() - 0.5) * 0.3
                said = 0.0
                for (c1, c2, gain), past in zip(parts, y):
                    v = gain * x + c1 * past[0] + c2 * past[1]
                    past[1], past[0] = past[0], v
                    said += v
                room[i + j] += loud * said * math.sin(math.pi * j / long)
            i += long + int(r.uniform(0, 0.06) * rate)
    walls = [(int(rate * t), g) for t, g in ((0.031, 0.22), (0.047, 0.18), (0.071, 0.14), (0.113, 0.1))]
    out, low, air = array.array("f", bytes(4 * n)), 0.0, 0.0
    for i in range(half):
        v = room[i] + sum(g * room[i - d] for d, g in walls if i >= d)
        low += 0.42 * (v - low)
        room[i] = low if i < walls[-1][0] else low + 0.18 * room[i - walls[-1][0]]
    for i in range(n):
        air += 0.05 * (r.random() * 2 - 1 - air)
        out[i] = (room[i // 2] + room[(i + 1) // 2]) * 0.5 + air * 0.35
    for _ in range(LONG // 3):    # cups and spoons
        at, pitch, size = r.randrange(n - 9000), r.uniform(1900, 3600), r.uniform(0.04, 0.13)
        for i in range(8000):
            out[at + i] += size * math.exp(-i / 1300) * (math.sin(6.283 * pitch * i / RATE) + 0.6 * math.sin(6.283 * pitch * 2.63 * i / RATE))
    return out


SOUNDS = {"rain": rain, "sea": sea, "wind": wind, "fire": fire, "cafe": cafe}


def make(name, seed=4):
    """The sound as 16-bit samples, its end faded into its beginning."""
    n, share = (LONG + JOIN) * RATE, JOIN * RATE
    raw = SOUNDS[name](n, random.Random(seed))
    for i in range(share):
        t = i / share
        raw[i] = raw[i] * math.sqrt(t) + raw[n - share + i] * math.sqrt(1 - t)
    body = raw[:n - share]
    middle = sum(body) / len(body)
    mean = math.sqrt(sum((v - middle) ** 2 for v in body) / len(body)) or 1
    level = 0.11 / mean    # all of them equally loud
    return array.array("h", (int(32767 * math.tanh((v - middle) * level)) for v in body))


def data(name):
    path = os.path.join(FOLDER, f"{name}-{VERSION}.pcm")
    try:
        with open(path, "rb") as f:
            got = f.read()
        if len(got) == LONG * RATE * 2:
            return got
    except OSError:
        pass
    got = make(name).tobytes()
    os.makedirs(FOLDER, exist_ok=True)
    with open(path + ".new", "wb") as f:
        f.write(got)
    os.replace(path + ".new", path)
    return got


def player():
    if shutil.which("paplay"):
        return ["paplay", "--raw", f"--rate={RATE}", "--channels=1", "--format=s16le", "--client-name=Background sounds", "--stream-name=Background sounds"]
    return ["pw-cat", "-p", "--raw", "--rate", str(RATE), "--channels", "1", "--format", "s16", "-"]


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in SOUNDS:
        print(__doc__)
        return 1
    # the desktop went away: so does the sound
    threading.Thread(target=lambda: (sys.stdin.buffer.read(), os._exit(0)), daemon=True).start()
    os.nice(5)
    sound = data(sys.argv[1])
    print("playing", flush=True)
    out = subprocess.Popen(player(), stdin=subprocess.PIPE)
    try:
        while True:
            for at in range(0, len(sound), 8192):
                out.stdin.write(sound[at:at + 8192])
    except (BrokenPipeError, KeyboardInterrupt):
        return 1
    finally:
        out.kill()


if __name__ == "__main__":
    sys.exit(main())
