"""Select confirmed projects and extra items by overlap with the job description."""
import re

from .factguard import confirmed_sections
from .vendor import ats_hound

STOP = set("a an and are as at be by for from in is it of on or our the their to using we with work you your".split())


def _words(text):
    return set(re.findall(r"[a-z][a-z0-9+#]*", text.casefold())) - STOP


def rank_items(lines, advert, limit):
    advert_words = _words(advert)
    advert_text = ats_hound.norm(advert)
    skills = {term for term in ats_hound.D["tech"] + ats_hound.D["abilities"] if ats_hound.count(term, advert_text)}
    ranked = []
    for line in lines:
        text = ats_hound.norm(line)
        words = _words(line) & advert_words
        matches = {term for term in skills if ats_hound.count(term, text)}
        score = len(words) + 2 * len(matches)
        reasons = sorted(matches or words)
        ranked.append((score, line, "matches " + ", ".join(reasons) if reasons else "no direct advert overlap"))
    ranked.sort(key=lambda result: -result[0])
    return [(line, reason) for _, line, reason in ranked[:limit]]


def select(record, advert):
    sections = confirmed_sections(record)
    return {
        "Confirmed facts and roles": [(line, "") for line in sections.get("proof i can use", [])],
        "Selected projects": rank_items(sections.get("projects", []), advert, 3),
        "Selected extra items": rank_items(
            sections.get("extra items", []) + sections.get("additional items", []), advert, 5
        ),
    }
