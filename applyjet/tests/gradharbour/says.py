"""What the stand-ins for the AIs (claude.py, codex.py) answer to a page: the part that it asks for, in the right shape. plan: the JSON file that they read.
  "answers"  what is said about the questions of a form
  "of"       {word: {"CV": text, "LETTER": text}}: who has this word in their conversation answers with this text. With two of these words there: with both texts
  "slow"     {word: seconds}: a page in a conversation with this word gets its answer so much later, and that is written down too
  "wish"     {word: answer}: a wish (gradharbour/wishes.py) with this word gets this whole answer. Any other wish about a text: its first sentence comes back"""
import json
import os
import re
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


def wish(text, plan):
    own = next((x for word, x in plan.get("wish", {}).items() if word in text), None)
    was = " ".join(re.findall(r"^\| (.*)$", text.split("--- THE TEXT AS IT STANDS")[-1], re.M))
    return own or ("=== TEXT ===\n" + was.split(". ")[0].rstrip(".") + ".\n=== END ===" if text.startswith("A TEXT") else "=== NO ===\nI do not know what you mean.\n=== END ===")


def answer(text, plan, talk=""):
    """text: the page. talk: everything that was said in this conversation."""
    asked = [m.start() for m in re.finditer(r"^A (?:TEXT: |SENTENCE\. )", talk or text, re.M)]
    if asked:                                                    # the last one: what comes after it only says what was wrong with the answer
        return wish((talk or text)[asked[-1]:], plan)
    kind = next((k for k in ("EVALUATION", "CV", "LETTER", "ANSWERS") if f"part === {k} ===" in text), "CV")
    own = "\n".join(x[kind] for word, x in plan.get("of", {}).items() if word in talk and kind in x)
    said = own or {"EVALUATION": JUDGED, "LETTER": "Dear Hiring Team,", "ANSWERS": plan.get("answers", "")}.get(kind, "# CV")
    if plan.get("slow"):
        time.sleep(max((seconds for word, seconds in plan["slow"].items() if word in talk), default=0))
        note(plan, done=kind)
    return f"=== {kind} ===\n{said}\n=== END ==="
