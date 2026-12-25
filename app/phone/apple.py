"""What an iPhone says over Bluetooth, taken apart and put together. Nothing here touches Bluetooth itself (see phone.py).

ANCS (Apple Notification Center Service) gives the notifications, AMS (Apple Media Service) what is playing. Both are Apple's own
public services for accessories, the ones watches use. All numbers in them are little-endian.
"""
import re
import struct
import time

ANCS = "7905f431-b5ce-4e99-a40f-4b1e122d00d0"
ANCS_SOURCE = "9fbf120d-6301-42d9-8c58-25e699a21dbd"
ANCS_CONTROL = "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9"
ANCS_DATA = "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb"
AMS_COMMAND = "9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2"
AMS_UPDATE = "2f7cabce-808d-411f-9a0c-bb92ba96c102"
AMS_ATTRIBUTE = "c6b2f38c-23ab-46d8-a6ab-a3a870bbd5d7"

ADDED, MODIFIED, REMOVED = 0, 1, 2
SILENT, IMPORTANT, OLD, CAN_YES, CAN_NO = 1, 2, 4, 8, 16
INCOMING_CALL, MISSED_CALL = 1, 2
CATEGORIES = ["other", "call", "missed", "voicemail", "social", "schedule", "email", "news", "health", "finance", "location", "entertainment"]

# what is asked about each notification: (number, name, most bytes or None)
ASKED = [(0, "app", None), (1, "title", 160), (2, "subtitle", 160), (3, "text", 1200), (5, "date", None), (6, "yes", None), (7, "no", None)]
COMMANDS = {"play": 0, "pause": 1, "toggle": 2, "next": 3, "previous": 4, "louder": 5, "quieter": 6, "forward": 9, "back": 10}


def event(data):
    """A line of the Notification Source: what happened to which notification."""
    if len(data) < 8:
        return None
    what, flags, category, _count, uid = struct.unpack("<BBBBI", bytes(data[:8]))
    return {"what": what, "flags": flags, "category": CATEGORIES[category] if category < len(CATEGORIES) else "other", "uid": uid}


def ask_notification(uid):
    out = struct.pack("<BI", 0, uid)
    for number, _name, most in ASKED:
        out += struct.pack("<B", number) + (struct.pack("<H", most) if most else b"")
    return out


def ask_app(app):
    return b"\x01" + app.encode() + b"\0\0"


def do_action(uid, yes):
    return struct.pack("<BIB", 2, uid, 0 if yes else 1)


def answer(data):
    """The Data Source's answer, which comes in pieces: None while it is not complete, else a dict."""
    data = bytes(data)
    if not data:
        return None
    if data[0] == 0:
        if len(data) < 5:
            return None
        out, names, at = {"uid": struct.unpack("<I", data[1:5])[0]}, {n: name for n, name, _ in ASKED}, 5
        want = len(ASKED)
    elif data[0] == 1:
        end = data.find(b"\0", 1)
        if end < 0:
            return None
        out, names, at, want = {"app": data[1:end].decode("utf-8", "replace")}, {0: "name"}, end + 1, 1
    else:
        return {}
    for _ in range(want):
        if len(data) < at + 3:
            return None
        number, size = struct.unpack("<BH", data[at:at + 3])
        if len(data) < at + 3 + size:
            return None
        # a text cut at the most bytes may end in half a letter
        out[names.get(number, "?")] = data[at + 3:at + 3 + size].decode("utf-8", "ignore")
        at += 3 + size
    return out


def when(date):
    """20261225T081500, the phone's own time → seconds."""
    try:
        return time.mktime(time.strptime(date, "%Y%m%dT%H%M%S"))
    except (ValueError, OverflowError):
        return time.time()


# ---- the code in a message: "123456 is your code", "رمز پویا: 12345"
CODE_WORDS = re.compile(r"code|otp|passcode|password|verif|pin\b|one.time|کد|کُد|رمز|تایید|تأیید|یکبار", re.I)
CODE = re.compile(r"(?<![\d,.٬/:*+-])(?:[A-Z]-)?(\d{4,8}|\d{3}[ -]\d{3})(?![\d٬/:*%]|[,.-]\d)")
DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def code_in(text):
    """The one-time code in a notification, or "". Only next to a word for it, never an amount, a date or a phone number."""
    text = text.translate(DIGITS)
    words = [m.span() for m in CODE_WORDS.finditer(text)]
    found = []
    for m in CODE.finditer(text):
        for start, end in words:
            gap = m.start() - end if m.start() >= end else start - m.end() + 12   # the code after its word comes first
            if 0 <= gap <= 60:
                found.append((gap, re.sub(r"\D", "", m.group(1))))
    return min(found)[1] if found else ""


class Music:
    """What plays on the phone, from the pieces of AMS's Entity Update."""

    def __init__(self):
        self.app = self.title = self.artist = self.album = ""
        self.length = self.elapsed = self.rate = 0.0
        self.playing = False
        self.volume = None
        self._at = time.monotonic()

    WANTED = (bytes([0, 0, 1, 2]), bytes([2, 0, 1, 2, 3]))  # the player: name, state, volume; the track: artist, album, title, length

    def update(self, data):
        """Takes one update in. True: the text was cut, ask for all of it (entity, attribute)."""
        data = bytes(data)
        if len(data) < 3:
            return False
        self.put(data[0], data[1], data[3:].decode("utf-8", "ignore"))
        return bool(data[2] & 1)

    def put(self, entity, attribute, text):
        def number(value):
            try:
                return float(value)
            except ValueError:
                return 0.0
        if entity == 0 and attribute == 0:
            self.app = text
        elif entity == 0 and attribute == 1:
            state, rate, elapsed = [*text.split(","), "", "", ""][:3]
            self.elapsed, self.rate, self.playing, self._at = number(elapsed), number(rate), state in ("1", "2", "3"), time.monotonic()
        elif entity == 0 and attribute == 2:
            self.volume = max(0.0, min(1.0, number(text))) if text else None
        elif entity == 2 and attribute in (0, 1, 2):
            setattr(self, ("artist", "album", "title")[attribute], text)
        elif entity == 2 and attribute == 3:
            self.length = number(text)

    @property
    def position(self):
        now = self.elapsed + ((time.monotonic() - self._at) * self.rate if self.playing else 0)
        return max(0.0, min(now, self.length) if self.length else now)

    def as_dict(self):
        return {"app": self.app, "title": self.title, "artist": self.artist, "album": self.album, "playing": self.playing,
                "length": self.length} if self.title else None
