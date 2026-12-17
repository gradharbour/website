"""Google-style job search queries (job engine v2, spec section 2; master plan Contract 2). The same behaviour as the
DublinStartupMap copy: both are checked against one fixture of expected strings (tests/fixtures/queries/expected.json).

  build_queries(role, city, hours) -> [{"q": str, "tbs": "qdr:h" | "qdr:d" | "qdr:w", "group": str}]

Groups: "ats-<n>" (applicant tracking system hosts, split so no query is over 32 words), "careers" (employers' own careers
pages) and "linkedin-posts" (an X-ray of "we're hiring" posts, used only to discover employers and roles, never to apply).
Every query but the X-ray leaves out LinkedIn, Indeed and Glassdoor and one-click "easy apply" listings. Queries run through
Firecrawl search (Google's Custom Search JSON API closes on 1 Jan 2027).
"""
import re

MAX_WORDS = 32
# Public job pages of applicant tracking systems that list Irish roles; one site: per host (a site: also covers subdomains).
ATS_HOSTS = [
    "boards.greenhouse.io", "job-boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com", "apply.workable.com",
    "myworkdayjobs.com", "jobs.personio.de", "jobs.smartrecruiters.com", "teamtailor.com", "bamboohr.com",
    "recruitee.com", "applytojob.com", "ats.rippling.com", "breezy.hr", "icims.com", "taleo.net", "successfactors.eu",
    "app.dover.com",
]
EXCLUDE = '-site:linkedin.com -site:indeed.com -site:glassdoor.com -"easy apply"'


def tbs_for(hours):
    """The time filter: the last hour, the last day, or the last week."""
    if not isinstance(hours, int) or hours < 1:
        raise ValueError("hours must be a whole number of 1 or more")
    return "qdr:h" if hours <= 1 else "qdr:d" if hours <= 24 else "qdr:w"


def words(q):
    """Google counts words and operators; a quoted phrase counts each word inside it."""
    return len(q.replace('"', " ").split())


def _clean(text):
    return re.sub(r"\s+", " ", re.sub(r'["()]', " ", text or "")).strip()


def _place(city):
    city = _clean(city)
    if not city or city.lower() == "ireland":
        return "Ireland"
    return f'("{city}" OR Ireland)'


def build_queries(role, city, hours):
    role = _clean(role)
    if not role:
        raise ValueError("role is empty")
    tbs, place = tbs_for(hours), _place(city)
    head = f'"{role}" {place}'
    out, chunk = [], []

    def close():
        if chunk:
            sites = " OR ".join(f"site:{h}" for h in chunk)
            out.append({"q": f"{head} ({sites}) {EXCLUDE}", "tbs": tbs, "group": f"ats-{len(out) + 1}"})

    for host in ATS_HOSTS:
        trial = chunk + [host]
        q = f'{head} ({" OR ".join(f"site:{h}" for h in trial)}) {EXCLUDE}'
        if words(q) > MAX_WORDS and chunk:
            close()
            chunk = [host]
        else:
            chunk = trial
    close()
    out.append({"q": f"{head} (inurl:careers OR inurl:jobs OR intitle:careers) {EXCLUDE}", "tbs": tbs, "group": "careers"})
    town = _clean(city) or "Ireland"
    out.append({"q": f'site:linkedin.com/posts "we\'re hiring" "{role}" {town}', "tbs": tbs, "group": "linkedin-posts"})
    for item in out:
        if words(item["q"]) > MAX_WORDS:
            raise ValueError(f"query over {MAX_WORDS} words: shorten the role ({item['group']})")
    return out
