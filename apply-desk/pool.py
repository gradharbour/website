"""The customer detail pool from the command line (see applydesk/pool.py and CLAUDE.md layer 3).

  python pool.py pull       <client-id>            # pool.json from the platform: confirmed facts + the team's project swaps
  python pool.py import-cv  <client-id>            # base_resume.md (the customer's CV text) -> unconfirmed pool items
  python pool.py migrate    <client-id>            # an old record.md -> unconfirmed pool items (one-off, per customer)
  python pool.py picks      <client-id> <job_id>   # what the picker chooses for one job, and why (reads pool.json + jd.txt)
  python pool.py push-picks <client-id>            # every job's picks.json to the platform, for the team's Detail pool tab

Imports never confirm anything: the team checks each item on the customer's Detail pool tab. The platform refuses a
repeat of an item it already holds, so running an import twice adds nothing.
"""
import argparse
import json
import os
import sys
import urllib.parse

from applydesk import core, link, pool

BATCH = 50


def _person(client_id, base=None):
    profile = core.read_profile(client_id, base)
    cid, email = profile.get("platform_candidate_id"), profile.get("email")
    if not cid or not email:
        sys.exit("profile.md needs platform_candidate_id and email")
    return cid, email


def _path(cid, rest):
    return "/api/agent/people/" + urllib.parse.quote(cid, safe="") + "/pool" + rest


def pull(lk, client_id, base=None):
    cid, email = _person(client_id, base)
    got = pool.fetch(lk, cid, email)
    if got is None:
        sys.exit("the platform has no detail pool route yet: nothing written")
    path = os.path.join(core.client_dir(client_id, base), "pool.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(got, f, indent=1)
    return path


def send_items(lk, client_id, items, source, base=None):
    """POST unconfirmed items in batches. Returns (added, skipped)."""
    cid, email = _person(client_id, base)
    bad = [(it.get("id"), p) for it in items for p in pool.check_item(it)]
    if bad:
        sys.exit("not sent, these items fail the pool check: " + "; ".join(f"{i}: {p}" for i, p in bad[:10]))
    added = skipped = 0
    roles = {it["id"] for it in items if it["kind"] == "role"}
    # A bullet goes in the same call as its role, so the platform can link them.
    groups, current = [], []
    for it in items:
        if it["kind"] != "bullet" and len(current) >= BATCH:
            groups.append(current)
            current = []
        current.append(it)
    if current:
        groups.append(current)
    for part in groups:
        got = lk._call("POST", _path(cid, "/import"), {"source": source, "items": [
            {k: it.get(k) for k in ("id", "kind", "data", "parentId", "order", "evidence")} for it in part
            if it["kind"] != "bullet" or it.get("parentId") in roles]}, headers={"X-Candidate-Email": email})
        added += int(got.get("added") or 0)
        skipped += int(got.get("skipped") or 0)
    return added, skipped


def show_picks(client_id, job_id, base=None):
    cdir = core.client_dir(client_id, base)
    pl = pool.load(cdir)
    if not pool.usable(pl):
        sys.exit("pool.json has no confirmed facts yet: run pool.py pull after the team confirms some")
    row = core.find_row(core.read_status(client_id, base), job_id)
    jd = open(os.path.join(cdir, "jobs", job_id, "jd.txt"), encoding="utf-8").read()
    return pool.pick_for_job(pl, jd, role=row["role"], job_url=row["url"])


SENT_KEYS = ("jobUrl", "role", "company", "family", "industries", "projects", "skills", "bullets", "reasons", "override")


def _trim(picks):
    out = {k: picks.get(k) for k in SENT_KEYS}
    out["projects"] = [{k: p.get(k) for k in ("id", "name", "reason")} for p in (out["projects"] or [])][:3]
    out["skills"] = [{k: s.get(k) for k in ("id", "name", "reason")} for s in (out["skills"] or [])][:12]
    out["bullets"] = [{k: b.get(k) for k in ("id", "roleId", "text", "reason")} for b in (out["bullets"] or [])][:16]
    out["reasons"] = list(out["reasons"] or [])[:8]
    out["industries"] = list(out["industries"] or [])[:8]
    out["override"] = bool(out["override"])
    return out


def push_picks(lk, client_id, base=None):
    """Send every job's picks.json (written by tailor.py prep). Returns how many were sent."""
    cid, email = _person(client_id, base)
    cdir = core.client_dir(client_id, base)
    picks = []
    for r in core.read_status(client_id, base):
        path = os.path.join(cdir, "jobs", r["job_id"], "picks.json")
        if os.path.exists(path):
            picks.append(_trim(json.load(open(path, encoding="utf-8"))))
    for i in range(0, len(picks), BATCH):
        lk._call("POST", _path(cid, "/picks"), {"picks": picks[i:i + BATCH]}, headers={"X-Candidate-Email": email})
    return len(picks)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["pull", "import-cv", "migrate", "picks", "push-picks"])
    ap.add_argument("client_id")
    ap.add_argument("job_id", nargs="?")
    ap.add_argument("--agent")
    a = ap.parse_args(argv)
    if a.step == "picks":
        print(json.dumps(show_picks(a.client_id, a.job_id or sys.exit("give the job_id")), indent=1))
        return 0
    lk = link.load(a.agent)
    cdir = core.client_dir(a.client_id)
    if a.step == "pull":
        print(pull(lk, a.client_id))
    elif a.step == "push-picks":
        print(f"{push_picks(lk, a.client_id)} job picks sent")
    else:
        name = "base_resume.md" if a.step == "import-cv" else "record.md"
        text = open(os.path.join(cdir, name), encoding="utf-8").read()
        items = pool.from_cv_text(text) if a.step == "import-cv" else pool.from_record(text)
        added, skipped = send_items(lk, a.client_id, items, "cv" if a.step == "import-cv" else "record")
        print(f"{added} items added as unconfirmed, {skipped} already in the pool. The team checks them on the Detail pool tab.")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
