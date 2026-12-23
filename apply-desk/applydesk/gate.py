"""Team approval gate. Nothing reaches the apply step unless a named team member approved it in the GradHarbour platform.
The client approves nothing (Deepak, 23 Dec 2026): the team decides on every role and every CV.

approvals.json is written by push/sync.py and apply.py from the platform's context for one person
(GET /api/agent/people/<id>, see push/AGENT-LINK.md):
  {"candidateId", "email", "syncedAt", "matches": [{id, company, role, url, decision, decidedAt, withdrawnAt, closedAt,
   reviewCvId, reviewCvFilename, reviewCvSha256, reviewCvAtsScore, applicationRecorded, ...}]}
The platform binds approval to one tailored CV version (a new CV upload resets the decision to pending), so a role
is ready only when the approved version's SHA-256 is the SHA-256 of our CV file, and only while approvals.json is
less than an hour old.
"""
import datetime as dt
import json
import os

from .core import client_dir, now_iso, read_profile, url_key

MAX_AGE = 3600  # seconds approvals.json counts as current


def approvals_path(client_id, base=None):
    return os.path.join(client_dir(client_id, base), "approvals.json")


def save_approvals(client_id, ctx, base=None):
    """Write approvals.json from the platform context of this client's person."""
    p = approvals_path(client_id, base)
    doc = {"candidateId": ctx["person"]["candidateId"], "email": ctx["person"]["email"], "syncedAt": now_iso(),
           "matches": ctx.get("matches") or []}
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
    os.replace(p + ".tmp", p)
    return p


def load_approvals(client_id, base=None):
    """The platform matches, each with the file's syncedAt. Refuses a file that names another person."""
    p = approvals_path(client_id, base)
    if not os.path.exists(p):
        return []
    with open(p, encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, list):  # an old export without syncedAt: never current
        data = {"matches": data}
    owner = data.get("candidateId")
    if owner is not None and owner != read_profile(client_id, base).get("platform_candidate_id"):
        raise SystemExit(f"{p} belongs to another person ({owner}): delete it and run push/sync.py {client_id}")
    return [dict(m, syncedAt=data.get("syncedAt")) for m in data.get("matches", [])]


def _age(stamp):
    try:
        return (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))).total_seconds()
    except (AttributeError, TypeError, ValueError):
        return None


def check(row, matches):
    """Return (ok, reason, match). ok=True only for a tailored role the team approved with this exact CV."""
    key = url_key(row["url"])
    same = [m for m in matches if key and url_key(m.get("url")) == key]
    match = same[0] if same else None
    if row["status"] != "tailored":
        return False, f"status is {row['status']} (needs a passing tailored CV)", match
    if not match:
        return False, "not on the platform yet (push/sync.py, then the team decides on the Apply queue)", None
    if len(same) > 1:
        return False, f"the platform has {len(same)} matches for this job: ask the team to remove the extra one", match
    age = _age(match.get("syncedAt"))
    if age is None or not -300 < age <= MAX_AGE:
        return False, "approvals are not current (older than 1 hour): run apply.py list or push/sync.py", match
    if match.get("withdrawnAt"):
        return False, "the client stopped this application", match
    if match.get("closedAt"):
        return False, "the job was closed on the platform", match
    if match.get("decision") != "approved":
        return False, f"the team's decision is {match.get('decision') or 'pending'}", match
    if match.get("applicationRecorded"):
        return False, "platform already has an application for this job", match
    if not match.get("reviewCvId"):
        return False, "approved without a tailored CV version: sync the CV, then the team decides", match
    if not match.get("reviewCvSha256") or match["reviewCvSha256"] != row.get("cv_sha256"):
        return False, "the team approved another CV version: sync this CV, then the team decides", match
    return True, "approved", match


def approved(rows, matches):
    """Split status rows into (ready, blocked) lists of (row, reason, match)."""
    ready, blocked = [], []
    for r in rows:
        if r["status"] not in ("tailored", "needs_human", "shortlisted"):
            continue
        ok, why, m = check(r, matches)
        (ready if ok else blocked).append((r, why, m))
    return ready, blocked
