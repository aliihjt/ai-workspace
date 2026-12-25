"""A folder of documents as pieces of text, and the pieces that fit a question. All of it on this PC; quick.py gives only the best
pieces to Claude. The text is kept in $DATA/folders, so the second question is quick."""
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import zipfile
from collections import Counter

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "folders")
TEXTS = {"txt", "md", "csv", "tex", "rst", "org", "html", "htm", "json", "srt"}
OFFICE = {"docx", "pptx", "xlsx", "odt", "odp", "ods", "epub"}
PIECE, FILES, LONGEST, MOST = 1100, 500, 3_000_000, 30_000


def words_of(text):
    text = text.lower().replace("ي", "ی").replace("ك", "ک").replace("\u200c", " ")
    # without the common endings: "contracts" finds "contract", «کتاب‌های» finds «کتاب»
    return [re.sub(r"(?<=\w{3})(?:ing|ed|es|s)$", "", w) for w in re.findall(r"\w{2,}", text) if w not in ("های", "ها", "the", "and", "است", "این", "از", "به", "در", "که", "را", "با")]


def read(path, office_text):
    """[(page, text)]: pages of a PDF, else one"""
    end = path.rsplit(".", 1)[-1].lower()
    if end == "pdf":
        if not shutil.which("pdftotext"):
            return []
        out = subprocess.run(["pdftotext", "-enc", "UTF-8", "-l", "600", path, "-"], capture_output=True, timeout=90, check=False).stdout.decode("utf-8", "replace")
        return [(i + 1, t) for i, t in enumerate(out.split("\f")) if t.strip()]
    if end == "epub":
        with zipfile.ZipFile(path) as z:
            return [(0, "\n".join(re.sub(r"<[^>]*>?", " ", z.read(n)[:LONGEST].decode("utf-8", "replace")) for n in z.namelist() if n.lower().endswith((".xhtml", ".html", ".htm")))[:LONGEST])]
    if end in OFFICE:
        return [(0, office_text(path))]
    with open(path, "rb") as f:
        raw = f.read(LONGEST)
    text = raw.decode("utf-8", "replace")
    return [(0, re.sub(r"<[^>]*>?", " ", text) if end in ("html", "htm") else text)]


def cut(text):
    text = re.sub(r"[ \t]+", " ", text).strip()
    while text:
        if len(text) <= PIECE:
            yield text
            return
        at = max(text.rfind("\n", PIECE // 2, PIECE), text.rfind(". ", PIECE // 2, PIECE), text.rfind(" ", PIECE // 2, PIECE))
        at = at + 1 if at > 0 else PIECE
        yield text[:at].strip()
        text = text[at:]


def index(folder, office_text):
    """({file: [[page, piece], …]}, files without words, too many)"""
    folder = os.path.realpath(folder)
    store = os.path.join(DATA, hashlib.sha256(folder.encode()).hexdigest()[:24] + ".json")
    try:
        with open(store, encoding="utf-8") as f:
            old = json.load(f)["files"]
    except (OSError, ValueError, KeyError):
        old = {}
    found = []
    for top, dirs, names in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__"))
        for name in sorted(names):
            if not name.startswith((".", "~$")) and name.rsplit(".", 1)[-1].lower() in TEXTS | OFFICE | {"pdf"}:
                found.append(os.path.join(top, name))
        if len(found) > FILES:
            break
    now, empty, changed = {}, [], False
    for path in found[:FILES]:
        name = os.path.relpath(path, folder)
        try:
            info = os.stat(path)
            sign = [int(info.st_mtime), info.st_size]
            if name in old and old[name]["sign"] == sign:
                now[name] = old[name]
            else:
                changed = True
                now[name] = {"sign": sign, "pieces": [[page, piece] for page, text in read(path, office_text) for piece in cut(text)]}
        except (OSError, ValueError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile):
            now[name] = {"sign": [0, 0], "pieces": []}
        if not now[name]["pieces"]:
            empty.append(name)
    if changed or set(old) != set(now):
        os.makedirs(DATA, mode=0o700, exist_ok=True)
        with open(store + ".new", "w", encoding="utf-8") as f:
            json.dump({"folder": folder, "files": now}, f, ensure_ascii=False)
        os.chmod(store + ".new", 0o600)
        os.replace(store + ".new", store)
    return {n: f["pieces"] for n, f in now.items() if f["pieces"]}, empty, len(found) > FILES


def best(files, wanted, count=24):
    """The pieces where the wanted words are, the rare words first (BM25)"""
    pieces = [(name, page, text) for name, all_ in files.items() for page, text in all_][:MOST]
    wanted = list(dict.fromkeys(w for q in wanted for w in words_of(q)))
    counts = [Counter(words_of(f"{name} {text}")) for name, _page, text in pieces]
    if not pieces:
        return []
    usual = sum(sum(c.values()) for c in counts) / len(counts) or 1
    rare = {w: math.log(1 + (len(pieces) - n + 0.5) / (n + 0.5)) for w in wanted for n in [sum(w in c for c in counts)]}
    score = [sum(rare[w] * c[w] * 2.2 / (c[w] + 1.2 * (0.25 + 0.75 * sum(c.values()) / usual)) for w in wanted if w in c) for c in counts]
    order = sorted((i for i in range(len(pieces)) if score[i] > 0), key=lambda i: -score[i])[:count]
    if len(order) < 6:    # a question about all of it ("what is this about?"): how each file begins
        first = {}
        for i, (name, _page, _text) in enumerate(pieces):
            first.setdefault(name, i)
        order += [i for i in first.values() if i not in order][:count - len(order)]
    return [pieces[i] for i in order]
