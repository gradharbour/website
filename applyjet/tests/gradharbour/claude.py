"""A stand-in for Claude Code, for tests/test_gradharbour_pc.py. It speaks the messages of `claude -p --output-format stream-json` and writes down every
message it was given. FAKE_CLAUDE names a JSON file: {"heard": <file>, "next": [...], "tools": [...]}. next: how it answers the next pages, "" is a good answer."""
import json
import os
import sys
import time

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")
FILE = os.environ["FAKE_CLAUDE"]
JUDGED = """SCORE: 4.4/5 | Confidence: High | Legitimacy: High Confidence
VERDICT: build
Why: Email and social media are proven, paid search is not.
Letter: no
Words: email marketing, seo, copywriting, canva, mailchimp, social media
Top gaps: 1. Paid search
Lead with: The newsletter

| Requirement | Importance | Match | Words of the advert | Proof in the facts, or the gap |
|---|---|---|---|---|
| Email | critical | Strong | "email campaigns" | Grew a newsletter |
| Social media | high | Strong | "social" | Ran four channels |
| Paid search | high | Missing | "Google Ads" | Not in the facts |"""


def plan():
    with open(FILE, encoding="utf-8") as f:
        return json.load(f)


def say(**m):
    print(json.dumps(m), flush=True)


def result(text, **more):
    say(type="result", **{"subtype": "success", "is_error": False, "result": text, "session_id": "made-up", **more})


if sys.argv[1:3] == ["auth", "status"]:
    on = plan().get("in", True)
    print(json.dumps({"loggedIn": on}))
    sys.exit(0 if on else 1)
if sys.argv[1:] == ["--version"]:
    print("2.1.308 (Claude Code)")
    sys.exit(0)
with open(plan()["heard"], "a", encoding="utf-8") as f:
    f.write(json.dumps({"args": sys.argv[1:], "folder": os.listdir("."), "env": sorted(k for k in os.environ if k.startswith(("GRADHARBOUR_", "APPLYJET_", "ANTHROPIC_")))}) + "\n")
for line in sys.stdin:
    text = json.loads(line)["message"]["content"][0]["text"]
    say(type="system", subtype="init", tools=plan().get("tools", []), mcp_servers=[], skills=[], slash_commands=[], model="made-up", session_id="made-up")
    with open(plan()["heard"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"text": text}) + "\n")
    if text.startswith("Answer with the one word"):
        result("ready")
        continue
    p = plan()
    how = p["next"].pop(0) if p.get("next") else ""
    with open(FILE, "w", encoding="utf-8") as f:
        json.dump(p, f)
    kind = next((k for k in ("EVALUATION", "CV", "LETTER", "ANSWERS") if f"part === {k} ===" in text), "CV")
    said = {"EVALUATION": JUDGED, "LETTER": "Dear Hiring Team,", "ANSWERS": p.get("answers", "")}.get(kind, "# CV")
    answer = f"=== {kind} ===\n{said}\n=== END ==="
    if how == "cut":
        result(answer[:-20])
    elif how == "paths":
        result(f"I read C:\\Users first.\n=== ../../evil.txt ===\nno\n{answer}\n=== FILE C:/evil.txt ===")
    elif how == "limit":
        say(type="rate_limit_event", rate_limit_info={"status": "rejected", "resetsAt": time.time() + 7200, "rateLimitType": "five_hour"})
        result("You've hit your limit", is_error=True)
    elif how == "out":
        result("Failed to authenticate. API Error: 401 Invalid authentication credentials", is_error=True)
    elif how == "busy":
        result("API Error: 529 Overloaded", is_error=True)
    elif how == "hang":
        time.sleep(600)
    elif how == "off":
        sys.exit(1)
    elif how.startswith("==="):                                  # the whole answer, word for word (tests/test_gradharbour_linkedin.py)
        result(how)
    else:
        result(answer)
