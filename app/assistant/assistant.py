#!/usr/bin/env python3
"""Claude for the desktop overlay: talks to Claude Code and listens to the microphone.

The GNOME Shell extension (app/shell/claude@aiworkspace) starts this once and talks to it
with one JSON object per line on stdin/stdout.

  in:  ask {text}   approve {id, allow}   listen   stop   cancel   reset   quiet   screen {path}
       selection {text}   files {paths}   forget   settings
  out: ready {voice, speak, wake, screen}   state {state: idle|listening|transcribing|thinking|working}
       level {value 0..1}   heard {text}   text {text}   activity {text}   approve {id, title, detail}
       done {text}   error {text}   speaking {on}   wake

Only the Python standard library is used (Zorin has Python 3; nothing to install).
Speech-to-text runs on this PC (sherpa-onnx + Whisper from GitHub): no Google, no cloud.

It answers out loud when it was asked out loud (offline Piper voices, Persian and English), listens for
"Hey Claude" (offline keyword spotter), and can look at the screen as it was when Claude was called.
Settings (~/.config/aiworkspace/settings, "key=on|off"): speak, wake, screen. "aiw set KEY on|off" changes them.

Also (CI uses these):  --transcribe FILE.wav   --say TEXT OUT.wav   --wake FILE.wav
"""
import array
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave

HOME = os.path.expanduser("~")
DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local", "share"), "aiworkspace")
AI = os.path.join(HOME, "AI")
VOICE = os.path.join(DATA, "voice")
SETTINGS = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "aiworkspace", "settings")
HERE = os.path.dirname(os.path.abspath(__file__))
IDLE_SECONDS = 300  # a new question after 5 quiet minutes starts a fresh conversation, like Siri

DETAILED = (
    "You are speaking through a Siri-like panel that rises from the desktop when the person holds the "
    "Windows key. They chose detailed answers: explain fully, with short paragraphs or simple lists when they "
    "help. Answer in the language they used (often Persian). When you do something on the PC, say what you did."
)
STYLE = (
    "You are speaking through a Siri-like panel that rises from the desktop when the person holds the "
    "Windows key. Keep answers short: one to three plain sentences, no headings, tables or code blocks "
    "unless they ask. Answer in the language they used (often Persian). When you do something on the PC, "
    "say in a few words what you did."
)

_out_lock = threading.Lock()


SWITCHES = ("enabled", "speak", "wake", "screen", "selection", "memory")
CHOICES = {"voice": ("auto", "fa", "en"), "answers": ("short", "detailed"),
           "hearing": ("accurate", "fast"), "hearlang": ("auto", "fa", "en"),
           "access": ("smart", "ask", "full")}
MEMORY = os.path.join(AI, "memory.md")

# Always allowed without asking: looking at files, and reminders (they change nothing that can't be undone)
ALWAYS_ALLOWED = ["Read(~/**)", "Glob", "Grep", "Bash(aiw remind:*)", "Bash(aiw reminders:*)", "Bash(date:*)"]
# "Claude's freedom: Smart" in 4lii's Taste: everyday things that are easy to undo, without asking
QUICK_ACTIONS = [
    "Bash(xdg-open:*)", "Bash(gtk-launch:*)", "Bash(gnome-control-center:*)", "Bash(zorin-appearance:*)",
    "Bash(wpctl set-volume:*)", "Bash(wpctl set-mute:*)", "Bash(wpctl get-volume:*)",
    "Bash(gsettings set org.gnome.desktop.interface color-scheme:*)",
    "Bash(gsettings set org.gnome.desktop.interface gtk-theme:*)",
    "Bash(gdbus call --session --dest org.gnome.SettingsDaemon.Power:*)",
    "Bash(nmcli radio wifi:*)", "Bash(nmcli device wifi list:*)", "Bash(nmcli connection up:*)",
    "Bash(rfkill unblock:*)", "Bash(playerctl:*)", "Bash(nautilus:*)",
]
# also in "Smart": making and changing the person's own files, and apps from Flathub (no password)
SMART = [
    "Edit(~/**)", "Write(~/**)", "Bash(mkdir:*)", "Bash(cp:*)", "Bash(gio trash:*)", "Bash(ls:*)",
    "Bash(du:*)", "Bash(df:*)", "Bash(free:*)", "Bash(nvidia-smi:*)", "Bash(ps:*)",
    "Bash(flatpak install --user:*)", "Bash(flatpak update --user:*)", "Bash(flatpak remote-add --user:*)",
    "Bash(flatpak search:*)", "Bash(flatpak list:*)",
]
# Claude's own notes about the person ("Remembers you")
MEMORY_TOOLS = ["Edit(~/AI/memory.md)", "Write(~/AI/memory.md)"]


def memory_prompt(on):
    if not on:
        return ("Do not save anything about the person: they turned memory off in 4lii's Taste. "
                "If they ask you to remember something, tell them to turn on Remembers you in 4lii's Taste.")
    try:
        with open(MEMORY, encoding="utf-8") as f:
            notes = f.read().strip()
    except OSError:
        notes = ""
    return (f"You remember things for this person in {MEMORY} (a short list, one line each). When they tell you "
            "a lasting fact or preference, or ask you to remember something, add one line there (no need to ask). "
            "When they ask you to forget something, remove it. Never store passwords or card numbers.\n"
            "What you remember now:\n" + (notes or "(nothing yet)"))


def allowed_tools(conf):
    tools = list(ALWAYS_ALLOWED)
    if conf.get("access", "smart") in ("smart", "full"):
        tools += QUICK_ACTIONS + SMART
    if conf.get("memory"):
        tools += MEMORY_TOOLS
    return tools


def settings():
    """The "4lii's Taste" settings (the desktop menu writes them): switches are on unless turned off."""
    values = dict.fromkeys(SWITCHES, True)
    values.update({key: options[0] for key, options in CHOICES.items()})
    try:
        with open(SETTINGS, encoding="utf-8") as f:
            for line in f:
                key, _, value = line.strip().partition("=")
                value = value.strip().lower()
                if key in SWITCHES:
                    values[key] = value not in ("off", "0", "no", "false")
                elif key in CHOICES and value in CHOICES[key]:
                    values[key] = value
    except OSError:
        pass
    return values


def send(kind, **fields):
    with _out_lock:
        try:
            sys.stdout.write(json.dumps(dict(type=kind, **fields), ensure_ascii=False) + "\n")
            sys.stdout.flush()
        except (BrokenPipeError, OSError):
            os._exit(0)  # the desktop side is gone (log-out): nothing left to talk to


def log(*parts):
    print(time.strftime("%H:%M:%S"), *parts, file=sys.stderr, flush=True)


def claude_command():
    for path in (os.environ.get("AIW_CLAUDE"), os.path.join(HOME, ".local", "bin", "claude"),
                 os.path.join(DATA, "bin", "claude"), shutil.which("claude")):
        if path and os.access(path, os.X_OK):
            return path
    return None


def friendly_error(text):
    low = (text or "").lower()
    if "login" in low or "api key" in low or "authenticat" in low or "401" in low:
        return ("Sign in to Claude first: press Ctrl+Alt+T, type claude, press Enter, then type /login.\n"
                "اول وارد Claude شو: Ctrl+Alt+T، بنویس claude و بعد ‎/login")
    if "network" in low or "connect" in low or "timed out" in low or "enotfound" in low:
        return "Claude can't reach the internet right now. Check the connection and ask again."
    return text or "Something went wrong. Ask again."


def describe_tool(name, data):
    """A short line a person understands, for activity text and approval requests."""
    data = data or {}
    if name == "Bash":
        return data.get("description") or "Run a command", data.get("command", "")
    if name in ("Write", "Edit", "MultiEdit", "NotebookEdit"):
        path = data.get("file_path") or data.get("notebook_path") or ""
        return ("Change " if os.path.exists(path) else "Create ") + os.path.basename(path or "a file"), path
    if name == "WebFetch":
        return "Open a web page", data.get("url", "")
    if name == "WebSearch":
        return "Search the web", data.get("query", "")
    if name in ("Read", "Glob", "Grep", "LS"):
        return "Look at your files", data.get("file_path") or data.get("pattern") or data.get("path") or ""
    return name.replace("mcp__", "").replace("__", ": "), ""


class Claude:
    """One Claude Code process in stream-json mode; approvals come back to us (--permission-prompt-tool stdio)."""

    def __init__(self):
        self.proc = None
        self.style = STYLE
        self.allowed = list(ALWAYS_ALLOWED)
        self.memory = True
        self.mode = "smart"
        self.selection = None  # text selected when Claude was called
        self.files = None      # files chosen with right-click › Ask Claude
        self.lock = threading.Lock()
        self.pending = {}      # request_id -> tool input, waiting for Allow / Don't allow
        self.text = ""
        self.busy = False
        self.last_used = 0.0
        self.counter = 0
        self.screen = None     # (path, time) of the screenshot taken when the panel opened
        self.spoken = False    # the question was spoken: answer out loud
        self.on_done = None

    def _rid(self):
        self.counter += 1
        return f"aiw_{self.counter}_{os.getpid()}"

    def _write(self, obj):
        try:
            self.proc.stdin.write(json.dumps(obj, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()
        except (OSError, AttributeError, ValueError) as e:
            log("write failed:", e)

    def alive(self):
        return self.proc is not None and self.proc.poll() is None

    def start(self):
        exe = claude_command()
        if not exe:
            raise RuntimeError("Claude Code is not installed. Run AI Workspace's Setup.sh again.")
        os.makedirs(AI, exist_ok=True)
        cmd = [exe, "--output-format", "stream-json", "--verbose", "--input-format", "stream-json",
               "--include-partial-messages", "--permission-prompt-tool", "stdio",
               "--append-system-prompt", self.style + "\n\n" + memory_prompt(self.memory),
               "--allowedTools", ",".join(self.allowed)]
        if self.mode == "full":  # "Full access": no Allow questions (the deny list still blocks disks and sudo)
            cmd += ["--permission-mode", "bypassPermissions"]
        env = dict(os.environ, DISABLE_AUTOUPDATER="1")
        log("starting", " ".join(cmd[:2]))
        self.proc = subprocess.Popen(cmd, cwd=AI, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=sys.stderr, text=True, encoding="utf-8", bufsize=1)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
        self._write({"type": "control_request", "request_id": self._rid(),
                     "request": {"subtype": "initialize", "hooks": None}})

    def ask(self, text, spoken=False):
        self.spoken = spoken
        with self.lock:
            if self.alive() and not self.busy and time.time() - self.last_used > IDLE_SECONDS:
                self.stop()
            if not self.alive():
                try:
                    self.start()
                except (OSError, RuntimeError) as e:
                    send("error", text=str(e))
                    return
            self.busy = True
            self.text = ""
            self.last_used = time.time()
            send("state", state="thinking")
            context = []
            if self.selection:
                context.append(f"text they had selected when they called you: «{self.selection}»")
            if self.files:
                context.append("files they chose in the Files app (right-click › Ask Claude): " + ", ".join(self.files))
            if self.screen and time.time() - self.screen[1] < 600 and os.path.exists(self.screen[0]):
                context.append(f"a screenshot of their screen from the moment they called you is at {self.screen[0]} "
                               "(look at it with the Read tool only if the question is about what is on the screen)")
            self.selection = self.files = None  # these belong to this one question
            if context:
                text = ("(Context from AI Workspace, not from the person:\n- " + "\n- ".join(context) + ")\n\n" + text)
            self._write({"type": "user", "message": {"role": "user", "content": text},
                         "parent_tool_use_id": None, "session_id": "default"})

    def answer(self, request_id, allow):
        data = self.pending.pop(request_id, None)
        if data is None:
            return
        if allow:
            response = {"behavior": "allow", "updatedInput": data}
            send("state", state="working")
        else:
            response = {"behavior": "deny", "message": "The person chose not to allow this. Ask what they want instead."}
        self._write({"type": "control_response",
                     "response": {"subtype": "success", "request_id": request_id, "response": response}})

    def cancel(self):
        for rid in list(self.pending):
            self.answer(rid, False)
        if self.alive() and self.busy:
            self._write({"type": "control_request", "request_id": self._rid(), "request": {"subtype": "interrupt"}})

    def stop(self):
        if self.proc:
            try:
                self.proc.stdin.close()
            except OSError:
                pass
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None
        self.busy = False
        self.pending.clear()

    def _read(self, proc):
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except ValueError:
                log("not json:", line[:200])
                continue
            try:
                self._handle(msg)
            except Exception as e:  # one odd message must not stop the conversation
                log("handle failed:", repr(e), line[:200])
        if proc is self.proc and self.busy:
            self.busy = False
            send("error", text=friendly_error("Claude stopped unexpectedly."))
        log("claude exited", proc.poll())

    def _handle(self, msg):
        kind = msg.get("type")
        if kind == "stream_event":
            event = msg.get("event") or {}
            if event.get("type") == "message_start":
                self.text = ""
            elif event.get("type") == "content_block_delta":
                delta = event.get("delta") or {}
                if delta.get("type") == "text_delta":
                    self.text += delta.get("text", "")
                    send("text", text=self.text.strip())
        elif kind == "assistant":
            for block in (msg.get("message") or {}).get("content") or []:
                if block.get("type") == "tool_use":
                    title, _ = describe_tool(block.get("name", ""), block.get("input"))
                    send("activity", text=title + "…")
                    send("state", state="working")
                elif block.get("type") == "text" and block.get("text", "").strip():
                    self.text = block["text"]
                    send("text", text=self.text.strip())
        elif kind == "control_request":
            request = msg.get("request") or {}
            if request.get("subtype") == "can_use_tool":
                rid = msg.get("request_id")
                self.pending[rid] = request.get("input") or {}
                title, detail = describe_tool(request.get("tool_name", ""), request.get("input"))
                send("approve", id=rid, title=request.get("title") or title, detail=detail)
            else:
                self._write({"type": "control_response", "response": {
                    "subtype": "error", "request_id": msg.get("request_id"), "error": "not supported"}})
        elif kind == "result":
            self.busy = False
            self.last_used = time.time()
            text = (msg.get("result") or self.text or "").strip()
            if msg.get("is_error") or (msg.get("subtype") not in (None, "success")):
                errors = msg.get("errors") or []
                send("error", text=friendly_error(text or " ".join(map(str, errors))))
            else:
                send("done", text=text)
                if self.on_done:
                    self.on_done(text, self.spoken)
            send("state", state="idle")


# ---------------------------------------------------------------- voice

def voice_env():
    env = dict(os.environ)
    lib = os.path.join(VOICE, "sherpa", "lib")
    env["LD_LIBRARY_PATH"] = lib + (":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else "")
    return env


def tts_files(lang):
    tts = os.path.join(VOICE, "tts")
    files = {
        "bin": os.path.join(VOICE, "sherpa", "bin", "sherpa-onnx-offline-tts"),
        "model": os.path.join(tts, f"{lang}.onnx"),
        "tokens": os.path.join(tts, f"{lang}-tokens.txt"),
        "data": os.path.join(tts, "espeak-ng-data"),
    }
    return files if all(os.path.exists(p) for p in files.values()) else None


def wake_files():
    kws = os.path.join(VOICE, "kws")
    files = {
        "bin": os.path.join(VOICE, "sherpa", "bin", "sherpa-onnx-keyword-spotter"),
        "encoder": os.path.join(kws, "encoder.int8.onnx"),
        "decoder": os.path.join(kws, "decoder.int8.onnx"),
        "joiner": os.path.join(kws, "joiner.int8.onnx"),
        "tokens": os.path.join(kws, "tokens.txt"),
        "keywords": os.path.join(HERE, "wake-words.txt"),
    }
    return files if all(os.path.exists(p) for p in files.values()) else None


def voice_files(hearing="accurate"):
    """The hearing model: "accurate" is Whisper small (much better Persian), "fast" is Whisper base."""
    sherpa = os.path.join(VOICE, "sherpa")
    for size in (("small", "base") if hearing == "accurate" else ("base", "small")):
        model = os.path.join(VOICE, "whisper" if size == "base" else "whisper-small")
        files = {
            "bin": os.path.join(sherpa, "bin", "sherpa-onnx-offline"),
            "lib": os.path.join(sherpa, "lib"),
            "encoder": os.path.join(model, f"{size}-encoder.int8.onnx"),
            "decoder": os.path.join(model, f"{size}-decoder.int8.onnx"),
            "tokens": os.path.join(model, f"{size}-tokens.txt"),
        }
        if all(os.path.exists(p) for p in files.values()):
            return files
    return None


def recorder():
    """Raw 16 kHz mono 16-bit audio on stdout from whatever this PC has (PipeWire/PulseAudio/ALSA)."""
    if os.environ.get("AIW_RECORDER"):  # tests play a file instead of the microphone
        return os.environ["AIW_RECORDER"].split()
    if shutil.which("parecord"):
        return ["parecord", "--raw", "--rate=16000", "--channels=1", "--format=s16le", "--latency-msec=50"]
    if shutil.which("arecord"):
        return ["arecord", "-q", "-t", "raw", "-f", "S16_LE", "-r", "16000", "-c", "1"]
    if shutil.which("pw-record"):
        return ["pw-record", "--rate", "16000", "--channels", "1", "--format", "s16", "-"]
    return None


def transcribe(path, hearing="accurate", language="auto"):
    files = voice_files(hearing)
    if not files:
        return ""
    env = voice_env()
    cmd = [files["bin"], "--whisper-encoder=" + files["encoder"], "--whisper-decoder=" + files["decoder"],
           "--tokens=" + files["tokens"], "--whisper-task=transcribe"]
    if language in ("fa", "en"):
        cmd.append("--whisper-language=" + language)
    cmd += ["--num-threads=" + str(max(1, min(4, os.cpu_count() or 2))), path]
    r = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=120)
    out = r.stdout + "\n" + r.stderr
    for line in out.splitlines():
        line = line.strip()
        if line.startswith("{") and '"text"' in line:
            try:
                return json.loads(line).get("text", "").strip()
            except ValueError:
                m = re.search(r'"text"\s*:\s*"((?:[^"\\]|\\.)*)"', line)
                if m:
                    return json.loads('"' + m.group(1) + '"').strip()
    log("no text from sherpa-onnx:", r.returncode, out[-500:])
    return ""


class Listener:
    CHUNK = 3200  # 100 ms of 16 kHz 16-bit mono

    def __init__(self, on_text, conf=None):
        self.on_text = on_text
        self.conf = conf if conf is not None else {}
        self.stopping = threading.Event()
        self.discard = False
        self.ask_after = True  # False for the welcome tour's microphone test
        self.thread = None

    def busy(self):
        return self.thread is not None and self.thread.is_alive()

    def start(self, ask=True):
        if self.busy():
            return
        self.ask_after = ask
        cmd = recorder()
        if not cmd or not voice_files():
            send("error", text="Voice isn't installed. Run AI Workspace's Setup.sh again.")
            return
        self.stopping.clear()
        self.discard = False
        self.thread = threading.Thread(target=self._run, args=(cmd,), daemon=True)
        self.thread.start()

    def stop(self):
        """Stop listening and use what was said so far."""
        self.stopping.set()

    def cancel(self):
        """Stop listening and forget it (the person started typing)."""
        self.discard = True
        self.stopping.set()

    def _run(self, cmd):
        send("state", state="listening")
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        audio = bytearray()
        noise = []
        speaking = False
        quiet = loud = 0
        started = time.time()
        try:
            while not self.stopping.is_set():
                chunk = proc.stdout.read(self.CHUNK)
                if not chunk:
                    break
                audio += chunk
                samples = array.array("h", chunk[: len(chunk) // 2 * 2])
                rms = math.sqrt(sum(s * s for s in samples) / max(1, len(samples))) / 32768.0
                send("level", value=round(min(1.0, rms * 9), 3))
                if len(noise) < 4:
                    noise.append(rms)
                    continue
                threshold = max(0.012, sorted(noise)[len(noise) // 2] * 3)
                if rms > threshold:
                    loud += 1
                    quiet = 0
                    if loud >= 2:
                        speaking = True
                else:
                    loud = 0
                    quiet += 1
                elapsed = time.time() - started
                if (speaking and quiet >= 12) or elapsed > 15 or (not speaking and elapsed > 7):
                    break
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
        send("level", value=0)
        if self.discard or (self.stopping.is_set() and not speaking and len(audio) < 16000):
            send("state", state="idle")
            return
        if not speaking and not self.stopping.is_set():
            send("heard", text="")
            send("state", state="idle")
            return
        send("state", state="transcribing")
        fd, path = tempfile.mkstemp(prefix="aiw-voice-", suffix=".wav")
        os.close(fd)
        try:
            with wave.open(path, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(16000)
                w.writeframes(bytes(audio))
            text = transcribe(path, self.conf.get("hearing", "accurate"), self.conf.get("hearlang", "auto"))
        except (OSError, subprocess.SubprocessError) as e:
            log("transcribe failed:", e)
            text = ""
        finally:
            os.unlink(path)
        send("heard", text=text)
        if text and self.ask_after:
            self.on_text(text, True)
        elif not self.ask_after:
            send("state", state="idle")
        else:
            send("state", state="idle")


# ---------------------------------------------------------------- talking back

def player():
    if os.environ.get("AIW_PLAYER"):  # tests
        return os.environ["AIW_PLAYER"].split()
    for cmd in (["pw-play"], ["paplay"], ["aplay", "-q"]):
        if shutil.which(cmd[0]):
            return cmd
    return None


def speakable(text):
    """Plain words to read out: no markdown, no links, not too long."""
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"[*_#`>|~]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:600]


def language_of(text):
    persian = len(re.findall(r"[؀-ۿ]", text))
    latin = len(re.findall(r"[A-Za-z]", text))
    return "fa" if persian >= latin else "en"


def synthesize(text, out, voice="auto"):
    lang = language_of(text) if voice == "auto" else voice
    files = tts_files(lang) or tts_files("fa") or tts_files("en")
    if not files:
        return False
    cmd = [files["bin"], "--vits-model=" + files["model"], "--vits-tokens=" + files["tokens"],
           "--vits-data-dir=" + files["data"], "--num-threads=2", "--output-filename=" + out, text]
    r = subprocess.run(cmd, capture_output=True, text=True, env=voice_env(), timeout=120)
    if r.returncode != 0 or not os.path.exists(out) or os.path.getsize(out) < 1000:
        log("tts failed:", r.returncode, (r.stdout + r.stderr)[-400:])
        return False
    return True


class Speaker:
    def __init__(self):
        self.proc = None
        self.voice = "auto"
        self.generation = 0
        self.lock = threading.Lock()

    def available(self):
        return bool((tts_files("fa") or tts_files("en")) and player())

    def busy(self):
        return self.proc is not None and self.proc.poll() is None

    def speak(self, text):
        text = speakable(text)
        if not text or not self.available():
            return
        with self.lock:
            self.generation += 1
            gen = self.generation
        threading.Thread(target=self._run, args=(text, gen), daemon=True).start()

    def _run(self, text, gen):
        fd, path = tempfile.mkstemp(prefix="aiw-say-", suffix=".wav")
        os.close(fd)
        try:
            if not synthesize(text, path, self.voice) or gen != self.generation:
                return
            send("speaking", on=True)
            with self.lock:
                if gen != self.generation:
                    return
                self.proc = subprocess.Popen(player() + [path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.proc.wait()
        except (OSError, subprocess.SubprocessError) as e:
            log("speak failed:", e)
        finally:
            os.unlink(path)
            if gen == self.generation:
                send("speaking", on=False)

    def stop(self):
        with self.lock:
            self.generation += 1
            if self.busy():
                self.proc.terminate()
        self.proc = None


# ---------------------------------------------------------------- "Hey Claude"

def as_16k_mono(path):
    """The keyword spotter wants 16 kHz mono 16-bit; the microphone already gives that, files may not."""
    with wave.open(path, "rb") as w:
        rate, channels, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        frames = w.readframes(w.getnframes())
    if (rate, channels, width) == (16000, 1, 2):
        return path
    if width != 2:
        return path
    data = array.array("h", frames)
    if channels > 1:
        data = array.array("h", (int(sum(data[i:i + channels]) / channels) for i in range(0, len(data), channels)))
    n = int(len(data) * 16000 / rate)
    step = rate / 16000
    out = array.array("h", (data[min(len(data) - 1, int(i * step))] for i in range(n)))
    fd, new = tempfile.mkstemp(prefix="aiw-16k-", suffix=".wav")
    os.close(fd)
    with wave.open(new, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(out.tobytes())
    return new


def heard_wake_word(path):
    files = wake_files()
    if not files:
        return False
    audio = as_16k_mono(path)
    try:
        cmd = [files["bin"], "--encoder=" + files["encoder"], "--decoder=" + files["decoder"],
               "--joiner=" + files["joiner"], "--tokens=" + files["tokens"], "--keywords-file=" + files["keywords"],
               "--num-threads=1", "--max-active-paths=4", "--keywords-threshold=0.15", "--keywords-score=1.5", audio]
        r = subprocess.run(cmd, capture_output=True, text=True, env=voice_env(), timeout=30)
    finally:
        if audio != path:
            os.unlink(audio)
    if os.environ.get("AIW_DEBUG"):
        log("keyword spotter:", r.returncode, (r.stdout + r.stderr)[-1500:])
    return "HEY_CLAUDE" in (r.stdout + r.stderr)


class WakeWord:
    """Listens all the time (on this PC only) and says "wake" when it hears "Hey Claude"."""
    CHUNK = 3200  # 100 ms
    WINDOW = 22   # look at the last 2.2 s

    def __init__(self, paused):
        self.paused = paused  # a function: True while listening, speaking or not wanted
        self.stopping = threading.Event()

    def available(self):
        return bool(wake_files() and recorder())

    def running(self):
        return not self.stopping.is_set() and getattr(self, "thread", None) is not None and self.thread.is_alive()

    def start(self):
        if self.running():
            return
        self.stopping = threading.Event()
        self.thread = threading.Thread(target=self._run, args=(self.stopping,), daemon=True)
        self.thread.start()

    def stop(self):
        self.stopping.set()

    def _run(self, stopping):
        self.stopping = stopping
        while not self.stopping.is_set():
            proc = subprocess.Popen(recorder(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            try:
                self._listen(proc)
            except (OSError, subprocess.SubprocessError) as e:
                log("wake word:", e)
            finally:
                proc.terminate()
            if not self.stopping.is_set():
                time.sleep(5)  # the microphone went away (unplugged, asleep): try again soon

    def _listen(self, proc):
        chunks = []
        noise = []
        active = since_check = 0
        cooldown_until = 0.0
        while not self.stopping.is_set():
            chunk = proc.stdout.read(self.CHUNK)
            if not chunk:
                return
            chunks = (chunks + [chunk])[-self.WINDOW:]
            samples = array.array("h", chunk[: len(chunk) // 2 * 2])
            rms = math.sqrt(sum(x * x for x in samples) / max(1, len(samples))) / 32768.0
            if len(noise) < 30:
                noise.append(rms)
            floor = sorted(noise)[len(noise) // 2]
            if rms > max(0.01, floor * 3):
                active = 8  # someone is talking: keep checking for 0.8 s after
            elif active:
                active -= 1
            if not noise or active == 0 or self.paused() or time.time() < cooldown_until:
                since_check = 0
                continue
            since_check += 1
            if since_check < 6 or len(chunks) < 10:
                continue
            since_check = 0
            fd, path = tempfile.mkstemp(prefix="aiw-wake-", suffix=".wav")
            os.close(fd)
            try:
                with wave.open(path, "wb") as w:
                    w.setnchannels(1)
                    w.setsampwidth(2)
                    w.setframerate(16000)
                    w.writeframes(b"".join(chunks))
                if heard_wake_word(path) and not self.paused():
                    cooldown_until = time.time() + 3
                    chunks = []
                    send("wake")
            finally:
                os.unlink(path)


def main():
    if len(sys.argv) >= 3 and sys.argv[1] == "--transcribe":  # --transcribe FILE [accurate|fast] [auto|fa|en]
        print(transcribe(*sys.argv[2:5]))
        return
    if len(sys.argv) == 4 and sys.argv[1] == "--say":
        sys.exit(0 if synthesize(sys.argv[2], sys.argv[3]) else 1)
    if len(sys.argv) == 3 and sys.argv[1] == "--wake":
        print("yes" if heard_wake_word(sys.argv[2]) else "no")
        return
    conf = settings()
    claude = Claude()
    speaker = Speaker()
    listener = Listener(claude.ask, conf)
    wake = WakeWord(paused=lambda: listener.busy() or speaker.busy())

    def apply(new):
        """Use the settings now; "4lii's Taste" sends "settings" after every change."""
        conf.clear()
        conf.update(new)
        speaker.voice = conf["voice"]
        style = DETAILED if conf["answers"] == "detailed" else STYLE
        allowed = allowed_tools(conf)
        if (style, allowed, conf["memory"], conf["access"]) != (claude.style, claude.allowed, claude.memory, claude.mode):
            claude.style, claude.allowed, claude.memory, claude.mode = style, allowed, conf["memory"], conf["access"]
            if not claude.busy:
                claude.stop()  # the next question starts with the new settings
        if conf["enabled"] and conf["wake"] and wake.available():
            wake.start()
        else:
            wake.stop()
        send("ready", voice=bool(voice_files(conf["hearing"]) and recorder()),
             accurate=bool(voice_files("accurate") and "small" in voice_files("accurate")["encoder"]), speak=conf["speak"] and speaker.available(),
             wake=wake.running() or (conf["enabled"] and conf["wake"] and wake.available()), screen=conf["screen"],
             can_speak=speaker.available(), can_wake=wake.available())

    claude.on_done = lambda text, spoken: speaker.speak(text) if spoken and conf["speak"] else None
    apply(settings())
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        kind = msg.get("type")
        if kind == "ask" and (msg.get("text") or "").strip():
            listener.cancel()
            speaker.stop()
            threading.Thread(target=claude.ask, args=(msg["text"].strip(),), daemon=True).start()
        elif kind == "approve":
            claude.answer(msg.get("id"), bool(msg.get("allow")))
        elif kind == "listen":
            speaker.stop()
            listener.start(ask=not msg.get("test"))
        elif kind == "stop":
            listener.stop()
        elif kind == "cancel":
            listener.cancel()
            speaker.stop()
            claude.cancel()
        elif kind == "quiet":
            listener.cancel()
            speaker.stop()
        elif kind == "screen":
            path = msg.get("path") or ""
            claude.screen = (path, time.time()) if conf["screen"] and os.path.exists(path) else None
        elif kind == "selection":
            text = (msg.get("text") or "").strip()
            claude.selection = text[:4000] if conf["selection"] and text else None
        elif kind == "files":
            claude.files = [p for p in msg.get("paths") or [] if isinstance(p, str)][:20] or None
        elif kind == "say":  # a reminder is due: read it out if Claude talks back
            if conf["speak"] and (msg.get("text") or "").strip():
                speaker.speak(msg["text"])
        elif kind == "forget":
            try:
                with open(MEMORY, "w", encoding="utf-8") as f:
                    f.write("")
            except OSError:
                pass
            claude.stop()
        elif kind == "reset":
            claude.stop()
        elif kind == "settings":
            apply(settings())
    wake.stop()
    speaker.stop()
    claude.stop()


if __name__ == "__main__":
    main()
