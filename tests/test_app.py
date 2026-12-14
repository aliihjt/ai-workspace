"""The Zorin OS app's files fit together (the scripts themselves run in CI on Ubuntu 24.04)."""
import json
import os
import re
import subprocess
import unittest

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
        commands = set(re.findall(r"^    ([a-z-]+)\)$", aiw, re.M))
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


def read_abs(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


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
                     ("app", "shell", "claude@aiworkspace", "prefs.js"), ("app", "aiw"), ("app", "setup.sh")):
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
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        # 4lii's Taste is a settings window (with the Settings apps), not a tile in the top-right menu
        self.assertIn("export default class TastePreferences extends ExtensionPreferences", prefs)
        self.assertNotIn("quickSettings.addExternalIndicator", ext)
        self.assertIn("from './taste.js'", ext)
        self.assertIn("from './taste.js'", prefs)
        for method in ("Set", "Action", "Flags"):
            self.assertIn(f'<method name="{method}">', ext)
            self.assertIn(f"'{method}'", prefs)
        launcher = read("app", "setup.sh")
        self.assertIn("aiworkspace-taste.desktop", launcher)
        self.assertIn("CATEGORIES='Settings;", launcher)
        keys = re.search(r"const DEFAULTS = \{(.*?)\};", js, re.S).group(1)
        names = set(re.findall(r"(\w+): '", keys))
        self.assertEqual(names, {"enabled", "hold", "wake", "speak", "screen", "glow", "autolisten", "selection",
                                 "memory", "access", "aiindicator", "files", "history", "search",
                                 "holdtime", "voice", "answers", "hearing", "hearlang",
                                 "rainbowmenus", "rainbowwork", "rainbowmotion", "rainbowaccent", "rainbowapps",
                                 "macbar", "smartmenu", "maclook", "macdock", "wakeword", "wakesense",
                                 "maccc", "clipboard", "dictation"})
        for name in names:
            self.assertIn(name, aiw)
        # every setting has a row in the window (the Claude switch is the header)
        pages = js[js.index("export const PAGES"):js.index("const PRESET_KEYS")]
        self.assertEqual(set(re.findall(r"\['(\w+)', '", pages)) | {"enabled"}, names)
        for name in ("enabled", "speak", "wake", "screen", "voice", "answers", "selection", "memory", "access",
                     "hearing", "hearlang", "wakeword", "wakesense"):
            self.assertIn(f'"{name}"', py)
        self.assertIn("'aiworkspace', 'settings'", js)
        self.assertIn('"aiworkspace", "settings"', py)
        self.assertIn('aiworkspace/settings"', read("app", "common.sh"))

    def test_shortcuts_have_their_keys(self):
        """Every Windows+… shortcut the desktop adds has its key in the extension's settings schema."""
        ext = read("app", "shell", "claude@aiworkspace", "extension.js")
        schema = read("app", "shell", "claude@aiworkspace", "schemas", "org.gnome.shell.extensions.aiworkspace.gschema.xml")
        names = set(re.findall(r"addKeybinding\('([\w-]+)'", ext))
        self.assertEqual(names, {"clipboard-history", "ask-area", "voice-typing"})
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


if __name__ == "__main__":
    unittest.main()
