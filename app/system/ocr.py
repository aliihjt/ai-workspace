#!/usr/bin/env python3
"""The words in a picture, read on this PC: English and Persian, with Tesseract (from Ubuntu's own packages, unpack.py).

    ocr.py PICTURE      JSON: {"text"} or {"error"}. The first time it gets Tesseract, about 5 MB, and says {"say"} first."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import unpack  # noqa: E402

HOME = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "tesseract")
WANTED = ["tesseract-ocr", "tesseract-ocr-eng", "tesseract-ocr-fas"]


def say(**what):
    print(json.dumps(what, ensure_ascii=False), flush=True)


def command():
    """Tesseract with both languages: the system's own, or ours."""
    if shutil.which("tesseract"):
        have = subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True).stdout.split()
        if {"eng", "fas"} <= set(have):
            return ["tesseract"], dict(os.environ)
    program = os.path.join(HOME, "root", "usr", "bin", "tesseract")
    if not os.path.exists(program):
        say(say="Getting the reader for the first time, about 5 MB…")
        if shutil.which("tesseract"):    # apt would leave out what is installed: only its languages are missing then
            unpack.get(HOME, ["tesseract-ocr-fas"])
            program = shutil.which("tesseract")
            data = os.path.join(HOME, "root", "usr", "share", "tesseract-ocr", "5", "tessdata")
            for name in ("eng.traineddata", "osd.traineddata"):
                theirs = f"/usr/share/tesseract-ocr/5/tessdata/{name}"
                if os.path.exists(theirs) and not os.path.exists(f"{data}/{name}"):
                    os.symlink(theirs, f"{data}/{name}")
        else:
            unpack.get(HOME, WANTED)
    if not os.path.exists(program):
        program = shutil.which("tesseract") or program
    return [program], dict(os.environ, LD_LIBRARY_PATH=unpack.libraries(HOME), TESSDATA_PREFIX=os.path.join(HOME, "root", "usr", "share", "tesseract-ocr", "5", "tessdata"))


def bigger(path, folder, times):
    """Letters on a screen are small for it: the picture is made bigger, with some room around it."""
    import gi
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import GdkPixbuf
    p = GdkPixbuf.Pixbuf.new_from_file(path)
    w, h = p.get_width() * times, p.get_height() * times
    room = 24
    flat = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, w + 2 * room, h + 2 * room)
    red, green, blue = p.get_pixels()[:3]    # the room has the colour of the corner
    flat.fill(red << 24 | green << 16 | blue << 8 | 255)
    place = (flat, room, room, w, h, room, room, times, times, GdkPixbuf.InterpType.HYPER)
    if p.get_has_alpha():
        p.composite(*place, 255)
    else:
        p.scale(*place)
    out = os.path.join(folder, f"big{times}.png")
    flat.savev(out, "png", [], [])
    return out


MARKS = r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\f]"
PERSIAN, LATIN = re.compile(r"[\u0621-\u06cc\u06f0-\u06f9]"), re.compile(r"[A-Za-z]")


def words(tsv):
    """Tesseract's table › lines of words: [[(text, confidence, left, top, right, bottom)]]."""
    lines = {}
    for row in tsv.splitlines()[1:]:
        c = row.split("\t")
        text = re.sub(MARKS, "", c[11]).strip() if len(c) > 11 else ""
        if c[0] == "5" and text:
            x, y, w, h = map(int, c[6:10])
            lines.setdefault(tuple(map(int, c[2:5])), []).append((text, float(c[10]), x, y, x + w, y + h))
    return lines


def together(both, persian):
    """A short Persian word in a small font is often read as an English one ("این" › "gal"). So in a Persian line, each English word is
    looked up in what was read as Persian only, and the surer one stays."""
    alone = [w for line in persian.values() for w in line]
    out, block = [], None
    for key, line in both.items():
        mostly = sum(len(PERSIAN.findall(w[0])) - len(LATIN.findall(w[0])) for w in line) > 0
        said = []
        for w in line:
            if mostly and LATIN.search(w[0]):
                over = [o for o in alone if min(w[4], o[4]) - max(w[2], o[2]) > (o[4] - o[2]) / 2 and min(w[5], o[5]) - max(w[3], o[3]) > (o[5] - o[3]) / 2]
                over.sort(key=lambda o: -o[2])
                if over and all(PERSIAN.search(o[0]) for o in over) and min(o[1] for o in over) > w[1] - (45 if re.fullmatch(r"[A-Za-z]{1,4}", w[0]) else 0):
                    said += [o[0] for o in over]
                    continue
            said.append(w[0])
        text = " ".join(said)
        if mostly:
            text = text.translate(str.maketrans("يك٤٥٦٠١٢٣٧٨٩", "یک۴۵۶۰۱۲۳۷۸۹"))
            text = re.sub(r"اء(?=\s|$)", "ا،", text)    # the comma, read as a hamza
            text = re.sub(r"(?<=[\u0621-\u06cc])\s?[,٬](?=\s|$)", "،", text)
        if block is not None and key[:2] != block:
            out.append("")
        block = key[:2]
        out.append(text)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def sure(lines):
    """How much was read, and how surely."""
    return sum(len(w[0]) * max(w[1], 0) for line in lines.values() for w in line)


def read(path, run, env, quick=False):
    """quick: once, for the screen memory, which reads all day"""
    with tempfile.TemporaryDirectory() as folder:
        import gi
        gi.require_version("GdkPixbuf", "2.0")
        from gi.repository import GdkPixbuf
        _format, w, h = GdkPixbuf.Pixbuf.get_file_info(path)
        sizes = (2,) if quick and w * h < 4_000_000 else (2, 3) if w * h < 800_000 else (2,) if w * h < 4_000_000 else (1,)
        jobs = [(times, languages, subprocess.Popen([*run, picture, "-", "-l", languages, "--psm", "3", "tsv"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                                    text=True, env=dict(env, OMP_THREAD_LIMIT="1")))
                for times in sizes for picture in [bigger(path, folder, times)] for languages in (("eng+fas",) if quick else ("eng+fas", "fas"))]
        try:
            got = {(times, languages): words(p.communicate(timeout=90)[0]) for times, languages, p in jobs}
        finally:
            for _t, _l, p in jobs:
                p.kill()
        if any(p.returncode for _t, _l, p in jobs):
            raise unpack.Failed("The picture could not be read.")
    best = max(sizes, key=lambda times: sure(got[times, "eng+fas"]))
    return together(got[best, "eng+fas"], got.get((best, "fas"), {}))


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 1
    try:
        run, env = command()
        text = read(sys.argv[1], run, env)
        say(**({"text": text} if text else {"error": "No words were found there."}))
    except subprocess.TimeoutExpired:
        say(error="That took too long. Try a smaller part.")
    except (unpack.Failed, OSError) as e:
        say(error=str(e))
    except Exception as e:  # noqa: BLE001 - a picture that is none, or no GdkPixbuf
        print(e, file=sys.stderr)
        say(error="The picture could not be read.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
