"""The customer-folder guard: records about to be synced must belong to the customer whose id is in folder/.candidate, and
any file they name must lie inside that folder. `push/sync.py` runs it on the exact records it is about to send (cloud
folders only: the ones with a .candidate file); `autopilot.py guard` runs it from the command line."""
import os
import re

from . import core

CV_KEY = re.compile(r"cv|resume|path|file", re.I)   # any key that can name a file
WEB_LINK = re.compile(r"https?://", re.I)
OTHER_SCHEME = re.compile(r"[a-z][a-z0-9+.-]+:", re.I)


def own_id(folder):
    """The candidate id in folder/.candidate, '' when empty, None when there is no such file."""
    try:
        with open(os.path.join(folder, ".candidate"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return None


def guard(folder, records):
    """Problems (a list of strings) with these records for the customer whose id is in folder/.candidate: a record for
    another candidate id, or a CV path outside this folder. Empty list = fine."""
    own = own_id(folder)
    if own is None:
        return ["%s has no .candidate file: it is not a prepared customer folder" % folder]
    if not own:
        return [".candidate is empty"]
    problems = []

    def walk(obj, label):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == "candidateId" and v != own:
                    problems.append("%s: candidate id %s is not this folder's customer (%s)" % (label, v, own))
                elif isinstance(k, str) and CV_KEY.search(k) and isinstance(v, str) and v.strip():
                    if WEB_LINK.match(v):
                        continue  # an https link is not a file on this computer
                    path = v if os.path.isabs(v) else os.path.join(folder, v)
                    if OTHER_SCHEME.match(v) and "://" in v or not core.inside(path, folder):
                        problems.append("%s: %s %s is not a file inside this customer's folder" % (label, k, v))
                else:
                    walk(v, label)
        elif isinstance(obj, list):
            for item in obj:
                walk(item, label)
    for i, rec in enumerate(records):
        label = "record %d (%s)" % (i + 1, rec.get("key") if isinstance(rec, dict) else "?")
        if not isinstance(rec, dict) or rec.get("candidateId") != own:
            problems.append("%s: candidate id %s is not this folder's customer (%s)" % (label, rec.get("candidateId") if isinstance(rec, dict) else None, own))
        walk(rec, label)
    return problems


def folder_problems(folder):
    """The same check on what `push/sync.py` reads from the folder itself: profile.md's candidate id against .candidate,
    and every CV path in status.csv."""
    own = own_id(folder)
    if own is None:
        return ["%s has no .candidate file: it is not a prepared customer folder" % folder]
    base, name = os.path.split(os.path.abspath(folder))
    try:
        cand = core.read_profile(name, base).get("platform_candidate_id", "")
    except (OSError, ValueError) as e:
        return ["profile.md could not be read (%s)" % type(e).__name__]
    records = [{"key": "profile", "candidateId": cand}]
    records += [{"key": "status " + r["job_id"], "candidateId": cand, "cv_file": r["cv_file"], "cover_file": r["cover_file"]}
                for r in core.read_status(name, base)]
    return guard(folder, records)


def item_problems(folder, cand, items):
    """Problems with the items `push/sync.py` is about to send for `cand`: [] for a normal client folder (no .candidate
    file), otherwise `guard` on each record (a CV item is checked as its file path)."""
    if own_id(folder) is None:
        return []
    records = [it["record"] if "record" in it else {"key": it["key"], "candidateId": cand, "path": it.get("path", "")} for it in items]
    return guard(folder, records)
