"""Find recent roles for one client from public boards, filter, de-duplicate, score, write shortlist.csv.

  python find_jobs.py <client-id> [--days 14] [--boards greenhouse:intercom,...] [--linkedin] [--dry-run]

Sources: the client's `boards` (Greenhouse / Ashby / Lever / Workday / Workable / Personio public feeds, `default` = the
shared list of employers hiring in Ireland, vendor/companies.py) and, with
--linkedin, the LinkedIn public guest search (no login). Writes clients/<id>/shortlist.csv (every on-target role
with its verdict and reasons), saves the JD text of shortlisted roles to jobs/<job_id>/jd.txt and appends them to
status.csv as `shortlisted`. --dry-run writes shortlist.csv only.
"""
import argparse
import csv
import os
import sys

from applydesk import core, fit, sources
from applydesk.vendor.companies import ASHBY, GREENHOUSE, LEVER, PERSONIO, WORKABLE, WORKDAY

BOARDS = {"greenhouse": GREENHOUSE, "ashby": ASHBY, "lever": LEVER, "workday": WORKDAY, "workable": WORKABLE, "personio": PERSONIO}

SHORTLIST_FIELDS = ["job_id", "company", "role", "location", "url", "source", "posted", "fit", "verdict", "reasons", "flags"]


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


def run(client_id, days=14, boards=None, linkedin=False, dry_run=False, base=None, fetched=None):
    profile = core.read_profile(client_id, base)
    cdir = core.client_dir(client_id, base)
    if fetched is None:
        fetched = list(sources.scan_boards(board_list(boards or profile["boards"]), days))
        if linkedin:
            loc = profile["locations"][0] if profile["locations"] else "Ireland"
            fetched += list(sources.linkedin_guest(profile["targets"], loc, days))
    status = core.read_status(client_id, base)
    declined = fit.declined_from(status)  # the team's declines with a reason: roles like them rank lower
    fresh, dups = fit.dedupe(fetched, status)
    rows, keep = [], []
    used = {r["job_id"] for r in status}
    on = core.today()
    for j in fresh:
        ev = fit.evaluate(j, profile, on, declined)
        if ev["verdict"] == "off_target":
            continue
        jid = core.job_id(j["url"])
        if jid in used:  # two different links with one id would share a job folder: never
            print(f"skip {j['url']}: job id {jid} is already used by another job", file=sys.stderr)
            continue
        used.add(jid)
        rows.append(dict(job_id=jid, company=j["company"], role=j["title"], location=j["location"], url=j["url"],
                         source=j["source"], posted=j.get("posted", ""), fit=ev["fit"], verdict=ev["verdict"],
                         reasons="; ".join(ev["reasons"]), flags="; ".join(ev["flags"])))
        if ev["verdict"] == "shortlist":
            keep.append((jid, j, ev))
    rows.sort(key=lambda r: (r["verdict"] != "shortlist", -r["fit"]))
    with open(os.path.join(cdir, "shortlist.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=SHORTLIST_FIELDS)
        w.writeheader(); w.writerows(rows)
    if not dry_run:
        for jid, j, ev in keep:
            jdir = os.path.join(cdir, "jobs", jid)
            os.makedirs(jdir, exist_ok=True)
            if j.get("text"):
                with open(os.path.join(jdir, "jd.txt"), "w", encoding="utf-8") as f:
                    f.write(f"{j['title']}\n{j['company']} | {j['location']}\n{j['url']}\n\n{j['text']}\n")
            status.append(dict(job_id=jid, company=j["company"], role=j["title"], location=j["location"], url=j["url"],
                               source=j["source"], posted=j.get("posted", ""), found_on=on, fit=ev["fit"],
                               flags="; ".join(ev["flags"]), status="shortlisted", status_on=on, attempts="0"))
        core.write_status(client_id, status, base)
    return dict(fetched=len(fetched), duplicates=len(dups), on_target=len(rows), shortlisted=len(keep),
                blocked=sum(r["verdict"] == "blocked" for r in rows), rows=rows)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("client_id")
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--boards", help="comma list overriding the profile, e.g. greenhouse:intercom")
    ap.add_argument("--linkedin", action="store_true", help="also query the LinkedIn public guest search")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    res = run(a.client_id, a.days, a.boards.split(",") if a.boards else None, a.linkedin, a.dry_run)
    print(f"{res['fetched']} fetched, {res['duplicates']} duplicates (tracked or repeated), {res['on_target']} on target, "
          f"{res['shortlisted']} shortlisted, {res['blocked']} blocked -> clients/{a.client_id}/shortlist.csv")
    for r in res["rows"][:25]:
        why = r["reasons"] or r["flags"] or "ok"
        print(f"  {r['verdict']:9} {r['fit']:3}  {r['company'][:22]:22} | {r['role'][:48]:48} | {why[:70]}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
