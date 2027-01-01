"""pilot.py: a page of a form that our filler does not know. The AI on this computer reads a list of what stands on it and says the next steps. In plain words: "A page that our filler
does not know" in ../docs/APPLYJET-WINDOW.md of the website.

The window makes the list and takes every value of the customer out of it. It also looks at every step right before it does it, whatever the AI says (server/applydesk-pilot.mjs). So no
rule that protects somebody stands here: this is only the conversation. Each form gets one of its own, for strangers write the pages, and what one of them says to an AI must not reach
the form of another employer. Our rules for the AI are rules/PILOT.md. Nothing of a page is written down.
Only the standard library is used.
"""
import json
import re
import time

import minds
import own_words
import pc
import wishes

SECONDS = 20                    # for one answer
REST = 60                       # seconds without a page, and the conversation ends: the next form begins its own
STEPS, DO = 8, ("press", "fill", "choose", "file", "ask", "wait")          # the most steps of one answer, and what they can be
PAGE, ROW, ROWS = 60_000, 4000, 80                                # characters of a page and of a line of it, and the most keys
STUDIES = re.compile(r"educat|stud(?:y|ies)\b|qualif|degree", re.I)            # the part of the facts with the schools
KIND = re.compile(r"[\s,]+(?:ltd|limited|plc|inc|llc|llp|dac|clg|uc|gmbh)\.?$", re.I)           # what stands behind the name of an employer, or not


def past(facts):
    """What the confirmed facts say of earlier jobs and schools, in pieces. A page may show what it read out of the CV, and the window takes that out of it too. firms: the employers, from
    every line that names a job with its dates (own_words.py). rest: the titles and dates, the schools, and the sentences."""
    firms, rest, studies = [], [], False
    for line in own_words.titles_first(str(facts or "")).splitlines():
        text = line.strip("|#*•- \t")
        if re.match(r"##?\s", line):
            studies = bool(STUDIES.search(text))
            continue
        cells = [x.strip(" *#") for x in (text if "|" in text or studies else own_words.job_line(text) or text).split("|")]
        if studies:
            rest += [x for x in [text, *re.split(r"\s*[|,]\s*", text)] if " " in x or len(x) > 2 and x.isupper()]
        elif len(cells) > 2:                                     # title, employer and town, dates. What does not look like a title may be an employer
            firms += [KIND.sub("", re.split(r",|\(", x)[0].strip()) for x in cells[own_words.ROLE.search(cells[0]) is not None:2]]
            rest += [x for x in [*cells, *re.split(r"\s+(?:[-–—]|to)\s+", cells[-1])] if " " in x]
        elif len(text.split()) > 3:
            rest.append(text)
    return {"firms": [x for x in firms if x and not re.fullmatch(r"(?:official |job )?title|company|employer", x, re.I)], "rest": rest}      # a table has a head


def told(d):
    """The message about one page. d: "page", "keys" and "before" (what was done on this form), lists of lines as the window made them."""
    page, keys, before = ([wishes.line(x, ROW) for x in d.get(key) or [] if isinstance(x, str) and x.strip()] for key in ("page", "keys", "before"))
    return "\n".join(["A PAGE OF A FORM.", wishes.block("THE PAGE", "\n".join(page)[:PAGE], "the page"), wishes.block("THE KEYS", "\n".join(keys[:ROWS]) or "There are none.", "the keys"),
                      wishes.block("WHAT WAS DONE SO FAR", "\n".join(before[-ROWS:]) or "Nothing yet.", "what was done"), "", "Answer with the JSON object alone."])


def wrong(said):
    """What is wrong with the shape of an answer: for the AI, which may correct it once, and for the person. Whether a step may be done is decided in the window."""
    steps = said.get("steps")
    if isinstance(said.get("person"), str) and said["person"].strip():
        return None
    if isinstance(steps, list) and 0 < len(steps) <= STEPS and all(isinstance(x, dict) and x.get("do") in DO and (x["do"] == "wait" or type(x.get("n")) is int) for x in steps):
        return None
    return f'Give {{"steps": [...]}} with 1 to {STEPS} steps, each with "do" and its number "n", or {{"person": "..."}}', "The AI gave no answer that fits this page"


class Pilot(wishes.Wishes):
    """Who is asked is decided as for the questions of a form: Claude, ChatGPT where an owner switched it on for this customer, or the AI that was chosen in "This computer".
    alone: the lock of those questions (desk.py)."""
    rules, folder, seconds, ending = "PILOT", "pilot-work", SECONDS, ", as the JSON object alone"

    def __init__(self, computer, alone):
        super().__init__(computer)
        self.alone = alone

    def steps(self, whose, gpt, d):
        """{"steps": [...], "why", "by"}, {"person": what a person has to do, "by"}, or {"none": why nobody could say anything}. whose: the customer and the role. gpt: ChatGPT may
        read about this customer."""
        message, kind = told(d), self.computer.choice.now()["kind"]
        try:
            said, name = self.open_for(whose, gpt, message) if kind in pc.WHY else (self.another(gpt, message), minds.MINDS[kind]["label"])
        except (wishes.No, pc.Trouble, pc.Failed, pc.Away, pc.Gone, OSError) as e:
            return {"none": wishes.sentence(e)}
        return {**{k: v for k, v in said.items() if k != "END"}, "by": name}

    def open_for(self, whose, gpt, message):
        """Claude or ChatGPT, whose program stays open for the next page of this form."""
        with self.turn:
            try:
                return self.goes_on(whose, gpt, lambda told: message, wrong)
            finally:
                self.rests(REST)

    def another(self, gpt, message):
        """A model on this computer, or one with a key: a conversation for this page alone. It waits while an AI is examined, or answers the questions of another form."""
        with self.alone:
            end = time.monotonic() + SECONDS

            def stop():
                self.going()
                if time.monotonic() > end:
                    raise pc.Failed("The AI gave no answer in time")
            with self.computer.talk(gpt, self.rules, stop) as talk:
                said = self.parts(talk.ask(message))
            if wrong(said):
                raise wishes.No(wrong(said)[1])
            return said

    def parts(self, text):
        """The JSON object of an answer. What stands around it does not count."""
        try:
            said = json.loads(text[text.index("{"):text.rindex("}") + 1])
        except (ValueError, RecursionError):                     # it broke off, or there is none
            return {}
        return {"END": "", **{k: said[k] for k in ("steps", "person", "why") if k in said}} if isinstance(said, dict) else {}
