"""wish_texts.py: what one wish about a text needs of our checks (wishes.py), in a process of its own because they load packages. It is started while the AI still thinks, so nobody waits for that.
One line of JSON comes in after the other, and each gets a line back:

  {"facts": what a person confirmed}                    -> {"facts": as the AI may read them, without contact details, wishes and what nobody confirmed}
  {"text", "was", "name", "role", "company"}            -> {"doubts": what the new text says and neither the facts nor the old text do}
                                                           a few words each, such as a number, an employer, a tool, a degree or a language. The person decides about them
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "gradharbour")]
import one_role  # noqa: E402
import truth  # noqa: E402

MOST = 12                      # doubts. Who gets more than that reads the text anyway
# The checks know English: in another language every noun with a capital would be a doubt. Small words that tell which one it is.
ENGLISH = set("the and of to in a i with for my is was at as by on that this you your we our it from are have".split())
OTHER = set("und ich mit für eine einen nicht bei ist der zum zur et avec pour une dans les est je mes para una los con por mis sono gli che nella della uma não com oraz jestem się przez".split())


def lines(text):
    return [x for x in (re.sub(r"^\s*(?:[-*\u2022\u25aa\u25cf]|#{1,6})\s*", "", x).strip() for x in (text or "").splitlines()) if x]


def bullets(text):
    return "\n".join("- " + x for x in lines(text))


def english(text):
    words = re.findall(r"[^\W\d_]+", (text or "").lower())
    there = sum(x in OTHER for x in words)
    return there < 2 or there <= sum(x in ENGLISH for x in words)


def doubts(d, facts):
    """The old text counts like the facts: what stood there already is no news. The customer's own name and the role they write for are no claim either."""
    text, was = d.get("text") or "", d.get("was") or ""
    known = truth.record(f"{facts}\n\n## Before\n{bullets(was)}\n{bullets(' '.join(d.get(k) or '' for k in ('name', 'role', 'company')))}")
    found = truth.unsupported("## Summary\n" + bullets(text), known, d.get("role") or "", d.get("company") or "", letter=True)
    if not english(text):
        return [*(x for x in found if re.search(r"\d", x))][:MOST] + ["the language: it is not English, so only its numbers were checked"]
    for one in truth.degrees(text, known):
        short = one.rsplit(": ", 1)[-1]
        found.append("the degree " + (re.search(re.escape(short), text, re.I) or [short])[0])
    found += [x for x in truth.private(lines(text)) if x not in truth.private(lines(was))]
    found = list(dict.fromkeys(one_role.one_line(x)[:200] for x in found if x.strip()))
    whole = [x for x in found if not any(x != y and re.search(rf"(?<!\w){re.escape(x)}(?!\w)", y, re.I) for y in found)]          # "the language German" is enough without "German"
    return whole[:MOST] + ["and more"] * (len(whole) > MOST)


def main():
    facts = ""
    for line in sys.stdin:
        d = json.loads(line)
        if "facts" in d:
            facts = one_role.facts(d["facts"] or "")
            said = {"facts": facts}
        else:
            said = {"doubts": doubts(d, facts)}
        print(json.dumps(said), flush=True)


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    main()
