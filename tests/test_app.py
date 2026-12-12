"""The Windows app's files fit together (the scripts themselves run in CI on Windows)."""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8-sig") as f:
        return f.read()


class AppTest(unittest.TestCase):
    def test_setup_bat_runs_setup(self):
        self.assertIn(r'"%~dp0app\setup.ps1"', read("Setup.bat"))

    def test_scripts_have_bom_and_crlf(self):
        # Windows PowerShell 5 reads a file without BOM as ANSI: the Persian lines would break
        for name in os.listdir(APP):
            if name.endswith(".ps1"):
                with open(os.path.join(APP, name), "rb") as f:
                    data = f.read()
                self.assertTrue(data.startswith(b"\xef\xbb\xbf"), name)
                self.assertNotIn(b"\n", data.replace(b"\r\n", b""), name)

    def test_shortcut_commands_exist(self):
        aiw = read("app", "aiw.ps1")
        commands = set(re.findall(r"^    '([a-z-]+)' \{", aiw, re.M))
        used = set(re.findall(r'\$run ([a-z-]+)"', read("app", "setup.ps1")))
        used |= set(re.findall(r'`"\$aiw`" ([a-z-]+)', read("app", "setup.ps1")))
        self.assertTrue(used, "setup.ps1 makes no shortcuts?")
        self.assertLessEqual(used, commands)
        for c in ("status", "update", "ask", "ask-window", "claude", "undo"):
            self.assertIn(c, commands)

    def test_git_without_winget(self):
        # winget's machine-wide Git installer hung on slow links: Git is the portable build, per user
        setup, common = read("app", "setup.ps1"), read("app", "common.ps1")
        self.assertNotIn("Git.Git", setup + common)
        self.assertIn("Install-Git", setup)
        self.assertIn("PortableGit-", common)
        self.assertIn("CLAUDE_CODE_GIT_BASH_PATH", common)

    def test_icons_exist(self):
        for icon in re.findall(r"assets\\\\([\w-]+\.ico)", read("app", "setup.ps1")):
            self.assertTrue(os.path.exists(os.path.join(APP, "assets", icon)), icon)

    def test_update_url_matches_release(self):
        url = re.search(r"\$ReleaseZip = '([^']+)'", read("app", "common.ps1")).group(1)
        wf = read(".github", "workflows", "build.yml")
        tag = re.search(r"tag_name: (\S+)", wf).group(1)
        self.assertEqual(url, f"https://github.com/aliihjt/ai-workspace/releases/download/{tag}/AI-Workspace.zip")
        self.assertIn("zip -qr AI-Workspace.zip Setup.bat app", wf)

    def test_claude_folder(self):
        common = read("app", "common.ps1")
        self.assertIn("@~/AppData/Local/AIWorkspace/app/claude/CLAUDE.md", common)
        self.assertIn("Join-Path $env:LOCALAPPDATA 'AIWorkspace'", common)
        self.assertTrue(os.path.exists(os.path.join(APP, "claude", "CLAUDE.md")))
        with open(os.path.join(APP, "claude", ".claude", "settings.json"), encoding="utf-8") as f:
            self.assertIn("deny", json.load(f)["permissions"])


if __name__ == "__main__":
    unittest.main()
