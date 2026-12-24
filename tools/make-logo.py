#!/usr/bin/env python3
"""Draws the sign of 4lii OS, an open "4" of three round strokes, as filled shapes (icon loaders colour only fills)."""
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STROKES = [((6.9, 2.4), (2.9, 9.9)), ((2.9, 9.9), (13.1, 9.9)), ((10.1, 6.3), (10.1, 13.6))]  # in a 16 x 16 box
WIDTH = 2.0


def sign(scale=1.0, dx=0.0, dy=0.0, width=WIDTH):
    """Each stroke is a bar with round ends; all are drawn the same way round, so where they cross stays filled."""
    out, r = [], width / 2
    for (x1, y1), (x2, y2) in STROKES:
        n = math.hypot(x2 - x1, y2 - y1)
        nx, ny = -(y2 - y1) / n * r, (x2 - x1) / n * r
        p = [(x1 + nx, y1 + ny), (x2 + nx, y2 + ny), (x2 - nx, y2 - ny), (x1 - nx, y1 - ny)]
        q = [f"{x * scale + dx:.2f} {y * scale + dy:.2f}" for x, y in p]
        a = f"A{r * scale:.2f} {r * scale:.2f} 0 0 0 "
        out.append(f"M{q[0]}L{q[1]}{a}{q[2]}L{q[3]}{a}{q[0]}z")
    return "".join(out)


def tile(size=128):
    s = 5.0
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#565d6e"/>
      <stop offset="1" stop-color="#2b2f3a"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="112" height="112" rx="26" fill="url(#g)"/>
  <path fill="#fff" d="{sign(s, 64 - 8 * s, 64 - 8 * s)}"/>
</svg>
'''


def write(path, text):
    with open(os.path.join(ROOT, *path.split("/")), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


if __name__ == "__main__":
    write("app/assets/4lii-symbolic.svg", f'''<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <path fill="#2e3436" d="{sign()}"/>
</svg>
''')
    write("app/assets/4lii.svg", tile())
    write("docs/4lii-os.svg", tile(160).replace("#565d6e", "#4aa3cf").replace("#2b2f3a", "#0f6c9c").replace('rx="26"', 'rx="37"'))
