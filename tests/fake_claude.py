#!/usr/bin/env python3
"""Stands in for `claude` in stream-json mode, for the assistant tests (no account needed).

A question with "open" in it asks permission for a Bash command first; one with "login" fails like
a signed-out Claude Code. It checks the flags the assistant must pass.
"""
import json
import os
import sys

need = ["--output-format", "stream-json", "--input-format", "--permission-prompt-tool", "stdio", "--verbose"]
missing = [a for a in need if a not in sys.argv]
if missing:
    print(json.dumps({"type": "result", "subtype": "error", "is_error": True, "result": f"missing {missing}"}),
          flush=True)
    sys.exit(2)


def out(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def say(text):
    out({"type": "stream_event", "event": {"type": "message_start"}})
    for word in text.split(" "):
        out({"type": "stream_event", "event": {"type": "content_block_delta",
                                               "delta": {"type": "text_delta", "text": word + " "}}})
    out({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}})


initialized = False
waiting = None
for line in sys.stdin:
    msg = json.loads(line)
    if msg["type"] == "control_request" and msg["request"]["subtype"] == "initialize":
        initialized = True
        out({"type": "control_response", "response": {"subtype": "success", "request_id": msg["request_id"],
                                                      "response": {}}})
        out({"type": "system", "subtype": "init", "session_id": "s1",
             "tools": ["Bash", "Read", "mcp__claude_ai_My_AI_Bridge__bridge_context",
                       "mcp__claude_ai_My_AI_Bridge__bridge_save"]})
    elif msg["type"] == "control_request" and msg["request"]["subtype"] == "interrupt":
        out({"type": "result", "subtype": "error_during_execution", "is_error": True, "result": "interrupted"})
    elif msg["type"] == "user":
        assert initialized, "initialize must come first"
        text = msg["message"]["content"]
        if "selected when they called you" in text:
            answer = "Hello everyone." if "translate" in text else "You selected some text."
            say(answer)
            out({"type": "result", "subtype": "success", "is_error": False, "result": answer})
        elif "files they chose" in text:
            say("You chose a file.")
            out({"type": "result", "subtype": "success", "is_error": False, "result": "You chose a file."})
        elif "which mode" in text:
            mode = sys.argv[sys.argv.index("--permission-mode") + 1] if "--permission-mode" in sys.argv else "default"
            out({"type": "result", "subtype": "success", "is_error": False, "result": mode})
        elif "which tools" in text:
            tools = sys.argv[sys.argv.index("--allowedTools") + 1]
            out({"type": "result", "subtype": "success", "is_error": False, "result": tools})
        elif "remember with the bridge" in text:  # the shared memory, under a name not known at start
            waiting = "req-bridge"
            out({"type": "control_request", "request_id": waiting, "request": {
                "subtype": "can_use_tool", "tool_name": "mcp__claude_ai_My_AI_Bridge__bridge_context",
                "input": {"topic": "the PC"}}})
        elif "which are off" in text:
            off = sys.argv[sys.argv.index("--disallowedTools") + 1] if "--disallowedTools" in sys.argv else "none"
            out({"type": "result", "subtype": "success", "is_error": False, "result": off})
        elif "notifications waiting on their desktop (oldest first)" in text or "no notifications are waiting" in text:
            answer = ("Nothing waiting." if "no notifications are waiting" in text else
                      " | ".join(line.strip().rstrip(")") for line in text.split("\n") if " · " in line))
            out({"type": "result", "subtype": "success", "is_error": False, "result": answer})
        elif "notifications are waiting on their desktop; they are listed in" in text:
            out({"type": "result", "subtype": "success", "is_error": False, "result": "Notifications offered."})
        elif "Customize your OS how you want" in text:
            say("Customizing.")
            out({"type": "result", "subtype": "success", "is_error": False, "result": "Customizing."})
        elif "your instructions" in text:
            prompt = sys.argv[sys.argv.index("--append-system-prompt") + 1]
            out({"type": "result", "subtype": "success", "is_error": False, "result": prompt})
        elif "your path" in text:
            out({"type": "result", "subtype": "success", "is_error": False, "result": os.environ.get("PATH", "")})
        elif "what do you remember" in text:
            prompt = sys.argv[sys.argv.index("--append-system-prompt") + 1]
            out({"type": "result", "subtype": "success", "is_error": False, "result": prompt.split("What you remember now:")[-1].strip()})
        elif "on my screen" in text and "screenshot of their screen" in text:
            say("I can see your screen.")
            out({"type": "result", "subtype": "success", "is_error": False, "result": "I can see your screen."})
        elif "login" in text:
            out({"type": "result", "subtype": "success", "is_error": True,
                 "result": "Invalid API key · Please run /login"})
        elif "open" in text:
            say("I'll open your Downloads folder.")
            out({"type": "assistant", "message": {"content": [
                {"type": "tool_use", "name": "Bash", "input": {"command": "xdg-open ~/Downloads",
                                                               "description": "Open the Downloads folder"}}]}})
            waiting = "req-1"
            out({"type": "control_request", "request_id": waiting, "request": {
                "subtype": "can_use_tool", "tool_name": "Bash",
                "input": {"command": "xdg-open ~/Downloads", "description": "Open the Downloads folder"}}})
        else:
            say("سلام! Hello from Claude.")
            out({"type": "result", "subtype": "success", "is_error": False, "result": "سلام! Hello from Claude."})
    elif msg["type"] == "control_response" and msg["response"]["request_id"] == waiting == "req-bridge":
        decision = msg["response"]["response"]
        result = "Remembered." if decision["behavior"] == "allow" else "Not allowed."
        out({"type": "result", "subtype": "success", "is_error": False, "result": result})
        waiting = None
    elif msg["type"] == "control_response" and msg["response"]["request_id"] == waiting:
        decision = msg["response"]["response"]
        assert decision["behavior"] in ("allow", "deny")
        if decision["behavior"] == "allow":
            assert decision["updatedInput"]["command"] == "xdg-open ~/Downloads"
            say("Done, the Downloads folder is open.")
            out({"type": "result", "subtype": "success", "is_error": False,
                 "result": "Done, the Downloads folder is open."})
        else:
            say("Okay, I didn't open it.")
            out({"type": "result", "subtype": "success", "is_error": False, "result": "Okay, I didn't open it."})
        waiting = None
