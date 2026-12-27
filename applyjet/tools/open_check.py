"""Is a job posting still open? Decides open / closed / unknown for a job URL.

  python tools/open_check.py "<job url>" [--json] [--timeout 15]
  exit 0 = open, 1 = closed, 2 = unknown (network blocked, bot wall, or no clear signal: check by hand)

Methods, by URL:
  Greenhouse  boards-api.greenhouse.io/v1/boards/<board>/jobs/<id>: 200 = open, 404 = closed.
              Works for boards.greenhouse.io, job-boards(.eu).greenhouse.io and company sites with ?gh_jid=<id>
              (the board token is guessed from the domain and tools/companies.py; a miss falls back to the page).
  Lever       api.lever.co/v0/postings/<company>/<id> (api.eu.lever.co for jobs.eu.lever.co): 200 open, 404 closed.
  Ashby       api.ashbyhq.com/posting-api/job-board/<org>: id listed = open, board found but id missing = closed.
  Workday     <tenant>.wdN.myworkdayjobs.com/wday/cxs/<tenant>/<site>/job/<path>: 200 open, 404/410 closed,
              403 with the code S22 = withdrawn, then the page text.
  Workable    apply.workable.com/api/v2/accounts/<account>/jobs/<code>, and BambooHR <name>.bamboohr.com/careers/<id>/detail:
              200 open, 404 closed. Their pages are empty without a browser.
  LinkedIn    guest API jobs-guest/jobs/api/jobPosting/<id>: "No longer accepting applications" = closed.
  Indeed and any other page: HTTP 404/410 = closed, closed phrases ("this job has expired", "no longer accepting
              applications", "position has been filled" ...) = closed, a redirect from a job page to a search or
              listing page = closed, an apply button with no closed phrase = open, else unknown. A phrase behind
              "until", "once" or "if" says nothing ("open until the position has been filled"), and a page that asks
              whether we are a robot is unknown.

A wrong "closed" costs a job, a wrong "unknown" one look: in doubt it is unknown.

Offline-safe: every request has a timeout and any network error gives "unknown", never a crash. The decide_*
functions take plain data so tests can feed them fixtures (tests/fixtures/open_check/).
"""
import argparse, html, json, os, re, sys
from urllib.parse import urlparse, parse_qs

import ws

H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/127 Safari/537.36",
     "Accept-Language": "en"}

JOB = r"(?:job|position|vacancy|posting|role|requisition|req|opening|offer|advert|listing)"
CLOSED_PHRASES = [
    r"no longer accepting applications", rf"{JOB}(?: (?:posting|listing|advert|offer))? has expired",
    rf"{JOB}(?: (?:posting|listing|advert|offer))? (?:is |are )?no longer (?:open|active|available|exists?|live|online|published)",
    rf"{JOB}(?: (?:posting|listing|advert|offer))? (?:has |have )(?:now |already |since )?been (?:closed|removed|filled|withdrawn|taken down|cancelled)",
    rf"th(?:is|e) {JOB}(?: (?:posting|listing|advert|offer))? (?:is|has) (?:now |already )?(?:closed|filled|expired|removed|withdrawn)",
    r"applications (?:are|have) (?:now )?closed(?! ?\?)", rf"{JOB} has (?:now )?closed",
    r"no longer (?:open|available) for applications", rf"the {JOB} you (?:are|'re) looking for (?:is no longer|could not|cannot|can't|was not|may have|might have|does ?n[o']t|has)",
    r"(?:job|page|vacancy|posting|listing) (?:was |could )?not (?:be )?found", r"sorry, this (?:job|position|role|vacancy)",
    r"we (?:are|'re) no longer (?:accepting|hiring)", r"you can(?:not| ?no longer|'t) apply (?:for|to) this", r"deadline (?:for applications |to apply )?has passed",
    r"can't view this job because", r"the page you (?:are|'re) looking for (?:does ?n[o']t|no longer|could not|cannot|can't)",
    r"closed on \d{1,2}(?:st|nd|rd|th)? [a-z]{3,9}",
    # the same in German, Dutch, French and Spanish
    r"stelle(?:nanzeige)? ist (?:leider )?(?:nicht mehr|bereits besetzt)", r"vacature is (?:niet (?:meer|langer)|gesloten|vervuld)",
    r"offre (?:d'emploi )?(?:a expir\xe9|expir\xe9e|n'est plus (?:disponible|en ligne)|(?:est |a \xe9t\xe9 )?pourvue)", r"candidatures (?:sont )?closes", r"oferta (?:est\xe1 )?cerrada",
]
OPEN_PHRASES = [r"apply (?:now|for this (?:job|position|role|vacancy)|to this job|on company site)", r"submit (?:your )?application",
                r"easy apply", r"start your application", r"apply\s*</(?:a|button|span)>", r"data-automation-id=\"adventureButton\""]
CLOSED_RX = re.compile("|".join(CLOSED_PHRASES), re.I)
OPEN_RX = re.compile("|".join(OPEN_PHRASES), re.I)
MAYBE = re.compile(r"\b(?:until|till|once|if|unless|before|when|whether|as soon as|in case|bis|sobald|wenn|falls|tot|zodra|jusqu'\S+|si|hasta)\b[^.;:!?]{0,80}$", re.I)
ROBOT = re.compile(r"\bjust a moment|verify(?:ing)? (?:that )?you are (?:a )?human|are you a robot|enable javascript and cookies to continue|\bray id\b|unusual traffic|access denied", re.I)
LISTING_PATH = re.compile(r"/(jobs|careers|search|job-search|jobsearch|vacancies|positions|openings)/?$|/jobs\?|/search", re.I)


def result(url, status, reason, method):
    return {"url": url, "status": status, "reason": reason, "method": method, "checked": ws.today()}


def _text(s):
    s = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", s or "", flags=re.S | re.I)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s)))


def closed_words(text):
    """What a page says about being closed, None when it says nothing. "Open until the position has been filled" is open."""
    return next((m for m in CLOSED_RX.finditer(text) if not MAYBE.search(text, max(0, m.start() - 100), m.start())), None)


def record(page):
    """What the page tells search engines about its job (schema.org JobPosting), {} when it does not."""
    for found in re.findall(r"<script[^<>]*application/ld\+json[^<>]*>(.*?)</script>", page or "", re.S | re.I):
        try:
            rows = json.loads(html.unescape(found) if "&quot;" in found else found, strict=False)
        except ValueError:
            continue
        rows = rows if isinstance(rows, list) else rows.get("@graph") or [rows] if isinstance(rows, dict) else []
        for x in rows if isinstance(rows, list) else [rows]:
            if isinstance(x, dict) and "JobPosting" in str(x.get("@type")):
                return x
    return {}


def behind(url):
    """(system, the address of the data behind the page of a job) where the page is empty without a browser: Workday, Workable and BambooHR.
    (None, "") for any other page. A short address of Workable does not say whose job it is: then the address is ""."""
    m = re.search(r"//([\w-]+)((?:\.wd\d*)?)\.myworkdayjobs\.com/(?:[a-z]{2}-[A-Z]{2}/)?([\w-]+)/(?:details|job)/([^?#]+)", url)
    if m:
        tenant, wd, site, path = m.groups()
        return "Workday", f"https://{tenant}{wd}.myworkdayjobs.com/wday/cxs/{tenant.replace('-', '_')}/{site}/job/{path.rstrip('/')}"
    m = re.search(r"//apply\.workable\.com/(?:([\w.-]+)/)?(?:j|jobs)/(\w{6,})", url)
    if m:
        return "Workable", f"https://apply.workable.com/api/v2/accounts/{m[1]}/jobs/{m[2]}" if m[1] else ""
    m = re.search(r"//([\w-]+)\.bamboohr\.com/(?:careers/|jobs/view\.php\?id=)(\d+)", url)
    return ("BambooHR", f"https://{m[1]}.bamboohr.com/careers/{m[2]}/detail") if m else (None, "")


# --------------------------------------------------------------- deciders --
def decide_api(code, found=True):
    """Generic JSON API answer: 200 + found = open, 404/410 = closed, else unknown."""
    if code == 200 and found:
        return "open", "posting returned by the API"
    if code == 200 and not found:
        return "closed", "board answered but the posting is not on it"
    if code in (404, 410):
        return "closed", f"API says {code} (posting removed)"
    return "unknown", f"API answered {code}"


def decide_ashby(code, data, job_id):
    if code != 200 or not isinstance(data, dict):
        return "unknown", f"Ashby board answered {code}"
    for j in data.get("jobs", []):
        if job_id in (j.get("id", ""), ) or job_id in (j.get("jobUrl") or ""):
            return "open", "posting listed on the Ashby board"
    return "closed", "Ashby board has no posting with this id"


def decide_workday(code, data):
    if code == 200 and isinstance(data, dict) and data.get("jobPostingInfo"):
        info = data["jobPostingInfo"]
        if info.get("canApply") is False:
            return "closed", "Workday says canApply false"
        return "open", "Workday posting found"
    if code in (404, 410):
        return "closed", f"Workday says {code}"
    if code == 403 and isinstance(data, dict) and "S22" in str(data.get("errorCode")):
        return "closed", "Workday says the posting was withdrawn (S22)"
    return "unknown", f"Workday answered {code}"


def decide_page(url, code, final_url, page):
    """Plain page check: status code, redirect target and phrases. `page` is the raw HTML (or plain text).
    Closed phrases are read from the visible text only (script bundles often carry them for every job)."""
    page = page or ""
    no_script = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", page, flags=re.S | re.I)
    text = _text(page)
    if code in (404, 410):
        return "closed", f"page answered {code}"
    if code in (401, 403, 429, 999) or code is None or code >= 500:
        return "unknown", f"page answered {code} (blocked or down)"
    m = closed_words(text)
    if m:
        return "closed", f"page says '{m.group(0).strip()[:60]}'"
    if len(text.split()) < 150 and ROBOT.search(text):
        return "unknown", "the page asks whether we are a robot"
    if final_url and final_url.rstrip("/") != url.rstrip("/"):
        fu, ou = urlparse(final_url), urlparse(url)
        ids = re.findall(r"\d{5,}|[0-9a-f]{8}-[0-9a-f-]{27,}|jk=[0-9a-f]+", url, re.I)
        lost_id = ids and not any(i.replace("jk=", "") in final_url for i in ids)
        if lost_id and (LISTING_PATH.search(fu.path + ("?" + fu.query if fu.query else "")) or fu.path in ("", "/")
                        or fu.netloc != ou.netloc):
            return "closed", f"redirected away from the job to {final_url[:80]}"
    job = record(page)
    until = str(job.get("validThrough") or "")[:10]
    if re.fullmatch(r"20\d\d-\d\d-\d\d", until) and until < ws.today():
        return "unknown", f"its own record says until {until}: check by hand"
    if OPEN_RX.search(text) or OPEN_RX.search(no_script):
        return "open", "apply button and no closed notice"
    if job:
        return "open", "the page names an open job to search engines, and no closed notice"
    return "unknown", "no clear open or closed signal: check by hand"


def decide_linkedin(code, text):
    if code in (404, 410):
        return "closed", f"LinkedIn guest API answered {code}"
    if code != 200:
        return "unknown", f"LinkedIn answered {code} (rate limit or block)"
    if re.search(r"no longer accepting applications|closed-job", text or "", re.I):
        return "closed", "LinkedIn says no longer accepting applications"
    if re.search(r"show-more-less-html__markup|top-card-layout__title", text or ""):
        return "open", "LinkedIn posting live with no closed notice"
    return "unknown", "LinkedIn page without the posting body"


# ---------------------------------------------------------------- fetching --
def _get(url, timeout, as_json=False, allow_redirects=True):
    """-> (code, body, final_url). Never raises."""
    try:
        sys.path.append(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "gradharbour"))
        import sources_ie
        r = sources_ie.advert(url, headers=H, timeout=timeout, allow_redirects=allow_redirects)
        body = None
        if as_json:
            try:
                body = r.json()
            except ValueError:
                body = None
        else:
            body = r.text
        return r.status_code, body, r.url
    except Exception as e:  # offline, DNS, proxy block, timeout
        return None, str(e)[:120], None


def _gh_boards(host, company_hint=None):
    """Candidate Greenhouse board tokens for a company career site."""
    out = []
    # the last part is the country or .com; what stays before it in "acme.co.uk" is no name either
    parts = [p for p in host.lower().split(".")[:-1] if p not in ("www", "careers", "jobs", "job-boards", "boards", "eu", "com", "ie", "io", "co", "uk", "net", "org")]
    out += parts[:2]
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from companies import GREENHOUSE
        for slug, name in GREENHOUSE.items():
            if any(p and (p in slug or slug in p) for p in parts) or (company_hint and name.lower() == company_hint.lower()):
                out.append(slug)
    except Exception:
        pass
    if company_hint:
        out.append(re.sub(r"[^a-z0-9]", "", company_hint.lower()))
    return list(dict.fromkeys(o for o in out if o))


def check(url, timeout=15, company=None):
    url = (url or "").strip()
    if not url.startswith("http"):
        return result(url, "unknown", "not a URL", "none")
    u = urlparse(url); host = u.netloc.lower(); q = parse_qs(u.query)

    # Greenhouse
    m = re.search(r"greenhouse\.io/(?:embed/job_app\?for=)?([\w-]+)/jobs/(\d+)", url)
    gh_id = (q.get("gh_jid") or q.get("token") or [None])[0] if ("gh_jid" in q or "greenhouse" in host) else None
    if m or gh_id:
        boards = [m.group(1)] if m else _gh_boards(host, company)
        jid = m.group(2) if m else gh_id
        if "for" in q and not m:
            boards = q["for"][:1] + boards
        codes = []
        for b in boards:
            code, _, _ = _get(f"https://boards-api.greenhouse.io/v1/boards/{b}/jobs/{jid}", timeout, as_json=True)
            codes.append(code)
            if code == 200:
                return result(url, "open", f"Greenhouse board {b} lists job {jid}", "greenhouse-api")
            if code is None:
                break
        if m and codes and codes[0] in (404, 410):
            return result(url, "closed", f"Greenhouse board {boards[0]} has no job {jid} (404)", "greenhouse-api")
        # board guessed or API blocked: fall back to the page

    # Lever
    m = re.search(r"jobs\.(eu\.)?lever\.co/([\w.-]+)/([0-9a-f-]{36})", url)
    if m:
        api = f"https://api.{'eu.' if m.group(1) else ''}lever.co/v0/postings/{m.group(2)}/{m.group(3)}"
        code, _, _ = _get(api, timeout, as_json=True)
        if code is not None:
            st, why = decide_api(code)
            if st != "unknown":
                return result(url, st, "Lever: " + why, "lever-api")

    # Ashby
    m = re.search(r"jobs\.ashbyhq\.com/([\w.%-]+)/([0-9a-f-]{36})", url)
    if m:
        code, data, _ = _get(f"https://api.ashbyhq.com/posting-api/job-board/{m.group(1)}", timeout, as_json=True)
        st, why = decide_ashby(code, data, m.group(2))
        if st != "unknown":
            return result(url, st, why, "ashby-api")

    # Workday, Workable, BambooHR
    system, data_url = behind(url)
    if system == "Workable" and not data_url:            # a short address: it leads to the one with the name of the employer
        code, _, final = _get(url, timeout)
        if final and urlparse(final).path.rstrip("/").endswith("/oops"):
            return result(url, "closed", "Workable knows no such job", "workable-api")
        data_url = behind(final or "")[1]
    if data_url:
        code, data, _ = _get(data_url, timeout, as_json=True)
        if system == "Workday":
            st, why = decide_workday(code, data)
        else:
            job = data if system == "Workable" else ((data or {}).get("result") or {}).get("jobOpening") if isinstance(data, dict) else None
            st, why = decide_api(code) if code != 200 or isinstance(job, dict) and job else ("unknown", "no job in the answer")
            if st == "open" and system == "Workable" and job.get("state", "published") != "published":
                st, why = "closed", f"the posting is {job['state']}"
        if st != "unknown":
            return result(url, st, why if system == "Workday" else f"{system}: {why}", {"Workday": "workday-cxs", "Workable": "workable-api"}.get(system, "bamboohr-api"))

    # LinkedIn
    m = re.search(r"linkedin\.com/jobs/view/(?:[^/]*-)?(\d{6,})", url) or (
        re.search(r"(\d{6,})", q.get("currentJobId", [""])[0]) if "linkedin.com" in host else None)
    if m:
        code, body, _ = _get(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{m.group(1)}", timeout)
        st, why = decide_linkedin(code, body if code else "")
        return result(url, st, why, "linkedin-guest")

    # Indeed and everything else: the page itself
    code, body, final = _get(url, timeout)
    if code is None:
        return result(url, "unknown", f"network: {body}", "page")
    st, why = decide_page(url, code, final, (body or "")[:3000000])
    return result(url, st, why, "page")


EXIT = {"open": 0, "closed": 1, "unknown": 2}

if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="open / closed / unknown for a job URL")
    ap.add_argument("url"); ap.add_argument("--json", action="store_true")
    ap.add_argument("--timeout", type=float, default=15); ap.add_argument("--company")
    ws.add_arg(ap)  # accepted like everywhere; the answer is the same for every client
    a = ap.parse_args()
    r = check(a.url, a.timeout, a.company)
    print(json.dumps(r, ensure_ascii=False) if a.json else f"{r['status'].upper()}: {r['reason']} [{r['method']}]")
    sys.exit(EXIT[r["status"]])
