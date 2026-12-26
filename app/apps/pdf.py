#!/usr/bin/env python3
"""PDFs for Documents, with the programs the system has (poppler-utils, Ghostscript). The file itself never changes.

    pdf.py recent                 {"files": [[path, seconds], …]}: the PDFs in Documents, Downloads and on the desktop
    pdf.py info FILE              {"pages": [[width, height], …], "title"} or {"locked": true} (its password comes on stdin)
    pdf.py words FILE             a line a page: {"page", "words": [[x0, y0, x1, y1, "word"], …]}, in parts of the page (0…1)
    pdf.py save FILE OUT < JSON   a copy with the marks in it: [{"page", "boxes": [[x0, y0, x1, y1], …], "note"}] › {"ok"}"""
import html
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "files"))
import tidy  # noqa: E402

MOST = 300
WORD = re.compile(r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">(.*?)</word>', re.S)
YELLOW = "1 0.86 0.25"


def say(**what):
    print(json.dumps(what, ensure_ascii=False), flush=True)


def run(args, timeout=60):
    return subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=timeout, check=False, env=dict(os.environ, LC_ALL="C.UTF-8"))


def key():
    word = "" if sys.stdin.isatty() else sys.stdin.readline().rstrip("\n")
    return ["-upw", word] if word else []


def recent():
    out = {}
    for name in ("DOCUMENTS", "DOWNLOAD", "DESKTOP"):
        top = tidy.user_dir(name)
        if os.path.realpath(top) == os.path.realpath(tidy.HOME):
            continue
        for folder, dirs, files in os.walk(top):
            dirs[:] = [d for d in dirs if not d.startswith(".")] if folder[len(top):].count(os.sep) < 4 else []
            for f in files:
                if f.lower().endswith(".pdf") and not f.startswith("."):
                    path = os.path.join(folder, f)
                    try:
                        out[path] = int(os.path.getmtime(path))
                    except OSError:
                        pass
    say(files=sorted(out.items(), key=lambda x: -x[1])[:MOST])


def info(path):
    word = key()
    got = run(["pdfinfo", *word, "-f", "1", "-l", "100000", path])
    if got.returncode:
        say(locked=True) if "ncorrect password" in got.stderr else say(error="This file could not be opened. It may be broken.")
        return
    pages = []
    turned = dict(re.findall(r"^Page +(\d+) rot: +(\d+)", got.stdout, re.M))
    for number, width, height in re.findall(r"^Page +(\d+) size: +([\d.]+) x ([\d.]+)", got.stdout, re.M):
        size = [float(width), float(height)]
        pages.append(size[::-1] if turned.get(number) in ("90", "270") else size)
    title = re.search(r"^Title: +(.+)$", got.stdout, re.M)
    say(pages=pages, title=title[1].strip() if title else "")


def words(path):
    got = run(["pdftotext", *key(), "-bbox", path, "-"], 300)
    for number, page in enumerate(got.stdout.split("<page ")[1:]):
        size = re.match(r'width="([\d.]+)" height="([\d.]+)"', page)
        if not size:
            continue
        w, h = float(size[1]) or 1, float(size[2]) or 1
        say(page=number, words=[[round(float(a) / w, 4), round(float(b) / h, 4), round(float(c) / w, 4), round(float(d) / h, 4), html.unescape(t)] for a, b, c, d, t in WORD.findall(page)])


def note(text):  # any language: UTF-16 as the hex string of PostScript
    return "<feff" + text[:2000].encode("utf-16-be").hex() + ">"


def on_paper(page, a, b, c, d):
    """A box as it is seen (parts of the page, from the top) → points of the paper, also when the page is turned"""
    left, low, right, high, turn = page

    def point(u, v):
        x, y = {90: (v, u), 180: (1 - u, v), 270: (1 - v, 1 - u)}.get(turn, (u, 1 - v))
        return left + x * (right - left), low + y * (high - low)
    (x0, y0), (x1, y1) = point(a, b), point(c, d)
    return [min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)]


def save(path, out):
    marks = json.load(sys.stdin)
    facts, pages = run(["pdfinfo", "-box", "-f", "1", "-l", "100000", path]).stdout, {}
    turned = dict(re.findall(r"^Page +(\d+) rot: +(\d+)", facts, re.M))
    for number, *box in re.findall(r"^Page +(\d+) CropBox: +([\d.-]+) +([\d.-]+) +([\d.-]+) +([\d.-]+)", facts, re.M):
        pages[int(number)] = [float(v) for v in box] + [int(turned.get(number, 0))]
    lines = []
    for mark in marks[:5000]:
        number = int(mark["page"]) + 1
        if number not in pages or not mark["boxes"]:
            continue
        boxes = [on_paper(pages[number], *map(float, b)) for b in mark["boxes"][:400]]
        quads = " ".join(f"{a:.2f} {d:.2f} {c:.2f} {d:.2f} {a:.2f} {b:.2f} {c:.2f} {b:.2f}" for a, b, c, d in boxes)
        rect = f"{min(b[0] for b in boxes):.2f} {min(b[1] for b in boxes):.2f} {max(b[2] for b in boxes):.2f} {max(b[3] for b in boxes):.2f}"
        lines.append(f"[ /Subtype /Highlight /SrcPg {number} /Rect [{rect}] /QuadPoints [{quads}] /Color [{YELLOW}] /F 4"
                     + (f" /Contents {note(str(mark['note']))}" if mark.get("note") else "") + " /ANN pdfmark")
    if not lines:
        say(error="There are no marks yet.")
        return
    part = f"{out}.part"
    done = run(["gs", "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=pdfwrite", "-dPDFSETTINGS=/default", f"-sOutputFile={part.replace('%', '%%')}", "-c", "\n".join(lines), "-f", path], 600)
    if done.returncode or not os.path.exists(part):
        if os.path.exists(part):
            os.unlink(part)
        say(error="The copy could not be made.")
        return
    os.replace(part, out)
    say(ok=True)


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else ""), sys.argv[2:]
    try:
        if what == "recent":
            recent()
        elif what == "info" and len(rest) == 1:
            info(rest[0])
        elif what == "words" and len(rest) == 1:
            words(rest[0])
        elif what == "save" and len(rest) == 2:
            save(*rest)
        else:
            sys.exit(__doc__)
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e:
        print("pdf:", repr(e), file=sys.stderr)
        say(error="That didn’t work. Try again.")


if __name__ == "__main__":
    main()
