"""Words that mean the same, and words that only look like it. From the older toolkit of GradHarbour, with its tests (tests/test_carried_over.py).

same_title(title, roles): is this the job they look for, under another name? "AE, Mid-Market" is an Account Executive, a Business Development
Manager is no SDR. tools/run_schedule.py asks it after its own comparison.
languages_in(text): the languages that a text says its writer speaks well enough for a job. "Spanish speakers" and "Italian cuisine" say nothing.
levels_in(text): how well, for each language that a text names with its level.
"""
import re

import world

SAME = [(re.compile(r"\b(?:sales|business) development (?:representative|rep|associate|executive)s?\b|\b[sb]drs?\b"), "sdr"),
        (re.compile(r"\baccount executives?\b|\baes?\b"), "ae"), (re.compile(r"\bcustomer success managers?\b|\bcsms?\b"), "csm"),
        (re.compile(r"\bswes?\b"), "software engineer")]
SHORT = {"rep": "representative", "reps": "representative", "exec": "executive", "execs": "executive", "mgr": "manager", "sr": "senior", "jr": "junior",
         "dev": "engineer", "devs": "engineer", "developer": "engineer", "developers": "engineer", "engineers": "engineer", "assoc": "associate",
         "coord": "coordinator", "admin": "administrator", "and": ""}


def _title(text):
    text = " ".join(re.findall(r"[a-z0-9]+", str(text or "").lower()))
    for rx, name in SAME:
        text = rx.sub(name, text)
    said = [SHORT.get(w, w) for w in text.split()]
    return {w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w for w in said if w}


def same_title(title, roles):
    """Every word of one of the roles is in the title, with short forms and other names counted as the same word."""
    have = _title(title)
    return any(want and want <= have for role in roles for want in [_title(role)])


NAME = "(?:" + "|".join(sorted((re.escape(x) for name, more in world.LANGS.items() for x in [name, *more]), key=len, reverse=True)) + ")"
LEVEL = (r"(?:native|fluent|bilingual|conversational|proficient|advanced|intermediate|[bc][12]|mother[- ]tongue"
         r"|(?:full |limited )?(?:professional|working) (?:working )?proficiency)")
LITTLE = re.compile(r"\W*(?:basic|beginner|elementary|a[12])\b", re.I)            # not enough for a job, as in the form
CLAIM = re.compile(r"\b(?:fluent(?:ly)?|fluency|native|bilingual|proficient|conversational|mother[- ]tongue|i (?:can |also )?speak(?: fluent| conversational)?)"
                   r"[ \t]*(?:in[ \t]+|with[ \t]+|of[ \t]+|:[ \t]*)?", re.I)
AND = re.compile(r"[ \t]*(?:,|/|&|\band\b|\bor\b)[ \t]*", re.I)                   # never over the end of a line: the next line is another fact
ONE = re.compile(rf"[ \t]*\b({NAME})\b", re.I)
NEXT = re.compile(r"[ \t]*([a-z]+)", re.I)
WITH_LEVEL = re.compile(rf"\b({NAME})\b[ \t]*(?:\([ \t]*{LEVEL}\b[^)\n]*\)|[:–—-][ \t]*{LEVEL}\b(?=[ \t]*(?:$|[,;.)\n]|\band\b|\blevel\b|\bproficiency\b)))", re.I | re.M)
LINE = re.compile(r"^\s*(?:[-*•]\s*)?(?:#+\s*)?(?:spoken\s+|foreign\s+)?languages?\s*(:|-|–|—)?\s*(.*)$", re.I)


def _claimed(text, at):
    """The names in a row that starts here: "French, German and Dutch". A name before another word ("Irish Gaelic games") is none, and ends the row."""
    out = []
    while m := ONE.match(text, at):
        after = NEXT.match(text, m.end())
        if after and after[1].lower() not in ("and", "or", "speaker", "speaking", "language") and not re.fullmatch(LEVEL, after[1], re.I):
            break
        out.append(m[1])
        more = AND.match(text, m.end())
        if not more:
            break
        at = more.end()
    return out


def _listed(text):
    """What stands in a line "Languages: ..." and in the few short lines under a heading "Languages"."""
    lines = text.splitlines()
    for n, line in enumerate(lines):
        m = LINE.match(line)
        if m and m[1] and m[2].strip():
            yield m[2]
        elif m and not m[2].strip():
            for below in lines[n + 1:n + 4]:
                if not below.strip() or len(below) > 80:
                    break
                yield below


def languages_in(text):
    """The languages named in a list of languages or claimed in plain words: "fluent in X", "I speak X", "X (B2)"."""
    text = str(text or "")
    found = [m[0] for line in _listed(text) for m in re.finditer(rf"\b{NAME}\b", line, re.I) if not LITTLE.match(line, m.end())]
    found += [x for m in CLAIM.finditer(text) for x in _claimed(text, m.end())] + [m[1] for m in WITH_LEVEL.finditer(text)]
    return {world.language(x) for x in found} - {""}


STEPS = [(1, r"a1|beginner"), (2, r"a2|basic|elementary"), (3, r"b1|intermediate|conversational"), (4, r"b2|upper[- ]intermediate|(?:limited )?(?:professional|working)(?: working)? proficiency"),
         (5, r"c1|advanced|fluent(?:ly)?|proficient|full professional(?: working)? proficiency"), (6, r"c2|bilingual"), (7, r"native|mother[- ]tongue")]
STEP = "(?:" + "|".join(f"(?P<s{n}>{x})" for n, x in reversed(STEPS)) + ")"
AFTER = re.compile(rf"\s*(?:(?:\(|:|-|\u2013|\u2014)\s*(?:level\s+)?{STEP}\b|,\s*(?:level\s+)?(?:{STEP.replace('?P<s', '?P<t')})(?=\s*(?:$|[;.)|])))", re.I | re.M)      # "German (B1)", "German: native", "German, fluent"
BEFORE = re.compile(rf"\b{STEP}[ \t]+(?:(?:level|knowledge|speaker|in|of|with)[ \t]+)*(?:{NAME}(?:[ \t]*,[ \t]*|[ \t]+and[ \t]+))*$", re.I)                        # "fluent in French and German"


def levels_in(text):
    """{language: how well, 1 to 7} for each language that a text names together with its level. The best one counts when it is named twice."""
    text, out = str(text or ""), {}
    for m in re.finditer(rf"\b{NAME}\b", text, re.I):
        found = AFTER.match(text, m.end()) or BEFORE.search(text[max(0, m.start() - 80):m.start()])
        if found:
            step = next(int(k[1:]) for k, v in found.groupdict().items() if v)
            out[world.language(m[0])] = max(step, out.get(world.language(m[0]), 0))
    return out
