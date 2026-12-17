"""The Dublin Startup Map jobs feed (job engine v2, master plan Contract 1, schema 3).

load() reads status.json and the feed. It returns (jobs, why): jobs is None when the feed cannot be used (not published yet,
404, another schema, unreadable, or stale: jobs_feed_generated older than STALE_HOURS), and find_jobs.py then falls back to its
own readers (#104). Only roles with status "open" and dupe_of null are kept; roles the feed places outside Ireland are left
out. agency and ghost travel as flags: they lower the score, they never hide a role.
"""
import datetime as dt
import os

from . import polite

FEED_URL = os.environ.get("DSM_FEED_URL") or "https://dublinstartupmap.ie/data/jobs-feed.json"
STATUS_URL = os.environ.get("DSM_STATUS_URL") or "https://dublinstartupmap.ie/data/status.json"
SCHEMA = 3
STALE_HOURS = 9
SOURCE_NAMES = {"greenhouse": "Greenhouse", "ashby": "Ashby", "lever": "Lever", "workday": "Workday", "workable": "Workable",
                "personio": "Personio"}


def _when(stamp):
    try:
        t = dt.datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)


def _json(url):
    """The JSON at url, or None (404, an error page, not JSON, robots.txt says no, the network is down)."""
    try:
        r = polite.get(url, headers={"Accept": "application/json"})
    except Exception:
        return None
    if r is None or r.status_code != 200:
        return None
    try:
        return r.json()
    except ValueError:
        return None


def fresh(status, feed, now=None):
    """(True, '') when the feed is young enough to trust; else (False, why). status.json's jobs_feed_generated decides; a
    status.json without it falls back to the feed's own `generated`."""
    now = now or dt.datetime.now(dt.timezone.utc)
    stamp = (status or {}).get("jobs_feed_generated") if isinstance(status, dict) else None
    made = _when(stamp) or _when((feed or {}).get("generated"))
    if made is None:
        return False, "the feed has no generated time"
    age = (now - made).total_seconds() / 3600
    if age > STALE_HOURS:
        return False, f"the feed is {age:.0f} hours old (stale after {STALE_HOURS})"
    return True, ""


def to_job(role):
    """A feed role as a find_jobs job dict, or None when it is not an open, unique role in Ireland."""
    if not isinstance(role, dict) or role.get("status") != "open" or role.get("dupe_of") is not None:
        return None
    if role.get("location") == "not_ireland" or not str(role.get("url", "")).startswith("https://"):
        return None
    if not role.get("title") or not role.get("company"):
        return None
    source = SOURCE_NAMES.get(str(role.get("ats") or "").lower()) or ("Career page" if role.get("source") == "careers_page" else "Other")
    return dict(company=role["company"], title=role["title"], location=role.get("location_raw") or "", url=role["url"],
                posted=(role.get("posted_at") or role.get("first_seen") or "")[:10], source=source, text="",
                via="feed", feed_id=role.get("id") or "", company_domain=(role.get("company_domain") or "").lower(),
                place=role.get("location") or "", agency=role.get("agency") is True, ghost=role.get("ghost") is True,
                board=role.get("source") == "board", valid_through=role.get("valid_through") or "")


def load(now=None, days=14):
    """(jobs, why): jobs first seen in the last `days` days, or (None, why) to fall back to the readers."""
    status = _json(STATUS_URL)
    feed = _json(FEED_URL)
    if not isinstance(feed, dict):
        return None, "the jobs feed is not published or could not be read"
    if feed.get("schema") != SCHEMA or not isinstance(feed.get("roles"), list):
        return None, f"the jobs feed is not schema {SCHEMA}"
    ok, why = fresh(status, feed, now)
    if not ok:
        return None, why
    since = ((now or dt.datetime.now(dt.timezone.utc)) - dt.timedelta(days=days)).date().isoformat()
    jobs = []
    for role in feed["roles"]:
        job = to_job(role)
        if job and (not job["posted"] or job["posted"] >= since):
            jobs.append(job)
    return jobs, ""
