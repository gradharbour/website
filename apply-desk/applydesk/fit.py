"""Per-client filters and fit score. Title/seniority/language rules reuse job-hunt-cloud's companies.py flags.
Permission rules only compare the JD's wording with what the client declared; they never judge the client's status."""
import datetime as dt
import re

from .core import UNRESTRICTED, norm_role, url_key
from .vendor.companies import LANGS, TOO_SENIOR, is_top

NO_SPONSOR = re.compile(
    r"\bno (?:visa |work permit )?sponsorship\b"
    r"|\b(?:unable|not able|cannot|can ?not|can't|won't|will not|do not|does not|don't|are not able|is not able) to "
    r"(?:offer |provide |support |consider )?(?:visa |work permit |employment permit )?sponsor"
    r"|\bsponsorship (?:is |will )?not (?:be )?(?:available|offered|provided|possible)"
    r"|\bwithout (?:the need for |requiring |needing )?(?:visa |employer |current or future )?sponsorship", re.I)
EU_ONLY = re.compile(
    r"\b(?:eu|eea|european union)(?:\s*/\s*eea)? (?:citizens?|nationals?|passport holders?)(?: only)?\b"
    r"|\beu only\b|\bmust (?:be|hold) (?:an? )?(?:eu|eea|european)\b", re.I)
STAMP4_ONLY = re.compile(
    r"stamp\s*4[^.]{0,40}\b(?:only|required|essential|must|is a requirement)\b"
    r"|\b(?:only|must hold|must have|requires?|required)\b[^.]{0,40}stamp\s*4", re.I)
STAMP4 = re.compile(r"\bstamp\s*4\b", re.I)
CLEARANCE = re.compile(r"security clearance|sc clearance|dv clearance", re.I)
YEARS = re.compile(r"(\d+)\s*\+?\s*(?:-\s*\d+\s*)?years", re.I)
MID_TOO_SENIOR = re.compile(r"\b(head|director|vp|vice president|principal|chief)\b", re.I)


def permission_fit(text, profile, on=None):
    """Return (blocks, flags). blocks drop the job; flags are kept for a human to read."""
    blocks, flags = [], []
    ptype = profile.get("permission_type", "")
    declared = ptype or "not stated"
    if profile.get("needs_sponsorship") and NO_SPONSOR.search(text):
        blocks.append("JD says no sponsorship; client needs sponsorship")
    if EU_ONLY.search(text) and ptype not in UNRESTRICTED:
        blocks.append(f"JD asks for EU/EEA citizens only; client declared {declared}")
    if STAMP4_ONLY.search(text) and ptype not in UNRESTRICTED:
        blocks.append(f"JD asks for Stamp 4 only; client declared {declared}")
    elif STAMP4.search(text) and ptype not in UNRESTRICTED:
        flags.append("JD mentions Stamp 4: check wording")
    if CLEARANCE.search(text):
        flags.append("security clearance mentioned")
    end = profile.get("permission_end") or ""
    if end:
        day = dt.date.fromisoformat(on or dt.date.today().isoformat())
        left = (dt.date.fromisoformat(end) - day).days
        if left < 0:
            flags.append(f"client's self-declared permission end {end} has passed: confirm with the client")
        elif left <= 90:
            flags.append(f"client's self-declared permission ends {end} ({left} days)")
    return blocks, flags


def title_match(title, targets):
    """Share (0-1) of the best target's words found in the title. 1.0 = every word of one target present."""
    words = set(norm_role(title).split())
    best = 0.0
    for t in targets:
        tw = norm_role(t).split()
        if tw:
            best = max(best, sum(w in words for w in tw) / len(tw))
    return best


def location_ok(location, profile):
    loc = (location or "").lower()
    if not loc:
        return True
    if profile.get("remote_ok") and "remote" in loc and re.search(r"ireland|emea|europe|uk ?& ?i|\bie\b", loc):
        return True
    return any(p.lower() in loc for p in profile.get("locations", []))


def evaluate(job, profile, on=None):
    """Score one job for one client. Returns dict(fit, verdict, reasons, flags)."""
    title, text = job.get("title", ""), job.get("text", "")
    reasons, flags = [], []
    match = title_match(title, profile.get("targets", []))
    if match < 0.66:
        return dict(fit=0, verdict="off_target", reasons=["title outside targets"], flags=[])
    if any(c.lower() == (job.get("company") or "").lower() for c in profile.get("exclude_companies", [])):
        reasons.append("company excluded by client")
    if not location_ok(job.get("location"), profile):
        reasons.append(f"location '{job.get('location')}' outside preferences")
    seniority = (profile.get("seniority") or "entry").lower()
    if (seniority in ("entry", "junior") and TOO_SENIOR.search(title)) or (seniority == "mid" and MID_TOO_SENIOR.search(title)):
        reasons.append("title is above the client's level")
    years = [int(y) for y in YEARS.findall(text) if int(y) < 40]
    if years and min(years) > profile.get("max_years", 99) + 1:
        reasons.append(f"asks {min(years)}+ years (client max {profile['max_years']})")
    low_title, low = title.lower(), text.lower()
    for lang in LANGS:
        if lang in profile.get("languages", []):
            continue
        if lang in low_title or re.search(rf"\b(fluent|native|proficien\w*|business[- ]level)\b[^.]{{0,40}}\b{lang}\b|\b{lang}\b[^.]{{0,25}}\b(speaking|speaker|fluent|required)\b", low):
            reasons.append(f"needs {lang}")
            break
    blocks, pflags = permission_fit(text, profile, on)
    reasons += blocks
    flags += pflags

    skills = [s.lower() for s in profile.get("skills", [])]
    overlap = sum(1 for s in skills if s and s in low)
    fit = 45 * match + 15 * location_ok(job.get("location"), profile)
    fit += 10 * (not TOO_SENIOR.search(title))
    fit += 20 * min(1.0, overlap / 6) if text else 10  # no JD text yet (LinkedIn card): neutral
    posted = (job.get("posted") or "")[:10]
    if posted:
        try:
            age = (dt.date.fromisoformat(on or dt.date.today().isoformat()) - dt.date.fromisoformat(posted)).days
            fit += 10 if age <= 7 else 5 if age <= 30 else 0
        except ValueError:
            pass
    fit += 3 * is_top(job.get("company", ""))
    fit -= 8 * len(flags)
    fit = max(0, min(100, round(fit)))
    if reasons:
        return dict(fit=fit, verdict="blocked", reasons=reasons, flags=flags)
    if fit < profile.get("min_fit", 50):
        return dict(fit=fit, verdict="low_fit", reasons=[f"fit {fit} below {profile.get('min_fit', 50)}"], flags=flags)
    return dict(fit=fit, verdict="shortlist", reasons=[], flags=flags)


def dedupe(jobs, status_rows):
    """Drop jobs already in status.csv (same link key as the platform's, or same company + role) and repeats inside
    this run."""
    seen_urls = {url_key(r["url"]) for r in status_rows} - {""}
    seen_pairs = {(r["company"].lower().strip(), norm_role(r["role"])) for r in status_rows}
    kept, dropped = [], []
    for j in jobs:
        u, pair = url_key(j["url"]), (j["company"].lower().strip(), norm_role(j["title"]))
        if (u and u in seen_urls) or pair in seen_pairs:
            dropped.append(j)
            continue
        seen_urls.add(u); seen_pairs.add(pair)
        kept.append(j)
    return kept, dropped
