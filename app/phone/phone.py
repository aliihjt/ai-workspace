#!/usr/bin/env python3
"""The iPhone and this PC, over Bluetooth only: its notifications, what it plays, and its calls. No app on the phone, no internet, no account.

`phone.py serve` is the part that stays (started by the desktop through D-Bus, name org.aiworkspace.Phone, in the person's own
session, without any special right); every other word (`aiw phone status`, `call NUMBER`, …) asks it something.

How it works: BlueZ, the system's Bluetooth service, does the radio. The PC calls out (an advertisement) that it wants Apple's
notification service; the phone connects by itself, also later when it comes back. Notifications and media: apple.py. Calls:
handsfree.py. What plays is shown as a normal player (MPRIS), so it is in the clock menu, on the lock screen and on the media keys.
Notifications are kept in memory only; calls in $DATA/phone/calls.json. Nothing is taken from the phone that it was not asked for there.
Only the Python standard library and PyGObject, which the desktop itself has.
"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apple  # noqa: E402
import handsfree  # noqa: E402

HOME = os.path.expanduser("~")
DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local", "share"), "aiworkspace")
CONFIG = os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config")
FOLDER = os.path.join(DATA, "phone")
SETTINGS = os.path.join(CONFIG, "aiworkspace", "settings")
LOW = 20                                     # percent
NET_ID = "4c110a5e-0f1c-4b6e-9d53-1f0e5b1c0a4e"  # our connection in NetworkManager
DEFAULTS = {"phone": "on", "phonenotify": "on", "phonemedia": "on", "phonecalls": "on", "phonesound": "off", "phonecode": "on", "phonebattery": "on", "phonepause": "on"}
NAME, PATH = "org.aiworkspace.Phone", "/org/aiworkspace/Phone"
BLUEZ, OURS = "org.bluez", "/org/aiworkspace/phone"
HANDSFREE, GATEWAY = "0000111e-0000-1000-8000-00805f9b34fb", "0000111f-0000-1000-8000-00805f9b34fb"
PAIR_S = 180
KEEP_CALLS, KEEP_NOTIFICATIONS = 200, 200

INTERFACE = f"""<node><interface name="{NAME}">
  <method name="State"><arg type="s" direction="out"/></method>
  <method name="Pair"/><method name="StopPairing"/>
  <method name="Confirm"><arg type="b" direction="in"/></method>
  <method name="Forget"/><method name="Connect"/>
  <method name="Call"><arg type="s" direction="in"/></method>
  <method name="Answer"/><method name="HangUp"/><method name="Swap"/>
  <method name="Mute"><arg type="b" direction="in"/></method>
  <method name="Here"><arg type="b" direction="in"/></method>
  <method name="Internet"><arg type="b" direction="in"/></method>
  <method name="Tone"><arg type="s" direction="in"/></method>
  <method name="Media"><arg type="s" direction="in"/></method>
  <method name="Act"><arg type="u" direction="in"/><arg type="b" direction="in"/></method>
  <method name="Recent"><arg type="s" direction="out"/></method>
  <method name="Notifications"><arg type="s" direction="out"/></method>
  <method name="Find"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
  <method name="Restart"/>
  <method name="ClearRecent"/><method name="ClearNotifications"/><method name="Sync"/>
  <signal name="Changed"><arg type="s"/></signal>
  <signal name="Copy"><arg type="s"/></signal>
</interface></node>"""
BLUEZ_CALLS_US = """<node>
<interface name="org.bluez.Agent1">
  <method name="Release"/><method name="Cancel"/>
  <method name="RequestPinCode"><arg type="o" direction="in"/><arg type="s" direction="out"/></method>
  <method name="DisplayPinCode"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
  <method name="RequestPasskey"><arg type="o" direction="in"/><arg type="u" direction="out"/></method>
  <method name="DisplayPasskey"><arg type="o" direction="in"/><arg type="u" direction="in"/><arg type="q" direction="in"/></method>
  <method name="RequestConfirmation"><arg type="o" direction="in"/><arg type="u" direction="in"/></method>
  <method name="RequestAuthorization"><arg type="o" direction="in"/></method>
  <method name="AuthorizeService"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
</interface>
<interface name="org.bluez.Profile1">
  <method name="Release"/>
  <method name="NewConnection"><arg type="o" direction="in"/><arg type="h" direction="in"/><arg type="a{sv}" direction="in"/></method>
  <method name="RequestDisconnection"><arg type="o" direction="in"/></method>
</interface>
<interface name="org.bluez.LEAdvertisement1">
  <method name="Release"/>
  <property name="Type" type="s" access="read"/><property name="SolicitUUIDs" type="as" access="read"/>
  <property name="LocalName" type="s" access="read"/><property name="Discoverable" type="b" access="read"/>
</interface></node>"""
PLAYER = """<node><interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/><method name="Quit"/>
  <property name="CanQuit" type="b" access="read"/><property name="CanRaise" type="b" access="read"/><property name="HasTrackList" type="b" access="read"/>
  <property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
  <property name="SupportedUriSchemes" type="as" access="read"/><property name="SupportedMimeTypes" type="as" access="read"/>
</interface><interface name="org.mpris.MediaPlayer2.Player">
  <method name="Next"/><method name="Previous"/><method name="Pause"/><method name="PlayPause"/><method name="Stop"/><method name="Play"/>
  <method name="Seek"><arg type="x" direction="in"/></method>
  <method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
  <method name="OpenUri"><arg type="s" direction="in"/></method>
  <property name="PlaybackStatus" type="s" access="read"/><property name="Rate" type="d" access="read"/>
  <property name="Metadata" type="a{sv}" access="read"/><property name="Volume" type="d" access="read"/><property name="Position" type="x" access="read"/>
  <property name="MinimumRate" type="d" access="read"/><property name="MaximumRate" type="d" access="read"/>
  <property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/><property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/><property name="CanSeek" type="b" access="read"/><property name="CanControl" type="b" access="read"/>
</interface></node>"""


def log(*what):
    print("phone:", *what, flush=True)


def settings():
    conf = dict(DEFAULTS, enabled="on")
    try:
        with open(SETTINGS, encoding="utf-8") as f:
            for line in f:
                key, _, value = line.strip().partition("=")
                if key in conf:
                    conf[key] = "off" if value.strip().lower() in ("off", "0", "no", "false") else "on"
    except OSError:
        pass
    return conf


def load(name, default):
    try:
        with open(os.path.join(FOLDER, name), encoding="utf-8") as f:
            got = json.load(f)
        return got if isinstance(got, type(default)) else default
    except (OSError, ValueError):
        return default


def save(name, what):
    os.makedirs(FOLDER, mode=0o700, exist_ok=True)
    path = os.path.join(FOLDER, name)
    with open(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(what, f, ensure_ascii=False)
    os.replace(path + ".new", path)


def last_digits(number):
    """The same person with or without the country's code: compare the end of the number."""
    return re.sub(r"\D", "", number or "")[-9:]


def cards(text):
    """vCards (contacts, or calls with their time) → [{name, numbers, kind, at}]."""
    out = []
    for card in re.findall(r"BEGIN:VCARD(.*?)END:VCARD", re.sub(r"\r?\n[ \t]", "", text), re.S):
        one = {"name": "", "numbers": [], "kind": "", "at": 0}
        for line in card.splitlines():
            key, _, value = line.partition(":")
            what, *more = key.split(";")
            what, value = what.split(".")[-1].upper(), re.sub(r"\\([,;\\])", r"\1", value).strip()
            if what == "FN" and value:
                one["name"] = value
            elif what == "N" and value and not one["name"]:
                one["name"] = " ".join(p for p in (value.split(";") + ["", ""])[1::-1] if p)
            elif what == "TEL" and value:
                one["numbers"].append(value)
            elif what == "X-IRMC-CALL-DATETIME":
                one["kind"] = re.sub(r"^TYPE=", "", more[0], flags=re.I).lower() if more else ""
                one["at"] = int(apple.when(value.rstrip("Z"))) if value else 0
        out.append(one)
    return out


# ---------------------------------------------------------------- the sound system lets go of the calls
LUA = """-- 4lii OS: the iPhone's calls are answered by 4lii OS (app/phone), and its music {music}. `aiw phone forget` removes this file.
bluez_monitor.properties["bluez5.roles"] = "[ {roles} ]"
"""
CONF = """# 4lii OS: the iPhone's calls are answered by 4lii OS (app/phone), and its music {music}. `aiw phone forget` removes this file.
monitor.bluez.properties = {{
  bluez5.roles = [ {roles} ]
}}
"""


def sound_files():
    folder = os.path.join(CONFIG, "wireplumber")
    return {os.path.join(folder, "bluetooth.lua.d", "80-4lii-phone.lua"): LUA, os.path.join(folder, "wireplumber.conf.d", "80-4lii-phone.conf"): CONF}


def sound_setup(on, music_here=False):
    """PipeWire takes the hands-free part for itself, and offers the PC as a speaker. True: something changed (it was started again)."""
    changed = False
    for path, text in sound_files().items():
        want = text.format(music="plays on this PC" if music_here else "stays on the phone",
                           roles=("a2dp_sink " if music_here else "") + "a2dp_source bap_sink bap_source hfp_ag") if on else None
        try:
            with open(path, encoding="utf-8") as f:
                have = f.read()
        except OSError:
            have = None
        if have == want:
            continue
        changed = True
        if want is None:
            os.unlink(path)
        else:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(want)
    if changed:
        try:
            Gio.Subprocess.new(["systemctl", "--user", "try-restart", "wireplumber.service"], Gio.SubprocessFlags.STDERR_SILENCE)
        except GLib.Error as e:
            log("the sound system was not started again:", e.message)
    return changed


# ----------------------------------------------------------------
class Phone:
    def __init__(self, loop, system, session):
        self.loop, self.system, self.session = loop, system, session
        self.conf = settings()
        self.mine = load("phone.json", {})       # {address, name}
        self.objects, self.adapter = {}, None    # what BlueZ has: path → {interface: properties}
        self.pairing = self.confirm = None       # {until, before} · {device, code, answer}
        self.error = ""
        self.agent = self.profile = self.said = False
        self.retry = 0
        self.hands = self.voice = self.ringing = None
        self.music, self.player, self.shown_player = apple.Music(), 0, None
        self.source = self.control = self.data_path = self.command = self.update = None
        self.asking, self.wishes, self.piece, self.ask_timer = None, [], b"", 0
        self.items, self.apps, self.shown = {}, {}, {}        # uid → notification · app id → name · uid → the desktop's number
        self.codes = {}                          # uid → the code in it
        self.log = []                            # every notification since the log-in, oldest first
        self.now = self.caller = None            # the call as it is written down · (name, time) from the call's notification
        self.calls = load("calls.json", [])
        self.contacts = load("contacts.json", {})
        self.numbers = load("numbers.json", {})
        self.theirs = load("recents.json", [])   # the phone's own list, when it gives it
        self.synced, self.syncing = 0, False
        self.paused = []
        self._say = self._connecting = self._idle = 0

        info = Gio.DBusNodeInfo.new_for_xml(INTERFACE).interfaces[0]
        session.register_object(PATH, info, self._asked, None, None)
        for one in Gio.DBusNodeInfo.new_for_xml(BLUEZ_CALLS_US).interfaces:
            system.register_object(OURS, one, self._bluez_asks, self._advert, None)
        session.signal_subscribe("org.freedesktop.Notifications", "org.freedesktop.Notifications", None, None, None, 0, self._desktop_said)
        os.makedirs(os.path.dirname(SETTINGS), mode=0o700, exist_ok=True)
        self._watch = Gio.File.new_for_path(SETTINGS).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, None)
        self._watch.connect("changed", lambda *_: self._later("_conf", 300, self._settings))
        for signal, interface in (("InterfacesAdded", "org.freedesktop.DBus.ObjectManager"), ("InterfacesRemoved", "org.freedesktop.DBus.ObjectManager"),
                                  ("PropertiesChanged", "org.freedesktop.DBus.Properties")):
            system.signal_subscribe(BLUEZ, interface, signal, None, None, 0, self._bluez_said)
        Gio.bus_watch_name_on_connection(system, BLUEZ, Gio.BusNameWatcherFlags.NONE, lambda *_: self._bluez_up(), lambda *_: self._bluez_down())
        self._settled()

    _conf = 0

    def _later(self, name, ms, run):
        if getattr(self, name):
            GLib.source_remove(getattr(self, name))

        def go():
            setattr(self, name, 0)
            run()
            return GLib.SOURCE_REMOVE
        setattr(self, name, GLib.timeout_add(ms, go))

    # ---- calls to other programs: never waits
    def bluez(self, path, interface, method, args=None, done=None, timeout=30000):
        def finished(bus, result):
            try:
                got = bus.call_finish(result)
            except GLib.Error as e:
                if done:
                    done(None, e.message)
                else:
                    log(method, e.message)
                return
            if done:
                done(got.unpack(), None)
        self.system.call(BLUEZ, path, interface, method, args, None, Gio.DBusCallFlags.NONE, timeout, None, finished)

    def put(self, path, interface, name, value, done=None):
        self.bluez(path, "org.freedesktop.DBus.Properties", "Set", GLib.Variant("(ssv)", (interface, name, value)), done or (lambda *_: None))

    def have(self, path, interface):
        return self.objects.get(path, {}).get(interface, {})

    # ---- BlueZ comes, goes and changes
    def _bluez_up(self):
        def got(answer, error):
            if error:
                log("BlueZ:", error)
                return
            self.objects = answer[0]
            self._look()
        self.bluez("/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects", None, got)

    def _bluez_down(self):
        self.objects, self.adapter = {}, None
        self.agent = self.profile = self.said = False
        self._apple_gone()
        self._look()

    def _bluez_said(self, _bus, _sender, path, _interface, signal, args):
        args = args.unpack()
        if signal == "InterfacesAdded":
            self.objects.setdefault(args[0], {}).update(args[1])
            self._later("_looking", 150, self._look)
        elif signal == "InterfacesRemoved":
            for name in args[1]:
                self.objects.get(args[0], {}).pop(name, None)
            if not self.objects.get(args[0]):
                self.objects.pop(args[0], None)
            if args[0] in (self.source, self.control, self.data_path):
                self._apple_gone()
            elif args[0] in (self.command, self.update):
                self._music_gone()
            self._later("_looking", 150, self._look)
        else:
            interface, new, _gone = args
            self.objects.setdefault(path, {}).setdefault(interface, {}).update(new)
            if interface == "org.bluez.GattCharacteristic1":
                if "Value" in new:
                    self._heard(path, bytes(new["Value"]))
                return
            if interface == "org.bluez.Device1" and ({"Paired", "Bonded"} & set(new)) and new.get("Paired", new.get("Bonded")):
                self._paired(path)
            if interface == "org.bluez.Device1" and "Address" in new and path == self.mine.get("path"):
                self.mine["address"] = new["Address"]  # it showed a passing address first (iPhones do), and now its own
                save("phone.json", self.mine)
            if interface == "org.bluez.Device1" and new.get("Connected") is False and path == self.device:
                self._apple_gone()
                self._try_apple = self._try_music = 0
            self._later("_looking", 150, self._look)

    _looking = 0

    @property
    def device(self):
        """The path of our phone in BlueZ."""
        want = self.mine.get("address")
        return next((p for p, i in self.objects.items() if want and i.get("org.bluez.Device1", {}).get("Address") == want), None)

    def _look(self):
        """Everything that should be so now, is made so: safe to call at any time."""
        adapters = [p for p, i in self.objects.items() if "org.bluez.Adapter1" in i]
        self.adapter = next((p for p in adapters if self.have(p, "org.bluez.Adapter1").get("Powered")), adapters[0] if adapters else None)
        on = self.conf["phone"] == "on"
        powered = bool(self.adapter and self.have(self.adapter, "org.bluez.Adapter1").get("Powered"))
        device = self.device
        info = self.have(device, "org.bluez.Device1") if device else {}
        if device and not self.pairing and not info.get("Paired", True):
            device = None                        # it was removed somewhere else
        if on and device and info.get("Alias") and info["Alias"] != self.mine.get("name"):
            self.mine["name"] = info["Alias"]
            save("phone.json", self.mine)
        if on and device:
            self._find_services(device, info)
        want_calls = on and powered and (self.pairing or device) and self.conf["phonecalls"] == "on"
        if want_calls and not self.profile:
            self._take_calls()
        elif not want_calls and self.profile:
            self._leave_calls()
        if self.pairing and powered and self.have(self.adapter, "org.bluez.Adapter1").get("Discoverable") is False and not self.pairing.get("open"):
            self._open_door()
        # call out for the phone while its notifications are not here (it connects by itself then, also after it was away)
        self._advertise(bool(on and powered and (self.pairing or (device and not self.source))))
        if device and powered and info.get("Connected") and self.profile and not self.hands and not self._connecting and time.time() > self._try_calls:
            self._try_calls = time.time() + 60
            self._later("_connecting", 1500, self._connect_calls)
        self._tell()
        self._settled()

    _try_calls = 0

    # ---- the advertisement: "I would like Apple's notifications"
    def _advert(self, _bus, _sender, _path, _interface, name):
        return {"Type": GLib.Variant("s", "peripheral"), "SolicitUUIDs": GLib.Variant("as", [apple.ANCS]),
                "LocalName": GLib.Variant("s", self._pc_name()[:20]), "Discoverable": GLib.Variant("b", bool(self.pairing))}[name]

    def _pc_name(self):
        return self.have(self.adapter, "org.bluez.Adapter1").get("Alias") or socket.gethostname()

    def _advertise(self, want):
        want = ("open" if self.pairing else "quiet") if want else False
        if want == self.said or self._changing:
            return
        self._changing = True
        manager = "org.bluez.LEAdvertisingManager1"

        def done(_got, error):
            self._changing = False
            if error and self.said:
                log("no advertisement:", error)
                self.said = "failed" if want else False
                # an answer that came too late: Bluetooth may have it after all, and would refuse it for ever
                self.bluez(self.adapter, manager, "UnregisterAdvertisement", GLib.Variant("(o)", (OURS,)), lambda *_: None)
                self._later("_again", 1500 if "AlreadyExists" in error or "Timeout" in error else 20000, self._advert_again)
            self._later("_looking", 150, self._look)

        def on(*_):
            self.said = want
            if want:
                self.bluez(self.adapter, manager, "RegisterAdvertisement", GLib.Variant("(oa{sv})", (OURS, {})), done, 5000)  # it takes milliseconds, or BlueZ never answers
            else:
                done(None, None)
        if self.said == "failed":
            self._changing = False
            return
        if self.said:
            self.bluez(self.adapter, manager, "UnregisterAdvertisement", GLib.Variant("(o)", (OURS,)), on)
        else:
            on()

    _changing, _again = False, 0

    def _advert_again(self):
        self.said = False
        self._look()

    # ---- pairing: the PC can be seen for three minutes, the person taps it on the phone and compares a code
    def pair(self):
        if not self.adapter:
            self.error = "No Bluetooth was found in this PC."
            return self._tell()
        self.error = ""
        now = self.have(self.adapter, "org.bluez.Adapter1")
        self.pairing = {"until": time.time() + PAIR_S, "before": {k: now.get(k) for k in ("Discoverable", "Pairable")}}
        sound_setup(self.conf["phonecalls"] == "on", self.conf["phonesound"] == "on")
        if not self.agent:
            def registered(_got, error):
                self.agent = not error
                if error:
                    log("agent:", error)
                else:
                    self.bluez("/org/bluez", "org.bluez.AgentManager1", "RequestDefaultAgent", GLib.Variant("(o)", (OURS,)))
            self.bluez("/org/bluez", "org.bluez.AgentManager1", "RegisterAgent", GLib.Variant("(os)", (OURS, "DisplayYesNo")), registered)
        if now.get("Powered"):
            self._open_door()
        else:
            def powered(_got, error):
                if error:
                    self.error = "Bluetooth is off and could not be turned on. Turn it on in the top-right menu."
                    self.stop_pairing()
            self.put(self.adapter, "org.bluez.Adapter1", "Powered", GLib.Variant("b", True), powered)
        self._later("_door", PAIR_S * 1000, lambda: self.stop_pairing("The iPhone did not come. Try again, and keep its Bluetooth page open."))
        self._look()

    _door = 0

    def _open_door(self):
        self.pairing["open"] = True
        self.put(self.adapter, "org.bluez.Adapter1", "Pairable", GLib.Variant("b", True))
        self.put(self.adapter, "org.bluez.Adapter1", "DiscoverableTimeout", GLib.Variant("u", PAIR_S))
        self.put(self.adapter, "org.bluez.Adapter1", "Discoverable", GLib.Variant("b", True))

    def stop_pairing(self, error=""):
        if self._door:
            GLib.source_remove(self._door)
            self._door = 0
        if not self.pairing:
            return
        before, self.pairing = self.pairing["before"], None
        if error:
            self.error = error
        if self.adapter:
            for key, value in before.items():
                if isinstance(value, bool):
                    self.put(self.adapter, "org.bluez.Adapter1", key, GLib.Variant("b", value))
        self._answer(False)
        if not self.mine:
            self._drop_agent()
            sound_setup(False)
        self._look()

    def _drop_agent(self):
        if self.agent:
            self.agent = False
            self.bluez("/org/bluez", "org.bluez.AgentManager1", "UnregisterAgent", GLib.Variant("(o)", (OURS,)), lambda *_: None)

    def _answer(self, yes):
        """The person compared the codes."""
        confirm, self.confirm = self.confirm, None
        if confirm:
            if yes:
                self.pairing and self.pairing.update(chosen=confirm["device"])
                confirm["answer"].return_value(None)
            else:
                confirm["answer"].return_dbus_error("org.bluez.Error.Rejected", "The person said no")
        self._tell()

    def _paired(self, path):
        info = self.have(path, "org.bluez.Device1")
        if not self.pairing or self.pairing.get("chosen") != path or not info.get("Address"):
            return
        self.mine = {"address": info["Address"], "name": info.get("Alias") or info.get("Name") or "iPhone", "path": path}
        save("phone.json", self.mine)
        self.put(path, "org.bluez.Device1", "Trusted", GLib.Variant("b", True))
        self.error, self._try_calls = "", time.time() + 4  # the phone first; if it does not open the calls itself, we do
        log("paired")
        self.stop_pairing()
        # the phone may ask once more, for its other kind of Bluetooth: the agent stays a little
        self._later("_leaving", 120_000, self._drop_agent)
        GLib.timeout_add_seconds(5, lambda: self._look() or GLib.SOURCE_REMOVE)

    _leaving = 0

    def forget(self):
        self.stop_pairing()
        device = self.device
        if self.hands:
            self.hands.close()
        self._apple_gone()
        if device and self.adapter:
            self._remove(device, 4)
        self.mine, self.calls, self.contacts, self.numbers, self.theirs, self.log, self.error = {}, [], {}, {}, [], [], ""
        for name in ("phone.json", "calls.json", "contacts.json", "numbers.json", "recents.json"):
            try:
                os.unlink(os.path.join(FOLDER, name))
            except OSError:
                pass
        self._run(["nmcli", "connection", "delete", "uuid", NET_ID], lambda *_: None)
        self._drop_agent()
        sound_setup(False)
        self._look()

    def _remove(self, device, tries):
        """A phone that is just connecting can stay in the list: then once more."""
        self.bluez(self.adapter, "org.bluez.Adapter1", "RemoveDevice", GLib.Variant("(o)", (device,)), lambda *_: None)

        def again():
            if self.adapter and self.have(device, "org.bluez.Device1") and device != self.device and not self.pairing:
                self._remove(device, tries - 1)
            return GLib.SOURCE_REMOVE
        if tries > 1:
            GLib.timeout_add_seconds(3, again)

    # ---- what BlueZ asks us
    def _bluez_asks(self, _bus, _sender, _path, interface, method, args, answer):
        args_ = args.unpack()
        if interface == "org.bluez.Agent1":
            if method in ("RequestConfirmation", "RequestAuthorization"):
                ours = self.mine and self.have(args_[0], "org.bluez.Device1").get("Address") == self.mine.get("address")
                if not self.pairing and not ours:
                    answer.return_dbus_error("org.bluez.Error.Rejected", "Not now")
                    return
                self._answer(False)
                self.confirm = {"device": args_[0], "answer": answer, "code": f"{args_[1]:06d}" if method == "RequestConfirmation" else ""}
                self._tell()
                return
            if method == "AuthorizeService":
                chosen = (self.pairing or {}).get("chosen") == args_[0] or (self.mine and args_[0] == self.device)
                if not chosen:
                    answer.return_dbus_error("org.bluez.Error.Rejected", "Not our phone")
                    return
            elif method == "Cancel":
                self.confirm = None
                self._tell()
            elif method == "Release":
                self.agent = False
            elif method in ("RequestPinCode", "RequestPasskey"):
                answer.return_dbus_error("org.bluez.Error.Rejected", "Not needed for a phone")
                return
        elif interface == "org.bluez.Profile1":
            if method == "NewConnection":
                try:
                    sock = socket.socket(fileno=answer.get_message().get_unix_fd_list().get(args_[1]))
                except (GLib.Error, OSError, AttributeError) as e:
                    log("no line for calls:", e)
                    answer.return_dbus_error("org.bluez.Error.Rejected", "No connection")
                    return
                if args_[0] != self.device and args_[0] != (self.pairing or {}).get("chosen"):
                    sock.close()
                    answer.return_dbus_error("org.bluez.Error.Rejected", "Not our phone")
                    return
                self._calls_come(sock, args_[0])
            elif method == "RequestDisconnection" and self.hands:
                self.hands.close()
            elif method == "Release":
                self.profile = False
        elif method == "Release" and interface == "org.bluez.LEAdvertisement1":
            self.said = False
            self._later("_looking", 1000, self._look)
        answer.return_value(None)

    # ---- notifications and media: Apple's two services on the phone
    def _find_services(self, device, info):
        if not info.get("ServicesResolved"):
            return
        found = {i["org.bluez.GattCharacteristic1"].get("UUID", "").lower(): p for p, i in self.objects.items()
                 if p.startswith(device + "/") and "org.bluez.GattCharacteristic1" in i}
        listen = lambda path, done: self.bluez(path, "org.bluez.GattCharacteristic1", "StartNotify", None, done)  # noqa: E731
        if not self.source and {apple.ANCS_SOURCE, apple.ANCS_CONTROL, apple.ANCS_DATA} <= set(found) and time.time() > self._try_apple:
            source = self.source = found[apple.ANCS_SOURCE]
            self.control, self.data_path = found[apple.ANCS_CONTROL], found[apple.ANCS_DATA]
            self._try_apple = time.time() + 10

            def on(_got, error):
                if error:
                    log("no notifications:", error)
                    if self.source == source:
                        self._apple_gone()
                    self._later("_again2", 11000, self._look)
                else:
                    self._tell()
            listen(self.data_path, lambda _g, e: on(None, e) if e else listen(source, on))
        if not self.update and self.conf["phonemedia"] == "on" and {apple.AMS_COMMAND, apple.AMS_UPDATE} <= set(found) and time.time() > self._try_music:
            update = self.update = found[apple.AMS_UPDATE]
            self.command, self.attribute = found[apple.AMS_COMMAND], found.get(apple.AMS_ATTRIBUTE)
            self._try_music = time.time() + 10

            def ready(_got, error):
                if error:
                    log("no media:", error)
                    if self.update == update:
                        self._music_gone()
                    self._later("_again2", 11000, self._look)
                    return
                for wanted in apple.Music.WANTED:
                    self._write(update, wanted)
                self._tell()
            listen(update, ready)

    _try_apple = _try_music = _again2 = 0
    attribute = None

    def _write(self, path, data, done=None):
        self.bluez(path, "org.bluez.GattCharacteristic1", "WriteValue", GLib.Variant("(aya{sv})", (bytes(data), {"type": GLib.Variant("s", "request")})), done)

    def _apple_gone(self):
        self.source = self.control = self.data_path = None
        self.asking, self.wishes, self.piece = None, [], b""
        self._stop_asking()
        for uid in list(self.shown):             # the desktop keeps them, but their buttons can't reach the phone any more
            self.shown.pop(uid)
        self.items = {}
        self._music_gone()

    def _music_gone(self):
        self.command = self.update = self.attribute = None
        self.music = apple.Music()
        self._show_player()

    def _heard(self, path, data):
        if path == self.source:
            event = apple.event(data)
            if not event:
                return
            if event["what"] == apple.REMOVED:
                self.items.pop(event["uid"], None)
                self.wishes = [w for w in self.wishes if w != ("n", event["uid"])]
                number = self.shown.pop(event["uid"], None)
                if number:
                    self._desktop("CloseNotification", GLib.Variant("(u)", (number,)))
                self._tell()
                return
            self.items[event["uid"]] = event
            self._wish(("n", event["uid"]))
        elif path == self.data_path:
            self.piece += data
            got = apple.answer(self.piece)
            if got is not None:
                self.piece = b""
                asked, self.asking = self.asking, None
                self._stop_asking()
                if got.get("name") is not None and "app" in got:
                    self.apps[got["app"]] = got["name"] or got["app"]
                elif "uid" in got and got["uid"] in self.items and asked == ("n", got["uid"]):
                    self.items[got["uid"]].update(got)
                    if got["app"] and got["app"] not in self.apps:
                        self.wishes.insert(0, ("a", got["app"]))
                self._ready()
                self._next_wish()
        elif path == self.update:
            entity, attribute = (data[0], data[1]) if len(data) > 1 else (0, 0)
            if self.music.update(data) and self.attribute:
                self._whole(entity, attribute)
            self._show_player()
            self._tell()

    def _whole(self, entity, attribute):
        """A long title comes cut: read all of it."""
        path = self.attribute

        def got(answer, error):
            if not error:
                self.music.put(entity, attribute, bytes(answer[0]).decode("utf-8", "ignore"))
                self._show_player()
                self._tell()

        def asked(_got, error):
            if not error:
                self.bluez(path, "org.bluez.GattCharacteristic1", "ReadValue", GLib.Variant("(a{sv})", ({},)), got)
        self._write(path, bytes([entity, attribute]), asked)

    # one question at a time: the answers have no name on them
    def _wish(self, wish):
        if wish not in self.wishes:
            self.wishes.append(wish)
        self._next_wish()

    def _next_wish(self):
        if self.asking or not self.wishes or not self.control:
            return
        kind, what = self.asking = self.wishes.pop(0)
        self.piece = b""

        def sent(_got, error):
            if error and self.asking == (kind, what):  # that notification is gone already
                if kind == "a":
                    self.apps[what] = what.rpartition(".")[2].capitalize()
                else:
                    self.items.pop(what, None)
                self._skip()
        self._write(self.control, apple.ask_notification(what) if kind == "n" else apple.ask_app(what), sent)
        self.ask_timer = GLib.timeout_add_seconds(6, self._too_late)

    def _too_late(self):
        self.ask_timer = 0
        if self.asking and self.asking[0] == "a":
            self.apps[self.asking[1]] = self.asking[1].rpartition(".")[2].capitalize()
        self._skip()
        return GLib.SOURCE_REMOVE

    def _skip(self):
        self.asking, self.piece = None, b""
        self._stop_asking()
        self._ready()
        self._next_wish()

    def _stop_asking(self):
        if self.ask_timer:
            GLib.source_remove(self.ask_timer)
            self.ask_timer = 0

    def _ready(self):
        """Shows each notification once everything about it is known."""
        for uid, item in list(self.items.items()):
            if "app" not in item or item["app"] not in self.apps or item.get("done") == (item["title"], item["text"]):
                continue
            item["done"] = (item["title"], item["text"])
            self._show(uid, item)

    def _show(self, uid, item):
        name = self.apps[item["app"]]
        title = item["title"] or name
        text = "\n".join(t for t in (item.get("subtitle"), item.get("text")) if t)
        at = int(apple.when(item.get("date", "")))
        if item["category"] == "call":
            self.caller = (title, time.time())
            if self.hands and self.hands.ready:
                self._calls_changed()
                return                           # the call itself is on the screen
        seen = any((n["app"], n["title"], n["text"], n["at"]) == (name, title, text, at) for n in self.log)
        if not seen:
            self.log = (self.log + [{"uid": uid, "app": name, "title": title, "text": text, "at": at, "kind": item["category"],
                                     "yes": item.get("yes", ""), "no": item.get("no", ""), "code": apple.code_in(f"{title}\n{text}")}])[-KEEP_NOTIFICATIONS:]
            if item["category"] == "missed":
                self._missed(title, at)
        else:
            for n in self.log:
                if (n["app"], n["title"], n["text"], n["at"]) == (name, title, text, at):
                    n["uid"] = uid               # the phone gives new numbers each time it comes back
        self._tell()
        if seen or item["flags"] & apple.OLD or self.conf["phonenotify"] != "on":
            return
        actions = [x for key, label in (("yes", item.get("yes")), ("no", item.get("no"))) if label for x in (key, f"{label} on iPhone" if len(label) < 12 else label)]
        code = apple.code_in(f"{title}\n{text}") if self.conf["phonecode"] == "on" else ""
        if code:
            self.codes[uid] = code
            actions = ["copy", f"Copy {code}", *actions]
        urgency = 2 if item["category"] == "call" else 0 if item["flags"] & apple.SILENT else 1
        safe = GLib.markup_escape_text(text, -1)
        hints = {"urgency": GLib.Variant("y", urgency), "category": GLib.Variant("s", "x-4lii.phone")}

        def shown(got):
            if got and uid in self.items:
                self.shown[uid] = got[0]
        self._desktop("Notify", GLib.Variant("(susssasa{sv}i)", (f"{name} · iPhone", self.shown.get(uid, 0), "phone-symbolic", title, safe, actions, hints, -1)), shown)

    def _desktop(self, method, args, done=None):
        def finished(bus, result):
            try:
                got = bus.call_finish(result).unpack()
            except GLib.Error as e:
                log(method, e.message)
                got = None
            if done:
                done(got)
        self.session.call("org.freedesktop.Notifications", "/org/freedesktop/Notifications", "org.freedesktop.Notifications", method, args,
                          None, Gio.DBusCallFlags.NONE, 5000, None, finished)

    def _desktop_said(self, _bus, _sender, _path, _interface, signal, args):
        args = args.unpack()
        uid = next((u for u, n in self.shown.items() if args and n == args[0]), None)
        if uid is None:
            return
        if signal == "ActionInvoked" and args[1] == "copy":
            self.session.emit_signal(None, PATH, NAME, "Copy", GLib.Variant("(s)", (self.codes.get(uid, ""),)))
        elif signal == "ActionInvoked" and args[1] in ("yes", "no"):
            self.act(uid, args[1] == "yes")
        elif signal == "NotificationClosed":
            self.shown.pop(uid, None)
            self.codes.pop(uid, None)

    def act(self, uid, yes):
        if self.control and uid in self.items:
            self._write(self.control, apple.do_action(uid, yes))

    # ---- what plays: a normal player for the desktop
    def _show_player(self):
        want = self.conf["phonemedia"] == "on" and bool(self.update and self.music.title)
        if want and not self.player:
            self.ids = [self.session.register_object("/org/mpris/MediaPlayer2", one, self._player_asked, self._player_has, None)
                        for one in Gio.DBusNodeInfo.new_for_xml(PLAYER).interfaces]
            self.player = Gio.bus_own_name_on_connection(self.session, "org.mpris.MediaPlayer2.aiw_phone", Gio.BusNameOwnerFlags.NONE, None, None)
        elif not want and self.player:
            Gio.bus_unown_name(self.player)
            for one in self.ids:
                self.session.unregister_object(one)
            self.player, self.shown_player = 0, None
        if not want:
            return
        names = ("PlaybackStatus", "Metadata", "Rate", "Volume")
        new = {n: self._player_has(None, None, None, None, n) for n in names}
        key = str({n: v.unpack() for n, v in new.items()})
        if key != self.shown_player:
            self.shown_player = key
            self.session.emit_signal(None, "/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                     GLib.Variant("(sa{sv}as)", ("org.mpris.MediaPlayer2.Player", new, [])))
            self.session.emit_signal(None, "/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                     GLib.Variant("(sa{sv}as)", ("org.mpris.MediaPlayer2", {"Identity": self._player_has(None, None, None, None, "Identity")}, [])))

    def _player_has(self, _bus, _sender, _path, _interface, name):
        m = self.music
        if name == "Metadata":
            track = "/org/aiworkspace/phone/track/" + (re.sub(r"[^A-Za-z0-9]", "_", f"{m.title}{m.artist}".encode().hex()[:60]) or "x")
            data = {"mpris:trackid": GLib.Variant("o", track), "xesam:title": GLib.Variant("s", m.title), "xesam:album": GLib.Variant("s", m.album),
                    "xesam:artist": GLib.Variant("as", [m.artist] if m.artist else []), "mpris:length": GLib.Variant("x", int(m.length * 1e6))}
            return GLib.Variant("a{sv}", data)
        if name in ("CanQuit", "CanRaise", "HasTrackList", "CanSeek"):
            return GLib.Variant("b", name == "CanRaise")
        if name.startswith("Can"):
            return GLib.Variant("b", True)
        return {"Identity": lambda: GLib.Variant("s", f"{m.app} · iPhone" if m.app else "iPhone"), "DesktopEntry": lambda: GLib.Variant("s", "aiworkspace-home"),
                "PlaybackStatus": lambda: GLib.Variant("s", "Playing" if m.playing else "Paused"), "Rate": lambda: GLib.Variant("d", 1.0),
                "MinimumRate": lambda: GLib.Variant("d", 1.0), "MaximumRate": lambda: GLib.Variant("d", 1.0),
                "Volume": lambda: GLib.Variant("d", 1.0 if m.volume is None else m.volume), "Position": lambda: GLib.Variant("x", int(m.position * 1e6)),
                "SupportedUriSchemes": lambda: GLib.Variant("as", []), "SupportedMimeTypes": lambda: GLib.Variant("as", [])}[name]()

    def _player_asked(self, _bus, _sender, _path, _interface, method, _args, answer):
        what = {"Next": "next", "Previous": "previous", "Pause": "pause", "Stop": "pause", "Play": "play", "PlayPause": "toggle"}.get(method)
        if what:
            self.media(what)
        elif method == "Raise":
            try:
                Gio.Subprocess.new([os.path.join(HOME, ".local", "bin", "aiw"), "home", "phone"], Gio.SubprocessFlags.NONE)
            except GLib.Error as e:
                log(e.message)
        answer.return_value(None)

    def media(self, what):
        if self.command and what in apple.COMMANDS:
            self._write(self.command, bytes([apple.COMMANDS[what]]))

    # ---- calls
    def _take_calls(self):
        if self._taking:
            return
        self._taking = True

        def done(_got, error):
            self._taking = False
            self.profile = not error
            if error:
                # the sound system still has it: it was just told to let go
                self.retry += 1
                log("calls:", error)
                if self.retry < 8:
                    self._later("_again3", 2000 * self.retry, self._look)
                else:
                    self.error = "Another program has the calls of the phone. Log out and in once."
                    self._tell()
            else:
                self.retry = 0
                self._look()
        options = {"Name": GLib.Variant("s", "4lii OS calls"), "Version": GLib.Variant("q", 0x0107), "Features": GLib.Variant("q", handsfree.FEATURES & 31),
                   "AutoConnect": GLib.Variant("b", False), "RequireAuthorization": GLib.Variant("b", True)}
        self.bluez("/org/bluez", "org.bluez.ProfileManager1", "RegisterProfile", GLib.Variant("(osa{sv})", (OURS, HANDSFREE, options)), done)

    _taking, _again3 = False, 0

    def _leave_calls(self):
        self.profile = False
        self.bluez("/org/bluez", "org.bluez.ProfileManager1", "UnregisterProfile", GLib.Variant("(o)", (OURS,)), lambda *_: None)
        if self.hands:
            self.hands.close()

    def _connect_calls(self):
        if self.device and self.profile and not self.hands:
            self.bluez(self.device, "org.bluez.Device1", "ConnectProfile", GLib.Variant("(s)", (GATEWAY,)),
                       lambda _g, error: error and log("calls did not connect:", error))

    def _calls_come(self, sock, device):
        if self.hands:
            self.hands.close()
        address = self.have(device, "org.bluez.Device1").get("Address") or self.mine.get("address")
        self.voice = handsfree.Voice(self.have(self.adapter, "org.bluez.Adapter1").get("Address") or "00:00:00:00:00:00", address, self._voice_changed)
        self.hands = handsfree.HandsFree(sock, lambda _h: self._calls_changed(), self._calls_gone)
        log("calls: connected")
        self._later("_syncs", 6000, self.sync)
        self._tell()

    _syncs = 0

    def _calls_gone(self, hands):
        if self.hands is not hands:
            return
        self.hands = None
        self._write_down(None)
        if self.voice:
            self.voice.close()
            self.voice = None
        self._quiet()
        self._try_calls = time.time() + 5
        self._later("_looking", 6000, self._look)
        self._tell()

    def name_of(self, number):
        end = last_digits(number)
        return self.contacts.get(end, "") if len(end) >= 5 else ""

    def _calls_changed(self):
        call = self.hands.call if self.hands else None
        if call:
            call["name"] = call["name"] or self.name_of(call["number"])
            if not call["name"] and self.caller and time.time() - self.caller[1] < 60 and not call["out"]:
                name = self.caller[0]
                call["name"] = name if last_digits(name) != last_digits(call["number"]) or not last_digits(name) else ""
        self._write_down(call)
        if call and call["state"] in ("incoming", "waiting"):
            if self.hands.rings and self.hands.rings != self._rang and not self.voice.on and (not self.hands.rings_itself or self.hands.rings > 1):
                self._rang = self.hands.rings
                if not self.ringing or self.ringing.poll() is not None:
                    self.ringing = handsfree.ring()
        else:
            self._rang = 0
            self._quiet()
        if self.voice:
            self.voice.talking = bool(call and call["state"] in ("active", "dialing", "alerting", "waiting", "held"))
            if not call:
                self.voice.stop()
            if self.voice.on or (self._had and not call):
                self._want_sound = 0
            elif self._want_sound and call["state"] in ("active", "dialing", "alerting") and not self._sounding:
                self._later("_sounding", 1500, self._get_sound)
            self._had = bool(call)
        if call:
            self._pause_others()
        else:
            self._go_on()
        self._tell()

    _rang = _want_sound = _sounding = 0
    _had = False

    def _get_sound(self):
        """A call answered or begun here: the phone brings its sound by itself, but Linux refuses that until the next start after pairing
        (BlueZ lets a phone in that was paired over Bluetooth LE only then). So this side opens it."""
        if self._want_sound and self.voice and not self.voice.on and self.hands and self.hands.call:
            self._want_sound -= 1
            self.voice.talk()                    # when it fails, _voice_changed looks again

    def _quiet(self):
        if self.ringing and self.ringing.poll() is None:
            self.ringing.terminate()
        self.ringing = None

    def _voice_changed(self):
        if self.voice and (self.voice.on or self._want_sound):
            self._calls_changed()
        self._tell()

    # music on this PC stops for a call, and goes on after it
    def _pause_others(self):
        if self.paused is None or self._pausing or self.conf["phonepause"] != "on":
            return
        self._pausing = True

        def names(bus, result):
            try:
                found = bus.call_finish(result).unpack()[0]
            except GLib.Error:
                return
            for name in found:
                if name.startswith("org.mpris.MediaPlayer2.") and not name.endswith("aiw_phone"):
                    self.session.call(name, "/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties", "Get",
                                      GLib.Variant("(ss)", ("org.mpris.MediaPlayer2.Player", "PlaybackStatus")), None, Gio.DBusCallFlags.NONE, 1500, None, self._maybe_pause, name)
        self.session.call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames", None, None, Gio.DBusCallFlags.NONE, 1500, None, names)

    _pausing = False

    def _maybe_pause(self, bus, result, name):
        try:
            playing = bus.call_finish(result).unpack()[0] == "Playing"
        except GLib.Error:
            return
        if playing and self._pausing:
            self.paused.append(name)
            self._player(name, "Pause")

    def _player(self, name, method):
        self.session.call(name, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", method, None, None, Gio.DBusCallFlags.NO_AUTO_START, 1500, None, None)

    def _go_on(self):
        self._pausing = False
        for name in self.paused:
            self._player(name, "Play")
        self.paused = []

    def _write_down(self, call):
        """The list of calls: one line for each call, written when it is over."""
        now = time.time()
        if call and call["state"] == "waiting":
            return
        if call:
            if not self.now:
                self.now = {"out": call["out"], "number": "", "name": "", "at": int(now), "talk": 0, "told": False}
            for key in ("number", "name"):
                self.now[key] = call[key] or self.now[key]
            if call["state"] == "active" and not self.now["talk"]:
                self.now["talk"] = now
        elif self.now:
            one, self.now = self.now, None
            self.caller = None
            self._add_call({"out": one["out"], "number": one["number"], "name": one["name"], "at": one["at"],
                            "seconds": round(now - one["talk"]) if one["talk"] else 0, "missed": not one["out"] and not one["talk"] and not one["told"]})

    def _add_call(self, one):
        self.calls = (self.calls + [one])[-KEEP_CALLS:]
        save("calls.json", self.calls)
        self._tell()

    def _missed(self, title, at):
        """A missed call the PC heard of only through its notification."""
        if any(abs(c["at"] - at) < 150 and (c["name"] == title or last_digits(c["number"]) == last_digits(title)) for c in self.calls) or self.now:
            return
        number = handsfree.number_ok(title)
        self._add_call({"out": False, "number": number, "name": "" if number else title, "at": at, "seconds": 0, "missed": True})

    def recent(self):
        """Calls, newest first: the ones this PC saw, and the phone's own list where it adds something."""
        out = [dict(c) for c in self.calls]
        for c in self.theirs:
            if not any(abs(c["at"] - o["at"]) < 150 and (last_digits(c["number"]) == last_digits(o["number"]) or c["name"] == o["name"]) for o in out):
                out.append(dict(c))
        for c in out:
            c["name"] = c["name"] or self.name_of(c["number"])
        return sorted(out, key=lambda c: c["at"])[::-1][:KEEP_CALLS]

    def _leave_when_quiet(self):
        if self.pairing or (self.hands and self.hands.call):
            return GLib.SOURCE_CONTINUE
        self.loop.quit()
        return GLib.SOURCE_REMOVE

    def find(self, wish):
        """Whom to call: a number stays a number, a name is looked for in the calls and the contacts."""
        number = handsfree.number_ok(wish)
        if number:
            return [{"name": "", "number": number}]
        words, out = wish.lower().split(), {}
        known = [(c["name"], c["number"]) for c in self.recent()] + [(name, "") for name in self.contacts.values()]
        for name, number in known:
            if name and words and all(any(part.startswith(w) for part in name.lower().split()) for w in words):
                out[name] = out.get(name) or number
        return [{"name": name, "number": number or self.numbers[name]} for name, number in out.items() if number or self.numbers.get(name)][:5]

    # ---- the phone's own lists: contacts and recent calls, if it is allowed there
    def sync(self):
        if self.syncing or not self.mine or not self.hands or time.time() - self.synced < 600:
            return
        self.syncing, self.synced = True, time.time()
        obex = "org.bluez.obex"

        def call(path, interface, method, args, done, timeout=60000):
            def finished(bus, result):
                try:
                    done(bus.call_finish(result).unpack(), None)
                except GLib.Error as e:
                    done(None, e.message)
            self.session.call(obex, path, interface, method, args, None, Gio.DBusCallFlags.NONE, timeout, None, finished)

        def over(error=None):
            self.syncing = False
            if error:
                log("contacts:", error)
            if session[0]:
                call("/org/bluez/obex", "org.bluez.obex.Client1", "RemoveSession", GLib.Variant("(o)", (session[0],)), lambda *_: None)
            self._tell()
        session = [None]

        def begun(got, error):
            if error:
                return over(error)
            session[0] = got[0]
            lists = [("int", "pb", self._contacts_came), ("int", "cch", self._recents_came)]

            def next_list():
                if not lists:
                    return over()
                place, name, took = lists.pop(0)

                def chosen(_got, error):
                    if error:
                        log(f"{name}:", error)
                        return next_list()
                    fields = ["VERSION", "FN", "N", "TEL"] + (["X-IRMC-CALL-DATETIME"] if name == "cch" else [])
                    call(session[0], "org.bluez.obex.PhonebookAccess1", "PullAll",
                         GLib.Variant("(sa{sv})", ("", {"Format": GLib.Variant("s", "vcard30"), "Fields": GLib.Variant("as", fields)})), pulled)

                def pulled(got, error):
                    if error:
                        log(f"{name}:", error)
                        return next_list()
                    path, file, tries = got[0], got[1].get("Filename", ""), [0]

                    def check():
                        def status(state, gone):
                            tries[0] += 1
                            if gone or state[0] == "complete":
                                try:
                                    with open(file, encoding="utf-8", errors="replace") as f:
                                        took(cards(f.read()))
                                except OSError as e:
                                    log(e)
                                try:
                                    os.unlink(file)  # obexd leaves the person's contacts in a file
                                except OSError:
                                    pass
                                next_list()
                            elif state[0] == "error" or tries[0] > 90:
                                next_list()
                            else:
                                GLib.timeout_add(500, check)
                        call(path, "org.freedesktop.DBus.Properties", "Get", GLib.Variant("(ss)", ("org.bluez.obex.Transfer1", "Status")), status)
                        return GLib.SOURCE_REMOVE
                    check()
                call(session[0], "org.bluez.obex.PhonebookAccess1", "Select", GLib.Variant("(ss)", (place, name)), chosen)
            next_list()
        call("/org/bluez/obex", "org.bluez.obex.Client1", "CreateSession",
             GLib.Variant("(sa{sv})", (self.mine["address"], {"Target": GLib.Variant("s", "pbap")})), begun)

    def _contacts_came(self, found):
        got = {last_digits(n): c["name"] for c in found for n in c["numbers"] if c["name"] and len(last_digits(n)) >= 5}
        if got:
            self.contacts = got
            self.numbers = {c["name"]: handsfree.number_ok(c["numbers"][0]) for c in found if c["name"] and c["numbers"]}
            save("contacts.json", got)
            save("numbers.json", self.numbers)

    def _recents_came(self, found):
        self.theirs = [{"out": c["kind"] == "dialed", "number": (c["numbers"] or [""])[0], "name": c["name"], "at": c["at"], "seconds": 0, "missed": c["kind"] == "missed"}
                       for c in found if c["at"]]
        save("recents.json", self.theirs)

    # ---- what the desktop sees
    def state(self):
        device = self.device
        info = self.have(device, "org.bluez.Device1") if device else {}
        adapter = self.have(self.adapter, "org.bluez.Adapter1")
        call = None
        if self.hands and self.hands.call:
            call = self.hands.call
            call["name"] = call["name"] or (self.now or {}).get("name", "") or self.name_of(call["number"])
            call["number"] = call["number"] or (self.now or {}).get("number", "")
            call["since"] = int((self.now or {}).get("talk", 0))
        lights = self.hands.lights if self.hands else {}
        battery = self.have(device, "org.bluez.Battery1").get("Percentage") if device else None
        if battery is None and lights.get("battchg"):  # steps of 20; 0 is also what a phone says that does not tell
            battery = lights["battchg"] * 20
        confirm = self.confirm and {"code": self.confirm["code"], "name": self.have(self.confirm["device"], "org.bluez.Device1").get("Alias", "A phone")}
        return {
            "phone": {"name": self.mine["name"]} if self.mine else None, "pc": self._pc_name() if self.adapter else "",
            "bluetooth": "none" if not self.adapter else "on" if adapter.get("Powered") else "off",
            "pairing": max(0, int(self.pairing["until"] - time.time())) if self.pairing else None, "confirm": confirm, "error": self.error,
            "near": bool(info.get("Connected")), "lost": bool(self.mine and self.adapter and (not device or info.get("Paired") is False)),
            "notifications": bool(self.source), "media": bool(self.update), "calls": bool(self.hands and self.hands.ready),
            "battery": battery, "signal": lights.get("signal"), "operator": self.hands.operator if self.hands else "",
            "internet": "busy" if self._net_busy else "on" if device and self.have(device, "org.bluez.Network1").get("Connected") else "off",
            "call": call, "here": bool(self.voice and self.voice.on), "muted": bool(self.voice and self.voice.muted),
            "music": self.music.as_dict() if self.update else None, "waiting": len(self.items), "contacts": len(self.contacts),
            "missed": sum(1 for c in self.calls if c["missed"] and time.time() - c["at"] < 86400)}

    def _tell(self):
        if self._say:
            return

        def go():
            self._say = 0
            state = self.state()
            self._battery(state["battery"])
            text = json.dumps(state, ensure_ascii=False)
            if text != self._told:
                self._told = text
                self.session.emit_signal(None, PATH, NAME, "Changed", GLib.Variant("(s)", (text,)))
            return GLib.SOURCE_REMOVE
        self._say = GLib.timeout_add(60, go)

    _told = ""
    _low = False

    def _battery(self, level):
        """Once when it gets low, and again only after it was charged."""
        if level is None:
            return
        if level > LOW + 5:
            self._low = False
        elif level <= LOW and not self._low and self.conf["phonebattery"] == "on":
            self._low = True
            self._desktop("Notify", GLib.Variant("(susssasa{sv}i)", (self.mine.get("name", "iPhone"), 0, "battery-caution-symbolic", f"The iPhone has {level}% left",
                                                                     "Time to charge it.", [], {"category": GLib.Variant("s", "x-4lii.phone")}, -1)))

    # ---- the internet of the phone over Bluetooth, through NetworkManager: a connection of this user only
    def internet(self, on, answer):
        address, name = self.mine.get("address"), f"{self.mine.get('name', 'iPhone')} internet"
        fail = lambda text: answer.return_dbus_error(f"{NAME}.Error", text)  # noqa: E731
        if not address or self._net_busy:
            return fail("Wait a moment, it is connecting." if address else "Connect the iPhone first.")
        self._net_busy = True
        self._tell()

        def over(error=""):
            self._net_busy = False
            self._tell()
            fail(error) if error else answer.return_value(None)

        def up(_out, _error):
            self._run(["nmcli", "--wait", "40", "connection", "up", "uuid", NET_ID], lambda _out, error: over(
                "" if error is None else "The iPhone didn’t share its internet. On it: Settings › Personal Hotspot › Allow Others to Join, and keep that page open."))
        if not on:
            return self._run(["nmcli", "connection", "down", "uuid", NET_ID], lambda *_: over())
        # made anew each time: the phone can be another one now
        self._run(["nmcli", "connection", "delete", "uuid", NET_ID], lambda *_: self._run(
            ["nmcli", "connection", "add", "type", "bluetooth", "con-name", name, "ifname", "*", "addr", address, "bt-type", "panu", "--", "connection.uuid", NET_ID,
             "connection.autoconnect", "no", "connection.permissions", f"user:{GLib.get_user_name()}", "connection.metered", "yes"], up))

    _net_busy = False

    def _run(self, argv, done):
        def finished(p, result):
            try:
                _ok, out, error = p.communicate_utf8_finish(result)
                if not p.get_successful():
                    log(*argv[:4], (error or out).strip())
                    return done(out, (error or out).strip())
                done(out, None)
            except GLib.Error as e:
                done("", e.message)
        try:
            Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE).communicate_utf8_async(None, None, finished)
        except GLib.Error as e:
            done("", e.message)

    def _settings(self):
        old, self.conf = self.conf, settings()
        if old == self.conf:
            return
        busy = self.hands and self.hands.call
        if (self.mine or self.pairing) and not busy:
            sound_setup(self.conf["phone"] == "on" and self.conf["phonecalls"] == "on", self.conf["phonesound"] == "on")
        if self.conf["phone"] != "on":
            self.stop_pairing()
            self._apple_gone()
            if self.device:
                self.bluez(self.device, "org.bluez.Device1", "Disconnect", None, lambda *_: None)
        elif self.conf["phonemedia"] != "on":
            self._music_gone()
        self.retry = self._try_calls = 0
        self._look()

    def _settled(self):
        """Without a phone there is nothing to stay for."""
        if (self.mine and self.conf["phone"] == "on") or self.pairing:
            if self._idle:
                GLib.source_remove(self._idle)
                self._idle = 0
        elif not self._idle:
            self._later("_idle", 120_000, self.loop.quit)

    def _asked(self, _bus, _sender, _path, _interface, method, args, answer):
        args = args.unpack()
        out = None
        if method == "State":
            out = GLib.Variant("(s)", (json.dumps(self.state(), ensure_ascii=False),))
        elif method == "Recent":
            self.sync()
            out = GLib.Variant("(s)", (json.dumps(self.recent(), ensure_ascii=False),))
        elif method == "Find":
            out = GLib.Variant("(s)", (json.dumps(self.find(args[0]), ensure_ascii=False),))
        elif method == "Restart":                # a new version is on the PC; the desktop asks for us again
            GLib.timeout_add_seconds(1, self._leave_when_quiet)
        elif method == "Notifications":
            out = GLib.Variant("(s)", (json.dumps([dict(n, live=n["uid"] in self.items) for n in self.log[::-1]], ensure_ascii=False),))
        elif method == "Call":
            number = handsfree.number_ok(args[0])
            if not number or not (self.hands and self.hands.ready):
                answer.return_dbus_error(f"{NAME}.Error", "That is not a phone number." if not number else "The iPhone is not connected for calls.")
                return
            self._want_sound = 3
            self.hands.dial(number, lambda ok: answer.return_value(None) if ok else answer.return_dbus_error(f"{NAME}.Error", "The iPhone did not make the call."))
            return
        elif method in ("Answer", "HangUp", "Swap", "Tone") and self.hands:
            if method == "HangUp" and self.now:
                self.now["told"] = True          # said no to: not a missed one
            if method in ("Answer", "Swap"):
                self._want_sound = 3
            {"Answer": self.hands.answer, "HangUp": self.hands.hang_up, "Swap": self.hands.swap, "Tone": lambda: self.hands.tone(args[0])}[method]()
        elif method == "Mute" and self.voice:
            self.voice.muted = args[0]
            self._tell()
        elif method == "Here" and self.voice:
            self._want_sound = 0
            self.voice.talk() if args[0] else self.voice.stop()
        elif method == "Internet":
            self.internet(args[0], answer)
            return
        elif method == "Media":
            self.media(args[0])
        elif method == "Act":
            self.act(*args)
        elif method == "Confirm":
            self._answer(args[0])
        elif method == "Connect":
            self._try_calls = self._try_apple = self._try_music = 0
            if self.adapter and not self.have(self.adapter, "org.bluez.Adapter1").get("Powered"):
                self.put(self.adapter, "org.bluez.Adapter1", "Powered", GLib.Variant("b", True))
            self._connect_calls()
            self._look()
        elif method == "ClearRecent":
            self.calls, self.theirs = [], []
            save("calls.json", [])
            save("recents.json", [])
            self._tell()
        elif method == "ClearNotifications":
            self.log = []
            self._tell()
        elif method in ("Pair", "StopPairing", "Forget", "Sync"):
            {"Pair": self.pair, "StopPairing": self.stop_pairing, "Forget": self.forget, "Sync": self.sync}[method]()
        answer.return_value(out)

    def close(self):
        """At log-out: the calls line closes, the advertisement and the agent go with our name."""
        if self.voice:
            self.voice.close()
        if self.hands:
            self.hands.close()


def serve():
    loop = GLib.MainLoop()
    session, system = Gio.bus_get_sync(Gio.BusType.SESSION), Gio.bus_get_sync(Gio.BusType.SYSTEM)
    phone = Phone(loop, system, session)
    Gio.bus_own_name_on_connection(session, NAME, Gio.BusNameOwnerFlags.NONE, None, lambda *_: loop.quit())
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, 15, loop.quit)
    loop.run()
    phone.close()


# ---------------------------------------------------------------- aiw phone …
def ask(method, args=None):
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    got = bus.call_sync(NAME, PATH, NAME, method, args, None, Gio.DBusCallFlags.NONE, 60000, None).unpack()
    return json.loads(got[0]) if got else None


def words(s):
    if not s["phone"]:
        return "No iPhone yet. Settings › Phone › Connect an iPhone."
    parts = [n for n in ("notifications", "media", "calls") if s[n]]
    out = [f"{s['phone']['name']}: " + (f"connected ({', '.join(parts)})" if parts else "not connected" if not s["near"] else "near, connecting")]
    if s["battery"] is not None:
        out.append(f"Battery: {s['battery']}%")
    if s["call"]:
        out.append(f"Call ({s['call']['state']}): {s['call']['name'] or s['call']['number'] or 'unknown'}")
    if s["music"]:
        out.append(f"{'Playing' if s['music']['playing'] else 'Paused'}: {s['music']['title']}" + (f", {s['music']['artist']}" if s["music"]["artist"] else ""))
    out.append(f"Missed calls today: {s['missed']}")
    return "\n".join(out)


def main():
    what, rest = (sys.argv[1] if len(sys.argv) > 1 else "status"), sys.argv[2:]
    if what == "serve":
        return serve()
    if what == "clean":       # `aiw undo`: also when the service can't start
        sound_setup(False)
        subprocess.run(["nmcli", "connection", "delete", "uuid", NET_ID], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) if shutil.which("nmcli") else None
        return 0
    plain = {"pair": "Pair", "answer": "Answer", "hangup": "HangUp", "connect": "Connect", "forget": "Forget"}
    when = lambda at: time.strftime("%a %-d %b %H:%M", time.localtime(at))  # noqa: E731
    try:
        if what == "status":
            s = ask("State")
            print(json.dumps(s, ensure_ascii=False) if "--json" in rest else words(s))
        elif what == "recent":
            for c in ask("Recent")[:30]:
                kind = "out" if c["out"] else "missed" if c["missed"] else "in"
                print(f"{when(c['at'])}  {kind:6}  {c['name'] or 'unknown'}  {c['number']}" + (f"  {c['seconds'] // 60}:{c['seconds'] % 60:02d}" if c["seconds"] else ""))
        elif what == "notifications":
            for n in ask("Notifications")[:40]:
                print(f"{when(n['at'])}  {n['app']}: {n['title']}: " + n["text"].replace("\n", " ")[:300])
        elif what == "call" and rest:
            ask("Call", GLib.Variant("(s)", (" ".join(rest),)))
            print("Calling…")
        elif what in ("play", "pause", "next", "previous"):
            ask("Media", GLib.Variant("(s)", (what,)))
        elif what == "internet" and rest[:1] in (["on"], ["off"]):
            ask("Internet", GLib.Variant("(b)", (rest[0] == "on",)))
            print(f"The iPhone's internet is {rest[0]}.")
        elif what in plain:
            ask(plain[what])
        else:
            print("aiw phone status | pair | connect | recent | notifications | call NUMBER | answer | hangup | internet on|off | play | pause | next | previous | forget")
            return 1
    except GLib.Error as e:
        print(re.sub(r"^GDBus\.Error:\S+: ", "", e.message), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
