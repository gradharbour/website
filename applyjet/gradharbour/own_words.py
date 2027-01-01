"""own_words.py: the lines of a customer's own CV, put under the headings of facts.md. For the first draft of the facts (tools/gradharbour.py).

The tools read a job only from a line "### Title | Company, City | Jan 2024 - Present" (gradharbour/truth.py). So that nobody has to type
them again, a line that names a job with its dates becomes one. Every other line stays as it was written, under the heading where it stood.
Nothing is added, left out or worked out, and all of it is a draft that a person of the team reads and confirms.
"""
import re

HEADS = (("experience", r"(?:professional |work(?:ing)? |relevant |other |career |employment )*(?:experience|history|employment|career)(?: history| summary)?"),
         ("education", r"(?:education|qualifications|academic|certificat|training|licen[cs]es)[\w ,&/-]*"),
         ("projects", r"(?:\w+ )?projects?"),
         ("tools", r"(?:key |core |technical |it |computer |other |main )*(?:skills|tools|technolog|software|competenc|languages)[\w ,&/-]*"),
         ("other", r"(?:professional |personal |career )?(?:summary|profile|statement|objective|about me|interests|hobbies|awards|achievements|volunteering|references)[\w ,&/-]*"))
MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{4}|\d{1,2}[/.]\d{4}|\d{4}"
DATES = re.compile(rf"[\s,(|:–—-]*\b((?:{MONTH})\s*(?:-|–|—|\bto\b|\buntil\b)\s*(?:{MONTH}|present|now|today|current|ongoing))\)?\.?\s*$", re.I)
STUDY = re.compile(r"\b(?:b\.?sc|b\.?a|b\.?eng|m\.?sc|m\.?a|mba|ph\.?d|bachelor|master|diploma|certificate|degree|leaving cert\w*|university|college|school|erasmus)\b", re.I)
ROLE = re.compile(r"\b(?:engineer|developer|programmer|architect|tester|analyst|scientist|researcher|designer|technician|electrician|mechanic|operator|driver|picker|packer|worker|"
                  r"manager|supervisor|director|lead|head|chief|president|founder|owner|partner|officer|administrator|coordinator|co-ordinator|executive|representative|specialist|"
                  r"consultant|adviser|advisor|agent|associate|assistant|clerk|secretary|receptionist|cashier|accountant|auditor|bookkeeper|buyer|planner|strategist|marketer|recruiter|"
                  r"nurse|midwife|doctor|pharmacist|therapist|carer|caregiver|teacher|tutor|lecturer|trainer|instructor|chef|cook|barista|bartender|waiter|waitress|cleaner|"
                  r"intern|trainee|apprentice|graduate|volunteer|freelancer|contractor|sdet|"
                  r"porter|writer|editor|translator|interpreter|journalist|photographer|videographer|producer|animator|illustrator|artist|paralegal|solicitor|lawyer|economist|statistician|actuary|underwriter|broker|"
                  r"trader|banker|teller|controller|inspector|surveyor|estimator|chemist|biologist|dentist|physiotherapist|psychologist|counsellor|librarian|professor|principal|fellow|host|hostess|housekeeper|"
                  r"concierge|caretaker|steward|stewardess|courier|labourer|plumber|carpenter|painter|welder|fitter|machinist|gardener|farmer|butcher|baker|hairdresser|stylist|beautician|nanny|merchandiser|"
                  r"salesperson|salesman|saleswoman|ambassador|promoter|fundraiser|moderator|evangelist|scrum master)\b", re.I)       # server/fact-jobs.mjs of the website has the same words
SMALL = {"of", "and", "in", "for"}
BULLET = re.compile(r"^\s*(?:[-*•▪●◦–—]|o(?= ))\s+")


def whole(lines):
    """The lines of a PDF end where the page ends. What goes on in small letters, or after a line that is as wide as the page, belongs to the
    line before."""
    lines = [x.strip() for x in lines if x.strip()]
    out, wide, last = [], max([60, *map(len, lines)]) * 0.92, ""
    for line in lines:
        goes_on = line[0].islower() or len(last) >= wide and not re.search(r"(?:[.)]|\d{4})$", last) and not job_line(line)
        if out and goes_on and not BULLET.match(line) and not head_of(line) and not head_of(out[-1]):
            out[-1] += " " + line
        else:
            out.append(line)
        last = line
    return out


def head_of(line):
    text = line.strip().strip("#*: ").lower()
    return next((name for name, rx in HEADS if re.fullmatch(rx, text)), None) if len(text) < 60 and not BULLET.match(line) else None


def job_line(line):
    """"### Title | Company, City | dates" from a line such as "Title, Company, City, March 2022 - present", None from any other."""
    m = DATES.search(line)
    if not m or BULLET.match(line) or STUDY.search(line[:m.start()]):
        return None
    head = line[:m.start()].strip(" ,|–—-")
    parts = [x.strip() for x in re.split(r"\s*\|\s*" if "|" in head else r"\s+[–—-]\s+" if re.search(r"\s[–—-]\s", head) else r"\s+at\s+" if re.search(r"\sat\s", head) else r",\s*", head) if x.strip()]
    if len(parts) < 2 or len(parts[0].split()) > 9:
        return None
    return f"### {parts[0]} | {', '.join(parts[1:])} | {m[1]}"


def titles_first(text):
    """The facts, with every job as "### Title | Company, City | dates". Many CVs have the title on a line of its own and under it "Company | City | dates", and
    read as it stands the company would be the title and the city the employer. Only such a pair becomes one line: no word is added or left out."""
    out = []
    for line in text.splitlines():
        cells = [x.strip() for x in line.lstrip("# ").split("|")]
        n = next((n for n in range(len(out) - 1, -1, -1) if out[n].strip()), None)
        above = BULLET.sub("", out[n]).strip() if n is not None and not out[n].startswith("#") else ""
        name = [x for x in re.findall(r"[^\W_][\w.+#'-]*", above) if x.lower() not in SMALL]
        if (line.startswith("### ") and len(cells) > 2 and DATES.search(cells[-1]) and not ROLE.search(cells[0]) and ROLE.search(above)
                and len(name) < 9 and all(x[0].isupper() or x[0].isdigit() for x in name) and not re.search(r"^\w+ed\b|[.:;|]$", above)):
            del out[n:]
            line = f"### {above} | {', '.join(cells[:-1])} | {cells[-1]}"
            out += [""] * bool(out and out[-1].strip())
        out.append(line)
    return "\n".join(out) + "\n" * text.endswith("\n")


def sort_out(lines):
    """{"experience": [...], "education": [...], "tools": [...], "projects": [...], "other": [...]}: the same lines, each under its heading."""
    out, at = {k: [] for k in ("experience", "education", "tools", "projects", "other")}, "other"
    for line in lines:
        head = head_of(line)
        if head:
            at = head
            continue
        job = job_line(line) if at in ("experience", "other") else None
        if job:
            at = "experience"
            out[at] += [""] * bool(out[at]) + [job]
        else:
            out[at].append("- " + BULLET.sub("", line))
    return out
