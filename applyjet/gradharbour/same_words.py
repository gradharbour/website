"""Words that mean the same, and words that only look like it. From the older toolkit of GradHarbour, with its tests (tests/test_carried_over.py).

same_title(title, roles): is this the job they look for, under another name? "AE, Mid-Market" is an Account Executive, a Business Development
Manager is no SDR. tools/run_schedule.py asks it after its own comparison.
steps_off(title, wanted, roles): how far the level in a title is from the level that a customer looks for, by the rule of the website.
languages_in(text): the languages that a text says its writer speaks well enough for a job. "Spanish speakers" and "Italian cuisine" say nothing.
levels_in(text): how well, for each language that a text names with its level.
"""
import re

import world

# In this order: a line reads what the lines before it wrote. Each one joins names that employers in Ireland and Britain use for one and the same job.
# A name that only sounds like it stays out: a recruitment consultant sells, a social care worker needs a register, a QA analyst often works in a laboratory.
SAME = [(re.compile(rx), name) for rx, name in (
    (r"\b(?:sales|business) development (?:representative|rep|associate|executive)s?\b|\b[sb]drs?\b", "sdr"),
    (r"\baccount executives?\b|\baes?\b", "ae"), (r"\bcustomer success managers?\b|\bcsms?\b", "csm"), (r"\bswes?\b", "software engineer"),
    (r"\bfront end\b", "frontend"), (r"\bback end\b", "backend"), (r"\bfull stack\b", "fullstack"), (r"\bhuman resources?\b", "hr"),
    (r"\buser experience\b", "ux"), (r"\bquality assurance\b", "qa"), (r"\bbusiness intelligence\b", "bi"), (r"\bhealth care\b", "healthcare"),
    (r"\bcustomer (?:service|care|support|experience)s? (?:representative|rep|advis[eo]r|agent|associate|assistant|executive|exec|specialist|officer|administrator|coordinator|operator)s?\b",
     "customer service agent"),
    (r"(?<!animal )(?<!pet )(?<!child )(?<!day )(?<!skin )(?<!social )(?<!after )(?<!beauty )(?<!hair )(?<!car )(?<!vehicle )"
     r"\b(?:healthcare|care) (?:assistant|support worker|worker|aide)s?\b|\bhcas?\b", "healthcare assistant"),
    (r"\b(?:staff|registered(?: general)?|general) nurses?\b|\brg?ns?\b", "staff nurse"),
    (r"\bwarehouse (?:operative|operator|associate|assistant|worker|colleague|team member)s?\b", "warehouse operative"),
    (r"\bhr (?:administrator|admin|assistant|coordinator|co ordinator)s?\b", "hr administrator"),
    (r"\b(?:talent acquisition|recruit(?:ment|ing)) (?:specialist|partner|advis[eo]r|officer)s?\b", "recruiter"),
    (r"\b(?:accounts|accounting|finance) (?:assistant|clerk|administrator)s?\b", "accounts assistant"),
    (r"\bmarketing (?:executive|exec|specialist|officer|associate|coordinator|co ordinator)s?\b", "marketing executive"),
    (r"\bsales (?:executive|exec|representative|rep)s?\b", "sales executive"),
    (r"\badmin(?:istrative|istration)? assistants?\b|\boffice admin(?:istrator)?s?\b", "office administrator"),
    (r"\b(?:software|qa|qa automation|test automation) testers?\b|\bsdets?\b|\bsoftware (?:development )?engineers? in test\b"
     r"|\b(?:software |automation )?(?:qa|test) automation engineers?\b|\b(?:software (?:qa|test)|automation (?:qa|test)|qa software|qa) engineers?\b", "qa engineer"))]
SHORT = {"rep": "representative", "reps": "representative", "exec": "executive", "execs": "executive", "mgr": "manager", "sr": "senior", "jr": "junior",
         "dev": "engineer", "devs": "engineer", "developer": "engineer", "developers": "engineer", "engineers": "engineer", "assoc": "associate",
         "coord": "coordinator", "admin": "administrator", "and": ""}


def _title(text):
    text = " ".join(re.findall(r"[a-z0-9]+", str(text or "").lower()))
    for rx, name in SAME:
        text = rx.sub(name, text)
    said = [SHORT.get(w, w) for w in text.split()]
    return {w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w for w in said if w}


# The levels as the website reads them (FIT_LEVELS and FIT_WANTED in server/job-fits.mjs), so that both searches leave out the same jobs.
STEP_OF = [(0, r"\b(?:interns?|internships?|placements?|working student)\b"), (6, r"\b(?:director|head of|vice president|s?vp|general manager|managing partner|chief(?: \w+){1,3} officer)\b"),
           (5, r"\b(?:principal|team lead(?:er)?|supervisor|lead(?!s|\s+(?:generation|gen|management|qualification|conversion|sourcing)))\b"),
           (4, r"\b(?:senior|sr|snr|experienced|iii|iv)\b"),
           (1, r"\b(?:graduates?|grad|trainee|apprentice(?:ship)?|entry level|early careers?)\b(?! (?:recruit|talent|admissions))"),
           (2, r"\b(?:junior|jr|jnr)\b"), (3, r"\b(?:mid|mid level|intermediate|ii)\b")]
WANTED = [((1, 2), r"entry|graduate|junior|intern|trainee"), ((5, 6), r"lead|manager|director|head|principal"), ((4, 4), r"senior"), ((2, 3), r"mid")]


def step_of(title):
    """The level that a title names, from 0 (intern) to 6 (head of), None when it names none."""
    line = " ".join(re.findall(r"[a-z0-9]+", str(title or "").lower()))
    return next((step for step, rx in STEP_OF if re.search(rx, line)), None)


def steps_off(title, wanted, roles=()):
    """How many steps the level of a title is away from what the customer looks for: their answer on the form ("entry", "mid") and the levels that
    their own roles name. 0 when the title or the customer says nothing about it. More than 1 is another job."""
    step, named = step_of(title), [step_of(r) for r in roles]
    span = [*next((x for x, rx in WANTED if re.search(rx, str(wanted or ""), re.I)), ()), *(x for x in named if x is not None)]
    return max(min(span) - step, step - max(span), 0) if span and step is not None else 0


ANIMALS = re.compile(r"\b(?:animals?|veterinary|vets?|pets?|dogs?|equine)\b", re.I)


def for_animals(title, roles):
    """A care assistant or a nurse for animals is another job, unless one of the roles says so."""
    return bool(ANIMALS.search(str(title or ""))) and not any(ANIMALS.search(str(r)) for r in roles)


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
