"""The Zorin OS app's files fit together (the scripts themselves run in CI on Ubuntu 24.04)."""
import json
import os
import re
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
SCRIPTS = ["Setup.sh", "app/setup.sh", "app/aiw", "app/common.sh"]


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


if __name__ == "__main__":
    unittest.main()
