"""Calls: this PC is to the phone what a car is (the Hands-Free Profile). HandsFree speaks with the phone in the profile's short text
commands; Voice carries the sound of a call between Bluetooth and the PC's speakers and microphone. Used by phone.py.
"""
import os
import re
import shutil
import signal
import socket
import subprocess
import threading

from gi.repository import GLib

# what this PC can: more than one call, show who calls, the phone sets the volume, the list of calls. Not: other sound formats, so the
# sound is always the one every phone and every Bluetooth chip knows
FEATURES = 2 | 4 | 16 | 32
RATE = 8000
STATES = {0: "active", 1: "held", 2: "dialing", 3: "alerting", 4: "incoming", 5: "waiting"}


def number_ok(number):
    """A number to dial, or '': only what a phone's keypad has, so nothing else can get into a command."""
    number = re.sub(r"[\s().\-\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", (number or "").translate({0x6f0 + i: str(i) for i in range(10)}))
    return number if re.fullmatch(r"\+?[0-9*#]{1,30}", number) else ""


class HandsFree:
    """changed(self) is called when something about the calls or the phone is new; ended(self) when the phone let go."""

    def __init__(self, sock, changed, ended):
        self._sock, self._changed, self._ended = sock, changed, ended
        self._sock.setblocking(False)
        self._in, self._queue, self._busy, self._out = b"", [], None, b""
        self.ready, self.features = False, 0
        self._names = []                  # the phone's order of its indicators
        self.lights = {}                  # call, callsetup, callheld, service, signal, roam, battchg
        self.calls = []                   # [{index, out, state, number}]
        self._listing = []
        self._who = {}                    # the number of the one who rings, from +CLIP / +CCWA
        self.operator, self.rings_itself, self.rings = "", False, 0
        self._watch = GLib.unix_fd_add_full(GLib.PRIORITY_DEFAULT, self._sock.fileno(), GLib.IOCondition.IN | GLib.IOCondition.HUP | GLib.IOCondition.ERR, self._read)
        self._timer = 0
        self._ask(f"AT+BRSF={FEATURES}")
        self._ask("AT+CIND=?")
        self._ask("AT+CIND?")
        self._ask("AT+CMER=3,0,0,1", lambda ok: self._started())

    def _started(self):
        self.ready = True
        if self.features & 1:
            self._ask("AT+CHLD=?")
        self._ask("AT+CLIP=1")
        self._ask("AT+CCWA=1")
        self._ask("AT+COPS=3,0")
        self._ask("AT+COPS?")
        self.look()
        self._changed(self)

    # ---- one command at a time; the next one when the phone said OK or ERROR
    def _ask(self, line, done=None):
        self._queue.append((line, done))
        self._next()

    def _next(self):
        if self._busy or not self._queue or self._sock is None:
            return
        self._busy = self._queue.pop(0)
        try:
            self._sock.send(self._busy[0].encode() + b"\r")
        except OSError:
            self.close()
            return
        self._timer = GLib.timeout_add_seconds(8, self._late)

    def _late(self):
        self._timer = 0
        self._over(False)
        return GLib.SOURCE_REMOVE

    def _over(self, ok):
        if self._timer:
            GLib.source_remove(self._timer)
            self._timer = 0
        busy, self._busy = self._busy, None
        if busy and busy[1]:
            busy[1](ok)
        self._next()

    def _read(self, _fd, condition, *_):
        if self._sock is None:
            return GLib.SOURCE_REMOVE
        try:
            data = self._sock.recv(1024)
        except BlockingIOError:
            data = None if condition & (GLib.IOCondition.HUP | GLib.IOCondition.ERR) else b""
            if data == b"":
                return GLib.SOURCE_CONTINUE
        except OSError:
            data = None
        if not data:
            self._watch = 0
            self.close()
            return GLib.SOURCE_REMOVE
        self._in = (self._in + data)[-8192:]
        *lines, self._in = re.split(rb"[\r\n]+", self._in)
        for line in lines:
            if line.strip():
                self._line(line.decode("utf-8", "replace").strip())
                if self._sock is None:
                    return GLib.SOURCE_REMOVE
        return GLib.SOURCE_CONTINUE

    def _line(self, line):
        if line in ("OK", "ERROR", "NO CARRIER", "BUSY", "NO ANSWER", "DELAYED", "BLACKLISTED") or line.startswith("+CME ERROR"):
            self._over(line == "OK")
            return
        if line == "RING":
            self.rings += 1
            self._changed(self)
            return
        name, _, rest = line.partition(":")
        rest = rest.strip()
        if name == "+BRSF":
            self.features = int(rest) if rest.isdigit() else 0
            self.rings_itself = bool(self.features & 8)
        elif name == "+BSIR":
            self.rings_itself = rest == "1"
        elif name == "+CIND":
            if '"' in rest:
                self._names = re.findall(r'"([^"]+)"', rest)
            else:
                values = [int(v) if v.strip().isdigit() else 0 for v in rest.split(",")]
                self.lights = dict(zip(self._names, values))
        elif name == "+CIEV":
            place, _, value = rest.partition(",")
            if place.isdigit() and value.isdigit() and 0 < int(place) <= len(self._names):
                self._light(self._names[int(place) - 1], int(value))
        elif name in ("+CLIP", "+CCWA"):
            found = re.match(r'"([^"]*)"(?:,(\d+))?(?:,[^,]*,[^,]*,"?([^",]*)"?)?', rest)
            if found:
                self._who = {"number": found[1], "name": found[3] or ""}
                self._changed(self)
        elif name == "+CLCC":
            parts = re.match(r'(\d+),(\d),(\d),(\d),(\d)(?:,"([^"]*)")?', rest)
            if parts:
                self._listing.append({"index": int(parts[1]), "out": parts[2] == "0", "state": STATES.get(int(parts[3]), "active"), "number": parts[6] or ""})
        elif name == "+COPS":
            found = re.search(r'"([^"]*)"', rest)
            self.operator = found[1] if found else ""
            self._changed(self)
        elif name == "+VGS" and rest.isdigit():
            pass  # the PC's own volume keys do this

    def _light(self, name, value):
        if self.lights.get(name) == value:
            return
        self.lights[name] = value
        if name in ("call", "callsetup", "callheld"):
            if name == "callsetup" and value == 0:
                self.rings = 0
            self.look()
        self._changed(self)

    def look(self):
        """Asks the phone for its calls (who, in or out, talking or not)."""
        if not (self.lights.get("call") or self.lights.get("callsetup") or self.lights.get("callheld")):
            self.calls, self._who = [], {}
            return
        self._listing = []

        def listed(ok):
            if ok and self._sock is not None:
                busy = self.lights.get("call") or self.lights.get("callsetup") or self.lights.get("callheld")
                self.calls = list(self._listing) if busy else []
                self._changed(self)
        self._ask("AT+CLCC", listed)

    @property
    def call(self):
        """The call that matters now: the ringing one first. None: no call."""
        setup, on = self.lights.get("callsetup", 0), self.lights.get("call", 0)
        state = {1: "waiting" if on else "incoming", 2: "dialing", 3: "alerting"}.get(setup) or ("active" if on else "held" if self.lights.get("callheld") == 2 else None)
        if not state:
            return None
        same = [c for c in self.calls if c["state"] == state] or ([] if state in ("incoming", "waiting") else self.calls)
        ringing = state in ("incoming", "waiting")
        found = same[0] if same else {"out": state in ("dialing", "alerting"), "number": ""}
        return {"state": state, "out": found["out"], "number": found["number"] or (self._who.get("number", "") if ringing else ""),
                "name": self._who.get("name", "") if ringing else "", "more": bool(on and setup) or self.lights.get("callheld", 0) == 1}

    # ---- what the person does
    def answer(self):
        self._ask("AT+CHLD=2" if self.lights.get("call") else "ATA")

    def hang_up(self):
        waiting = self.lights.get("call") and self.lights.get("callsetup") == 1
        self._ask("AT+CHLD=0" if waiting else "AT+CHUP")

    def swap(self):
        self._ask("AT+CHLD=2")

    def dial(self, number, done):
        number = number_ok(number)
        if number:
            self._ask(f"ATD{number};", done)
        else:
            done(False)

    def tone(self, key):
        if len(key) == 1 and key in "0123456789*#":
            self._ask(f"AT+VTS={key}")

    def close(self):
        if self._sock is None:
            return
        sock, self._sock = self._sock, None
        for source in (self._watch, self._timer):
            if source:
                GLib.source_remove(source)
        self._watch = self._timer = 0
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        sock.close()
        self._ended(self)


def _run(*command):
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=6)
        return done.stdout.strip() if done.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


class Voice:
    """The sound of a call. The phone opens it by itself when a call begins here; talk() opens it from this side.
    changed() is called (in the main loop) when the sound comes or goes."""

    def __init__(self, here, phone, changed):
        self._here, self._phone, self._changed = here, phone.upper(), changed
        self._link, self._door, self._watch = None, None, 0
        self.muted, self.talking = False, False  # talking: only then the microphone is sent (not while it still rings)
        self.listen()

    @property
    def on(self):
        return self._link is not None

    @staticmethod
    def _socket():
        return socket.socket(socket.AF_BLUETOOTH, socket.SOCK_SEQPACKET, socket.BTPROTO_SCO)

    def listen(self):
        try:
            self._door = self._socket()
            # on this adapter's own address: it comes before PipeWire, which waits on all of them
            self._door.bind(self._here.encode())
            self._door.listen(1)
            self._door.setblocking(False)
            self._watch = GLib.unix_fd_add_full(GLib.PRIORITY_DEFAULT, self._door.fileno(), GLib.IOCondition.IN, self._came)
        except (OSError, AttributeError) as e:
            print("phone: no sound for calls:", e, flush=True)
            if self._door:
                self._door.close()
            self._door = None

    def _came(self, *_):
        try:
            link, who = self._door.accept()
        except OSError:
            return GLib.SOURCE_CONTINUE
        who = who.decode() if isinstance(who, bytes) else str(who)
        if who.upper() != self._phone or self._link is not None:
            link.close()
        else:
            self._start(link)
        return GLib.SOURCE_CONTINUE

    def talk(self):
        """Take the call's sound to this PC."""
        if self._link is not None:
            return

        def work():
            link = None
            try:
                link = self._socket()
                link.settimeout(6)
                link.connect(self._phone.encode())
            except OSError as e:
                print("phone: the sound did not come:", e, flush=True)
                if link:
                    link.close()
                GLib.idle_add(self._changed)
                return
            GLib.idle_add(self._start, link)
        threading.Thread(target=work, daemon=True).start()

    def _start(self, link):
        if self._link is not None:
            link.close()
            return
        self._link = link
        threading.Thread(target=self._carry, args=(link,), daemon=True).start()
        self._changed()

    def stop(self):
        link, self._link = self._link, None
        if link is not None:
            try:
                link.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        self.muted = self.talking = False

    def close(self):
        self.stop()
        if self._watch:
            GLib.source_remove(self._watch)
            self._watch = 0
        if self._door:
            self._door.close()
            self._door = None

    def _programs(self):
        """The two programs that play and record, with the PC's echo taken out of the microphone when PipeWire can."""
        out = mic = echo = ""
        if shutil.which("pactl"):
            echo = _run("pactl", "load-module", "module-echo-cancel", "aec_method=webrtc", "source_name=aiw_call_mic", "sink_name=aiw_call_out",
                        "source_properties=device.description=Call", "sink_properties=device.description=Call")
            if echo.isdigit():
                out, mic = "aiw_call_out", "aiw_call_mic"
        if shutil.which("pacat"):
            common = ["--raw", f"--rate={RATE}", "--channels=1", "--format=s16le", "--latency-msec=40", "--property=media.role=phone", "--client-name=iPhone call"]
            return (["pacat", "--playback", *common, *([f"--device={out}"] if out else [])], ["pacat", "--record", *common, *([f"--device={mic}"] if mic else [])], echo)
        common = ["--rate", str(RATE), "--channels", "1", "--format", "s16", "--latency", "40ms", "--media-role", "Communication"]
        return (["pw-cat", "-p", *common, *(["--target", out] if out else []), "-"], ["pw-cat", "-r", *common, *(["--target", mic] if mic else []), "-"], echo)

    def _carry(self, link):
        play = record = None
        echo = ""
        heard, lock = bytearray(), threading.Lock()
        try:
            link.settimeout(12)  # a phone that is gone does not hold the microphone
            to_ears, from_mouth, echo = self._programs()
            play = subprocess.Popen(to_ears, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            os.set_blocking(play.stdin.fileno(), False)

            def listen(record):
                while data := os.read(record.stdout.fileno(), 640):
                    with lock:
                        heard.extend(data)
                        if len(heard) > RATE * 2 // 5:  # more than 0.2 s behind: catch up
                            del heard[:len(heard) - RATE * 2 // 12]
            while self._link is link:
                data = link.recv(1024)
                if not data:
                    break
                if self.talking and not record:  # the microphone is opened only now
                    record = subprocess.Popen(from_mouth, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                    threading.Thread(target=listen, args=(record,), daemon=True).start()
                try:
                    os.write(play.stdin.fileno(), data)
                except BlockingIOError:
                    pass  # the speakers are behind: leave this piece out
                with lock:  # as much back as came: this keeps the pace
                    mine = bytes(heard[:len(data)])
                    del heard[:len(data)]
                if self.muted or not self.talking or len(mine) < len(data):
                    mine = bytes(len(data))
                link.send(mine)
        except (OSError, ValueError) as e:
            if self._link is link:
                print("phone: the call's sound ended:", e, flush=True)
        finally:
            for program in (play, record):
                if program:
                    program.send_signal(signal.SIGTERM)
                    try:
                        program.wait(2)
                    except subprocess.TimeoutExpired:
                        program.kill()
            link.close()
            if echo.isdigit():
                _run("pactl", "unload-module", echo)
            GLib.idle_add(self._gone, link)

    def _gone(self, link):
        if self._link is link:
            self._link = None
        self._changed()
        return GLib.SOURCE_REMOVE


def ring():
    """One ring of the PC, for a phone that does not send its own."""
    for command in (["canberra-gtk-play", "-i", "phone-incoming-call"], ["paplay", "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga"],
                    ["pw-play", "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga"]):
        if shutil.which(command[0]):
            return subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return None
