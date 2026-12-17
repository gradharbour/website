"""Find recent roles for one client, filter, de-duplicate, score, write shortlist.csv (job engine v2 intake).

  python find_jobs.py <client-id> [--days 14] [--hours 24] [--boards greenhouse:intercom,...] [--linkedin] [--no-search] [--dry-run]

Order (spec section 3): (1) the Dublin Startup Map jobs feed (open, unique roles only); job-alert emails saved in
clients/<id>/alerts/ (applydesk/alerts.py, ported from the li-job-sniper agent; board links stay manual); (2) Google-style search through
Firecrawl for the client's targets (FIRECRAWL_API_KEY; skipped cleanly without it; 3,000 credits a month at most); (3) the
public board readers (Greenhouse / Ashby / Lever / Workday / Workable / Personio, `default` = vendor/companies.py) only
when the feed is stale (older than 9 hours) or missing, plus any employer board the client's profile names; (4) with
--linkedin, the LinkedIn public guest search (no login). Every role is de-duplicated across sources (company domain +
normalised title + city) and against status.csv, filtered, capped per employer (2 open applications by default,
profile `company_cap`; none where the client has an interview), and the full advert is read only for roles that pass.
Each shortlisted role gets a 1 to 5 score with one plain reason (applydesk/score.py). Roles found only by search stay in
Apply Desk; their employers go to employer_review.csv for a person to confirm.
Writes clients/<id>/shortlist.csv (every on-target role with its verdict and reasons), saves the JD text of shortlisted
roles to jobs/<job_id>/jd.txt and appends them to status.csv as `shortlisted`. --dry-run writes shortlist.csv only.
"""
import argparse
import csv
import os
import re
import sys

from applydesk import alerts, core, feed, fit, polite, score, search, sources, stillopen
from applydesk.vendor.companies import ASHBY, GREENHOUSE, LEVER, PERSONIO, WORKABLE, WORKDAY

BOARDS = {"greenhouse": GREENHOUSE, "ashby": ASHBY, "lever": LEVER, "workday": WORKDAY, "workable": WORKABLE, "personio": PERSONIO}

SHORTLIST_FIELDS = ["job_id", "company", "role", "location", "url", "source", "posted", "fit", "verdict", "reasons", "flags",
                    "score", "score_reason"]
REVIEW_FIELDS = ["company", "domain", "url", "found_on", "how"]
COMPANY_CAP = 2
OPEN_STATUSES = {"shortlisted", "tailored", "needs_human", "applied"}
PAUSE_STATUSES = {"interview", "offer"}


def board_list(specs):
    out = []
    for spec in specs:
        if spec == "default":
            out += [(kind, s, n) for kind, known in BOARDS.items() for s, n in known.items()]
            continue
        kind, _, slug = spec.partition(":")
        if kind not in sources.FETCHERS or not slug:
            print(f"ignoring board '{spec}' (use greenhouse:slug, ashby:slug, lever:slug, workable:slug, personio:slug or "
                  "workday:tenant.wdN/site)", file=sys.stderr)
            continue
        known = BOARDS[kind]
        out.append((kind, slug, known.get(slug, slug.split(".")[0].split("/")[0].replace("-", " ").title())))
    return list(dict.fromkeys(out))


def company_counts(status):
    """{company key: open applications} and the set of employers where the client has an interview (or an offer)."""
    open_, paused = {}, set()
    for r in status:
        key = fit.company_key(r.get("company"))
        if not key:
            continue
        if r.get("status") in OPEN_STATUSES:
            open_[key] = open_.get(key, 0) + 1
        if r.get("status") in PAUSE_STATUSES:
            paused.add(key)
    return open_, paused


def cap_of(profile):
    raw = str(profile.get("company_cap") or "")
    return int(raw) if raw.isdigit() and 1 <= int(raw) <= 10 else COMPANY_CAP


def _lines(html):
    """Page HTML as plain text that keeps its line breaks (the score reads the advert's requirements heading)."""
    text = re.sub(r"(?i)<(?:br|/p|/li|/h\d|/div|li|/tr)[^>]*>", "\n", html or "")
    text = sources.html.unescape(re.sub(r"<[^>]+>", " ", text))
    return "\n".join(re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in text.splitlines() if line.strip())


def page_text(html):
    """The advert's words from a job page: its JobPosting description when it has one, else the page without tags."""
    for posting in stillopen._postings(html):
        if posting.get("description"):
            return _lines(str(posting["description"]))[:20000]
    return _lines(re.sub(r"(?is)<(script|style|noscript|svg|head)[^>]*>.*?</\1>", " ", html or ""))[:20000]


def read_advert(job, on):
    """Fills job['text'] from its page (polite, robots.txt first). False when the page shows the role closed."""
    try:
        page = polite.get(job["url"])
    except Exception as e:
        print(f"advert not read for {job['url'][:80]} ({str(e)[:60]})", file=sys.stderr)
        return True
    is_open, why = stillopen.check(job["url"], page, on)
    if not is_open and why != "error":
        return False
    if page is not None and page.status_code == 200:
        job["text"] = page_text(page.text)
    return True


def gather(profile, days, boards, linkedin, hours, use_search, on, cdir=None, dry_run=False):
    """Every source in order. Returns (jobs, notes) where notes says what each source did."""
    notes, jobs = {}, []
    feed_jobs, why = feed.load(days=days)
    specs = boards or profile["boards"]
    if feed_jobs is None:
        notes["feed"] = "not used: " + why + "; read the boards instead"
        jobs += list(sources.scan_boards(board_list(specs), days))
    else:
        notes["feed"] = f"{len(feed_jobs)} open roles"
        jobs += feed_jobs
        named = [b for b in specs if b != "default"]  # an employer the client named: read it too
        if named:
            jobs += list(sources.scan_boards(board_list(named), days))
    if use_search:
        ledger = search.Ledger(today=on)
        city = profile["locations"][0] if profile["locations"] else "Ireland"
        res = search.search_roles(profile["targets"], city, hours, ledger, on=on)
        if res["searches"]:
            ledger.save(res["searches"])
        notes["search"] = res["stopped"] or (f"{res['searches']} searches, {len(res['jobs'])} open roles, {res['closed']} closed;"
                                             f" {ledger.left()} credits left this month")
        jobs += res["jobs"]
        notes["employers"] = res["employers"]
    if cdir:  # job-alert emails the inbox monitor saved (ported from li-job-sniper): the freshest roles, board links stay manual
        found, read = alerts.read_folder(cdir, dry_run=dry_run)
        if read:
            notes["alerts"] = f"{read} alert emails, {len(found)} roles"
        jobs += found
    if linkedin:
        loc = profile["locations"][0] if profile["locations"] else "Ireland"
        jobs += list(sources.linkedin_guest(profile["targets"], loc, days))
    return jobs, notes


def write_review(cdir, employers, on):
    """Employers found only by search: appended once each to employer_review.csv for a person to confirm."""
    path = os.path.join(cdir, "employer_review.csv")
    rows = []
    if os.path.exists(path):
        with open(path, encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
    known = {fit.company_key(r.get("company")) for r in rows}
    added = 0
    for e in employers:
        key = fit.company_key(e.get("company"))
        if key and key not in known:
            known.add(key)
            rows.append(dict(company=e["company"], domain=e.get("domain", ""), url=e.get("url", ""), found_on=on, how=e.get("how", "search")))
            added += 1
    if added:
        with open(path, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=REVIEW_FIELDS)
            w.writeheader(); w.writerows(rows)
    return added


def run(client_id, days=14, boards=None, linkedin=False, dry_run=False, base=None, fetched=None, hours=24, use_search=True):
    profile = core.read_profile(client_id, base)
    cdir = core.client_dir(client_id, base)
    on = core.today()
    notes = {}
    if fetched is None:
        fetched, notes = gather(profile, days, boards, linkedin, hours, use_search, on, cdir, dry_run)
    status = core.read_status(client_id, base)
    declined = fit.declined_from(status)  # the team's declines with a reason: roles like them rank lower
    seen, cross = stillopen.Seen(), []
    for j in fetched:  # across sources: the feed comes first, so its role wins over the same role from search
        if j.get("via") in ("feed", "google") and seen.has(j):
            continue
        seen.add(j)
        cross.append(j)
    fresh, dups = fit.dedupe(cross, status)
    dups = len(dups) + len(fetched) - len(cross)
    open_count, paused = company_counts(status)
    cap = cap_of(profile)
    record_path = os.path.join(cdir, "record.md")
    record = open(record_path, encoding="utf-8").read() if os.path.exists(record_path) else ""
    rows, keep, closed, review = [], [], 0, []
    used = {r["job_id"] for r in status}
    for j in fresh:
        ev = fit.evaluate(j, profile, on, declined)
        if ev["verdict"] == "off_target":
            continue
        employer = fit.company_key(j.get("company"))
        if employer in paused:
            ev = dict(ev, verdict="blocked", reasons=ev["reasons"] + ["paused: the client has an interview with this employer"])
        elif employer and open_count.get(employer, 0) >= cap:
            ev = dict(ev, verdict="blocked", reasons=ev["reasons"] + [f"company cap: {cap} open applications at this employer"])
        if ev["verdict"] == "shortlist" and not j.get("text") and j.get("via") in ("feed", "google"):
            # The full advert only for a role that passed the filters; then the filters again (language, permission, years).
            if not read_advert(j, on):
                closed += 1
                continue
            if j.get("text"):
                ev = fit.evaluate(j, profile, on, declined)
        jid = core.job_id(j["url"])
        if jid in used:  # two different links with one id would share a job folder: never
            print(f"skip {j['url']}: job id {jid} is already used by another job", file=sys.stderr)
            continue
        used.add(jid)
        flags = ev["flags"] + (["posted by a recruitment agency"] if j.get("agency") else []) + (["possible ghost listing"] if j.get("ghost") else [])
        points, why = score.score(j, record) if ev["verdict"] == "shortlist" else ("", "")
        rows.append(dict(job_id=jid, company=j["company"], role=j["title"], location=j["location"], url=j["url"],
                         source=j["source"], posted=j.get("posted", ""), fit=ev["fit"], verdict=ev["verdict"],
                         reasons="; ".join(ev["reasons"]), flags="; ".join(flags), score=points, score_reason=why))
        if ev["verdict"] == "shortlist":
            keep.append((jid, j, ev, flags, points, why))
            if employer:
                open_count[employer] = open_count.get(employer, 0) + 1
            if j.get("via") == "google":
                review.append(dict(company=j["company"], domain=j.get("company_domain", ""), url=j["url"], how="search"))
    rows.sort(key=lambda r: (r["verdict"] != "shortlist", -(r["score"] or 0), -r["fit"]))
    with open(os.path.join(cdir, "shortlist.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=SHORTLIST_FIELDS)
        w.writeheader(); w.writerows(rows)
    review += [dict(e, how="linkedin post") for e in notes.get("employers", [])]
    if not dry_run:
        for jid, j, ev, flags, points, why in keep:
            jdir = os.path.join(cdir, "jobs", jid)
            os.makedirs(jdir, exist_ok=True)
            if j.get("text"):
                with open(os.path.join(jdir, "jd.txt"), "w", encoding="utf-8") as f:
                    f.write(f"{j['title']}\n{j['company']} | {j['location']}\n{j['url']}\n\n{j['text']}\n")
            status.append(dict(job_id=jid, company=j["company"], role=j["title"], location=j["location"], url=j["url"],
                               source=j["source"], posted=j.get("posted", ""), found_on=on, fit=ev["fit"],
                               flags="; ".join(flags), status="shortlisted", status_on=on, attempts="0",
                               score=str(points), score_reason=why))
        core.write_status(client_id, status, base)
        write_review(cdir, review, on)
    return dict(fetched=len(fetched), duplicates=dups, on_target=len(rows), shortlisted=len(keep), closed=closed,
                blocked=sum(r["verdict"] == "blocked" for r in rows), rows=rows, notes=notes, review=len(review))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("client_id")
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--boards", help="comma list overriding the profile, e.g. greenhouse:intercom")
    ap.add_argument("--linkedin", action="store_true", help="also query the LinkedIn public guest search")
    ap.add_argument("--hours", type=int, default=24, help="search window: 1 = the last hour, 24 = the last day, more = the last week")
    ap.add_argument("--no-search", action="store_true", help="skip the Google-style search (no Firecrawl credits)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    res = run(a.client_id, a.days, a.boards.split(",") if a.boards else None, a.linkedin, a.dry_run, hours=a.hours,
              use_search=not a.no_search)
    for name, what in res["notes"].items():
        if name != "employers":
            print(f"{name}: {what}")
    print(f"{res['fetched']} fetched, {res['duplicates']} duplicates (tracked or repeated), {res['on_target']} on target, "
          f"{res['shortlisted']} shortlisted, {res['blocked']} blocked, {res['closed']} closed, {res['review']} employers to review"
          f" -> clients/{a.client_id}/shortlist.csv")
    for r in res["rows"][:25]:
        why = r["reasons"] or r["score_reason"] or r["flags"] or "ok"
        print(f"  {r['verdict']:9} {r['fit']:3} {str(r['score']):1}  {r['company'][:22]:22} | {r['role'][:48]:48} | {why[:70]}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
