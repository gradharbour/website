"""Vendored from job-hunt-cloud/tools/humanize_check.py.
Humanise check for a resume Markdown file: flags wording that reads as AI-written.
Usage: python tools/humanize_check.py resumes_md/<Name>.md ["jd keyword1,jd keyword2"]
JD keywords passed in are allowed even if they appear on the cliche list.
Exit code 1 if anything is flagged.

Changed 17 Dec 2026 (job engine v2, P3 human CV builder): the word list lives in ai_tells.txt (maintained, one entry
per line); new AI-tell patterns: "not X, but Y" / "it's not X, it's Y" reveal openers, triples of three in more than one
line, stacked ", -ing" clause tails, a low sentence-length spread, and the same bullet opener twice in a row. The
Key Skills section is never read as prose (a skills list is not a "triple")."""
import os
import re
import statistics
import sys
from collections import Counter

WORDS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ai_tells.txt")


def load_words(path=WORDS_FILE):
    """The maintained AI-tell list: one entry per line, '#' starts a note."""
    with open(path, encoding="utf-8") as f:
        return [ln.strip().lower() for ln in f if ln.strip() and not ln.lstrip().startswith("#")]


CLICHES = load_words()
SKIP_SECTIONS = {"key optimizations summary"}


def resume_text(md):
    out, skip = [], False
    for ln in md.splitlines():
        if ln.startswith("## "):
            skip = ln[3:].strip().lower() in SKIP_SECTIONS
            continue
        if not skip and ln.strip():
            out.append(ln)
    return out


# "not X, but Y", "it's not X, it's Y", "this isn't X, it's Y": the reveal opener.
REVEAL = re.compile(r"(?:\bnot\b|n[\'’]t\b)[^.;:!?]{1,60}?,\s*(?:but|it[\'’]?s|it is|it was|they[\'’]re|we[\'’]re)\b", re.I)
# A list of three short items: "calls, emails and chats", "planned, ran and reviewed".
TRIPLE = re.compile(r"\b[\w'-]+(?: [\w'-]+){0,2}, [\w'-]+(?: [\w'-]+){0,2},? (?:and|or) [\w'-]+", re.I)
NOT_PARTICIPLE = {"during", "according", "morning", "evening", "nothing", "something", "anything", "everything",
                  "string", "thing", "spring", "king", "ring", "bring", "wing", "ceiling", "building", "training",
                  "marketing", "engineering", "accounting", "banking", "consulting", "pricing", "hiring", "billing"}
TAIL = re.compile(r",\s+(\w+ing)\b", re.I)


def tails(line):
    return [w for w in TAIL.findall(line) if w.lower() not in NOT_PARTICIPLE]


def prose_lines(md):
    """Sentences a person writes: bullets and summary lines, not headings, role lines or the skills list."""
    out, skills = [], False
    for ln in md.splitlines():
        s = ln.strip()
        if s.startswith("#"):
            title = s.lstrip("#").strip().lower()
            skills = s.startswith("## ") and ("skill" in title or title in SKIP_SECTIONS)
            continue
        if skills or not s or s.startswith("**") or s.startswith("- **") or " | " in s:
            continue
        out.append(s[2:].strip() if s.startswith("- ") else s)
    return out


def check(md, allowed=()):
    lines = resume_text(md)
    text = "\n".join(lines)
    low = text.lower()
    allowed = [a.lower() for a in allowed]
    issues = []
    for c in CLICHES:
        if c in low and not any(c in a for a in allowed):
            n = low.count(c)
            issues.append(f'AI-sounding word "{c}" x{n}')
    if "—" in text or " -- " in text:
        issues.append(f"em dashes x{text.count(chr(8212))}: use commas or full stops")
    bullets = [l[2:].strip() for l in lines if l.startswith("- ") and not l.startswith("- **")]
    first = Counter(re.sub(r"[^a-z]", "", b.split()[0].lower()) for b in bullets if b.split())
    for w, n in first.items():
        if n > 2:
            issues.append(f'bullet opener "{w}" used {n} times (max 2)')
    lens = [len(b.split()) for b in bullets]
    if len(lens) >= 6 and max(lens) - min(lens) < 6:
        issues.append("bullets are all about the same length: mix short and longer ones")
    for b in bullets:
        if re.search(r"\b(\w+), (\w+),? and (\w+) (\w+)\b", b) and b.count(",") >= 3:
            issues.append(f'list-heavy bullet (comma stacking): "{b[:60]}..."')
            break
    prev = None
    for b in bullets:
        w = re.sub(r"[^a-z]", "", b.split()[0].lower()) if b.split() else ""
        if w and w == prev:
            issues.append(f'bullet opener "{w}" twice in a row: vary how bullets start')
            break
        prev = w
    prose = prose_lines(md)
    reveals = [p for p in prose if REVEAL.search(p)]
    if reveals:
        issues.append(f'reveal opener ("not X, but Y"): "{reveals[0][:60]}"')
    triples = [p for p in prose if TRIPLE.search(p)]
    if len(triples) > 1:
        issues.append(f"lists of three in {len(triples)} lines: keep one at most")
    stacked = [p for p in prose if len(tails(p)) >= 2]
    if stacked:
        issues.append(f'stacked clause tails (", improving ..., raising ..."): "{stacked[0][:60]}"')
    ending = [p for p in prose if re.search(r",\s+\w+ing\b[^,]*$", p) and tails(p)]
    if len(ending) >= 3:
        issues.append(f'clause tail ", -ing ..." ends {len(ending)} lines: end with the result instead')
    sentences = [s for p in prose for s in re.split(r"(?<=[.!?])\s+", p) if len(s.split()) >= 3]
    lens = [len(s.split()) for s in sentences]
    if len(lens) >= 6 and statistics.pstdev(lens) / statistics.mean(lens) < 0.2:
        issues.append("sentences are all about the same length: mix short and longer ones")
    if re.search(r"\bI\b", text):
        issues.append('uses "I"')
    return issues


if __name__ == "__main__":
    md = open(sys.argv[1], encoding="utf-8").read()
    allowed = [k.strip() for k in sys.argv[2].split(",")] if len(sys.argv) > 2 else []
    found = check(md, allowed)
    print("Humanise check: " + ("clean" if not found else f"{len(found)} issue(s)"))
    for f in found:
        print(" -", f)
    sys.exit(1 if found else 0)
