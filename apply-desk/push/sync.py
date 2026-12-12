"""Sync clients with GradHarbour over the agent link (set-up and routine: push/AGENT-LINK.md).

  python push/sync.py <client-id> [<client-id> ...] [--dry-run] [--agent NAME]
  python push/sync.py --all [--dry-run] [--agent NAME]
  python push/sync.py --roster [--agent NAME]

Per client: matches (with Apply Desk's fit, for the team only), tailored CVs (PDF + ATS Hound score and report),
applications (past ones too: status.csv `past` = yes), outcomes, employer emails (emails.csv), closed jobs (close
records) and service deliverables (deliverables/<service>.json, such as linkedin.py's) go up in that order under the
person's leases; status.csv and emails.csv `synced` and sync/deliverables.json record what the platform took;
approvals.json comes back from the platform; the run is logged in clients/<id>/sync/. While the service is paused
only outcomes, employer emails and closed jobs go up; new work for a person with no live paid service is held back. --dry-run reads the platform but sends nothing and writes
nothing.
--roster lists the people with the service on, their paid services, weekly numbers and who holds which lease.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from applydesk import core, link, sync  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("clients", nargs="*")
    ap.add_argument("--all", action="store_true", help="every client folder (demo-* only with a local test server)")
    ap.add_argument("--roster", action="store_true", help="people, weekly numbers and leases; sends nothing")
    ap.add_argument("--dry-run", action="store_true", help="show what would be sent; no write calls, no file changes")
    ap.add_argument("--agent", help="use %%USERPROFILE%%\\.gradharbour\\agents\\NAME.env (or env GRADHARBOUR_AGENT)")
    ap.add_argument("--base", help=argparse.SUPPRESS)  # tests: another clients folder
    a = ap.parse_args(argv)
    if sum((bool(a.clients), a.all, a.roster)) != 1:
        ap.error("name client ids, or --all, or --roster")
    try:
        lk = link.load(a.agent)
    except link.LinkError as e:
        sys.exit(str(e))
    print(f"GradHarbour {lk.url} as {lk.agent or 'the default agent'} (key from {lk.source})")
    if a.roster:
        try:
            sync.roster(lk, a.base)
        except link.LinkError as e:
            sys.exit(str(e))
        return 0
    clients = a.clients
    if a.all:  # the fictional demo-* clients go only to a local test server
        clients = [c for c in core.list_clients(a.base) if lk.local or not c.startswith("demo-")]
    failed = 0
    for cid in clients:
        run = sync.sync_client(lk, cid, a.base, a.dry_run)
        failed += bool(run["errors"])
        if run.get("status") == 401:
            print("The platform refused the agent key: stopping.")
            break
    return 1 if failed else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
