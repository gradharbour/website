"""Shared lists for the job search: target keywords, top-tier employers, ATS board slugs and filters.

Everybody's search follows their own profile/candidate.json: targets (search_keywords, roles, max_years_required, avoid_title_words,
priority_employers) and work_rights.skip_if_job_requires. What it does not say is not filtered. The lists KEYWORDS and TOP_TIER are a
general example, used only when a profile says "targets": {"built_in_search": true}.
Places, way of working, right to work, languages and pay are the settings of world.me(), and tools/world.py decides on each job:
sieve() asks it for every source of the search in the same way.
"""
import re

import world, ws

# A general example: titles of many kinds, and very large employers of the world. Your own go into the profile (targets).
KEYWORDS = ["office manager", "account executive", "registered nurse", "accountant", "software engineer", "teacher", "project manager", "warehouse operative"]
TOP_TIER = [
    "google", "microsoft", "amazon", "ibm", "intel", "oracle", "sap", "cisco", "siemens", "bosch", "samsung", "sony", "toyota", "volvo",
    "airbus", "boeing", "maersk", "dhl", "nestlé", "unilever", "coca-cola", "pepsico", "procter", "danone", "ikea", "walmart", "carrefour",
    "nike", "adidas", "pfizer", "novartis", "roche", "bayer", "johnson & johnson", "hsbc", "allianz", "axa", "deloitte", "marriott", "hilton",
]

# Public job boards (slug -> display name). They list the jobs of a company in all countries. Unknown/renamed slugs are skipped quietly.
# Your own employers: `python tools/find_board.py "Acme"` finds the board, and it goes into targets.boards of profile/candidate.json.
GREENHOUSE = {
    "stripe": "Stripe", "intercom": "Intercom", "datadog": "Datadog", "okta": "Okta", "twilio": "Twilio",
    "cloudflare": "Cloudflare", "mongodb": "MongoDB", "dropbox": "Dropbox", "gitlab": "GitLab", "airbnb": "Airbnb",
    "pinterest": "Pinterest", "toast": "Toast", "samsara": "Samsara", "squarespace": "Squarespace",
    "elastic": "Elastic", "asana": "Asana", "databricks": "Databricks",
    "fivetran": "Fivetran", "pagerduty": "PagerDuty", "zscaler": "Zscaler", "coinbase": "Coinbase",
    "anthropic": "Anthropic", "sumup": "SumUp", "gongio": "Gong", "qualtrics": "Qualtrics", "hubspotjobs": "HubSpot", "reddit": "Reddit", "adyen": "Adyen",
    "riotgames": "Riot Games", "zoominfo": "ZoomInfo", "klaviyo": "Klaviyo", "newrelic": "New Relic", "wrike": "Wrike", "kaseya": "Kaseya", "rubrik": "Rubrik",
    "monzo": "Monzo", "block": "Block", "sentinellabs": "SentinelOne", "tenableinc": "Tenable", "salesloft": "Salesloft", "ripple": "Ripple",
}
ASHBY = {
    "vanta": "Vanta", "harvey": "Harvey", "notion": "Notion", "ramp": "Ramp", "wayflyer": "Wayflyer",
    "linear": "Linear", "deel": "Deel", "openai": "OpenAI", "cohere": "Cohere",
    "kraken.com": "Kraken", "paddle": "Paddle", "oyster": "Oyster", "airwallex": "Airwallex", "snowflake": "Snowflake", "surveymonkey": "SurveyMonkey", "quantcast": "Quantcast",
}
LEVER = {
    "palantir": "Palantir", "spotify": "Spotify", "mistral": "Mistral AI", "dnb": "Dun & Bradstreet",
}
# The boards that tools/board_readers.py reads: {system: {slug: name}}. How a slug is written stands in the reader.
MORE = {
    "workday": {
        "salesforce.wd12/External_Career_Site": "Salesforce", "workday.wd5/Workday": "Workday", "mastercard.wd1/CorporateCareers": "Mastercard", "paypal.wd1/jobs": "PayPal",
        "adobe.wd5/external_experienced": "Adobe", "zendesk.wd1/zendesk": "Zendesk", "accenture.wd103/AccentureCareers": "Accenture", "cisco.wd5/Cisco_Careers": "Cisco",
        "crowdstrike.wd5/crowdstrikecareers": "CrowdStrike", "fiserv.wd5/EXT": "Fiserv", "statestreet.wd1/Global": "State Street", "diageo.wd3/Diageo_Careers": "Diageo",
        "intel.wd1/External": "Intel", "pfizer.wd1/PfizerCareers": "Pfizer", "medtronic.wd1/MedtronicCareers": "Medtronic", "jj.wd5/JJ": "Johnson & Johnson",
        "abbott.wd5/abbottcareers": "Abbott", "stryker.wd1/StrykerCareers": "Stryker", "etsy.wd5/Etsy_Careers": "Etsy", "ouryahoo.wd5/careers": "Yahoo",
        "dowjones.wd1/Dow_Jones_Career": "Dow Jones", "sprinklr.wd1/careers": "Sprinklr", "procore.wd12/Procore_External_Careers": "Procore", "iqvia.wd1/IQVIA": "IQVIA",
        "zalando.wd3/ZalandoSiteWD": "Zalando", "arcticwolf.wd1/External": "Arctic Wolf", "guidewire.wd5/external": "Guidewire", "clio.wd3/ClioCareerSite": "Clio",
    },
    "amazon": {"jobs": "Amazon"},
    "google": {"jobs": "Google"},
}
OFF = {  # boards that are not asked, and why; take the line out when the company has jobs under this name again
    "ashby:deel": "looked dead on 23 Dec 2026: nothing under this name",
    "lever:spotify": "looked dead on 23 Dec 2026: nothing under this name",
    "lever:mistral": "nothing under this name on 26 Dec 2026",
}

TOO_SENIOR = re.compile(r"\b(senior|sr\.?|lead|head|director|vp|vice president|principal|staff|chief|manager of|enterprise)\b|^manager\b|\bmanager,", re.I)
PLACE_MOST = 200  # letters of a place, as in db/schema.json


def boards() -> dict:
    """{system: {slug: name}} of every board that is asked: the lists above and the person's own (targets.boards of the profile, written
    "greenhouse:acme=Acme Ltd"; tools/find_board.py finds them)."""
    out = {"greenhouse": dict(GREENHOUSE), "ashby": dict(ASHBY), "lever": dict(LEVER), **{k: dict(v) for k, v in MORE.items()}}
    import profile as P  # tools/profile.py
    mine = (P.load().get("targets") or {}).get("boards") or []
    for line in [mine] if isinstance(mine, str) else mine:
        spec, _, name = str(line).partition("=")
        system, _, slug = spec.strip().partition(":")
        if slug.strip():
            out.setdefault(system.strip().lower(), {})[slug.strip()] = name.strip() or slug.strip()
    return out


def built_in() -> bool:
    """The lists of this file and the patterns of the search tools are a general example, used when profile/candidate.json says so (targets.built_in_search)."""
    if ws.client() != ws.ME:
        return False
    import profile as P  # tools/profile.py
    return (P.load().get("targets") or {}).get("built_in_search") is True


def client_says(part, key):
    """A list from the profile of the person we work for, for example ("targets", "roles"). None when the built-in lists are used."""
    if built_in():
        return None
    import profile as P  # tools/profile.py
    v = (P.load().get(part) or {}).get(key) or []
    return [str(x).strip() for x in ([v] if isinstance(v, (str, int, float)) else v) if str(x).strip()]


def _any(words, text):
    """True when one of the plain words or phrases is in the text as whole words."""
    return bool(words) and bool(re.search(r"(?<!\w)(?:" + "|".join(map(re.escape, words)) + r")(?!\w)", text, re.I))


def keywords() -> list:
    """Search phrases for the job boards."""
    mine = client_says("targets", "search_keywords")
    return KEYWORDS if mine is None else mine or client_says("targets", "roles")


def linkedin_site(at) -> str:
    """LinkedIn's address for the country of a search place (a row of world.search_at)."""
    return f"{at['li']}.linkedin.com" if at.get("li") else "linkedin.com"


def by_hand(me) -> list:
    """What the tools cannot search by themselves, one line for each question: the sites that are switched on, with the places of today."""
    import config as C
    rows, out = world.search_at(me), []
    word = "remote " if me["way"] == "remote" else ""
    for s in C.sites():
        if s.get("kind") == "indeed":
            for r in rows:
                town = "remote" if word else r["text"].split(",")[0]
                out.append(f"{s.get('l')} (the Indeed connector): country_code {r['cc']}, location \"{town}\"")
        elif s.get("kind") != "feed" and s.get("domain") and s["id"] not in ("linkedin", "greenhouse", "ashby", "lever", "boards"):
            lands = [r["cc"] for r in rows]
            if s.get("cc"):  # a site of one country is asked only when a chosen place is there
                lands = [s["cc"]] if s["cc"] in world.LANDS and any(world.inside(x, world.LANDS[s["cc"]]["n"]) for x in me["places"]) else []
            out += [f"{s.get('l')}: site:{s['domain']} <keyword> {word}{world.LANDS[cc]['n']}" for cc in dict.fromkeys(lands)]
    return out


# ----------------------------------------------- does it fit, for every source --
def judge(job, me) -> dict:
    """world.fits() for a job that was found. A few words of a search page are not the posting: when they do not say how the work is
    done, nobody has read it yet."""
    r = world.fits(job, me)
    if r["step"] == 1 and (job.get("part") or len((job.get("text") or "").split()) < 60) and not world.way_of_working(job)["said"]:
        return world.fits({**job, "text": ""}, me)
    return r


def _short(location, me):
    """A long list of places in the length that is saved, the ones that count for this person first."""
    mine = [p for x in (*me["places"], *me["remote_from"]) for p in world.place_of(x)]
    parts = [x.strip() for x in location.split(";") if x.strip()]
    parts.sort(key=lambda x: not any(world.touches(p, q) for p in world.place_of(x) for q in mine))
    while len(parts) > 1 and len("; ".join(parts)) > PLACE_MOST:
        parts.pop()
    return "; ".join(parts)[:PLACE_MOST]


def sieve(jobs, me, left):
    """The jobs at a chosen place and with the chosen way of working. Each one gets way, remote_in, marks and why (left out by a later
    rule, "" when not), and clear: False when only a person can say if place and way are right. The others are only counted, in the dict left."""
    for j in jobs:
        j["location"] = str(j.get("location") or "")
        if len(j["location"]) > PLACE_MOST:
            j["location"] = _short(j["location"], me)
        r = judge(j, me)
        if r["step"] in (1, 2):
            left[(j["company"].lower(), j["title"].lower(), j["location"].lower())] = {**r, "location": j["location"]}
            continue
        clear = r["ok"] and world.fits_place(j, me)["clear"]
        yield {**j, "way": r["way"], "remote_in": r["remote_in"], "marks": r["marks"], "why": "" if r["ok"] else r["why"], "clear": clear}


def left_text(left) -> str:
    """"Left out: 31 not in a chosen place, 9 not remote", or "" when nothing was."""
    n = {}
    for r in left.values():
        k = ("not in a chosen place" if not r["why"].startswith("Remote, but") else "remote, but for people elsewhere") if r["step"] == 2 \
            else "fully remote" if r["way"] == "remote" else "not remote"
        n[k] = n.get(k, 0) + 1
    return "Left out: " + ", ".join(f"{v} {k}" for k, v in sorted(n.items(), key=lambda x: -x[1])) if n else ""


def wanted(title: str, owner_rx, owner_not) -> bool:
    """The title is in the field of the search: the owner's two patterns, or the roles and keywords of the client."""
    if built_in():
        return bool(owner_rx.search(title)) and not owner_not.search(title)
    import run_schedule
    return run_schedule.family_ok(title, client_says("targets", "roles") + keywords())


def is_top(company: str) -> bool:
    c = (company or "").lower() + " "
    mine = client_says("targets", "priority_employers")
    return any(re.search(r"(^|[^a-z])" + re.escape(t.strip().lower()) + r"([^a-z]|$)", c) for t in (TOP_TIER if mine is None else mine))


LEVEL = set("senior sr junior jr lead head principal staff chief associate graduate intern trainee entry mid level experienced i ii iii iv the of and for in a to m w d f x".split())


COMMON = set("manager executive representative specialist associate assistant officer analyst partner business team agent advisor consultant coordinator operator engineer".split())


IN_FULL = {"sdr": "sales development representative", "bdr": "business development representative", "ae": "account executive", "am": "account manager", "csm": "customer success manager",
           "isr": "inside sales representative", "ppc": "paid search", "rep": "representative", "reps": "representative", "exec": "executive", "mgr": "manager", "biz": "business", "dev": "development"}


def _title_words(text):
    """The words of a title or a role that say something, abbreviations in full and without its level."""
    import run_schedule
    words = [x for w in run_schedule._words(text) for x in IN_FULL.get(w, w).split()]
    return [w for w in words if w not in LEVEL]


def rank(job, me) -> tuple:
    """(points, why) of a found job, 0 to 6 and without any AI: a wanted role in its title (3 when it stands there as it is, 2 for most of its words, 1 for a part
    that is more than "manager"), a chosen town that is named (1), a priority employer (1), posted in the last 3 days (1). It only sorts the list: what is
    left out is decided by flags() and world.py. The idea is that of career-ops (lib/inbox-rank.mjs, MIT, THIRD_PARTY.md)."""
    import run_schedule
    have, best, role_of = _title_words(job.get("title")), 0, ""
    for role in [alt for r in (client_says("targets", "roles") or []) + keywords() for alt in re.split(r"[/,|(]| or ", r)]:
        want = _title_words(role)
        both = set(want) & set(have)
        part = len(both) / len(set(want)) if want else 0
        p = 3 if want and f" {' '.join(want)} " in f" {' '.join(have)} " else 2 if part >= 0.6 or want and run_schedule.family_ok(job.get("title"), [role]) else 1 if part >= 0.34 and both - COMMON else 0
        if p > best:
            best, role_of = p, role.strip()
    why = [f"{('', 'a part of ', 'most of ', '')[best]}\"{role_of}\""] if best else []
    towns = [p["city"] for x in me["places"] for p in world.place_of(x) if p["city"]]
    here = next((t for t in towns if any(p["city"] == t for p in world.place_of(job.get("location")))), "")
    new = str(job.get("posted") or "")
    fresh = bool(re.match(r"\d+ (?:minute|hour)s? ago|[123] days? ago", new)) or bool(re.match(r"\d{4}-\d\d-\d\d$", new)) and 0 <= (run_schedule.today() - run_schedule.dt.date.fromisoformat(new)).days <= 3
    for yes, w in ((here, here), (is_top(job.get("company")), "priority employer"), (fresh, "new")):
        if yes:
            best, why = best + 1, [*why, w]
    return best, ", ".join(why)


_NUM = {w: n for n, w in enumerate("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen".split(), 1)}
_YEARS = re.compile(r"(?<![\d.,€$£])(?P<a>\d{1,2}|" + "|".join(_NUM) + r")\s*(?:\(\d{1,2}\)\s*)?(?P<plus>\+|or more|plus)?\s*(?:(?:-|–|—|to|and)\s*(?P<b>\d{1,2}|" + "|".join(_NUM) + r")\+?\s*)?[\s-]*(?:years?|yrs?)\b['’]?(?P<after>[^.;•\n]{0,90})", re.I)
_EXPERIENCE = re.compile(r"^[\s,]*(?:\w+[\s,/&-]+){0,9}?(?:experience|exp\b|background|track record|working (?:in|with|as)|in (?:a |an )?(?:\w+[\s,/&-]+){0,4}?(?:role|sales|marketing|position|environment|field|industry))", re.I)
_NOT_ASKED = re.compile(r"(?:up to|maximum(?: of)?|less than|under|within(?: the)?(?: next| last)?|over the (?:last|past|next)|(?:for|with|has|have|had|our|celebrating|combined|bring(?:s|ing)?)(?: \w+){0,2} (?:over|more than|nearly|almost)|"
                        r"\b(?:we|company|team|firm|business|founded|established|history)\b[^.]{0,40})\s*$", re.I)
_NICE = re.compile(r"\b(?:nice to have|preferred|preferably|ideally|desirable|desired|a plus|an advantage|bonus|would be)\b", re.I)


def years_asked(text):
    """The years of experience that an advert asks for: the lowest number that it says is needed, None when it says none. Not the age of the company
    ("over 20 years in business"), not "up to 3 years", not a wish ("5 years preferred"). The idea is that of career-ops (jd-years.mjs, MIT, THIRD_PARTY.md)."""
    asked = []
    for m in _YEARS.finditer(text or ""):
        before = re.split(r"[.;•\n]", text[max(0, m.start() - 70):m.start()])[-1]
        alone = m["plus"] and not m["after"].strip(" ,)")          # "8+ years", as a label
        if not (alone or _EXPERIENCE.search(m["after"]) or re.search(r"\bexperience\b\W{0,3}(?:\w+\W+){0,5}$", before, re.I)) or _NOT_ASKED.search(before) or _NICE.search(before[-40:]) or _NICE.search(m["after"]):
            continue
        n = [int(x) if x.isdigit() else _NUM[x.lower()] for x in (m["a"], m["b"]) if x]
        if min(n) <= 20:
            asked.append(min(n))
    return min(asked) if asked else None


def _client_flags(t, body):
    """flags() with the client's own rules."""
    out = ["title to avoid"] if _any(client_says("targets", "avoid_title_words"), t) else []
    out += [f"asks for {x}" for x in client_says("work_rights", "skip_if_job_requires") if _any([x], body)]
    most = re.search(r"\d+", " ".join(client_says("targets", "max_years_required")))
    n = years_asked(body)
    if n and most and n > int(most.group()):
        out.append(f"{n}+ years")
    return out


def flags(title: str, text: str = "", why: str = "") -> list:
    """Reasons a job may not fit: its title, the years it asks for, and why, the answer of tools/world.py. Empty list = looks fine."""
    t, body, out = title or "", (text or "").lower(), [why] if why else []
    if not built_in():
        return out + _client_flags(t, body)
    if TOO_SENIOR.search(t):
        out.append("senior title")
    n = years_asked(body)
    if n and n >= 5:
        out.append(f"{n}+ years")
    return out


