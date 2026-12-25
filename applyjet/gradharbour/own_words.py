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
