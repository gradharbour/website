"""Public job sources. Fetchers vendored from job-hunt-cloud/tools/ats_boards.py (Greenhouse, Ashby, Lever board APIs)
and find_jobs.py (LinkedIn guest search). Public endpoints only, no login, no cookies, polite delays.
Each job: dict(company, title, location, url, posted, source, text)."""
import datetime as dt
import html
import re
import sys
import time

import requests

H = {"User-Agent": "GradHarbour-ApplyDesk/1.0 (public job board reader)", "Accept": "application/json"}
BOARD_DELAY = 1.5      # seconds between board requests
LINKEDIN_DELAY = 3.0   # seconds between LinkedIn guest pages


def _plain(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def greenhouse(slug, name):
    r = requests.get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", params={"content": "true"}, headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json().get("jobs", []):
        yield dict(company=name, title=j.get("title", ""), location=(j.get("location") or {}).get("name", ""),
                   # updated_at changes on every edit of the advert: only first_published is the day it was posted.
                   url=j.get("absolute_url", ""), posted=(j.get("first_published") or "")[:10], source="Greenhouse",
                   text=_plain(html.unescape(j.get("content", ""))))


def ashby(slug, name):
    r = requests.get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}", headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json().get("jobs", []):
        loc = j.get("location", "") or ""
        extra = " ".join((x.get("location") or "") for x in j.get("secondaryLocations", []) or [])
        yield dict(company=name, title=j.get("title", ""), location=f"{loc} {extra}".strip(), url=j.get("jobUrl", ""),
                   posted=(j.get("publishedAt") or "")[:10], source="Ashby", text=j.get("descriptionPlain", "") or "")


def lever(slug, name):
    r = requests.get(f"https://api.lever.co/v0/postings/{slug}", params={"mode": "json"}, headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json():
        ts = j.get("createdAt")
        posted = dt.datetime.fromtimestamp(ts / 1000, dt.timezone.utc).strftime("%Y-%m-%d") if ts else ""
        yield dict(company=name, title=j.get("text", ""), location=(j.get("categories") or {}).get("location", ""),
                   url=j.get("hostedUrl", ""), posted=posted, source="Lever", text=j.get("descriptionPlain", "") or "")


# ---- Irish-relevant employer systems (audit item 44): Workday, Workable and Personio public job feeds.
# Each host's robots.txt is read first and a path it disallows is never fetched. Only roles in Ireland are kept.
# SmartRecruiters is not here: api.smartrecruiters.com/robots.txt disallows every reader but LinkedIn's. IrishJobs and Jobs.ie
# are not here either: they have no public feed and their terms (4.8.3) forbid taking their content for a competing service.
# publicjobs.ie has no feed and its roles need a publicjobs account to apply. None of these is ever signed in to.
FEED_DELAY = 1.0      # seconds between requests to one feed (job pages after its list)
FEED_JOBS = 25        # job pages read per board at most (Workday)
IRISH = re.compile(
    r"\b(?:ireland|[eé]ire|dublin|cork|galway|limerick|waterford|kilkenny|wexford|wicklow|kildare|meath|louth|westmeath|offaly"
    r"|laois|carlow|tipperary|clare|kerry|mayo|sligo|leitrim|roscommon|longford|cavan|monaghan|donegal|athlone|drogheda|dundalk"
    r"|swords|naas|navan|bray|ennis|tralee|letterkenny|shannon|maynooth|blanchardstown|sandyford|tallaght|leixlip|ringaskiddy"
    r"|carrigtwohill|little island|clonmel|castlebar|portlaoise|mullingar|tullamore|celbridge|dun laoghaire|dún laoghaire)\b", re.I)
_robots = {}


def in_ireland(*places):
    """True when any of the place texts names Ireland or an Irish town or county. A country code of IE counts too."""
    for p in places:
        if isinstance(p, str) and (p.strip().upper() in ("IE", "IRL") or IRISH.search(p)):
            return True
    return False


def robots_allows(url):
    """Reads the host's robots.txt once per run (requests.get, so tests can record it) and answers for this address.
    404 or 410: no rules, allowed. Any other failure (an error page, a timeout): not allowed, the board is skipped."""
    from urllib.parse import urlsplit
    from urllib.robotparser import RobotFileParser
    u = urlsplit(url)
    root = f"{u.scheme}://{u.netloc}"
    if root not in _robots:
        rules = RobotFileParser()
        try:
            r = requests.get(root + "/robots.txt", headers={"User-Agent": H["User-Agent"]}, timeout=20)
            if r.status_code in (404, 410):
                rules.allow_all = True
            elif r.status_code == 200:
                rules.parse(r.text.splitlines())
            else:
                rules.disallow_all = True
        except Exception:
            rules.disallow_all = True
        _robots[root] = rules
    return _robots[root].can_fetch(H["User-Agent"], url)


def _need_robots(url):
    if not robots_allows(url):
        raise PermissionError(f"robots.txt does not allow {url}")


WORKDAY_AGE = re.compile(r"posted\s+(today|yesterday|(\d+)\+?\s+days?\s+ago)", re.I)


def _workday_posted(text, on=None):
    """Workday says "Posted Today", "Posted Yesterday", "Posted 3 Days Ago" or "Posted 30+ Days Ago": a date, or ""."""
    m = WORKDAY_AGE.search(text or "")
    if not m:
        return ""
    day = dt.date.fromisoformat(on) if on else dt.date.today()
    back = 0 if m.group(1).lower() == "today" else 1 if m.group(1).lower() == "yesterday" else int(m.group(2)) + ("+" in m.group(1))
    return (day - dt.timedelta(days=back)).isoformat()


def workday(slug, name, on=None):
    """slug: "<tenant>.<wdN>/<site>", the careers site address https://<tenant>.<wdN>.myworkdayjobs.com/<site>. The site's own
    public list (the JSON its page reads, /wday/cxs/<tenant>/<site>/jobs), then each Irish role's page for the advert text."""
    host, _, site = slug.partition("/")
    tenant = host.split(".")[0]
    if not (re.fullmatch(r"[a-z0-9-]+\.wd\d{1,3}", host) and re.fullmatch(r"[A-Za-z0-9_-]+", site)):
        raise ValueError("use workday:<tenant>.<wdN>/<site>")
    base = f"https://{host}.myworkdayjobs.com"
    api = f"{base}/wday/cxs/{tenant}/{site}"
    _need_robots(f"{base}/{site}/")
    _need_robots(api + "/jobs")
    kept = []
    for offset in range(0, 100, 20):
        if offset:
            time.sleep(FEED_DELAY)
        r = requests.post(api + "/jobs", json={"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""},
                          headers=H, timeout=30)
        r.raise_for_status()
        posts = r.json().get("jobPostings") or []
        for j in posts:
            path = j.get("externalPath") or ""
            where = j.get("locationsText") or ""
            # "2 Locations" says nothing: its page tells. A named place outside Ireland is dropped here.
            if path.startswith("/") and (in_ireland(where, path) or re.fullmatch(r"\d+ Locations", where.strip())):
                kept.append(j)
        if len(posts) < 20 or len(kept) >= FEED_JOBS:
            break
    for j in kept[:FEED_JOBS]:
        time.sleep(FEED_DELAY)
        url = f"{base}/{site}{j['externalPath']}"
        _need_robots(api + j["externalPath"])
        r = requests.get(api + j["externalPath"], headers=H, timeout=30)
        r.raise_for_status()
        info = r.json().get("jobPostingInfo") or {}
        places = [info.get("location") or "", *(info.get("additionalLocations") or []), (info.get("country") or {}).get("descriptor", "")]
        if not in_ireland(*places):
            continue
        posted = (info.get("startDate") or "")[:10] or _workday_posted(j.get("postedOn"), on)
        where = info.get("location") or j.get("locationsText") or ""
        country = (info.get("country") or {}).get("descriptor", "")
        if not in_ireland(where):  # main place abroad: show the Irish one the role also lists
            where, country = next(p for p in places if in_ireland(p)), ""
        if country and country.lower() not in where.lower():
            where = f"{where}, {country}" if where else country
        yield dict(company=name, title=info.get("title") or j.get("title", ""), location=where,
                   url=info.get("externalUrl") or url, posted=posted, source="Workday", text=_plain(info.get("jobDescription", "")))


def workable(slug, name):
    """Workable's public careers widget feed for one account (apply.workable.com/<slug>)."""
    url = f"https://apply.workable.com/api/v1/widget/accounts/{slug}"
    _need_robots(url)
    r = requests.get(url, params={"details": "true"}, headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json().get("jobs", []):
        locs = j.get("locations") or [{}]
        places = [j.get("country", ""), j.get("city", "")] + [x for loc in locs for x in (loc.get("countryCode"), loc.get("country"), loc.get("city"))]
        if not in_ireland(*places):
            continue
        city = j.get("city") or (locs[0] or {}).get("city") or ""
        yield dict(company=name, title=j.get("title", ""), location=", ".join(p for p in (city, "Ireland") if p),
                   url=j.get("url") or j.get("shortlink") or "", posted=(j.get("published_on") or j.get("created_at") or "")[:10],
                   source="Workable", text=_plain(j.get("description", "")))


def personio(slug, name):
    """Personio's public XML job feed (<slug>.jobs.personio.de/xml). Roles in an Irish office only."""
    import xml.etree.ElementTree as ET
    base = f"https://{slug}.jobs.personio.de"
    _need_robots(base + "/xml")
    r = requests.get(base + "/xml", params={"language": "en"}, headers={**H, "Accept": "application/xml"}, timeout=30)
    r.raise_for_status()
    root = ET.fromstring(r.content)
    for p in root.iter("position"):
        get = lambda tag: (p.findtext(tag) or "").strip()
        offices = [get("office")] + [(o.text or "").strip() for o in p.findall("additionalOffices/office")]
        if not in_ireland(*offices):
            continue
        parts = [f"{(d.findtext('name') or '').strip()} {_plain(d.findtext('value') or '')}" for d in p.findall("jobDescriptions/jobDescription")]
        yield dict(company=name, title=get("name"), location=", ".join(o for o in offices if in_ireland(o)), url=f"{base}/job/{get('id')}?language=en",
                   posted=get("createdAt")[:10], source="Personio", text=" ".join(parts).strip())


FETCHERS = {"greenhouse": greenhouse, "ashby": ashby, "lever": lever, "workday": workday, "workable": workable, "personio": personio}


def scan_boards(boards, days):
    """boards: list of (kind, slug, display name). Board errors are reported and skipped."""
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    for n, (kind, slug, name) in enumerate(boards):
        if n:
            time.sleep(BOARD_DELAY)
        try:
            for j in FETCHERS[kind](slug, name):
                if j["posted"] and j["posted"] < since:
                    continue
                yield j
        except Exception as e:  # board renamed, blocked or down
            print(f"skip {kind}:{slug} ({str(e)[:80]})", file=sys.stderr)


def linkedin_guest(keywords, location, days, pages=1):
    """LinkedIn public guest search (same endpoint as job-hunt-cloud). No login. Stops on the first non-200."""
    u = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
    for kw in keywords:
        for start in range(0, 25 * pages, 25):
            time.sleep(LINKEDIN_DELAY)
            try:
                r = requests.get(u, params={"keywords": kw, "location": location, "f_TPR": f"r{days*86400}", "start": start},
                                 headers={"User-Agent": H["User-Agent"]}, timeout=20)
            except Exception as e:
                print(f"linkedin guest unavailable ({str(e)[:60]}); skipping", file=sys.stderr)
                return
            if r.status_code != 200:
                print(f"linkedin guest status {r.status_code}; stopping politely", file=sys.stderr)
                return
            cards = r.text.split("<li")[1:]
            for c in cards:
                jid = re.search(r"jobPosting:(\d+)", c); t = re.search(r"base-search-card__title[^>]*>(.*?)<", c, re.S)
                co = re.search(r"base-search-card__subtitle[^>]*>\s*(?:<a[^>]*>)?\s*([^<]+?)\s*<", c, re.S)
                loc = re.search(r"job-search-card__location[^>]*>(.*?)<", c, re.S); d = re.search(r'datetime="([^"]+)"', c)
                if jid and t and co:
                    yield dict(company=html.unescape(co.group(1).strip()), title=html.unescape(t.group(1).strip()),
                               location=html.unescape(loc.group(1).strip()) if loc else "", posted=d.group(1) if d else "",
                               url=f"https://www.linkedin.com/jobs/view/{jid.group(1)}", source="LinkedIn", text="")
            if not cards:
                break
