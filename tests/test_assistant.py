"""The desktop assistant helper talks to Claude Code correctly (with a stand-in Claude, no account needed)."""
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HELPER = os.path.join(ROOT, "app", "assistant", "assistant.py")
FAKE = os.path.join(ROOT, "tests", "fake_claude.py")


TONE = """import math, struct, sys, time
def chunk(seconds, loud):
    n = int(16000 * seconds)
    return b"".join(struct.pack("<h", int(12000 * math.sin(i / 8)) if loud else 0) for i in range(n))
for seconds, loud in ((0.5, False), (1.2, True), (2.0, False)):
    sys.stdout.buffer.write(chunk(seconds, loud)); sys.stdout.flush()
time.sleep(5)
"""
SHERPA = """#!/bin/sh
echo "$@" | grep -q -- "--whisper-task=transcribe" || exit 3
said=" hi سلام"
[ -f "$HOME/said" ] && said=$(cat "$HOME/said")  # a test can change what is "heard" next
echo /tmp/x.wav
echo '{"lang": "", "emotion": "", "event": "", "text": "'"$said"'", "timestamps": [], "tokens": []}'
"""


TTS = """#!/bin/sh
for a in "$@"; do case "$a" in --output-filename=*) out="${a#--output-filename=}";; esac; done
head -c 4000 /dev/zero > "$out"
"""
KWS = """#!/bin/sh
echo '{"start_time":0.32, "keyword": "HEY_CLAUDE"}'
"""


def fake_voice(home, extras=False):
    """A stand-in speech engine and microphone: the tests check the listening logic, CI checks the real engine."""
    voice = os.path.join(home, "data", "aiworkspace", "voice")
    for d in ("sherpa/bin", "sherpa/lib", "whisper"):
        os.makedirs(os.path.join(voice, d), exist_ok=True)
    for f in ("base-encoder.int8.onnx", "base-decoder.int8.onnx", "base-tokens.txt"):
        open(os.path.join(voice, "whisper", f), "w").close()
    exe = os.path.join(voice, "sherpa", "bin", "sherpa-onnx-offline")
    with open(exe, "w") as f:
        f.write(SHERPA)
    os.chmod(exe, 0o755)
    if extras:  # talking back and "Hey Claude"
        for d in ("tts", "tts/espeak-ng-data", "kws"):
            os.makedirs(os.path.join(voice, d), exist_ok=True)
        for f in ("tts/fa.onnx", "tts/fa-tokens.txt", "tts/en.onnx", "tts/en-tokens.txt", "kws/encoder.int8.onnx",
                  "kws/decoder.int8.onnx", "kws/joiner.int8.onnx", "kws/tokens.txt"):
            open(os.path.join(voice, f), "w").close()
        for name, body in (("sherpa-onnx-offline-tts", TTS), ("sherpa-onnx-keyword-spotter", KWS)):
            exe = os.path.join(voice, "sherpa", "bin", name)
            with open(exe, "w") as f:
                f.write(body)
            os.chmod(exe, 0o755)
    tone = os.path.join(home, "tone.py")
    with open(tone, "w") as f:
        f.write(TONE)
    return f"{sys.executable} {tone}"


class HearTest(unittest.TestCase):
    def test_one_question_on_the_lock_screen(self):
        home = tempfile.mkdtemp()
        env = dict(os.environ, HOME=home, XDG_DATA_HOME=os.path.join(home, "data"), XDG_CONFIG_HOME=os.path.join(home, ".config"))
        env["AIW_RECORDER"] = fake_voice(home)
        r = subprocess.run([sys.executable, os.path.join(os.path.dirname(HELPER), "hear.py")], input="", capture_output=True, text=True, env=env, timeout=40)
        got = [json.loads(line) for line in r.stdout.splitlines()]
        heard = [m for m in got if m["type"] == "heard"]
        self.assertEqual(len(heard), 1, r.stderr)
        self.assertTrue(heard[0]["text"])
        self.assertFalse([m for m in got if m["type"] not in ("state", "level", "heard")])


class Helper:
    def __init__(self, voice=False, extras=False, wake=False):
        self.home = tempfile.mkdtemp()
        fake = os.path.join(self.home, "claude")
        with open(fake, "w") as f:
            f.write(f"#!/bin/sh\nexec {sys.executable} {FAKE} \"$@\"\n")
        os.chmod(fake, 0o755)
        env = dict(os.environ, HOME=self.home, AIW_CLAUDE=fake, XDG_DATA_HOME=os.path.join(self.home, "data"),
                   XDG_CONFIG_HOME=os.path.join(self.home, ".config"))  # CI machines set their own
        if voice:
            env["AIW_RECORDER"] = fake_voice(self.home, extras)
            env["AIW_PLAYER"] = "true"
            conf = os.path.join(self.home, ".config", "aiworkspace")
            os.makedirs(conf)
            with open(os.path.join(conf, "settings"), "w") as f:
                f.write(f"wake={'on' if wake else 'off'}\n")
        self.proc = subprocess.Popen([sys.executable, HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, encoding="utf-8", env=env)
        self.q = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        for line in self.proc.stdout:
            self.q.put(json.loads(line))

    def send(self, **msg):
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def until(self, kind, timeout=10):
        seen = []
        while True:
            msg = self.q.get(timeout=timeout)
            seen.append(msg)
            if msg["type"] == kind:
                return msg, seen

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=10)


class AssistantTest(unittest.TestCase):
    def setUp(self):
        self.h = Helper()
        ready, _ = self.h.until("ready")
        self.assertFalse(ready["voice"])  # no voice files in a fresh home

    def tearDown(self):
        self.h.close()

    def test_answer_streams_then_done(self):
        self.h.send(type="ask", text="hi")
        done, seen = self.h.until("done")
        self.assertEqual(done["text"], "سلام! Hello from Claude.")
        texts = [m["text"] for m in seen if m["type"] == "text"]
        self.assertGreater(len(texts), 2, "text should stream word by word")
        self.assertIn({"type": "state", "state": "thinking"}, seen)

    def test_allow(self):
        self.h.send(type="ask", text="open downloads")
        req, seen = self.h.until("approve")
        self.assertEqual(req["title"], "Open the Downloads folder")
        self.assertEqual(req["detail"], "xdg-open ~/Downloads")
        self.assertTrue(any(m["type"] == "activity" for m in seen))
        self.h.send(type="approve", id=req["id"], allow=True)
        done, _ = self.h.until("done")
        self.assertEqual(done["text"], "Done, the Downloads folder is open.")

    def test_deny_then_keep_talking(self):
        self.h.send(type="ask", text="open downloads")
        req, _ = self.h.until("approve")
        self.h.send(type="approve", id=req["id"], allow=False)
        done, _ = self.h.until("done")
        self.assertEqual(done["text"], "Okay, I didn't open it.")
        self.h.send(type="ask", text="hi again")  # same conversation goes on
        done, _ = self.h.until("done")
        self.assertIn("Hello", done["text"])

    def test_signed_out_is_explained(self):
        self.h.send(type="ask", text="please login")
        err, _ = self.h.until("error")
        self.assertIn("/login", err["text"])
        self.assertIn("Ctrl+Alt+T", err["text"])

    def test_listen_without_voice_says_so(self):
        self.h.send(type="listen")
        err, _ = self.h.until("error")
        self.assertIn("Voice", err["text"])

    def test_voice_typing_without_voice_says_so(self):
        self.h.send(type="dictate")
        msg, seen = self.h.until("dictation")
        self.assertEqual(msg["state"], "error")
        self.assertIn("Voice", msg["text"])
        self.assertFalse(any(m["type"] == "error" for m in seen), "the panel stays out of voice typing")


class VoiceTest(unittest.TestCase):
    def test_listen_hears_then_asks(self):
        h = Helper(voice=True)
        try:
            ready, _ = h.until("ready")
            self.assertTrue(ready["voice"])
            h.send(type="listen")
            heard, seen = h.until("heard", timeout=20)
            self.assertEqual(heard["text"], "hi سلام")
            self.assertIn({"type": "state", "state": "listening"}, seen)
            self.assertIn({"type": "state", "state": "transcribing"}, seen)
            levels = [m["value"] for m in seen if m["type"] == "level"]
            self.assertGreater(max(levels), 0.5, "the glow follows the voice")
            done, _ = h.until("done")
            self.assertIn("Hello", done["text"])
        finally:
            h.close()

    def test_push_to_talk_listens_until_let_go(self):
        """Holding the Windows key: it keeps listening through pauses, letting go ends it, then Claude answers."""
        h = Helper(voice=True)
        try:
            h.until("ready")
            h.send(type="listen", hold=True)
            _, seen = h.until("level")
            time.sleep(3.2)  # the voice ended 1.5 s ago: still listening while the key is held
            h.send(type="stop")  # let go
            heard, more = h.until("heard", timeout=20)
            self.assertEqual(heard["text"], "hi سلام")
            states = [m["state"] for m in seen + more if m["type"] == "state"]
            self.assertEqual(states, ["listening", "transcribing"])
            done, _ = h.until("done")
            self.assertIn("Hello", done["text"])
        finally:
            h.close()

    def test_voice_typing_types_instead_of_asking(self):
        """Windows+H: the words come back to be typed where the cursor is; Claude is not asked."""
        h = Helper(voice=True)
        try:
            h.until("ready")
            h.send(type="dictate")
            typed, seen = h.until("dictated", timeout=20)
            self.assertEqual(typed["text"], "hi سلام")
            states = [m.get("state") for m in seen if m["type"] == "dictation" and "state" in m]
            self.assertEqual(states[:2], ["listening", "transcribing"])
            levels = [m["level"] for m in seen if m["type"] == "dictation" and "level" in m]
            self.assertGreater(max(levels), 0.5, "the pill follows the voice")
            idle, after = h.until("dictation", timeout=10)
            self.assertEqual(idle["state"], "idle")
            # nothing for the Claude panel: no state, level or heard messages, and no question to Claude
            for m in seen + after:
                self.assertNotIn(m["type"], ("state", "level", "heard", "text", "done"))
            h.send(type="ask", text="hi")  # Claude still answers questions afterwards
            done, _ = h.until("done")
            self.assertIn("Hello", done["text"])
        finally:
            h.close()

    def test_voice_typing_can_be_cancelled(self):
        h = Helper(voice=True)
        try:
            h.until("ready")
            h.send(type="dictate")
            h.until("dictation")
            h.send(type="quiet")  # the pill's ✕
            msg, seen = h.until("dictation", timeout=10)
            while "level" in msg:
                msg, more = h.until("dictation", timeout=10)
                seen += more
            self.assertEqual(msg["state"], "idle")
            self.assertFalse(any(m["type"] == "dictated" for m in seen))
        finally:
            h.close()

    def test_typing_cancels_listening(self):
        h = Helper(voice=True)
        try:
            h.until("ready")
            h.send(type="listen")
            h.until("level")
            h.send(type="ask", text="hi")
            done, seen = h.until("done", timeout=20)
            self.assertFalse(any(m["type"] == "heard" for m in seen))
        finally:
            h.close()


class TalkBackTest(unittest.TestCase):
    def test_spoken_question_gets_a_spoken_answer(self):
        h = Helper(voice=True, extras=True)
        try:
            ready, _ = h.until("ready")
            self.assertTrue(ready["speak"])
            self.assertFalse(ready["wake"])  # turned off in this test's settings
            h.send(type="listen")
            h.until("done", timeout=20)
            on, _ = h.until("speaking", timeout=10)
            self.assertTrue(on["on"])
            off, _ = h.until("speaking", timeout=10)
            self.assertFalse(off["on"])
        finally:
            h.close()

    def test_live_conversation_listens_again(self):
        """After a spoken answer, Claude listens again while the panel is open; “thanks” ends it."""
        h = Helper(voice=True, extras=True)
        try:
            h.until("ready")
            h.send(type="watching", on=True)
            h.send(type="listen")
            h.until("done", timeout=20)
            h.until("speaking", timeout=10)  # on
            off, _ = h.until("speaking", timeout=10)
            self.assertFalse(off["on"])
            live, _ = h.until("live", timeout=10)  # said to the end: it listens again by itself
            self.assertTrue(live["on"])
            heard, seen = h.until("heard", timeout=20)
            self.assertIn("listening", [m.get("state") for m in seen])
            self.assertEqual(heard["text"], "hi سلام")
            with open(os.path.join(h.home, "said"), "w") as f:
                f.write(" Thank you.")
            h.until("done", timeout=20)  # the second question is answered, out loud again
            live, _ = h.until("live", timeout=20)
            self.assertTrue(live["on"])
            bye, seen = h.until("live", timeout=20)
            self.assertEqual(bye, {"type": "live", "on": False, "bye": True})
            self.assertIn({"type": "heard", "text": "Thank you."}, seen)
            self.assertFalse(any(m["type"] == "done" for m in seen), "a goodbye is not a question")
        finally:
            h.close()

    def test_live_conversation_only_while_watching(self):
        """The panel closed (or typing): the answer is said, and Claude doesn't listen again."""
        h = Helper(voice=True, extras=True)
        try:
            h.until("ready")
            h.send(type="listen")
            h.until("done", timeout=20)
            h.until("speaking", timeout=10)
            _, seen = h.until("speaking", timeout=10)
            time.sleep(1.5)
            h.send(type="ask", text="hi")
            _, seen = h.until("done", timeout=10)
            self.assertFalse(any(m["type"] in ("live", "heard") for m in seen))
        finally:
            h.close()

    def test_live_conversation_can_be_turned_off(self):
        h = Helper(voice=True, extras=True)
        try:
            h.until("ready")
            with open(os.path.join(h.home, ".config", "aiworkspace", "settings"), "a") as f:
                f.write("live=off\n")
            h.send(type="settings")
            h.until("ready")
            h.send(type="watching", on=True)
            h.send(type="listen")
            h.until("done", timeout=20)
            h.until("speaking", timeout=10)
            h.until("speaking", timeout=10)
            time.sleep(1.5)
            h.send(type="ask", text="hi")
            _, seen = h.until("done", timeout=10)
            self.assertFalse(any(m["type"] in ("live", "heard") for m in seen))
        finally:
            h.close()

    def test_typed_question_stays_quiet(self):
        h = Helper(voice=True, extras=True)
        try:
            h.until("ready")
            h.send(type="ask", text="hi")
            h.until("done")
            h.send(type="ask", text="hi again")
            _, seen = h.until("done")
            self.assertFalse(any(m["type"] == "speaking" for m in seen))
        finally:
            h.close()

    def test_hey_claude_wakes(self):
        h = Helper(voice=True, extras=True, wake=True)
        try:
            ready, _ = h.until("ready")
            self.assertTrue(ready["wake"])
            h.until("wake", timeout=20)
        finally:
            h.close()

    def test_settings_change_live(self):
        h = Helper(voice=True, extras=True, wake=True)
        try:
            ready, _ = h.until("ready")
            self.assertTrue(ready["wake"])
            with open(os.path.join(h.home, ".config", "aiworkspace", "settings"), "w") as f:
                f.write("enabled=on\nwake=off\nspeak=off\nvoice=en\nanswers=detailed\n")
            h.send(type="settings")
            again, _ = h.until("ready")
            self.assertFalse(again["wake"])
            self.assertFalse(again["speak"])
            self.assertTrue(again["can_wake"])
        finally:
            h.close()

    def test_screen_is_offered(self):
        h = Helper()
        try:
            h.until("ready")
            shot = os.path.join(h.home, "AI", ".screen", "now.png")
            os.makedirs(os.path.dirname(shot))
            open(shot, "wb").close()
            h.send(type="screen", path=shot)
            h.send(type="ask", text="what is this error on my screen?")
            done, _ = h.until("done")
            self.assertEqual(done["text"], "I can see your screen.")
        finally:
            h.close()


class ContextTest(unittest.TestCase):
    """Selected text, files from right-click, quick actions and memory."""

    def setUp(self):
        self.h = Helper()
        self.h.until("ready")

    def tearDown(self):
        self.h.close()

    def settings(self, text):
        conf = os.path.join(self.h.home, ".config", "aiworkspace")
        os.makedirs(conf, exist_ok=True)
        with open(os.path.join(conf, "settings"), "w") as f:
            f.write(text)
        self.h.send(type="settings")
        self.h.until("ready")

    def ask(self, text):
        self.h.send(type="ask", text=text)
        return self.h.until("done")[0]["text"]

    def test_what_did_i_miss(self):
        """The notifications the desktop saved go with a question about them; other questions only hear of them."""
        self.assertEqual(self.ask("What did I miss?"), "Nothing waiting.")
        path = os.path.join(self.h.home, "data", "aiworkspace", "notifications.json")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump([{"app": "Telegram", "title": "Sara", "text": "سلام، فردا میای؟", "time": "Tue 09:12", "at": 1},
                       {"app": "Software", "title": "Updates ready", "text": "3 updates", "time": "Tue 10:00", "at": 2}], f)
        answer = self.ask("What did I miss?")
        self.assertEqual(answer, "Tue 09:12 · Telegram · Sara · سلام، فردا میای؟ | Tue 10:00 · Software · Updates ready · 3 updates")
        self.assertEqual(self.ask("hello there"), "Notifications offered.")
        self.settings("notifications=off\n")
        self.assertIn("Hello", self.ask("what did I miss"))  # private: nothing goes with it

    def test_selected_text_goes_with_the_next_question_only(self):
        self.h.send(type="selection", text="Bonjour tout le monde")
        self.assertEqual(self.ask("translate this"), "Hello everyone.")
        self.assertIn("Hello", self.ask("hi"))

    def test_files_from_right_click(self):
        self.h.send(type="files", paths=["/home/x/report.pdf"])
        self.assertEqual(self.ask("summarize it"), "You chose a file.")

    def test_freedom_follows_the_setting(self):
        tools = self.ask("which tools")  # "Smart" (the default)
        self.assertIn("Bash(wpctl set-volume:*)", tools)
        self.assertIn("Write(~/**)", tools)
        self.assertIn("Bash(flatpak install --user:*)", tools)
        self.assertIn("Bash(aiw remind:*)", tools)
        self.assertIn("Edit(~/AI/memory.md)", tools)
        self.assertNotIn("bypassPermissions", self.ask("which mode"))
        self.settings("access=full\n")
        self.assertIn("bypassPermissions", self.ask("which mode"))
        self.settings("access=ask\nmemory=off\n")
        tools = self.ask("which tools")
        self.assertNotIn("wpctl", tools)
        self.assertNotIn("memory.md", tools)
        self.assertIn("Bash(aiw remind:*)", tools)  # reminders always work
        self.assertIn("Bash(aiw health:*)", tools)  # and the PC health check (it only looks)

    def test_claude_knows_the_health_check(self):
        prompt = self.ask("show your instructions")
        self.assertIn("aiw health", prompt)
        self.assertIn(os.path.join(self.h.home, ".local", "bin"), self.ask("your path").split(os.pathsep))

    def test_customize_asks_before_every_change(self):
        """4lii's Taste › Customize your OS how you want: looking is free, every change asks, even with Full access."""
        self.settings("access=full\n")
        self.h.send(type="customize")
        self.assertEqual(self.ask("make the text bigger"), "Customizing.")
        tools = self.ask("which tools")
        self.assertIn("Bash(gsettings get:*)", tools)
        self.assertIn("Bash(aiw tweak list:*)", tools)
        for change in ("aiw tweak set", "Write(~/**)", "Edit(~/**)", "wpctl", "gsettings set"):
            self.assertNotIn(change, tools)
        self.assertNotIn("bypassPermissions", self.ask("which mode"))
        self.h.send(type="reset")  # New conversation: back to the person's own freedom setting
        self.assertIn("bypassPermissions", self.ask("which mode"))
        self.assertIn("Hello", self.ask("hi"))

    def test_shared_memory_ai_bridge(self):
        """AI Bridge (the memory all the person's AIs share): read and saved without asking, never deleted."""
        tools = self.ask("which tools")
        self.assertIn("mcp__claude_ai_AI_Bridge__bridge_context", tools)
        self.assertIn("mcp__claude_ai_AI_Bridge__bridge_save", tools)
        self.assertNotIn("bridge_delete", tools)
        prompt = self.ask("your instructions")
        self.assertIn("bridge_context", prompt)
        self.assertIn('source "claude"', prompt)
        self.assertRegex(self.ask("which are off"), r"^Read\(/[^,\s]+/recall/\*\*\),Read\(/[^,\s]+/Locked/\*\*\)$")  # only the screen memory and the locked folder, always
        # a name Claude Code uses that wasn't known: allowed now (no Allow question) and from the next start
        self.assertEqual(self.ask("remember with the bridge"), "Remembered.")
        with open(os.path.join(self.h.home, "data", "aiworkspace", "bridge-server")) as f:
            self.assertEqual(f.read().strip(), "mcp__claude_ai_My_AI_Bridge")
        self.h.send(type="reset")
        self.assertIn("mcp__claude_ai_My_AI_Bridge__bridge_search", self.ask("which tools"))
        # turned off in 4lii's Taste: not offered, not in the instructions, and not even asked for
        self.settings("bridge=off\n")
        self.assertNotIn("bridge_", self.ask("which tools"))
        self.assertNotIn("bridge_context", self.ask("your instructions"))
        self.assertIn("mcp__claude_ai_My_AI_Bridge", self.ask("which are off"))

    def test_memory_is_read_and_forgotten(self):
        os.makedirs(os.path.join(self.h.home, "AI"), exist_ok=True)
        with open(os.path.join(self.h.home, "AI", "memory.md"), "w") as f:
            f.write("- likes short answers\n")
        self.h.send(type="reset")
        self.assertIn("likes short answers", self.ask("what do you remember"))
        self.h.send(type="forget")
        self.assertIn("nothing yet", self.ask("what do you remember"))


if __name__ == "__main__":
    unittest.main()


class WakeListeningTest(unittest.TestCase):
    """How "Hey Claude" is listened for (the real keyword spotter and Whisper are checked in CI)."""

    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "aiw_assistant", os.path.join(os.path.dirname(__file__), "..", "app", "assistant", "assistant.py"))
        self.a = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.a)

    def test_a_change_is_asked_in_plain_words(self):
        title, detail = self.a.describe_tool("Bash", {"command": "aiw tweak set org.gnome.desktop.interface "
                                                      "text-scaling-factor 1.25 'Make the text bigger'"})
        self.assertEqual(title, "Change: Make the text bigger")
        self.assertEqual(detail, "org.gnome.desktop.interface text-scaling-factor → 1.25")
        title, _ = self.a.describe_tool("Bash", {"command": "ls", "description": "List files"})
        self.assertEqual(title, "List files")

    def test_noise_whisper_writes_is_left_out(self):
        self.assertEqual(self.a.clean_heard(" [BLANK_AUDIO] "), "")
        self.assertEqual(self.a.clean_heard("(music) سلام  دنیا [Silence]"), "سلام دنیا")
        self.assertEqual(self.a.clean_heard("Open (the) downloads"), "Open (the) downloads")

    def test_accents_whisper_writes_down(self):
        for text in ("Hey Claude.", "Hi, cloud!", "Okay klod", "hey clod", "Hey, Claude, what time is it?"):
            self.assertRegex(text, self.a.WAKE_PHRASE)
        for text in ("Hey, how are you?", "a cloud in the sky", "Claude is nice", "okay, close it"):
            self.assertNotRegex(text, self.a.WAKE_PHRASE)

    def test_a_quiet_microphone_is_heard(self):
        """Quiet speech (well under the old 0.01 loudness) after a quiet room still gets checked."""
        import array
        import math
        import random
        random.seed(1)
        rate = 16000
        room = [int(random.gauss(0, 12)) for _ in range(rate * 2)]                    # ~0.0004
        words = [int(130 * math.sin(i / 7) + random.gauss(0, 12)) for i in range(rate)]  # ~0.003
        audio = array.array("h", room + words + room)
        tmp = tempfile.mkdtemp()
        raw = os.path.join(tmp, "mic.raw")
        with open(raw, "wb") as f:
            f.write(audio.tobytes())
        checked, woke = [], []
        self.a.recorder = lambda: ["cat", raw]
        self.a.heard_wake = lambda path, phrase, *_: checked.append(phrase) or True
        self.a.send = lambda kind, **_: woke.append(kind)
        wake = self.a.WakeWord(paused=lambda: False)
        stop = self.a.threading.Event()
        wake.stopping = stop
        proc = self.a.subprocess.Popen(["cat", raw], stdout=self.a.subprocess.PIPE)
        try:
            wake._listen(proc)
        finally:
            proc.wait()
            shutil.rmtree(tmp)
        self.assertEqual(woke, ["wake"])
        self.assertEqual(checked, [True])  # one short phrase: the keyword spotter and Whisper both look at it

    def test_wake_words_become_word_pieces(self):
        """Any wake word is turned into the keyword spotter's word pieces, merged in the vocabulary's order."""
        tmp = tempfile.mkdtemp()
        tokens = os.path.join(tmp, "tokens.txt")
        vocab = ["<blk>", "<sos/eos>", "<unk>", "▁H", "▁HE", "LA", "DE", "▁C", "▁", "H", "E", "Y", "C", "L", "A", "U", "D"]
        with open(tokens, "w", encoding="utf-8") as f:
            f.writelines(f"{t} {i}\n" for i, t in enumerate(vocab))
        try:
            self.assertEqual(self.a.word_pieces("Hey Claude", tokens), "▁HE Y ▁C LA U DE")
            self.assertIsNone(self.a.word_pieces("Jarvis", tokens))  # letters the vocabulary doesn't have
        finally:
            shutil.rmtree(tmp)
        for word, (phrases, pattern) in self.a.WAKE_WORDS.items():
            self.assertIn(word, self.a.CHOICES["wakeword"])
            self.assertTrue(phrases)
            self.assertRegex({"hey": "Hey, Claude!", "claude": "Claude?", "computer": "Computer.",
                              "jarvis": "Jarvis"}[word], self.a.re.compile(pattern, self.a.re.I))
