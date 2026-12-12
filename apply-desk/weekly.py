"""Per-client weekly summary as Markdown + HTML, using the platform's weekly summary fields
(customer-services.mjs weeklySummary: shortlisted, approved, submitted, replies, interviews, offers, atsAverage, nextSteps)
plus Apply Desk numbers (approved and waiting, average resume score, needs human). atsAverage is the average ATS Hound
score of the CVs tailored that week, shown as "N out of 100" like the website's weekly email.

  python weekly.py [client-id ...] [--week YYYY-MM-DD]
Writes clients/<id>/weekly/<weekStart>.md and .html.
"""
import argparse
import datetime as dt
import html
import os
import sys

from applydesk import core, gate


def week_bounds(day):
    d = dt.date.fromisoformat(day)
    start = d - dt.timedelta(days=d.weekday())
    return start.isoformat(), (start + dt.timedelta(days=7)).isoformat()


def summary(client_id, day=None, base=None):
    start, end = week_bounds(day or core.today())
    rows = core.read_status(client_id, base)
    matches = gate.load_approvals(client_id, base)
    inweek = lambda v: bool(v) and start <= v[:10] < end
    built = [r for r in rows if inweek(r["tailored_on"]) and r["audit_score"]]
    avg = lambda xs: round(sum(xs) / len(xs)) if xs else None
    ready, _ = gate.approved(rows, matches)
    s = dict(
        weekStart=start, weekEnd=end,
        shortlisted=sum(inweek(r["found_on"]) for r in rows),
        approved=sum(m.get("decision") == "approved" and inweek(m.get("decidedAt") or "") for m in matches),
        submitted=sum(inweek(r["submitted_at"]) for r in rows),
        replies=sum(r["status"] in ("interview", "offer", "rejected") and inweek(r["status_on"]) for r in rows),
        interviews=sum(r["status"] == "interview" and inweek(r["status_on"]) for r in rows),
        offers=sum(r["status"] == "offer" and inweek(r["status_on"]) for r in rows),
        atsAverage=avg([int(r["ats_score"]) for r in built if r["ats_score"]]),
        averageScore=avg([int(r["audit_score"]) for r in built]),
        approvedWaiting=len(ready),
        needsHuman=sum(r["status"] == "needs_human" for r in rows),
    )
    steps = []
    pending = sum(m.get("decision") == "pending" for m in matches)
    if pending:
        steps.append(f"Review {pending} suggested job{'s' if pending != 1 else ''} in your dashboard.")
    if s["approvedWaiting"]:
        steps.append(f"We will apply to {s['approvedWaiting']} approved job{'s' if s['approvedWaiting'] != 1 else ''} next.")
    if s["needsHuman"]:
        steps.append(f"{s['needsHuman']} CV{'s' if s['needsHuman'] != 1 else ''} need a team review before they can go out.")
    s["nextSteps"] = steps or ["No action needed from you this week."]
    return s


ROWS = [("Jobs shortlisted", "shortlisted"), ("Jobs you approved", "approved"), ("Applications submitted", "submitted"),
        ("Employer replies", "replies"), ("Interviews", "interviews"), ("Offers", "offers"),
        ("Approved, waiting to apply", "approvedWaiting"), ("Average ATS score", "atsAverage"),
        ("Average CV quality score", "averageScore")]


# The website's own wording (customer-services.mjs weekly email): the ATS score is ATS Hound's check of each tailored CV.
NOTE = ("The ATS score is our applicant tracking system (ATS) check of each tailored CV, out of 100. "
        "It is a guide, not a prediction. We cannot promise interviews or offers.")


def fmt(key, v):
    if key in ("atsAverage", "averageScore"):
        return "No new tailored CVs" if v is None else (f"{v} out of 100" if key == "atsAverage" else f"{v}/100")
    return str(v)


def write(client_id, s, base=None):
    profile = core.read_profile(client_id, base)
    out = os.path.join(core.client_dir(client_id, base), "weekly")
    os.makedirs(out, exist_ok=True)
    md = [f"# Weekly summary: {profile['name']}", f"{s['weekStart']} to {s['weekEnd']}", "",
          "| | |", "|---|---|"] + [f"| {label} | {fmt(k, s[k])} |" for label, k in ROWS] + \
         ["", "## Next steps"] + [f"- {x}" for x in s["nextSteps"]] + \
         ["", NOTE]
    e = html.escape
    page = (f'<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><title>Weekly summary | GradHarbour</title></head>'
            f'<body><main><h1>Your weekly summary</h1><p>{e(profile["name"])} · {e(s["weekStart"])} to {e(s["weekEnd"])}</p>'
            f'<table><tbody>' + "".join(f'<tr><th scope="row">{e(label)}</th><td>{e(fmt(k, s[k]))}</td></tr>' for label, k in ROWS)
            + '</tbody></table><h2>Next steps</h2><ul>' + "".join(f"<li>{e(x)}</li>" for x in s["nextSteps"])
            + f"</ul><p>{e(NOTE)}</p></main></body></html>")
    paths = []
    for ext, body in (("md", "\n".join(md) + "\n"), ("html", page)):
        p = os.path.join(out, f"{s['weekStart']}.{ext}")
        with open(p, "w", encoding="utf-8") as f:
            f.write(body)
        paths.append(p)
    return paths


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("clients", nargs="*")
    ap.add_argument("--week", help="any date in the week (default today)")
    a = ap.parse_args()
    for cid in a.clients or core.list_clients():
        s = summary(cid, a.week)
        print(cid, {k: s[k] for _, k in ROWS}, "->", write(cid, s)[0])
