"""`aiw health`: the PC health check only looks, is quick, and puts what matters most first."""
import importlib.util
import json
import os
import subprocess
import sys
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HEALTH = os.path.join(ROOT, "app", "assistant", "health.py")
GB = 1024 ** 3

spec = importlib.util.spec_from_file_location("aiw_health", HEALTH)
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)


def facts(**changes):
    """A healthy PC; each test changes one thing."""
    f = {"system": "Zorin OS 18", "kernel": "6.8", "uptime_days": 1.0, "cpus": 8, "load": [0.5, 0.4, 0.3],
         "memory": {"total": 16 * GB, "available": 10 * GB, "swap_total": 2 * GB, "swap_free": 2 * GB},
         "busiest": [{"name": "firefox", "cpu": 12.0, "memory": GB, "count": 9}],
         "biggest": [{"name": "firefox", "cpu": 12.0, "memory": GB, "count": 9}],
         "disks": [{"name": "System", "path": "/", "total": 500 * GB, "free": 300 * GB, "used_percent": 40}],
         "folders": [{"name": "Trash", "path": "/home/x/.local/share/Trash", "size": GB}],
         "temperatures": [{"name": "Package id 0", "celsius": 52}],
         "graphics": {"cards": ["NVIDIA"], "nvidia_card": True, "nvidia_driver": True, "nouveau": False,
                      "session": "x11", "nvidia": {"name": "GeForce RTX 3060", "driver": "550.120", "celsius": "45",
                                                    "busy_percent": "3", "memory_used_mb": "600",
                                                    "memory_total_mb": "12288"}},
         "failed": [], "updates": {"total": 3, "security": 0}, "battery": None, "errors": {"count": 0, "last": []}}
    f.update(changes)
    return f


class VerdictTest(unittest.TestCase):
    def levels(self, f):
        return [level for level, _ in health.verdicts(f)]

    def test_healthy(self):
        self.assertEqual(health.verdicts(facts()), [("ok", "Everything looks healthy.")])

    def test_nvidia_card_without_its_driver_comes_first(self):
        g = dict(facts()["graphics"], nvidia_driver=False, nouveau=True)
        g.pop("nvidia")
        v = health.verdicts(facts(graphics=g, uptime_days=9))
        self.assertEqual(v[0][0], "bad")
        self.assertIn("Additional Drivers", v[0][1])
        self.assertIn("nouveau", v[0][1])

    def test_full_memory_and_disk(self):
        f = facts(memory={"total": 8 * GB, "available": GB // 2, "swap_total": 2 * GB, "swap_free": 0},
                  disks=[{"name": "System", "path": "/", "total": 100 * GB, "free": 2 * GB, "used_percent": 98}])
        v = health.verdicts(f)
        self.assertEqual(self.levels(f).count("bad"), 2)
        self.assertTrue(any("Memory is almost full" in t for _, t in v))
        self.assertTrue(any("swap" in t for _, t in v))
        self.assertTrue(any("disk is almost full" in t for _, t in v))
        self.assertNotIn("ok", self.levels(f))

    def test_warnings_still_say_nothing_serious(self):
        f = facts(uptime_days=12, updates={"total": 40, "security": 5}, failed=["foo.service"],
                  folders=[{"name": "Trash", "path": "/t", "size": 8 * GB}])
        v = health.verdicts(f)
        self.assertEqual(v[-1], ("ok", "Nothing serious found."))
        text = " ".join(t for _, t in v)
        for words in ("restart", "security updates", "foo.service", "Trash holds 8.0 GB"):
            self.assertIn(words, text)

    def test_heat_and_a_busy_processor(self):
        f = facts(temperatures=[{"name": "cpu", "celsius": 95}], load=[14.0, 10.0, 8.0])
        bad = [t for level, t in health.verdicts(f) if level == "bad"]
        self.assertTrue(any("very hot (95 °C)" in t for t in bad))
        self.assertTrue(any("overloaded" in t for t in bad))

    def test_report_reads_well(self):
        text = health.render(facts())
        self.assertTrue(text.startswith("PC health check (only looked, changed nothing)"))
        for words in ("GeForce RTX 3060", "driver 550.120", "firefox 1.0 GB (9 processes)", "40% full"):
            self.assertIn(words, text)


class ThisPCTest(unittest.TestCase):
    def test_runs_quickly_on_this_pc(self):
        started = time.time()
        r = subprocess.run([sys.executable, HEALTH], capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("PC health check", r.stdout)
        self.assertIn("Memory:", r.stdout)
        self.assertLess(time.time() - started, 30)

    def test_json_for_programs(self):
        r = subprocess.run([sys.executable, HEALTH, "--json"], capture_output=True, text=True, timeout=60)
        data = json.loads(r.stdout)
        self.assertGreater(data["memory"]["total"], 0)
        self.assertTrue(data["verdicts"])

    def test_only_looks(self):
        """No admin password, nothing that changes the PC."""
        code = open(HEALTH, encoding="utf-8").read()
        for word in ("sudo", "pkexec", "os.remove", "os.unlink", "shutil.rmtree", "\"w\")", "apt install",
                     "apt-get", "systemctl restart", "kill("):
            self.assertNotIn(word, code)


if __name__ == "__main__":
    unittest.main()
