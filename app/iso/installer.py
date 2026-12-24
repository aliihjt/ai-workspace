#!/usr/bin/env python3
"""For make-iso.sh: the look of 4lii OS for Ubuntu's installer (its own way for that: /usr/share/desktop-provision).

installer.py ASSETS FOLDER #colour   writes whitelabel.yaml, images/ (the sign) and slides/ (shown while files are copied).

The installer can take a colour, pictures, slides and a window title from there. Its own sentences ("Welcome to Ubuntu") stay:
they are inside Ubuntu's signed app, which is not changed.
"""
import os
import re
import shutil
import sys

# title, text, points (only what is true in the app; the README and the website say the same)
SLIDES = [
    ("Welcome to 4lii OS", "A complete desktop with Claude built in. It is being copied to this computer now.",
     ["Free for everyone", "Built on Ubuntu, and independent from it", "Your computer starts again when this is done"], "sign.svg"),
    ("Hold the Windows key and talk", "Claude listens while you hold the key and answers when you let go. You can type too.",
     ["Your voice is turned into text on this computer", "Persian and English", "Claude asks before it changes something"], "claude.png"),
    ("One look for everything", "Pick a theme, and the desktop, the apps and their icons follow it.",
     ["Dark and light themes", "A dock, widgets and a control center", "Every part can be turned off"], "desktop.png"),
    ("One place for all settings", "The computer, the desktop and Claude are in one app: Settings.",
     ["4lii’s Taste: how your desktop looks and works", "Updates: what is new, now or every day", "Undo for what Claude changed"], "settings.png"),
    ("Almost there", "After the restart, a short welcome tour helps you sign in to Claude and pick your theme.",
     ["The voice files are already here", "Claude needs the internet to answer", "Settings › Updates keeps 4lii OS new"], "sign.svg"),
]

STYLE = """
body { height: 600px; }
table { padding: 9% 60px; height: 600px; }
.words { width: 370px; padding-right: 40px; }
.h1 { font-size: 34px; }
p { margin-bottom: 12px; }
.point { margin-bottom: 8px; }
.sign { width: 210px; }
.shot { width: 430px; }
"""


def slide(title, text, points, picture):
    lines = "\n".join(f'          <p class="point">• {p}</p>' for p in points)
    kind = "sign" if picture.endswith(".svg") else "shot"
    return f"""<html>
  <head>
    <style>{STYLE}</style>
  </head>
  <body>
    <table>
      <tr>
        <td class="words">
          <p class="h1">{title}</p>
          <p>{text}</p>
{lines}
        </td>
        <td>
          <img class="{kind}" src="{picture}" />
        </td>
      </tr>
    </table>
  </body>
</html>
"""


def shade(colour, by):
    parts = [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{min(255, max(0, round(p * by))):02x}" for p in parts)


def main():
    assets, folder, colour = sys.argv[1:4]
    images = os.path.join(folder, "images")
    os.makedirs(images, exist_ok=True)

    def read(name):
        with open(os.path.join(assets, name), encoding="utf-8") as f:
            return f.read()

    def write(path, text):
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)

    sign = read("4lii.svg").replace("#565d6e", shade(colour, 1.12)).replace("#2b2f3a", shade(colour, 0.8))
    write(os.path.join(images, "sign.svg"), sign)
    inside = re.search(r"<svg[^>]*>(.*)</svg>", sign, re.S)[1]
    name = re.search(r"<svg[^>]*>(.*)</svg>", read("4lii-name.svg"), re.S)[1]
    for file, ink in (("logo-light.svg", "#1d2733"), ("logo-dark.svg", "#ffffff")):
        write(os.path.join(images, file), f"""<svg xmlns="http://www.w3.org/2000/svg" width="236" height="96" viewBox="0 0 236 96">
  <g transform="scale(0.75)">{inside}</g>
  <g transform="translate(106 17) scale(1.1)">{name.replace("#fff", ink)}</g>
</svg>
""")
    signs = "".join(f'  {page}:\n    image: "sign.svg"\n    image-dark: "sign.svg"\n' for page in ("try-or-install", "done", "storage-icon"))
    theme = "".join(f'  {kind}:\n    accent-color: "{colour}"\n    elevated-button-color: "{colour}"\n    elevated-button-text-color: "#ffffff"\n'
                    for kind in ("light", "dark"))
    # nothing to choose (one system), and a newer installer that this look was not tried with
    hidden = "".join(f"  {page}:\n    visible: false\n" for page in ("source-selection", "refresh"))
    write(os.path.join(folder, "whitelabel.yaml"), f"""app-name: "Install 4lii OS"
theme:
{theme}pages:
  locale:
    image: "logo-light.svg"
    image-dark: "logo-dark.svg"
{signs}{hidden}""")

    for n, one in enumerate(SLIDES, 1):
        place = os.path.join(folder, "slides", str(n))
        os.makedirs(place, exist_ok=True)
        write(os.path.join(place, "slide_en_US.html"), slide(*one))
        picture = one[3]
        shutil.copy(os.path.join(images if picture == "sign.svg" else os.path.join(os.path.dirname(os.path.abspath(__file__)), "installer"), picture),
                    os.path.join(place, picture))


if __name__ == "__main__":
    main()
