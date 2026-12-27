"""The Zorin OS app's files fit together (the scripts themselves run in CI on Ubuntu 24.04)."""
import contextlib
import gzip
import importlib.util
import io
import json
import os
import pathlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
SCRIPTS = ["Setup.sh", "app/setup.sh", "app/aiw", "app/common.sh", "tools/desktop-test.sh"]
EXT = os.path.join(APP, "shell", "claude@aiworkspace")


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class AppTest(unittest.TestCase):
    def test_setup_sh_runs_setup(self):
        self.assertIn("/app/setup.sh", read("Setup.sh"))

    def test_scripts_are_bash_with_lf(self):
        for name in SCRIPTS:
            with open(os.path.join(ROOT, name), "rb") as f:
                data = f.read()
            self.assertNotIn(b"\r", data, name)
            self.assertFalse(data.startswith(b"\xef\xbb\xbf"), name)
            r = subprocess.run(["bash", "-n", os.path.join(ROOT, name)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{name}: {r.stderr}")
        for name in ("Setup.sh", "app/setup.sh", "app/aiw"):
            self.assertTrue(read(name).startswith("#!/bin/bash\n"), name)

    def test_menu_commands_exist(self):
        aiw = read("app", "aiw")
        commands = {c for line in re.findall(r"^    ([a-z-]+(?: \| [a-z-]+)*)\)$", aiw, re.M) for c in line.split(" | ")}
        used = set(re.findall(r'\$LOCALBIN/aiw ([a-z-]+)', read("app", "setup.sh") + read("app", "common.sh")))
        self.assertTrue(used, "setup.sh makes no menu entries?")
        self.assertLessEqual(used, commands)
        for c in ("status", "update", "ask", "ask-window", "claude", "undo"):
            self.assertIn(c, commands)

    def test_icons_exist(self):
        icons = re.findall(r"\$APP/assets/([\w-]+\.svg)", read("app", "setup.sh"))
        self.assertTrue(icons)
        for icon in icons:
            self.assertTrue(os.path.exists(os.path.join(APP, "assets", icon)), icon)

    def test_update_url_matches_release(self):
        url = re.search(r"RELEASE_TGZ='([^']+)'", read("app", "common.sh")).group(1)
        wf = read(".github", "workflows", "build.yml")
        tag = re.search(r"tag_name: (\S+)", wf).group(1)
        self.assertEqual(url, f"https://github.com/aliihjt/ai-workspace/releases/download/{tag}/AI-Workspace.tar.gz")
        self.assertIn("AI-Workspace.tar.gz AI-Workspace", wf)
        self.assertIn('"$tmp/AI-Workspace/app"', read("app", "aiw"))

    def test_ci_script_has_no_stray_quote(self):
        # the CI checks run inside  bash -ec '...' : one apostrophe in a comment ends the script early
        wf = read(".github", "workflows", "build.yml")
        block = re.search(r"bash -ec '\n(.*?)\n\s*'\n", wf, re.S).group(1)
        self.assertNotIn("'", block)

    def test_no_google_servers(self):
        # Google is blocked for the owner: nothing may download from it
        for name in SCRIPTS:
            self.assertNotRegex(read(name), r"https?://[^ '\"]*google", name)

    def test_claude_folder(self):
        common = read("app", "common.sh")
        self.assertIn('DATA="${XDG_DATA_HOME:-$HOME/.local/share}/aiworkspace"', common)
        self.assertIn('/claude/CLAUDE.md', common)
        self.assertIn("DISABLE_AUTOUPDATER=1", common)
        self.assertTrue(os.path.exists(os.path.join(APP, "claude", "CLAUDE.md")))
        with open(os.path.join(APP, "claude", ".claude", "settings.json"), encoding="utf-8") as f:
            deny = json.load(f)["permissions"]["deny"]
        for cmd in ("sudo", "fdisk", "mkfs", "dd"):
            self.assertIn(f"Bash({cmd}:*)", deny)

    def test_no_sudo_in_setup(self):
        # everything installs for this user only
        for name in SCRIPTS:
            self.assertNotRegex(read(name), r"(^|[;&|]\s*)sudo ", name)


class ReminderTest(unittest.TestCase):
    """aiw remind / reminders / notify-reminder, with stand-in systemctl, gdbus and notify-send."""

    def setUp(self):
        import tempfile
        self.home = tempfile.mkdtemp()
        fake = os.path.join(self.home, "fakebin")
        os.makedirs(fake)
        self.log = os.path.join(self.home, "calls.txt")
        for name, code in (("systemctl", 0), ("gdbus", 1), ("notify-send", 0)):
            with open(os.path.join(fake, name), "w") as f:
                f.write(f'#!/bin/sh\necho "{name} $*" >> "{self.log}"\nexit {code}\n')
            os.chmod(os.path.join(fake, name), 0o755)
        self.env = dict(os.environ, HOME=self.home, XDG_DATA_HOME=os.path.join(self.home, "data"),
                        XDG_CONFIG_HOME=os.path.join(self.home, "config"), PATH=fake + ":" + os.environ["PATH"])

    def aiw(self, *args):
        r = subprocess.run(["bash", os.path.join(APP, "aiw"), *args], capture_output=True, text=True, env=self.env)
        return r.returncode, r.stdout + r.stderr

    def test_remind_list_fire(self):
        code, out = self.aiw("remind", "--in", "10m", "چای را بردار")
        self.assertEqual(code, 0, out)
        rid = re.search(r"(aiw-remind-\S+)", out).group(1)
        units = os.path.join(self.home, "config", "systemd", "user")
        timer = read_abs(os.path.join(units, rid + ".timer"))
        self.assertIn("Persistent=true", timer)
        self.assertRegex(timer, r"OnCalendar=\d{4}-\d\d-\d\d \d\d:\d\d:\d\d")
        self.assertIn("aiw notify-reminder " + rid, read_abs(os.path.join(units, rid + ".service")))
        code, out = self.aiw("reminders")
        self.assertIn("چای را بردار", out)
        code, out = self.aiw("notify-reminder", rid)  # due: Claude isn't running here, so a plain notification
        self.assertIn("notify-send -u critical", read_abs(self.log))
        self.assertFalse(os.path.exists(os.path.join(units, rid + ".timer")))
        self.assertIn("No reminders", self.aiw("reminders")[1])

    def test_at_and_cancel(self):
        code, out = self.aiw("remind", "--at", "23:59", "Call mom")
        self.assertEqual(code, 0, out)
        rid = re.search(r"(aiw-remind-\S+)", out).group(1)
        self.assertEqual(self.aiw("remind", "--cancel", rid)[0], 0)
        self.assertIn("No reminders", self.aiw("reminders")[1])
        self.assertNotEqual(self.aiw("remind", "--at", "not a time", "x")[0], 0)
        self.assertNotEqual(self.aiw("remind", "--cancel", "../../etc")[0], 0)


GSETTINGS = """#!/usr/bin/env python3
# a stand-in gsettings: values in a JSON file (CI uses the real one)
import json, os, sys
db = os.environ["FAKE_GSETTINGS"]
values = json.load(open(db)) if os.path.exists(db) else {"org.gnome.desktop.interface text-scaling-factor": "1.0"}
cmd, schema, key = sys.argv[1], sys.argv[2], sys.argv[3]
name = schema + " " + key
if name not in values:
    sys.exit("No such key")
if cmd == "get":
    print(values[name])
elif cmd == "set":
    if sys.argv[4] == "nonsense":
        sys.exit("bad value")
    values[name] = sys.argv[4]
    json.dump(values, open(db, "w"))
"""


class TweakTest(unittest.TestCase):
    """aiw tweak: what Claude changes in "Customize your OS how you want" can be undone."""

    def setUp(self):
        import tempfile
        self.home = tempfile.mkdtemp()
        fake = os.path.join(self.home, "fakebin")
        os.makedirs(fake)
        with open(os.path.join(fake, "gsettings"), "w") as f:
            f.write(GSETTINGS)
        os.chmod(os.path.join(fake, "gsettings"), 0o755)
        self.env = dict(os.environ, HOME=self.home, XDG_DATA_HOME=os.path.join(self.home, "data"),
                        XDG_CONFIG_HOME=os.path.join(self.home, "config"), PATH=fake + ":" + os.environ["PATH"],
                        FAKE_GSETTINGS=os.path.join(self.home, "gsettings.json"))

    def aiw(self, *args):
        r = subprocess.run(["bash", os.path.join(APP, "aiw"), *args], capture_output=True, text=True, env=self.env)
        return r.returncode, r.stdout + r.stderr

    def value(self):
        return subprocess.run(["gsettings", "get", "org.gnome.desktop.interface", "text-scaling-factor"],
                              capture_output=True, text=True, env=self.env).stdout.strip()

    def test_change_list_undo(self):
        code, out = self.aiw("tweak", "set", "org.gnome.desktop.interface", "text-scaling-factor", "1.25", "Bigger text")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.value(), "1.25")
        self.aiw("tweak", "set", "org.gnome.desktop.interface", "text-scaling-factor", "1.5", "Even bigger text")
        code, out = self.aiw("tweak", "list")
        self.assertLess(out.index("Even bigger text"), out.index("Bigger text"), "newest first")
        self.assertIn("1.0 -> 1.25", out)
        newest = re.search(r"(tweak-\d+)", out).group(1)
        self.assertEqual(self.aiw("tweak", "undo", newest)[0], 0)
        self.assertEqual(self.value(), "1.25")
        self.assertEqual(self.aiw("tweak", "undo", "all")[0], 0)
        self.assertEqual(self.value(), "1.0")
        self.assertIn("No changes yet", self.aiw("tweak", "list")[1])

    def test_mistakes_change_nothing(self):
        code, out = self.aiw("tweak", "set", "org.gnome.desktop.interface", "no-such-key", "1", "x")
        self.assertNotEqual(code, 0)
        self.assertNotEqual(self.aiw("tweak", "set", "org.gnome.desktop.interface", "text-scaling-factor",
                                     "nonsense", "x")[0], 0)
        self.assertIn("No changes yet", self.aiw("tweak", "list")[1])
        self.assertNotEqual(self.aiw("tweak", "undo", "../../etc/passwd")[0], 0)
        self.assertNotEqual(self.aiw("tweak", "set", "only-two", "args")[0], 0)


def read_abs(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class QuickTest(unittest.TestCase):
    """quick.py with a pretend Claude: what goes in, and that a strange answer never reaches the desktop."""

    def ask(self, task, data, answer):
        with tempfile.TemporaryDirectory() as tmp:
            fake = os.path.join(tmp, "claude")
            with open(fake, "w", encoding="utf-8") as f:
                f.write("#!/usr/bin/env python3\nimport json, os, sys\n"
                        f"json.dump([sys.argv[1:], sys.stdin.read(), os.listdir()], open({tmp + '/asked'!r}, 'w'))\n"
                        f"print({json.dumps(answer)!r})\n")
            os.chmod(fake, 0o755)
            out = subprocess.run([sys.executable, os.path.join(ROOT, "app", "assistant", "quick.py"), task],
                                 input=json.dumps(data), capture_output=True, text=True, timeout=30,
                                 env=dict(os.environ, AIW_CLAUDE=fake, HOME=tmp, XDG_DATA_HOME=tmp))
            asked = None
            if os.path.exists(tmp + "/asked"):
                with open(tmp + "/asked", encoding="utf-8") as f:
                    asked = json.load(f)
            return json.loads(out.stdout), asked

    def test_no_tools_and_nothing_kept(self):
        got, (args, prompt, _) = self.ask("brief", {"items": [{"app": "Mail", "title": "Ali", "text": "at 6?"}]}, {"result": "Ali asks."})
        self.assertEqual(got, {"ok": True, "text": "Ali asks."})
        self.assertEqual(args[args.index("--tools") + 1], "")
        self.assertIn("--no-session-persistence", args)
        self.assertIn("Mail · Ali · at 6?", prompt)

    def test_arrange_is_checked(self):
        windows = [{"id": 1, "app": "A"}, {"id": 2, "app": "B"}]
        answer = {"places": [{"id": 1, "x": 0.5, "y": -3, "w": 9, "h": 1}, {"id": 7, "x": 0, "y": 0, "w": 1, "h": 1},
                             {"id": 1, "x": 0, "y": 0, "w": 1, "h": 1}], "hide": [1, 2, 9]}
        got, _ = self.ask("arrange", {"windows": windows}, {"structured_output": answer})
        self.assertEqual(got, {"ok": True, "places": [{"id": 1, "zone": [0.5, 0.0, 0.5, 1]}], "hide": [2]})
        self.assertFalse(self.ask("arrange", {"windows": []}, {})[0]["ok"])

    def test_control_center_changes_are_checked(self):
        controls = [{"id": "volume", "title": "Volume", "kind": "level", "now": 60}, {"id": "brightness", "title": "Brightness", "kind": "level", "now": 60},
                    {"id": "dnd", "title": "Do Not Disturb", "now": "off", "here": True}, {"id": "dark", "title": "Dark", "now": "on"},
                    {"id": "mode", "title": "Mode", "options": ["off", "work"], "now": "off"}, {"id": "note", "title": "Note", "kind": "open"}]
        def ask(changes, chat=False):
            return self.ask("controls", {"wish": "calm", "controls": controls},
                            {"structured_output": {"changes": [{"id": i, "value": v} for i, v in changes], "say": "Done.", "chat": chat}})[0]
        got = ask([("volume", "30%"), ("brightness", "0"), ("dnd", "on"), ("dnd", "off"), ("dark", "on"), ("mode", "party"), ("rm", "on"), ("note", "open")])
        self.assertEqual({c["id"]: c["value"] for c in got["changes"]}, {"volume": 30, "brightness": 5, "dnd": "on", "note": "open"})
        self.assertEqual(ask([("dark", "add"), ("dnd", "add")])["changes"], [{"id": "dark", "value": "add"}])
        self.assertFalse(ask([("nothing", "on")])["ok"])
        self.assertTrue(ask([], chat=True)["chat"])

    def test_theme_colours_are_checked(self):
        spec = {"name": " Tea ", "about": "x", "scheme": "light", "accent": "Green", "colors": ["#AABBCC", "red", "#112233"],
                "top": "#ffffff", "bottom": "#eeeeee", "lights": [], "waves": [], "extra": "none"}
        self.assertFalse(self.ask("theme", {"wish": "tea"}, {"structured_output": spec})[0]["ok"])
        spec["colors"].append("#445566")
        got, _ = self.ask("theme", {"wish": "tea"}, {"structured_output": spec})
        self.assertEqual((got["name"], got["colors"]), ("Tea", ["#aabbcc", "#112233", "#445566"]))

    def test_files(self):
        with tempfile.TemporaryDirectory() as d:
            for name, data in (("a.txt", b"hello words"), ("b.png", b"png"), ("c.bin", b"\0\1\2")):
                with open(os.path.join(d, name), "wb") as f:
                    f.write(data)
            _, asked = self.ask("file", {"path": d + "/a.txt", "type": "text/plain", "kind": "summary"}, {"result": "x"})
            self.assertIn("hello words", asked[1])
            _, asked = self.ask("file", {"path": d + "/b.png", "type": "image/png", "question": "what?"}, {"result": "x"})
            self.assertEqual(asked[2], ["file.png"])  # only a copy of that one file is there
            got, asked = self.ask("file", {"path": d + "/c.bin", "type": "application/x", "kind": "summary"}, {})
            self.assertEqual((got["ok"], asked), (False, None))

    def test_find_a_file(self):
        """Claude makes only the plan: the search is here, and no file name is sent."""
        def ask(plan, wish="the contract from last month"):
            with tempfile.TemporaryDirectory() as home:
                fake = os.path.join(home, ".claude-fake")
                with open(fake, "w", encoding="utf-8") as f:
                    f.write(f"#!/bin/sh\ncat > {home}/.asked\necho '{json.dumps({'structured_output': plan})}'\n")
                os.chmod(fake, 0o755)
                for name, days in (("Work/Gharardad ali.pdf", 30), ("Work/list.txt", 30), ("cat.jpg", 2), (".secret/contract.pdf", 1),
                                   ("contract old.pdf", 400), ("contract/scan1.jpg", 30)):
                    path = os.path.join(home, name)
                    os.makedirs(os.path.dirname(path), exist_ok=True)
                    open(path, "w", encoding="utf-8").close()
                    os.utime(path, (time.time() - days * 86400,) * 2)
                out = subprocess.run([sys.executable, os.path.join(ROOT, "app", "assistant", "quick.py"), "find"], input=json.dumps({"wish": wish}),
                                     capture_output=True, text=True, timeout=30, env=dict(os.environ, AIW_CLAUDE=fake, HOME=home, XDG_DATA_HOME=home + "/.data"))
                asked = read(home, ".asked") if os.path.exists(home + "/.asked") else ""
                got = json.loads(out.stdout)
                return [os.path.relpath(p, home) for p in got.get("files", [])], got, asked
        day = lambda back: time.strftime("%Y-%m-%d", time.localtime(time.time() - back * 86400))  # noqa: E731
        names, _, asked = ask({"words": [["contract", "gharardad"]], "types": ["pdf", "picture"], "after": day(60), "before": day(20)})
        self.assertEqual(names, ["Work/Gharardad ali.pdf", "contract/scan1.jpg"])
        self.assertIn("the contract from last month", asked)
        self.assertNotIn("Gharardad", asked)
        self.assertEqual(ask({"words": [], "types": ["picture"], "after": day(5), "before": "soon"})[0], ["cat.jpg"])
        self.assertEqual(ask({"words": [["old"]], "types": ["video"], "after": day(9), "before": ""})[0], [])
        self.assertEqual(ask({"words": [["old"]], "types": ["pdf"], "after": day(9), "before": ""})[0], ["contract old.pdf"])
        self.assertFalse(ask({"words": [[""]], "types": [], "after": "", "before": ""})[1]["ok"])

    def test_names_from_claude(self):
        files = [{"name": "IMG_1.jpg", "date": "2026-12-01"}, {"name": "IMG_2.jpg", "date": "2026-12-02"}, {"name": "x"}]
        answer = {"names": [{"id": 0, "name": " ../Shiraz\n01 "}, {"id": 1, "name": "."}, {"id": 9, "name": "no"}]}
        got, (_, prompt, _) = self.ask("rename", {"wish": "trip", "files": files}, {"structured_output": answer})
        self.assertEqual(got["names"], [{"id": 0, "name": "Shiraz 01"}])
        self.assertIn("IMG_2.jpg", prompt)
        self.assertFalse(self.ask("rename", {"wish": "x", "files": files * 60}, {})[0]["ok"])

    def test_captions_games_and_what_changed(self):
        self.assertFalse(self.ask("heard", {"text": " "}, {})[0]["ok"])
        self.assertIn("Persian", " ".join(self.ask("heard", {"text": "hi", "do": "persian"}, {"result": "x"})[1][0]))
        got, _ = self.ask("game", {"wish": "slow", "facts": "8 GB"}, {"structured_output": {"text": "Try 60.", "limit": 61, "numbers": True}})
        self.assertEqual(got, {"ok": True, "text": "Try 60.", "limit": -1, "numbers": True})
        phone = {"wish": "who called?", "calls": [{"name": "Maman", "number": "+98912", "at": 1_790_000_000, "missed": True, "out": False, "seconds": 0}],
                 "notifications": [{"app": "Telegram", "title": "Work", "text": "at\n4", "at": 1_790_000_000}]}
        got, (args, prompt, _) = self.ask("phone", phone, {"structured_output": {"text": "Maman.", "number": "+98912"}})
        self.assertEqual(got, {"ok": True, "text": "Maman.", "number": "+98912", "name": "Maman"})
        self.assertIn("| missed | Maman | +98912", prompt)
        self.assertIn("Telegram | Work | at 4", prompt)
        self.assertEqual(self.ask("phone", phone, {"structured_output": {"text": "x", "number": "0900"}})[0]["number"], "")  # not in the list
        self.assertFalse(self.ask("phone", {"wish": "who called?"}, {})[0]["ok"])
        import quick
        with tempfile.TemporaryDirectory() as d:
            day, old = (time.strftime("%Y-%m-%d", time.localtime(time.time() - n * 86400)) for n in (2, 90))
            with open(d + "/history.log", "w", encoding="utf-8") as f:
                for when in (old, day):
                    f.write(f"\nStart-Date: {when}  10:00:00\nCommandline: apt upgrade\nUpgrade: zlib1g:amd64 (1, 2), linux-image-generic:amd64 (6.8, 6.9), "
                            f"libx:amd64 (1, automatic)\nEnd-Date: {when}  10:01:00\n")
            self.assertEqual(quick.system_changes(log=d + "/history.log"), [f"{day} 10:00 Upgrade: linux-image-generic 6.9, zlib1g 2"])
            self.assertEqual(quick.system_changes(log=d + "/none.log"), [])

    def test_writing(self):
        got, (args, prompt, _) = self.ask("write", {"do": "fix", "text": "sghl"}, {"result": "سلام"})
        self.assertEqual(got["text"], "سلام")
        self.assertIn("سلام", prompt)  # the same keys on the other keyboard language
        self.assertEqual(args[args.index("--tools") + 1], "")
        self.assertFalse(self.ask("write", {"do": "compose", "wish": " "}, {})[0]["ok"])
        self.assertFalse(self.ask("write", {"do": "fix", "text": "a" * 13_000}, {})[0]["ok"])

    def test_private_parts_stay_in_the_picture(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "Screenshot.png"), "wb") as f:
                f.write(b"png")
            answer = {"parts": [{"what": "phone", "left": -1, "top": 0.5, "right": 0.5, "bottom": 7},
                                {"what": "x", "left": 0.5, "top": 0, "right": 0.4, "bottom": 1}]}
            got, asked = self.ask("private", {"path": d + "/Screenshot.png", "w": 10, "h": 10}, {"structured_output": answer})
            self.assertEqual(got["parts"], [{"what": "phone", "x": 0.0, "y": 0.5, "w": 0.5, "h": 0.5}])
            self.assertEqual(asked[2], ["file.png"])
            self.assertFalse(self.ask("words", {"path": d + "/Screenshot.png"}, {"result": "NO WORDS"})[0]["ok"])

    def test_advice_only_about_what_was_asked(self):
        note = {"id": 0, "note": "an  installer", "advice": "delete"}
        got, _ = self.ask("storage", {"big": [{"path": "Home/a.iso"}]},
                          {"structured_output": {"text": "t", "notes": [note, {**note, "id": 5}, {**note, "id": 0}]}})
        self.assertEqual(got["notes"], [{"id": 0, "note": "an installer", "advice": "delete"}])

    def test_made_modes_are_checked_and_kept(self):
        made = {"name": "Night Study!", "about": "x", "quiet": True, "night_light": "on", "awake": False, "calm": False,
                "power": "turbo", "volume": 250, "brightness": 0, "icon": "study"}
        got, _ = self.ask("mode", {"wish": "study", "save": True}, {"structured_output": made})
        self.assertEqual(got["id"], "my-night-study")
        self.assertEqual((got["mode"]["power"], got["mode"]["volume"], got["mode"]["brightness"]), ("same", 100, 10))

    def test_sound_and_reminders(self):
        got, _ = self.ask("sound", {"wish": "x", "apps": [{"name": "Music", "level": 50}]},
                          {"structured_output": {"levels": [{"id": 0, "level": 900}, {"id": 3, "level": 1}]}})
        self.assertEqual(got["levels"], [{"name": "Music", "level": 100}])
        got, _ = self.ask("reminders", {"text": "x", "now": "2026-12-24 14:30 Thursday"}, {"structured_output": {"reminders": [
            {"when": "2026-12-24 09:00", "text": "gone"}, {"when": "soon", "text": "?"}, {"when": "2026-12-25 17:00", "text": "a|b"}]}})
        self.assertEqual(got["reminders"], [{"when": "2026-12-25 17:00", "text": "a/b"}])

    def test_errors_are_words(self):
        got, _ = self.ask("app", {"items": []}, {"is_error": True, "result": "Invalid API key · Please run /login"})
        self.assertFalse(got["ok"])
        self.assertIn("Sign in to Claude", got["error"])


class DesktopTest(unittest.TestCase):
    """Claude in the desktop: the GNOME Shell extension and what it relies on."""

    def test_metadata(self):
        with open(os.path.join(EXT, "metadata.json"), encoding="utf-8") as f:
            meta = json.load(f)
        self.assertEqual(meta["uuid"], "claude@aiworkspace")
        self.assertEqual(os.path.basename(EXT), meta["uuid"])
        self.assertIn("46", meta["shell-version"])  # Zorin OS 18 runs GNOME 46
        self.assertIn(f"EXT_UUID='{meta['uuid']}'", read("app", "common.sh"))
        for f in ("extension.js", "stylesheet.css"):
            self.assertTrue(os.path.exists(os.path.join(EXT, f)), f)

    def test_extension_finds_its_helper_and_logo(self):
        js = read("app", "shell", "claude@aiworkspace", "extension.js")
        self.assertIn("'app', 'assistant', 'assistant.py'", js)
        self.assertTrue(os.path.exists(os.path.join(APP, "assistant", "assistant.py")))
        self.assertIn("'app', 'assets', 'ai-workspace.svg'", js)
        self.assertIn("'voice', 'sherpa', 'bin', 'sherpa-onnx-offline'", js)
        self.assertIn('"$VOICE/sherpa/bin/sherpa-onnx-offline"', read("app", "common.sh"))

    def test_dbus_name_matches(self):
        js, aiw = read("app", "shell", "claude@aiworkspace", "extension.js"), read("app", "aiw")
        for name in ("org.aiworkspace.Claude", "/org/aiworkspace/Claude"):
            self.assertIn(name, js)
            self.assertIn(name, aiw)
        self.assertIn('command "$LOCALBIN/aiw show"', read("app", "common.sh"))  # Ctrl+Alt+A

    def test_windows_key_tap_still_works(self):
        js = read("app", "shell", "claude@aiworkspace", "extension.js")
        # only a long hold is ours; the key is given back after it is released
        self.assertIn("signal_handlers_block_matched(global.display, {signalId: 'overlay-key'})", js)
        self.assertIn("signal_handlers_unblock_matched(global.display, {signalId: 'overlay-key'})", js)
        self.assertRegex(js, r"const HOLD_MS = [4-9]\d\d;")

    def test_menus_and_hints_are_english(self):
        """Everything on screen is in English (the owner's choice); Persian still works for talking and typing."""
        persian = re.compile(r"[\u0600-\u06FF]")
        for path in (("app", "shell", "claude@aiworkspace", "extension.js"), ("app", "shell", "claude@aiworkspace", "taste.js"),
                     ("app", "shell", "claude@aiworkspace", "prefs.js"),
                     ("app", "shell", "claude@aiworkspace", "settings.js"), ("app", "aiw"), ("app", "setup.sh")):
            for line in read(*path).splitlines():
                if persian.search(line):
                    # only the pattern that recognises a typed Persian question may hold Persian letters
                    self.assertIn("const QUESTION =", line, f"{'/'.join(path)}: {line.strip()[:80]}")

    def test_4liis_taste_settings_match(self):
        """The settings window, the desktop, the assistant and `aiw set` use the same keys and values."""
        js, py, aiw = (read("app", "shell", "claude@aiworkspace", "taste.js"),
                       read("app", "assistant", "assistant.py"), read("app", "aiw"))
        self.assertIn("4lii's Taste", js)
        prefs = read("app", "shell", "claude@aiworkspace", "prefs.js")
        settings = read("app", "shell", "claude@aiworkspace", "settings.js")
        home = read("app", "home", "home.js")
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        # 4lii's Taste is a page of AI Home, not a tile in the top-right menu; GNOME's Extensions app opens it too
        self.assertIn("new TasteSettings(call)", home)
        self.assertNotIn("resource:///org/gnome", settings)
        self.assertIn("'home', 'taste'", prefs)
        self.assertIn("export default class TastePreferences extends ExtensionPreferences", prefs)
        self.assertNotIn("quickSettings.addExternalIndicator", ext)
        self.assertIn("from './taste.js'", ext)
        self.assertIn("from './taste.js'", settings)
        for method in ("Set", "Action", "Flags"):
            self.assertIn(f'<method name="{method}">', ext)
            self.assertIn(f"'{method}'", settings)
        # every button there does something in the desktop
        done = ext[ext.index("    Action(name) {"):]
        for action in re.findall(r"\['(\w+)', '", js[js.index("export const ACTIONS"):].split("];")[0]):
            self.assertRegex(done[:1500], rf"\b{action}\b")
        keys = re.search(r"const DEFAULTS = \{(.*?)\};", js, re.S).group(1)
        names = set(re.findall(r"(\w+): '", keys))
        self.assertEqual(names, {"enabled", "hold", "wake", "speak", "screen", "glow", "autolisten", "selection",
                                 "memory", "bridge", "access", "aiindicator", "files", "history", "search",
                                 "holdtime", "voice", "answers", "hearing", "hearlang",
                                 "rainbowmenus", "rainbowwork", "rainbowapps", "appicons", "iconshape",
                                 "macbar", "smartmenu", "maclook", "macdock", "wakeword", "wakesense",
                                 "maccc", "clipboard", "dictation", "live", "notifications",
                                 "center", "snap", "switcher", "osd", "lock", "preview", "theme",
                                 "shots", "appvolume", "sysmon", "modes", "autodark",
                                 "widgets", "langpill", "emoji", "restore", "floating", "splash",
                                 "corners", "cornertl", "cornertr", "cornerbl", "cornerbr", "stage", "captions", "filetools", "suggest", "gametile", "fpsshow",
                         "fpslimit",
                                 "aibuttons", "aicenter", "aiwindows", "aipreview", "ailock",
                                 "aiwriting", "aishots", "aisystem", "aimodes", "aicontrol", "ainote", "airestore", "aifind", "ainames", "aicaptions", "aigames",
                                 "phone", "phonenotify", "phonecalls", "phonemedia", "phonesound", "phonecode", "phonelock",
                                 "screenkeys", "recorder", "studio", "aireply", "aistudio", "plans", "aiplans", "aiguide", "aipractice", "shelf", "gestures", "softwindows", "scrolllevels", "findpointer", "livewall", "wplans", "wcountdown", "wprices", "wmusic", "wphoto", "locked", "guest", "asklock", "aiplayer", "aibrowser", "aimail", "aiphotos", "aidocuments", "ainotes", "aicalc", "airecordings", "ownapps", "aikeys", "readaloud", "aitranslate", "aierror", "aifolder", "recall", "dns", "lowdata", "netuse", "sensors", "photosearch", "tidy", "island", "standby", "sounds", "focus", "eyebreaks", "screentime", "persiancal", "screentools", "windowtools", "awake", "sets", "snippets",
                                 "phonebattery", "phonepause", "aiphone"})
        for name in names:
            self.assertIn(name, aiw)
        # each on/off setting has its own sign and short name in the Control Center
        faces = read("app", "shell", "claude@aiworkspace", "controlcenter.js")
        faces = set(re.findall(r"(\w+): \['", faces[faces.index("const FACES"):faces.index("const settingsOf")]))
        self.assertFalse(faces - names)
        # every setting has a row in the window (the Claude switch is the header)
        pages = js[js.index("export const PAGES"):js.index("const PRESET_KEYS")]
        self.assertEqual(set(re.findall(r"\['(\w+)', '", pages)) | {"enabled"}, names)
        for name in ("enabled", "speak", "wake", "screen", "voice", "answers", "selection", "memory", "bridge", "access",
                     "hearing", "hearlang", "wakeword", "wakesense", "live", "notifications"):
            self.assertIn(f'"{name}"', py)
        self.assertIn("'aiworkspace', 'settings'", js)
        self.assertIn('"aiworkspace", "settings"', py)
        self.assertIn('aiworkspace/settings"', read("app", "common.sh"))

    def test_ai_home_works_with_the_desktop(self):
        """Settings (AI Home before): an app of its own (menu, dock, `aiw home`) that asks the same Claude over D-Bus."""
        home = read("app", "home", "home.js")
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        xml = ext[ext.index("const DBUS_XML"):ext.index("</node>")]
        for method in set(re.findall(r"call\('(\w+)'", home)):
            self.assertRegex(xml, f'<method name="{method}"/?>', method)
        self.assertIn('<signal name="Event">', xml)
        self.assertIn("this._emitEvent(msg)", ext)
        # only GTK, libadwaita, GLib and the extension's own shared files: nothing to install
        for module in re.findall(r"^import .* from '([^']+)';", home, re.M):
            self.assertTrue(module.startswith(("gi://", "../shell/claude@aiworkspace/")) or module in ("./about.js", "./updates.js", "./pc.js", "./system.js", "./games.js", "./phone.js", "./snippets.js", "./shop.js", "./apps.js", "./plans.js", "./panels.js", "./files.js", "./ask.js", "./recall.js", "./internet.js", "./screentime.js", "./cloud.js", "./safety.js", "./vault.js", "cairo", "system"),
                            module)
        self.assertNotIn("resource:///org/gnome/shell", read("app", "shell", "claude@aiworkspace", "customize.js"))
        setup = read("app", "setup.sh")
        self.assertIn("aiworkspace-home.desktop", setup)
        self.assertIn("StartupWMClass=org.aiworkspace.Home", setup)
        self.assertIn("org.aiworkspace.Home", home)
        aiw = read("app", "aiw")
        self.assertIn('exec gjs -m "$APP/home/home.js"', aiw)
        self.assertIn("aiworkspace-home.desktop", aiw)  # `aiw undo` takes it out of the dock
        # everything about Claude, voice first; the same Customize page as 4lii's Taste
        for page in ("talk", "chats", "memory", "tools", "customize", "themes", "health", "account", "taste"):
            self.assertIn(f"['{page}', ", home)
        self.assertIn("new CustomizePage(", home)
        # the computer's own settings are in the same app, and GNOME's Settings is not a second one in the menu
        system = read("app", "home", "system.js")
        for page in ("network", "display", "sound", "notify", "power", "mouse", "keyboard", "time", "access", "privacy", "more"):
            self.assertIn(f"{{id: '{page}', ", system)
        self.assertRegex(setup, r'write_desktop "\$APPS/org\.gnome\.Settings\.desktop"[^\n]*\\\n[^\n]*"\$hidden"')
        self.assertIn("org.gnome.Settings.desktop", aiw)  # `aiw undo` brings it back
        self.assertNotIn("'AI Home'", ext + setup)

    def test_brand(self):
        """The name on the screen is 4lii OS; the old one stays only where updates and undo look for it."""
        inside = re.compile(r"console\.(error|log)|^\s*(//|#|/\*)|AI Workspace (colours|rainbow|Mac look)|Context from|MARK|/\* AI Workspace|Comment=")
        for folder, _dirs, files in os.walk(os.path.join(ROOT, "app")):
            for f in files:
                if f.endswith((".js", ".py", ".sh", ".json")) or f == "aiw":
                    path = os.path.relpath(os.path.join(folder, f), ROOT)
                    for line in read(*path.split(os.sep)).splitlines():
                        if "AI Workspace" in line:
                            self.assertRegex(line, inside, path)
        for f in ("4lii.svg", "4lii-symbolic.svg"):  # icon loaders colour only fills
            self.assertNotIn("stroke=", read("app", "assets", f))
        for colour in ("#565d6e", "#2b2f3a", 'rx="26"'):
            self.assertIn(colour, read("app", "assets", "4lii.svg"))
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        self.assertIn("openHome('about')", ext)
        self.assertIn("'about', `About ${OS_NAME}`", read("app", "home", "home.js"))
        self.assertIn("aiworkspace{,-4lii}.svg", read("app", "common.sh"))  # `aiw undo`

    def test_start_screen(self):
        """It always goes away by itself, lets clicks through, and comes only at log-in."""
        splash, ext = read("app", "shell", "claude@aiworkspace", "splash.js"), read("app", "shell", "claude@aiworkspace", "extension.js")
        self.assertIn("this._later(GIVE_UP_MS, () => this._leave())", splash)
        self.assertIn("reactive: false", splash)
        self.assertIn("Main.layoutManager._startingUp && this.conf.splash === 'on'", ext)
        self.assertIn("this._splash?.destroy()", ext)

    def test_boot_step(self):
        """The only part with sudo: started by the person alone, never by Setup, an update or Claude."""
        for name in ("Setup.sh", "app/setup.sh", "app/common.sh", "app/home/about.js", "app/assistant/assistant.py"):
            text = read(*name.split("/"))
            self.assertNotIn("boot.sh", text, name)
            self.assertNotRegex(text, r"aiw\"? boot (on|off)", name)
        for line in read("app", "aiw").splitlines():
            if re.search(r"\bsudo ", line) and "echo" not in line:
                self.assertRegex(line, r'sudo bash "\$APP/(boot/boot|face/face)\.sh"')
        self.assertIn("Bash(aiw boot:*)", read("app", "claude", ".claude", "settings.json"))
        boot = read("app", "boot", "boot.sh")
        self.assertNotRegex(boot, r"grub|/dev/(?!null)|systemctl|/etc/gdm")
        self.assertIn('[ -n "${CLAUDECODE:-}" ]', read("app", "aiw"))

    def test_face(self):
        """Sign in with the face: started by the person alone, never in the password's own files, and every file is pinned."""
        for name in ("Setup.sh", "app/setup.sh", "app/common.sh", "app/assistant/assistant.py"):
            text = read(*name.split("/"))
            self.assertNotIn("face.sh\"", text, name)
            self.assertNotRegex(text, r"aiw\"? face (on|off|login)", name)
        self.assertIn("Bash(aiw face:*)", read("app", "claude", ".claude", "settings.json"))
        face = read("app", "face", "face.sh")
        self.assertNotRegex(face, r">+ *\"?/etc/pam\.d|sed -i[^\n]*pam\.d|common-auth")
        self.assertIn("pam-configs", face[face.index("PROFILE="):face.index("ASIDE=")])
        self.assertNotIn("ASIDE=/usr/share/pam-configs", face)  # everything in there is read, whatever its name
        self.assertIn("RestrictAddressFamilies=AF_UNIX AF_NETLINK", face)  # no internet for the face program
        self.assertIn("touch /etc/gaze/pam.optout", face)
        self.assertIn('dpkg-divert --add --rename --divert "$ASIDE/gaze.pam" "$PROFILE"', face)
        self.assertIn('signin_files | cmp -s - "$STATE/signin"', face)
        self.assertRegex(read("app", "aiw"), r"\n    face\)\n")  # a command of its own, not inside another one
        for args, said in ((["face", "status"], "Face: off"), (["face", "nonsense"], "Usage: aiw face")):
            out = subprocess.run(["bash", os.path.join(ROOT, "app", "aiw"), *args], capture_output=True, text=True).stdout
            self.assertIn(said, out)
        files = [line.split() for line in read("app", "face", "files.txt").splitlines()]
        self.assertEqual(len(files), 5)
        for sha, _, url in files:
            self.assertRegex(sha, r"^[0-9a-f]{64}$")
            self.assertRegex(url, r"^https://(github\.com|huggingface\.co)/")

    def test_iso(self):
        """The ISO is made without sudo, never touches a disk, and its first log-in is the same Setup."""
        make = read("app", "iso", "make-iso.sh")
        for line in make.splitlines():
            if "sudo" in line:
                self.assertIn("sudo apt install ${missing[*]}\"", line)  # only said, not done
        self.assertNotRegex(make, r"/dev/(?!null)|\bdd |mkfs|mount ")
        self.assertIn("setup.sh", read("app", "iso", "first-login.sh"))
        self.assertIn("ExecStart=/opt/4lii-os/app/iso/first-login.sh", read("app", "iso", "first-login.service"))
        self.assertIn("Prompt=never", make)  # a newer system has a newer GNOME, which the desktop is not made for
        self.assertIn("zorinos-isos", make)
        self.assertNotIn("releases.ubuntu.com", make)
        with tempfile.TemporaryDirectory() as d:  # the installer's slides: one page with all pictures in it, nothing from other places
            page = os.path.join(d, "a", "index.html")
            subprocess.run([sys.executable, os.path.join(ROOT, "app", "iso", "installer.py"), os.path.join(ROOT, "app", "assets"), page, "#2b8fd6"], check=True)
            with open(page, encoding="utf-8") as f:
                html = f.read()
            self.assertEqual(html.count("<section>"), 5)
            self.assertEqual(html.count('src="data:image/'), 5)
            self.assertNotRegex(html, r'(src|href)="(?!data:)|Ubuntu(?!, sans)')

    def test_iso_leaves_out(self):
        """Zorin's apps that ours replace go in the installer's own list; the start menu and the name are ours."""
        def packages(text):
            return [line for line in text.splitlines() if line and not line.startswith("#")]
        leave = packages(read("app", "iso", "leave-out.txt"))
        self.assertEqual(len(leave), len(set(leave)))
        # every app that ownapps.py hides on a PC with Zorin OS has its package here
        names = {"eog": "org.gnome.eog", "evince": "org.gnome.Evince", "gnome-text-editor": "org.gnome.TextEditor", "gnome-calculator": "org.gnome.Calculator",
                 "gnome-clocks": "org.gnome.clocks", "gnome-snapshot": "org.gnome.Snapshot", "gnome-sound-recorder": "org.gnome.SoundRecorder",
                 "rhythmbox": "org.gnome.Rhythmbox3", "totem": "org.gnome.Totem", "evolution": "org.gnome.Evolution", "gnome-contacts": "org.gnome.Contacts",
                 "gnome-calendar": "org.gnome.Calendar", "gnome-weather": "org.gnome.Weather", "gnome-characters": "org.gnome.Characters", "baobab": "org.gnome.baobab",
                 "gnome-system-monitor": "org.gnome.SystemMonitor", "webapp-manager": "webapp-manager", "brave-origin": "brave-origin"}
        own = read("app", "system", "ownapps.py")
        for package, app in names.items():
            self.assertIn(package, leave)
            self.assertIn(f'"{app}"', own)
        for stays in ("nautilus", "gnome-terminal", "gnome-software", "gnome-disk-utility", "gnome-shell", "evolution-data-server", "libreoffice-writer", "zorin-os-desktop"):
            self.assertNotIn(stays, leave)
        with tempfile.TemporaryDirectory() as d:
            def put(name, text):
                with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                    f.write(text)

            def got(name):
                with open(os.path.join(d, name), encoding="utf-8") as f:
                    return f.read()
            entry = 'menuentry "Try or Install Zorin OS" --class zorin {\n\tinitrd\t/casper/initrd.zstd\n}\n'
            for menu in ("grub.cfg", "loopback.cfg", "menuentries.cfg"):
                put(menu, entry)
            put("info", "Zorin-OS 18.2 Core 64bit\n")
            put("README.diskdefines", "#define DISKNAME  Zorin OS 18.2 Core 64bit\n")
            put("filesystem.manifest", "".join(f"{p}\t1.0\n" for p in leave if p != "gnome-weather") + "nautilus\t46\n")
            put("filesystem.manifest-remove", "casper\nubiquity\n")
            put("filesystem.size", "1000")
            put("md5sum.txt", "aa  ./casper/filesystem.squashfs\nbb  ./casper/filesystem.size\ncc  ./boot/grub/grub.cfg\n")
            subprocess.run([sys.executable, os.path.join(ROOT, "app", "iso", "edit-iso.py"), d, "1", "50", os.path.join(ROOT, "app", "iso", "leave-out.txt"), "--keep", "brave-origin", "brave-keyring"],
                           check=True, capture_output=True)
            removed = got("filesystem.manifest-remove").split()
            self.assertEqual(removed[:2], ["casper", "ubiquity"])
            self.assertIn("evince", removed)
            for no in ("brave-origin", "gnome-weather", "nautilus"):  # kept, not in this ISO, never asked for
                self.assertNotIn(no, removed)
            self.assertEqual(got("filesystem.size").strip(), "1050")
            self.assertEqual(got("info"), "4lii-OS 1 64bit\n")
            self.assertEqual(got("md5sum.txt").strip(), "")  # all three are ours now
            self.assertIn('"Try or install 4lii OS" --class 4lii', got("grub.cfg"))
            self.assertIn("4lii OS 1 64bit", got("README.diskdefines"))
            self.assertIn("not made or endorsed by Zorin", got("HOW_TO_INSTALL.txt"))

    def test_iso_names(self):
        """The ISO has our name in the system's files, also after an update; and dpkg finds its settings files as they were."""
        tool = os.path.join(ROOT, "app", "iso", "names.py")
        spec = importlib.util.spec_from_file_location("names", tool)
        names = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(names)
        for rules in names.PROGRAMS.values():
            for old, new in rules:
                self.assertEqual(len(old), len(new))
        make = read("app", "iso", "make-iso.sh")
        self.assertIn("*) GRUB_DISTRIBUTOR='Ubuntu' ;;", make)  # another name and the PC does not start: the signed GRUB looks in EFI/ubuntu
        with tempfile.TemporaryDirectory() as d:
            def put(name, text):
                os.makedirs(os.path.dirname(os.path.join(d, name)), exist_ok=True)
                with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                    f.write(text)

            def got(name):
                with open(os.path.join(d, name), encoding="utf-8") as f:
                    return f.read()

            def run(what):
                subprocess.run([sys.executable, "-I", tool, what, d], check=True)
            put(names.OWN + "/version", "1\n")
            put("usr/lib/os-release", 'PRETTY_NAME="Zorin OS 18.2"\nNAME="Zorin OS"\nID=zorin\nID_LIKE="ubuntu debian"\nUBUNTU_CODENAME=noble\n')
            put("etc/issue", "Zorin OS 18.2 \\n \\l\n")
            put("etc/legal", "changed by the person\n")
            run("after")
            run("after")
            self.assertEqual(got("usr/lib/os-release"), 'PRETTY_NAME="4lii OS 1"\nNAME="4lii OS"\nID=4lii\nID_LIKE="ubuntu debian"\nUBUNTU_CODENAME=noble\n')
            self.assertEqual(got("etc/issue"), "4lii OS 1 \\n \\l\n")
            run("before")
            self.assertEqual(got("etc/issue"), "Zorin OS 18.2 \\n \\l\n")
            put("etc/issue", "Zorin OS 18.3 \\n \\l\n")  # the update
            run("after")
            run("before")
            self.assertEqual(got("etc/issue"), "Zorin OS 18.3 \\n \\l\n")
            put("etc/issue", "mine\n")
            run("before")
            run("after")
            self.assertEqual((got("etc/issue"), got("etc/legal")), ("mine\n", "changed by the person\n"))

    def test_iso_rebuild(self):
        """Zorin's signs, handbook and paid photos are not inside the ISO; everything else stays, with its rights."""
        sys.path.insert(0, os.path.join(ROOT, "app", "iso"))
        self.addCleanup(sys.path.remove, os.path.join(ROOT, "app", "iso"))
        import rebuild
        old = """/ D 1 755 0 0
usr/bin/ping R 1 755 0 0 10 0 0
usr/bin/bzip2 L usr/bin/bunzip2
usr/bin/bunzip2 R 1 755 0 0 10 10 0
usr/bin/zorin-exec-guard R 1 755 0 0 10 10 0
usr/lib/os-release R 1 644 0 5 10 20 0
usr/share/icons/hicolor/32x32/apps/zorin-connect.png R 1 644 0 0 10 30 0
usr/share/pixmaps/zorin-logo.svg R 1 644 0 0 10 30 0
usr/share/backgrounds/ZorinBlue-Dark.svg R 1 644 0 0 10 30 0
usr/share/backgrounds/Tropical-by-Colin+Meg.jpg R 1 644 0 0 10 30 0
usr/share/help/de/gnome-help D 1 755 0 0
usr/share/help/de/gnome-help/index.page R 1 644 0 0 10 30 0
usr/share/doc/zorin-connect/copyright R 1 644 0 0 10 30 0
usr/lib/Local\\ State S 1 777 0 0 a\\ b""".split("\n")
        ours = {"usr/lib/os-release": "/w/a b", "usr/share/pixmaps/zorin-logo.svg": "/w/sign"}
        new, gone = rebuild.edit(old, ours.get)
        self.assertEqual(gone, {"usr/share/icons/hicolor/32x32/apps/zorin-connect.png", "usr/share/backgrounds/Tropical-by-Colin+Meg.jpg",
                                "usr/share/help/de/gnome-help/index.page"})
        self.assertIn("usr/lib/os-release F 1 644 0 5 cat '/w/a b'", new)
        self.assertIn("usr/share/pixmaps/zorin-logo.svg F 1 644 0 0 cat /w/sign", new)
        self.assertIn("usr/bin/ping x security.capability=0x" + rebuild.RIGHTS["usr/bin/ping"], new)
        self.assertEqual(len(new), len(old) - 3 + 1)
        with self.assertRaises(SystemExit):  # a link to something that is taken out would stop mksquashfs
            rebuild.edit(["a L usr/share/x/zorin-logo.png", "usr/share/x/zorin-logo.png R 1 644 0 0 1 0 0"], lambda name: None)
        # the first files of the live system: small archives, then a packed one
        def archive(*names):
            out = b""
            for name in (*names, "TRAILER!!!"):
                head = b"070701" + b"".join(b"%08x" % n for n in (1, 0o100644, 0, 0, 1, 0, 3, 0, 0, 0, 0, len(name) + 1, 0)) + name.encode() + b"\0"
                out += head + bytes(-len(head) % 4) + b"abc\0"
            return out + bytes(-len(out) % 512)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "initrd")
            with open(path, "wb") as f:
                f.write(archive("early") + gzip.compress(archive("init", "usr/share/plymouth/themes/zorin-logo/entry.png")))
            with contextlib.redirect_stdout(io.StringIO()):
                rebuild.initrd(path)
            with open(path, "rb") as f:
                data = f.read()
        self.assertTrue(data.startswith(archive("early")))
        self.assertEqual([n for n, _, _ in rebuild.entries(gzip.decompress(data[len(archive("early")):]))], ["init", "TRAILER!!!"])
        make = read("app", "iso", "make-iso.sh")
        self.assertNotIn("install_claude_code", make)  # not free software: the new PC gets it from its maker
        self.assertNotRegex(make, r"for part in [^;]*\bbin\b")
        self.assertIn("get-claude", read("app", "iso", "first-login.sh"))

    def test_iso_trademark(self):
        for path in (("README.md",), ("docs", "index.html"), ("app", "home", "about.js"), ("app", "iso", "make-iso.sh"), ("app", "iso", "edit-iso.py")):
            self.assertIn("Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd.", read(*path), path)

    def test_iso_is_not_shared(self):
        build = read(".github", "workflows", "build.yml")
        self.assertNotIn("path: test.iso", build)  # the ISO itself is not shared
        self.assertNotRegex(build, r"upload[^\n]*\.iso")
        # only when asked for by name, from main, after the test
        self.assertIn("if: inputs.share && github.ref == 'refs/heads/main'", build)
        self.assertLess(build.index("tools/iso-test.py"), build.index("bash tools/share-iso.sh"))
        with tempfile.TemporaryDirectory() as d:
            iso = os.path.join(d, "test.iso")
            with open(iso, "wb") as f:
                f.write(b"4lii" * 1000)
            def dry(**env):
                return subprocess.run(["bash", os.path.join(ROOT, "tools", "share-iso.sh"), iso, "1.0-beta", os.path.join(ROOT, "releases", "iso-1.0-beta.md"), "--dry"],
                                      check=True, capture_output=True, text=True, env=dict(os.environ, TMPDIR=d, **env)).stdout
            out = dry(SF_PROJECT="")
            self.assertNotRegex(out, "@(V|SUM|RUN|SF)@")
            self.assertNotIn("sourceforge.net", out)  # no link to a place where it is not
            self.assertIn('copy /b "4lii-OS-1.0-beta.iso.001" "4lii-OS-1.0-beta.iso"', out)
            out = dry(SF_PROJECT="some-name")
            self.assertNotRegex(out, "@(V|SUM|RUN|SF)@")
            self.assertIn("https://sourceforge.net/projects/some-name/files/1.0-beta/", out)
            self.assertIn("check-on-windows.bat", out)

    def test_iso_licences(self):
        """What the ISO carries is named in its NOTICE, with the text of its licence"""
        make = read("app", "iso", "make-iso.sh")
        for name in ("WhiteSur theme", "WhiteSur cursors", "Vazirmatn", "ungoogled-chromium", "uBlock Origin Lite", "eSpeak NG", "ONNX Runtime", "Whisper", "sherpa-onnx"):
            self.assertIn(name, make)
        for name, words in {"WhiteSur-gtk-theme": "WhiteSur Developers", "Vazirmatn": "SIL OPEN FONT LICENSE", "Whisper": "OpenAI", "ONNX-Runtime": "Microsoft",
                            "Apache-2.0": "Apache License", "ungoogled-chromium": "ungoogled-chromium Authors"}.items():
            self.assertIn(words, read("app", "iso", "licenses", name + ".txt"))

    def test_stock_apps(self):
        """Settings › Tools › Stock apps: only from Flathub or the app's own site, for this user, and never by itself."""
        text = read("app", "system", "stockapps.py")
        self.assertEqual(set(re.findall(r"https://[\w./-]+", text)), {"https://dl.flathub.org/repo/flathub.flatpakrepo", "https://www.photopea.com/"})
        self.assertIn('"install", "--user"', text)
        for script in ("setup.sh", "common.sh"):
            self.assertNotIn("stockapps", read("app", script))
        with tempfile.TemporaryDirectory() as home:
            env = dict(os.environ, HOME=home, XDG_DATA_HOME=os.path.join(home, "data"), XDG_DATA_DIRS=os.path.join(home, "sys"))

            def call(*args):
                done = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "app", "system", "stockapps.py"), *args], env=env, capture_output=True, text=True)
                return done.returncode, json.loads(done.stdout) if done.stdout else None
            self.assertEqual([a["id"] for a in call("list")[1] if a["here"]], [])
            self.assertIn("error", call("open", "telegram")[1])
            os.makedirs(os.path.join(home, "sys", "applications"))
            open(os.path.join(home, "sys", "applications", "code.desktop"), "w").close()
            self.assertEqual([a["id"] for a in call("list")[1] if a["here"]], ["code"])
            self.assertEqual(call("get", "code")[1]["here"], True)  # it is there: nothing is loaded
            self.assertNotEqual(call("get", "../x")[0], 0)

    def test_browser(self):
        """Browser: only a question about a page comes out of its sandbox, only while it is on; the ID, the colour, the pinned ad blocker"""
        script = os.path.join(ROOT, "app", "browser", "browser.py")
        spec = importlib.util.spec_from_file_location("aiw_browser", script)
        with tempfile.TemporaryDirectory() as home:
            with mock.patch.dict(os.environ, {"HOME": home, "XDG_DATA_HOME": os.path.join(home, "data"), "XDG_CONFIG_HOME": os.path.join(home, "conf"), "XDG_RUNTIME_DIR": home}):
                b = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(b)
            self.assertRegex(b.extension_id(), r"^[a-p]{32}$")
            self.assertRegex(b.BLOCK_SUM, r"^[0-9a-f]{64}$")
            os.makedirs(os.path.join(home, "data", "aiworkspace", "colours"))
            with open(os.path.join(home, "data", "aiworkspace", "colours", "gtk-4.0.css"), "w", encoding="utf-8") as f:
                f.write("@define-color accent_bg_color #E05297;")
            b.prepare()
            prefs = os.path.join(b.CONFIG, "Default", "Preferences")
            with open(prefs, encoding="utf-8") as f:
                first = json.load(f)
            self.assertEqual(first["browser"]["theme"]["user_color2"], int("ffe05297", 16) - (1 << 32))
            self.assertEqual(first["default_search_provider_data"]["template_url_data"]["keyword"], "duckduckgo.com")
            with open(os.path.join(b.CONFIG, "NativeMessagingHosts", "org.aiworkspace.claude.json"), encoding="utf-8") as f:
                self.assertEqual(json.load(f)["allowed_origins"], [f"chrome-extension://{b.extension_id()}/"])
            first["browser"]["theme"]["user_color2"] = -5  # their own colour, chosen in the browser, and their own things
            first["mine"] = 1
            del first["default_search_provider_data"]
            with open(prefs, "w", encoding="utf-8") as f:
                json.dump(first, f)
            b.prepare()
            with open(prefs, encoding="utf-8") as f:
                again = json.load(f)
            self.assertEqual((again["browser"]["theme"]["user_color2"], again["mine"], "default_search_provider_data" in again), (-5, 1, False))
            with open(prefs, "w", encoding="utf-8") as f:
                f.write("{broken")
            b.prepare()
            with open(prefs, encoding="utf-8") as f:
                self.assertEqual(f.read(), "{broken")  # never written over

            asked = []

            def quick(cmd, **kw):
                asked.append((cmd[1:], json.loads(kw["input"])))
                return subprocess.CompletedProcess(cmd, 0, '{"ok": true, "text": "Tea."}', "")
            server = b.listen()
            try:
                self.assertEqual(os.stat(b.SOCKETS).st_mode & 0o777, 0o700)
                self.assertIsNone(b.listen())

                def ask(raw):
                    done = subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "browser", "host.py")], env=dict(os.environ, XDG_RUNTIME_DIR=home), stdin=subprocess.PIPE, stdout=subprocess.PIPE)
                    out = done.communicate(len(raw).to_bytes(4, sys.byteorder) + raw, timeout=20)[0]
                    self.assertEqual(int.from_bytes(out[:4], sys.byteorder), len(out) - 4)
                    return json.loads(out[4:])
                real = subprocess.run
                with mock.patch.object(b.subprocess, "run", quick):
                    self.assertEqual(ask(json.dumps({"kind": "summary", "text": "x" * 90000, "task": "controls", "before": [{"question": "a", "answer": "b", "c": 1}, "no"]}).encode()), {"ok": True, "text": "Tea."})
                    self.assertFalse(ask(b"[1]")["ok"])
                    self.assertFalse(ask(b"not json")["ok"])
                    self.assertFalse(ask(b"x" * (b.LIMIT + 10))["ok"])
                    os.makedirs(os.path.dirname(b.SETTINGS))
                    with open(b.SETTINGS, "w", encoding="utf-8") as f:
                        f.write("aibrowser=off\n")
                    self.assertIn("switched off", ask(b'{"text": "x"}')["error"])
                self.assertIs(subprocess.run, real)
                (cmd, sent), = asked
                self.assertEqual((cmd[-1], len(sent["text"]), sent["before"], "task" in sent), ("page", 80000, [{"question": "a", "answer": "b"}], False))
            finally:
                server.close()
            seen = []
            with mock.patch.object(b, "here", lambda: True), mock.patch.object(b, "running", lambda: True), mock.patch.object(b, "listen", lambda: None), \
                    mock.patch.object(b.subprocess, "run", lambda cmd, **_: seen.append(cmd) or subprocess.CompletedProcess(cmd, 0)):
                b.open_browser(["--no-sandbox", "--user-data-dir=/x", "example.com", "https://a.b/c", ""])
            self.assertEqual(seen[0][-2:], ["https://example.com", "https://a.b/c"])
            self.assertFalse([a for a in seen[0] if "sandbox" in a or "/x" in a or "host" in a.split("=")[0]])
        manifest = json.loads(read("app", "browser", "extension", "manifest.json"))
        for name in ("start.html", "panel.html", "back.js", *manifest["icons"].values()):
            self.assertTrue(os.path.isfile(os.path.join(ROOT, "app", "browser", "extension", name)), name)
        for name in ("start.js", "panel.js"):  # words of a page are never put in as HTML
            self.assertNotRegex(read("app", "browser", "extension", name), r"innerHTML|insertAdjacentHTML|eval\(")

    def test_mail(self):
        """Mail: folders, messages (never their scripts), answers without tricks in the addresses, nothing deleted by mistake"""
        spec = importlib.util.spec_from_file_location("aiw_mail", os.path.join(ROOT, "app", "mail", "mail.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        self.assertEqual((m.utf7("&BqkGJwYxBkcGJw-"), m.utf7("A &- B")), ("کارها", "A & B"))
        self.assertEqual((m.clean_name("../../etc/pass\u202ewd"), m.clean_name("C:\\x\\a b.pdf"), m.clean_name("..")), ("pass_wd", "a b.pdf", "file"))
        words, remote = m.from_html('<head><title>T</title></head><style>x</style><div style="display:none">secret</div><p>Hi&nbsp;<b>you</b></p><script>bad()</script><ul><li>one<li>two</ul><img src="//t.example/p.gif">')
        self.assertEqual((words, remote), ("Hi you\n\n- one\n- two", True))
        self.assertEqual(m.from_html("<div style='display:none'><br>x<img src=a></div>seen")[0], "seen")
        letter = m.EmailMessage()
        letter["From"], letter["To"], letter["Subject"] = "Sara <s@x.org>", "me@x.org, Ali <ali@x.org>", "سلام"
        letter.set_content("متن")
        letter.add_alternative('<p>متن</p><img src="cid:a1">', subtype="html")
        letter.get_payload()[1].add_related(b"PNG", maintype="image", subtype="png", cid="<a1>")
        letter.add_attachment(b"%PDF", maintype="application", subtype="pdf", filename="a/b.pdf")
        got = m.parse(letter.as_bytes())
        self.assertEqual((got["subject"], got["from"], [p["address"] for p in got["to"]], got["text"]), ("سلام", {"name": "Sara", "address": "s@x.org"}, ["me@x.org", "ali@x.org"], "متن"))
        self.assertIn("data:image/png;base64,UE5H", got["html"])
        self.assertEqual([(f["name"], f["size"]) for f in got["files"]], [("b.pdf", 4)])
        self.assertEqual(m.parse(b"Content-Type: text/plain; charset=nonsense\r\nDate: never\r\n\r\n" + "سلام".encode("cp1256"))["text"], "سلام")
        for broken in (b"", b"\xff\xfe\x00", b"From: \r\nContent-Type: multipart/mixed; boundary=\r\n\r\n--", b"Subject: =?utf-8?b?!!!?=\r\n\r\nx"):
            self.assertIsInstance(m.parse(broken)["text"], str)
        self.assertRaises(m.Say, m.guesses, "x@outlook.com")
        self.assertEqual(m.guesses("x@Gmail.com")[0][0], "imap.gmail.com")
        with mock.patch.object(m, "autoconfig", lambda d: None):
            self.assertEqual(m.guesses("x@shop.ir")[0], ("imap.shop.ir", "smtp.shop.ir", 465))

        a = m.Account()
        a.address, a.servers = "me@x.org", ("imap.x.org", "smtp.x.org", 465)
        out = a.letter({"to": "Sara <s@x.org>", "subject": "Hi\r\nBcc: spy@x.org", "text": "سلام\nخط", "message_id": "<1@x>"})
        self.assertEqual((out["Subject"], out["Bcc"], out["In-Reply-To"], out["Message-ID"].rpartition("@")[2]), ("Hi Bcc: spy@x.org", None, "<1@x>", "x.org>"))
        self.assertIn('dir="auto"', out.get_body(("html",)).get_content())
        sent = []

        class Smtp:
            def send_message(self, msg, sender, everyone):
                sent.append((sender, everyone, "Bcc" in msg))
                return {}

            def quit(self):
                pass
        a.smtp, a.role = Smtp, lambda role: {"trash": "Trash", "junk": "Junk", "drafts": "Drafts"}.get(role)
        a.send({"to": "s@x.org", "bcc": "Ali <ali@x.org>", "subject": "x", "text": "y"})
        self.assertEqual(sent, [("me@x.org", ["s@x.org", "ali@x.org"], False)])
        for wrong in ("", "nobody", "a@b"):
            self.assertRaises(m.Say, a.send, {"to": wrong, "text": ""})
        self.assertEqual(len(sent), 1)

        calls = []

        class Imap:
            capabilities = ("IMAP4REV1", "UIDPLUS")

            def uid(self, *what):
                calls.append(what)
                return "OK", [b""]
        a.select = lambda folder: Imap()
        self.assertRaises(m.Say, a.move, {"folder": "INBOX", "uid": 7, "gone": True})
        self.assertRaises(m.Say, a.move, {"folder": "INBOX", "uid": 7, "to": "nowhere"})
        self.assertEqual(calls, [])
        a.move({"folder": "INBOX", "uid": 7, "to": "trash"})
        self.assertEqual(calls, [("COPY", "7", '"Trash"'), ("STORE", "7", "+FLAGS.SILENT", "(\\Deleted)"), ("EXPUNGE", "7")])
        self.assertRaises(ValueError, a.move, {"folder": "INBOX", "uid": "7 1:*", "to": "trash"})

        tried = []

        def refuse(servers):
            tried.append(servers)
            raise m.imaplib.IMAP4.error("no")
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(m, "DATA", tmp), mock.patch.object(m, "autoconfig", lambda d: None):
            b = m.Account()
            b.connect = refuse
            self.assertRaises(m.imaplib.IMAP4.error, b.hello, {"address": "me@shop.ir", "password": "x"})
            self.assertEqual(len(tried), 1)  # a wrong password is not tried at other servers
        self.assertNotIn("CERT_NONE", read("app", "mail", "mail.py"))
        window = read("app", "mail", "mail.js")
        self.assertIn("enable_javascript: false", window)
        self.assertNotRegex(window, r"(?m)^\s*[^/\n]*await import")
        if shutil.which("node"):
            with tempfile.TemporaryDirectory() as tmp:
                shutil.copy(os.path.join(ROOT, "app", "mail", "letters.js"), os.path.join(tmp, "l.mjs"))
                with open(os.path.join(tmp, "t.mjs"), "w", encoding="utf-8") as f:
                    f.write("""import assert from 'node:assert'; import * as l from './l.mjs';
const now = new Date(2026, 11, 26, 9, 0), at = (...d) => new Date(...d) / 1000;
assert.deepEqual([at(2026, 11, 26, 8, 5), at(2026, 11, 25, 23, 0), at(2026, 11, 22, 1), at(2026, 2, 3), at(2024, 2, 3), 0].map(t => l.shortTime(t, now)), ['08:05', 'Yesterday', 'Tuesday', '3 Mar', '3 Mar 2024', '']);
const m = {from: {name: 'Sara "S"', address: 's@x.org'}, reply: [], to: [{name: '', address: 'ME@x.org'}, {name: 'Ali', address: 'ali@x.org'}], cc: [{name: '', address: 'ali@x.org'}], subject: 'Hi', text: 'a\\n\\nb', date: 0, message_id: '<1>', references: ''};
let r = l.answer(m, 'me@x.org', true);
assert.deepEqual([r.to, r.cc, r.subject, r.message_id], ['"Sara S" <s@x.org>', 'Ali <ali@x.org>', 'Re: Hi', '<1>']); assert(r.text.endsWith('> a\\n>\\n> b'));
assert.equal(l.answer(m, 'me@x.org').cc, ''); assert.equal(l.answer({...m, subject: 'RE: x'}, 'me@x.org').subject, 'RE: x');
assert.equal(l.answer({...m, from: {name: '', address: 'me@x.org'}}, 'me@x.org').to, 'ME@x.org, Ali <ali@x.org>');
r = l.mailto('mailto:a@b.co?subject=Hi%20you%0AX&body=1%0D%0A2&attach=/etc/passwd&cc=c@d.co&bad=%zz'); assert.deepEqual(r, {to: 'a@b.co', cc: 'c@d.co', bcc: '', subject: 'Hi you X', text: '1\\n2'});
r = l.linked('<b> https://x.org/a?b=1&c="2". end'); assert(r.startsWith('&lt;b&gt; <a href="https://x.org/a?b=1&amp;c="')); assert(!/<b>/.test(r));
assert(!l.closed('<p>', false).includes('https:')); assert(l.closed('<p>', true).includes("default-src 'none'"));
assert.equal(l.appPassword('x@gmail.com')[1], 'https://myaccount.google.com/apppasswords'); assert.equal(l.appPassword('x@shop.ir'), null);""")
                done = subprocess.run(["node", os.path.join(tmp, "t.mjs")], capture_output=True, text=True, check=False)
                self.assertEqual(done.returncode, 0, done.stderr)

    def test_player(self):
        """Player: names, lengths and covers from the files' own tags; subtitles and song words; the lists of Claude"""
        def frame(name, body):
            return name + len(body).to_bytes(4, "big") + b"\x00\x00" + body

        def id3(*frames):
            body = b"".join(frames)
            return b"ID3\x03\x00\x00" + bytes((len(body) >> s) & 0x7f for s in (21, 14, 7, 0)) + body
        png = b"\x89PNG\r\n\x1a\n" + b"x" * 40
        sound = (b"\xff\xfb\x90\x00" + b"\x00" * 413) * 100  # 128 kbit/s, 44.1 kHz
        with tempfile.TemporaryDirectory() as home:
            env = dict(os.environ, HOME=home, XDG_DATA_HOME=os.path.join(home, "data"), PATH="/usr/bin:/bin")
            music = os.path.join(home, "Music")
            os.makedirs(os.path.join(music, ".hidden"))
            os.makedirs(os.path.join(home, "Videos"))
            files = {
                "a.mp3": id3(frame(b"TIT2", b"\x01" + "گل یخ".encode("utf-16")), frame(b"TPE1", b"\x00Nila"), frame(b"TRCK", b"\x003/9"), frame(b"APIC", b"\x00image/png\x00\x03\x00" + png)) + sound,
                "old.mp3": id3(frame(b"TIT2", b"\x00" + "سلام".encode("cp1256"))) + sound,
                "Mina - Blue_door [320kbps].mp3": sound,
                "broken.flac": b"fLaC\x84\xff", "broken.m4a": b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x01moov", "broken.ogg": b"OggS\x00", "empty.mp3": b"",
                ".hidden/no.mp3": sound, "notes.txt": b"no", "../Videos/Trip - Kish.mkv": b"x",
            }
            for name, data in files.items():
                with open(os.path.join(music, name), "wb") as f:
                    f.write(data)
            script = os.path.join(ROOT, "app", "player", "library.py")

            def scan():
                return json.loads(subprocess.run([sys.executable, "-I", script, "scan"], env=env, capture_output=True, text=True, check=True).stdout)
            got = scan()
            songs = {os.path.basename(s["path"]): s for s in got["songs"]}
            self.assertEqual(set(songs), {"a.mp3", "old.mp3", "Mina - Blue_door [320kbps].mp3", "broken.flac", "broken.m4a", "broken.ogg", "empty.mp3"})
            a = songs["a.mp3"]
            self.assertEqual((a["title"], a["artist"], a["track"], a["seconds"]), ("گل یخ", "Nila", 3, 3))
            with open(a["cover"], "rb") as f:
                self.assertEqual(f.read(), png)
            self.assertEqual(songs["old.mp3"]["title"], "سلام")  # the letters of an old Windows
            blue = songs["Mina - Blue_door [320kbps].mp3"]
            self.assertEqual((blue["title"], blue["artist"]), ("Blue door", "Mina"))
            self.assertEqual([v["title"] for v in got["videos"]], ["Trip - Kish"])
            self.assertEqual(scan()["songs"], got["songs"])  # from what it remembers
        # Spotify: only its own app plays, and a cover comes from nowhere else
        spotify = read("app", "player", "spotify.js")
        self.assertIn("i\\.scdn\\.co|open\\.spotify\\.com", spotify)
        self.assertNotRegex(spotify.split("\nimport", 1)[1], r"password|token|client_id")
        # no words of the person's files leave the PC but names, and only with the setting on
        text = read("app", "player", "player.js")
        self.assertIn("conf.aiplayer === 'on'", text)
        self.assertIn("songs.map(s => [s.title, s.artist, s.album])", text)
        node = shutil.which("node")
        if node:
            with tempfile.TemporaryDirectory() as tmp:
                shutil.copy(os.path.join(ROOT, "app", "player", "subs.js"), os.path.join(tmp, "subs.mjs"))
                with open(os.path.join(tmp, "t.mjs"), "w", encoding="utf-8") as f:
                    f.write("""import {parseSubs, parseWords, wordsAt, long} from './subs.mjs';
const s = parseSubs('\\ufeff1\\r\\n00:00:01,500 --> 00:00:03,000\\r\\n<i>سلام</i>\\r\\n\\r\\n2\\r\\n00:00:02,000 --> 00:01:04,000\\r\\nTwo\\r\\nlines\\r\\n\\r\\nbroken');
const w = parseWords('[ar:x]\\n[00:01.50][00:09.00]again\\n[00:04.00]next');
console.log(JSON.stringify([s, wordsAt(s, 2.5), wordsAt(s, 70), w, parseSubs('WEBVTT\\n\\n00:01.000 --> 00:02.000 line:80%\\nhi')[0], long(3725), long(65)]));""")
                out = json.loads(subprocess.run([node, os.path.join(tmp, "t.mjs")], capture_output=True, text=True, check=True).stdout)
            self.assertEqual(out[0], [[1.5, 3, "سلام"], [2, 64, "Two\nlines"]])
            self.assertEqual(out[1:3], ["سلام\nTwo\nlines", ""])
            self.assertEqual(out[3], [[1.5, 4, "again"], [4, 9, "next"], [9, 19, "again"]])
            self.assertEqual(out[4:], [[1, 2, "hi"], "1:02:05", "1:05"])

    def test_own_apps(self):
        """Photos, Documents, Notes, Calculator, Clock, Camera and the people of Mail; and the system's apps they stand in for"""
        node = shutil.which("node")
        if node:
            with tempfile.TemporaryDirectory() as tmp:
                for part in (("apps", "calc"), ("apps", "clocklist"), ("mail", "cards")):
                    shutil.copy(os.path.join(ROOT, "app", *part) + ".js", os.path.join(tmp, part[1] + ".mjs"))
                shutil.copy(os.path.join(ROOT, "tests", "apps.mjs"), tmp)
                done = subprocess.run([node, os.path.join(tmp, "apps.mjs")], capture_output=True, text=True, check=False)
            self.assertEqual((done.returncode, done.stdout.strip()), (0, "ok"), done.stderr)

        def load(*where):
            spec = importlib.util.spec_from_file_location("aiw_" + where[-1][:-3], os.path.join(ROOT, "app", *where))
            m = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(m)
            return m
        # a box on a page that is turned lies at the same words
        pdf = load("apps", "pdf.py")
        paper = [0, 0, 600, 800]
        self.assertEqual(pdf.on_paper(paper + [0], 0, 0, .5, .25), [0, 600, 300, 800])
        self.assertEqual(pdf.on_paper(paper + [90], 0, 0, .5, .25), [0, 0, 150, 400])
        self.assertEqual(pdf.on_paper(paper + [180], 0, 0, .5, .25), [300, 0, 600, 200])
        self.assertEqual(pdf.note("(س)"), "<feff002806330029>")
        # pictures: broken files give nothing, never an error
        photos = load("apps", "photolib.py")
        with tempfile.TemporaryDirectory() as tmp:
            for n, raw in enumerate((b"", b"\xff\xd8", b"\xff\xd8\xff\xe1\x00\x10Exif\0\0II*\0\xff\xff\xff\xff", b"\xff\xd8\xff\xe1\xff\xffExif\0\0MM\0*\0\0\0\x08\0\xff")):
                path = os.path.join(tmp, str(n))
                with open(path, "wb") as f:
                    f.write(raw)
                self.assertIsInstance(photos.exif(path), dict)
        # alarms: once is once, a timer goes away, and only our own units are touched
        alarms = load("apps", "alarms.py")
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(alarms, "DATA", tmp), mock.patch.object(alarms, "FILE", os.path.join(tmp, "clock.json")), \
                mock.patch.object(alarms, "UNITS", os.path.join(tmp, "units")), mock.patch.object(alarms, "systemctl", lambda *a: True):
            all_ = alarms.load()
            once = alarms.set_alarm(all_, {"time": "07:30", "days": alarms.words_to_days("once"), "name": "wake\nExecStart=x"})
            daily = alarms.set_alarm(all_, {"time": "08:00", "days": alarms.words_to_days("daily"), "name": ""})
            timer = alarms.timer(all_, 60, "Tea")
            units = "".join(pathlib.Path(tmp, "units", n).read_text(encoding="utf-8") for n in os.listdir(os.path.join(tmp, "units")))
            self.assertEqual((len(daily["days"]), once["days"], units.count("ExecStart=")), (7, [], 3))
            for made in (once, timer, daily):
                self.assertEqual(alarms.ring(all_, made["id"])[0]["id"], made["id"])
            self.assertEqual(([a["on"] for a in all_["alarms"]], all_["timers"]), ([False, True], []))
            self.assertRaises(Exception, alarms.set_alarm, all_, {"time": "25:00; rm", "days": [], "name": ""})
        # the system's apps go out of the menu only when ours is there, and come back; the person's own files stay
        own = load("system", "ownapps.py")
        with tempfile.TemporaryDirectory() as tmp:
            sys_, mine = os.path.join(tmp, "sys", "applications"), os.path.join(tmp, "me", "applications")
            os.makedirs(sys_)
            os.makedirs(mine)
            for where, name, more in ((sys_, "org.gnome.eog", ""), (sys_, "org.gnome.Evince", ""), (sys_, "org.gnome.Calculator", ""), (sys_, "firefox", ""), (mine, "org.gnome.Calculator", ""),
                                      (mine, "aiworkspace-photos", "MimeType=image/png;\n"), (mine, "aiworkspace-calculator", "")):
                with open(os.path.join(where, name + ".desktop"), "w", encoding="utf-8") as f:
                    f.write(f"[Desktop Entry]\nType=Application\nName={name}\nExec=true\n{more}")
            before = sorted(os.listdir(mine))
            env = {**os.environ, "HOME": tmp, "XDG_DATA_HOME": os.path.join(tmp, "me"), "XDG_DATA_DIRS": os.path.join(tmp, "sys"), "XDG_CONFIG_HOME": os.path.join(tmp, "conf"), "GSETTINGS_BACKEND": "memory",
                   "PATH": tmp}  # also on a PC without xdg-mime and update-desktop-database

            def run(what):
                return subprocess.run([sys.executable, "-I", os.path.join(ROOT, "app", "system", "ownapps.py"), what], env=env, capture_output=True, text=True, check=True).stdout
            for _twice in range(2):
                run("on")
            self.assertEqual(json.loads(run("state"))["hidden"], ["org.gnome.eog"])
            self.assertIn("NoDisplay=true", pathlib.Path(mine, "org.gnome.eog.desktop").read_text(encoding="utf-8"))
            run("off")
            self.assertEqual([n for n in sorted(os.listdir(mine)) if n != "mimeinfo.cache"], before)
        # an app that was never installed (our ISO) still leaves the dock for ours, but is not remembered as something to bring back
        with tempfile.TemporaryDirectory() as tmp, mock.patch.multiple(own, APPS=tmp, DATA=tmp, KEPT=os.path.join(tmp, "kept.json"), folders=lambda: [], ours=lambda name: name == "browser",
                                                                       kinds=lambda name: [], favourites=mock.DEFAULT) as fake:
            own.on()
            self.assertIn(("brave-origin.desktop", f"{own.ENTRY['browser']}.desktop"), fake["favourites"].call_args[0][0].items())
            with open(os.path.join(tmp, "kept.json"), encoding="utf-8") as f:
                self.assertEqual(json.load(f)["dock"], {})
        undo = re.search(r"^    undo\)$.*?^        ;;$", read("app", "aiw"), re.M | re.S).group()
        self.assertLess(undo.index('ownapps.py" off >'), undo.index('"$APPS"/aiworkspace-*.desktop'))
        self.assertIn('alarms.py" remove-all', undo)

    def test_updates(self):
        """Settings › Updates: the published latest.txt is the version and then the news, and "off" stays off after an update."""
        news = read("app", "news.txt")
        self.assertRegex(news, r"^\d{4}-\d\d-\d\d\n- ")
        for line in news.strip().splitlines():
            self.assertRegex(line, r"^(\d{4}-\d\d-\d\d|- .+)$")
        self.assertIn("cat app/version.txt app/news.txt; } > latest.txt", read(".github", "workflows", "build.yml"))
        # a plain number in app/VERSION is a release of its own, once, and it needs its notes
        version = read("app", "VERSION").strip()
        self.assertRegex(version, r"^\d+(\.\d+)+( RC\d+)?$")
        if "RC" not in version:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, "releases", f"{version}.md")))
        timer = read("app", "common.sh").split("install_timer() {")[1].split("\n}\n")[0]
        self.assertLess(timer.index('[ -e "$AUTO_OFF" ] && return 0'), timer.index("systemctl --user enable"))

    def test_website(self):
        """Every picture, font and link of the website is there, and nothing loads from another server."""
        page, css, js = (read("docs", f) for f in ("index.html", "style.css", "site.js"))
        files = re.findall(r'(?:src|href)="([^"#:]+)"', page) + re.findall(r"url\(([^)]+)\)", css)
        themes = re.findall(r"(\w+): '", re.search(r"THEMES = \{(.*?)\}", js)[1])
        self.assertEqual(sorted(themes), sorted(f[:-4] for f in os.listdir(os.path.join(ROOT, "app", "assets", "wallpapers"))))
        for t in themes:
            files += [f"img/{t}.webp", f"img/{t}-800.webp", f"img/{t}-dot.webp"]
            self.assertTrue(t == "sunset" or f"[data-theme={t}]" in css, t)
        for f in files:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, "docs", *f.split("/"))), f)
        for anchor in re.findall(r'href="#(\w+)"', page):
            self.assertIn(f'id="{anchor}"', page)
        self.assertNotRegex(page + css + js, r'src="https?:|url\(["\']?https?:|googleapis|gstatic')
        readme = read("README.md")
        self.assertIn("https://aliihjt.github.io/ai-workspace/", readme)
        for link in re.findall(r'(?:src="|\]\()((?!http|#)[^")]+)', readme):
            self.assertTrue(os.path.exists(os.path.join(ROOT, link)), link)
        # the list of settings in the README is the one of the app
        for title in re.findall(r"^            \['\w+', '([^']+)',", read("app", "shell", "claude@aiworkspace", "taste.js"), re.M):
            self.assertIn(f"| {title} |", readme)
        self.assertIn(re.search(r"cd ~/Downloads.*?Setup\.sh", read("README.md"))[0], page.replace("&amp;", "&"))

    def test_one_place(self):
        """One app in the app menu (Settings); the other entries are hidden, those of older versions are removed."""
        setup = read("app", "setup.sh")
        entries = re.findall(r'write_desktop "\$APPS/aiworkspace-(\w+)\.desktop"((?:\\\n|[^\n])*)', setup)
        self.assertEqual({name for name, _ in entries}, {"home", "ask", "claude", "undo", "shots", "rename", "studio", "player", "mail", "photos", "documents", "notes", "calculator", "clock", "camera"})
        self.assertEqual([name for name, rest in entries if "$hidden" not in rest], ["home", "player", "mail", "photos", "documents", "notes", "calculator", "clock", "camera"])  # and our own apps (the owner's wish for 1.0)
        for old in ("taste", "health", "update"):
            self.assertIn(f'"$APPS/aiworkspace-{old}.desktop"', setup[setup.index("rm -f"):])
        # GNOME leaves a tile's menu behind when only the tile is destroyed: every off/on would leave one more
        self.assertEqual(len(re.findall(r"_tile\??\.menu\.destroy\(\)", read("app", "shell", "claude@aiworkspace", "controls.js"))), 2)
        # one Control Center: GNOME's own
        self.assertIn("this.add('claude'", read("app", "shell", "claude@aiworkspace", "controlcenter.js"))

    def test_themes(self):
        """Every theme has its wallpaper, the same names everywhere, and `aiw undo` puts the old look back."""
        js = read("app", "shell", "claude@aiworkspace", "themes.js")
        ids = re.findall(r"\{id: '(\w+)'", js)
        self.assertEqual(ids[0], "own")
        for name in ids[1:]:
            self.assertTrue(os.path.exists(os.path.join(ROOT, "app", "assets", "wallpapers", f"{name}.jpg")), name)
        aiw = read("app", "aiw")
        self.assertIn(f"theme) [[ $value =~ ^({'|'.join(ids)})$ ]]", aiw)
        self.assertIn("remove_theme", aiw)
        self.assertIn('"$DATA/theme/previous"', read("app", "common.sh"))
        self.assertIn("'theme'", read("app", "shell", "claude@aiworkspace", "extension.js"))

    def test_lock_screen_runs_without_claude(self):
        """On the lock screen the person's Claude (microphone, shortcuts, D-Bus) is stopped; Ask Claude there knows nothing."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        with open(os.path.join(EXT, "metadata.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["session-modes"], ["user", "unlock-dialog"])
        self.assertIn("if (locked && this._enabled) this._stop();", ext)
        imports = re.findall(r"from '\./([\w.]+)'", read("app", "shell", "claude@aiworkspace", "lock.js"))
        self.assertEqual(imports, ["ai.js", "center.js", "lockask.js"])
        self.assertNotRegex(read("app", "shell", "claude@aiworkspace", "lock.js"), r"\bask\(")
        # what Claude gets there: the question, the time, the weather, what was asked just before. And nothing is sent by itself later
        card = read("app", "shell", "claude@aiworkspace", "lockask.js")
        self.assertEqual(re.findall(r"\bask\('(\w+)', \{(\w+), before: this\._before, now: [^\n]*\n\s+weather: ", card), [("locked", "question")])
        self.assertEqual(len(re.findall(r"\bask\(", card)), 1)
        after = ext[ext.index("_askAfterUnlock() {"):]
        after = after[:after.index("    _start() {")]
        self.assertIn("this._entry.set_text(text)", after)
        self.assertNotRegex(after, r"_submit|_send|_ask\(")

    def test_quick_preview(self):
        """Space in Files: the user's D-Bus service starts `aiw preview-service`; undo removes it."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        self.assertIn("preview-service", ext)
        aiw = read("app", "aiw")
        self.assertIn('exec gjs -m "$APP/preview/preview.js"', aiw)
        self.assertIn("dbus-1/services/org.gnome.NautilusPreviewer.service", aiw)
        self.assertIn("org.gnome.NautilusPreviewer2", read("app", "preview", "preview.js"))

    def test_hints_are_on_hover(self):
        """Owner's wish: a button that does it, a hint when the pointer is on it; no pop-up tips, no shortcuts to learn."""
        ext = os.path.join("app", "shell", "claude@aiworkspace")
        pages = read(ext, "taste.js").split("export const PAGES")[1].split("export const PRESETS")[0]
        rows = re.findall(r"^            \['(\w+)', '[^']*'(,?)", pages, re.M)
        self.assertGreater(len(rows), 40)
        self.assertEqual([key for key, more in rows if not more], [])
        self.assertNotRegex(read(ext, "extension.js"), r"\.tip\(")
        for name in ("center.js", "windows.js", "extension.js", "extras.js", "dictation.js", "dock.js"):
            self.assertRegex(read(ext, name), r"\bhint\(", name)

    def test_os_options(self):
        """What an OS needs works with Claude off (its buttons in them have their own settings); modes give everything back."""
        ext = os.path.join("app", "shell", "claude@aiworkspace")
        for name in ("modes.js", "daylight.js", "session.js"):  # these never ask Claude themselves
            self.assertNotRegex(read(ext, name), r"from './ai\.js'", name)
        for name, key in (("controls.js", "key: 'aisystem'"), ("controls.js", "key: 'aimodes'"), ("typing.js", "canAI('aiwriting')"),
                          ("floating.js", "canAI('aiwriting')"), ("shots.js", "canAI('aishots')"), ("widgets.js", "canAI('ainote')"),
                          ("session.js", "canAI('airestore')"), ("controlcenter.js", "canAI('aicontrol')"), ("askline.js", "canAI(this._key)")):
            self.assertIn(key, read(ext, name), name)
        for name, key in ((("shots", "editor.js"), "aishots"), (("home", "pc.js"), "aisystem"), (("home", "home.js"), "aimodes")):
            self.assertRegex(read("app", *name), rf"conf\.enabled (=|!)== 'on' (&&|\|\|) conf\.{key} (=|!)== 'on'")
        self.assertRegex(read("app", "home", "askline.js"), r"conf\.enabled !== 'on' \|\| conf\[key\] !== 'on'")
        for name, key in ((("home", "games.js"), "aigames"), (("home", "phone.js"), "aiphone"), (("home", "safety.js"), "aisystem"), (("files", "rename.js"), "ainames")):
            self.assertIn(f"new ClaudeLine({{key: '{key}'", read("app", *name))
        for name, key in (("captions.js", "aicaptions"), ("extension.js", "aifind")):
            self.assertIn(f"canAI('{key}')", read(ext, name))
        self.assertNotIn("gi://St", read(ext, "modes.js") + read(ext, "daylight.js"))  # AI Home uses them too
        modes = re.findall(r"\{id: '(\w+)', name", read(ext, "modes.js"))
        self.assertEqual(modes, ["work", "movie", "game", "sleep"])
        self.assertIn(f"^({'|'.join(modes)}|off)$", read("app", "aiw"))
        for undo in ("remove_daylight", "remove_mode"):
            self.assertIn(undo, read("app", "common.sh"))
            self.assertIn(undo, read("app", "aiw"))
        with subprocess.Popen([sys.executable, os.path.join(ROOT, "app", "system", "live.py")], stdout=subprocess.PIPE,
                              text=True) as p:
            now = json.loads(p.stdout.readline())
            p.kill()
        self.assertTrue(0 <= now["cpu"] <= 100)
        self.assertTrue(0 < now["memory"][0] < now["memory"][1])
        self.assertIn(str(os.getpid()), now["procs"])

    def test_storage(self):
        """Clearing touches only what it says: the trash and copies; links to other places and other files stay."""
        with tempfile.TemporaryDirectory() as home:
            def put(*path, size=2 * 1024 ** 2):
                p = os.path.join(home, *path)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "wb") as f:
                    f.write(b"x" * size)
                return p
            gone = [put(".local", "share", "Trash", "files", "a"), put(".cache", "thumbnails", "large", "b")]
            stays = [put("Documents", "letter"), put(".cache", "other-app", "c"), put("Precious", "d")]
            os.symlink(os.path.join(home, "Precious"), os.path.join(home, ".cache", "pip"))
            env = {"HOME": home, "PATH": os.environ["PATH"]}
            storage = [sys.executable, os.path.join(ROOT, "app", "system", "storage.py")]
            found = json.loads(subprocess.run(storage + ["--json"], env=env, capture_output=True, text=True, check=True).stdout)
            self.assertEqual({r["id"] for r in found["clean"]}, {"trash", "thumbnails"})
            self.assertEqual(subprocess.run(storage + ["clean", "everything"], env=env, capture_output=True).returncode, 1)
            for p in gone:
                self.assertTrue(os.path.exists(p))
            subprocess.run(storage + ["clean", "trash", "thumbnails", "tools"], env=env, check=True, capture_output=True)
            self.assertEqual([p for p in gone if os.path.exists(p)], [])
            self.assertEqual([p for p in stays if not os.path.exists(p)], [])

    def test_menu_search(self):
        """The menu finds files by name in the home folder (never hidden ones), every page of Settings, and units."""
        with tempfile.TemporaryDirectory() as home:
            for path in ("Documents/Trip plan 2026.odt", "Pictures/trip.png", ".hidden/trip.txt", "node_modules/trip.js", "Work/letter.txt"):
                os.makedirs(os.path.dirname(os.path.join(home, path)), exist_ok=True)
                with open(os.path.join(home, path), "w", encoding="utf-8") as f:
                    f.write("x")
            env = {"HOME": home, "PATH": "/nowhere"}
            def find(words):
                out = subprocess.run([sys.executable, os.path.join(ROOT, "app", "system", "find.py"), words], env=env,
                                     capture_output=True, text=True, check=True).stdout
                return [os.path.relpath(r["path"], home) for r in json.loads(out)]
            self.assertEqual(sorted(find("trip")), ["Documents/Trip plan 2026.odt", "Pictures/trip.png"])
            self.assertEqual(find("plan TRIP"), ["Documents/Trip plan 2026.odt"])
            self.assertEqual(find("t"), [])
        places = read("app", "shell", "claude@aiworkspace", "search.js").split("export const PLACES")[1].split("];")[0]
        home_js = read("app", "home", "home.js") + read("app", "home", "system.js")
        for page in re.findall(r"^    \['(\w+)', '", places, re.M):
            self.assertRegex(home_js, rf"(id: |\[|', )'{page}', ", page)

    def test_screen_keyboard(self):
        """The keyboard on the screen: every letter of both languages, a key's place on a real keyboard, spaces that fit."""
        source = read("app", "shell", "claude@aiworkspace", "keylayouts.js") + r"""
const all = l => LAYOUTS[l].rows.flat().concat(LAYOUTS[l].ends);
console.log(JSON.stringify({en: all('en').map(k => k[0]).join(''), fa: all('fa').map(k => k[0]).join(''), whole: [...all('en'), ...all('fa'), ...SIGNS.flat()].every(k => k.length === 3 && k[0] && k[1] && Number.isInteger(k[2])),
    c: all('en').find(k => k[0] === 'c')[2], v: all('en').find(k => k[0] === 'v')[2],
    language: ['us', 'gb+dvorak', 'ir', 'ir+pes_keypad', 'de', undefined].map(languageOf), start: ['', 'Hi. ', 'Hi', 'Hi.', 'a\n', 'v1.5 '].map(startsSentence),
    joined: [joined('I will', 'go now.'), joined('I will ', 'go'), joined('I will', ', then'), joined('می\u200c', 'روم')]}));"""
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(source)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertLessEqual(set("abcdefghijklmnopqrstuvwxyz0123456789,."), set(out["en"]))
        self.assertLessEqual(set("ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی۰۱۲۳۴۵۶۷۸۹،."), set(out["fa"]))
        self.assertTrue(out["whole"])
        self.assertEqual((out["c"], out["v"]), (46, 47))
        self.assertEqual(out["language"], ["en", "en", "fa", "fa", "", ""])
        self.assertEqual(out["start"], [True, True, False, False, True, False])
        self.assertEqual(out["joined"], [" go now. ", "go ", ", then ", "روم "])
        keys = read("app", "shell", "claude@aiworkspace", "screenkeys.js")
        for part in ("canAI('aikeys')", "_secret()", "toggleDictation()"):
            self.assertIn(part, keys)

    def test_find_what_i_want(self):
        """Nobody has to know a feature's name: plain words find it, and what is turned off is not offered."""
        source = read("app", "shell", "claude@aiworkspace", "search.js")
        part = source[source.index("export const FEATURES"):source.index("export function findSettings(")]
        code = part + """const on = new Proxy({}, {get: () => 'on'}), off = new Proxy({}, {get: () => 'off'});
const first = q => findFeatures(q, on)[0]?.title ?? '';
console.log(JSON.stringify({got: ['rename', 'send photo to my phone', 'my pc is slow', 'subtitles', 'disk is full', 'how to split screen', 'firefox', 'fi', 'trip plan'].map(first),
    off: findFeatures('rename', off).length, features: FEATURES.map(([run, setting]) => [run, setting])}));"""
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out["got"], ["Rename many files at once", "Send files to a phone or PC", "Why is my PC slow?", "Live captions", "Free some space",
                                      "Windows side by side", "", "", ""])
        self.assertEqual(out["off"], 0)
        ext, taste = read("app", "shell", "claude@aiworkspace", "extension.js"), read("app", "shell", "claude@aiworkspace", "taste.js")
        for run, setting in out["features"]:
            if isinstance(run, str) and not run.startswith("mode-"):
                self.assertRegex(ext, rf"\n            {run}: \(\) =>", run)
            if setting:
                self.assertRegex(taste, rf"\b{setting}: '", setting)

    def test_snippets(self):
        source = re.sub(r"^import .*$|^export const SNIPPETS.*$", "", read("app", "shell", "claude@aiworkspace", "snippetlist.js"), flags=re.M)
        code = source + """const now = {format: f => (f === '%H:%M' ? '09:30' : '2026-12-25')}, list = [{key: ';ad', text: 'Azadi 12'}, {key: 'سلام۱', text: 'با سلام {date} {time}'}];
console.log(JSON.stringify(['x ;ad ', ';ad\\n', 'x;ad ', ';ad', 'خب سلام۱ ', ''].map(b => expand(b, list, now)).concat(goodKey('a'), goodKey('a b'), goodKey(';ad'))));"""
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out, [{"length": 4, "text": "Azadi 12 "}, {"length": 4, "text": "Azadi 12\n"}, None, None,
                               {"length": 6, "text": "با سلام 2026-12-25 09:30 "}, None, False, False, True])

    def test_words_in_a_picture(self):
        """In a Persian line the surer reading stays; English lines are left alone."""
        sys.path.insert(0, os.path.join(APP, "system"))
        try:
            import ocr
        finally:
            sys.path.pop(0)
        row = "5\t1\t1\t1\t{}\t1\t{}\t0\t50\t20\t{}\t{}".format
        both = ocr.words("\n".join(["head", row(1, 200, 90, "قیمت"), row(1, 140, 60, "gal"), row(1, 80, 90, "كالا,"), row(2, 0, 90, "Hello")]))
        persian = ocr.words("\n".join(["head", row(1, 200, 90, "قیمت"), row(1, 140, 48, "این"), row(1, 80, 90, "کالا"), row(3, 0, 95, "۲۳۴")]))
        self.assertEqual(ocr.together(both, persian), "قیمت این کالا،\nHello")

    def test_persian_calendar(self):
        code = """import {isOff, monthOf, moon, occasions, persian} from './persian.mjs';
const day = (y, m, d) => new Date(y, m - 1, d, 12);
const off = {};
for (let i = 0; i < 365; i++) {
    const date = new Date(2026, 2, 21 + i, 12);
    if (occasions(date).some(o => o.off)) off[persian(date)[1]] = (off[persian(date)[1]] ?? 0) + 1;
}
console.log(JSON.stringify({ashura: [day(2026, 6, 25), day(2025, 7, 6), day(2024, 7, 16)].map(d => moon(d).slice(1, 3).join('/')),
    fitr: [day(2026, 3, 21), day(2025, 3, 31), day(2024, 4, 10)].map(d => moon(d).slice(1, 3).join('/')), off,
    lengths: [0, 1, 2, 3, -9].map(by => monthOf(day(2026, 12, 25), by)).map(m => [m.year, m.month, m.days.length]), friday: isOff(day(2026, 12, 25)), monday: isOff(day(2026, 12, 28))}));"""
        with tempfile.TemporaryDirectory() as d:
            shutil.copy(os.path.join(EXT, "persian.js"), os.path.join(d, "persian.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            for zone in ("Asia/Tehran", "UTC"):
                out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True, env=dict(os.environ, TZ=zone)).stdout)
                self.assertEqual(out["ashura"], ["1/10"] * 3)
                self.assertEqual(out["fitr"], ["10/1"] * 3)
                self.assertEqual((out["off"]["5"], out["off"]["12"]), (4, 4))  # as in the official calendar of 1405
                self.assertFalse({"2", "7", "9"} & set(out["off"]))
                self.assertEqual(out["lengths"], [[1405, 10, 30], [1405, 11, 30], [1405, 12, 29], [1406, 1, 31], [1405, 1, 31]])
                self.assertEqual((out["friday"], out["monday"]), (True, False))

    def test_plans_from_words(self):
        code = """import {read, isOn, tick} from './planlist.mjs';
const now = new Date(2026, 11, 25, 20, 0), r = w => {
    const p = read(w, now);
    return [p.text, p.day, p.time, p.repeat];
};
const rent = {text: 'Rent', day: '2026-12-22', repeat: 'month'};
console.log(JSON.stringify({all: ['Dentist tomorrow 16:30', 'milk', 'Gym every monday 19:00', 'ارسال سفارش شنبه', 'جلسه فردا ساعت ۱۰:۳۰'].map(r),
    month: [new Date(2027, 0, 21, 12), new Date(2027, 0, 22, 12)].map(d => isOn(rent, d))}));"""
        with tempfile.TemporaryDirectory() as d:
            for name in ("planlist", "persian"):
                with open(os.path.join(EXT, f"{name}.js"), encoding="utf-8") as f, open(os.path.join(d, f"{name}.mjs"), "w", encoding="utf-8") as g:
                    g.write(f.read().replace("./persian.js", "./persian.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True, env=dict(os.environ, TZ="Asia/Tehran")).stdout)
        self.assertEqual(out["all"], [["Dentist", "2026-12-26", "16:30", ""], ["milk", "", "", ""], ["Gym", "2026-12-28", "19:00", "week"],
                                      ["ارسال سفارش", "2026-12-26", "", ""], ["جلسه", "2026-12-26", "10:30", ""]])
        self.assertEqual(out["month"], [True, False])  # the first of the Persian month: 1 Dey, then 1 Bahman

    def test_lines_drawn_with_the_mouse(self):
        code = """import {readStroke, shaken} from './strokes.mjs';
const line = (...p) => p.flatMap(([x, y], i) => i ? Array.from({length: 10}, (_, k) => [p[i - 1][0] + (x - p[i - 1][0]) * (k + 1) / 10, p[i - 1][1] + (y - p[i - 1][1]) * (k + 1) / 10]) : [[x, y]]);
console.log(JSON.stringify([line([300, 100], [100, 110]), line([100, 100], [100, 300], [300, 300]), line([100, 100], [100, 300], [105, 120]), [[5, 5], [9, 7]]].map(p => readStroke(p))));"""
        with tempfile.TemporaryDirectory() as d:
            shutil.copy(os.path.join(EXT, "strokes.js"), os.path.join(d, "strokes.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out, ["left", "down right", "down up", ""])

    def test_every_picture_button_has_a_hint(self):
        """the owner's rule: a button with only a sign on it says what it does while the pointer is on it"""
        silent = []
        for name in sorted(os.listdir(EXT)):
            if not name.endswith(".js"):
                continue
            with open(os.path.join(EXT, name), encoding="utf-8") as f:
                text = f.read()
            for m in re.finditer(r"([\w.]+) = new St\.Button\(\{[^;]*?child: new St\.Icon\(", text):
                if not re.search(r"hint\(" + re.escape(m[1]) + r"\b", text):
                    silent.append(f"{name}: {m[1]}")
        for folder in ("home", "files", "shots", "preview"):
            for name in sorted(os.listdir(os.path.join(APP, folder))):
                if name.endswith(".js"):
                    with open(os.path.join(APP, folder, name), encoding="utf-8") as f:
                        text = f.read()
                    for m in re.finditer(r"new Gtk\.(?:Toggle)?Button\(\{icon_name", text):
                        if "tooltip" not in text[m.start():m.start() + 500]:
                            silent.append(f"{folder}/{name}: {text[m.start():m.start() + 60]}")
        self.assertEqual(silent, [])

    def test_licence_goes_with_the_app(self):
        with open(os.path.join(APP, "LICENSE"), encoding="utf-8") as mine, open(os.path.join(APP, "..", "LICENSE"), encoding="utf-8") as root:
            text = mine.read()
            self.assertEqual(text, root.read())
        self.assertIn("GNU GENERAL PUBLIC LICENSE\n                       Version 3", text)

    def test_guest_browser(self):
        code = """import {guestBrowser} from './guestweb.mjs';
const g = (c, id) => guestBrowser(c, id, '/home/a', '/home/a/.cache');
console.log(JSON.stringify([g('firefox %u', 'firefox.desktop'), g('/usr/bin/flatpak run --branch=stable com.brave.Browser @@u %U @@', 'com.brave.Browser.desktop'),
    g('env X=1 /snap/bin/firefox %u', 'firefox_firefox.desktop'), g('epiphany %U', 'org.gnome.Epiphany.desktop')]));"""
        with tempfile.TemporaryDirectory() as d:
            shutil.copy(os.path.join(EXT, "guestweb.js"), os.path.join(d, "guestweb.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out[0]["argv"], ["firefox", "--new-instance", "--profile", "/home/a/.cache/4lii-guest"])
        self.assertEqual(out[1]["folder"], "/home/a/.var/app/com.brave.Browser/cache/4lii-guest")
        self.assertNotIn("@@", " ".join(out[1]["argv"]))
        self.assertEqual(out[2]["folder"], "/home/a/snap/firefox/common/4lii-guest")
        self.assertIsNone(out[3])

    def test_locked_folder_leaves_no_traces(self):
        sys.path.insert(0, os.path.join(APP, "system"))
        try:
            import vault
            text = ('<xbel>\n  <bookmark href="file:///home/a/Locked/x.pdf" added="1">\n    <info/>\n  </bookmark>\n'
                    '  <bookmark href="file:///home/a/Locked%20not/y.pdf" added="1">\n    <info/>\n  </bookmark>\n</xbel>')
            left = vault.forget(text, "file:///home/a/Locked")
            self.assertNotIn("x.pdf", left)
            self.assertIn("y.pdf", left)
        finally:
            sys.path.pop(0)

    def test_background_sounds(self):
        sys.path.insert(0, os.path.join(APP, "system"))
        try:
            import sounds
        finally:
            sys.path.pop(0)
        for name in sounds.SOUNDS:
            made = sounds.make(name)
            self.assertEqual(len(made), sounds.LONG * sounds.RATE, name)
            self.assertGreater(max(made), 5000, name)
            self.assertLess(abs(made[0] - made[-1]), 9000, name)  # no click where it starts again

    def test_internet(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "bin"))
            state = os.path.join(d, "nm.json")
            with open(state, "w", encoding="utf-8") as f:
                json.dump({"ipv4.dns": "", "ipv4.ignore-auto-dns": "no", "ipv6.dns": "", "ipv6.ignore-auto-dns": "no", "connection.metered": "unknown", "log": []}, f)
            for name, code in (("nmcli", f"""import json, sys
a = sys.argv[1:]
s = json.load(open({state!r}))
if "--active" in a:
    print("v1:vpn:tun0:My VPN\\nu1:802-11-wireless:wlan0:Home\\\\: 5G")
elif a[:1] == ["-g"] and "connection" in a:
    print("\\n".join(s[k] for k in a[1].split(",")))
elif a[:2] == ["connection", "modify"]:
    assert a[2] == "u1"
    s.update(zip(a[3::2], a[4::2]))
elif a[:2] == ["device", "reapply"]:
    s["log"].append(a[2])
json.dump(s, open({state!r}, "w"))
"""), ("systemctl", "")):
                path = os.path.join(d, "bin", name)
                with open(path, "w", encoding="utf-8") as f:
                    f.write("#!/usr/bin/env python3\n" + code)
                os.chmod(path, 0o755)
            env = dict(os.environ, PATH=os.path.join(d, "bin") + ":" + os.environ["PATH"], XDG_DATA_HOME=d)

            def net(*args):
                return json.loads(subprocess.run([sys.executable, os.path.join(APP, "system", "net.py"), *args], capture_output=True, text=True, check=True, env=env).stdout)

            def saved():
                with open(state, encoding="utf-8") as f:
                    return json.load(f)
            self.assertEqual(net("state")["network"], "Home: 5G")  # the real network, not the VPN on top of it
            self.assertEqual(net("dns", "shecan")["dns"], "shecan")
            self.assertEqual((saved()["ipv4.dns"], saved()["ipv6.ignore-auto-dns"]), ("178.22.122.100 185.51.200.2", "yes"))
            net("dns", "quad9")
            self.assertEqual(net("dns", "auto")["dns"], "auto")
            self.assertEqual((saved()["ipv4.dns"], saved()["ipv4.ignore-auto-dns"]), ("", "no"))
            self.assertIn("error", net("dns", "1.1.1.999; reboot"))
            self.assertTrue(net("low", "on")["low"])
            self.assertEqual(saved()["connection.metered"], "yes")
            self.assertFalse(net("low", "off")["low"])
            self.assertEqual(saved()["connection.metered"], "unknown")
            self.assertEqual(set(saved()["log"]), {"wlan0"})
            shutil.copy(os.path.join(EXT, "netdays.js"), os.path.join(d, "n.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write("""import {added, period, used} from './n.mjs';
const limit = {gb: 50, days: 30, from: '2026-11-20'};
console.log(JSON.stringify([period(limit, '2026-12-19'), period(limit, '2026-12-20'), period({}, '2026-12-25').from,
    used({days: {'2026-12-19': [9, 9], '2026-12-20': [1, 2], '2026-12-21': [3, 4]}}, '2026-12-20'),
    added({a: [100, 10]}, {a: [150, 20], b: [7, 7]}), added({a: [100, 10]}, {a: [30, 5]}), added(null, {a: [5, 5]})]));""")
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
            self.assertEqual(out, [{"from": "2026-11-20", "left": 1}, {"from": "2026-12-20", "left": 30}, "2026-11-26", 10, [50, 10], [30, 5], [0, 0]])

    def test_tidy(self):
        with tempfile.TemporaryDirectory() as d:
            down = os.path.join(d, "Downloads")
            for path, data in (("Downloads/a.jpg", b"x"), ("Downloads/film.mkv.part", b"x"), ("Downloads/new.pdf", b"x"), ("Downloads/book.pdf", b"b" * 200000), ("Downloads/odd.xyz", b"x"),
                               ("Downloads/pack.tar.gz", b"x"), ("Pictures/a.jpg", b"other"), ("Documents/my book.pdf", b"b" * 200000), ("Documents/near.pdf", b"b" * 199999 + b"c"),
                               ("Documents/code/.git/x", b"x"), ("Documents/code/book.pdf", b"b" * 200000)):
                os.makedirs(os.path.dirname(os.path.join(d, path)), exist_ok=True)
                with open(os.path.join(d, path), "wb") as f:
                    f.write(data)
            env = dict(os.environ, HOME=d, XDG_DATA_HOME=os.path.join(d, "data"), XDG_CONFIG_HOME=os.path.join(d, "conf"))
            # a file's change time can't be set back: the clock goes on instead
            code = "import sys, time; sys.path.insert(0, sys.argv[1]); import tidy; now = time.time; tidy.time.time = lambda: now() + 3600; sys.argv = sys.argv[1:]; tidy.main()"

            def tidy(what, give=None):
                return json.loads(subprocess.run([sys.executable, "-c", code, os.path.join(APP, "files"), what], input=json.dumps(give), capture_output=True, text=True, check=True, env=env).stdout)
            found = {f["name"]: os.path.relpath(f["to"], d) for f in tidy("downloads")}
            self.assertEqual(found, {"a.jpg": "Pictures", "book.pdf": "Documents", "new.pdf": "Documents", "pack.tar.gz": "Downloads/Archives"})
            twice = tidy("twice")
            self.assertEqual([[os.path.relpath(p, d) for p in g["paths"]] for g in twice["groups"]], [["Documents/my book.pdf", "Downloads/book.pdf"]])
            self.assertEqual(twice["waste"], 200000)
            self.assertEqual(tidy("move", tidy("downloads")), {"moved": 4, "errors": []})
            self.assertEqual(sorted(os.listdir(os.path.join(d, "Pictures"))), ["a (2).jpg", "a.jpg"])
            self.assertEqual(sorted(os.listdir(down)), ["Archives", "film.mkv.part", "odd.xyz"])
            self.assertEqual(tidy("undo")["moved"], 4)
            self.assertIn("book.pdf", os.listdir(down))
            self.assertEqual(tidy("move", [{"path": "/etc/hostname", "to": d}])["moved"], 0)

    def test_photo_words(self):
        sys.path.insert(0, os.path.join(APP, "files"))
        try:
            import photos
        finally:
            sys.path.pop(0)
        vocab = {w: i for i, w in enumerate(["[UNK]", "[CLS]", "[SEP]", "گر", "##به", "موج", "##سواری", "a", "dog", "."])}
        self.assertEqual(photos.pieces("گربه", vocab), [1, 3, 4, 2])
        self.assertEqual(photos.pieces("موج\u200cسواری", vocab), [1, 5, 6, 2])  # the half space joins, as in the model's own way
        self.assertEqual(photos.pieces("a dog. xx", vocab), [1, 7, 8, 9, 0, 2])
        for name, (url, want, _size) in photos.FILES.items():
            self.assertRegex(want, "^[0-9a-f]{64}$", name)
            self.assertTrue(url.startswith(("https://huggingface.co/", "https://files.pythonhosted.org/")))

    def test_camera_watch(self):
        sys.path.insert(0, os.path.join(APP, "system"))
        try:
            import sensors
        finally:
            sys.path.pop(0)
        node, link, client = (f"PipeWire:Interface:{k}" for k in ("Node", "Link", "Client"))
        dump = [{"id": 1, "type": node, "info": {"props": {"media.class": "Video/Source", "device.api": "v4l2"}}},
                {"id": 2, "type": node, "info": {"props": {"media.class": "Stream/Input/Video", "client.id": 9}}}, {"id": 9, "type": client, "info": {"props": {"application.process.binary": "firefox"}}},
                {"id": 3, "type": node, "info": {"props": {"media.class": "Video/Source", "node.name": "gnome-shell"}}}, {"id": 4, "type": node, "info": {"props": {"node.name": "obs"}}},
                {"id": 5, "type": link, "info": {"output-node-id": 1, "input-node-id": 2}}, {"id": 6, "type": link, "info": {"output-node-id": 3, "input-node-id": 4}}]
        self.assertEqual(sensors.through_pipewire(dump), {"firefox"})  # a shared screen is no camera
        with tempfile.NamedTemporaryFile() as f:
            self.assertIn(os.getpid(), sensors.holders([f.name]).values())

    def test_rename_many(self):
        # no screen in renamer.js, so Node can run it too (the machine that publishes has no GNOME)
        code = """import {newNames, trouble} from './renamer.mjs';
const names = ['IMG_0001.JPG', 'my_trip.tar.gz', 'notes', '.profile'];
console.log(JSON.stringify([newNames(names, {find: 'IMG_', put: 'Shiraz ', number: 'end', from: 1}), newNames(names, {number: 'only', from: 9}),
    newNames(names, {spaces: true, letters: 'title', before: 'A '}), trouble(['a', 'a']) !== '', trouble(['a/b']) !== '', trouble(['a'], ['a']) !== '',
    trouble(['']) !== '', trouble(['a', 'b'], ['c'])]));"""
        with tempfile.TemporaryDirectory() as d:
            shutil.copy(os.path.join(ROOT, "app", "files", "renamer.js"), os.path.join(d, "renamer.mjs"))
            with open(os.path.join(d, "t.mjs"), "w", encoding="utf-8") as f:
                f.write(code)
            out = json.loads(subprocess.run(["node", os.path.join(d, "t.mjs")], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out[0][:3], ["Shiraz 0001 01.JPG", "my_trip 02.tar.gz", "notes 03"])
        self.assertEqual(out[1][:3], ["09.JPG", "10.tar.gz", "11"])
        self.assertEqual(out[2][1], "A My Trip.tar.gz")
        self.assertEqual(out[3:], [True, True, True, True, ""])

    def test_web_apps(self):
        """A website becomes an app of this user; only web addresses, and nothing of the address gets into a command."""
        sys.path.insert(0, os.path.join(ROOT, "app", "system"))
        import webapps
        self.assertEqual(webapps.address("wikipedia.org"), "https://wikipedia.org/")
        for bad in ("file:///etc/passwd", "javascript:alert(1)", "https://", "a b", "https://x.org\\nExec=evil", "-x"):
            self.assertIn(webapps.address(bad) or "", ("", "https://x.org/"), bad)
        for text in ("https://x.org/$(id)`id`\"'?q=\"; rm", "http://x.org/a b"):
            self.assertNotRegex(webapps.address(text) or "", r"[`\" \n\\\\]")
        with tempfile.TemporaryDirectory() as home:
            site = os.path.join(home, "site")
            os.makedirs(site)
            shutil.copy(os.path.join(ROOT, "docs", "img", "ocean.webp"), site)
            with open(os.path.join(site, "index.html"), "w", encoding="utf-8") as f:
                f.write("<title>News | Everything</title>")
            with subprocess.Popen([sys.executable, "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", site],
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={**os.environ, "PYTHONUNBUFFERED": "1"}) as server:
                port = re.search(rb"port (\d+)", server.stdout.readline()).group(1).decode()
                env = {"HOME": home, "PATH": os.environ["PATH"], "no_proxy": "*"}
                def run(*args):
                    return json.loads(subprocess.run([sys.executable, os.path.join(ROOT, "app", "system", "webapps.py"), *args], env=env,
                                                     capture_output=True, text=True, check=False).stdout)
                made = run("add", f"http://localhost:{port}/")
                server.kill()
            self.assertEqual(made["name"], "News")
            self.assertEqual([a["id"] for a in run("list")], [made["id"]])
            self.assertIn("error", run("add", "file:///etc"))
            self.assertIn("error", run("remove", "../../x"))
            run("remove", made["id"])
            self.assertEqual(run("list"), [])

    def test_games(self):
        """The numbers on a game and the frame limit; a game's processes stand still and go on, and only those."""
        with tempfile.TemporaryDirectory() as home:
            env = {"HOME": home, "PATH": os.environ["PATH"]}
            conf, hud = os.path.join(home, ".config", "aiworkspace", "settings"), os.path.join(home, ".config", "MangoHud", "MangoHud.conf")
            os.makedirs(os.path.dirname(conf))
            os.makedirs(os.path.dirname(hud))
            def write(path, text):
                with open(path, "w", encoding="utf-8") as f:
                    f.write(text)
            def games(*args):
                return json.loads(subprocess.run([sys.executable, "-I", os.path.join(ROOT, "app", "system", "games.py"), *args], env=env,
                                                 capture_output=True, text=True, check=False).stdout)
            def text():
                with open(hud, encoding="utf-8") as f:
                    return f.read()
            write(hud, "my_own=1\n")
            write(conf, "fpslimit=60\nfpsshow=off\n")
            games("hud")
            self.assertIn("fps_limit=60\nno_display", text())
            write(conf, "fpslimit=0\nfpsshow=on\n")
            games("hud")
            self.assertIn("gpu_temp", text())
            write(conf, "fpslimit=0\nfpsshow=off\n")
            games("hud")
            self.assertEqual(text(), "my_own=1\n")

            state = lambda p: read("/proc", str(p.pid), "stat").rsplit(")", 1)[1].split()[0]
            sleeper = [sys.executable, "-c", "import time; time.sleep(60)"]
            with subprocess.Popen(sleeper, env={**env, "SteamGameId": "480"}) as game, \
                    subprocess.Popen(sleeper, env={**env, "SteamGameId": "480"}) as helper, subprocess.Popen(sleeper, env=env) as other:
                try:
                    time.sleep(0.5)
                    self.assertEqual(sorted(games("pause", str(game.pid))["pids"]), sorted([game.pid, helper.pid]))
                    time.sleep(0.2)
                    self.assertEqual([state(game), state(helper)], ["T", "T"])
                    self.assertNotEqual(state(other), "T")
                    self.assertEqual(len(games("paused")["pids"]), 2)
                    games("continue")
                    self.assertNotEqual(state(game), "T")
                    self.assertEqual(games("paused")["pids"], [])
                    self.assertIn("error", games("pause", "1"))
                finally:
                    for p in (game, helper, other):
                        p.kill()

    def test_cloud_files(self):
        """Only safe addresses, passwords never in a command or in plain words, and a release that is checked."""
        sys.path.insert(0, os.path.join(ROOT, "app", "system"))
        import cloud
        source = read("app", "system", "cloud.py")
        self.assertIn('rclone("obscure", "-", data=password)', source)
        self.assertRegex(cloud.SHA256, r"^[0-9a-f]{64}$")
        self.assertEqual(cloud.unit("Google Drive 2"), "aiw-cloud-google-drive-2.service")
        with tempfile.TemporaryDirectory() as home:
            cloud.setup, cloud.CONF, cloud.DATA = lambda: "", os.path.join(home, "rclone.conf"), home
            cloud.rclone = lambda *a, **k: (0, "hidden", "")
            for address in ("http://example.org", "ftp://example.org", "https://a b.org", "https://"):
                self.assertIn("error", cloud.add("webdav", {"user": "a", "password": "b", "address": address}), address)
            self.assertIn("error", cloud.add("webdav", {"user": "a\nb = c", "password": "b", "address": "https://example.org"}))
            self.assertEqual(cloud.listed(), [])

    def test_captions_cut_at_pauses(self):
        sys.path.insert(0, os.path.join(ROOT, "app", "assistant"))
        import captions
        loud, quiet = struct.pack("<1600h", *([3000, -3000] * 800)), bytes(3200)
        chunks = [quiet] * 5 + [loud] * 10 + [quiet] * 6 + [loud] * 2 + [quiet] * 6 + [loud] * 70
        feed = iter(chunks)
        lengths = [len(p) // 3200 for p in captions.pieces(lambda _n: next(feed, b""))]
        self.assertEqual(lengths, [14, 60, 10])
        source = read("app", "assistant", "captions.py")
        self.assertIn("@DEFAULT_MONITOR@", source)  # what the PC plays, never the microphone

    def test_emoji(self):
        with open(os.path.join(ROOT, "app", "assets", "emoji.json"), encoding="utf-8") as f:
            groups = json.load(f)
        self.assertEqual(len(groups), 9)
        words = {e: w for _, items in groups for e, w in items}
        self.assertGreater(len(words), 1800)
        self.assertIn("خنده", words["😀"])
        self.assertIn("grinning", words["😀"])

    def test_floating_buttons(self):
        """Owner's wish: buttons that come where they are needed; no shortcuts on the screen; never at a password."""
        ext = os.path.join("app", "shell", "claude@aiworkspace")
        for text in (read(ext, "taste.js"), read("app", "home", "home.js")):
            self.assertNotRegex(text, r"Windows ?\+ ?(Z|V|H|\.|Shift)")
        purposes = re.search(r"PURPOSES = new Set\(\[([\d, ]+)\]", read(ext, "floating.js")).group(1)
        self.assertFalse({2, 3, 4, 5, 6, 8, 9, 10} & {int(p) for p in purposes.split(",")})

    def test_one_colour(self):
        """Every colour comes from the theme (colours.js): no rainbow, no moving light, no colour of Claude's own."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        colours = read("app", "shell", "claude@aiworkspace", "colours.js")
        for old in ("RAINBOW", "PALETTE", "COLORS", "Light.", "rainbowmotion", "rainbowaccent"):
            self.assertNotIn(old, ext)
        self.assertIn("if (!actor.has_allocation()) return;", ext)  # a menu that lays itself out again keeps its edge
        self.assertIn("accentOf(findTheme(this.conf.theme)", ext)
        self.assertNotIn("gi://St", colours)
        # a repeating "later" asks GNOME for a new frame all the time: a whole processor core while a menu was open
        for f in os.listdir(os.path.join(ROOT, "app", "shell", "claude@aiworkspace")):
            if f.endswith(".js"):
                for later in re.findall(r"get_laters\(\)\.add\(.*?\n        \}\);", read("app", "shell", "claude@aiworkspace", f), re.S):
                    self.assertNotIn("SOURCE_CONTINUE", later, f)
        self.assertIn("if (look === this._look) return;", ext)  # a glow that stands still is not drawn again
        for name in re.findall(r"svg\.replace\('(#\w+)'|\.replace\('(#\w+)', mix", colours):
            self.assertIn(name[0] or name[1], read("app", "assets", "ai-workspace.svg"))
        # `aiw undo` gives the icons and the apps their own look back
        self.assertIn("remove_colours", read("app", "aiw"))
        self.assertIn("AI Workspace colours", read("app", "aiw"))
        self.assertIn("'/* AI Workspace colours */'", ext)

    def test_push_to_talk(self):
        """Hold the Windows key and talk, let go and Claude answers; a shortcut like Windows+E puts it away."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        self.assertIn("this._send({type: 'listen', hold})", ext)
        self.assertIn("this._send({type: 'stop'});", ext[ext.index("    _windowsKey() {"):])
        self.assertIn("_cancelPush()", ext)
        self.assertIn('"hold": (None, 60, 60)', read("app", "assistant", "assistant.py"))

    def test_shortcuts_have_their_keys(self):
        """Every Windows+… shortcut the desktop adds has its key in the extension's settings schema."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        schema = read("app", "shell", "claude@aiworkspace", "schemas", "org.gnome.shell.extensions.aiworkspace.gschema.xml")
        names = set(re.findall(r"addKeybinding\('([\w-]+)'", ext))
        self.assertEqual(names, {"clipboard-history", "ask-area", "voice-typing", "snap-window", "emoji-picker"})
        for name in names:
            self.assertIn(f'<key name="{name}" type="as">', schema)
            self.assertIn(f"removeKeybinding('{name}')", ext)
        # Windows+H was GNOME's minimize: given back when voice typing is off and by `aiw undo`
        self.assertIn("super-h-was-minimize", ext)
        self.assertIn("super-h-was-minimize", read("app", "common.sh"))

    def test_voice_comes_from_github(self):
        common = read("app", "common.sh")
        self.assertIn("https://github.com/k2-fsa/sherpa-onnx/releases/download", common)
        self.assertRegex(common, r"SHERPA_VERSION='v\d+\.\d+\.\d+'")


class ScreenAndDocuments(unittest.TestCase):
    """Reading aloud, a folder of documents, and the screen memory: each works on this PC."""

    def setUp(self):
        for folder in ("assistant", "system"):
            sys.path.insert(0, os.path.join(ROOT, "app", folder))

    def test_read_aloud_pieces(self):
        import say
        self.assertEqual(say.parts("سلام دنیا. خوبی؟\nVersion 3.5 is out!"), ["سلام دنیا. خوبی؟", "Version 3.5 is out!"])
        long = say.parts("one two three, " * 200)
        self.assertTrue(all(len(p) <= 600 for p in long))
        self.assertEqual(" ".join(long).split().count("three,"), 200)  # nothing is left out
        self.assertEqual(say.parts(" \n ... \n"), [])

    def test_folder_of_documents(self):
        import folder
        with tempfile.TemporaryDirectory() as d:
            folder.DATA = os.path.join(d, "kept")
            place = os.path.join(d, "Papers")
            os.makedirs(os.path.join(place, ".hidden"))
            for name, text in (("lease.txt", "The notice period is three months."), ("food.md", "Pancakes: flour, milk, eggs."),
                               ("یادداشت.txt", "مهلت پروژه پانزدهم دی است."), ("empty.txt", ""), (os.path.join(".hidden", "x.txt"), "notice secret")):
                with open(os.path.join(place, name), "w", encoding="utf-8") as f:
                    f.write(text)
            files, empty, more = folder.index(place, None)
            self.assertEqual((sorted(files), empty, more), (["food.md", "lease.txt", "یادداشت.txt"], ["empty.txt"], False))
            self.assertEqual(folder.best(files, ["notice periods?"])[0][0], "lease.txt")
            self.assertEqual(folder.best(files, ["مهلت پروژه‌ها"])[0][0], "یادداشت.txt")
            os.unlink(os.path.join(place, "lease.txt"))
            self.assertNotIn("lease.txt", folder.index(place, None)[0])  # what is gone is not answered from
            self.assertEqual([os.stat(e.path).st_mode & 0o777 for e in os.scandir(folder.DATA)], [0o600])

    def test_screen_memory(self):
        import recall
        with tempfile.TemporaryDirectory() as d:
            recall.HOME, small = os.path.join(d, "recall"), recall.small
            recall.small = lambda _path, out: open(out, "w").close()
            try:
                def seen(title, words):
                    path = os.path.join(d, "p.png")
                    open(path, "w").close()
                    recall.add({"app": "Firefox", "title": title, "path": path}, read=lambda _p: words)
                    self.assertFalse(os.path.exists(path))  # the big picture never stays
                seen("Tea", "oolong tea shops in Tehran")
                seen("Tea", "oolong tea shops in Tehran today")   # the same page a moment later: one entry
                seen("خبر", "کتاب‌های تازه")
                self.assertEqual([f["title"] for f in recall.find("oolong")], ["Tea"])
                self.assertEqual([f["title"] for f in recall.find("كتاب")], ["خبر"])
                self.assertEqual(recall.find('"; drop'), [])
                self.assertEqual(os.stat(recall.HOME).st_mode & 0o777, 0o700)
                recall.drop(recall.database(), "1")
                self.assertEqual((recall.find("oolong"), os.listdir(recall.HOME)), ([], ["words.db"]))
                with open(os.path.join(recall.HOME, "words.db"), "rb") as f:
                    self.assertNotIn(b"oolong", f.read())
            finally:
                recall.small = small
        ext = read("app", "shell", "claude@aiworkspace", "claudetools.js")
        self.assertIn("recall: 'off'", read("app", "shell", "claude@aiworkspace", "taste.js"))
        for word in ("incognito", "private brows", "password", "keepass"):
            self.assertIn(word, ext)
        self.assertNotIn("ask(", ext[ext.index("export class Recall"):])  # never sent to Claude
        self.assertIn("'recall')}/**)", read("app", "assistant", "assistant.py"))


if __name__ == "__main__":
    unittest.main()
