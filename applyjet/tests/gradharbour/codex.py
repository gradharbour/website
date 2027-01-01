"""A stand-in for OpenAI's program Codex, for the tests of gradharbour/minds.py and pc.py. It speaks the events of `codex exec --json` (codex-cli 0.169.0) and
writes down every message it was given. FAKE_CODEX names a JSON file: {"heard": <file>, "next": [...], "in": true}, more of it in says.py. next: how it answers
the next messages, "" is a good answer. in: true, false, or "key" for somebody who is logged in with a key that is paid by use."""
import json
import os
import pathlib
import sys
import time

import says

for stream in (sys.stdin, sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8")
FILE = pathlib.Path(os.environ["FAKE_CODEX"])
plan = json.loads(FILE.read_text(encoding="utf-8"))


def say(kind, **m):
    print(json.dumps({"type": kind, **m}), flush=True)


def item(kind, state="completed", **m):
    say("item." + state, item={"id": "item_1", "type": kind, **m})


def failed(text):
    say("error", message=text)
    say("turn.failed", error={"message": text})
    sys.exit(1)


def at(seconds):
    """A time as Codex says it: 3:45 PM today, else Jan 2nd, 2027 3:45 PM."""
    then, now = time.localtime(time.time() + seconds), time.localtime()
    clock, day = time.strftime("%I:%M %p", then).lstrip("0"), then.tm_mday
    end = "th" if 10 < day < 14 else {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
    return clock if then[:3] == now[:3] else f"{time.strftime('%b', then)} {day}{end}, {then.tm_year} {clock}"


if sys.argv[1:] == ["login", "status"]:
    on = plan.get("in", True)
    print("Not logged in" if not on else "Logged in using an API key - sk-made***up" if on == "key" else "Logged in using ChatGPT", file=sys.stderr)
    sys.exit(0 if on else 1)
text = sys.stdin.read()
if not text:                                                     # it was started for a question that never came (ChatGPT.warm)
    print("No prompt provided via stdin.", file=sys.stderr)
    sys.exit(1)
plan = json.loads(FILE.read_text(encoding="utf-8"))              # it may have waited for this question since before the test changed the plan
says.note(plan, text=text, args=sys.argv[1:], folder=os.listdir("."), env=sorted(k for k in os.environ if k.startswith(("GRADHARBOUR_", "APPLYJET_", "ANTHROPIC_", "CLAUDE", "OPENAI_", "CODEX_"))))
how = plan["next"].pop(0) if plan.get("next") else None
if how is not None:                                              # else nothing is written: several of us may read the file at this moment
    FILE.write_text(json.dumps(plan), encoding="utf-8")
how = how or ""
if how == "old":
    print("Error: Unknown feature flag: sleep_tool", file=sys.stderr)
    sys.exit(1)
if how == "off":
    sys.exit(1)
say("thread.started", thread_id="made-up")
item("error", message="Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable `features.code_mode_host` and install `codex-code-mode-host`.")
say("turn.started")
if how == "hang":
    time.sleep(3)
    pathlib.Path(plan["heard"]).with_name("late.txt").touch()
if how == "out":
    for n in range(1, 6):
        say("error", message=f"Reconnecting... {n}/5 (unexpected status 401 Unauthorized: Missing bearer or basic authentication in header)")
    failed("unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://chatgpt.com/backend-api/codex/responses")
if how.startswith("limit"):
    failed("You've hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), " + (f"or try again at {at(float(how[5:]))}." if how[5:] else "or try again later."))
if how == "busy":
    failed("Selected model is at capacity. Please try a different model.")
if how == "tool":
    item("command_execution", "started", command="dir", aggregated_output="", status="in_progress")
if how == "helper":
    item("collab_tool_call", tool="wait", status="completed")
answer = how if how.startswith(("===", "{")) else says.answer(text.split("=== NOW ANSWER THIS ===\n")[-1], plan, text)      # the whole answer, word for word
item("reasoning", text="Thinks about it")
item("agent_message", text="I read the page first.")
item("agent_message", text=answer[:-20] if how == "cut" else answer)
say("turn.completed", usage={"input_tokens": 1, "cached_input_tokens": 0, "output_tokens": 1})
