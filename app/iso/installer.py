#!/usr/bin/env python3
"""For make-iso.sh: the pages that Zorin's installer shows while it copies files (its slideshow folder is made for that).

installer.py ASSETS FILE.html #colour   writes one page with all slides and their pictures in it.

One file, with the name of Zorin's: so nothing of it stays on the installed PC. The installer's other pages are its own; they take
the name of the system from the ISO's .disk/info.
"""
import base64
import html
import os
import sys

# title, text, points (only what is true in the app; the README and the website say the same)
SLIDES = [
    ("Welcome to 4lii OS", "A complete desktop with Claude built in. It is being copied to this computer now.",
     ["Free for everyone", "Open source: you can see and change everything", "Your computer starts again when this is done"], "sign.svg"),
    ("Hold the Windows key and talk", "Claude listens while you hold the key and answers when you let go. You can type too.",
     ["Your voice is turned into text on this computer", "Persian and English", "Claude asks before it changes something"], "claude.png"),
    ("One look for everything", "Pick a theme, and the desktop, the apps and their icons follow it.",
     ["Dark and light themes", "A dock, widgets and a control center", "Every part can be turned off"], "desktop.png"),
    ("One place for all settings", "The computer, the desktop and Claude are in one app: Settings.",
     ["4lii’s Taste: how your desktop looks and works", "Updates: what is new, now or every day", "Undo for what Claude changed"], "settings.png"),
    ("Almost there", "After the restart, a short welcome tour helps you sign in to Claude and pick your theme.",
     ["The voice files are already here", "Claude needs the internet to answer", "Settings › Updates keeps 4lii OS new"], "sign.svg"),
]

# the size of the installer's window for it is in slideshow.conf: 752 x 442
STYLE = """
* { box-sizing: border-box; margin: 0; }
html, body { width: 100%; height: 100%; overflow: hidden; }
body { background: BACK; color: #fff; font: 15px/1.45 Inter, Ubuntu, sans-serif; -webkit-user-select: none; cursor: default; }
section { position: absolute; inset: 0 0 40px; padding: 26px 36px 0; display: none; align-items: center; gap: 30px; }
section.on { display: flex; }
.words { flex: 1; }
h1 { font-size: 25px; line-height: 1.2; margin-bottom: 12px; }
p { color: #d5dbe3; margin-bottom: 14px; }
ul { list-style: none; padding: 0; }
li { padding-left: 18px; margin-bottom: 7px; position: relative; }
li::before { content: ""; position: absolute; left: 0; top: 8px; width: 7px; height: 7px; border-radius: 50%; background: COLOUR; }
.shot { width: 360px; border-radius: 12px; }
.sign { width: 170px; margin: 0 40px; }
nav { position: absolute; bottom: 14px; left: 0; right: 0; display: flex; justify-content: center; gap: 9px; }
nav button { width: 9px; height: 9px; padding: 0; border: 0; border-radius: 50%; background: #ffffff55; }
nav button.on { background: #fff; }
"""
SCRIPT = """
const slides = [...document.querySelectorAll('section')], dots = [...document.querySelectorAll('nav button')];
let at = 0, timer = 0;
function show(n) {
    at = n % slides.length;
    slides.forEach((s, i) => s.classList.toggle('on', i === at));
    dots.forEach((d, i) => d.classList.toggle('on', i === at));
    clearTimeout(timer);
    timer = setTimeout(() => show(at + 1), 14000);
}
dots.forEach((d, i) => (d.onclick = () => show(i)));
show(0);
"""


def slide(title, text, points, picture):
    lines = "".join(f"<li>{html.escape(p)}</li>" for p in points)
    kind = "sign" if picture.startswith("data:image/svg") else "shot"
    return f'<section><div class="words"><h1>{html.escape(title)}</h1><p>{html.escape(text)}</p><ul>{lines}</ul></div><img class="{kind}" src="{picture}" alt=""></section>\n'


def shade(colour, by, to=0):
    parts = [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{min(255, max(0, round(p * by + to))):02x}" for p in parts)


def main():
    assets, out, colour = sys.argv[1:4]

    def data(path, kind, change=lambda b: b):
        with open(path, "rb") as f:
            return f"data:image/{kind};base64,{base64.b64encode(change(f.read())).decode()}"

    def sign(svg):
        return svg.decode().replace("#565d6e", shade(colour, 1.12)).replace("#2b2f3a", shade(colour, 0.8)).encode()
    here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "installer")
    pictures = {"sign.svg": data(os.path.join(assets, "4lii.svg"), "svg+xml", sign)}
    for name in {s[3] for s in SLIDES} - {"sign.svg"}:
        pictures[name] = data(os.path.join(here, name), "png")
    style = STYLE.replace("BACK", shade(colour, 0.16, 12)).replace("COLOUR", colour)
    slides = "".join(slide(*s[:3], pictures[s[3]]) for s in SLIDES)
    dots = "".join("<button></button>" for _ in SLIDES)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(f'<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>4lii OS</title><style>{style}</style></head>\n<body>\n{slides}<nav>{dots}</nav>\n<script>{SCRIPT}</script>\n</body></html>\n')


if __name__ == "__main__":
    main()
