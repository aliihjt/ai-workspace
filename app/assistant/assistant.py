#!/usr/bin/env python3
"""Claude for the desktop overlay: talks to Claude Code and listens to the microphone.

The GNOME Shell extension (app/shell/claude@aiworkspace) starts this once and talks to it
with one JSON object per line on stdin/stdout.

  in:  ask {text}   approve {id, allow}   listen   stop   cancel   reset
  out: ready {voice}   state {state: idle|listening|transcribing|thinking|working}   level {value 0..1}
       heard {text}   text {text}   activity {text}   approve {id, title, detail}   done {text}   error {text}

Only the Python standard library is used (Zorin has Python 3; nothing to install).
Speech-to-text runs on this PC (sherpa-onnx + Whisper from GitHub): no Google, no cloud.

Also:  assistant.py --transcribe FILE.wav   (prints what it hears; CI uses it)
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
IDLE_SECONDS = 300  # a new question after 5 quiet minutes starts a fresh conversation, like Siri

STYLE = (
    "You are speaking through a Siri-like panel that rises from the desktop when the person holds the "
    "Windows key. Keep answers short: one to three plain sentences, no headings, tables or code blocks "
    "unless they ask. Answer in the language they used (often Persian). When you do something on the PC, "
    "say in a few words what you did."
)

_out_lock = threading.Lock()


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
        self.lock = threading.Lock()
        self.pending = {}      # request_id -> tool input, waiting for Allow / Don't allow
        self.text = ""
        self.busy = False
        self.last_used = 0.0
        self.counter = 0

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
               "--include-partial-messages", "--permission-prompt-tool", "stdio", "--append-system-prompt", STYLE]
        env = dict(os.environ, DISABLE_AUTOUPDATER="1")
        log("starting", " ".join(cmd[:2]))
        self.proc = subprocess.Popen(cmd, cwd=AI, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=sys.stderr, text=True, encoding="utf-8", bufsize=1)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
        self._write({"type": "control_request", "request_id": self._rid(),
                     "request": {"subtype": "initialize", "hooks": None}})

    def ask(self, text):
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
            send("state", state="idle")


# ---------------------------------------------------------------- voice

def voice_files():
    sherpa = os.path.join(VOICE, "sherpa")
    model = os.path.join(VOICE, "whisper")
    files = {
        "bin": os.path.join(sherpa, "bin", "sherpa-onnx-offline"),
        "lib": os.path.join(sherpa, "lib"),
        "encoder": os.path.join(model, "base-encoder.int8.onnx"),
        "decoder": os.path.join(model, "base-decoder.int8.onnx"),
        "tokens": os.path.join(model, "base-tokens.txt"),
    }
    ok = all(os.path.exists(p) for p in files.values())
    return files if ok else None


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


def transcribe(path):
    files = voice_files()
    if not files:
        return ""
    env = dict(os.environ)
    env["LD_LIBRARY_PATH"] = files["lib"] + (":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else "")
    cmd = [files["bin"], "--whisper-encoder=" + files["encoder"], "--whisper-decoder=" + files["decoder"],
           "--tokens=" + files["tokens"], "--whisper-task=transcribe",
           "--num-threads=" + str(max(1, min(4, os.cpu_count() or 2))), path]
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

    def __init__(self, on_text):
        self.on_text = on_text
        self.stopping = threading.Event()
        self.discard = False
        self.thread = None

    def busy(self):
        return self.thread is not None and self.thread.is_alive()

    def start(self):
        if self.busy():
            return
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
            text = transcribe(path)
        except (OSError, subprocess.SubprocessError) as e:
            log("transcribe failed:", e)
            text = ""
        finally:
            os.unlink(path)
        send("heard", text=text)
        if text:
            self.on_text(text)
        else:
            send("state", state="idle")


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--transcribe":
        print(transcribe(sys.argv[2]))
        return
    claude = Claude()
    listener = Listener(claude.ask)
    send("ready", voice=bool(voice_files() and recorder()))
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        kind = msg.get("type")
        if kind == "ask" and (msg.get("text") or "").strip():
            listener.cancel()
            threading.Thread(target=claude.ask, args=(msg["text"].strip(),), daemon=True).start()
        elif kind == "approve":
            claude.answer(msg.get("id"), bool(msg.get("allow")))
        elif kind == "listen":
            listener.start()
        elif kind == "stop":
            listener.stop()
        elif kind == "cancel":
            listener.cancel()
            claude.cancel()
        elif kind == "reset":
            claude.stop()
    claude.stop()


if __name__ == "__main__":
    main()
