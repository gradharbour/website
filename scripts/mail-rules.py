"""Brings the words of ApplyJet's mail rules into the website (docs/APPLICATION-SERVICE.md, "What an employer's email does").

    python scripts/mail-rules.py <a clone of ApplyJet>            writes the two files below
    python scripts/mail-rules.py <a clone of ApplyJet> --check    writes nothing and says what would change (exit code 1)

  server/mail-words.mjs         the words: every pattern and every list of tools/mail_rules.py, and those of tools/gmail_scan.py that decide too,
                                written as JavaScript has them. Nobody edits this file.
  server/mail-rules-cases.json  made-up mails with the answer that ApplyJet gives for each. server/check-mail-rules.mjs asks the website the same.

The procedure around the words is written once in JavaScript (server/mail-rules.mjs). When a later ApplyJet changes the procedure too, this script
stops and names the function: read there what is new, change server/mail-rules.mjs, and put the new mark into PROCEDURE below. Needs Python 3.11 or later.
"""
import argparse, ast, hashlib, importlib, json, os, random, re, subprocess, sys
import re._constants as C
import re._parser as P

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORDS, CASES = os.path.join(HERE, "server", "mail-words.mjs"), os.path.join(HERE, "server", "mail-rules-cases.json")

# The patterns that stand inside a function, in the order of the text: the name each one gets, None for one without words (JavaScript has its own).
INSIDE = {
    "title_of": [None, None],
    "own_text": ["QUOTE_MARK", "QUOTED_LINE"],
    "sentences": ["ADDRESS", "SENTENCE_END", "COMMAS", "MANY_COMMAS"],
    "read_mail": ["TAKE_AS", "BUT", "SAYS_NOT", "WAITS", "NO_ENDS", "FULL_STOP", "IF_IT", "OFFER_SUBJECT", "TITLE_WORD"],
    "fold": ["AND"], "names_of": ["BRACKET_ON", "WEB_END"], "squeezed": [None],
    "is_from": ["VIA", "SENT_WITH", "HOST_PARTS", "SHOWN_PARTS", "OTHER_DESK", "HOST_ENDS", "JOINED", "WAY_JOINED", "WAY_PEOPLE", "WAY_START", "WAY_LINE", "WAY_SENT", "WAY_REGARDS",
                "WAY_SYSTEM_APPLY", "WAY_SYSTEM_JOB", "WAY_SYSTEM_PEOPLE", "WAY_ONE", "NEXT_WORDS", "VIDEO_TOOL"],
    "words_in": ["PLURAL", None], "title_in": [None, "WAY_TITLE_FOR", "WAY_TITLE_ROLE", "WAY_TITLE_LINE", "WAY_TITLE_SUBJECT", "NO_TITLE"], "signed": ["TITLE_ALONE", "ABOUT_JOB"],
    "match_app": [None, None, "TITLE_TAIL", "OWN_WORD", "JOB_NUMBER", "THIS_NUMBER", None, None, "TITLE_THERE", "TITLE_AS_JOB"],
    "process": [None],
}
# What each function did when server/mail-rules.mjs was written. A new mark means: the function does something else now.
PROCEDURE = {
    "title_of": "7e2128c4f3f3", "own_text": "57366e327244", "sentences": "db93b0c30eae", "read_mail": "30afc71346b4", "fold": "08df168533cd", "names_of": "b6c6d0d111a6",
    "squeezed": "f6b0929bb038", "is_from": "57764f4208c5", "words_in": "7fbde50ab48c", "title_in": "d4a716734ebc", "signed": "a320097749cc", "match_app": "a2c70c117302",
    "process": "4ad071bcaf5c", "rule": "deb7e2c3dd51", "classify": "7bae86ad449a", "jobs_at": "c974ad85db55", "same_job": "e85b938bcfaa",
}
FROM_SCAN = ["SKIP_FROM", "OTP", "HIRING", "RE_JOB", "PEOPLE", "ROBOT"]
RE_CALLS = {"compile": 0, "search": 0, "match": 0, "split": 0, "sub": 0, "findall": 0, "finditer": 0, "fullmatch": 0}


# ---------- A Python pattern as a JavaScript one ----------
# Both read a pattern in the same way: from the left, each choice in its order. What differs is written out: "." and "$", the flags inside a pattern. "\w",
# "\d" and "\b" stay: Python counts é as a letter and JavaScript does not, and mail-rules.mjs takes care of that. No flag "m" is needed.
class Unknown(Exception):
    pass


def letter(code, inside=False):
    c = chr(code)
    if c in ("^$\\.*+?()[]{}|/-" if inside else "^$\\.*+?()[]{}|/"):
        return "\\" + c
    return {"\n": "\\n", "\r": "\\r", "\t": "\\t"}.get(c, c)


CATEGORY = {C.CATEGORY_WORD: "\\w", C.CATEGORY_NOT_WORD: "\\W", C.CATEGORY_SPACE: "\\s", C.CATEGORY_NOT_SPACE: "\\S", C.CATEGORY_DIGIT: "\\d", C.CATEGORY_NOT_DIGIT: "\\D"}


def one_of(items):
    out = ""
    for kind, value in items:
        if kind is C.NEGATE:
            out += "^"
        elif kind is C.LITERAL:
            out += letter(value, True)
        elif kind is C.RANGE:
            out += letter(value[0], True) + "-" + letter(value[1], True)
        elif kind is C.CATEGORY and value is not C.CATEGORY_NOT_WORD:
            out += CATEGORY[value]
        else:
            raise Unknown(f"{kind} {value} in a set")
    return f"[{out}]"


def times(low, high, lazy):
    few = {(0, 1): "?", (0, C.MAXREPEAT): "*", (1, C.MAXREPEAT): "+"}.get((low, high)) or ("{%d}" % low if low == high else "{%d,%s}" % (low, "" if high is C.MAXREPEAT else high))
    return few + ("?" if lazy else "")


def written(tree, flags):
    out = ""
    for kind, value in tree:
        if kind is C.LITERAL:
            out += letter(value)
        elif kind is C.NOT_LITERAL:
            out += f"[^{letter(value, True)}]"
        elif kind is C.ANY:
            out += "[^]" if flags & re.S else "[^\\n]"
        elif kind is C.IN:
            out += CATEGORY[value[0][1]] if len(value) == 1 and value[0][0] is C.CATEGORY else one_of(value)
        elif kind is C.AT:
            out += {C.AT_BEGINNING: "(?<![^\\n])" if flags & re.M else "^", C.AT_END: "(?![^\\n])" if flags & re.M else "(?=\\n?$)", C.AT_BOUNDARY: "\\b"}[value]
        elif kind is C.BRANCH:
            out += "(?:" + "|".join(written(part, flags) for part in value[1]) + ")"
        elif kind is C.SUBPATTERN:
            group, add, remove, part = value
            if (add | remove) & ~re.I:
                raise Unknown("a flag inside a pattern")
            out += ("(" if group is not None else "(?i:" if add else "(?-i:" if remove else "(?:") + written(part, flags) + ")"
        elif kind in (C.MAX_REPEAT, C.MIN_REPEAT):
            low, high, part = value
            inner = written(part, flags)
            whole = len(part) == 1 and part[0][0] in (C.LITERAL, C.NOT_LITERAL, C.ANY, C.IN) or len(part) == 1 and part[0][0] is C.SUBPATTERN
            out += (inner if whole else f"(?:{inner})") + times(low, high, kind is C.MIN_REPEAT)
        elif kind in (C.ASSERT, C.ASSERT_NOT):
            way, part = value
            out += "(?" + ("<" if way < 0 else "") + ("=" if kind is C.ASSERT else "!") + written(part, flags) + ")"
        else:
            raise Unknown(str(kind))
    return out


def must_have(tree):
    """Lists of texts: of each list at least one stands in everything that this part of a pattern finds. To make and to ask a long pattern takes most of the time that
    a mail costs; a pattern whose texts are not in the sentence is neither made nor asked."""
    ways, run = [], ""
    for kind, value in [*tree, (None, None)]:
        if kind is C.LITERAL:
            run += chr(value)
            continue
        if run:
            ways.append([run])
        run = ""
        if kind is C.BRANCH:
            some = [must_have(part)[:1] for part in value[1]]
            ways += [sorted({t for x in some for t in x[0]})] if all(some) else []
        elif kind is C.SUBPATTERN:
            ways += must_have(value[3])
        elif kind in (C.MAX_REPEAT, C.MIN_REPEAT) and value[0]:
            ways += must_have(value[2])
    ways = [[t for t in x if not any(o != t and o in t for o in x)] for x in ways if min(map(len, x)) > 1]
    return sorted(ways, key=lambda x: len(x) / 8 - min(min(map(len, x)), 6))[:3]


# Asked for the first place where one of their ways stands, and never to cut or to replace: each way can be asked by itself, as with rule().
BY_WAYS = ("WHEN", "OTHER_USE", "JOBLIKE", "APPLIED", "BULK")


def as_js(pattern, flags=0, by_ways=False):
    """[pattern, "i" or "", the lists of must_have]. A place that is filled in later stands as {{name}}. A list of ways, as rule() makes them, comes as { any: [...] }:
    each way by itself, in its order."""
    tree = P.parse(pattern, flags & ~re.U)
    flags = tree.state.flags
    items = list(tree)
    kinds = [k for k, _ in items]
    at = kinds.index(C.BRANCH) if C.BRANCH in kinds else -1
    if (kinds == [C.AT, C.BRANCH, C.ASSERT_NOT] or by_ways and at in (0, 1)) and not flags & re.I:
        return {"any": [[written(items[:at], flags) + written(part, flags) + written(items[at + 1:], flags), "", must_have([*part, (None, None), *items[at + 1:]])] for part in items[at][1][1]]}
    if by_ways:
        raise Unknown("this pattern has no ways: " + pattern[:60])
    text = re.sub("[\ue000-\uf8ff]", lambda m: "{{" + PLACES[ord(m.group()) - 0xe000] + "}}", written(tree, flags))
    return [text, "i" if flags & re.I else "", [] if "{{" in text else [[t.lower() for t in x] if flags & re.I else x for x in must_have(tree)]]


PLACES = []


def text_of(node, known):
    """The pattern that stands in the code, with the words of the module filled in. None when it is made of other things."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Name) and isinstance(known.get(node.id), str):
        return known[node.id]
    if not isinstance(node, ast.JoinedStr):
        return None
    out = ""
    for part in node.values:
        if isinstance(part, ast.Constant):
            out += part.value
            continue
        name = ast.unparse(part.value)
        if isinstance(known.get(name), str):
            out += known[name]
        else:
            name = re.sub(r"re\.escape\((\w+)\)", r"\1", name)
            if name not in PLACES:
                PLACES.append(name)
            out += chr(0xe000 + PLACES.index(name))
    return out


def patterns_in(function):
    """The nodes of all patterns of a function, in the order of the text."""
    found = []
    for node in ast.walk(function):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if isinstance(node.func.value, ast.Name) and node.func.value.id == "re" and node.func.attr in RE_CALLS:
                found.append(node.args[0])
            elif ast.unparse(node.func) == "ways.append":
                found.append(node.args[0])
        elif isinstance(node, ast.Assign) and ast.unparse(node.targets[0]) in ("ways", "joined"):
            found += node.value.elts if isinstance(node.value, ast.List) else [node.value]
    return sorted((n for n in found if isinstance(n, (ast.Constant, ast.JoinedStr))), key=lambda n: (n.lineno, n.col_offset))


def mark_of(function, nodes):
    """What a function does, without its patterns and its explanation."""
    for n in nodes:
        if isinstance(n, ast.Constant):
            n.value = ""
        else:
            n.values = []
    body = function.body[1:] if ast.get_docstring(function) else function.body
    return hashlib.sha256("\n".join(ast.dump(x) for x in [function.args, *body]).encode()).hexdigest()[:12]


def read(clone):
    """The words of both files, and what does not fit any more."""
    path = os.path.join(clone, "tools", "mail_rules.py")
    scan = os.path.join(clone, "tools", "gmail_scan.py")
    texts = [open(p, encoding="utf-8").read() for p in (path, scan)]
    sys.path.insert(0, os.path.join(clone, "tools"))
    rules = importlib.import_module("mail_rules")
    trees = [ast.parse(t) for t in texts]
    out, wrong = {}, []
    names = [ast.unparse(t) for node in trees[0].body if isinstance(node, ast.Assign) for t in node.targets for t in (t.elts if isinstance(t, ast.Tuple) else [t])]
    for name in names:
        value = getattr(rules, name)
        if isinstance(value, re.Pattern):
            out[name] = as_js(value.pattern, value.flags, name in BY_WAYS)
        elif isinstance(value, set):
            out[name] = sorted(value)
        elif name in ("KEEP_MARKS", "UMLAUTS"):
            out[name] = {chr(k): v for k, v in value.items()}
        elif isinstance(value, dict):
            out[name] = value
        elif name == "SHORT":
            out[name] = [list(x) for x in value]
        elif name in ("NOTHING", "ELSE"):
            out[name] = value
        elif not isinstance(value, str):           # a text is a part of the patterns
            wrong.append(f"{name} is new: {type(value).__name__}")
    known = {n: getattr(rules, n) for n in names}
    space = {"re": re, "TITLE": rules.TITLE}
    for node in trees[1].body:
        if isinstance(node, ast.Assign) and ast.unparse(node.targets[0]) in FROM_SCAN:
            exec(compile(ast.Module([node], []), scan, "exec"), space)
    for name in FROM_SCAN:
        out["SCAN_" + name] = as_js(space[name].pattern, space[name].flags)
    functions = {f.name: f for tree in trees for f in tree.body if isinstance(f, ast.FunctionDef)}
    marks = {}
    for name, called in INSIDE.items():
        if name not in functions:
            wrong.append(f"the function {name} is gone")
            continue
        nodes = patterns_in(functions[name])
        if len(nodes) != len(called):
            wrong.append(f"{name} has {len(nodes)} patterns and not {len(called)}: " + "; ".join(ast.unparse(n)[:60] for n in nodes))
        for call, node in zip(called, nodes):
            if call:
                out[call] = as_js(text_of(node, known))
        marks[name] = mark_of(functions[name], nodes)
    new = [f.name for f in trees[0].body if isinstance(f, ast.FunctionDef) and f.name not in INSIDE and f.name not in ("rule", "classify", "jobs_at", "same_job")]
    for name in ("rule", "classify", "jobs_at", "same_job"):
        marks[name] = mark_of(functions[name], [])
    wrong += [f"the function {n} is new" for n in new]
    changed = {n: m for n, m in marks.items() if PROCEDURE.get(n) != m}
    if changed:
        wrong.append("the procedure changed. Read these functions, change server/mail-rules.mjs, then put the new marks into PROCEDURE: " + json.dumps(changed))
    return out, wrong, hashlib.sha256("\n".join(texts).replace("\r\n", "\n").encode()).hexdigest()[:16]


# ---------- Made-up mails ----------
# Every person, employer and address here is invented. A mail is a list of numbers: its parts stand once in the file.
ROLES = {
    "brook": {"company": "Brookfield Tools Ltd", "role": "Sales Development Representative", "status": "applied", "date": "2026-12-01"},
    "harbour": {"company": "Harbour & Finch", "role": "Account Manager, Cork", "status": "applied", "date": "2026-12-02"},
    "harbour2": {"company": "Harbour & Finch", "role": "Customer Success Manager", "status": "applied", "date": "2026-12-03"},
    "harbour3": {"company": "Harbour & Finch", "role": "Senior Account Manager", "status": "rejected", "date": "2026-12-04"},
    "mueller": {"company": "M\u00fcller Lager GmbH", "role": "Office Administrator (m/w/d)", "status": "applied", "date": "2026-12-05"},
    "tavira": {"company": "Tavira Analytics", "role": "Data Analyst - 4471823", "status": "applied", "date": "2026-12-05"},
    "tavira2": {"company": "Tavira Analytics", "role": "Data Analyst - 4471901", "status": "interview", "date": "2026-12-06"},
    "next": {"company": "Next", "role": "Buyer", "status": "applied", "date": "2026-12-06"},
    "zoom": {"company": "Zoom", "role": "Account Executive", "status": "applied", "date": "2026-12-07"},
    "kavya": {"company": "Kavya Infotech Pvt Ltd", "role": "Business Development Executive", "status": "applied", "date": "2026-12-08"},
    "lough": {"company": "L\u00e1n Mara Caf\u00e9", "role": "Barista", "status": "applied", "date": "2026-12-08"},
}
NAMES = {"brook": ["Brookfield Tools", "brookfieldtools.example"], "harbour": ["Harbour & Finch", "harbourandfinch.example"], "mueller": ["Mueller Lager", "mueller-lager.example"], "tavira": ["Tavira Analytics", "tavira.example"],
         "next": ["Next", "next.example"], "zoom": ["Zoom", "zoom.example"], "kavya": ["Kavya Infotech", "kavyainfotech.example"], "lough": ["L\u00e1n Mara Caf\u00e9", "lanmara.example"], "other": ["Palm Homes", "palmhomes.example"]}
TITLES = ["Sales Development Representative", "Account Manager", "Customer Success Manager", "Office Administrator", "Data Analyst", "Buyer", "Account Executive", "Business Development Executive", "Barista", "Senior Account Manager", "SDR", "Data Analyst - 4471823"]
SENDERS = ["{n} Careers <no-reply@{d}>", "Aoife Byrne <aoife.byrne@{d}>", "{n} <jobs@{d}>", "{n} via Greenhouse <no-reply@us.greenhouse-mail.io>", "Workday <{h}@myworkday.com>", "recruitment@{d}", "Priya Nair <priya@brightpath-recruiting.example>",
           "\"Talent Team, {n}\" <notifications@smartrecruiters.com>", "{n} <newsletter@{d}>"]
SUBJECTS = ["Your application to {n}", "Your application for {t}", "{t} at {n}", "Update on your application", "Re: Interview on Tuesday", "Thank you for applying", "Interview invitation: {t}", "{n}: next steps", "Application received", "An update from {n}",
            "Invitation: Interview with {n} @ Tue 5 Jan 2027 14:00", "AW: Bewerbung als {t}", "Fwd: {t}", "Job alert: 5 new jobs for you", "Your offer from {n}", "Regarding your candidature - {t}", ""]
# kind of each sentence: no (a plain no), soft (a no in polite or rare words), ack, polite (says nothing yet, however sad it sounds), interview, test, offer, papers, news, small
SAYS = {
    "no": ["Unfortunately, we will not be moving forward with your application on this occasion.", "We regret to inform you that you have not been selected for this role.", "After careful consideration we have decided to proceed with other candidates.",
           "I'm sorry to say that your application has been unsuccessful.", "Unfortunately we won't be progressing your application any further.", "The position has now been filled.", "We are not able to offer you the position.",
           "Regretfully, you were not shortlisted for the post.", "We have decided to move forward with another candidate whose experience more closely matches our needs.", "Your profile was not selected for the next round.",
           "We regret to inform you that your candidature has not been shortlisted.", "We will not be taking your application further at this time.", "This requisition has been cancelled.", "Sorry, but it's a no from us."],
    "soft": ["The vote went to a person who has done it before.", "We ended up giving it to a neighbour of ours.", "It was a close call, and somebody else pipped you at the post.", "The board went in a different direction.", "Wir haben uns leider anders entschieden.",
             "We wish you every success in your search.", "We'll keep your CV on file for future vacancies.", "This was a difficult decision, as the standard was very high."],
    "ack": ["Thank you for applying for the {t} role at {n}.", "We have received your application.", "Your application has been submitted successfully.", "Our team will review your application and get back to you.", "Many thanks for your interest in {n}.",
            "Thank you for submitting your resume.", "This is an automatic confirmation that your CV has arrived safely.", "Your application is currently under review.", "Thanks a million for sending in your CV."],
    "polite": ["Unfortunately, due to the volume of applications we cannot reply to everybody.", "If you do not hear from us within four weeks, please assume that you have not been successful on this occasion.", "Only shortlisted candidates will be contacted.",
               "Unfortunately, we are unable to provide individual feedback.", "Please note that we cannot reimburse travel costs.", "We keep the advert open until the position is filled.", "If your application is unsuccessful we will let you know.",
               "Successful applicants will be invited to an interview.", "Sorry for the delay in getting back to you.", "You have not been rejected; we are still looking at everything.", "Unfortunately our office is closed until Monday.",
               "What happens next: if we like what we see, we will invite you to an interview."],
    "interview": ["We would like to invite you to an interview on Tuesday 5 January at 14:00.", "Please pick a time that suits you: https://calendly.example/aoife/30min", "Would Thursday at 10 suit for a short call?", "Your interview is confirmed for 12 January 2027 at 9.30am.",
                  "Congratulations, you have been shortlisted for the next round.", "Could you let me know your availability for next week?", "We'd love to have a chat with you on Teams on Friday.", "Kindly confirm your availability for a telephonic discussion tomorrow at 11 am.",
                  "We need to reschedule your interview to Wednesday 13 January at 3pm."],
    "test": ["Please complete the online assessment by Friday 8 January.", "As a next step we ask you to complete a short coding challenge on HackerRank within 5 days.", "Please record a short video interview before Sunday.", "Finish the attached case study and send it back."],
    "offer": ["We are delighted to offer you the position of {t}.", "Please find attached your offer letter.", "Congratulations, the job is yours.", "Welcome aboard!", "Your contract of employment is attached."],
    "papers": ["Please provide proof of your right to work.", "Action required: some documents are missing.", "Please confirm your notice period."],
    "news": ["5 new jobs that match your search.", "Click here to unsubscribe from this list.", "Our winter sale starts today.", "Your parcel is on its way.", "Your card application was declined."],
    "small": ["Kind regards,\nAoife Byrne\nTalent Partner\n{n}", "Hi,", "Dear applicant,", "Dear Sir or Madam,", "Best wishes,\nThe {n} team", "Hope you are keeping well.", "Greetings from {n}!", "Mit freundlichen Gr\u00fc\u00dfen\nJ\u00fcrgen Wei\u00df",
              "Please do not reply to this email, this mailbox is not monitored.", "{n} is an equal opportunity employer.", "Sl\u00e1n,\nSe\u00e1n", "\u041f\u0440\u0438\u0432\u0435\u0442! \u0421\u043f\u0430\u0441\u0438\u0431\u043e.", "Role: {t}", "Cheers \U0001f600", "The {t} position is based in Cork."],
    "footer": ["This message and any attachment are confidential. If you are not the intended recipient, please delete it. We process your personal data as our privacy notice says. " * 6,
               "On Mon, 4 Jan 2027 at 10:12, Sam <sam@mail.example> wrote:\n> I look forward to the interview on Wednesday.\n> Unfortunately I cannot come on Tuesday.",
               "-----Original Message-----\nFrom: Sam\nSent: Monday\n\nWe regret to inform you that the train is late.", "Am 04.01.2027 um 10:12 schrieb Sam:\n\nWe would like to invite you to an interview.",
               "Follow us on our website. Powered by Greenhouse. Unsubscribe | Privacy | View in browser"],
}


CODE = {"soft": "f", "news": "w", "papers": "r"}  # one letter for each kind of sentence; "polite" is p, "no" is n


def made_up(amount=2000, seed=17):
    """(parts, mails): a mail is [sender, subject, the parts of its text], and kinds says what its sentences are."""
    chance, parts, at = random.Random(seed), [], {}

    def number(text):
        if text not in at:
            at[text] = len(parts)
            parts.append(text)
        return at[text]
    mails = []
    for n in range(amount):
        name, domain = NAMES[chance.choice(list(NAMES))]
        fill = lambda text: text.replace("{n}", name).replace("{d}", domain).replace("{h}", domain.split(".")[0]).replace("{t}", title)  # noqa: E731
        title = chance.choice(TITLES)
        main = chance.choice(["no", "no", "soft", "ack", "ack", "polite", "interview", "interview", "test", "offer", "papers", "news"])
        kinds = ["small"] + (["ack"] if chance.random() < .6 else []) + (["polite"] if chance.random() < .3 else []) + [main] + ([chance.choice(["polite", "soft", "interview", "no"])] if chance.random() < .2 else [])
        kinds += ["small"] * chance.randint(0, 2) + (["footer"] if chance.random() < .35 else [])
        body = [number(fill(chance.choice(SAYS[k]))) for k in kinds]
        if chance.random() < .02:
            body = body + [number(SAYS["footer"][0])] * 25
        mails.append([number(fill(chance.choice(SENDERS))), number(fill(chance.choice(SUBJECTS))), body, chance.randint(0, 2), "".join(sorted({CODE.get(k, k[0]) for k in kinds}))])
    return parts, mails


JOINS = ["\n\n", " ", "\r\n\r\n"]


def answers(clone, parts, mails):
    """What ApplyJet says to each of them, and the mails of its own tests with the answers it gives there."""
    os.environ["APPLYJET_CLIENTS"] = os.environ.get("APPLYJET_CLIENTS") or os.path.join(clone, "clients")
    rules, scan = importlib.import_module("mail_rules"), importlib.import_module("gmail_scan")
    out = []
    for sender, subject, body, join, kinds in mails:
        mail = dict(sender=parts[sender], subject=parts[subject], body=JOINS[join].join(parts[b] for b in body), date="2026-12-20")
        rows = scan.process([mail], ROLES)
        out.append([sender, subject, body, join, kinds, *([rows[0]["label"], rows[0]["signs"], rows[0]["application"], rows[0]["jobs"]] if rows else ["other"])])
    # ApplyJet's own tests ask read_mail, match_app and process. What they ask, and what they get, is written down on the way.
    asked = {"says": [], "role": [], "mail": []}
    sys.path.insert(0, os.path.join(clone, "tests"))
    tests = importlib.import_module("run_tests")
    plain = lambda apps: {i: {k: a.get(k) for k in ("company", "role", "status", "date")} for i, a in apps.items()}  # noqa: E731
    whole, which, all_ = scan.read_mail, scan.match_app, scan.process

    def says(subject, body, known=False):
        said = whole(subject, body, known)
        asked["says"].append([subject, body, known, *said])
        return said

    def role(sender, subject, body, apps, at=None):
        got = which(sender, subject, body, apps, at)
        asked["role"].append([sender, subject, body, plain(apps), got])
        return got

    def process(messages, apps, told=None):
        rows = all_(messages, apps, told)
        if not told:
            by = {(r["sender"], r["subject"]): r for r in rows}
            for m in messages:
                r, sender = by.get(((m.get("sender") or m.get("from") or ""), m.get("subject") or "")), m.get("sender") or m.get("from") or ""
                asked["mail"].append([sender, m.get("subject") or "", m.get("body") or m.get("snippet") or "", plain(apps), *([r["label"], r["signs"], r["application"]] if r else ["other"])])
        return rows
    scan.read_mail, scan.match_app, scan.process = says, role, process
    scan.classify = lambda subject, body: says(subject, body)[0]
    try:
        with open(os.devnull, "w") as nowhere:
            keep, sys.stdout = sys.stdout, nowhere
            try:
                tests.test_gmail()
                tests.test_gmail_reader()
            finally:
                sys.stdout = keep
    finally:
        scan.read_mail, scan.match_app, scan.process, scan.classify = whole, which, all_, rules.classify
    for name, some in asked.items():
        seen = {json.dumps(x): x for x in some}
        asked[name] = list(seen.values())
    return out, asked


# ---------- The two files ----------
def js(words, commit, mark):
    head = ("// Made by scripts/mail-rules.py from ApplyJet (MIT licence, Copyright (c) 2026 ApplyJet contributors), commit " + commit + ", rules " + mark + ". Never edit this file: run the script again.\n"
            "// The patterns and lists that decide what an employer's email says. A pattern is [its text, its flags, lists of texts: one of each list is in all it finds]; {{n}} is filled in when it is asked. How they are used: mail-rules.mjs.\n")
    return head + "const MAIL_WORDS = {\n" + "".join(f"  {name}: {json.dumps(value)},\n" for name, value in words.items()) + "};\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("clone", help="a clone of ApplyJet, outside this repository")
    ap.add_argument("--check", action="store_true", help="write nothing, say what would change")
    a = ap.parse_args()
    clone = os.path.abspath(a.clone)
    words, wrong, mark = read(clone)
    if wrong:
        raise SystemExit("ApplyJet's mail rules changed in a way that needs a person:\n- " + "\n- ".join(wrong))
    commit = subprocess.run(["git", "-C", clone, "rev-parse", "--short=12", "HEAD"], capture_output=True, text=True).stdout.strip() or "unknown"
    parts, mails = made_up()
    made, own = answers(clone, parts, mails)
    line = lambda some: ",\n".join(json.dumps(x, ensure_ascii=True, separators=(",", ":")) for x in some)  # noqa: E731
    cases = '{"about": "Made by scripts/mail-rules.py. Every name and address is invented. made: sender, subject, parts of the text, how they are joined, kinds, then the answer of ApplyJet.",\n'
    cases += f'"rules": "{mark}", "roles": {json.dumps(ROLES)},\n"joins": {json.dumps(JOINS)},\n"parts": [\n{line(parts)}],\n"made": [\n{line(made)}],\n"says": [\n{line(own["says"])}],\n"role": [\n{line(own["role"])}],\n"mail": [\n{line(own["mail"])}]}}\n'
    json.loads(cases)
    changed = 0
    for path, text in ((WORDS, js(words, commit, mark)), (CASES, cases)):
        old = open(path, encoding="utf-8", newline="").read().replace("\r\n", "\n") if os.path.exists(path) else ""
        if old == text:
            continue
        changed = 1
        print(("would change: " if a.check else "written: ") + os.path.relpath(path, HERE).replace(os.sep, "/"))
        if not a.check:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
    print(f"{len(words)} patterns and lists, {len(made)} made-up mails, {sum(map(len, own.values()))} questions of ApplyJet's own tests." + ("" if changed else " Nothing changed."))
    return changed if a.check else 0


if __name__ == "__main__":
    sys.exit(main())
