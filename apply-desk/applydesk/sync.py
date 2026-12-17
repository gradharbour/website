"""Sync one client with GradHarbour over the agent link (contract: docs/AGENT-LINK.md at the repo root; set-up and
routine: push/AGENT-LINK.md; command: push/sync.py).

Per client: profile.md must name the platform person (platform_candidate_id + email); the platform must answer for
that same person; nothing is sent for a person who withdrew or asked for deletion, and only outcomes and closed jobs
while the service is not on. Then: take only the leases the waiting records need, push matches, CVs (with their ATS
Hound report), applications (past ones too), statuses, employer emails (emails.csv), closed jobs and service
deliverables in that order, mark status.csv `synced` (and emails.csv, sync/deliverables.json) only from created /
updated / duplicate results, release the leases, save approvals.json from the platform and log the run to
clients/<id>/sync/<UTC time>.json (never the key).

Past applications (status.csv `past` = yes; contract data rule 9): an application sent before the person joined goes up
as `application` with `past: true`, its CV first when the row has one, and carries its outcome and that outcome's date,
so no separate status record follows it. New work needs a live paid service (data rule 8): when the platform says the
person has none, that work is held back with the platform's reason and outcomes still go up.

Who sees what (docs/AGENT-LINK.md rule 9): the person reads a match's notes, so Apply Desk sends none; its fit and
flags go in `fit`, for the team only, like the ATS breakdown, the cover-letter flag and the reason a job closed. The
person sees the CV, its ATS score, the advert keywords it lacks and the service scores.
"""
import contextlib
import datetime as dt
import hashlib
import json
import os
import re
import time
import urllib.parse

from . import core, gate, guard, link

KINDS = ("match", "cv", "application", "status", "email", "close", "deliverable")  # push order
ROW_KINDS = ("match", "cv", "application", "status", "close")  # records about one job (a status.csv row); an email is
# an emails.csv row about one job; a deliverable is about the client
STAGE = {"match": "find", "cv": "tailor", "application": "apply", "status": "track", "email": "track", "close": "track",
         "deliverable": "tailor", "docx": "tailor", "cover": "tailor"}
# status.csv `synced` marks, in order: the record kinds, "docx" (the Word copy of the CV, sent right after the PDF:
# founder rule, 15 Dec 2026, application forms get the tailored .docx) and "cover" (the cover letter's text, sent with
# that CV so the apply step can put it in the form). Neither is a sync record kind.
MARKS = ("match", "cv", "docx", "cover", "application", "status", "email", "close", "deliverable")
COVER_MAX = 6000  # characters of cover letter text the platform keeps (server/agents.mjs AGENT_COVER_MAX)
NEEDS = {"cv": "match", "application": "match", "status": "application", "email": "application",
         "close": "match"}  # sent only after the platform took this
PLATFORM_STATUS = {"applied": "submitted"}  # Apply Desk's word -> the platform's
EMAIL_CATEGORIES = ("received", "assessment", "interview", "offer", "rejection", "info")
SERVICE_GAP = re.compile(r"no live paid service", re.I)  # the platform's 409 when no paid service covers the work
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
OUTCOMES = ("interview", "offer", "rejected", "withdrawn")
APPLIED = ("applied",) + OUTCOMES
WITH_MATCH = ("shortlisted", "tailored", "needs_human") + APPLIED
ACCEPTED = ("created", "updated", "duplicate")
NEEDS_PERSON = ("captcha", "sign-in", "account", "code", "unreadable")  # the platform's needsPerson reasons (server/agents.mjs)
CLIENT_ID = re.compile(r"[a-z0-9][a-z0-9-]{1,40}")
JOB_ID = re.compile(r"[0-9a-f]{10}")
SHA256 = re.compile(r"[0-9a-f]{64}")
LOCK_STALE = 3600  # seconds after which a sync.lock left by a crashed run is ignored
MISSING_SENT = 20  # advert keywords the CV lacks, sent with a CV (the platform keeps the first 20 distinct ones)
# Service deliverables (clients/<id>/deliverables/<service>.json, written by linkedin.py), as the platform takes them.
SERVICES = ("cv", "linkedin", "cover-letter", "interview")
DELIVERABLE_STATES = ("not_started", "in_progress", "delivered")
DELIVERABLE_FIELDS = ("service", "status", "score", "scoreBefore", "detail", "note", "fileUrl")
PART_ID = re.compile(r"[a-z][a-z0-9_]{0,39}")


class Skip(Exception):
    """This client is not synced now; the message says why."""


def js_len(text):
    """Length as the platform counts it (UTF-16 code units)."""
    return len(text.encode("utf-16-le")) // 2


def js_cut(text, limit):
    """text, trimmed and cut to at most `limit` characters as the platform counts them."""
    text = (text or "").strip()[:limit]
    while js_len(text) > limit:
        text = text[:-1]
    return text.rstrip()


def record_key(candidate_id, kind, url, extra=""):
    """The contract's Apply Desk record key: sha256("v2|" + candidateId + "|" + kind + "|" + link key + extra)[:32],
    extra being "|<cv sha256>" for a CV and "|<status>" for a status. Re-runs land on the same keys."""
    return hashlib.sha256(f"v2|{candidate_id}|{kind}|{core.url_key(url)}{extra}".encode("utf-8")).hexdigest()[:32]


def deliverable_key(candidate_id, record):
    """The contract's key for a deliverable: sha256("v2|" + candidateId + "|deliverable|" + service + "|" + content)[:32],
    content being the SHA-256 of the record's JSON without its key (keys sorted, no spaces). A new score is a new key."""
    body = json.dumps({k: v for k, v in record.items() if k != "key"}, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False)
    content = hashlib.sha256(body.encode("utf-8")).hexdigest()
    return hashlib.sha256(f"v2|{candidate_id}|deliverable|{record['service']}|{content}".encode("utf-8")).hexdigest()[:32]


def marks(row):
    """{kind: record key} of the records the platform accepted for this row (status.csv `synced`)."""
    return dict(p.split("=", 1) for p in (row.get("synced") or "").split(";") if "=" in p)


def set_mark(row, kind, key):
    m = dict(marks(row), **{kind: key})
    row["synced"] = ";".join(f"{k}={m[k]}" for k in MARKS if k in m)


def _dublin_day(stamp):
    if not stamp or len(stamp) == 10:
        return stamp or None
    try:
        return dt.datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone(core.DUBLIN).date().isoformat()
    except ValueError:
        return None


def read_audit(jdir):
    """The job's audit.json (tailor.py build), or {} when there is none."""
    try:
        with open(os.path.join(jdir, "audit.json"), encoding="utf-8") as f:
            audit = json.load(f)
    except (OSError, ValueError):
        return {}
    return audit if isinstance(audit, dict) else {}


def cv_problem(cdir, row, past=False):
    """Why this row's CV must not go to the platform ('' when it may). It must be the scored PDF in this client's
    folder for this job, unchanged since tailor.py built it, with its ATS Hound score in audit.json at the floor or above.
    A past application's CV was already sent, so it goes up with its own score, whatever it is."""
    if not JOB_ID.fullmatch(row["job_id"]):
        return "the row's job id is not a job folder id"
    jdir = os.path.join(cdir, "jobs", row["job_id"])
    path = os.path.join(cdir, row["cv_file"])
    if not row["cv_file"] or not core.inside(path, jdir):
        return "the CV file is not in this client's folder for this job"
    if not os.path.isfile(path):
        return "the CV file is missing"
    if core.sha256(path) != row["cv_sha256"]:
        return "the CV file changed after it was scored (SHA-256 differs): rebuild it with tailor.py build"
    problem = link.pdf_problem(path)
    if problem:
        return problem
    score = int(row["ats_score"]) if row["ats_score"].isdigit() else -1
    if past and not 0 <= score <= 100:
        return "the CV has no ATS Hound score"
    if score < core.ATS_FLOOR and not past:
        return f"ATS Hound score {row['ats_score'] or 'missing'} is below {core.ATS_FLOOR}"
    audit = read_audit(jdir)
    if audit.get("sha256") != row["cv_sha256"] or (audit.get("ats_hound") or {}).get("overall") != score:
        return "audit.json does not hold this CV's ATS Hound score: rebuild it with tailor.py build"
    return ""


def _whole(value, top):
    return value if type(value) is int and 0 <= value <= top else None


def ats_report(audit):
    """The report sent with a CV (X-ATS-Report), from its audit.json as tailor.py build wrote it: ATS Hound's overall
    and breakdown, the job title it looked for, the degree check, the CV audit's score and verdict, the page count, the
    number of humanise findings, and the advert's skill keywords the CV lacks (technical first, then abilities, each
    most used in the advert first; ATS Hound's other frequent advert words are not keywords to act on). Fields
    audit.json lacks are left out. None for an audit.json without an ATS Hound score."""
    ats = audit.get("ats_hound") or {}
    if _whole(ats.get("overall"), 100) is None:
        return None
    rep, missing = {"overall": ats["overall"]}, []
    for name in ("technical", "abilities", "other"):
        part = ats.get(name)
        if not isinstance(part, dict):
            continue
        counts = {k: _whole(part.get(k), 100 if k == "pct" else 100000) for k in ("pct", "got", "total")}
        rep[name] = {k: v for k, v in counts.items() if v is not None}
        if name != "other":
            rows = [r for r in part.get("rows") or [] if isinstance(r, (list, tuple)) and len(r) == 3 and r[1] == 0]
            missing += [str(r[0]) for r in sorted(rows, key=lambda r: -r[2] if isinstance(r[2], int) else 0)]
    title, degree = ats.get("title"), ats.get("degree")
    if isinstance(title, dict):
        rep["title"] = {"detected": js_cut(title.get("detected"), 120) or None, "inCv": title.get("in_cv") is True}
    if isinstance(degree, dict):
        rep["degree"] = {"ok": degree.get("ok") is True, "note": js_cut(degree.get("note"), 200) or None}
    if _whole(audit.get("score"), 100) is not None:
        rep["audit"] = {"score": audit["score"], "verdict": js_cut(audit.get("verdict"), 40) or None}
    if _whole(audit.get("pages"), 50) is not None:
        rep["pages"] = audit["pages"]
    if isinstance(audit.get("humanize"), list):
        rep["humanize"] = min(len(audit["humanize"]), 1000)
    rep["missing"], seen = [], set()
    for term in (js_cut(t, 80) for t in missing):
        if term and term.lower() not in seen and len(rep["missing"]) < MISSING_SENT:
            seen.add(term.lower())
            rep["missing"].append(term)
    return rep


def fit_record(row):
    """Apply Desk's fit for the team, {score, verdict, flags}, from the row's fit score and flags (find_jobs.py).
    None when the row has no fit score."""
    if not re.fullmatch(r"\d{1,3}", row["fit"]) or int(row["fit"]) > 100:
        return None
    score = int(row["fit"])
    verdict = "Strong fit" if score >= 80 else "Good fit" if score >= 65 else "Fair fit" if score >= 50 else "Weak fit"
    return {"score": score, "verdict": verdict, "flags": [js_cut(f, 160) for f in row["flags"].split(";") if f.strip()][:10]}


def close_reason(notes):
    """Why the job closed: the note apply.py close added last (set_status adds each note after ' | ')."""
    return js_cut((notes or "").rsplit(" | ", 1)[-1], 200)


CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")  # characters the platform refuses in text (common.mjs field)


def _url_problem(url):
    """'' for a link the platform takes as a file link (https, no user or password, up to 2048 characters)."""
    try:
        p = urllib.parse.urlsplit(url.strip())
        ok = p.scheme == "https" and bool(p.hostname) and not p.username and not p.password
    except ValueError:
        ok = False
    return "" if ok and js_len(url.strip()) <= 2048 and not CONTROL.search(url) else "fileUrl must be an https link"


def deliverable_problem(rec):
    """Why the platform would refuse this deliverable ('' when it takes it): docs/AGENT-LINK.md 'Records' and
    customer-services.mjs saveDeliverable."""
    if not isinstance(rec, dict):
        return "not a JSON object"
    unknown = sorted(set(rec) - set(DELIVERABLE_FIELDS))
    if unknown:
        return "unknown fields: " + ", ".join(unknown)
    if rec.get("service") not in SERVICES:
        return "service must be one of " + ", ".join(SERVICES)
    if rec.get("status") not in DELIVERABLE_STATES:
        return "status must be one of " + ", ".join(DELIVERABLE_STATES)
    for name in ("score", "scoreBefore"):
        if rec.get(name) is not None and _whole(rec[name], 100) is None:
            return f"{name} must be a whole number from 0 to 100"
    note, url = rec.get("note"), rec.get("fileUrl")
    if note is not None and (not isinstance(note, str) or js_len(note.strip()) > 1000 or CONTROL.search(note)):
        return "note must be text of up to 1000 characters"
    if url is not None and (not isinstance(url, str) or (url.strip() and _url_problem(url))):
        return "fileUrl must be an https link"
    detail = rec.get("detail")
    if detail is not None:
        parts = detail.get("parts") if isinstance(detail, dict) and set(detail) == {"parts"} else None
        if not isinstance(parts, list) or not 1 <= len(parts) <= 20:
            return "detail must be {parts: [...]} with 1 to 20 parts"
        for p in parts:
            top = p.get("max") if isinstance(p, dict) else None
            if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not PART_ID.fullmatch(p["id"]) \
                    or _whole(top, 100) in (None, 0) \
                    or any(p.get(k) is not None and _whole(p[k], top) is None for k in ("before", "after")) \
                    or (p.get("label") is not None and (not isinstance(p["label"], str) or js_len(p["label"]) > 60)):
                return "each part needs an id, a label of up to 60 characters, a max from 1 to 100, and before and after from 0 to max"
    if len(json.dumps(rec).encode("utf-8")) > 8000:  # the platform reads a deliverable of up to 8192 bytes
        return "the record is over 8000 bytes"
    return ""


def deliverable_path(cdir, service):
    return os.path.join(cdir, "deliverables", service + ".json")


def save_deliverable(cdir, rec):
    """Write clients/<id>/deliverables/<service>.json (linkedin.py), after the platform's own checks."""
    why = deliverable_problem(rec)
    if why:
        raise ValueError(why)
    path = deliverable_path(cdir, rec["service"])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(rec, f, indent=1, ensure_ascii=False)
        f.write("\n")
    os.replace(path + ".tmp", path)
    return path


def read_deliverables(cdir):
    """[(service, record, problem)] for each clients/<id>/deliverables/<service>.json."""
    folder, out = os.path.join(cdir, "deliverables"), []
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if not name.endswith(".json"):
            continue
        try:
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                rec = json.load(f)
        except (OSError, ValueError):
            out.append((name[:-5], None, f"deliverables/{name} is not readable JSON"))
            continue
        why = deliverable_problem(rec)
        if not why and rec["service"] != name[:-5]:
            why = f"deliverables/{name} holds the {rec['service']} deliverable"
        out.append((name[:-5], rec, why))
    return out


def delivered_path(cdir):
    return os.path.join(cdir, "sync", "deliverables.json")


def load_delivered(cdir):
    """{service: record key} of the deliverables the platform took (sync/deliverables.json, written only by sync)."""
    try:
        with open(delivered_path(cdir), encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return {k: v for k, v in data.items() if isinstance(v, str)} if isinstance(data, dict) else {}


def save_delivered(cdir, delivered):
    path = delivered_path(cdir)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(delivered, f, indent=1, sort_keys=True)
    os.replace(path + ".tmp", path)


def _date_problem(value, name, low="2020-01-01"):
    """Why `value` is not a calendar date from `low` to today (Ireland) ('' when it is)."""
    try:
        ok = bool(DATE.fullmatch(value or "")) and dt.date.fromisoformat(value) and low <= value <= core.today()
    except ValueError:
        ok = False
    return "" if ok else f"{name} must be a date from {low} to today"


def past_problem(row, joined):
    """Why this past application cannot go up as it is ('' when it can): contract data rule 9. joined: the day the
    person joined (the context's joinedOn), or None when the platform does not say."""
    sent = _dublin_day(row["submitted_at"]) or ""
    why = _date_problem(sent, "submitted_at")
    if why:
        return why
    if joined and sent > joined:
        return (f"sent {sent}, after the day this person joined ({joined}): a past application must be older than the "
                "account, so send it as a normal application once they approve it")
    if row["status"] != "applied":
        why = _date_problem(row["status_on"], f"status_on (the date of the {row['status']} outcome)", sent)
    if not why and row["cv_file"] and not SHA256.fullmatch(row["cv_sha256"]):
        why = "the row has no CV SHA-256"
    return why


def email_problem(e):
    """Why this emails.csv row cannot go up ('' when it can)."""
    if e["category"] not in EMAIL_CATEGORIES:
        return "category must be one of " + ", ".join(EMAIL_CATEGORIES)
    why = _date_problem(e["received_on"], "received_on")
    if why:
        return why
    if not e["message_id"].strip():
        return "the email has no message_id"
    if any(CONTROL.search(e[k]) for k in ("sender", "subject", "message_id")):
        return "the sender, subject or message_id has control characters"
    return ""


def plan(client_id, profile, rows, ctx, base=None, delivered=None, emails=None):
    """(items, skips): what this client still owes the platform, in push order, and what is held back locally with
    the reason. An item is {job_id, kind, key, record, needs} with the sync record and the (kind, key) marks the row
    needs first; for a CV {job_id, kind, key, path, url, sha256, atsScore, report, needs}; an email item also has its
    emails.csv row; a deliverable item has its service (job_id is the service). delivered: {service: record key} the
    platform already took. emails: emails.csv rows."""
    cand, email = profile["platform_candidate_id"], profile["email"]
    cdir = core.client_dir(client_id, base)
    joined = (ctx.get("person") or {}).get("joinedOn")
    platform = {}
    for m in ctx.get("matches") or []:
        platform.setdefault(core.url_key(m.get("url")), m)
    items, skips = [], []
    for kind in ROW_KINDS:
        for r in rows:
            past = r["status"] in APPLIED and r["past"] == "yes"
            applied = marks(r).get("application") == record_key(cand, "application", r["url"])
            wanted = {"match": r["status"] in WITH_MATCH,
                      "cv": r["status"] == "tailored" or (past and bool(r["cv_file"])),
                      "application": r["status"] in APPLIED,
                      "status": r["status"] in OUTCOMES and (applied or not past),  # a past application carries its outcome
                      "close": r["status"] == "closed" and "match" in marks(r)}[kind]  # a job the platform never had needs no close
            key = record_key(cand, kind, r["url"], {"cv": "|" + r["cv_sha256"], "status": "|" + r["status"]}.get(kind, ""))
            if not wanted or marks(r).get(kind) == key:
                continue
            on_platform = platform.get(core.url_key(r["url"])) or {}
            needs = [(NEEDS[kind], record_key(cand, NEEDS[kind], r["url"]))] if kind in NEEDS else []
            item, why = {"job_id": r["job_id"], "kind": kind, "key": key, "needs": needs}, ""
            if not core.url_key(r["url"]).startswith("https://"):
                why = "the job link is not an https link"
            elif past and kind in ("match", "cv") and "application" not in marks(r) and (
                    past_problem(r, joined) or kind == "match" and r["cv_file"] and cv_problem(cdir, r, True)):
                # an old job whose application cannot go up yet: its match alone would ask the person to approve it
                why = "its past application is held back: " + (past_problem(r, joined) or cv_problem(cdir, r, True))
            elif kind == "cv":
                if on_platform.get("reviewCvSha256") == r["cv_sha256"]:
                    continue  # already there; a second upload would send the job back for approval
                why = cv_problem(cdir, r, past)
                if not why and on_platform.get("applicationRecorded"):
                    why = "the platform already has an application for this job (its CV is locked)"
                if not why and on_platform.get("closedAt"):
                    why = "the job was closed on the platform"
                item.update(path=os.path.realpath(os.path.join(cdir, r["cv_file"])), url=r["url"], sha256=r["cv_sha256"],
                            atsScore=int(r["ats_score"]) if r["ats_score"].isdigit() else None,
                            report=None if why else ats_report(read_audit(os.path.join(cdir, "jobs", r["job_id"]))))
            else:
                rec = {"key": key, "kind": kind, "candidateId": cand, "email": email, "url": r["url"]}
                if kind == "match":  # the person reads notes: Apply Desk's fit and flags go in `fit`, for the team
                    rec.update(company=js_cut(r["company"], 160), role=js_cut(r["role"], 160),
                               location=js_cut(r["location"] or "Not stated", 160), fit=fit_record(r))
                    if r["source"]:  # where the job was found (Greenhouse, Workday ...): the team's results by source
                        rec["source"] = js_cut(r["source"], 40)
                    if re.fullmatch(r"[1-5]", r.get("score") or ""):  # job engine v2: the number is for the team only,
                        rec["score"] = int(r["score"])                   # the one-line reason is what the customer reads
                        if (r.get("score_reason") or "").strip():
                            rec["reason"] = js_cut(r["score_reason"].strip(), 200)
                    if r["needs_person"] in NEEDS_PERSON:  # why an agent cannot finish applying; never `route`: the website
                        rec["needsPerson"] = r["needs_person"]  # decides the job-board route from the link's host
                elif kind == "application" and past:
                    why = past_problem(r, joined)
                    status = PLATFORM_STATUS.get(r["status"], r["status"])
                    sent = " via " + r["source"] if r["source"] else ""
                    rec.update(past=True, submittedOn=_dublin_day(r["submitted_at"]), status=status,
                               statusOn=r["status_on"] if status != "submitted" else None,
                               cvSha256=r["cv_sha256"] if r["cv_file"] else None,
                               notes=js_cut(f"Sent{sent} before joining GradHarbour."
                                            + (" Confirmation: " + r["confirmation"] if r["confirmation"] else ""), 1000),
                               evidenceUrl=r["evidence_url"] if r["evidence_url"].startswith("https://") else None,
                               coverLetter=True if r["cover_file"] else None)  # left out: not recorded
                    if r["cv_file"] and on_platform.get("reviewCvSha256") != r["cv_sha256"]:
                        needs.append(("cv", record_key(cand, "cv", r["url"], "|" + r["cv_sha256"])))
                    if r["status"] in OUTCOMES:  # once taken, the outcome needs no status record of its own
                        item["carries"] = record_key(cand, "status", r["url"], "|" + r["status"])
                elif kind == "application":
                    if not SHA256.fullmatch(r["cv_sha256"]):
                        why = "the row has no CV SHA-256"
                    rec.update(cvSha256=r["cv_sha256"], submittedOn=_dublin_day(r["submitted_at"]),
                               notes=js_cut("Applied on the employer portal. Confirmation: " + r["confirmation"], 1000),
                               evidenceUrl=r["evidence_url"] if r["evidence_url"].startswith("https://") else None,
                               followUpOn=r["follow_up_on"], coverLetter=bool(r["cover_file"]))
                elif kind == "status":
                    rec["status"] = r["status"]
                else:
                    rec["reason"] = close_reason(r["notes"])
                item["record"] = {k: v for k, v in rec.items() if v not in (None, "")}
            if why:
                skips.append({"job_id": r["job_id"], "kind": kind, "reason": why})
            else:
                items.append(item)
    items += _plan_docx(cand, cdir, rows, platform, skips)
    items += _plan_cover(cand, cdir, rows, platform, skips)
    by_id = {r["job_id"]: r for r in rows}
    for e in emails or []:
        r = by_id.get(e["job_id"])
        if r is None:
            skips.append({"job_id": e["job_id"], "kind": "email", "reason": "emails.csv names a job that is not in status.csv"})
            continue
        key = record_key(cand, "email", r["url"], "|" + e["message_id"].strip())
        if e["synced"] == key:
            continue
        why = "the job has no application" if r["status"] not in APPLIED else email_problem(e)
        if not why and not core.url_key(r["url"]).startswith("https://"):
            why = "the job link is not an https link"
        if why:
            skips.append({"job_id": e["job_id"], "kind": "email", "reason": why})
            continue
        rec = {"key": key, "kind": "email", "candidateId": cand, "email": email, "url": r["url"],
               "category": e["category"], "from": js_cut(e["sender"], 200), "subject": js_cut(e["subject"], 200),
               "receivedOn": e["received_on"]}
        items.append({"job_id": e["job_id"], "kind": "email", "key": key, "email_row": e,
                      "needs": [("application", record_key(cand, "application", r["url"]))],
                      "record": {k: v for k, v in rec.items() if v not in (None, "")}})
    for service, rec, why in read_deliverables(cdir):
        if why:
            skips.append({"job_id": service, "kind": "deliverable", "reason": why})
            continue
        record = dict(rec, kind="deliverable", candidateId=cand, email=email)
        key = deliverable_key(cand, record)
        if (delivered or {}).get(service) != key:
            items.append({"job_id": service, "kind": "deliverable", "key": key, "service": service,
                          "record": dict(record, key=key)})
    return items, skips


def _plan_docx(cand, cdir, rows, platform, skips):
    """The Word copy (tailor.py's .docx next to the PDF, same stem) of each tailored CV that goes, or went, to the platform
    and has no application yet. Its mark is keyed on both files, so a new PDF or a new .docx goes again. cvId: the
    platform's version when it already holds this PDF; a PDF sent in this run gives its id in push()."""
    items = []
    for r in rows:
        if r["status"] != "tailored" or not r["cv_file"].lower().endswith(".pdf") or cv_problem(cdir, r):
            continue  # no CV goes up for this row, so no Word copy either
        path = os.path.realpath(os.path.join(cdir, r["cv_file"][:-4] + ".docx"))
        on_platform = platform.get(core.url_key(r["url"])) or {}
        if not os.path.isfile(path) or on_platform.get("applicationRecorded") or on_platform.get("closedAt"):
            continue
        sha = core.sha256(path)
        key = record_key(cand, "docx", r["url"], f"|{r['cv_sha256']}|{sha}")
        if marks(r).get("docx") == key:
            continue
        why = link.docx_problem(path)
        if why:
            skips.append({"job_id": r["job_id"], "kind": "docx", "reason": why})
            continue
        items.append({"job_id": r["job_id"], "kind": "docx", "key": key, "path": path, "url": r["url"], "sha256": sha,
                      "cvId": on_platform.get("reviewCvId") if on_platform.get("reviewCvSha256") == r["cv_sha256"] else None})
    return items


def cover_text(path):
    """The plain text of a cover letter (cover.md as the cover-letter-writer wrote it): no headings marks, emphasis or
    link syntax, paragraphs kept. '' when the file cannot be read."""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return ""
    text = CONTROL.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"(?<!\w)(\*\*|__|\*|_)(\S(?:.*?\S)?)\1(?!\w)", r"\2", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _plan_cover(cand, cdir, rows, platform, skips):
    """The cover letter (jobs/<job_id>/cover.md, written when the form asks for one) of each tailored CV that goes, or went,
    to the platform and has no application yet: its text goes to that CV version, so the cloud apply and the apply pack
    can put it in the form. Keyed on the CV and the letter, so a new letter goes again."""
    items = []
    for r in rows:
        if r["status"] != "tailored" or not r["cover_file"] or cv_problem(cdir, r):
            continue
        on_platform = platform.get(core.url_key(r["url"])) or {}
        if on_platform.get("applicationRecorded") or on_platform.get("closedAt"):
            continue
        text = cover_text(os.path.join(cdir, "jobs", r["job_id"], "cover.md"))
        sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
        key = record_key(cand, "cover", r["url"], f"|{r['cv_sha256']}|{sha}")
        if marks(r).get("cover") == key:
            continue
        why = "" if text else "the cover letter text (cover.md) is missing or empty"
        if not why and js_len(text) > COVER_MAX:
            why = f"the cover letter is over {COVER_MAX} characters"
        if why:
            skips.append({"job_id": r["job_id"], "kind": "cover", "reason": why})
            continue
        items.append({"job_id": r["job_id"], "kind": "cover", "key": key, "url": r["url"], "text": text, "sha256": sha,
                      "cvId": on_platform.get("reviewCvId") if on_platform.get("reviewCvSha256") == r["cv_sha256"] else None})
    return items


def _logged(item, cdir):
    if item["kind"] == "cover":
        return {"job_id": item["job_id"], "kind": "cover", "key": item["key"], "url": item["url"], "sha256": item["sha256"],
                "chars": js_len(item["text"])}
    if item["kind"] == "docx":
        return {"job_id": item["job_id"], "kind": "docx", "key": item["key"], "url": item["url"],
                "file": os.path.relpath(item["path"], cdir).replace("\\", "/"), "sha256": item["sha256"]}
    if item["kind"] == "cv":
        return {"job_id": item["job_id"], "kind": "cv", "key": item["key"], "url": item["url"],
                "file": os.path.relpath(item["path"], cdir).replace("\\", "/"), "sha256": item["sha256"],
                "atsScore": item["atsScore"], "report": item.get("report")}
    return dict(item["record"], job_id=item["job_id"])


def _shown(r):
    """One dry-run line for a logged record."""
    if r["kind"] == "deliverable":
        scores = "" if r.get("score") is None else f" score {r['score']}" + (
            "" if r.get("scoreBefore") is None else f" (before {r['scoreBefore']})")
        return f"  deliverable {r['service']}: {r['status']}{scores}"
    extra = f"  {r['file']} ATS {r['atsScore']}" if r["kind"] == "cv" else f"  {r['file']}" if r["kind"] == "docx" else ""
    if r["kind"] == "cover":
        extra = f"  cover letter, {r['chars']} characters"
    if r.get("past"):
        extra = f"  past: sent {r['submittedOn']}, {r['status']}" + (f" on {r['statusOn']}" if r.get("statusOn") else "")
    elif r["kind"] == "email":
        extra = f"  {r['category']} on {r['receivedOn']}"
    return f"  {r['kind']:11} {r['job_id']}  {r['url']}" + extra


def _result(run, row, item, res, delivered):
    if res.get("state") == "rejected" and res.get("status") == 409 and SERVICE_GAP.search(res.get("error") or ""):
        # no live paid service covers this work (contract data rule 8): held back until one is given or renewed
        run["skips"].append({"job_id": item["job_id"], "kind": item["kind"], "reason": res["error"]})
        return
    entry = {"job_id": item["job_id"], "kind": item["kind"], "key": item["key"], "state": res.get("state")}
    entry.update({f: res[f] for f in ("id", "status", "error") if res.get(f) is not None})
    run["results"].append(entry)
    if res.get("state") in ACCEPTED:
        if item["kind"] == "deliverable":
            delivered[item["service"]] = item["key"]
        elif item["kind"] == "email":
            item["email_row"]["synced"] = item["key"]
        else:
            set_mark(row, item["kind"], item["key"])
            if item.get("carries") and res.get("state") == "created":
                set_mark(row, "status", item["carries"])  # the past application went in with its outcome


def push(lk, cand, email, items, rows, run, delivered=None):
    """Send items kind by kind (matches, CVs, applications, statuses, employer emails, closed jobs, deliverables). A
    record whose match (for a status or an email, whose application; for a past application with a CV, also that CV)
    the platform has not taken waits for the next run. delivered ({service: key}) gets the deliverables the platform
    took."""
    by_id = {r["job_id"]: r for r in rows}
    delivered = {} if delivered is None else delivered
    for kind in KINDS:
        todo = []
        for it in (i for i in items if i["kind"] == kind):
            row = by_id[it["job_id"]] if kind != "deliverable" else None
            waiting = [need for need, key in it.get("needs") or [] if marks(row).get(need) != key]
            if waiting:
                run["skips"].append({"job_id": it["job_id"], "kind": kind, "reason": f"waits for its {waiting[0]}"})
            else:
                todo.append(it)
        if kind == "cv":
            cv_ids = {}
            for it in todo:
                try:
                    row = by_id[it["job_id"]]
                    res = lk.put_cv(it["path"], it["key"], cand, email, it["url"], it["sha256"], it["atsScore"], it.get("report"),
                                    past=row["status"] in APPLIED and row["past"] == "yes")
                except ValueError as e:  # the file changed since it was checked, or its report does not fit
                    run["skips"].append({"job_id": it["job_id"], "kind": "cv", "reason": str(e)})
                    continue
                except link.LinkError as e:
                    if e.status is None:
                        raise
                    res = {"state": "rejected", "status": e.status, "error": e.error}
                _result(run, by_id[it["job_id"]], it, res, delivered)
                if res.get("state") in ACCEPTED and res.get("id"):
                    cv_ids[it["job_id"]] = res["id"]
            _push_docx(lk, cand, email, [i for i in items if i["kind"] == "docx"], by_id, cv_ids, run)
            _push_cover(lk, cand, email, [i for i in items if i["kind"] == "cover"], by_id, cv_ids, run)
        elif todo:
            if any(it["record"]["candidateId"] != cand or it["record"]["email"] != email for it in todo):
                raise Skip("a record names another person")  # plan() builds them from this client only
            try:
                results = lk.sync([it["record"] for it in todo])
            except link.LinkError as e:
                for it, res in zip(todo, getattr(e, "partial", [])):
                    _result(run, by_id.get(it["job_id"]), it, res, delivered)
                raise
            for it, res in zip(todo, results):
                _result(run, by_id.get(it["job_id"]), it, res, delivered)


def _push_docx(lk, cand, email, items, by_id, cv_ids, run):
    """Each Word copy right after its PDF, to the CV version the PDF went up as (in this run, or one the platform holds)."""
    for it in items:
        cv_id = cv_ids.get(it["job_id"]) or it.get("cvId")
        if not cv_id:
            run["skips"].append({"job_id": it["job_id"], "kind": "docx", "reason": "waits for its cv"})
            continue
        try:
            res = lk.put_cv_docx(cv_id, it["path"], cand, email, it["sha256"])
        except ValueError as e:  # the file changed since it was checked
            run["skips"].append({"job_id": it["job_id"], "kind": "docx", "reason": str(e)})
            continue
        except link.LinkError as e:
            if e.status is None:
                raise
            res = {"state": "rejected", "status": e.status, "error": e.error}
        _result(run, by_id[it["job_id"]], it, res, {})


def _push_cover(lk, cand, email, items, by_id, cv_ids, run):
    """Each cover letter's text right after its CV, to the CV version the PDF went up as (in this run, or one the platform holds)."""
    for it in items:
        cv_id = cv_ids.get(it["job_id"]) or it.get("cvId")
        if not cv_id:
            run["skips"].append({"job_id": it["job_id"], "kind": "cover", "reason": "waits for its cv"})
            continue
        try:
            res = lk.put_cover_letter(cv_id, it["text"], cand, email)
        except link.LinkError as e:
            if e.status is None:
                raise
            res = {"state": "rejected", "status": e.status, "error": e.error}
        _result(run, by_id[it["job_id"]], it, res, {})


def save_marks(client_id, rows, base=None):
    """Write the `synced` markers into status.csv, keeping any other change made to it since it was read."""
    new = {r["job_id"]: r["synced"] for r in rows}
    current = core.read_status(client_id, base)
    changed = [r for r in current if r["job_id"] in new and r["synced"] != new[r["job_id"]]]
    for r in changed:
        r["synced"] = new[r["job_id"]]
    if changed:
        core.write_status(client_id, current, base)


def save_email_marks(client_id, emails, base=None):
    """Write the `synced` markers into emails.csv, keeping any other change made to it since it was read."""
    new = {(e["job_id"], e["message_id"]): e["synced"] for e in emails}
    current = core.read_emails(client_id, base)
    changed = [e for e in current if new.get((e["job_id"], e["message_id"]), e["synced"]) != e["synced"]]
    for e in changed:
        e["synced"] = new[(e["job_id"], e["message_id"])]
    if changed:
        core.write_emails(client_id, current, base)


def services_text(services):
    """The person's live paid services as the context or roster gives them, in a few words."""
    if services is None:
        return "not given by the platform"
    if not services:
        return "none live"
    return "; ".join(f"{s.get('label') or s.get('service')} to {s.get('expiresOn')} ({s.get('daysLeft')} days left)"
                     for s in services)


@contextlib.contextmanager
def client_lock(cdir):
    """One sync per client folder at a time on this computer (clients/<id>/sync.lock)."""
    path = os.path.join(cdir, "sync.lock")
    with contextlib.suppress(OSError):
        if time.time() - os.path.getmtime(path) > LOCK_STALE:
            os.remove(path)  # left behind by a run that crashed
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise Skip(f"another sync for this client is running ({path}); if none is, delete that file") from None
    with os.fdopen(fd, "w") as f:
        f.write(f"pid {os.getpid()} since {core.now_iso()}\n")
    try:
        yield
    finally:
        with contextlib.suppress(OSError):
            os.remove(path)


def _age(path):
    """Seconds since this folder or anything directly in it last changed."""
    try:
        times = [os.path.getmtime(path)] + [os.path.getmtime(os.path.join(path, n)) for n in os.listdir(path)]
    except OSError:
        return 0
    return time.time() - max(times)


def same_person(client_id, cand, email, base=None):
    """Other client folders that name the same platform person (candidate id or email)."""
    out = []
    for other in core.list_clients(base):
        if other != client_id and other.startswith(core.WORKER_PREFIX) and _age(core.client_dir(other, base)) > core.STALE_SECONDS:
            continue  # a worker folder a dead run left behind: autopilot.py sweep deletes it; it names nobody now
        try:
            p = core.read_profile(other, base) if other != client_id else {}
        except (OSError, ValueError):
            continue
        if p and (p.get("platform_candidate_id") == cand or (p.get("email") or "").lower() == email.lower()):
            out.append(other)
    return out


def write_log(client_id, run, base=None):
    folder = os.path.join(core.client_dir(client_id, base), "sync")
    os.makedirs(folder, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    path, n = os.path.join(folder, stamp + ".json"), 1
    while os.path.exists(path):
        n += 1
        path = os.path.join(folder, f"{stamp}-{n}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(run, f, indent=1, ensure_ascii=False)
    return path


def _sync(lk, client_id, base, dry_run, run, out):
    if not CLIENT_ID.fullmatch(client_id):
        raise Skip("not a client id")
    cdir = core.client_dir(client_id, base)
    profile = core.read_profile(client_id, base)
    cand, email = profile.get("platform_candidate_id", ""), profile.get("email", "")
    run["candidateId"] = cand
    if not cand or not email:
        raise Skip("profile.md needs platform_candidate_id and email")
    if client_id.startswith("demo-") and not lk.local:
        raise Skip("fictional demo client: sync it only with a local test server")
    twins = same_person(client_id, cand, email, base)
    if twins:
        raise Skip(f"{', '.join(twins)} name the same platform person: fix profile.md first")
    with client_lock(cdir):
        ctx = link.context(lk, cand, email)
        person = ctx["person"]
        mode = run["mode"] = person.get("mode")
        run["joinedOn"], run["services"] = person.get("joinedOn"), person.get("services")
        out(f"{client_id}: service {mode}, joined {run['joinedOn'] or '-'}, paid services: {services_text(run['services'])}")
        allowed = link.allowed_stages(mode)
        if not allowed:
            raise Skip(f"the person's service is {mode}: no work for them")
        rows = core.read_status(client_id, base)
        emails = core.read_emails(client_id, base)
        delivered = load_delivered(cdir)
        taken = dict(delivered)
        items, skips = plan(client_id, profile, rows, ctx, base, delivered, emails)
        run["skips"] += skips
        for it in [i for i in items if STAGE[i["kind"]] not in allowed]:
            items.remove(it)
            run["skips"].append({"job_id": it["job_id"], "kind": it["kind"],
                                 "reason": f"service is {mode}: only outcomes, employer emails and closed jobs are synced"})
        if run["services"] == []:  # data rule 8: new work needs a live paid service; outcomes still go up
            for it in [i for i in items if STAGE[i["kind"]] != "track"]:
                items.remove(it)
                run["skips"].append({"job_id": it["job_id"], "kind": it["kind"],
                                     "reason": "the person has no live paid service: new work waits until the team gives "
                                               "or renews one (Operations > the customer > Services)"})
        problems = guard.item_problems(cdir, cand, items)
        if problems:  # a cloud folder (it has a .candidate file): nothing leaves it for another customer, or from outside it
            raise Skip("guard: " + "; ".join(problems[:3]))
        run["records"] = [_logged(it, cdir) for it in items]
        if dry_run:
            out(f"{client_id} (dry run, service {mode}): would send {len(items)} records")
            for r in run["records"]:
                out(_shown(r))
            return
        held = run["leases"]
        try:
            for stage in [s for s in link.STAGES if any(STAGE[i["kind"]] == s for i in items)]:
                try:
                    lk.take_lease(cand, email, stage)
                    held.append(stage)
                except link.LinkError as e:
                    if e.status != 409:
                        raise
                    for it in [i for i in items if STAGE[i["kind"]] == stage]:
                        items.remove(it)
                        run["skips"].append({"job_id": it["job_id"], "kind": it["kind"], "reason": e.error})
            push(lk, cand, email, items, rows, run, delivered)
        finally:
            for stage in held:
                try:
                    lk.release_lease(cand, email, stage)
                except link.LinkError as e:
                    run["errors"].append(f"release {stage} lease: {e}")
            save_marks(client_id, rows, base)
            save_email_marks(client_id, emails, base)
            if delivered != taken:
                save_delivered(cdir, delivered)
        if items:
            ctx = link.context(lk, cand, email)
        gate.save_approvals(client_id, ctx, base)


def sync_client(lk, client_id, base=None, dry_run=False, out=print):
    """Sync one client; returns the run report (also logged in clients/<id>/sync/ unless dry_run)."""
    run = {"client": client_id, "agent": lk.agent, "server": lk.url, "dryRun": dry_run, "startedAt": core.now_iso(),
           "records": [], "results": [], "skips": [], "leases": [], "errors": []}
    try:
        _sync(lk, client_id, base, dry_run, run, out)
    except (Skip, link.LinkError, OSError, ValueError) as e:
        run["errors"].append(str(e))
        run["status"] = getattr(e, "status", None)
    run["finishedAt"] = core.now_iso()
    states = [r["state"] for r in run["results"]]
    if not dry_run:
        out(f"{client_id}: {len(states)} sent ({states.count('created')} created, {states.count('updated')} updated, "
            f"{states.count('duplicate')} already there, {states.count('rejected')} rejected), {len(run['skips'])} held back")
    for r in run["results"]:
        if r["state"] not in ACCEPTED:
            out(f"  rejected {r['kind']} {r['job_id']}: {r.get('status', '')} {r.get('error', '')}")
    for s in run["skips"]:
        out(f"  held back {s['kind']} {s['job_id']}: {s['reason']}")
    for e in run["errors"]:
        out(f"  stopped: {e}")
    if not dry_run and os.path.isfile(os.path.join(core.client_dir(client_id, base), "profile.md")) \
            and CLIENT_ID.fullmatch(client_id):
        run["log"] = write_log(client_id, run, base)
    return run


def roster(lk, base=None, out=print):
    """People with the service on, their weekly numbers and local client folder, and who holds which lease."""
    data = lk.roster()
    local = {}
    for cid in core.list_clients(base):
        with contextlib.suppress(OSError, ValueError):
            local.setdefault(core.read_profile(cid, base).get("platform_candidate_id") or None, cid)
    people = data.get("people") or []
    out(f"Week from {data.get('weekStart')}: {len(people)} people with the application service on and a live paid service")
    for p in people:
        out(f"  {p.get('name') or '-'} <{p.get('email')}> {p.get('candidateId')} [{local.get(p.get('candidateId'), 'no client folder')}]: "
            f"applied {p.get('appliedThisWeek') or 0} this week, goal {p.get('weeklyGoal') or '-'}; "
            f"paid services: {services_text(p.get('services'))}")
    leases = data.get("leases") or []
    out(f"Leases held: {len(leases)}")
    for x in leases:
        out(f"  {x.get('candidateId')} [{local.get(x.get('candidateId'), '-')}] {x.get('stage')}: {x.get('agent')} until {x.get('expiresAt')}")
    on = {p.get("candidateId") for p in people}
    off = sorted(cid for c, cid in local.items() if c and c not in on and not cid.startswith("demo-"))
    if off:
        out("Client folders not on the roster (service off, no live paid service, or a wrong candidate id): " + ", ".join(off))
    return data
