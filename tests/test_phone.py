"""The iPhone's part (app/phone): what Apple's services say, the calls, and the whole service with a pretend iPhone (fake_iphone.py)."""
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "phone"))
import apple  # noqa: E402

# PyGObject belongs to the system's Python; another Python can run the rest of the tests
PYTHON = next((p for p in (sys.executable, "/usr/bin/python3", "/usr/bin/python3.12") if os.path.exists(p)
               and subprocess.run([p, "-c", "import gi"], capture_output=True).returncode == 0), None)
BUS = """<busconfig><type>system</type><listen>unix:tmpdir=/tmp</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/>
<allow eavesdrop="true"/><allow own="*"/></policy></busconfig>"""


class TestApple(unittest.TestCase):
    def test_events(self):
        self.assertEqual(apple.event(struct.pack("<BBBBI", 0, 24, 1, 1, 77)), {"what": 0, "flags": 24, "category": "call", "uid": 77})
        self.assertIsNone(apple.event(b"\0\1"))
        self.assertEqual(apple.event(struct.pack("<BBBBI", 0, 0, 99, 1, 1))["category"], "other")

    def test_answers_come_in_pieces(self):
        whole = struct.pack("<BI", 0, 5)
        for number, text in ((0, "ph.telegra.Telegraph"), (1, "علی"), (2, ""), (3, "سلام، کجایی؟"), (5, "20261225T081500"), (6, ""), (7, "Clear")):
            whole += struct.pack("<BH", number, len(text.encode())) + text.encode()
        for cut in range(len(whole)):
            self.assertIsNone(apple.answer(whole[:cut]), cut)
        got = apple.answer(whole)
        self.assertEqual((got["uid"], got["app"], got["title"], got["text"], got["no"]), (5, "ph.telegra.Telegraph", "علی", "سلام، کجایی؟", "Clear"))
        self.assertEqual(time.strftime("%H:%M", time.localtime(apple.when(got["date"]))), "08:15")
        self.assertEqual(apple.answer(b"\x01a.b\0\0\x04\0Mail"), {"app": "a.b", "name": "Mail"})
        self.assertEqual(apple.do_action(5, False), b"\x02\x05\0\0\0\x01")

    def test_codes(self):
        for text, code in (("Code 1234", "1234"), ("123 456 is your Instagram code. Don't share it.", "123456"), ("G-918273 is your Google verification code", "918273"),
                           ("رمز پویا: ۸۴۷۲۹۱\nمبلغ: 5,000,000 ریال\n1404/10/04", "847291"), ("کد تایید شما 55120 است", "55120"), ("Your OTP is 0042. Call 02188776655", "0042"),
                           ("واریز 2500000 ریال مانده 1200", ""), ("See you at 1830", ""), ("Code of conduct, page 12, 2026-12-25", ""), ("کد: 1,234,567", ""), ("", "")):
            self.assertEqual(apple.code_in(text), code, text)

    def test_music(self):
        m = apple.Music()
        self.assertIsNone(m.as_dict())
        self.assertTrue(m.update(b"\x02\x02\x01A very long ti"))  # cut
        for data in (b"\0\0\0Spotify", b"\0\1\x001,1.0,30.5", b"\0\2\x000.5", b"\2\0\0Googoosh", b"\2\2\0Talagh", b"\2\3\x00200.0"):
            self.assertFalse(m.update(data))
        self.assertEqual((m.as_dict()["title"], m.as_dict()["artist"], m.playing, m.volume), ("Talagh", "Googoosh", True, 0.5))
        self.assertTrue(30.5 <= m.position < 32)
        m.update(b"\0\1\x000,0,41")
        self.assertEqual((m.playing, m.position), (False, 41))


@unittest.skipUnless(PYTHON, "needs PyGObject")
class TestPhotos(unittest.TestCase):
    def test_new_ones_only(self):
        with tempfile.TemporaryDirectory() as home:
            phone = os.path.join(home, "phone", "Internal Storage", "DCIM", "100APPLE")
            os.makedirs(phone)

            def make(name, text, at=1766600000):
                with open(os.path.join(phone, name), "w", encoding="utf-8") as f:
                    f.write(text)
                os.utime(os.path.join(phone, name), (at, at))

            def run():
                p = subprocess.run([PYTHON, os.path.join(ROOT, "app", "phone", "photos.py"), "run", "--from", home + "/phone"], capture_output=True, text=True,
                                   env=dict(os.environ, HOME=home, XDG_DATA_HOME=home + "/d", XDG_CONFIG_HOME=home + "/c"), timeout=30)
                return json.loads(p.stdout.splitlines()[-1])
            make("IMG_1.HEIC", "one")
            make("IMG_1.AAE", "edits")
            make("IMG_2.MOV", "two", 1764000000)
            self.assertEqual(run()["new"], 2)
            here = os.path.join(home, "Pictures", "iPhone", time.strftime("%Y-%m", time.localtime(1766600000)))
            self.assertEqual(os.listdir(here), ["IMG_1.HEIC"])
            self.assertEqual(int(os.path.getmtime(here + "/IMG_1.HEIC")), 1766600000)
            os.remove(here + "/IMG_1.HEIC")
            self.assertEqual(run()["new"], 0)    # what was deleted here stays away
            make("IMG_1.HEIC", "another", 1766600001)
            make("IMG_3.JPG", "three")
            self.assertEqual(run()["new"], 2)
            make("IMG_1.HEIC", "one more, same name", 1766600002)
            self.assertEqual(run()["new"], 1)
            self.assertEqual(sorted(os.listdir(here)), ["IMG_1 (2).HEIC", "IMG_1.HEIC", "IMG_3.JPG"])
            self.assertEqual(len(os.listdir(phone)), 4)


@unittest.skipUnless(PYTHON and shutil.which("dbus-daemon"), "needs PyGObject and D-Bus")
class TestPhone(unittest.TestCase):
    """The service on two private buses, with a pretend BlueZ and a pretend notification server (our own ears)."""

    def setUp(self):
        self.home = tempfile.mkdtemp()
        self.programs, self.env = [], dict(os.environ, HOME=self.home, XDG_DATA_HOME=self.home + "/d", XDG_CONFIG_HOME=self.home + "/c", PATH=self.home + "/bin:/usr/bin:/bin")
        for name in ("DBUS_SYSTEM_BUS_ADDRESS", "DBUS_SESSION_BUS_ADDRESS"):
            conf = os.path.join(self.home, name)
            with open(conf, "w", encoding="utf-8") as f:
                f.write(BUS.replace("system", "system" if "SYSTEM" in name else "session"))
            bus = subprocess.Popen(["dbus-daemon", f"--config-file={conf}", "--print-address", "--nofork"], stdout=subprocess.PIPE, text=True)
            self.programs.append(bus)
            self.env[name] = bus.stdout.readline().strip()
        os.makedirs(self.home + "/bin")
        for name in ("systemctl", "canberra-gtk-play", "pactl", "pacat", "nmcli"):  # nothing real is started
            with open(f"{self.home}/bin/{name}", "w", encoding="utf-8") as f:
                f.write(f"#!/bin/sh\necho {name} \"$@\" >> {self.home}/ran\n")
            os.chmod(f"{self.home}/bin/{name}", 0o755)
        self.start(os.path.join(ROOT, "tests", "fake_iphone.py"))
        self.start("-c", SERVER)
        self.phone = self.start(os.path.join(ROOT, "app", "phone", "phone.py"), "serve", wait=False)
        self.until(lambda: self.state()["bluetooth"] == "on")

    def tearDown(self):
        for p in reversed(self.programs):
            p.terminate()
            p.wait(5)
            if p.stdout:
                p.stdout.close()
        shutil.rmtree(self.home)

    def start(self, *what, wait=True):
        p = subprocess.Popen([PYTHON, *what], env=self.env, stdout=subprocess.PIPE if wait else subprocess.DEVNULL, text=True)
        self.programs.append(p)
        if wait:
            self.assertEqual(p.stdout.readline().strip(), "ready")
        return p

    def ask(self, *args, bus="session", dest="org.aiworkspace.Phone", path="/org/aiworkspace/Phone", interface=None):
        method, *rest = args
        p = subprocess.run([PYTHON, "-c", ASK, bus, dest, path, interface or dest, method, *rest], env=self.env, capture_output=True, text=True, timeout=20)
        if p.returncode:
            raise RuntimeError(p.stderr.strip().splitlines()[-1])
        got = json.loads(p.stdout)
        return got[0] if got else None

    def state(self):
        try:
            return json.loads(self.ask("State"))
        except RuntimeError:
            return {"bluetooth": None}

    def do(self, word, **v):
        return json.loads(self.ask("Do", word, json.dumps(v), bus="system", dest="org.bluez", path="/test", interface="test.iPhone"))

    def notes(self):
        return json.loads(self.ask("Sent", dest="org.freedesktop.Notifications", path="/org/freedesktop/Notifications"))

    def until(self, what, seconds=12):
        end = time.time() + seconds
        while time.time() < end:
            got = what()
            if got:
                return got
            time.sleep(0.15)
        self.fail(f"did not happen: {self.state()} {self.do('look')}")

    def pair(self):
        self.ask("Pair")
        self.until(lambda: self.do("look")["agent"])
        self.do("tap")
        self.until(lambda: self.state()["confirm"])
        self.ask("Confirm", "true")
        self.until(lambda: self.state()["notifications"])

    def test_pairing(self):
        self.assertEqual(self.do("look")["advert"], None)
        self.do("refuse", times=1)  # the sound system still has the calls: it is asked again
        self.ask("Pair")
        look = self.until(lambda: (x := self.do("look"))["agent"] and x["advert"] and x["adapter"]["Discoverable"] and x)
        self.assertEqual(look["advert"]["SolicitUUIDs"], [apple.ANCS])
        self.assertTrue(look["advert"]["Discoverable"])
        self.do("tap")
        self.assertEqual(self.until(lambda: self.state()["confirm"]), {"code": "042017", "name": "Sara’s iPhone"})
        self.assertIsNone(self.state()["phone"])
        self.ask("Confirm", "true")
        s = self.until(lambda: (x := self.state())["calls"] and x["notifications"] and x["media"] and x)
        self.assertEqual((s["phone"], s["battery"], s["operator"], s["pairing"]), ({"name": "Sara’s iPhone"}, 76, "IR-MCI", None))
        look = self.do("look")
        self.assertEqual((look["adapter"]["Discoverable"], look["adapter"]["Pairable"], look["device"]["Trusted"]), (False, False, True))  # the door is closed again
        self.until(lambda: self.do("look")["advert"] is None)  # connected: nothing to call out for
        self.assertEqual(look["profile"][:8], "0000111e")
        lua = os.path.join(self.home, "c", "wireplumber", "bluetooth.lua.d", "80-4lii-phone.lua")
        with open(lua, encoding="utf-8") as f:
            text = f.read()
        self.assertNotIn("hfp_hf", text)
        self.assertNotIn("a2dp_sink", text)  # the music stays on the phone
        self.do("deaf", times=1)  # BlueZ never answers the first time: the phone can come back soon all the same
        self.do("away")
        self.assertFalse(self.until(lambda: (x := self.do("look"))["advert"] and x, 12)["advert"]["Discoverable"])
        self.do("near")
        self.until(lambda: self.state()["notifications"], 25)
        self.ask("Forget")
        self.until(lambda: self.do("look")["device"] is None)
        self.assertFalse(os.path.exists(lua))
        self.assertEqual(os.listdir(os.path.join(self.home, "d", "aiworkspace", "phone")), [])

    def test_a_stranger_is_refused(self):
        self.ask("Pair")
        self.until(lambda: self.do("look")["agent"])
        self.do("tap", name="Stranger")
        self.until(lambda: self.state()["confirm"])
        self.ask("Confirm", "false")
        self.until(lambda: "said no" in (self.do("look")["code"] or ""))
        self.assertIsNone(self.state()["phone"])
        self.ask("StopPairing")
        self.until(lambda: not self.do("look")["agent"] and not self.do("look")["adapter"]["Discoverable"])
        self.assertEqual(self.do("tap"), "the PC does not wait")

    def test_notifications(self):
        self.do("note", uid=1, app="com.apple.MobileSMS", title="Old", text="from this morning", apps={"com.apple.MobileSMS": "Messages"})
        self.pair()
        self.do("note", uid=2, app="com.burbn.instagram", title="ali", text="<b>سلام</b> & hello " + "x" * 300, yes="", apps={"com.burbn.instagram": "Instagram"})
        self.do("note", uid=3, app="com.apple.MobileSMS", title="Bank", text="Code 1234", flags=17)
        sent = self.until(lambda: (n := self.notes()) and len(n) == 2 and n)
        self.assertEqual((sent[0]["app"], sent[0]["title"], sent[0]["actions"]), ("Instagram · iPhone", "ali", ["no", "Clear on iPhone"]))
        self.assertTrue(sent[0]["text"].startswith("&lt;b&gt;سلام&lt;/b&gt; &amp; hello x"))
        self.assertEqual((sent[1]["app"], sent[1]["urgency"], sent[1]["actions"]), ("Messages · iPhone", 0, ["copy", "Copy 1234", "no", "Clear on iPhone"]))
        log = json.loads(self.ask("Notifications"))
        self.assertEqual([n["code"] for n in log], ["1234", "", ""])
        self.assertEqual([n["title"] for n in log], ["Bank", "ali", "Old"])  # the old one is only in the list
        self.ask("Press", str(sent[0]["id"]), "no", dest="org.freedesktop.Notifications", path="/org/freedesktop/Notifications")
        self.until(lambda: ["69d1", "020200000001"] in self.do("look")["written"])
        self.do("unnote", uid=3)
        self.until(lambda: self.notes()[1]["closed"])
        self.do("away")
        self.do("near")
        self.until(lambda: self.state()["notifications"], 25)
        time.sleep(1)
        self.assertEqual(len(self.notes()), 2)  # nothing twice after it came back
        self.assertFalse([f for _d, _s, files in os.walk(self.home + "/d") for f in files if "Bank" in open(os.path.join(_d, f), encoding="utf-8").read()])

    def test_music(self):
        self.pair()
        self.do("music", **{"0,0": "Spotify", "0,1": "1,1.0,12", "2,2": "A title that is much longer than one piece can be, so it is read once more", "2,0": "Artist", "2,3": "200"})
        get = lambda name, i=".Player": self.ask("Get", f"org.mpris.MediaPlayer2{i}", name, dest="org.mpris.MediaPlayer2.aiw_phone", path="/org/mpris/MediaPlayer2",  # noqa: E731
                                                interface="org.freedesktop.DBus.Properties")
        self.until(lambda: (self.state()["music"] or {}).get("title", "").endswith("once more"))
        self.assertEqual((get("PlaybackStatus"), get("Identity", "")), ("Playing", "Spotify · iPhone"))
        self.assertEqual(get("Metadata")["mpris:length"], 200_000_000)
        self.ask("Pause", dest="org.mpris.MediaPlayer2.aiw_phone", path="/org/mpris/MediaPlayer2", interface="org.mpris.MediaPlayer2.Player")
        self.until(lambda: get("PlaybackStatus") == "Paused")
        self.assertIn(["9b3c", "01"], self.do("look")["written"])
        self.do("away")
        self.until(lambda: self.state()["music"] is None)
        with self.assertRaises(RuntimeError):
            get("PlaybackStatus")

    def test_calls(self):
        self.pair()
        self.until(lambda: self.state()["calls"])
        self.do("note", uid=9, category=1, app="com.apple.mobilephone", title="Maman", text="Incoming call", yes="Answer", no="Decline", apps={"com.apple.mobilephone": "Phone"})
        self.do("ring", number="+989121234567")
        call = self.until(lambda: (c := self.state()["call"]) and c["name"] and c)
        self.assertEqual((call["state"], call["number"], call["name"], call["out"]), ("incoming", "+989121234567", "Maman", False))
        self.assertEqual(self.notes(), [])  # the call is on the screen once
        self.ask("Answer")
        self.until(lambda: self.state()["call"]["state"] == "active" and self.state()["call"]["since"])
        time.sleep(1.1)
        self.ask("HangUp")
        self.until(lambda: self.state()["call"] is None)
        self.do("ring", number="02188776655")
        self.until(lambda: self.state()["call"])
        self.do("over")
        self.until(lambda: self.state()["missed"] == 1)
        self.do("ring", number="02188776655")
        self.until(lambda: self.state()["call"])
        self.ask("HangUp")
        self.until(lambda: self.state()["call"] is None)
        for bad in ("", "12;AT+CHUP", "abc", "+", "1;2"):
            with self.assertRaises(RuntimeError, msg=bad):
                self.ask("Call", bad)
        self.ask("Call", "۰۲۱ 8877-6655")
        self.until(lambda: (self.state()["call"] or {}).get("state") == "dialing")
        self.assertIn(["at", "ATD02188776655;"], self.do("look")["written"])
        self.do("answered")
        self.until(lambda: self.state()["call"]["state"] == "active")
        self.do("over")
        self.until(lambda: self.state()["call"] is None)
        recent = json.loads(self.ask("Recent"))
        self.assertEqual([(c["name"], c["number"], c["out"], c["missed"]) for c in recent],
                         [("", "02188776655", True, False), ("", "02188776655", False, False), ("", "02188776655", False, True), ("Maman", "+989121234567", False, False)])
        self.assertGreaterEqual(recent[3]["seconds"], 1)
        self.assertEqual(json.loads(self.ask("Find", "mam")), [{"name": "Maman", "number": "+989121234567"}])
        self.assertEqual(json.loads(self.ask("Find", "021-88 77")), [{"name": "", "number": "0218877"}])
        self.assertEqual(json.loads(self.ask("Find", "nobody")), [])
        path = os.path.join(self.home, "d", "aiworkspace", "phone", "calls.json")
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)

    def test_battery_and_internet(self):
        self.pair()
        for level in (40, 19, 18, 22, 90, 20):
            self.do("battery", level=level)
            self.until(lambda level=level: self.state()["battery"] == level)
            time.sleep(0.2)
        self.assertEqual([n["title"] for n in self.notes()], ["The iPhone has 19% left", "The iPhone has 20% left"])  # once until it was charged
        self.ask("Internet", "true")
        with open(self.home + "/ran", encoding="utf-8") as f:
            ran = [line for line in f if line.startswith("nmcli")]
        self.assertIn("connection.permissions user:", ran[1])
        self.assertIn("addr AA:BB:CC:00:11:22", ran[1])
        self.assertIn("connection up", ran[2])
        with open(self.home + "/bin/nmcli", "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\necho no >&2; exit 4\n")
        with self.assertRaisesRegex(RuntimeError, "Personal Hotspot"):
            self.ask("Internet", "true")
        self.assertEqual(self.state()["internet"], "off")

    def test_without_calls(self):
        """The switch for calls is off: the call comes as a notification with the phone's own buttons."""
        with open(self.home + "/c/aiworkspace/settings", "w", encoding="utf-8") as f:
            f.write("phonecalls=off\n")
        time.sleep(1)
        self.pair()
        self.assertIsNone(self.do("look")["profile"])
        self.do("note", uid=9, category=1, app="p.h", title="Maman", text="Incoming call", yes="Answer", no="Decline", apps={"p.h": "Phone"})
        sent = self.until(self.notes)
        self.assertEqual((sent[0]["title"], sent[0]["urgency"], sent[0]["actions"]), ("Maman", 2, ["yes", "Answer on iPhone", "no", "Decline on iPhone"]))


@unittest.skipUnless(PYTHON, "needs PyGObject")
class TestLists(unittest.TestCase):
    def test_cards(self):
        out = subprocess.run([PYTHON, "-c", f"import sys, json; sys.path.insert(0, {os.path.join(ROOT, 'app', 'phone')!r}); import phone; "
                              "print(json.dumps(phone.cards(sys.stdin.read())))"], input=CARDS, capture_output=True, text=True, check=True).stdout
        got = json.loads(out)
        self.assertEqual([(c["name"], c["numbers"], c["kind"]) for c in got],
                         [("Ali Karimi", ["+98 912 000 0000", "021-1"], ""), ("مامان", ["0912"], "missed"), ("Reza Nouri", ["1"], "dialed")])
        self.assertGreater(got[1]["at"], 1_700_000_000)


CARDS = """BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ali Kar\r\n imi\r\nN:Karimi;Ali;;;\r\nTEL;TYPE=CELL:+98 912 000 0000\r\nitem1.TEL:021-1\r\nEND:VCARD\r
BEGIN:VCARD\r\nVERSION:3.0\r\nFN:مامان\r\nTEL:0912\r\nX-IRMC-CALL-DATETIME;TYPE=MISSED:20261224T101500\r\nEND:VCARD\r
BEGIN:VCARD\r\nVERSION:3.0\r\nN:Nouri;Reza;;;\r\nTEL:1\r\nX-IRMC-CALL-DATETIME;DIALED:20261224T101500Z\r\nEND:VCARD\r\n"""
# D-Bus in the system's Python, whatever Python runs the tests
ASK = """
import json, sys
from gi.repository import Gio, GLib
bus, dest, path, interface, method, *args = sys.argv[1:]
kinds = {"Confirm": "(b)", "Internet": "(b)", "Get": "(ss)", "Press": "(us)", "Do": "(ss)", "Call": "(s)", "Find": "(s)"}.get(method)
values = tuple({"true": True, "false": False}.get(a, int(a) if method == "Press" and a.isdigit() else a) for a in args)
got = Gio.bus_get_sync(Gio.BusType.SYSTEM if bus == "system" else Gio.BusType.SESSION).call_sync(dest, path, interface, method,
    GLib.Variant(kinds, values) if kinds else None, None, 0, 9000, None)
print(json.dumps(got.unpack()))
"""
SERVER = '''
import json
from gi.repository import Gio, GLib
X = """<node><interface name="org.freedesktop.Notifications"><method name="Notify"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/>
<arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="a{sv}" direction="in"/><arg type="i" direction="in"/><arg type="u" direction="out"/></method>
<method name="CloseNotification"><arg type="u" direction="in"/></method><method name="Sent"><arg type="s" direction="out"/></method>
<method name="Press"><arg type="u" direction="in"/><arg type="s" direction="in"/></method></interface></node>"""
sent = []
def asked(bus, _s, path, interface, method, args, answer):
    a, out = args.unpack(), None
    if method == "Notify":
        sent.append({"id": len(sent) + 1, "app": a[0], "title": a[3], "text": a[4], "actions": a[5], "urgency": a[6].get("urgency"), "closed": False})
        out = GLib.Variant("(u)", (len(sent),))
    elif method == "CloseNotification":
        sent[a[0] - 1]["closed"] = True
    elif method == "Sent":
        out = GLib.Variant("(s)", (json.dumps(sent),))
    elif method == "Press":
        bus.emit_signal(None, path, interface, "ActionInvoked", GLib.Variant("(us)", a))
    answer.return_value(out)
b = Gio.bus_get_sync(Gio.BusType.SESSION)
b.register_object("/org/freedesktop/Notifications", Gio.DBusNodeInfo.new_for_xml(X).interfaces[0], asked, None, None)
Gio.bus_own_name_on_connection(b, "org.freedesktop.Notifications", 0, lambda *_: print("ready", flush=True), None)
GLib.MainLoop().run()
'''


if __name__ == "__main__":
    unittest.main()
