#!/usr/bin/env python3
"""Find a photo by what is in it, in Persian, English or another language, on this PC and without the internet.

    photos.py state             JSON: {ready, photos}
    photos.py setup             gets the picture model once, about 270 MB; lines of {"say"}, then {"ok"} or {"error"}
    photos.py find WORDS        looks at new pictures first ({"say"} lines), then {"found": [paths]}

The models are OpenAI's CLIP for pictures and Sentence Transformers' many-language CLIP for words (MIT and Apache 2.0), from Hugging Face;
ONNX Runtime and NumPy come from PyPI. All are pinned by their sums and only unpacked into $DATA/photos."""
import hashlib
import json
import os
import re
import shutil
import struct
import sys
import unicodedata
import urllib.request
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tidy  # noqa: E402

HOME = os.path.join(tidy.DATA, "photos")
PACKAGES = os.path.join(HOME, "python")
HUB = "https://huggingface.co/"
TEXT = HUB + "sentence-transformers/clip-ViT-B-32-multilingual-v1/resolve/main/"
FILES = {
    "numpy.whl": ("https://files.pythonhosted.org/packages/8c/3d/1e1db36cfd41f895d266b103df00ca5b3cbe965184df824dec5c08c6b803/numpy-2.2.6-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
                  "fd83c01228a688733f1ded5201c678f0c53ecc1006ffbc404db9f7a899ac6249", 17),
    "onnxruntime.whl": ("https://files.pythonhosted.org/packages/47/42/2f71f5680834688a9c81becbe5c5bb996fd33eaed5c66ae0606c3b1d6a02/onnxruntime-1.20.1-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
                        "bb71a814f66517a65628c9e4a2bb530a6edd2cd5d87ffa0af0f6f773a027d99e", 13),
    "pictures.onnx": (HUB + "Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx", "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299", 89),
    "words.onnx": (TEXT + "onnx/model_quint8_avx2.onnx", "fbc8fbeaa5237d96bd1bf430057c70d34de8334a463e933a5faa305f6caeed9c", 135),
    "last.safetensors": (TEXT + "2_Dense/model.safetensors", "d12568dc7300970a4d3dbb49068ad16cd89b99840b74b026f8e48071e9414f74", 2),
    "vocab.txt": (TEXT + "vocab.txt", "fe0fda7c425b48c516fc8f160d594c8022a0808447475c1a7c6d6479763f310c", 1),
}
ENDS = (".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".avif", ".bmp", ".tif", ".tiff")
MOST, SHOW = 30_000, 60
OTHERS = ("a photo", "a person", "people together", "an animal", "a building", "a street", "food on a table", "nature", "a room", "an object", "a screenshot", "text on paper",
          "a vehicle", "sport", "the sky", "water", "a black and white photo", "a drawing")
FIT = 0.005


def say(**what):
    print(json.dumps(what, ensure_ascii=False), flush=True)


class Failed(Exception):
    pass


def ready():
    return all(os.path.exists(os.path.join(HOME, n)) for n in FILES if not n.endswith(".whl")) and os.path.isdir(os.path.join(PACKAGES, "onnxruntime"))


def fetch(url, want, path, whole, got=0):
    """One pinned file. whole, got: MB of all the files of this set-up, and what is there already"""
    h = hashlib.sha256()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=60) as r, open(path + ".part", "wb") as f:
            done = last = 0
            while part := r.read(1 << 18):
                f.write(part)
                h.update(part)
                done += len(part)
                if done - last > 3e6:
                    last = done
                    say(say=f"Getting it: {got + round(done / 1e6)} of {whole} MB")
    except OSError as e:
        raise Failed(f"The download stopped ({e}). Try again: it goes on where it was.") from e
    if h.hexdigest() != want:
        os.unlink(path + ".part")
        raise Failed("The download was not what it should be, so it was thrown away. Try again later.")
    os.replace(path + ".part", path)


def setup():
    if sys.version_info[:2] != (3, 12):
        raise Failed("This part is made for Python 3.12, which this system does not have.")
    os.makedirs(HOME, exist_ok=True)
    whole, got = sum(f[2] for f in FILES.values()), 0
    for name, (url, want, size) in FILES.items():
        path = os.path.join(HOME, name)
        if not (name.endswith(".whl") and os.path.isdir(os.path.join(PACKAGES, name[:-4])) or os.path.exists(path)):
            fetch(url, want, path, whole, got)
            if name.endswith(".whl"):
                with zipfile.ZipFile(path) as z:
                    z.extractall(PACKAGES)
                os.unlink(path)
        got += size


# ---- words › numbers. The text model's own way to cut words into pieces (WordPiece, letters as they are)
def pieces(text, vocab):
    out = []
    text = "".join(c for c in unicodedata.normalize("NFC", text) if unicodedata.category(c) != "Cf").replace("\u064a", "\u06cc").replace("\u0643", "\u06a9")
    for word in re.findall(r"\w+|[^\w\s]", text):
        at, parts = 0, []
        while at < len(word):
            end = len(word)
            while end > at and (("##" if at else "") + word[at:end]) not in vocab:
                end -= 1
            if end == at:
                parts = ["[UNK]"]
                break
            parts.append(("##" if at else "") + word[at:end])
            at = end
        out += parts
    return [vocab["[CLS]"], *(vocab[p] for p in out[:120]), vocab["[SEP]"]]


class Eyes:
    def __init__(self):
        sys.path.insert(0, PACKAGES)
        try:
            import numpy
            import onnxruntime
        except ImportError as e:    # the system has another Python by now
            raise Failed("The photo search does not fit this version of the system. An update of 4lii OS will bring one that does.") from e
        self.np = numpy
        onnxruntime.set_default_logger_severity(3)
        self.options = onnxruntime.SessionOptions()
        self.options.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)    # half of the processor: the person works
        self.start = lambda name: onnxruntime.InferenceSession(os.path.join(HOME, name), self.options, providers=["CPUExecutionProvider"])
        self.model = None

    def unit(self, v):
        return v / self.np.linalg.norm(v, axis=-1, keepdims=True)

    def words(self, texts):
        np = self.np
        with open(os.path.join(HOME, "vocab.txt"), encoding="utf-8") as f:
            vocab = {w.rstrip("\n"): i for i, w in enumerate(f)}
        model, means = self.start("words.onnx"), []
        for text in texts:
            ids = np.array([pieces(text, vocab)], dtype=np.int64)
            given = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
            means.append(model.run(None, {i.name: given[i.name] for i in model.get_inputs()})[0][0].mean(axis=0))
        with open(os.path.join(HOME, "last.safetensors"), "rb") as f:
            head = json.loads(f.read(struct.unpack("<Q", f.read(8))[0]))
            body = f.read()
        (name, about), = [(k, v) for k, v in head.items() if k != "__metadata__"]
        a, b = about["data_offsets"]
        last = np.frombuffer(body[a:b], dtype=np.float32).reshape(about["shape"])
        return self.unit(np.stack(means) @ last.T)

    def picture(self, path):
        import gi
        gi.require_version("GdkPixbuf", "2.0")
        from gi.repository import GdkPixbuf
        np = self.np
        _f, w, h = GdkPixbuf.Pixbuf.get_file_info(path)
        k = 224 / min(w, h)
        p = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, max(224, round(w * k)), max(224, round(h * k)), False)
        w, h, n = p.get_width(), p.get_height(), p.get_n_channels()
        rows = np.frombuffer(p.read_pixel_bytes().get_data(), dtype=np.uint8)
        stride = p.get_rowstride()
        a = np.lib.stride_tricks.as_strided(rows, (h, w, n), (stride, n, 1))[(h - 224) // 2:(h - 224) // 2 + 224, (w - 224) // 2:(w - 224) // 2 + 224, :3]
        a = (a.astype(np.float32) / 255 - np.array([0.48145466, 0.4578275, 0.40821073], np.float32)) / np.array([0.26862954, 0.26130258, 0.27577711], np.float32)
        self.model = self.model or self.start("pictures.onnx")
        out = self.model.run(None, {self.model.get_inputs()[0].name: a.transpose(2, 0, 1)[None]})
        return self.unit(next(o for o in out if o.shape[-1] == 512).reshape(512))


def pictures():
    out = {}
    for top in dict.fromkeys((tidy.user_dir("PICTURES"), tidy.user_dir("DOWNLOAD"), tidy.user_dir("DESKTOP"))):
        if os.path.realpath(top) == os.path.realpath(tidy.HOME):
            continue
        for folder, dirs, files in os.walk(top):
            dirs[:] = [d for d in dirs if not d.startswith(".") and not os.path.ismount(os.path.join(folder, d))]
            for name in files:
                if name.lower().endswith(ENDS) and not name.startswith("."):
                    path = os.path.join(folder, name)
                    try:
                        info = os.stat(path)
                    except OSError:
                        continue
                    if info.st_size > 8000:
                        out[path] = [int(info.st_mtime), info.st_size]
    return dict(sorted(out.items(), key=lambda x: -x[1][0])[:MOST])


def index(eyes):
    """All pictures as numbers; only new and changed ones are looked at."""
    np, list_file, numbers = eyes.np, os.path.join(HOME, "list.json"), os.path.join(HOME, "numbers.npy")
    try:
        with open(list_file, encoding="utf-8") as f:
            old = json.load(f)
        table = np.load(numbers)
        known = {path: (sign, table[i]) for i, (path, sign) in enumerate(old)} if len(old) == len(table) else {}
    except (OSError, ValueError):
        known = {}
    now = pictures()
    new = [p for p, sign in now.items() if p not in known or known[p][0] != sign]
    done = {p: known[p] for p in now if p in known and known[p][0] == now[p]}

    def save():
        paths = list(done)
        with open(list_file + ".new", "w", encoding="utf-8") as f:
            json.dump([[p, done[p][0]] for p in paths], f, ensure_ascii=False)
        with open(numbers + ".new", "wb") as f:
            np.save(f, np.stack([done[p][1] for p in paths]).astype(np.float16) if paths else np.zeros((0, 512), np.float16))
        os.replace(numbers + ".new", numbers)
        os.replace(list_file + ".new", list_file)

    for i, path in enumerate(new):
        if i % 10 == 0:
            say(say=f"Looking at new pictures: {i} of {len(new)}")
        try:
            done[path] = (now[path], eyes.picture(path))
        except Exception as e:  # noqa: BLE001 - a broken picture must not stop the others
            print(path, e, file=sys.stderr)
            done[path] = (now[path], np.zeros(512))
        if i % 300 == 299:
            save()
    if new or len(done) != len(known):
        save()
    return list(done), np.stack([d[1] for d in done.values()]).astype(np.float32) if done else np.zeros((0, 512), np.float32)


def find(words):
    os.nice(5)
    eyes = Eyes()
    paths, table = index(eyes)
    if not paths:
        return []
    np = eyes.np
    near = table @ eyes.words([words, *OTHERS]).T
    # how much better these words fit the picture than other words do: some pictures are near to everything
    rest = np.sort(near[:, 1:], axis=1)[:, -6:]
    fit = near[:, 0] - rest.mean(axis=1)
    order = np.argsort(-fit)[:SHOW]
    if "--numbers" in sys.argv:
        for i in order[:6]:
            print(os.path.basename(paths[i]), round(float(near[i, 0]), 3), round(float(fit[i]), 3), file=sys.stderr)
    best = float(fit[order[0]])
    return [paths[i] for i in order if fit[i] > max(FIT, best - 0.05)]


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if what == "state":
            say(ready=ready(), photos=len(pictures()))
        elif what == "setup":
            setup()
            say(ok=True)
        elif what == "find" and len(sys.argv) > 2:
            say(found=find(sys.argv[2].strip()[:300]))
        elif what == "remove":
            shutil.rmtree(HOME, ignore_errors=True)
            say(ok=True)
        else:
            print(__doc__)
            return 1
    except (Failed, OSError) as e:
        say(error=str(e))
    return 0


if __name__ == "__main__":
    sys.exit(main())
