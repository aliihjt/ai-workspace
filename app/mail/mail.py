#!/usr/bin/env python3
"""The post office of Mail: one process for one account, spoken to in JSON lines by mail.js.
  › {"id": 1, "do": "hello", "address": …, "password": …, "servers": …}   ‹ {"id": 1, "ok": true, …}

IMAP and SMTP from Python's own library, always encrypted and with the server's certificate checked. The password comes
through the pipe (mail.js has it from the system's keyring) and is never written down here. What was read is kept in
$DATA/mail/<account> (only for this user), so that it can be read again without internet.
"""
import base64
import email
import email.policy
import email.utils
import hashlib
import html
import html.parser
import imaplib
import json
import mimetypes
import os
import re
import shutil
import smtplib
import socket
import ssl
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.message import EmailMessage

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace", "mail")
PAGE, BIG, KEEP = 60, 45 << 20, 400
# providers whose servers don't follow from the address: (IMAP, SMTP, port)
KNOWN = {
    "gmail.com": ("imap.gmail.com", "smtp.gmail.com", 465), "googlemail.com": ("imap.gmail.com", "smtp.gmail.com", 465),
    "icloud.com": ("imap.mail.me.com", "smtp.mail.me.com", 587), "me.com": ("imap.mail.me.com", "smtp.mail.me.com", 587), "mac.com": ("imap.mail.me.com", "smtp.mail.me.com", 587),
    "yahoo.com": ("imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465), "ymail.com": ("imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465),
    "aol.com": ("imap.aol.com", "smtp.aol.com", 465), "zoho.com": ("imap.zoho.com", "smtp.zoho.com", 465),
    "gmx.com": ("imap.gmx.com", "mail.gmx.com", 587), "gmx.net": ("imap.gmx.net", "mail.gmx.net", 587), "yandex.com": ("imap.yandex.com", "smtp.yandex.com", 465),
    "mail.ru": ("imap.mail.ru", "smtp.mail.ru", 465), "fastmail.com": ("imap.fastmail.com", "smtp.fastmail.com", 465), "chmail.ir": ("imap.chmail.ir", "smtp.chmail.ir", 465),
}
NO_PASSWORDS = {"outlook.com", "hotmail.com", "live.com", "msn.com"}  # Microsoft: only its own sign-in window
SPECIAL = {"\\sent": "sent", "\\drafts": "drafts", "\\trash": "trash", "\\junk": "junk", "\\archive": "archive", "\\all": "archive"}
NAMES = {"sent": "sent", "sent items": "sent", "sent messages": "sent", "sent mail": "sent", "drafts": "drafts", "draft": "drafts", "trash": "trash", "deleted items": "trash",
         "deleted messages": "trash", "junk": "junk", "spam": "junk", "junk e-mail": "junk", "bulk mail": "junk", "archive": "archive"}
HEAD = "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE CONTENT-TYPE)])"
imaplib._MAXLINE = 20_000_000


class Say(Exception):
    """Something to tell the person"""


# ------------------------------------------------------------------ words
def utf7(name):
    """IMAP's own way of writing folder names (RFC 3501 5.1.3)"""
    return re.sub(r"&([^-]*)-", lambda m: base64.b64decode(m[1].replace(",", "/") + "=" * (-len(m[1]) % 4)).decode("utf-16-be", "replace") if m[1] else "&", name)


def quoted(name):
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


class Words(html.parser.HTMLParser):
    """The words of an HTML message, without its code, hidden parts and pictures"""
    SKIP = {"script", "style", "head", "title", "template", "noscript", "svg"}
    LINE = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "table", "blockquote", "hr", "ul", "ol"}
    EMPTY = {"br", "hr", "img", "meta", "link", "input", "col", "area", "base", "wbr", "source", "embed"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skipping, self.remote = [], [], False

    def handle_starttag(self, tag, attrs):
        got = {k: v or "" for k, v in attrs}
        if tag == "img" and re.match(r"(?i)\s*(https?:)?//", got.get("src", "")):
            self.remote = True
        if tag in self.EMPTY:
            if tag in self.LINE and not self.skipping:
                self.out.append("\n")
            return
        if self.skipping or tag in self.SKIP or re.search(r"(?i)display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px|pt|em)?\s*(;|$)", got.get("style", "")):
            self.skipping.append(tag)
            return
        if tag in self.LINE:
            self.out.append("\n- " if tag == "li" else "\n")
        elif tag in ("td", "th"):
            self.out.append(" ")

    def handle_endtag(self, tag):
        if self.skipping:
            if tag in self.skipping:
                while self.skipping.pop() != tag:
                    pass
        elif tag in ("p", "h1", "h2", "h3", "table", "ul", "ol", "blockquote"):
            self.out.append("\n")

    def handle_data(self, data):
        if not self.skipping:
            self.out.append(re.sub(r"\s+", " ", data))

    def text(self):
        t = re.sub(r"[\u200b-\u200d\u034f\u00ad\ufeff]{2,}", "", "".join(self.out))
        return re.sub(r"\n{3,}", "\n\n", re.sub(r" *\n *", "\n", re.sub(r"[ \t\u00a0]+", " ", t))).strip()


def from_html(source):
    w = Words()
    try:
        w.feed(source)
        w.close()
    except (AssertionError, ValueError):
        pass
    return w.text(), w.remote or bool(re.search(r"(?i)url\(\s*['\"]?(https?:)?//|background\s*=\s*['\"]?https?:", source))


def content(part):
    data = part.get_payload(decode=True) or b""
    for charset in (part.get_content_charset(), "utf-8", "cp1256" if re.search(rb"[\x80-\xff]", data) else None):
        try:
            if charset:
                return data.decode(charset)
        except (LookupError, UnicodeDecodeError):
            pass
    return data.decode("latin-1")


def header(msg, name):
    try:
        return re.sub(r"\s+", " ", str(msg.get(name) or "")).strip()
    except (ValueError, IndexError, AttributeError, TypeError, email.errors.MessageError):
        return ""


def people(msg, *names):
    out = []
    for name in names:
        for who, address in email.utils.getaddresses([header(msg, name)]):
            if "@" in address:
                out.append({"name": who[:120], "address": address[:200]})
    return out


def when(msg, internal=b""):
    for get in (lambda: email.utils.parsedate_to_datetime(header(msg, "Date")).timestamp(), lambda: time.mktime(imaplib.Internaldate2tuple(internal))):
        try:
            return int(get())
        except (ValueError, TypeError, OverflowError, IndexError):
            pass
    return 0


def parse(raw):
    """A message › what is shown of it; pictures inside it stay inside it (data:), never fetched"""
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    text, page, files, inside = [], [], [], {}
    for i, part in enumerate(msg.walk()):
        if part.is_multipart():
            continue
        kind, name = part.get_content_type(), ""
        try:
            name = part.get_filename() or ""
        except (ValueError, TypeError, AttributeError, IndexError):
            pass
        attached = part.get_content_disposition() == "attachment"
        if kind == "text/plain" and not attached and not name:
            text.append(content(part))
        elif kind == "text/html" and not attached and not name:
            page.append(content(part))
        else:
            data = part.get_payload(decode=True) or b""
            cid = str(part.get("Content-ID") or "").strip("<> ")
            if cid and kind in ("image/png", "image/jpeg", "image/gif", "image/webp") and len(data) < 6 << 20:
                inside[cid] = f"data:{kind};base64,{base64.b64encode(data).decode()}"
                if not attached:
                    continue
            files.append({"part": i, "name": clean_name(name or "file" + (mimetypes.guess_extension(kind) or "")), "size": len(data), "kind": kind})
    source = "\n".join(page)
    words, remote = from_html(source) if source else ("", False)
    for cid, data in inside.items():
        source = source.replace("cid:" + cid, data).replace("cid:" + urllib.parse.quote(cid), data)
    plain = "\n".join(text).replace("\r\n", "\n").strip()
    return {"subject": header(msg, "Subject"), "from": (people(msg, "From") or [{"name": header(msg, "From"), "address": ""}])[0], "to": people(msg, "To"), "cc": people(msg, "Cc"),
            "reply": people(msg, "Reply-To"), "date": when(msg), "text": (plain or words)[:400_000], "html": source[:8_000_000], "remote": remote, "files": files,
            "message_id": header(msg, "Message-ID"), "references": header(msg, "References")[-4000:]}


def clean_name(name):
    name = re.sub(r"[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]", "_", os.path.basename(name.replace("\\", "/"))).strip(" .")
    return name[-120:] or "file"


# ------------------------------------------------------------------ servers
def autoconfig(domain):
    """What the provider itself, or Thunderbird's open list, says about its servers"""
    for url in (f"https://autoconfig.{domain}/mail/config-v1.1.xml", f"https://autoconfig.thunderbird.net/v1.1/{domain}"):
        try:
            with urllib.request.urlopen(url, timeout=6) as r:
                root = ET.fromstring(r.read(200_000))
            imap = next(s for s in root.iter("incomingServer") if s.get("type") == "imap" and s.findtext("socketType") == "SSL")
            smtp = next(s for s in root.iter("outgoingServer") if s.findtext("socketType") in ("SSL", "STARTTLS"))
            return imap.findtext("hostname"), smtp.findtext("hostname"), int(smtp.findtext("port"))
        except (OSError, ValueError, StopIteration, ET.ParseError, TypeError):
            pass
    return None


def guesses(address):
    domain = address.rpartition("@")[2].lower()
    if domain in NO_PASSWORDS:
        raise Say("Microsoft doesn’t let other apps sign in with a password. Open Outlook in Browser instead.")
    if domain in KNOWN:
        return [KNOWN[domain]]
    found = autoconfig(domain)
    return ([found] if found else []) + [(f"imap.{domain}", f"smtp.{domain}", 465), (f"mail.{domain}", f"mail.{domain}", 465), (f"mail.{domain}", f"mail.{domain}", 587)]


def tls():
    return ssl.create_default_context()


def host_port(host, port):
    """A server written by the person may have its own port: mail.example.com:1993"""
    m = re.fullmatch(r"([A-Za-z0-9.-]+)(?::(\d{1,5}))?", host.strip())
    if not m:
        raise Say("That is not the name of a server.")
    return m[1], int(m[2] or port)


def why(e):
    if isinstance(e, Say):
        return str(e)
    if isinstance(e, (imaplib.IMAP4.error, smtplib.SMTPAuthenticationError)) and not isinstance(e, imaplib.IMAP4.abort):
        return "The server didn’t accept the address and the password."
    if isinstance(e, ssl.SSLCertVerificationError):
        return "The server could not prove who it is, so nothing was sent to it."
    if isinstance(e, smtplib.SMTPRecipientsRefused):
        return "The server doesn’t accept one of these addresses."
    if isinstance(e, smtplib.SMTPResponseException):
        return "The server didn’t take it: " + (e.smtp_error.decode("utf-8", "replace") if isinstance(e.smtp_error, bytes) else str(e.smtp_error))[:200]
    if isinstance(e, (OSError, EOFError, imaplib.IMAP4.abort, smtplib.SMTPException)):
        return "The mail server can’t be reached. Is the internet on?"
    return "That didn’t work. Try again."


class Account:
    def __init__(self):
        self.imap, self.address, self.password, self.servers, self.folder, self.dir = None, "", "", None, None, ""
        self.names, self.used = {}, 0

    # -------------------------------------------------------------- signing in
    def connect(self, servers=None):
        host, port = host_port((servers or self.servers)[0], 993)
        imap = imaplib.IMAP4_SSL(host, port, ssl_context=tls(), timeout=25)
        try:
            if not (self.address + self.password).isascii():
                imap.authenticate("PLAIN", lambda _: b"\0" + self.address.encode() + b"\0" + self.password.encode())
            else:
                imap.login(self.address, self.password)
        except BaseException:
            imap.shutdown()
            raise
        imap.capability()
        self.imap, self.folder, self.used = imap, None, time.monotonic()

    def smtp(self, servers=None):
        _, name, port = servers or self.servers
        host, port = host_port(name, port)
        s = smtplib.SMTP_SSL(host, port, context=tls(), timeout=30) if port in (465, 8465) else smtplib.SMTP(host, port, timeout=30)
        try:
            if not isinstance(s, smtplib.SMTP_SSL):
                s.starttls(context=tls())
            s.login(self.address, self.password)
        except BaseException:
            s.close()
            raise
        return s

    def hello(self, q):
        self.address, self.password = q["address"].strip(), q["password"]
        self.dir = os.path.join(DATA, hashlib.sha256(self.address.lower().encode()).hexdigest()[:16])
        os.makedirs(self.dir, mode=0o700, exist_ok=True)
        if q.get("servers"):
            self.servers = tuple(q["servers"])
            if not q.get("check"):
                return {}  # it connects at the first question; what is kept can be read at once
            tries = [self.servers]
        else:
            if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", self.address):
                raise Say("That is not an email address.")
            tries = guesses(self.address)
        problem = None
        for servers in tries:
            try:
                self.connect(servers)
            except (OSError, EOFError, imaplib.IMAP4.error) as e:
                if problem is None or not isinstance(e, socket.gaierror):
                    problem = e
                if isinstance(e, imaplib.IMAP4.error) and not isinstance(e, imaplib.IMAP4.abort):
                    break  # the right server, the wrong password: don't knock on others with it
                continue
            self.smtp(servers).quit()
            self.servers = servers
            return {"servers": list(servers)}
        raise problem

    def ready(self):
        if not self.servers:
            raise Say("Sign in first.")
        if self.imap:
            try:
                if time.monotonic() - self.used > 60:  # is the line still open?
                    self.imap.noop()
                self.used = time.monotonic()
                return self.imap
            except (OSError, EOFError, imaplib.IMAP4.error):
                self.imap = None
        self.connect()
        return self.imap

    def did(self, answer):
        if answer[0] != "OK":
            raise Say("The server said no: " + (answer[1][0] or b"").decode("utf-8", "replace")[:160])
        return answer[1]

    def select(self, folder):
        imap = self.ready()
        if self.folder != folder:
            self.folder = None
            self.did(imap.select(quoted(folder)))
            self.folder = folder
        return imap

    # -------------------------------------------------------------- kept on this PC
    def kept(self, name, value=None):
        path = os.path.join(self.dir, name)
        try:
            if value is None:
                with open(path, "rb") as f:
                    return f.read()
            fd = os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(value)
            os.replace(path + ".new", path)
        except OSError:
            pass
        return None

    def name(self, folder, uid=None):
        validity = self.names.get(folder) or json.loads(self.kept("folders.json") or b"{}").get("validity", {}).get(folder, 0)
        return f"{hashlib.sha256(folder.encode()).hexdigest()[:10]}-" + ("list.json" if uid is None else f"{validity}-{int(uid)}.eml")

    # -------------------------------------------------------------- questions
    def folders(self, q):
        if q.get("kept"):
            return {"folders": json.loads(self.kept("folders.json") or b"{}").get("folders", [])}
        imap, out = self.ready(), []
        for line in self.did(imap.list()):
            text = b" ".join(line) if isinstance(line, tuple) else line or b""
            m = re.match(rb'\(([^)]*)\) (?:"(?:\\.|[^"])*"|NIL) (.+)$', text)
            if not m:
                continue
            flags, name = m[1].decode().lower().split(), m[2].decode("utf-8", "replace")
            if isinstance(line, tuple):
                name = line[1].decode("utf-8", "replace")
            elif name.startswith('"'):
                name = re.sub(r"\\(.)", r"\1", name[1:-1])
            if "\\noselect" in flags or "\\nonexistent" in flags:
                continue
            shown = utf7(name)
            role = "inbox" if name.upper() == "INBOX" else next((SPECIAL[f] for f in flags if f in SPECIAL), "")
            out.append({"id": name, "name": shown, "role": role, "guess": NAMES.get(re.split(r"[/.]", shown)[-1].lower(), "")})
        for f in out:  # the names tell it only where the server doesn't
            guess = f.pop("guess")
            if not f["role"] and guess and not any(x["role"] == guess for x in out):
                f["role"] = guess
        for f in out:
            if f["role"] in ("inbox", "junk", "drafts"):
                try:
                    got = self.did(imap.status(quoted(f["id"]), "(UNSEEN MESSAGES)"))[0].decode("utf-8", "replace")
                    f["count"] = int(re.search(r"MESSAGES (\d+)" if f["role"] == "drafts" else r"UNSEEN (\d+)", got)[1])
                except (Say, TypeError, AttributeError):
                    pass
        order = ["inbox", "sent", "drafts", "archive", "junk", "trash", ""]
        out.sort(key=lambda f: (order.index(f["role"]), f["name"].lower()))
        self.keep_folders(out)
        return {"folders": out}

    def keep_folders(self, folders=None):
        old = json.loads(self.kept("folders.json") or b"{}")
        self.kept("folders.json", json.dumps({"folders": folders if folders is not None else old.get("folders", []), "validity": {**old.get("validity", {}), **self.names}}).encode())

    def role(self, role):
        found = [f["id"] for f in self.folders({"kept": True})["folders"] or self.folders({})["folders"] if f["role"] == role]
        return found[0] if found else None

    def heads(self, imap, uids):
        out = []
        for i in range(0, len(uids), 200):
            for line in self.did(imap.uid("FETCH", ",".join(map(str, uids[i:i + 200])), HEAD)):
                if not isinstance(line, tuple):
                    continue
                uid, flags = re.search(rb"UID (\d+)", line[0]), re.search(rb"FLAGS \(([^)]*)\)", line[0])
                if not uid:
                    continue
                msg = email.message_from_bytes(line[1], policy=email.policy.default)
                marks = (flags[1] if flags else b"").decode().lower()
                out.append({"uid": int(uid[1]), "from": (people(msg, "From") or [{"name": header(msg, "From") or "Unknown", "address": ""}])[0], "to": people(msg, "To")[:3],
                            "subject": header(msg, "Subject")[:300], "date": when(msg, line[0]), "seen": "\\seen" in marks, "star": "\\flagged" in marks, "answered": "\\answered" in marks,
                            "files": "multipart/mixed" in header(msg, "Content-Type").lower()})
        return sorted(out, key=lambda m: -m["uid"])

    def list(self, q):
        folder = q["folder"]
        if q.get("kept"):
            return {"messages": json.loads(self.kept(self.name(folder)) or b"[]"), "more": False}
        self.folder = None  # look again: what came since
        imap = self.select(folder)
        got = imap.response("UIDVALIDITY")[1]
        if got and got[0]:
            self.names[folder] = int(got[0])
            self.keep_folders()
        if q.get("words"):
            text = q["words"].encode()
            imap.literal = text
            uids = [int(n) for n in (self.did(imap.uid("SEARCH", "CHARSET", "UTF-8", "TEXT"))[0] or b"").split()]
        else:
            uids = [int(n) for n in (self.did(imap.uid("SEARCH", None, "ALL"))[0] or b"").split()]
        uids = sorted((u for u in uids if not q.get("before") or u < q["before"]), reverse=True)
        messages = self.heads(imap, uids[:PAGE])
        if not q.get("words") and not q.get("before"):
            self.kept(self.name(folder), json.dumps(messages).encode())
        return {"messages": messages, "more": len(uids) > PAGE}

    def raw(self, folder, uid):
        name = self.name(folder, uid)
        got = self.kept(name)
        if got:
            return got
        imap = self.select(folder)
        size = re.search(rb"RFC822.SIZE (\d+)", b" ".join(x if isinstance(x, bytes) else x[0] for x in self.did(imap.uid("FETCH", str(int(uid)), "(RFC822.SIZE)")) if x))
        if size and int(size[1]) > BIG:
            raise Say("This message is too big to open here.")
        data = next((x[1] for x in self.did(imap.uid("FETCH", str(int(uid)), "(BODY.PEEK[])")) if isinstance(x, tuple)), None)
        if data is None:
            raise Say("This message isn’t there any more.")
        self.kept(self.name(folder, uid), data)
        self.tidy()
        return data

    def tidy(self):
        with os.scandir(self.dir) as d:
            kept = sorted((e for e in d if e.name.endswith(".eml")), key=lambda e: -e.stat().st_mtime)
        total = 0
        for i, e in enumerate(kept):
            total += e.stat().st_size
            if i and (i >= KEEP or total > 300 << 20):
                os.unlink(e.path)

    def open(self, q):
        out = parse(self.raw(q["folder"], q["uid"]))
        if not q.get("seen"):
            try:
                self.flag({"folder": q["folder"], "uid": q["uid"], "flag": "seen", "on": True})
            except (OSError, EOFError, imaplib.IMAP4.error, Say):
                pass  # read without internet
        return out

    def flag(self, q):
        imap = self.select(q["folder"])
        self.did(imap.uid("STORE", str(int(q["uid"])), "+FLAGS.SILENT" if q["on"] else "-FLAGS.SILENT", {"seen": "(\\Seen)", "star": "(\\Flagged)", "answered": "(\\Answered)"}[q["flag"]]))
        return {}

    def move(self, q):
        """To the folder with this role, or away for good (only out of the trash and the drafts)"""
        imap, uid = self.select(q["folder"]), str(int(q["uid"]))
        if q.get("gone"):
            if q["folder"] not in (self.role("trash"), self.role("drafts"), self.role("junk")):
                raise Say("Only what is in the trash can be deleted for good.")
        else:
            to = self.role(q["to"])
            if not to and q["to"] in ("archive", "trash"):
                self.did(imap.create(quoted(q["to"].capitalize())))
                to = q["to"].capitalize()
                self.folders({})
            if not to:
                raise Say("This account has no folder for that.")
            if "MOVE" in imap.capabilities:
                self.did(imap.uid("MOVE", uid, quoted(to)))
                return {}
            self.did(imap.uid("COPY", uid, quoted(to)))
        self.did(imap.uid("STORE", uid, "+FLAGS.SILENT", "(\\Deleted)"))
        if "UIDPLUS" in imap.capabilities:
            self.did(imap.uid("EXPUNGE", uid))  # only this one, not what others marked
        else:
            self.did(imap.expunge())
        return {}

    def save(self, q):
        msg = email.message_from_bytes(self.raw(q["folder"], q["uid"]), policy=email.policy.default)
        part = next((p for i, p in enumerate(msg.walk()) if i == q["part"]), None)
        if part is None:
            raise Say("This file isn’t there any more.")
        os.makedirs(q["into"], exist_ok=True)
        stem, end = os.path.splitext(clean_name(q["name"]))
        for n in range(1000):
            path = os.path.join(q["into"], f"{stem}{f' ({n})' if n else ''}{end}")
            try:
                with open(path, "xb") as f:
                    f.write(part.get_payload(decode=True) or b"")
                return {"path": path}
            except FileExistsError:
                pass
        raise Say("There are too many files with this name.")

    def letter(self, q):
        msg = EmailMessage(policy=email.policy.SMTP)
        try:
            msg["From"] = email.utils.formataddr((q.get("name") or "", self.address))
            for key in ("to", "cc"):
                who = [email.utils.formataddr((n, a)) for n, a in email.utils.getaddresses([q.get(key) or ""]) if a]
                if who:
                    msg[key.capitalize()] = ", ".join(who)
            msg["Subject"] = re.sub(r"\s+", " ", q.get("subject") or "").strip()
            msg["Date"] = email.utils.localtime()
            msg["Message-ID"] = email.utils.make_msgid(domain=self.address.rpartition("@")[2])  # never this PC's name
            if q.get("message_id"):
                msg["In-Reply-To"] = q["message_id"]
                msg["References"] = (q.get("references", "") + " " + q["message_id"]).strip()
        except (ValueError, IndexError) as e:
            raise Say("One of the addresses can’t be right.") from e
        text = q.get("text") or ""
        msg.set_content(text + ("" if text.endswith("\n") else "\n"))
        if re.search(r"[\u0600-\u06ff]", text):  # Persian reads from the right in every mail app
            msg.add_alternative('<div dir="auto" style="white-space:pre-wrap;font-family:Vazirmatn,Tahoma,sans-serif">'
                                + "".join(f'<div dir="auto">{html.escape(line) or "<br>"}</div>' for line in text.split("\n")) + "</div>", subtype="html")
        total = 0
        for path in q.get("files") or []:
            total += os.path.getsize(path)
            if total > 25 << 20:
                raise Say("The files are too big for an email (25 MB). Send them with a link or LocalSend.")
            kind = (mimetypes.guess_type(path)[0] or "application/octet-stream").split("/")
            with open(path, "rb") as f:
                msg.add_attachment(f.read(), maintype=kind[0], subtype=kind[1], filename=os.path.basename(path))
        return msg

    def send(self, q):
        msg = self.letter(q)
        everyone = [a for key in ("to", "cc", "bcc") for _, a in email.utils.getaddresses([q.get(key) or ""]) if a]
        if not everyone or [a for a in everyone if not re.fullmatch(r"[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+", a)]:
            raise Say("Who is it for? Write an email address." if not everyone else "One of the addresses can’t be right.")
        s = self.smtp()
        try:
            refused = s.send_message(msg, self.address, everyone)
        finally:
            try:
                s.quit()
            except (OSError, smtplib.SMTPException):
                pass
        note = f"Not delivered to {', '.join(refused)}." if refused else ""
        try:  # it is sent: what follows must never look like a failure
            sent = self.role("sent")
            if sent and "gmail" not in self.servers[0]:  # Gmail keeps its own copy
                self.ready().append(quoted(sent), "(\\Seen)", None, msg.as_bytes())
            if q.get("answers"):
                self.flag({**q["answers"], "flag": "answered", "on": True})
            if q.get("draft"):
                self.move({**q["draft"], "gone": True})
        except (OSError, EOFError, imaplib.IMAP4.error, Say):
            note = note or "Sent, but the copy could not be put in Sent."
        return {"note": note}

    def draft(self, q):
        folder = self.role("drafts")
        if not folder:
            raise Say("This account has no folder for drafts.")
        self.did(self.ready().append(quoted(folder), "(\\Seen \\Draft)", None, self.letter(q).as_bytes()))
        if q.get("draft"):
            self.move({**q["draft"], "gone": True})
        return {}

    def forget(self, _q):
        """Signed out: nothing of the account stays here"""
        if self.imap:
            try:
                self.imap.logout()
            except (OSError, EOFError, imaplib.IMAP4.error):
                pass
        self.imap = self.servers = None
        shutil.rmtree(self.dir, ignore_errors=True)
        return {}


def main():
    os.umask(0o077)
    account = Account()
    can = ("hello", "folders", "list", "open", "flag", "move", "save", "send", "draft", "forget")
    for line in sys.stdin:
        q = {}
        try:
            q = json.loads(line)
            out = {"ok": True, **getattr(account, q["do"] if q["do"] in can else "")(q)}
        except Exception as e:  # one question must never end the post office
            if not isinstance(e, (Say, OSError, EOFError, imaplib.IMAP4.error, smtplib.SMTPException)):
                print(f"mail.py: {type(e).__name__} in {q.get('do')}", file=sys.stderr)  # never the words of a message
            if isinstance(e, (OSError, EOFError, imaplib.IMAP4.abort)):
                account.imap = None
            out = {"ok": False, "error": why(e), "offline": isinstance(e, (OSError, EOFError, imaplib.IMAP4.abort)) and not isinstance(e, (ssl.SSLCertVerificationError, smtplib.SMTPException))}
        print(json.dumps({"id": q.get("id"), **out}), flush=True)


if __name__ == "__main__":
    main()
