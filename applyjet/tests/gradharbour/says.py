"""What the stand-ins for the AIs (claude.py, codex.py) answer to a page: the part that it asks for, in the right shape. plan: the JSON file that they read.
  "answers"  what is said about the questions of a form
  "of"       {word: {"CV": text, "LETTER": text}}: who has this word in their conversation answers with this text. With two of these words there: with both texts
  "slow"     {word: seconds}: a page in a conversation with this word gets its answer so much later, and that is written down too"""
import json
import os
import time

ME = f"{os.getpid()}-{time.time_ns()}"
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


def note(plan, **d):
    """Write down what we were given. Each process has a file of its own, because several of them run at the same time."""
    with open(f"{plan['heard']}.{ME}", "a", encoding="utf-8") as f:
        f.write(json.dumps({"at": time.time(), **d}) + "\n")


def answer(text, plan, talk=""):
    """text: the page. talk: everything that was said in this conversation."""
    kind = next((k for k in ("EVALUATION", "CV", "LETTER", "ANSWERS") if f"part === {k} ===" in text), "CV")
    own = "\n".join(x[kind] for word, x in plan.get("of", {}).items() if word in talk and kind in x)
    said = own or {"EVALUATION": JUDGED, "LETTER": "Dear Hiring Team,", "ANSWERS": plan.get("answers", "")}.get(kind, "# CV")
    if plan.get("slow"):
        time.sleep(max((seconds for word, seconds in plan["slow"].items() if word in talk), default=0))
        note(plan, done=kind)
    return f"=== {kind} ===\n{said}\n=== END ==="
