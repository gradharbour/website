"""Per-client filters and fit score. Title/seniority/language rules reuse job-hunt-cloud's companies.py flags.
Permission rules only compare the JD's wording with what the client declared; they never judge the client's status."""
import datetime as dt
import re

from .core import UNRESTRICTED, norm_role, url_key
from .vendor.companies import LANGS, TOO_SENIOR, is_top, needs_language

# "No sponsorship" in the words employers use: "cannot offer visa sponsorship", "will not sponsor", "not in a position to
# offer sponsorship", "sponsorship is not available", "candidates who need sponsorship will not be considered".
NO_SPONSOR = re.compile(
    r"\bno (?:visa |work permit |employment permit )?sponsorship\b"
    r"|\b(?:unable|not able|cannot|can ?not|can['’]t|won['’]t|will not|do not|does not|don['’]t|doesn['’]t"
    r"|are not|is not|not in a position|not currently)(?:\s+(?:be\s+)?able)?(?:\s+to)?\s+(?:currently\s+)?"
    r"(?:(?:offer|provide|support|consider|give)\s+)?(?:any\s+)?(?:visa\s+|work permit\s+|employment permit\s+|work visa\s+|immigration\s+)?sponsor"
    r"|\bsponsorship (?:is |will |can )?not (?:be )?(?:available|offered|provided|possible)"
    r"|\bsponsorship (?:cannot|can['’]t|won['’]t) be (?:available|offered|provided|possible)"
    r"|\bwithout (?:the need for |requiring |needing )?(?:visa |employer |current or future )?sponsorship"
    r"|\b(?:requir\w*|need\w*) (?:visa |work permit |employment permit )?sponsorship[^.]{0,40}\b(?:not|cannot|unable|ineligible)\b", re.I)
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


# Job-title short forms and synonyms, applied to the title and the target alike (after norm_role): "SDR" and "Sales
# Development Representative" (and BDR) are one role, "AE" is Account Executive, "developer" and "engineer" are one word.
TITLE_PHRASES = [
    (re.compile(r"\b(?:sales|business) development (?:representative|rep|associate|executive)s?\b|\b[sb]drs?\b"), "sdr"),
    (re.compile(r"\baccount executives?\b|\baes?\b"), "ae"),
    (re.compile(r"\bcustomer success managers?\b|\bcsms?\b"), "csm"),
    (re.compile(r"\bswes?\b"), "software engineer"),
]
TITLE_WORDS = {"rep": "representative", "reps": "representative", "exec": "executive", "execs": "executive", "mgr": "manager",
               "sr": "senior", "jr": "junior", "dev": "engineer", "devs": "engineer", "developer": "engineer", "developers": "engineer",
               "engineers": "engineer", "assoc": "associate", "coord": "coordinator", "admin": "administrator", "and": ""}


def _title_words(text):
    t = norm_role(text)
    for pattern, canon in TITLE_PHRASES:
        t = pattern.sub(canon, t)
    out = []
    for w in t.split():
        w = TITLE_WORDS.get(w, w)
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        if w:
            out.append(w)
    return out


def title_match(title, targets):
    """Share (0-1) of the best target's words found in the title. 1.0 = every word of one target present. Short forms and
    synonyms count (TITLE_PHRASES, TITLE_WORDS)."""
    words = set(_title_words(title))
    best = 0.0
    for t in targets:
        tw = _title_words(t)
        if tw:
            best = max(best, sum(w in words for w in tw) / len(tw))
    return best


# Places in Ireland: a customer who wants "Ireland" wants a job in any of them.
IRISH_PLACES = re.compile(
    r"\b(?:ireland|dublin|cork|galway|limerick|waterford|kilkenny|wexford|wicklow|kildare|meath|louth|westmeath|offaly|laois|carlow"
    r"|tipperary|clare|kerry|mayo|sligo|leitrim|roscommon|longford|cavan|monaghan|donegal|athlone|drogheda|dundalk|swords|naas"
    r"|navan|bray|ennis|tralee|letterkenny|shannon|maynooth|blanchardstown|sandyford|tallaght)\b")


def location_ok(location, profile):
    loc = (location or "").lower()
    if not loc:
        return True
    if profile.get("remote_ok") and "remote" in loc and re.search(r"ireland|emea|europe|uk ?& ?i|\bie\b", loc):
        return True
    wanted = [p.lower() for p in profile.get("locations", []) if p.strip()]
    if any(p in loc for p in wanted):
        return True
    return any(p in ("ireland", "anywhere in ireland", "all of ireland") for p in wanted) and bool(IRISH_PLACES.search(loc))


COMPANY_NOISE = re.compile(r"\b(?:the|ltd|limited|plc|inc|incorporated|llc|llp|gmbh|corp|corporation|company|co|group|ireland|irl|dac|uc)\b")


def company_key(name):
    """An employer's name without case, punctuation and suffixes like Ltd or Ireland (server/applydesk-autopilot.mjs applydeskCompanyKey)."""
    return re.sub(r"[^a-z0-9]", "", COMPANY_NOISE.sub(" ", (name or "").lower().replace("&", " and ")))


# Euro amounts in an advert: "€32,000", "EUR 45000", "€40k". An amount followed by "per hour" or "a day" is not a year's pay.
EURO = re.compile(r"(?:€|\beur\b|\beuro\b)\s?(\d{1,3}(?:[,.\s]\d{3})+|\d{4,6}|\d{2,3}(?:\.\d)?\s?k)\b(?!\s*(?:per|an|a|/)\s*(?:hour|hr|day|week|month))", re.I)


def advertised_top_pay(text):
    """The highest yearly euro amount the advert names (10,000 to 500,000), or None."""
    amounts = []
    for m in EURO.finditer(text or ""):
        raw = m.group(1).lower().replace(" ", "")
        value = float(raw[:-1]) * 1000 if raw.endswith("k") else float(re.sub(r"[,.]", "", raw))
        if 10000 <= value <= 500000:
            amounts.append(int(value))
    return max(amounts) if amounts else None


def evaluate(job, profile, on=None, declined=None):
    """Score one job for one client. Returns dict(fit, verdict, reasons, flags). declined: declined_from(status rows), the
    roles the team declined with a reason; a job like one of them is ranked lower (declined_penalty)."""
    title, text = job.get("title", ""), job.get("text", "")
    reasons, flags = [], []
    match = title_match(title, profile.get("targets", []))
    if match < 0.66:
        return dict(fit=0, verdict="off_target", reasons=["title outside targets"], flags=[])
    employer = company_key(job.get("company"))
    if employer and any(company_key(c) == employer for c in profile.get("exclude_companies", [])):
        reasons.append("company excluded by client")
    top_pay, min_pay = advertised_top_pay(text), profile.get("min_pay") or 0
    if min_pay and top_pay and top_pay < min_pay:
        reasons.append(f"advertised pay up to €{top_pay:,} is below the client's minimum €{min_pay:,}")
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
        if needs_language(lang, title, text):
            reasons.append(f"needs {lang}")
            break
    blocks, pflags = permission_fit(text, profile, on)
    reasons += blocks
    flags += pflags

    skills = [s.lower() for s in profile.get("skills", []) + profile.get("keywords", [])]  # keywords: what they search for (a preference)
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
    lower, why = declined_penalty(job, declined)
    if lower:
        fit -= lower
        flags.append(why)
    fit = max(0, min(100, round(fit)))
    if reasons:
        return dict(fit=fit, verdict="blocked", reasons=reasons, flags=flags)
    if fit < profile.get("min_fit", 50):
        return dict(fit=fit, verdict="low_fit", reasons=[f"fit {fit} below {profile.get('min_fit', 50)}"], flags=flags)
    return dict(fit=fit, verdict="shortlist", reasons=[], flags=flags)


# The team's decline reasons (server/applydesk-forms.mjs APPLYDESK_DECLINE_REASONS). autopilot.py known_jobs writes a declined role's
# reason into its status.csv notes as DECLINED_NOTE + reason; find_jobs.py reads them back with declined_from().
DECLINE_REASONS = {"level": "wrong level", "field": "wrong kind of role", "location": "wrong place", "employer": "not this employer",
                   "pay": "pay too low", "permission": "right-to-work wording", "language": "needs another language", "other": "other"}
DECLINED_NOTE = "the team declined it: "


def declined_from(status_rows):
    """[(company, role, location, reason)] for the roles the team declined with a reason (status `skipped`)."""
    out = []
    for r in status_rows:
        note = (r.get("notes") or "").rsplit(" | ", 1)[-1]
        if r.get("status") == "skipped" and note.startswith(DECLINED_NOTE) and note[len(DECLINED_NOTE):] in DECLINE_REASONS:
            out.append((r.get("company", ""), r.get("role", ""), r.get("location", ""), note[len(DECLINED_NOTE):]))
    return out


def declined_penalty(job, declined):
    """(points, flag) a job loses because the team declined roles like it (audit item 56). It is ranked lower, never dropped:
    the same employer with "not this employer" -30; the same employer and a similar title -25; a similar title elsewhere -10
    for each decline whose reason travels (level, kind of role, pay, language, right-to-work; a place only in the same place),
    at most -20. flag names the reason for the team, or ""."""
    if not declined:
        return 0, ""
    employer, title, loc = company_key(job.get("company")), job.get("title", ""), (job.get("location") or "").lower()
    similar = lambda role: role and (title_match(title, [role]) >= 0.75 or title_match(role, [title]) >= 0.75)
    worst, elsewhere, why = 0, 0, ""
    for company, role, where, reason in declined:
        same = bool(employer) and company_key(company) == employer
        if same and reason == "employer":
            points = 30
        elif same and similar(role):
            points = 25
        elif similar(role) and reason not in ("employer", "other") and (reason != "location" or (where or "").lower() == loc):
            elsewhere = min(20, elsewhere + 10)
            why = why or DECLINE_REASONS[reason]
            continue
        else:
            continue
        if points > worst:
            worst, why = points, DECLINE_REASONS[reason]
    points = max(worst, elsewhere)
    return points, (f"the team declined a similar role ({why})" if points else "")


def dedupe(jobs, status_rows):
    """Drop jobs already in status.csv (same link key as the platform's, or the same employer and the same title, short forms
    and Ltd-style suffixes aside) and repeats inside this run. prepare puts the platform's earlier jobs in status.csv."""
    seen_urls = {url_key(r["url"]) for r in status_rows} - {""}
    seen_pairs = {(company_key(r["company"]), " ".join(_title_words(r["role"]))) for r in status_rows}
    kept, dropped = [], []
    for j in jobs:
        u, pair = url_key(j["url"]), (company_key(j["company"]), " ".join(_title_words(j["title"])))
        if (u and u in seen_urls) or pair in seen_pairs:
            dropped.append(j)
            continue
        seen_urls.add(u); seen_pairs.add(pair)
        kept.append(j)
    return kept, dropped
