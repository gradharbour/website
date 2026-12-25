"""sources_ie.py: the open jobs in Ireland from the job lists that employers publish themselves on Workday, Workable and Personio.

  python gradharbour/sources_ie.py [--site workday|workable|personio] [--days 7]     # what they list now, as JSON lines

gradharbour/run.py reads them once for everybody, beside the job boards of tools/ats_boards.py. A site is read only when the team has
it switched on for somebody. No word about a customer goes out.

How we read, always:
  - only the public list that the employer's own page reads. No account, no log-in, no cookie, no key.
  - robots.txt first. A path that it does not allow is not read, and an answer that we do not understand counts as "not allowed".
  - under our own name, from this computer's own address, with a pause between two questions. Nothing here gets around a protection.
  - a list that does not answer is left out and named. The other lists are read.

Not here, and why: SmartRecruiters (its robots.txt allows one other company only), IrishJobs and Jobs.ie (no public list, and their terms
do not allow it), publicjobs.ie (an account is needed). A person looks there: gradharbour/rules/PLAYBOOK.md.

advert() is for the page of a job (tools/open_check.py, tools/jd_fetch.py). A link comes from outside, so for a customer of GradHarbour it
may lead to a public address only, and so may every address that it sends us on to.
"""
import argparse
import datetime as dt
import html
import ipaddress
import json
import os
import re
import socket
import sys
import time
import urllib.parse
import urllib.robotparser
import xml.etree.ElementTree as ET

import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "gradharbour")]
import progress  # noqa: E402

H = {"User-Agent": "GradHarbour-Jobs/1.0 (reads public job lists)", "Accept": "application/json"}
LIST_PAUSE, PAGE_PAUSE = 1.5, 1.0       # seconds between two employers, and between two pages of one employer
PAGES = 25                              # adverts read for one employer on Workday
LIST = 100                              # rows of a Workday list
HOPS = 5                                # how often a link may send us on
MOST, LONGEST = 5 * 2 ** 20, 60         # bytes and seconds: more is a file or a trap, and no page of a job

# Employers whose public list had jobs in Ireland on 16 December 2026. A name that is gone is named by the run: take it out then.
# Workday: "<tenant>.<wdN>/<site>" of the address https://<tenant>.<wdN>.myworkdayjobs.com/<site>.
WORKDAY = {
    "workday.wd5/Workday": "Workday", "mastercard.wd1/CorporateCareers": "Mastercard",
    "salesforce.wd12/External_Career_Site": "Salesforce", "pfizer.wd1/PfizerCareers": "Pfizer",
    "intel.wd1/External": "Intel", "analogdevices.wd1/External": "Analog Devices", "statestreet.wd1/Global": "State Street",
    "accenture.wd103/AccentureCareers": "Accenture", "abbott.wd5/abbottcareers": "Abbott",
    "adobe.wd5/external_experienced": "Adobe", "stryker.wd1/StrykerCareers": "Stryker", "regeneron.wd1/Careers": "Regeneron",
}
WORKABLE = {
    "davy": "Davy", "al-goodbody": "A&L Goodbody", "culligan-water-ireland": "Culligan Ireland", "cpm-ireland": "CPM Ireland",
    "sky-handling-partner": "Sky Handling Partner", "winthrop-technologies": "Winthrop Technologies", "interpath-advisory": "Interpath Advisory",
    "cel-critical-power": "CEL Critical Power", "john-paul-4": "John Paul Construction", "calor-careers": "Calor", "solance": "Solance",
    "civic": "Civic", "treatwell": "Treatwell", "nucleo-consulting": "Nucleo Consulting",
}
PERSONIO = {
    "fmi": "FMI", "output-sports": "Output Sports", "elgin-energy": "Elgin Energy", "screen-ireland": "Screen Ireland",
    "medmark": "MedMark", "orchard-care-group": "Orchard Care Group", "spectrum-life": "Spectrum.Life",
}

IRISH = re.compile(
    r"\b(?:(?<!northern )ireland|[eé]ire|dublin|cork|galway|limerick|waterford|kilkenny|wexford|wicklow|kildare|meath|louth|westmeath|offaly"
    r"|laois|carlow|tipperary|clare|kerry|mayo|sligo|leitrim|roscommon|longford|cavan|monaghan|donegal|athlone|drogheda|dundalk"
    r"|swords|naas|navan|bray|ennis|tralee|letterkenny|shannon|maynooth|blanchardstown|sandyford|tallaght|leixlip|ringaskiddy"
    r"|carrigtwohill|little island|clonmel|castlebar|portlaoise|mullingar|tullamore|celbridge|dun laoghaire|dún laoghaire)\b", re.I)
AGE = re.compile(r"posted\s+(today|yesterday|(\d+)\+?\s+days?\s+ago)", re.I)
_rules = {}


class NotPublic(OSError):
    """The address is not one that we read."""


# ------------------------------------------------------------------ one address ---
def public(url):
    """Stop at an address inside this computer or this network, and at one that nobody can look up."""
    try:
        p = urllib.parse.urlsplit((url or "").strip())
        host, port = (p.hostname or "").lower().rstrip("."), p.port or 443
    except ValueError:
        raise NotPublic("not an address") from None
    if p.scheme not in ("http", "https") or not host or p.username or p.password:
        raise NotPublic("not a public web address")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan")):
        raise NotPublic(f"{host} is inside this network")
    try:
        found = [ipaddress.ip_address(host)]
    except ValueError:
        if re.fullmatch(r"(?:0x[0-9a-f]*|\d+)(?:\.(?:0x[0-9a-f]*|\d+))*", host):         # 127.1, 0x7f.1 and 2130706433 are this computer too
            raise NotPublic(f"{host} is a number, not a name") from None
        try:
            found = [ipaddress.ip_address(a[4][0]) for a in socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)]
        except OSError:
            raise NotPublic(f"nobody knows where {host} is") from None
    if not found or not all(a.is_global and not a.is_multicast for a in found):
        raise NotPublic(f"{host} is inside this network")


PAIRS = (*((b"<" + x, b"</" + x + b">") for x in (b"script", b"style", b"nav", b"footer", b"header", b"noscript", b"title")), (b"<!--", b"-->"), (b"<", b">"))
OPENED, HEADERS = 50, 500               # more open ends, or more headers, than any page of a job has


def endless(page):
    """A page that opens the same tag again and again and never closes it. Whoever looks for each end (text_of, jd_fetch.page_words) is at work for hours,
    and with it the run of every customer."""
    low = page.lower()
    return low.count(b"<header") > HEADERS or any(low.count(start, low.rfind(end) + 1) > OPENED for start, end in PAIRS)


def page_only(r):
    """The answer with its page, read in parts: a file, an endless page and one that comes too slowly are left."""
    kind = r.headers.get("Content-Type", "").partition(";")[0].strip().lower()
    if kind and not re.search(r"^text/|json$|xml$", kind):
        r.close()
        raise NotPublic(f"the link leads to a file ({kind[:40]}), not to a page")
    data, until = b"", time.monotonic() + LONGEST
    for part in r.iter_content(65536):
        data += part
        if len(data) > MOST or time.monotonic() > until:
            r.close()
            raise NotPublic("the page is too big or too slow for the page of a job")
    if not re.search(r"json$|xml$", kind) and endless(data):
        raise NotPublic("the page is broken: its tags have no end")
    r._content = data
    return r


def get(url, **how):
    """requests.get for a link that comes from outside: every address on the way is looked at before we go there."""
    follow = how.pop("allow_redirects", True)
    for _ in range(HOPS + 1):
        public(url)
        r = requests.get(url, allow_redirects=False, stream=True, **how)
        to = r.headers.get("Location")
        if not (follow and to and 300 <= r.status_code < 400):
            return page_only(r)
        r.close()
        url = urllib.parse.urljoin(url, to)
    raise NotPublic("the link sends us on too often")


def advert(url, **how):
    """requests.get for the page of a job, with our look at the address when it is for a customer of GradHarbour."""
    return (get if progress.rules() else requests.get)(url, **how)


ADVERT = re.compile(r"\b(?:experience|requirements?|responsibilit\w+|salary|qualifications?|about you|you will|you need|your (?:role|tasks|profile)|duties|years?|degree)\b", re.I)


def text_of(page, plain, words=None):
    """The text of an advert from its page, None when there is none in it. Many career pages show nothing without a browser and still have the whole
    advert in the record that they write for search engines (schema.org JobPosting): that comes first. plain: makes text of HTML, words: of a
    whole page, without its menus."""
    for found in re.findall(r"<script[^<>]*application/ld\+json[^<>]*>(.*?)</script>", page, re.S | re.I):
        try:
            rows = json.loads(html.unescape(found) if "&quot;" in found else found, strict=False)
        except ValueError:
            continue
        rows = rows if isinstance(rows, list) else rows.get("@graph") or [rows] if isinstance(rows, dict) else []
        for x in rows:
            if isinstance(x, dict) and "JobPosting" in str(x.get("@type")) and len(str(x.get("description") or "")) > 200:
                return plain(f"{x.get('title') or ''}<br><br>{html.unescape(str(x['description']))}")
    page = re.sub(r"<title\b.*?</title>", " ", page, flags=re.S | re.I)                 # it stands in the text once more
    text = (words or plain)(re.sub(r"<(script|style|nav|footer|noscript)\b[^>]*>.*?</\1>", " ", page, flags=re.S | re.I))
    return text if len(text) > 800 or len(text) > 350 and len(set(x.lower() for x in ADVERT.findall(text))) > 1 else None


def allowed(url):
    """What robots.txt of the site says. No such file: no rules. Any other answer that is not the file: we stay out."""
    p = urllib.parse.urlsplit(url)
    root = f"{p.scheme}://{p.netloc}"
    if root not in _rules:
        rules = _rules[root] = urllib.robotparser.RobotFileParser()
        rules.disallow_all = True
        try:
            r = get(root + "/robots.txt", headers={"User-Agent": H["User-Agent"]}, timeout=20)
            if r.status_code in (404, 410):
                rules.disallow_all, rules.allow_all = False, True
            elif r.status_code == 200:
                rules.disallow_all = False
                rules.parse(r.text.splitlines())
        except (OSError, ValueError):             # requests' own errors are an OSError
            pass
    return _rules[root].can_fetch(H["User-Agent"], url)


def read(url, body=None, **how):
    """One question to an employer's list. The names below are fixed, so a list that sends us somewhere else has moved: not read."""
    if not allowed(url):
        raise PermissionError(f"robots.txt does not allow {url}")
    how = {"headers": H, "timeout": 30, "allow_redirects": False, **how}
    r = requests.post(url, json=body, **how) if body is not None else requests.get(url, **how)
    r.raise_for_status()
    if r.status_code != 200:
        raise OSError(f"HTTP {r.status_code}")
    return r


# ------------------------------------------------------------------ the three kinds ---
def plain(text):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text or ""))).strip()


def in_ireland(*places):
    return any(isinstance(p, str) and (p.strip().upper() in ("IE", "IRL") or bool(IRISH.search(p))) for p in places)


def posted(text, today=None):
    """Workday says "Posted 3 Days Ago". The day, or "" ("30+ Days Ago" is older than 30 days)."""
    m = AGE.search(text or "")
    if not m:
        return ""
    back = {"today": 0, "yesterday": 1}.get(m.group(1).lower())
    back = int(m.group(2)) + ("+" in m.group(1)) if back is None else back
    return ((dt.date.fromisoformat(today) if today else dt.date.today()) - dt.timedelta(days=back)).isoformat()


def workday(slug, name, today=None):
    """The list that the careers page itself reads, then the advert of each job in Ireland."""
    host, _, site = slug.partition("/")
    if not (re.fullmatch(r"[a-z0-9-]+\.wd\d{1,3}", host) and re.fullmatch(r"[A-Za-z0-9_-]+", site)):
        raise ValueError("write it as <tenant>.<wdN>/<site>")
    base = f"https://{host}.myworkdayjobs.com"
    api = f"{base}/wday/cxs/{host.split('.')[0]}/{site}"
    if not allowed(f"{base}/{site}/"):
        raise PermissionError(f"robots.txt does not allow {base}/{site}/")
    kept = []
    for offset in range(0, LIST, 20):
        if offset:
            time.sleep(PAGE_PAUSE)
        rows = read(api + "/jobs", {"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""}).json().get("jobPostings") or []
        for j in rows:
            path, where = j.get("externalPath") or "", j.get("locationsText") or ""
            # "2 Locations" says nothing, the advert says where. A place that is named and is not in Ireland is not opened.
            if path.startswith("/") and (in_ireland(where, path) or re.fullmatch(r"\d+ Locations", where.strip())):
                kept.append(j)
        if len(rows) < 20 or len(kept) >= PAGES:
            break
    for j in kept[:PAGES]:
        time.sleep(PAGE_PAUSE)
        info = read(api + j["externalPath"]).json().get("jobPostingInfo") or {}
        land = (info.get("country") or {}).get("descriptor") or ""
        places = [info.get("location") or "", *(info.get("additionalLocations") or []), land]
        if not in_ireland(*places):
            continue
        where = info.get("location") or j.get("locationsText") or ""
        if not in_ireland(where):                 # the first place is abroad: show the Irish one that it also names
            where, land = next(p for p in places if in_ireland(p)), ""
        if land and land.lower() not in where.lower():
            where = f"{where}, {land}" if where else land
        yield {"company": name, "title": info.get("title") or j.get("title") or "", "location": where, "url": info.get("externalUrl") or f"{base}/{site}{j['externalPath']}",
               "posted": (info.get("startDate") or "")[:10] or posted(j.get("postedOn"), today), "source": "Workday", "text": plain(info.get("jobDescription"))}


def workable(slug, name):
    """The list that Workable gives to an employer's own website."""
    for j in read(f"https://apply.workable.com/api/v1/widget/accounts/{slug}", params={"details": "true"}).json().get("jobs") or []:
        more = j.get("locations") or [{}]
        if not in_ireland(j.get("country"), j.get("city"), *(x for p in more for x in (p.get("countryCode"), p.get("country"), p.get("city")))):
            continue
        yield {"company": name, "title": j.get("title") or "", "location": ", ".join(filter(None, (j.get("city") or more[0].get("city"), "Ireland"))),
               "url": j.get("url") or j.get("shortlink") or "", "posted": (j.get("published_on") or j.get("created_at") or "")[:10], "source": "Workable",
               "text": plain(j.get("description"))}


def personio(slug, name):
    """The XML list that Personio publishes for an employer."""
    base = f"https://{slug}.jobs.personio.de"
    r = read(base + "/xml", params={"language": "en"}, headers={**H, "Accept": "application/xml"})
    for p in ET.fromstring(r.content).iter("position"):
        def one(tag):
            return (p.findtext(tag) or "").strip()
        offices = [one("office"), *((o.text or "").strip() for o in p.findall("additionalOffices/office"))]
        if in_ireland(*offices):
            parts = (f"{(d.findtext('name') or '').strip()} {plain(d.findtext('value'))}" for d in p.findall("jobDescriptions/jobDescription"))
            yield {"company": name, "title": one("name"), "location": ", ".join(filter(in_ireland, offices)), "url": f"{base}/job/{one('id')}?language=en",
                   "posted": one("createdAt")[:10], "source": "Personio", "text": " ".join(parts).strip()}


LISTS = {"workday": (workday, WORKDAY), "workable": (workable, WORKABLE), "personio": (personio, PERSONIO)}


def scan(days=7, sites=tuple(LISTS)):
    """The jobs in Ireland of the last days, from the employers of these sites."""
    since = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    asked, silent = 0, []
    for site in sites:
        reader, employers = LISTS[site]
        for slug, name in employers.items():
            if asked:
                time.sleep(LIST_PAUSE)
            asked += 1
            try:
                yield from (j for j in reader(slug, name) if not j["posted"] or j["posted"] >= since)
            except Exception as e:                # renamed, down, closed for us: the next employer
                silent.append(f"{site}:{slug} ({' '.join(str(e).split())[:80]})")
    if silent:
        print(f"not read, {len(silent)} of {asked} employer lists: " + ", ".join(silent[:8]) + (f" and {len(silent) - 8} more" if len(silent) > 8 else ""), file=sys.stderr)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--site", choices=list(LISTS), action="append")
    ap.add_argument("--days", type=int, default=7)
    a = ap.parse_args()
    for row in scan(a.days, a.site or LISTS):
        print(json.dumps(row, ensure_ascii=False))
