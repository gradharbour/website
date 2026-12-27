"""Readers for the job lists that employers publish on Workday, Workable, Personio, Recruitee, Teamtailor, BambooHR, Breezy, HireHive and HiBob, and for
the lists of Amazon, Google and TikTok. tools/ats_boards.py asks them beside Greenhouse, Ashby and Lever; the employers stand in tools/companies.py.

  python tools/board_readers.py workday "acme.wd3/Careers" --place "Berlin, Germany"      # what one board lists now, as JSON lines

How they read, always:
  - only the public list that the employer's own page reads. No account, no log-in, no cookie, no key.
  - robots.txt first, for every address. An answer that cannot be understood counts as "not allowed".
  - under our own name, one question at a time for each site, with a pause between two. "Too many questions" (429) gets one more try after the
    pause that the site asks for, then the board is left alone. Nothing here gets around a protection.
  - an address that leads somewhere else has moved: it is not followed.
Not here, and why: SmartRecruiters and Pinpoint (robots.txt does not allow their lists), Rippling (its terms do not allow a program).

A reader is a function (slug, name, near) that yields rows {company, title, location, url, posted, source, text}. near says what is looked for: a list
without the text of its adverts opens only those that near.fits(). An advert that the list has without a text gets it later (applyjet jd).

The way boards are asked, the traps of each system and the search words of near.rank() are taken over from career-ops
(https://github.com/career-ops-hq/career-ops, MIT License, Copyright (c) 2026 Santiago Fernández de Valderrama), written anew in Python: THIRD_PARTY.md.
"""
import argparse, datetime as dt, email.utils, functools, html, http.cookiejar, json, re, sys, threading, time, urllib.parse
import xml.etree.ElementTree as ET

import requests
import run_schedule, world

H = {"User-Agent": "Mozilla/5.0 ApplyJet", "Accept-Encoding": "gzip, deflate"}
NAME = "applyjet"                  # who we are for robots.txt
PAUSE = {"apply.workable.com": 2.0, "www.amazon.jobs": 1.0}       # seconds between two questions to one site; the others: USUAL
USUAL, LONGEST_WAIT = 0.6, 20
BIGGEST = 40 * 2 ** 20             # bytes of one answer
ADVERTS, PAGES = 40, 10            # for one employer in one run: adverts that are opened, and pages of a list
WAYS = (("hybrid", "hybrid"), ("remote", "remote"), ("onsite", "onsite"), ("office", "onsite"), ("inperson", "onsite"))
ISO3 = {"IE": "IRL", "GB": "GBR", "DE": "DEU", "FR": "FRA", "NL": "NLD", "ES": "ESP", "PT": "PRT", "IT": "ITA", "BE": "BEL", "PL": "POL", "SE": "SWE", "DK": "DNK",
        "NO": "NOR", "FI": "FIN", "AT": "AUT", "CH": "CHE", "LU": "LUX", "CZ": "CZE", "RO": "ROU", "GR": "GRC", "HU": "HUN", "EE": "EST", "LT": "LTU", "LV": "LVA",
        "US": "USA", "CA": "CAN", "MX": "MEX", "BR": "BRA", "AR": "ARG", "CL": "CHL", "CO": "COL", "IN": "IND", "AU": "AUS", "NZ": "NZL", "SG": "SGP", "JP": "JPN",
        "KR": "KOR", "CN": "CHN", "HK": "HKG", "PH": "PHL", "MY": "MYS", "ID": "IDN", "TH": "THA", "VN": "VNM", "AE": "ARE", "SA": "SAU", "IL": "ISR", "TR": "TUR",
        "EG": "EGY", "ZA": "ZAF", "NG": "NGA", "KE": "KEN", "MA": "MAR"}


class NotAllowed(PermissionError):
    """robots.txt of the site says no."""


# --------------------------------------------------------- one question to a site --
_lock, _sites, _rules = threading.Lock(), {}, {}
_line = threading.local()
stop = threading.Event()           # set when nobody waits for an answer any more: then nothing new is asked


def web():
    """One open line for each thread: a new one for every question costs more than the question. It keeps no cookie."""
    if not hasattr(_line, "session"):
        _line.session = requests.Session()
        _line.session.cookies.set_policy(http.cookiejar.DefaultCookiePolicy(allowed_domains=[]))
    return _line.session


def _site(url):
    """The turn and the clock of the site: only one question at a time goes to it."""
    host = urllib.parse.urlsplit(url).netloc
    with _lock:
        return host, _sites.setdefault(host, [threading.RLock(), 0.0])


def rules_of(text, name=NAME):
    """The lines of robots.txt that count for us, [(allowed?, pattern)]: those under our name, else those under *."""
    groups, names, ruled = {}, [], True
    for line in text.lstrip("\ufeff").splitlines():
        key, _, value = line.split("#")[0].partition(":")
        key, value = key.strip().lower(), value.strip()
        if key == "user-agent":
            names = [value.lower()] if ruled else [*names, value.lower()]
            ruled = False
            for n in names:
                groups.setdefault(n, [])
        elif key in ("allow", "disallow"):
            ruled = True
            for n in names if value else []:
                groups[n].append((key == "allow", value))
    mine = next((n for n in groups if n and n != "*" and n in name), "*")
    return groups.get(mine, [])


def may_read(rules, url):
    """The longest pattern that fits decides, with * for anything and $ for the end; allowed when two are as long."""
    p = urllib.parse.urlsplit(url)
    path, best = (p.path or "/") + (f"?{p.query}" if p.query else ""), (0, True)
    for ok, pattern in rules:
        rx = "".join(".*" if c == "*" else re.escape(c) for c in pattern.rstrip("$")) + ("$" if pattern.endswith("$") else "")
        if re.match(rx, path):
            best = max(best, (len(pattern), ok))
    return best[1]


def allowed(url):
    """What robots.txt of the site says. No such file: no rules. Any other answer that is not the file: we stay out."""
    p = urllib.parse.urlsplit(url)
    root = f"{p.scheme}://{p.netloc}"
    if root not in _rules:
        try:
            r = web().get(root + "/robots.txt", headers=H, timeout=15, allow_redirects=False)
            page = r.text.lstrip("\ufeff \r\n\t").lower().startswith("<")        # a page of the site for every address: there is no such file
            _rules[root] = [] if r.status_code in (404, 410) or r.status_code == 200 and page else rules_of(r.text) if r.status_code == 200 else None
        except requests.RequestException:
            _rules[root] = None
    return _rules[root] is not None and may_read(_rules[root], url)


def no(url):
    p = urllib.parse.urlsplit(url)
    return f"robots.txt of {p.netloc} " + ("could not be read" if _rules.get(f"{p.scheme}://{p.netloc}") is None else "does not allow it")


def _pause_asked(r):
    said = str((getattr(r, "headers", None) or {}).get("Retry-After") or "")
    if said.isdigit():
        return int(said)
    when = email.utils.parsedate_to_datetime(said) if re.search(r"\d{4} \d\d:", said) else None
    return max(0, (when - dt.datetime.now(dt.timezone.utc)).total_seconds()) if when else 5


def ask(url, body=None, params=None, **headers):
    """One question. Returns the answer, or raises: refused, moved, too big."""
    whole = url + ("?" + urllib.parse.urlencode(params) if params else "")
    host, (turn, _) = _site(url)
    with turn:
        if stop.is_set():
            raise TimeoutError("no time left")
        if not allowed(whole):
            raise NotAllowed(no(url))
        for again in (True, False):
            wait = _sites[host][1] + PAUSE.get(host, USUAL) - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            how = {"headers": {**H, **headers}, "timeout": 30}
            try:
                r = web().post(url, json=body, **how) if body is not None else web().get(url, params=params, allow_redirects=False, **how)
            except requests.ConnectionError:            # hung up on us: once more, a little later
                if not again:
                    raise
                time.sleep(3)
                continue
            _sites[host][1] = time.monotonic()
            if again and r.status_code in (429, 503) and _pause_asked(r) <= LONGEST_WAIT:
                time.sleep(_pause_asked(r))
                continue
            break
    r.raise_for_status()
    if r.status_code != 200:
        raise OSError(f"HTTP {r.status_code}, it has moved or is gone")
    if len(r.content) > BIGGEST:
        raise OSError("the answer is too big for a list of jobs")
    return r


def xml(r):
    """A feed names no entities of its own. One that does could grow in the memory of whoever reads it."""
    if b"<!ENTITY" in r.content:
        raise ValueError("a feed with entities of its own is not read")
    return ET.fromstring(r.content.lstrip(b"\xef\xbb\xbf \r\n\t"))


# --------------------------------------------------------------- what is looked for --
class Near:
    """What a run looks for: the title, the day and the place. me: world.me(); wanted(title): is it in the field of the search?"""

    def __init__(self, me, since="", wanted=lambda title: True):
        self.me, self.since, self.wanted = me, since, wanted
        there = [p for x in (*me["places"], *(me.get("remote_from") or [])) for p in world.place_of(x)]
        self.lands = {cc for p in there for cc in (world._lands(p) if p["area"] else [p["cc"]] if p["cc"] else [])}

    def place(self, text):
        """False only when the text names a place that is not wanted. "2 Locations" says nothing yet."""
        return world.fits({"title": "", "location": text or "", "text": ""}, self.me)["step"] != 2

    def fits(self, title, posted="", place=None):
        return bool(title) and self.wanted(title) and not (posted and self.since and posted < self.since) and (place is None or self.place(place))


def plain(s):
    """The words of a piece of HTML. It is unescaped twice, because many lists hold &lt;p&gt;; "<10 people" stays."""
    for _ in range(2):
        s = html.unescape(re.sub(r"<(?:!--.*?--|(script|style)\b.*?</\1|[a-zA-Z/!?][^<>]*)>", " ", s or "", flags=re.S | re.I))
    return re.sub(r"\s+", " ", s).strip()


def way(text):
    """What is said about where the work is done, as ats_boards._where() wants it: hybrid, remote, onsite or ""."""
    t = re.sub(r"[^a-z]", "", str(text or "").lower())
    return next((w for k, w in WAYS if k in t), "")


def day(text):
    """2026-12-23, "2026-12-23 09:00:00 UTC", "December 23, 2026", "Wed, 23 Dec 2026 ..." or "Posted 3 Days Ago" -> 2026-12-23; "" when it says none.
    "Posted 30+ Days Ago" is older than 30 days."""
    t = str(text or "").strip()
    if re.match(r"20\d\d-\d\d-\d\d", t):
        return t[:10]
    m = re.search(r"\b(today|yesterday|(\d{1,3})(\+?) days? ago)\b", t, re.I)
    if m:
        back = {"today": 0, "yesterday": 1}.get(m[1].lower())
        return (run_schedule.today() - dt.timedelta(days=int(m[2]) + bool(m[3]) if back is None else back)).isoformat()
    m = re.search(r"\b([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),?\s+(20\d\d)\b", t) or re.search(r"\b(\d{1,2})\s+([A-Z][a-z]{2})[a-z]*\.?\s+(20\d\d)\b", t)
    if m:
        d, mon = (m[2], m[1]) if m[1].isalpha() else (m[1], m[2])
        try:
            return dt.datetime.strptime(f"{d} {mon} {m[3]}", "%d %b %Y").date().isoformat()
        except ValueError:
            pass
    return ""


def _town(*parts):
    """Dublin, County Dublin, Ireland: each part once."""
    return ", ".join(dict.fromkeys(str(p).strip() for p in parts if p and str(p).strip()))


@functools.lru_cache(maxsize=4096)
def _cc(land):
    """The code of a country that is named in full or by its own code."""
    land = str(land or "").strip()
    return land.upper() if land.upper() in world.LANDS else next((p["cc"] for p in world.place_of(land) if p["cc"] and not p["city"]), "")


def row(company, title, places, url, posted="", source="", text="", how="", cc=""):
    from ats_boards import _where
    return dict(company=company, title=re.sub(r"\s+", " ", str(title or "")).strip(), location=_where(how, places, cc), url=url or "", posted=day(posted), source=source, text=text or "")


# ------------------------------------------------------------------- the systems --
def _facets(nodes):
    """Every filter that Workday offers, flat: (parameter, its name, [(value, id)])."""
    for f in nodes or []:
        values = f.get("values") or []
        flat = [(v.get("descriptor") or "", v["id"]) for v in values if v.get("id") and "facetParameter" not in v]
        if flat:
            yield f.get("facetParameter") or "", f.get("descriptor") or "", flat
        yield from _facets([v for v in values if "facetParameter" in v])


def workday_filter(facets, near):
    """The filter for the wanted places: by country when there is one for it, else each office whose name may fit. None: no filter for places,
    {}: there is one, and nothing in it fits."""
    offices = None
    for param, name, values in _facets(facets):
        low = f"{param} {name}".lower()
        if "country" in low:
            ids = [i for label, i in values if _cc(label) in near.lands]
            return {param: ids} if ids else {}
        if re.search(r"\blocations?\b", low) and "type" not in low:
            ids = [i for label, i in values if world.place_of(label) and near.place(label)]
            offices = {**(offices or {}), **({param: ids[:60]} if ids else {})}
    return offices


def workday(slug, name, near):
    """slug: "<tenant>.<wdN>/<site>" of https://<tenant>.<wdN>.myworkdayjobs.com/<site>. The list has a title, a place and "Posted 3 Days Ago";
    the text and the exact places stand in each advert."""
    host, _, site = slug.partition("/")
    if not (re.fullmatch(r"[a-z0-9_-]+(?:\.wd\d{0,3})?", host) and re.fullmatch(r"[\w-]+", site)):
        raise ValueError("write it as <tenant>.<wdN>/<site>")
    base = f"https://{host}.myworkdayjobs.com"
    api = f"{base}/wday/cxs/{host.split('.')[0].replace('-', '_')}/{site}"
    if not allowed(f"{base}/{site}/"):
        raise NotAllowed(no(base))
    page = lambda n, only: ask(api + "/jobs", {"appliedFacets": only, "limit": 20, "offset": n, "searchText": ""}).json()
    d = page(0, {})
    only = workday_filter(d.get("facets"), near)
    if only == {}:
        return
    if only:
        d = page(0, only)
    kept, seen = [], set()
    for n in range(PAGES):
        rows = d.get("jobPostings") or []
        fresh = [j for j in rows if j.get("externalPath") and j["externalPath"] not in seen]      # after 2000 jobs it begins again
        seen.update(j["externalPath"] for j in fresh)
        kept += [j for j in fresh if near.fits(j.get("title"), day(j.get("postedOn")), None if only and "country" in " ".join(only).lower() else j.get("locationsText"))]
        if len(rows) < 20 or not fresh or len(kept) >= ADVERTS or n == PAGES - 1:
            break
        d = page((n + 1) * 20, only or {})
    for j in kept[:ADVERTS]:
        i = ask(api + j["externalPath"]).json().get("jobPostingInfo") or {}
        if i.get("canApply") is False or i.get("posted") is False:
            continue
        places = [i.get("location") or j.get("locationsText"), *(i.get("additionalLocations") or [])]
        yield row(name, i.get("title") or j.get("title"), places, i.get("externalUrl") or f"{base}/{site}{j['externalPath']}", i.get("startDate") or j.get("postedOn"), "Workday",
                  plain(i.get("jobDescription")), way(i.get("remoteType") or j.get("remoteType")), _cc((i.get("country") or {}).get("descriptor")))


def workable(slug, name, near):
    jobs = {}
    for j in ask(f"https://apply.workable.com/api/v1/widget/accounts/{slug}", params={"details": "true"}).json()["jobs"]:
        spots = [_town(x.get("city"), x.get("region"), x.get("country")) for x in j.get("locations") or [] if not x.get("hidden")] or [_town(j.get("city"), j.get("state"), j.get("country"))]
        jobs.setdefault(j.get("shortcode") or j.get("url"), (j, []))[1].extend(spots)            # one job in two towns comes twice
    for j, spots in jobs.values():
        if not near.fits(j.get("title"), day(j.get("published_on") or j.get("created_at"))):
            continue
        yield row(name, j.get("title"), spots, j.get("url") or j.get("shortlink"), j.get("published_on") or j.get("created_at"), "Workable", plain(j.get("description")),
                  "remote" if j.get("telecommuting") else "")


def personio(slug, name, near):
    """Its towns are the names of offices, often without a country."""
    for end in ("de", "com"):
        base = f"https://{slug}.jobs.personio.{end}"
        try:
            root = xml(ask(base + "/xml", params={"language": "en"}))
            break
        except (OSError, ET.ParseError):
            if end == "com":
                raise
    for p in root.iter("position"):
        one = lambda k: (p.findtext(k) or "").strip()
        if not near.fits(one("name"), day(one("createdAt"))):
            continue
        parts = (f"{(x.findtext('name') or '').strip()} {plain(x.findtext('value'))}" for x in p.iter("jobDescription"))
        yield row(name, one("name"), [one("office"), *((o.text or "") for o in p.findall("additionalOffices/office"))], f"{base}/job/{one('id')}?language=en", one("createdAt"), "Personio", " ".join(parts).strip())


def recruitee(slug, name, near):
    """Its feed for job sites. The list behind its careers page (/api/offers) asks for a key from 10 February 2027 on."""
    root = xml(ask(f"https://{slug}.recruitee.com/api/feeds/offers.xml"))
    if root.tag != "offers":
        raise OSError("no list of jobs")
    for o in root.iter("offer"):
        one = lambda k: (o.findtext(k) or "").strip()
        spots = [_town(x.findtext("city"), x.findtext("state"), x.findtext("country")) for x in o.iterfind("locations/location")] or [_town(one("city"), one("country"))]
        if re.search(r"\(sample\)", one("title"), re.I) or not near.fits(one("title"), day(one("published_at"))):       # (sample): the examples of a new account
            continue
        yield row(name, one("title"), spots, one("careers_url"), one("published_at"), "Recruitee", plain(f"{o.findtext('description') or ''} {o.findtext('requirements') or ''}"),
                  next((w for k, w in (("hybrid", "hybrid"), ("remote", "remote"), ("on_site", "onsite")) if one(k) == "true"), ""))


def teamtailor(slug, name, near):
    """The feed of the careers page, 100 jobs at a time. slug: the name before .teamtailor.com, or the whole host of an employer's own address."""
    host, local, seen = slug if "." in slug else f"{slug}.teamtailor.com", lambda x: str(x.tag).rpartition("}")[2], set()
    for n in range(PAGES):
        root = xml(ask(f"https://{host}/jobs.rss", params={"offset": n * 100} if n else None))
        items = list(root.iter("item"))
        fresh = [i for i in items if i.findtext("link") not in seen]
        seen.update(i.findtext("link") for i in items)
        for i in (i for i in fresh if near.fits(i.findtext("title"), day(i.findtext("pubDate")))):
            spots = [{local(x): x.text for x in loc} for loc in i.iter() if local(loc) == "location"]
            remote = next((x.text or "" for x in i.iter() if local(x) == "remoteStatus"), "").lower()
            yield row(name, i.findtext("title"), [_town(s.get("city") or s.get("name"), s.get("country")) for s in spots], i.findtext("link"), i.findtext("pubDate"), "Teamtailor",
                      plain(i.findtext("description")), {"fully": "remote", "hybrid": "hybrid", "none": "onsite"}.get(remote, ""))
        if len(items) < 100 or not fresh:
            break


def bamboohr(slug, name, near):
    """The list has no text and no day: both stand in each advert."""
    base, n = f"https://{slug}.bamboohr.com/careers", 0
    for j in ask(base + "/list", Accept="application/json").json()["result"]:
        a, b = j.get("atsLocation") or {}, j.get("location") or {}
        spot = _town(a.get("city") or b.get("city"), a.get("state") or a.get("province") or b.get("state"), a.get("country"))
        if n >= ADVERTS or not near.fits(j.get("jobOpeningName"), "", spot):
            continue
        n += 1
        o = (ask(f"{base}/{j.get('id')}/detail", Accept="application/json").json().get("result") or {}).get("jobOpening") or {}
        yield row(name, j.get("jobOpeningName"), [spot], f"{base}/{j.get('id')}", o.get("datePosted"), "BambooHR", plain(o.get("description")),
                  {"1": "remote", "2": "hybrid"}.get(str(j.get("locationType")), ""))


def breezy(slug, name, near):
    for j in ask(f"https://{slug}.breezy.hr/json").json():
        loc = j.get("location") or {}
        spots = [_town(x.get("city") or x.get("name"), (x.get("country") or {}).get("name")) for x in [loc, *(j.get("locations") or [])] if x]
        yield row(name, j.get("name"), spots, j.get("url"), j.get("published_date"), "Breezy", "", way((loc.get("remote_details") or {}).get("value")))


def hirehive(slug, name, near):
    for n in range(1, PAGES + 1):
        d = ask(f"https://{slug}.hirehive.com/api/v2/jobs", params={"page": n, "page_size": 100}).json()
        for j in (j for j in d["items"] if near.fits(j.get("title"), day(j.get("published_date")))):
            said = j.get("description") or {}
            yield row(name, j.get("title"), [_town(j.get("location"), (j.get("country") or {}).get("name"))], j.get("hosted_url"), j.get("published_date"), "HireHive", said.get("text") or plain(said.get("html")))
        if not (d.get("meta") or {}).get("has_next_page"):
            break


def hibob(slug, name, near):
    base = f"https://{slug}.careers.hibob.com"
    for j in ask(base + "/api/job-ad", companyidentifier=slug).json()["jobAdDetails"]:
        if not near.fits(j.get("title"), day(j.get("publishedAt"))):
            continue
        text = " ".join(plain(j[k]) for k in ("description", "responsibilities", "requirements", "benefits") if j.get(k))
        yield row(name, j.get("title"), [_town(j.get("site"), j.get("country"))], f"{base}/jobs/{j.get('id')}", j.get("publishedAt"), "HiBob", text, way(j.get("workspaceType")))


def amazon(slug, name, near):
    """slug: jobs. Only the countries of the wanted places; it has more than 100,000 jobs."""
    for cc in sorted(near.lands & set(ISO3))[:3]:
        for n in range(PAGES // 2):
            d = ask("https://www.amazon.jobs/en/search.json", params={"normalized_country_code[]": ISO3[cc], "result_limit": 100, "offset": n * 100, "sort": "recent"}).json()
            for j in (j for j in d.get("jobs") or [] if near.fits(j.get("title"), day(j.get("posted_date")))):
                spot = re.sub(rf"\b{ISO3[cc]}$", world.LANDS[cc]["n"], j.get("normalized_location") or j.get("location") or "")
                yield row(name, j.get("title"), [spot], f"https://www.amazon.jobs{j.get('job_path')}", j.get("posted_date"), "Amazon Jobs",
                          plain(" ".join(j.get(k) or "" for k in ("description", "basic_qualifications", "preferred_qualifications"))), "", cc)
            if (n + 1) * 100 >= int(d.get("hits") or 0):
                break


def google(slug, name, near):
    """slug: jobs. One file with every job, about 16 MB."""
    root = xml(ask("https://www.google.com/about/careers/applications/jobs/feed.xml"))
    for j in root.iter("job"):
        if not near.fits(j.findtext("title"), day(j.findtext("published"))):
            continue
        spots = [(x.findtext("city"), x.findtext("state"), _cc(x.findtext("country"))) for x in j.iter("location")]
        if near.lands and not any(cc in near.lands for _, _, cc in spots):
            continue
        spots.sort(key=lambda x: x[2] not in near.lands)
        yield row(name, html.unescape(j.findtext("title") or ""), [_town(a, b if b != a else "", world.LANDS[cc]["n"] if cc in world.LANDS else cc) for a, b, cc in spots],
                  f"https://www.google.com/about/careers/applications/jobs/results/{j.findtext('jobid')}", j.findtext("published"), "Google Careers", plain(j.findtext("description")))


def tiktok(slug, name, near):
    """slug: the code of a town on lifeattiktok.com, such as CT_37 for Dublin. It never says when a job was posted."""
    for n in range(PAGES):
        d = ask("https://api.lifeattiktok.com/api/v1/public/supplier/search/job/posts", {"keyword": "", "limit": 100, "offset": n * 100, "location_code_list": [slug]},
                **{"website-path": "tiktok"}).json()
        if d.get("code"):
            raise OSError(f"its list answers with error {d['code']}")
        rows = (d.get("data") or {}).get("job_post_list") or []
        for j in (j for j in rows if near.fits(j.get("title"))):
            names, at = [], j.get("city_info") or {}
            while at:
                names, at = [*names, at.get("en_name")], at.get("parent") or {}
            yield row(name, j.get("title"), [_town(*names)], f"https://lifeattiktok.com/search/{j.get('id')}", "", "TikTok Careers", plain(f"{j.get('description') or ''} {j.get('requirement') or ''}"))
        if len(rows) < 100:
            break


READERS = {"workday": workday, "workable": workable, "personio": personio, "recruitee": recruitee, "teamtailor": teamtailor, "bamboohr": bamboohr, "breezy": breezy, "hirehive": hirehive,
           "hibob": hibob, "amazon": amazon, "google": google, "tiktok": tiktok}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("system", choices=list(READERS)); ap.add_argument("slug")
    ap.add_argument("--place", action="append", help="a wanted place; without one those of the plan")
    ap.add_argument("--days", type=int, default=30)
    a = ap.parse_args()
    me = world.me()
    me = {**me, "places": a.place or me["places"]}
    since = (run_schedule.today() - dt.timedelta(days=a.days)).isoformat()
    for j in READERS[a.system](a.slug, a.slug, Near(me, since)):
        print(json.dumps(j, ensure_ascii=False))
