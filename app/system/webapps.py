#!/usr/bin/env python3
"""Websites as apps:  webapps.py list | add ADDRESS [NAME] | remove ID | address ID

Each one is a normal app-menu entry of this user that opens the site in a window of its own (`aiw webapp open ID`).
Its picture comes from the site itself.
"""
import html.parser
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request

DATA = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
APPS = os.path.join(DATA, "applications")
ICONS = os.path.join(DATA, "icons", "hicolor", "256x256", "apps")
AIW = os.path.expanduser("~/.local/bin/aiw")
AGENT = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"}
CHROMES = ("chromium", "chromium-browser", "brave-browser", "brave-origin-stable", "microsoft-edge", "vivaldi", "google-chrome")
OURS = "io.github.ungoogled_software.ungoogled_chromium"  # our own Browser's Chromium


class Head(html.parser.HTMLParser):
    """The name and the pictures a page says it has."""

    def __init__(self):
        super().__init__()
        self.icons, self.title, self.name, self._in_title = [], "", "", False

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        if tag == "link" and "icon" in a.get("rel", "").lower() and a.get("href") and "mask" not in a["rel"]:
            size = re.match(r"(\d+)", a.get("sizes", ""))
            self.icons.append((int(size[1]) if size else (180 if "apple" in a["rel"].lower() else 32), a["href"]))
        if tag == "meta" and a.get("property", a.get("name", "")).lower() in ("og:site_name", "application-name"):
            self.name = self.name or a.get("content", "")
        self._in_title = tag == "title" and not self.title

    def handle_endtag(self, tag):
        self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def fetch(url, most):
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=10) as r:
        return r.read(most), r.geturl()


def clean(text):
    return re.sub(r"[\x00-\x1f\x7f]+", " ", text or "").strip()[:60]


def address(text):
    """A full web address, or None. Only http and https: nothing else may be opened by an app entry."""
    text = text.strip()
    if "://" not in text:
        text = "https://" + text
    try:
        u = urllib.parse.urlsplit(text)
        host = (u.hostname or "").encode("idna").decode()
        port = f":{u.port}" if u.port else ""
    except (ValueError, UnicodeError):
        return None
    if u.scheme not in ("http", "https") or not re.fullmatch(r"[a-z0-9.-]+", host) or not ("." in host or host == "localhost"):
        return None
    quote = urllib.parse.quote
    return urllib.parse.urlunsplit((u.scheme, host + port, quote(u.path, safe="/%:@+,;=~!$&()*'") or "/", quote(u.query, safe="=&%/:@+,;~!$()*?'"), ""))


def save_icon(urls, path):
    try:
        import gi
        gi.require_version("GdkPixbuf", "2.0")
        from gi.repository import GdkPixbuf
    except (ImportError, ValueError):
        return False
    for url in urls[:5]:
        if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
            continue
        try:
            data, _ = fetch(url, 3_000_000)
            loader = GdkPixbuf.PixbufLoader()
            loader.write(data)
            loader.close()
            picture = loader.get_pixbuf()
            if picture.get_width() < 16:
                continue
            os.makedirs(os.path.dirname(path), exist_ok=True)
            picture.scale_simple(256, 256, GdkPixbuf.InterpType.BILINEAR).savev(path, "png", [], [])
            return True
        except Exception:  # pylint: disable=broad-except  # a picture that is broken: try the next one
            continue
    return False


def entry(ident):
    return os.path.join(APPS, f"aiweb-{ident}.desktop")


def read(ident):
    if not re.fullmatch(r"[a-z0-9-]+", ident or ""):
        return None
    try:
        with open(entry(ident), encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return None
    get = lambda key: (re.search(rf"^{key}=(.*)$", text, re.M) or [None, ""])[1]
    return {"id": ident, "name": get("Name"), "url": get("X-AIW-Address"), "icon": get("Icon")}


def listed():
    names = sorted(os.listdir(APPS)) if os.path.isdir(APPS) else []
    return [r for r in (read(n[6:-8]) for n in names if n.startswith("aiweb-") and n.endswith(".desktop")) if r]


def add(text, name=""):
    url = address(text)
    if not url:
        return {"error": "That is not a web address. Try something like wikipedia.org"}
    host = urllib.parse.urlsplit(url).hostname
    head, base = Head(), url
    try:
        page, base = fetch(url, 600_000)
        head.feed(page.decode("utf-8", "replace"))
    except (OSError, ValueError, urllib.error.URLError):
        pass  # it can still be an app: the address may need the browser's own connection
    short = re.sub(r"^www\.", "", host)
    title = clean(head.title)
    name = clean(name) or clean(head.name) or clean(re.split(r"\s[|–—·:-]\s", title)[0] if title else "") or short
    ident = re.sub(r"[^a-z0-9]+", "-", (short + urllib.parse.urlsplit(url).path).lower()).strip("-")[:48]
    icon = f"aiweb-{ident}"
    icons = [urllib.parse.urljoin(base, href) for _, href in sorted(head.icons, key=lambda i: -min(i[0], 512))]
    icons += [urllib.parse.urljoin(base, p) for p in ("/apple-touch-icon.png", "/favicon.ico")]
    found = save_icon(icons, os.path.join(ICONS, icon + ".png"))
    chrome = next((b for b in CHROMES if shutil.which(b)), None) or next((OURS for d in (os.path.join(DATA, "flatpak"), "/var/lib/flatpak") if os.path.isdir(os.path.join(d, "app", OURS))), None)
    u = urllib.parse.urlsplit(url)
    window = f"{'brave' if chrome.startswith('brave') else 'msedge' if chrome == 'microsoft-edge' else 'chrome'}-{u.hostname}_{u.path.replace('/', '_')}-Default" if chrome else icon
    escaped = name.replace("\\", "\\\\")
    os.makedirs(APPS, exist_ok=True)
    with open(entry(ident), "w", encoding="utf-8") as f:
        f.write(f"[Desktop Entry]\nType=Application\nName={escaped}\nComment={short}\nExec=\"{AIW}\" webapp open {ident}\n"
                f"Icon={icon if found else 'web-browser'}\nTerminal=false\nCategories=Network;\nStartupWMClass={window}\nX-AIW-Address={url}\n")
    os.chmod(entry(ident), 0o755)
    return read(ident)


def remove(ident):
    if not read(ident):
        return {"error": "There is no such app."}
    os.unlink(entry(ident))
    try:
        os.unlink(os.path.join(ICONS, f"aiweb-{ident}.png"))
    except OSError:
        pass
    # its own Firefox profile, when it had one (its sign-in is in there)
    shutil.rmtree(os.path.join(DATA, "aiworkspace", "webapps", ident), ignore_errors=True)
    snap = os.path.expanduser(f"~/snap/firefox/common/aiweb-{ident}")
    if os.path.isdir(snap):
        shutil.rmtree(snap, ignore_errors=True)
    return {"id": ident}


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "list"), sys.argv[2:]
    if what == "list":
        out = listed()
    elif what == "add" and rest:
        out = add(rest[0], " ".join(rest[1:]))
    elif what == "remove" and rest:
        out = remove(rest[0])
    elif what == "address" and rest:
        found = read(rest[0])
        print(address(found["url"]) if found and address(found["url"]) else "")
        return
    else:
        sys.exit("Usage: webapps.py list | add ADDRESS [NAME] | remove ID")
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(1 if isinstance(out, dict) and "error" in out else 0)


if __name__ == "__main__":
    main()
