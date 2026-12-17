"""Google-style search through Firecrawl (job engine v2, spec sections 2 and 3), for one customer's targets.

- The key comes from FIRECRAWL_API_KEY only; without it search is skipped cleanly (no error, nothing spent).
- Credits: a hard cap of CAP a month across Apply Desk and the Dublin Startup Map, kept in a ledger file outside the repo
  (APPLYDESK_CREDIT_LEDGER, default ~/.gradharbour/firecrawl-credits.json) and logged per run. Search stops for the month
  at the cap.
- Every hit gets the still-open check (stillopen.check) before it counts. LinkedIn, Indeed and Glassdoor hits are never
  roles here; a LinkedIn "we're hiring" post only names an employer for the review list.
- Roles found only by search stay inside Apply Desk; their employers go to the review list (employer_review.csv in the
  customer's folder) and join the public map only after a person confirms them.
"""
import datetime as dt
import html
import json
import os
import re
from urllib.parse import urlsplit

from . import polite, queries, stillopen

API = "https://api.firecrawl.dev/v2/search"
CAP = 3000
SEARCH_CREDITS = 2   # what one search costs (Firecrawl's answer says when it differs)
LIMIT = 10           # results per query
BOARDS = re.compile(r"(?:^|\.)(?:linkedin\.com|indeed\.[a-z.]+|glassdoor\.[a-z.]+)$")


def ledger_path():
    return os.environ.get("APPLYDESK_CREDIT_LEDGER") or os.path.join(os.path.expanduser("~"), ".gradharbour", "firecrawl-credits.json")


class Ledger:
    """Credits used this month. A new month starts at zero; the file keeps the last 50 runs for the log."""

    def __init__(self, path=None, today=None):
        self.path = path or ledger_path()
        self.month = (today or dt.date.today().isoformat())[:7]
        data = {}
        try:
            with open(self.path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        same = isinstance(data, dict) and data.get("month") == self.month
        self.used = int(data.get("used", 0)) if same else 0
        self.runs = list(data.get("runs", [])) if same else []
        self.run_used = 0

    def left(self):
        return max(0, CAP - self.used)

    def can_spend(self, n=SEARCH_CREDITS):
        return self.used + n <= CAP

    def spend(self, n):
        self.used += n
        self.run_used += n

    def save(self, searches):
        self.runs = (self.runs + [{"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "credits": self.run_used,
                                   "searches": searches}])[-50:]
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with open(self.path + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"month": self.month, "used": self.used, "cap": CAP, "runs": self.runs}, f, indent=1)
        os.replace(self.path + ".tmp", self.path)


def firecrawl(query, tbs, key, limit=LIMIT):
    """(results, credits). results: [{url, title, description}]."""
    r = polite.request(API, "POST", robots=False, headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                       json={"query": query, "limit": limit, "sources": ["web"], "tbs": tbs}, timeout=60)
    if r.status_code != 200:
        raise RuntimeError(f"Firecrawl search answered {r.status_code}")
    body = r.json() or {}
    data = body.get("data") or {}
    web = data.get("web", []) if isinstance(data, dict) else data
    used = body.get("creditsUsed")
    return ([{"url": w.get("url", ""), "title": w.get("title", ""), "description": w.get("description", "")} for w in web or []],
            used if isinstance(used, int) and used >= 0 else SEARCH_CREDITS)


# Company and system from an applicant tracking system's job address.
ATS_PATHS = [
    ("Greenhouse", re.compile(r"^(?:job-)?boards\.greenhouse\.io$"), re.compile(r"^/([\w-]+)/jobs/\d+")),
    ("Lever", re.compile(r"^jobs\.lever\.co$"), re.compile(r"^/([\w.-]+)/[\w-]{8,}")),
    ("Ashby", re.compile(r"^jobs\.ashbyhq\.com$"), re.compile(r"^/([\w.-]+)/[\w-]{8,}")),
    ("Workable", re.compile(r"^apply\.workable\.com$"), re.compile(r"^/([\w-]+)/j/\w+")),
    ("Workday", re.compile(r"^([\w-]+)\.wd\d+\.myworkdayjobs\.com$"), re.compile(r"^/(?:[a-z]{2}-[A-Z]{2}/)?[\w-]+/job/")),
    ("Personio", re.compile(r"^([\w-]+)\.jobs\.personio\.(?:de|com)$"), re.compile(r"^/job/\d+")),
]
TITLE_TAIL = re.compile(r"\s*(?:[|\-–—@]| at )\s*[^|\-–—@]*$")


def parse_hit(hit):
    """A search hit as a job dict, or None when it is not one job's page (a board, a list, a LinkedIn post)."""
    url = hit.get("url") or ""
    parts = urlsplit(url)
    host = parts.netloc.lower().removeprefix("www.")
    if parts.scheme != "https" or not host or BOARDS.search(host):
        return None
    company, source = "", "Career page"
    for name, host_re, path_re in ATS_PATHS:
        hm = host_re.match(host)
        if hm:
            pm = path_re.match(parts.path)
            if not pm:
                return None  # a board's list page, not a job
            slug = hm.group(1) if hm.groups() else pm.group(1)
            company, source = slug.replace("-", " ").replace("_", " ").title(), name
            break
    title = html.unescape(hit.get("title") or "").strip()
    m = re.match(r"^job application for (.+?) at (.+)$", title, re.I)  # Greenhouse's page title
    if m:
        title, company = m.group(1), m.group(2)
    else:
        title = TITLE_TAIL.sub("", title).strip() or title
    if not company:
        company = host.split(".")[-2].title() if host.count(".") >= 1 else host
    if not title:
        return None
    domain = "" if source != "Career page" else ".".join(host.split(".")[-2:])
    return dict(company=company.strip(), title=title, location="", url=url, posted="", source=source, text="",
                via="google", company_domain=domain, snippet=(hit.get("description") or "")[:300])


def employer_from_post(hit):
    """A LinkedIn "we're hiring" post: the employer it names (for the review list), or None."""
    url = hit.get("url") or ""
    if "linkedin.com/posts/" not in url:
        return None
    m = re.match(r"^(.+?)(?: on LinkedIn| posted on| \|)", html.unescape(hit.get("title") or ""))
    return {"company": m.group(1).strip(), "url": url} if m else None


def search_roles(targets, city, hours, ledger, key=None, on=None, max_queries=None):
    """Run the queries for each target. Returns dict(jobs, employers, closed, searches, stopped).
    jobs passed the still-open check; employers are names for the review list; closed counts hits dropped as closed."""
    key = key if key is not None else os.environ.get("FIRECRAWL_API_KEY", "")
    out = dict(jobs=[], employers=[], closed=0, searches=0, stopped="")
    if not key:
        out["stopped"] = "no FIRECRAWL_API_KEY: search skipped"
        return out
    seen = set()
    plan = [q for role in targets for q in queries.build_queries(role, city, hours)]
    for item in plan[:max_queries] if max_queries else plan:
        if not ledger.can_spend():
            out["stopped"] = f"the monthly cap of {CAP} Firecrawl credits is reached: search stops until next month"
            break
        try:
            results, used = firecrawl(item["q"], item["tbs"], key)
        except Exception as e:  # down, 402 out of credits, 429 after the retries: stop searching for this run
            out["stopped"] = f"Firecrawl search failed ({str(e)[:80]})"
            break
        ledger.spend(used)
        out["searches"] += 1
        for hit in results:
            if item["group"] == "linkedin-posts":
                who = employer_from_post(hit)
                if who:
                    out["employers"].append(who)
                continue
            job = parse_hit(hit)
            if not job or job["url"] in seen:
                continue
            seen.add(job["url"])
            try:
                page = polite.get(job["url"])
            except Exception:
                page = None
            is_open, why = stillopen.check(job["url"], page, on)
            if not is_open:
                out["closed"] += 1
                continue
            out["jobs"].append(job)
    return out
