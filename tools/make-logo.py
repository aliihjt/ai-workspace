#!/usr/bin/env python3
"""Draws the sign of 4lii OS, an open "4" of three round strokes, as filled shapes (icon loaders colour only fills)."""
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STROKES = [((6.9, 2.4), (2.9, 9.9)), ((2.9, 9.9), (13.1, 9.9)), ((10.1, 6.3), (10.1, 13.6))]  # in a 16 x 16 box
WIDTH = 2.0
FONT = "/usr/share/fonts/opentype/inter/InterDisplay-SemiBold.otf"  # package fonts-inter (OFL)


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


def name(size):
    """The words "4lii OS" as shapes, so that no font is needed where they are shown. Returns the path and its width."""
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.pens.transformPen import TransformPen
    from fontTools.ttLib import TTFont
    font = TTFont(FONT)
    glyphs, names, k = font.getGlyphSet(), font.getBestCmap(), size / font["head"].unitsPerEm
    pen, x = SVGPathPen(glyphs, ntos=lambda v: f"{v:.2f}"), 0.0
    for c in "4lii OS":
        glyphs[names[ord(c)]].draw(TransformPen(pen, (k, 0, 0, -k, x, size)))
        x += glyphs[names[ord(c)]].width * k
    return pen.getCommands(), x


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
    # the boot screen and the log-in screen (app/boot): white, on a dark background
    path, width = name(40)
    write("app/assets/4lii-name.svg", f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="52" viewBox="0 0 {width:.2f} 52">
  <path fill="#fff" d="{path}"/>
</svg>
''')
    path, width = name(30)
    write("app/assets/4lii-login.svg", f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width + 50:.0f}" height="48" viewBox="0 0 {width + 50:.2f} 48">
  <path fill="#fff" d="{sign(2.5, 0, 4)}"/>
  <path fill="#fff" transform="translate(48 5)" d="{path}"/>
</svg>
''')
