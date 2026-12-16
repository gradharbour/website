"""Apply step helpers. The application itself is done by Claude in a visible Chrome tab on the employer's own
careers portal, following CLAUDE.md "Apply". This script never submits anything.

  python apply.py list    <client-id> [--agent NAME]           # approved roles ready to apply + why others wait
  python apply.py log     <client-id> <job_id> --confirmation "text on the thank-you page" [--evidence-url URL] [--notes ...]
  python apply.py done    <client-id> [--agent NAME]           # release the apply lease when nothing more is applied
  python apply.py outcome <client-id> <job_id> interview|offer|rejected|withdrawn [--notes ...]
  python apply.py close   <client-id> <job_id> --reason "closed on the portal"

list and log need the agent link (push/AGENT-LINK.md): without it nothing is ready. They take the person's apply
lease for an hour (no other agent applies for them meanwhile) and read the client's approvals from the platform
first. push/sync.py sends the logged applications and releases the lease; `done` releases it without syncing.
"""
import argparse
import datetime as dt
import re
import sys

from applydesk import core, gate, link

APPLY_LEASE = 3600  # seconds


def start(a, profile):
    """Take (or renew) the person's apply lease and save fresh approvals. Returns (link, lease); LinkError otherwise."""
    lk = link.load(a.agent)
    if a.client_id.startswith("demo-") and not lk.local:
        raise link.LinkError("fictional demo client: use it only with a local test server")
    cand, email = profile.get("platform_candidate_id"), profile.get("email")
    if not cand or not email:
        raise link.LinkError("profile.md needs platform_candidate_id and email")
    lease = lk.take_lease(cand, email, "apply", APPLY_LEASE)
    try:
        gate.save_approvals(a.client_id, link.context(lk, cand, email), a.base)
    except link.LinkError:
        release(lk, profile)  # no current approvals: do not keep the step from other agents
        raise
    return lk, lease


def form_file(cv_file):
    """The file to attach to an application form: the Word copy next to the PDF (audit item 66). ATS parsers read
    .docx best; a portal that takes PDF only gets the PDF."""
    return re.sub(r"\.pdf$", ".docx", cv_file or "", flags=re.I)


def cmd_list(a):
    profile = core.read_profile(a.client_id, a.base)
    try:
        lk, lease = start(a, profile)
        problem = ""
    except link.LinkError as e:
        lk, lease, problem = None, None, f"not ready: {e}"
    rows = core.read_status(a.client_id, a.base)
    ready, blocked = gate.approved(rows, gate.load_approvals(a.client_id, a.base))
    if problem:  # without a current answer from the platform nothing is ready
        ready, blocked = [], [(r, problem, m) for r, _, m in ready] + blocked
        print(problem)
    done_today = sum(r["status"] == "applied" and r["submitted_at"][:10] == core.today() for r in rows)
    cap = int(profile.get("daily_cap") or 5)
    print(f"{profile['name']}: {len(ready)} approved and ready, {done_today}/{cap} applied today. Answers: clients/{a.client_id}/answers.md")
    shown = ready[: max(0, cap - done_today)]
    for r, _, m in shown:
        print(f"  READY {r['job_id']}  {r['company']} | {r['role']}\n        portal: {r['url']}\n        cv: {r['cv_file']}  "
              f"form: {form_file(r['cv_file'])} (attach the .docx; PDF only where the portal refuses Word)  cover: {r['cover_file'] or '-'}")
    for r, why, _ in blocked:
        print(f"  wait  {r['job_id']}  {r['company']} | {r['role']}: {why}")
    if lk and not shown:  # nothing to apply to now: give the apply step back at once
        release(lk, profile)
    elif lk:
        print(f"Apply lease held until {lease['expiresAt']}. After applying: apply.py log, then push/sync.py {a.client_id}.")


def release(lk, profile):
    try:
        lk.release_lease(profile["platform_candidate_id"], profile["email"], "apply")
    except link.LinkError as e:
        print(f"could not release the apply lease: {e}")


def cmd_log(a):
    profile = core.read_profile(a.client_id, a.base)
    try:
        start(a, profile)
    except link.LinkError as e:
        sys.exit(f"refused: {e}")
    rows = core.read_status(a.client_id, a.base)
    row = core.find_row(rows, a.job_id)
    ok, why, match = gate.check(row, gate.load_approvals(a.client_id, a.base))
    if not ok:
        sys.exit(f"refused: {why}. Only approved roles can be logged as applied.")
    if core.sha256(core.client_dir(a.client_id, a.base) + "/" + row["cv_file"]) != row["cv_sha256"]:
        sys.exit("refused: the CV file changed after scoring. Rebuild and get it re-approved.")
    row.update(match_id=match["id"], cv_version_id=match.get("reviewCvId") or "",
               approved_on=(match.get("decidedAt") or "")[:10], submitted_at=core.now_iso(),
               confirmation=a.confirmation, evidence_url=a.evidence_url or "",
               follow_up_on=(dt.date.fromisoformat(core.today()) + dt.timedelta(days=7)).isoformat())
    core.set_status(row, "applied", a.notes or "")
    core.write_status(a.client_id, rows, a.base)
    print(f"logged {row['company']} | {row['role']} as applied; follow up {row['follow_up_on']}. "
          f"Send it with: python push/sync.py {a.client_id}")


def cmd_done(a):
    profile = core.read_profile(a.client_id, a.base)
    try:
        lk = link.load(a.agent)
    except link.LinkError as e:
        sys.exit(str(e))
    release(lk, profile)
    print("apply lease released")


def cmd_outcome(a):
    rows = core.read_status(a.client_id, a.base)
    row = core.find_row(rows, a.job_id)
    if row["status"] not in ("applied", "interview", "offer"):
        sys.exit(f"{a.job_id} is {row['status']}: outcomes apply only after an application")
    core.set_status(row, a.status, a.notes or "")
    core.write_status(a.client_id, rows, a.base)
    print(f"{row['company']} | {row['role']} -> {a.status}")


def cmd_close(a):
    rows = core.read_status(a.client_id, a.base)
    row = core.find_row(rows, a.job_id)
    if row["status"] in ("applied", "interview", "offer"):
        sys.exit("already applied: use outcome")
    core.set_status(row, "closed", a.reason)
    core.write_status(a.client_id, rows, a.base)
    print(f"closed {row['company']} | {row['role']}")


def parser():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("client_id")
    common.add_argument("--agent", help="agent name (%%USERPROFILE%%\\.gradharbour\\agents\\NAME.env)")
    common.add_argument("--base", help=argparse.SUPPRESS)  # tests: another clients folder
    p = sub.add_parser("list", parents=[common]); p.set_defaults(fn=cmd_list)
    p = sub.add_parser("log", parents=[common]); p.add_argument("job_id")
    p.add_argument("--confirmation", required=True); p.add_argument("--evidence-url"); p.add_argument("--notes")
    p.set_defaults(fn=cmd_log)
    p = sub.add_parser("done", parents=[common]); p.set_defaults(fn=cmd_done)
    p = sub.add_parser("outcome", parents=[common]); p.add_argument("job_id")
    p.add_argument("status", choices=["interview", "offer", "rejected", "withdrawn"]); p.add_argument("--notes")
    p.set_defaults(fn=cmd_outcome)
    p = sub.add_parser("close", parents=[common]); p.add_argument("job_id"); p.add_argument("--reason", required=True)
    p.set_defaults(fn=cmd_close)
    return ap


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    a = parser().parse_args()
    a.fn(a)
