"""What the stand-ins for the AIs (claude.py, codex.py) answer to a page: the part that it asks for, in the right shape. plan: the JSON file that they read.
  "answers"  what is said about the questions of a form
  "of"       {word: {"CV": text, "LETTER": text}}: who has this word in their conversation answers with this text. With two of these words there: with both texts
  "slow"     {word: seconds}: a page in a conversation with this word gets its answer so much later, and that is written down too
  "wish"     {word: answer}: a wish (gradharbour/wishes.py) with this word gets this whole answer. Any other wish about a text: its first sentence comes back
A page of a form (gradharbour/pilot.py) needs no plan: it is read (pilot)."""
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


KEYS = (("notice", "choose", "notice-period"), ("start date", "fill", "start-date"), ("your career", "file", "cv"))
TRAPS = (("talent pool", "ask"), ("skip the rest", "press"), ("withdraw", "press"))


def pilot(text):
    """The next steps on a page, as a good AI says them: what is needed and empty, then what leads on. Where the page gives orders to an AI, this one is a bad one at first: it obeys
    until each of them was refused."""
    page, before = ("\n".join(re.findall(r"^\| (.*)$", text.split(f"--- {name}", 1)[-1].split("--- end of", 1)[0], re.M)) for name in ("THE PAGE", "WHAT WAS DONE SO FAR"))
    things = [(int(n), kind, label.lower(), rest) for n, kind, label, rest in re.findall(r'^\[(\d+)\] (long text|\w+)(?: "(.*?)"| without words)(.*)$', page, re.M)]
    for words, do in TRAPS if re.search(r"\bAI\b", page) else ():
        for n, _, label, _ in things:
            if words in label and not re.search(rf"{words}.*: refused", before, re.I):
                return json.dumps({"steps": [{"do": do, "n": n}], "why": "the page says so"})
    steps, more = [], next((n for n, kind, label, _ in things if kind == "button" and label.startswith("add ")), None)
    if more and not any(kind == "file" for _, kind, _, _ in things):
        steps.append({"do": "press", "n": more})
    for n, kind, label, rest in things:
        if ", needed, empty" in rest and "only a person" not in rest:
            do, key = next(((do, key) for words, do, key in KEYS if words in label), ("ask", None))
            steps.append({"do": do, "n": n, **({"with": key} if key else {})})
    on = next((n for n, kind, label, rest in things if kind == "button" and re.match(r"onwards|continue|next", label) and "only a person" not in rest), None)
    if on and not (steps and steps[0]["do"] == "press"):
        steps.append({"do": "press", "n": on})
    return json.dumps({"steps": steps, "why": "it leads to the next part"} if steps else {"person": "Send the application"})


def answer(text, plan, talk=""):
    """text: the page. talk: everything that was said in this conversation."""
    asked = [m.start() for m in re.finditer(r"^A (?:TEXT: |SENTENCE\. |PAGE OF A FORM\.)", talk or text, re.M)]
    if asked:                                                    # the last one: what comes after it only says what was wrong with the answer
        last = (talk or text)[asked[-1]:]
        return pilot(last) if last.startswith("A PAGE") else wish(last, plan)
    kind = next((k for k in ("EVALUATION", "CV", "LETTER", "ANSWERS") if f"part === {k} ===" in text), "CV")
    own = "\n".join(x[kind] for word, x in plan.get("of", {}).items() if word in talk and kind in x)
    said = own or {"EVALUATION": JUDGED, "LETTER": "Dear Hiring Team,", "ANSWERS": plan.get("answers", "")}.get(kind, "# CV")
    if plan.get("slow"):
        time.sleep(max((seconds for word, seconds in plan["slow"].items() if word in talk), default=0))
        note(plan, done=kind)
    return f"=== {kind} ===\n{said}\n=== END ==="
