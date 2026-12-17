"""Is a job posting still open? (job engine v2, spec sections 1 and 2.) Every Google-style search hit goes through check()
before it counts. Closed when the page is gone (404 or 410), when the link was redirected to the careers home (no job left in
the address), when the page says the role is closed, or when its JobPosting data says validThrough has passed.
Also the cross-source dedupe keys: company domain (or name) + normalised title + city."""
import datetime as dt
import json
import re
from urllib.parse import urlsplit

from .core import norm_role

CLOSED_TEXT = re.compile(
    r"no longer (?:accepting applications|available|open|active)|(?:position|role|job|vacancy) (?:has been |is )?(?:filled|closed)"
    r"|(?:job|posting|advert|vacancy) (?:has )?expired|applications? (?:are |is )?(?:now )?closed|(?:job|page|posting) not found"
    r"|the job you are looking for|this job is no longer|we are no longer recruiting", re.I)
HOME_PATH = re.compile(r"^/?(?:[a-z]{2}(?:-[a-z]{2})?/)?(?:careers?|jobs?|vacancies|join-us|work-with-us|search|en)?/?$", re.I)
JSON_LD = re.compile(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', re.I | re.S)


def _postings(html):
    for block in JSON_LD.findall(html or ""):
        try:
            data = json.loads(block.strip())
        except ValueError:
            continue
        for item in data if isinstance(data, list) else data.get("@graph", [data]) if isinstance(data, dict) else []:
            if isinstance(item, dict) and item.get("@type") == "JobPosting":
                yield item


def valid_through(html):
    """The earliest validThrough date (YYYY-MM-DD) in the page's JobPosting data, or ''."""
    dates = sorted(str(p.get("validThrough"))[:10] for p in _postings(html) if p.get("validThrough"))
    return dates[0] if dates else ""


def redirected_home(asked, final):
    """True when `asked` was a job's address and `final` is a careers home (the job is gone)."""
    if not final or not asked:
        return False
    a, f = urlsplit(asked), urlsplit(final)
    if (a.netloc.lower(), a.path.rstrip("/")) == (f.netloc.lower(), f.path.rstrip("/")):
        return False
    return bool(HOME_PATH.match(f.path or "/")) and not HOME_PATH.match(a.path or "/")


def check(asked, response, on=None):
    """(open, reason). reason is '' when open, else one of: gone, redirected, closed_text, valid_through, error."""
    if response is None:
        return False, "error"
    if response.status_code in (404, 410):
        return False, "gone"
    if response.status_code >= 400:
        return False, "error"
    if redirected_home(asked, getattr(response, "url", "") or asked):
        return False, "redirected"
    text = getattr(response, "text", "") or ""
    until = valid_through(text)
    if until and until < (on or dt.date.today().isoformat()):
        return False, "valid_through"
    if CLOSED_TEXT.search(re.sub(r"<[^>]+>", " ", text)):
        return False, "closed_text"
    return True, ""


CITIES = re.compile(r"\b(dublin|cork|galway|limerick|waterford|kilkenny|athlone|drogheda|dundalk|sligo|letterkenny|remote)\b", re.I)


def city_of(location):
    m = CITIES.search(location or "")
    return m.group(1).lower() if m else "ireland"


class Seen:
    """Cross-source dedupe: (employer, normalised title, city). The employer is matched by company domain and by name without
    Ltd-style suffixes, so a feed role (with a domain) and a search hit (name only) meet. A role whose city is not known (a search
    hit before its advert is read) matches the same employer and title in any city."""

    def __init__(self):
        self.known, self.any_city, self.unknown = set(), set(), set()

    @staticmethod
    def _parts(job):
        from .fit import company_key  # imported here: fit and this module are both imported by find_jobs
        names = {(job.get("company_domain") or "").lower().removeprefix("www."), company_key(job.get("company"))} - {""}
        known = bool(CITIES.search(job.get("location") or "")) or bool(re.search(r"ireland", job.get("location") or "", re.I))
        return names, norm_role(job.get("title")), city_of(job.get("location")), known

    def has(self, job):
        names, title, city, known = self._parts(job)
        if known:
            return any((n, title, city) in self.known or (n, title) in self.unknown for n in names)
        return any((n, title) in self.any_city for n in names)

    def add(self, job):
        names, title, city, known = self._parts(job)
        for n in names:
            self.any_city.add((n, title))
            if known:
                self.known.add((n, title, city))
            else:
                self.unknown.add((n, title))
