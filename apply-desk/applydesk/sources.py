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


FETCHERS = {"greenhouse": greenhouse, "ashby": ashby, "lever": lever}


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
