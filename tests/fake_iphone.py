#!/usr/bin/env python3
"""A pretend BlueZ with a pretend iPhone, for tests and pictures without Bluetooth: owns org.bluez on the bus in
DBUS_SYSTEM_BUS_ADDRESS. Told what to do through org.bluez /test, interface test.iPhone, method Do(word, json).
tools/phone-test.py is the harder test: the real BlueZ with a virtual radio."""
import json
import re
import socket
import struct
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

A, D = "/org/bluez/hci0", "/org/bluez/hci0/dev_AA_BB_CC_00_11_22"
UUID = {f"{D}/s1/c1": "9fbf120d-6301-42d9-8c58-25e699a21dbd", f"{D}/s1/c2": "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9",
        f"{D}/s1/c3": "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb", f"{D}/s2/c1": "9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2",
        f"{D}/s2/c2": "2f7cabce-808d-411f-9a0c-bb92ba96c102", f"{D}/s2/c3": "c6b2f38c-23ab-46d8-a6ab-a3a870bbd5d7"}
XML = """<node><interface name="org.freedesktop.DBus.ObjectManager"><method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out"/></method></interface>
<interface name="org.bluez.Adapter1"><method name="RemoveDevice"><arg type="o" direction="in"/></method></interface>
<interface name="org.bluez.LEAdvertisingManager1"><method name="RegisterAdvertisement"><arg type="o" direction="in"/><arg type="a{sv}" direction="in"/></method>
<method name="UnregisterAdvertisement"><arg type="o" direction="in"/></method></interface>
<interface name="org.bluez.AgentManager1"><method name="RegisterAgent"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
<method name="UnregisterAgent"><arg type="o" direction="in"/></method><method name="RequestDefaultAgent"><arg type="o" direction="in"/></method></interface>
<interface name="org.bluez.ProfileManager1"><method name="RegisterProfile"><arg type="o" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/></method>
<method name="UnregisterProfile"><arg type="o" direction="in"/></method></interface>
<interface name="org.bluez.Device1"><method name="ConnectProfile"><arg type="s" direction="in"/></method><method name="Disconnect"/></interface>
<interface name="org.bluez.GattCharacteristic1"><method name="StartNotify"/><method name="WriteValue"><arg type="ay" direction="in"/><arg type="a{sv}" direction="in"/></method>
<method name="ReadValue"><arg type="a{sv}" direction="in"/><arg type="ay" direction="out"/></method></interface>
<interface name="org.freedesktop.DBus.Properties"><method name="Set"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/></method></interface>
<interface name="test.iPhone"><method name="Do"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="out"/></method></interface></node>"""


def variant(v):
    return GLib.Variant("b", v) if isinstance(v, bool) else GLib.Variant("y", v) if isinstance(v, int) else GLib.Variant("ay", v) if isinstance(v, bytes) else GLib.Variant("s", v)


class IPhone:
    def __init__(self, bus):
        self.bus = bus
        self.objects = {A: {"org.bluez.Adapter1": {"Address": "00:11:22:33:44:55", "Alias": "zorin-pc", "Powered": True, "Discoverable": False, "Pairable": False}}}
        self.info = {i.name: i for i in Gio.DBusNodeInfo.new_for_xml(XML).interfaces}
        self.agent = self.profile = self.advert = self.line = None
        self.notes, self.written, self.lights, self.number, self.name, self.out, self.apps = {}, [], [0, 0, 0, 1, 4, 0, 4], "", "", False, {}
        self.listening, self.refuse = set(), 0
        self.deaf, self.held = 0, None  # advertisements that are never answered, as the real BlueZ does at times
        for path, names in (("/", ["org.freedesktop.DBus.ObjectManager"]), ("/test", ["test.iPhone"]), ("/org/bluez", ["org.bluez.AgentManager1", "org.bluez.ProfileManager1"]),
                            (A, ["org.bluez.Adapter1", "org.bluez.LEAdvertisingManager1", "org.freedesktop.DBus.Properties"]), (D, ["org.bluez.Device1", "org.freedesktop.DBus.Properties"]),
                            *((c, ["org.bluez.GattCharacteristic1"]) for c in UUID)):
            for name in names:
                bus.register_object(path, self.info[name], self.asked, None, None)

    # ---- BlueZ
    def add(self, path, interface, props):
        self.objects.setdefault(path, {}).setdefault(interface, {}).update(props)
        self.bus.emit_signal(None, "/", "org.freedesktop.DBus.ObjectManager", "InterfacesAdded",
                             GLib.Variant("(oa{sa{sv}})", (path, {interface: {k: variant(v) for k, v in props.items()}})))

    def change(self, path, interface, **props):
        self.objects.setdefault(path, {}).setdefault(interface, {}).update(props)
        self.bus.emit_signal(None, path, "org.freedesktop.DBus.Properties", "PropertiesChanged",
                             GLib.Variant("(sa{sv}as)", (interface, {k: variant(v) for k, v in props.items()}, [])))

    def remove(self, path):
        gone = [p for p in self.objects if p.startswith(path)]
        for p in gone:
            names = list(self.objects.pop(p))
            self.bus.emit_signal(None, "/", "org.freedesktop.DBus.ObjectManager", "InterfacesRemoved", GLib.Variant("(oas)", (p, names)))

    def call(self, who, path, interface, method, args, done=None, fds=None):
        def finished(bus, result):
            try:
                done and done(bus.call_with_unix_fd_list_finish(result)[0].unpack(), None)
            except GLib.Error as e:
                done and done(None, e.message)
        self.bus.call_with_unix_fd_list(who, path, interface, method, args, None, 0, 60000, fds, None, finished)

    def asked(self, _bus, sender, path, interface, method, args, answer):
        args, out = args.unpack(), None
        if method == "GetManagedObjects":
            out = GLib.Variant("(a{oa{sa{sv}}})", ({p: {i: {k: variant(v) for k, v in ps.items()} for i, ps in d.items()} for p, d in self.objects.items()},))
        elif method == "Set":
            if isinstance(args[2], bool) or isinstance(args[2], str):
                self.change(path, args[0], **{args[1]: args[2]})
        elif method == "RegisterAgent":
            self.agent = (sender, args[0])
        elif method == "RegisterProfile":
            if self.refuse:
                self.refuse -= 1
                answer.return_dbus_error("org.bluez.Error.NotPermitted", "UUID already registered")
                return
            self.profile = (sender, args[0], args[1])
        elif method == "UnregisterProfile":
            self.profile = None
        elif method == "UnregisterAgent":
            self.agent = None
        elif method == "RegisterAdvertisement" and self.held:
            answer.return_dbus_error("org.bluez.Error.AlreadyExists", "Already Exists")
            return
        elif method == "RegisterAdvertisement" and self.deaf:
            self.deaf, self.held = self.deaf - 1, answer
            return
        elif method == "RegisterAdvertisement":
            def props(got, error):
                self.advert = got[0] if got else error
                answer.return_value(None)
            self.call(sender, args[0], "org.freedesktop.DBus.Properties", "GetAll", GLib.Variant("(s)", ("org.bluez.LEAdvertisement1",)), props)
            return
        elif method == "UnregisterAdvertisement":
            self.advert = self.held = None
        elif method == "RemoveDevice":
            self.hang_line()
            self.remove(args[0])
        elif method == "ConnectProfile":
            self.connect_calls(answer)
            return
        elif method == "Disconnect":
            self.do("away", {})
        elif method == "StartNotify":
            self.listening.add(path)
            if UUID[path].startswith("9fbf"):
                for uid, n in self.notes.items():
                    self.tell(uid, n, 0, n["flags"] | 4)
        elif method == "WriteValue":
            self.write(UUID[path][:4], bytes(args[0]))
        elif method == "ReadValue":
            out = GLib.Variant("(ay)", (self.music.get(self.whole, "").encode(),))
        elif method == "Do":
            out = GLib.Variant("(s)", (json.dumps(self.do(args[0], json.loads(args[1] or "{}"))),))
        answer.return_value(out)

    # ---- the iPhone's two services
    music = {}
    whole = None

    def value(self, uuid, data):
        path = next(p for p, u in UUID.items() if u.startswith(uuid))
        if path in self.listening:
            self.bus.emit_signal(None, path, "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                 GLib.Variant("(sa{sv}as)", ("org.bluez.GattCharacteristic1", {"Value": GLib.Variant("ay", data)}, [])))

    def tell(self, uid, n, what=0, flags=None):
        self.value("9fbf", struct.pack("<BBBBI", what, n["flags"] if flags is None else flags, n["category"], 1, uid))

    def write(self, uuid, data):
        self.written.append([uuid, data.hex()])
        if uuid == "69d1" and data[0] == 0:
            uid = struct.unpack("<I", data[1:5])[0]
            n, reply = self.notes.get(uid), data[:5]
            if not n:
                return
            for number, key in ((0, "app"), (1, "title"), (2, "subtitle"), (3, "text"), (5, "date"), (6, "yes"), (7, "no")):
                text = str(n.get(key, "")).encode()
                reply += struct.pack("<BH", number, len(text)) + text
            for i in range(0, len(reply), 100):  # in pieces, as over the air
                self.value("22ea", reply[i:i + 100])
        elif uuid == "69d1" and data[0] == 1:
            app = data[1:data.index(b"\0", 1)].decode()
            name = self.apps.get(app, app.rpartition(".")[2]).encode()
            self.value("22ea", b"\x01" + app.encode() + b"\0" + struct.pack("<BH", 0, len(name)) + name)
        elif uuid == "2f7c":
            for attribute in data[1:]:
                self.value("2f7c", self.piece(data[0], attribute))
        elif uuid == "c6b2":
            self.whole = f"{data[0]},{data[1]}"
        elif uuid == "9b3c" and data[0] in (0, 1, 2):
            state = self.music.get("0,1", "0,0,0").split(",")
            state[0] = {0: "1", 1: "0"}.get(data[0], "0" if state[0] == "1" else "1")
            self.music["0,1"] = ",".join(state)
            self.value("2f7c", self.piece(0, 1))

    def piece(self, entity, attribute):
        text = self.music.get(f"{entity},{attribute}", "").encode()
        return bytes([entity, attribute, len(text) > 60]) + text[:60]

    # ---- its calls
    def connect_calls(self, answer=None):
        if not self.profile or self.line:
            answer and answer.return_dbus_error("org.bluez.Error.Failed", "not now")
            return
        ours, theirs = socket.socketpair()
        fds = Gio.UnixFDList.new()
        n = fds.append(theirs.fileno())
        theirs.close()
        self.line, self.got = ours, b""
        ours.setblocking(False)
        GLib.unix_fd_add_full(0, ours.fileno(), GLib.IOCondition.IN | GLib.IOCondition.HUP, self.at)
        self.call(self.profile[0], self.profile[1], "org.bluez.Profile1", "NewConnection", GLib.Variant("(oha{sv})", (D, n, {})),
                  lambda _g, e: answer and (answer.return_dbus_error("org.bluez.Error.Failed", e) if e else answer.return_value(None)), fds)

    def hang_line(self):
        if self.line:
            self.line.close()
            self.line = None

    def say(self, *lines):
        if self.line:
            self.line.send("".join(f"\r\n{x}\r\n" for x in lines).encode())

    def light(self, place, value):
        if self.lights[place - 1] != value:
            self.lights[place - 1] = value
            self.say(f"+CIEV: {place},{value}")

    def at(self, *_):
        if not self.line:
            return False
        try:
            data = self.line.recv(500)
        except OSError:
            data = b""
        if not data:
            self.hang_line()
            return False
        self.got += data
        *lines, self.got = self.got.split(b"\r")
        for line in lines:
            self.command(line.decode())
        return True

    def command(self, line):
        self.written.append(["at", line])
        if line.startswith("AT+BRSF"):
            self.say("+BRSF: 1007")
        elif line == "AT+CIND=?":
            self.say('+CIND: ("call",(0,1)),("callsetup",(0-3)),("callheld",(0-2)),("service",(0,1)),("signal",(0-5)),("roam",(0,1)),("battchg",(0-5))')
        elif line == "AT+CIND?":
            self.say("+CIND: " + ",".join(map(str, self.lights)))
        elif line == "AT+COPS?":
            self.say('+COPS: 0,0,"IR-MCI"')
        elif line == "AT+CLCC":
            state = {(1, 0): 0, (0, 1): 4, (0, 2): 2, (0, 3): 3}.get((self.lights[0], self.lights[1]))
            if state is not None:
                self.say(f'+CLCC: 1,{int(not self.out)},{state},0,0,"{self.number}",145')
        elif line == "ATA":
            self.say("OK")
            self.do("answered", {})
            return
        elif line == "AT+CHUP":
            self.say("OK")
            self.do("over", {})
            return
        elif re.match(r"ATD.+;$", line):
            self.number, self.out = line[3:-1], True
            self.say("OK")
            self.light(2, 2)
            return
        elif line.startswith("AT+CHLD=") and line[8] == "?":
            self.say("+CHLD: (0,1,2,3)")
        self.say("OK")

    # ---- what a test makes it do
    def do(self, word, v):
        if word == "tap":            # the person taps the PC on the phone
            if not self.agent:
                return "the PC does not wait"
            self.add(D, "org.bluez.Device1", {"Address": "AA:BB:CC:00:11:22", "Alias": v.get("name", "Sara’s iPhone"), "Paired": False, "Trusted": False, "Connected": True,
                                              "ServicesResolved": False})
            self.code = None

            def said(_got, error):
                self.code = error or "yes"
                if not error:
                    self.change(D, "org.bluez.Device1", Paired=True, Bonded=True)
                    self.do("near", {})
            self.call(self.agent[0], self.agent[1], "org.bluez.Agent1", "RequestConfirmation", GLib.Variant("(ou)", (D, 42017)), said)
        elif word == "known":        # it was paired before
            self.add(D, "org.bluez.Device1", {"Address": "AA:BB:CC:00:11:22", "Alias": "Sara’s iPhone", "Paired": True, "Trusted": True, "Connected": False, "ServicesResolved": False})
            self.do("near", {})
        elif word == "near":
            self.change(D, "org.bluez.Device1", Connected=True)
            for path, uuid in UUID.items():
                self.add(path, "org.bluez.GattCharacteristic1", {"UUID": uuid})
            self.add(D, "org.bluez.Battery1", {"Percentage": v.get("battery", 76)})
            self.change(D, "org.bluez.Device1", ServicesResolved=True)
        elif word == "battery":
            self.change(D, "org.bluez.Battery1", Percentage=v["level"])
        elif word == "away":
            self.hang_line()
            self.listening.clear()
            self.change(D, "org.bluez.Device1", Connected=False, ServicesResolved=False)
            for path in UUID:
                self.remove(path)
        elif word == "note":
            self.notes[v["uid"]] = {"flags": 16, "category": 4, "app": "com.example.app", "date": time.strftime("%Y%m%dT%H%M%S"), "no": "Clear", **v}
            self.apps.update(v.get("apps", {}))
            self.tell(v["uid"], self.notes[v["uid"]], 1 if v.get("again") else 0)
        elif word == "unnote":
            self.tell(v["uid"], self.notes.pop(v["uid"]), 2)
        elif word == "music":
            self.music = v
            for key in v:
                self.value("2f7c", self.piece(*map(int, key.split(","))))
        elif word == "ring":
            self.number, self.out = v["number"], False
            self.light(2, 1)
            self.say("RING", f'+CLIP: "{self.number}",145')
        elif word == "answered":
            self.light(1, 1)
            self.light(2, 0)
        elif word == "over":
            self.light(1, 0)
            self.light(2, 0)
        elif word == "refuse":
            self.refuse = v["times"]
        elif word == "deaf":
            self.deaf = v["times"]
        return {"advert": self.advert, "agent": bool(self.agent), "profile": self.profile and self.profile[2], "line": bool(self.line), "written": self.written[-60:],
                "adapter": self.objects[A]["org.bluez.Adapter1"], "device": self.objects.get(D, {}).get("org.bluez.Device1"), "code": getattr(self, "code", None)}


if __name__ == "__main__":
    system = Gio.bus_get_sync(Gio.BusType.SYSTEM)
    phone = IPhone(system)
    Gio.bus_own_name_on_connection(system, "org.bluez", 0, lambda *_: print("ready", flush=True), lambda *_: sys.exit("org.bluez is taken"))
    GLib.MainLoop().run()
