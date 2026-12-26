#!/usr/bin/env python3
"""Pictures, videos and PDFs, ready to post or send. All on this PC; the files of the person never change, copies are made.

    media.py state                  JSON: {video, cut}: what is ready
    media.py setup video|cut        gets FFmpeg (29 MB) or the background remover (up to 210 MB), once; lines of {"say"}, then {"ok"} or {"error"}
    media.py info FILE              {kind, width, height, seconds, mb}
    media.py pictures < JSON        {files, cut, back, size, fit, logo, corner, words…} › {"made": path} for each, then {"ok"}
    media.py video < JSON           {file, start, end, shape, mb, sound, subs} › {"part": 0…1}, then {"ok", "made"}
    media.py hear FILE [--english]  what is said in it: {"part"}, then {"ok", "lines": [[from, to, text], …]}
    media.py pdf FILE               a smaller copy
    media.py join VIDEO OUT MIC SOUND   a recording and its sounds ('-' = none), then {"ok", "made"}

FFmpeg is the static build in the imageio-ffmpeg wheel (PyPI), used only when the system has none. The background remover is IS-Net
(Apache 2.0) from the rembg project's releases; ONNX Runtime and NumPy are the ones of the photo search."""
import array
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import wave
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import photos  # noqa: E402
import tidy  # noqa: E402

HOME = os.path.join(tidy.DATA, "media")
FFMPEG = ("https://files.pythonhosted.org/packages/a0/2d/43c8522a2038e9d0e7dbdf3a61195ecc31ca576fb1527a528c877e87d973/imageio_ffmpeg-0.6.0-py3-none-manylinux2014_x86_64.whl",
          "c7e46fcec401dd990405049d2e2f475e2b397779df2519b544b8aab515195282", 29)
CUTTER = ("https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx", "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a", 179)
PICTURES = (".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".avif", ".bmp", ".tif", ".tiff")
VIDEOS = (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".3gp")
SHAPES = {"square": (1080, 1080), "post": (1080, 1350), "story": (1080, 1920), "wide": (1920, 1080)}
RATE = 16000
say, Failed = photos.say, photos.Failed


def ffmpeg():
    own = os.path.join(HOME, "ffmpeg")
    return shutil.which("ffmpeg") or (own if os.path.exists(own) else None)


def cutter_ready():
    return os.path.exists(os.path.join(HOME, "cut.onnx")) and all(os.path.isdir(os.path.join(photos.PACKAGES, n)) for n in ("numpy", "onnxruntime"))


def setup(what):
    os.makedirs(HOME, exist_ok=True)
    if what == "video":
        if ffmpeg():
            return
        wheel = os.path.join(HOME, "ffmpeg.whl")
        photos.fetch(*FFMPEG[:2], wheel, FFMPEG[2])
        with zipfile.ZipFile(wheel) as z:
            name = next(n for n in z.namelist() if re.search(r"/binaries/ffmpeg-linux", n))
            with z.open(name) as f, open(os.path.join(HOME, "ffmpeg.part"), "wb") as out:
                shutil.copyfileobj(f, out)
        os.chmod(os.path.join(HOME, "ffmpeg.part"), 0o755)
        os.replace(os.path.join(HOME, "ffmpeg.part"), os.path.join(HOME, "ffmpeg"))
        os.unlink(wheel)
        return
    if sys.version_info[:2] != (3, 12):
        raise Failed("This part is made for Python 3.12, which this system does not have.")
    wheels = [n for n in ("numpy.whl", "onnxruntime.whl") if not os.path.isdir(os.path.join(photos.PACKAGES, n[:-4]))]
    whole, got = CUTTER[2] + sum(photos.FILES[n][2] for n in wheels), 0
    os.makedirs(photos.HOME, exist_ok=True)
    for name in wheels:
        url, want, size = photos.FILES[name]
        path = os.path.join(photos.HOME, name)
        photos.fetch(url, want, path, whole, got)
        got += size
        with zipfile.ZipFile(path) as z:
            z.extractall(photos.PACKAGES)
        os.unlink(path)
    if not os.path.exists(os.path.join(HOME, "cut.onnx")):
        photos.fetch(CUTTER[0], CUTTER[1], os.path.join(HOME, "cut.onnx"), whole, got)


# ---- a free name next to the file, in a folder of its own
def place(path, end, word="ready"):
    folder = os.path.join(os.path.dirname(os.path.abspath(path)), "Ready")
    try:
        os.makedirs(folder, exist_ok=True)
        if not os.access(folder, os.W_OK):
            raise OSError
    except OSError:  # a stick that can't be written, a phone
        folder = os.path.join(subprocess.run(["xdg-user-dir", "PICTURES"], capture_output=True, text=True).stdout.strip() or tidy.HOME, "Ready")
        os.makedirs(folder, exist_ok=True)
    name, n = os.path.splitext(os.path.basename(path))[0], 1
    while True:
        out = os.path.join(folder, f"{name}{'' if n == 1 else f' {n}'} ({word}){end}")
        if not os.path.exists(out):
            return out
        n += 1


# ---------------------------------------------------------------- pictures
def pixbuf():
    import gi
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import GdkPixbuf
    return GdkPixbuf


def open_picture(path, most=0):
    P = pixbuf()
    try:
        if most:
            _f, w, h = P.Pixbuf.get_file_info(path)
            p = P.Pixbuf.new_from_file_at_scale(path, most, most, True) if max(w, h) > most else P.Pixbuf.new_from_file(path)
        else:
            p = P.Pixbuf.new_from_file(path)
    except Exception as e:
        raise Failed(f"“{os.path.basename(path)}” can't be opened.") from e
    return p.apply_embedded_orientation() or p


session = None


def without_background(p):
    """The picture with a see-through background: what stands in front stays."""
    global session
    sys.path.insert(0, photos.PACKAGES)
    import numpy as np
    import onnxruntime
    P = pixbuf()
    if session is None:
        options = onnxruntime.SessionOptions()
        options.log_severity_level = 3
        session = onnxruntime.InferenceSession(os.path.join(HOME, "cut.onnx"), options, providers=["CPUExecutionProvider"])

    def numbers(b):
        n, stride = b.get_n_channels(), b.get_rowstride()
        raw = np.frombuffer(b.read_pixel_bytes().get_data(), np.uint8)
        w, h = b.get_width(), b.get_height()
        return np.stack([raw[y * stride:y * stride + w * n].reshape(w, n) for y in range(h)])

    w, h = p.get_width(), p.get_height()
    small = numbers(p.scale_simple(1024, 1024, P.InterpType.BILINEAR))[:, :, :3].astype(np.float32)
    small = small / max(1.0, float(small.max())) - 0.5
    mask = session.run(None, {session.get_inputs()[0].name: small.transpose(2, 0, 1)[None]})[0][0, 0]
    mask = (mask - mask.min()) / max(1e-6, float(mask.max() - mask.min()))
    if float((mask > 0.5).mean()) < 0.002:
        raise Failed("Nothing stands out in this picture.")
    grey = np.repeat((mask * 255).astype(np.uint8)[:, :, None], 3, axis=2)
    from gi.repository import GLib
    big = P.Pixbuf.new_from_bytes(GLib.Bytes.new(grey.tobytes()), P.Colorspace.RGB, False, 8, 1024, 1024, 1024 * 3).scale_simple(w, h, P.InterpType.BILINEAR)
    whole = numbers(p)
    alpha = numbers(big)[:, :, 0]
    if whole.shape[2] == 4:
        alpha = np.minimum(alpha, whole[:, :, 3])
    out = np.dstack([whole[:, :, :3], alpha])
    # cut to what is there, with a little room
    ys, xs = np.where(alpha > 24)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    out = np.ascontiguousarray(out[y0:y1, x0:x1])
    return P.Pixbuf.new_from_bytes(GLib.Bytes.new(out.tobytes()), P.Colorspace.RGB, True, 8, int(x1 - x0), int(y1 - y0), int(x1 - x0) * 4).copy()


def colour(text):
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", text or "")
    return (int(m[1], 16) << 8 | 255) if m else None


def one_picture(path, ask, out=None, most=0):
    P = pixbuf()
    p = open_picture(path, most)
    cut = bool(ask.get("cut"))
    if cut:
        p = without_background(p)
    size, back, fit = SHAPES.get(ask.get("size")), colour(ask.get("back")), ask.get("fit", "fill")
    k_all = 1
    if size and most:
        k_all = min(1, most / max(size))
        size = tuple(round(s * k_all) for s in size)
    w, h = p.get_width(), p.get_height()
    if not size:
        room = round(max(w, h) * 0.06) if cut and back is not None else 0
        size, scale = (w + 2 * room, h + 2 * room), 1
    elif cut or fit == "whole":
        scale = min(size[0] / w, size[1] / h) * (0.86 if cut else 1)
    else:
        scale = max(size[0] / w, size[1] / h)
    clear = cut and back is None
    canvas = P.Pixbuf.new(P.Colorspace.RGB, clear or (p.get_has_alpha() and back is None and fit != "whole"), 8, *size)
    canvas.fill(0 if canvas.get_has_alpha() else (back if back is not None else 0xffffffff))
    sw, sh = max(1, round(w * scale)), max(1, round(h * scale))
    x, y = round((size[0] - sw) / 2), round((size[1] - sh) / 2)
    p.composite(canvas, max(0, x), max(0, y), min(size[0], sw), min(size[1], sh), x, y, sw / w, sh / h, P.InterpType.BILINEAR if scale != 1 else P.InterpType.NEAREST, 255)
    if ask.get("logo"):
        logo = open_picture(ask["logo"])
        share = min(0.5, max(0.05, float(ask.get("logosize", 0.18))))
        lw = max(1, round(size[0] * share))
        lh = max(1, round(logo.get_height() * lw / logo.get_width()))
        edge = round(size[0] * 0.04)
        corner = ask.get("corner", "bottom right")
        lx = edge if "left" in corner else round((size[0] - lw) / 2) if corner == "middle" else size[0] - lw - edge
        ly = edge if "top" in corner else round((size[1] - lh) / 2) if corner == "middle" else size[1] - lh - edge
        lx, ly = max(0, lx), max(0, ly)
        logo.composite(canvas, lx, ly, min(lw, size[0] - lx), min(lh, size[1] - ly), lx, ly, lw / logo.get_width(), lh / logo.get_height(), P.InterpType.BILINEAR, 235)
    see = canvas.get_has_alpha()
    out = out or place(path, ".png" if see else ".jpg")
    if see:
        canvas.savev(out, "png", [], [])
        return out
    quality, limit = 92, float(ask.get("mb") or 0) * 1e6
    while True:
        canvas.savev(out, "jpeg", ["quality"], [str(quality)])
        if not limit or os.path.getsize(out) <= limit or quality <= 35:
            return out
        quality -= 8


def pictures(ask):
    files = [f for f in ask.get("files", []) if f.lower().endswith(PICTURES)]
    if not files:
        raise Failed("Choose pictures first.")
    if ask.get("cut") and not cutter_ready():
        raise Failed("The background remover is not here yet.")
    made, wrong = [], []
    if ask.get("preview"):
        return {"made": [one_picture(files[0], ask, ask["preview"], 900)]}
    for i, path in enumerate(files):
        try:
            made.append(one_picture(path, ask))
        except Failed as e:
            wrong.append(str(e))
        say(part=(i + 1) / len(files))
    if not made:
        raise Failed(wrong[0])
    return {"made": made, "wrong": wrong}


# ---------------------------------------------------------------- video
def info(path, still=""):
    kind = "picture" if path.lower().endswith(PICTURES) else "video" if path.lower().endswith(VIDEOS) else "pdf" if path.lower().endswith(".pdf") else ""
    got = {"kind": kind, "mb": round(os.path.getsize(path) / 1e6, 1)}
    if kind == "video" and ffmpeg():
        text = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-i", path], capture_output=True, text=True, errors="replace").stderr
        if m := re.search(r"Duration: (\d+):(\d+):([\d.]+)", text):
            got["seconds"] = int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])
        if m := re.search(r"Video:.*?(\d{2,5})x(\d{2,5})", text):
            got["width"], got["height"] = int(m[1]), int(m[2])
        got["sound"] = "Audio:" in text
        if still:  # a picture of it, for a system that can't play this kind of video
            got["still"] = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-ss", str(min(1, got.get("seconds", 0) / 3)), "-i", path, "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", still], capture_output=True).returncode == 0
    return got


def run_ffmpeg(args, seconds, start=0.0, share=1.0):
    """One run; what is done so far goes out as {"part"}."""
    if not ffmpeg():
        raise Failed("The video tools are not here yet.")
    with subprocess.Popen([ffmpeg(), "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-progress", "pipe:1", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace") as p:
        errors = []
        threading.Thread(target=lambda: errors.append(p.stderr.read()), daemon=True).start()
        for line in p.stdout:
            if m := re.match(r"out_time_us=(\d+)", line):
                say(part=round(start + share * min(1, int(m[1]) / 1e6 / max(0.1, seconds)), 3))
    if p.returncode:
        raise Failed("This video could not be made. " + (" ".join(errors).strip().splitlines() or [""])[-1][:160])


def clock(t, dot=","):
    ms = max(0, round(t * 1000))
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}{dot}{ms % 1000:03}"


def srt(lines):
    # Persian lines: the full stop belongs on the left
    lines = [[a, b, f"\u200f{text}\u200f" if re.search(r"[\u0600-\u06ff]", text) else text] for a, b, text in lines]
    return "\n".join(f"{i}\n{clock(a)} --> {clock(b)}\n{text}\n" for i, (a, b, text) in enumerate(lines, 1))


def picture_filter(shape, width=0):
    parts = []
    if shape in SHAPES:
        w, h = SHAPES[shape]
        parts.append(f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
    elif width:
        parts.append(f"scale='min({width},iw)':-2")
    else:
        parts.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
    return parts


def video(ask):
    path = str(ask.get("file"))
    if not ffmpeg():
        raise Failed("The video tools are not here yet.")
    about = info(path)
    if not about.get("seconds"):
        raise Failed("This video can't be opened.")
    start = max(0.0, float(ask.get("start") or 0))
    end = min(about["seconds"], float(ask.get("end") or about["seconds"]))
    long = end - start
    if long < 0.2:
        raise Failed("The end has to come after the start.")
    lines = [[a - start, b - start, t] for a, b, t in ask.get("subs") or [] if b > start and a < end]
    sound = about.get("sound") and ask.get("sound", True)
    with tempfile.TemporaryDirectory(prefix="aiw-video-") as work:
        mb, width = float(ask.get("mb") or 0), 0
        rate = []
        if mb:
            total = mb * 8e6 * 0.95 / long
            voice = min(128e3, total * 0.2) if sound else 0
            bits = int(total - voice)
            if bits < 60e3:
                raise Failed("That is too small for a video this long. Give it more MB, or cut it.")
            width = 1920 if bits > 2.5e6 else 1280 if bits > 1e6 else 854 if bits > 4e5 else 640
            rate = ["-b:v", str(bits), "-maxrate", str(int(bits * 1.5)), "-bufsize", str(bits * 2)]
        filters = picture_filter(ask.get("shape"), width)
        if lines and ask.get("burn", True):
            with open(os.path.join(work, "words.srt"), "w", encoding="utf-8") as f:
                f.write(srt([[max(0, a), b, t] for a, b, t in lines]))
            tall = ask.get("shape") in ("story", "post") or about.get("height", 0) > about.get("width", 1)
            look = f"FontName=Vazirmatn,FontSize={11 if tall else 18},Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,BorderStyle=1,Outline=1.4,Shadow=0,Alignment=2,MarginV={60 if tall else 24}"
            fonts = os.path.expanduser("~/.local/share/fonts")
            filters.append(f"subtitles=words.srt:force_style='{look}'" + (f":fontsdir='{fonts}'" if os.path.isdir(fonts) and "'" not in fonts and ":" not in fonts else ""))
        out = place(path, ".mp4")
        common = ["-ss", str(start), "-i", os.path.abspath(path), "-t", str(long), "-vf", ",".join(filters), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast"]
        tail = [*(["-c:a", "aac", "-b:a", str(int(voice)) if mb else "160k"] if sound else ["-an"]), "-movflags", "+faststart"]
        here = os.getcwd()
        os.chdir(work)  # the subtitle filter reads its file by a plain name
        try:
            if rate:
                run_ffmpeg([*common, *rate, "-pass", "1", "-an", "-f", "null", "-"], long, 0, 0.4)
                run_ffmpeg([*common, *rate, "-pass", "2", *tail, out], long, 0.4, 0.6)
            else:
                run_ffmpeg([*common, "-crf", "21", *tail, out], long)
        except Failed:
            if os.path.exists(out):
                os.unlink(out)
            raise
        finally:
            os.chdir(here)
        if lines:  # also as a file: YouTube and players take it
            with open(os.path.splitext(out)[0] + ".srt", "w", encoding="utf-8") as f:
                f.write(srt([[max(0, a), b, t] for a, b, t in lines]))
    return {"made": [out], "mb": round(os.path.getsize(out) / 1e6, 1)}


# ---- what is said in it
def spoken(audio, quiet=0.006, pause=4, longest=70, shortest=4):
    """[from, to] in tenths of a second: cut where people pause"""
    step, pieces, start, silent = RATE // 10, [], None, 0
    for i in range(len(audio) // step):
        part = audio[i * step:(i + 1) * step]
        loud = math.sqrt(sum(s * s for s in part[::4]) / max(1, len(part[::4]))) / 32768 > quiet
        if start is None:
            if loud:
                start, silent = max(0, i - 1), 0
            continue
        silent = 0 if loud else silent + 1
        if silent >= pause or i - start >= longest:
            if i - silent - start >= shortest:
                pieces.append([start, i - silent + 1])
            start = None
    if start is not None and len(audio) // step - start >= shortest:
        pieces.append([start, len(audio) // step])
    return pieces


def short_lines(a, b, text, most=44):
    """One long sentence › lines that can be read, each for its share of the time"""
    words, lines = text.split(), [""]
    for w in words:
        if lines[-1] and len(lines[-1]) + len(w) + 1 > most:
            lines.append("")
        lines[-1] = f"{lines[-1]} {w}".strip()
    whole, at, out = sum(map(len, lines)) or 1, a, []
    for line in lines:
        to = at + (b - a) * len(line) / whole
        out.append([round(at, 2), round(to, 2), line])
        at = to
    return out


def hear(path, english=False):
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assistant"))
    import assistant
    conf = assistant.settings()
    hearing = conf.get("hearing", "accurate")
    if not assistant.voice_files(hearing):
        raise Failed("Voice isn't installed. Update 4lii OS (Settings › Updates).")
    if path.endswith(".wav"):  # a recording of the Camera app, already in the right form
        with wave.open(path) as w:
            if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, RATE):
                raise Failed("This recording can't be read.")
            got = w.readframes(w.getnframes())
    elif not ffmpeg():
        raise Failed("The video tools are not here yet.")
    else:
        got = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"], capture_output=True).stdout
    audio = array.array("h", got[: len(got) // 2 * 2])
    pieces, lines = spoken(audio), []
    if not pieces:
        raise Failed("Nobody speaks in this video, or it has no sound.")
    last = ""
    for i, (a, b) in enumerate(pieces):
        fd, name = tempfile.mkstemp(prefix="aiw-hear-", suffix=".wav")
        os.close(fd)
        try:
            with wave.open(name, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(RATE)
                w.writeframes(audio[a * RATE // 10:b * RATE // 10].tobytes())
            text = assistant.clean_heard(assistant.transcribe(name, hearing, "auto" if english else conf.get("hearlang", "auto"), task="translate" if english else "transcribe"))
        except (OSError, subprocess.SubprocessError):
            text = ""
        finally:
            os.unlink(name)
        if text and text != last:
            lines += short_lines(a / 10, b / 10, text)
            last = text
        say(part=(i + 1) / len(pieces))
    if not lines:
        raise Failed("No words were heard in this video.")
    return {"lines": lines}


def join(picture, out, mic, sound):
    """A recording of the screen and the sounds that were recorded next to it"""
    given = [p for p in (mic, sound) if p != "-" and os.path.exists(p) and os.path.getsize(p) > 2000]
    if not given or not ffmpeg():
        end = os.path.splitext(picture)[1]
        out = os.path.splitext(out)[0] + end
        shutil.move(picture, out)
        return {"made": [out], "silent": bool(given)}
    seconds = info(picture).get("seconds") or 1
    raw = [a for p in given for a in ("-f", "s16le", "-ar", "48000", "-ac", "2", "-i", p)]
    mix = ["-map", "0:v", "-map", "1:a"] if len(given) == 1 else ["-filter_complex", "[1:a][2:a]amix=inputs=2:duration=longest:normalize=0[a]", "-map", "0:v", "-map", "[a]"]
    copy = picture.lower().endswith(".mp4")
    run_ffmpeg(["-i", picture, *raw, *mix, *(["-c:v", "copy"] if copy else ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]),
                "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", out], seconds)
    for p in [picture, *given]:
        os.unlink(p)
    return {"made": [out]}


def pdf(path):
    if not shutil.which("gs"):
        raise Failed("Ghostscript is not on this system.")
    out = place(path, ".pdf", "smaller")
    got = subprocess.run(["gs", "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.5", "-dPDFSETTINGS=/ebook", f"-sOutputFile={out.replace('%', '%%')}", "-f", os.path.abspath(path)],
                         capture_output=True, text=True)
    if got.returncode or not os.path.exists(out):
        raise Failed("This PDF could not be made smaller.")
    if os.path.getsize(out) >= os.path.getsize(path) * 0.97:
        os.unlink(out)
        raise Failed("This PDF is already as small as it can be.")
    return {"made": [out], "mb": round(os.path.getsize(out) / 1e6, 1)}


def main():
    what, *rest = sys.argv[1:] or [""]
    try:
        if what == "state":
            got = {"video": bool(ffmpeg()), "cut": cutter_ready()}
        elif what == "setup":
            setup(rest[0])
            got = {}
        elif what == "info":
            got = info(*rest)
        elif what == "pictures":
            got = pictures(json.load(sys.stdin))
        elif what == "video":
            got = video(json.load(sys.stdin))
        elif what == "hear":
            got = hear(rest[0], "--english" in rest)
        elif what == "join":
            got = join(*rest[:4])
        elif what == "pdf":
            got = pdf(rest[0])
        else:
            sys.exit(__doc__)
        say(ok=True, **got)
    except (Failed, OSError) as e:
        say(error=str(e))
        sys.exit(1)


if __name__ == "__main__":
    main()
