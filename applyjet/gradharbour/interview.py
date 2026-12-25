"""interview.py: the page to prepare an interview, an order of the team ("prepare"). For gradharbour/alone.py. No model and no run.

It puts together what is known already: what the advert asks for, the lines of the CV that the employer has, and the confirmed facts. Every example
is a line of that CV (or of the facts, when the CV is not here) that the facts still prove, so nothing is made up. The advert is only counted, word
by word: no sentence of it comes on the page. Somebody of the team reads and corrects the page before the customer sees it.
"""
import re

import ats_hound
import truth

ASKED, LACKS, SHOWN = 4, 2, 5       # questions about what they know, about what they lack, and examples
LONGEST = 400                       # characters of one example
NAMES = {t.casefold(): t for t in truth.TOOLS}


def said(term, text):
    """A skill as people write it: SQL, Power BI, LinkedIn, stakeholder management."""
    found = re.search(rf"(?<!\w){re.escape(term)}(?!\w)", text, re.I)
    return NAMES.get(term.casefold()) or (found[0] if found and re.search(r"[A-Z]", found[0][1:]) and " " not in found[0] else term.casefold())


def broad(term):
    """One everyday word, such as marketing or sales, says less than a tool or "email marketing"."""
    return " " not in term and term == term.casefold()


def matters(advert, cv, rec):
    """(what the advert asks for and the customer can show, what it asks for and they can not), each with the most telling first."""
    text = truth.clean_advert(advert)
    r, forms = ats_hound.score(cv or rec.raw, text), truth.terms(text)
    rows = sorted((row for part in ("technical", "abilities") for row in r[part]["rows"]), key=lambda row: -row[2])
    has, lacks, seen = [], [], []
    for term in [row[0] for row in rows if row[0] in forms and not truth.NO_KEYWORD.fullmatch(row[0])]:
        words = set(truth.words_in(term))
        if any(words and (words <= x or x <= words) for x in seen):       # "reports" beside "monthly reports"
            continue
        seen.append(words)
        (has if truth._any(forms[term], rec.raw) or truth._any(forms[term], cv) else lacks).append(said(term, f"{text}\n{cv}"))
    return sorted(has, key=broad), sorted(lacks, key=broad)


def told(cv, rec, role, company):
    """[(line, employer)]: what they did, from the CV that was sent. Only lines that the confirmed facts prove."""
    out = [(re.sub(r"\*\*", "", line).strip(), firm) for _, firm, _, lines in truth.job_blocks(truth.sections_of(cv)) for line in lines] if cv else []
    if not out:                                                    # a CV from before its words were kept
        firm = ""
        for line in rec.lines:
            cells = [x.strip() for x in line.strip("# ").split("|")]
            if line.startswith("#"):
                firm = cells[1].split(",")[0] if line.startswith("###") and len(cells) > 2 else ""
            elif firm and re.match(r"[-*] ", line):
                out.append((line[2:].strip(), firm))
    return [(line.rstrip("."), firm) for line, firm in out if 20 <= len(line) <= LONGEST and not truth.unsupported(f"## Professional Experience\n- {line}", rec, role, company)]


def page(role, company, advert, cv):
    """{questions, examples, ask, know}: each a text with one point in a line. The data of the customer is open (ws.acting)."""
    rec = truth.record()
    if not rec.text:
        raise ValueError("The customer has no confirmed facts yet, so there is no true example to give.")
    has, lacks = matters(advert, cv, rec) if advert else ([], [])
    lines = told(cv, rec, role, company)
    names = lambda line: [t for t in has if re.search(rf"(?<!\w){re.escape(t)}(?!\w)", line, re.I)]
    order = sorted(range(len(lines)), key=lambda n: (-len(names(lines[n][0])), -bool(re.search(r"\d", lines[n][0])), n))
    examples = []
    for n in order[:SHOWN]:
        line, firm = lines[n]
        about = names(line)[:2]
        examples.append((f"For {listed(about)}: " if about else "") + f"{line} ({firm})")
    ask = has[:ASKED]
    questions = ["Tell me about yourself. What brought you to this job?", f"Why do you want to work at {company}?",
                 *(f"Tell me about a piece of work where you used {t}." if t in NAMES.values() else f"Can you give an example of your work with {t}?" for t in ask),
                 *(f"The job asks for {t}. What have you done that comes close, and how would you learn it?" for t in lacks[:LACKS]),
                 *([f"What are you proud of from your time at {lines[0][1]}?"] if lines else []),
                 "Tell me about a time when something went wrong. What did you do?", "When could you start?"]
    know = [f"The job asks for {listed(ask[:3])}. Have an example of your own ready for each." if ask else "", "Read the CV they have once more. Every line in it can be asked about.",
            "Tell each example in this order: the situation, what you did yourself, and what came out of it.",
            f"You have not worked with {listed(lacks[:LACKS], 'or')} yet as far as we know. Say so openly, and then what comes close." if lacks else "",
            "Look at the employer's message again for the day, the time and the place or the link."]
    return {"questions": "\n".join(questions), "examples": "\n".join(examples),
            "ask": "\n".join(["What would a good first three months in this job look like?", "Who would I work with most, and how is the team set up?",
                              *([f"How does the team use {ask[0]} day to day?" if ask[0] in NAMES.values() else f"What does the work with {ask[0]} look like day to day?"] if ask else []),
                              "How do you see that somebody does well in this job?", "What are the next steps, and when may I hear from you?"]),
            "know": "\n".join(filter(None, know))}


def listed(words, last="and"):
    return words[0] if len(words) == 1 else f"{', '.join(words[:-1])} {last} {words[-1]}" if words else ""

