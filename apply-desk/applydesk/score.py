"""A role's score from 1 to 5 against the customer's confirmed record.md, with one plain reason (job engine v2, spec
section 3). The reason is shown to the customer ("Matches 4 of 5 must-haves; no Salesforce"); the number is for the team only.

Must-haves are the tools and skills from the ATS Hound dictionary that the advert asks for, read from its requirements part
when it has one. Each counts as matched only when record.md names it (never the CV draft, never a guess). An agency repost
and a ghost listing (reposted often or open a long time) each lower the score by one; neither hides the role.
"""
import re

from .vendor import ats_hound

MAX_MUST = 8
REQUIREMENTS = re.compile(
    r"^\s*(?:#+\s*)?(?:requirements|what you(?:'|’)ll need|what we(?:'|’)re looking for|must[- ]haves?|qualifications|you have|about you"
    r"|skills (?:and|&) experience|essential(?: criteria)?|who you are|you will have|the ideal candidate)\b.*$", re.I | re.M)
NICE = re.compile(r"^\s*(?:#+\s*)?(?:nice to have|bonus|desirable|preferred|benefits|what we offer|perks)\b.*$", re.I | re.M)


def requirements_part(text):
    """The advert's requirements part (from its heading to the next nice-to-have or benefits heading), else the whole text."""
    m = REQUIREMENTS.search(text or "")
    if not m:
        return text or ""
    rest = text[m.end():]
    stop = NICE.search(rest)
    return rest[:stop.start()] if stop else rest


def _within(small, big):
    return re.search(r"(?<![a-z0-9])" + re.escape(small) + r"(?![a-z0-9])", big) is not None


def must_haves(text):
    """Up to MAX_MUST dictionary terms the advert asks for, in the order the advert names them, spelled as the advert spells them."""
    part = requirements_part(text)
    found = []
    for term in ats_hound.D["tech"]:
        pattern = r"(?<![A-Za-z0-9])" + re.escape(term).replace(r"\ ", r"\s+") + r"(?![A-Za-z0-9])"
        m = re.search(pattern, part, re.I)
        if m:
            found.append((m.start(), -len(term), re.sub(r"\s+", " ", m.group(0))))
    found.sort()
    out, seen = [], []
    for _, _, term in found:
        low = term.lower()
        if any(_within(low, s) or _within(s, low) for s in seen):  # "Sales" inside "Field sales" counts once
            continue
        seen.append(low)
        out.append(term)
    return out[:MAX_MUST]


def score(job, record_text):
    """(score 1-5, reason up to 200 characters)."""
    musts = must_haves(job.get("text", ""))
    record = ats_hound.norm(record_text or "")
    have = [m for m in musts if ats_hound.count(m, record)]
    missing = [m for m in musts if m not in have]
    parts = []
    if musts:
        share = len(have) / len(musts)
        points = 5 if share >= 0.8 else 4 if share >= 0.6 else 3 if share >= 0.4 else 2 if share >= 0.2 else 1
        parts.append(f"Matches {len(have)} of {len(musts)} must-haves")
        if missing:
            parts.append("no " + " or ".join(missing[:2]))
    else:
        points = 3
        parts.append("Title matches your targets; the advert names no clear must-haves" if job.get("text")
                     else "Title matches your targets; the full advert is not read yet")
    if job.get("agency"):
        points -= 1
        parts.append("posted by a recruitment agency")
    if job.get("ghost"):
        points -= 1
        parts.append("advert has been open a long time")
    reason = "; ".join(parts)
    return max(1, min(5, points)), (reason if len(reason) <= 200 else reason[:199] + "…")
