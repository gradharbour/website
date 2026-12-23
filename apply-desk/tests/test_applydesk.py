import base64
import datetime as dt
import hashlib
import importlib.util
import json
import os
import re
import sys
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from applydesk import core, fit, gate, link, sync  # noqa: E402
import apply  # noqa: E402
import find_jobs  # noqa: E402
import linkedin  # noqa: E402
import tailor  # noqa: E402
import weekly  # noqa: E402

spec = importlib.util.spec_from_file_location("push_sync", os.path.join(ROOT, "push", "sync.py"))
push_sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(push_sync)

PROFILE = """client_id: t1
platform_candidate_id: cand-1
name: Test Person
email: t1@example.test
targets: recruiting coordinator; customer support specialist
locations: Dublin; Ireland
seniority: entry
max_years: 3
languages: English
skills: interview scheduling; excel
permission_type: {ptype}
permission_end: {end}
needs_sponsorship: {sponsor}
boards: greenhouse:example
min_fit: 40
"""
KEY = "gha_" + "k" * 43
PDF = (b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\n"
       b"startxref\n29\n%%EOF\n")  # the platform's own test PDF (check-agent-link.mjs)


def make_client(base, ptype="Stamp 1G", end="", sponsor="yes", rows=(), matches=None, synced=None):
    d = os.path.join(base, "t1")
    os.makedirs(os.path.join(d, "jobs"), exist_ok=True)
    open(os.path.join(d, "profile.md"), "w").write(PROFILE.format(ptype=ptype, end=end, sponsor=sponsor))
    core.write_status("t1", [dict(r) for r in rows], base)
    if matches is not None:
        json.dump({"candidateId": "cand-1", "email": "t1@example.test", "syncedAt": synced or core.now_iso(),
                   "matches": matches}, open(os.path.join(d, "approvals.json"), "w"))
    return core.read_profile("t1", base)


def job(title="Recruiting Coordinator", text="Schedule interviews. Excel.", url="https://job-boards.greenhouse.io/ex/jobs/1",
        company="Example", location="Dublin, Ireland"):
    return dict(company=company, title=title, location=location, url=url, posted="", source="Greenhouse", text=text)


def row(**kw):
    r = {k: "" for k in core.STATUS_FIELDS}
    r.update(company="Example", role="Recruiting Coordinator", location="Dublin", url="https://ex.test/jobs/1",
             source="Greenhouse", status="tailored", fit="80", attempts="1")
    r.update(kw)
    if not r["job_id"]:
        r["job_id"] = core.job_id(r["url"])
    return r


def tailored(base, url, ats=86, pdf=PDF, name="Test_Person_CV_Example.pdf", **kw):
    """A tailored row whose CV file and audit.json sit in the client's job folder, as tailor.py leaves them."""
    jid = core.job_id(url)
    jdir = os.path.join(base, "t1", "jobs", jid)
    os.makedirs(jdir, exist_ok=True)
    open(os.path.join(jdir, name), "wb").write(pdf)
    sha = hashlib.sha256(pdf).hexdigest()
    json.dump({"sha256": sha, "ats_hound": {"overall": ats}}, open(os.path.join(jdir, "audit.json"), "w"))
    return row(url=url, job_id=jid, cv_file=f"jobs/{jid}/{name}", cv_sha256=sha, ats_score=str(ats), **kw)


def marked(r, *kinds):
    """The row as if the platform already took these kinds of record for it."""
    for kind in kinds:
        extra = {"cv": "|" + r["cv_sha256"], "status": "|" + r["status"]}.get(kind, "")
        sync.set_mark(r, kind, sync.record_key("cand-1", kind, r["url"], extra))
    return r


# ---- fake platform (127.0.0.1 only)
class Reject(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class Fake:
    """In-memory stand-in for the platform's /api/agent/* routes (server/agents.mjs), enough for these tests."""

    def __init__(self):
        self.people = {"cand-1": dict(candidateId="cand-1", email="t1@example.test", name="Test Person", mode="active",
                                      deleting=False, joinedOn="2026-12-01", services=[dict(
                                          service="application-support", label="Application support",
                                          purchasedOn="2026-12-01", expiresOn="2027-03-01", daysLeft=82)])}
        self.matches, self.apps, self.ledger, self.leases, self.calls, self.deliverables = [], [], {}, {}, [], {}
        self.emails = {}
        self.busy, self.reject, self.fail, self.answer_as, self.url = set(), {}, set(), None, ""
        self.room = None                                    # how many records one sync call takes; None: all of them

    def add_match(self, url, decision="pending", sha=None, applied=False):
        n = len(self.matches) + 1
        m = dict(id=f"m{n}", candidateId="cand-1", company="Example", role="Role", location="Dublin", url=core.clean_url(url),
                 notes="", decision=decision, createdAt="2026-12-05T09:00:00Z", decidedAt=None, withdrawnAt=None,
                 closedAt=None, reviewCvId=None, reviewCvFilename=None, reviewCvSha256=None, reviewCvAtsScore=None)
        if sha:
            m.update(reviewCvId=f"v{n}", reviewCvFilename="cv.pdf", reviewCvSha256=sha, reviewCvAtsScore=84)
        self.matches.append(m)
        if applied:
            self.apps.append(dict(id=f"a{len(self.apps) + 1}", matchId=m["id"], status="submitted"))
        return m

    def writes(self):
        return [(m, p, b) for m, p, b, _ in self.calls if m != "GET"]

    def handle(self, method, path, headers, raw):
        body = json.loads(raw) if raw and headers.get("Content-Type") == "application/json" else None
        self.calls.append((method, path, body, {k.lower(): v for k, v in headers.items()}))
        if headers.get("Authorization") != "Bearer " + KEY:
            return 401, {"error": "Send a valid agent key."}
        if path in self.fail:
            return 500, {"error": "boom"}
        try:
            if method == "GET" and path == "/api/agent/roster":
                return 200, {"weekStart": "2026-11-30", "leases": [dict(candidateId=c, stage=s, agent=a, expiresAt="soon")
                                                                    for (c, s), a in self.leases.items()],
                             "people": [dict(candidateId=p["candidateId"], email=p["email"], name=p["name"], weeklyGoal=10,
                                             appliedThisWeek=len(self.apps), services=p["services"])
                                        for p in self.people.values() if p["services"]]}
            if method == "GET" and path.startswith("/api/agent/people/"):
                return 200, self.context(unquote(path.rsplit("/", 1)[1]), headers.get("X-Candidate-Email"))
            if method == "POST" and path == "/api/agent/leases":
                return 200, self.lease(body)
            if method == "POST" and path == "/api/agent/leases/release":
                self.person(body["candidateId"], body["email"])
                self.leases.pop((body["candidateId"], body["stage"]), None)
                return 200, {"released": True}
            if method == "POST" and path == "/api/agent/sync":
                if body.get("schema") != link.SCHEMA or not 1 <= len(body.get("records") or []) <= 50:
                    raise Reject(422, "Send 1 to 50 records.")
                results = []
                for n, rec in enumerate(body["records"]):
                    if self.room is not None and n >= self.room:
                        results.append(dict(key=rec.get("key"), kind=rec.get("kind"), state="rejected", status=503, error="This call is full."))
                        continue
                    try:
                        results.append(dict(key=rec.get("key"), kind=rec.get("kind"), **self.record(rec)))
                    except Reject as e:
                        results.append(dict(key=rec.get("key"), kind=rec.get("kind"), state="rejected", status=e.status, error=str(e)))
                return 200, {"schema": link.SCHEMA, "results": results}
            if method == "PUT" and path == "/api/agent/cv":
                return self.cv(headers, raw)
            if method == "POST" and re.fullmatch(r"/api/agent/cv/[^/]+/docx", path):
                return self.docx(unquote(path.split("/")[4]), headers, raw)
            if method == "POST" and re.fullmatch(r"/api/agent/cv/[^/]+/cover-letter", path):
                return self.cover(unquote(path.split("/")[4]), body)
            raise Reject(404, "This agent route was not found.")
        except Reject as e:
            return e.status, {"error": str(e)}

    def person(self, cand, email):
        p = self.people.get(cand)
        if not p or (email or "").lower() != p["email"].lower():
            raise Reject(404, "No person with this candidate id and email.")
        return p

    def allowed(self, p, kind):
        if p["deleting"] or p["mode"] == "withdrawn":
            raise Reject(409, "Stop all work for them.")
        if kind not in ("status", "close", "email") and p["mode"] != "active":
            raise Reject(409, "This person's application service is not on. Do no new work for them.")
        if kind not in ("status", "close", "email") and not p["services"]:  # agents.mjs agentAllowed, data rule 8
            raise Reject(409, "This person has no live paid service for this work (it ended, was removed or was never "
                              "given): it needs Application support. Do no new work for them.")

    def context(self, cand, email):
        p = self.person(cand, email)
        if self.answer_as:
            return {"person": self.answer_as, "matches": []}
        if p["deleting"]:
            return {"person": dict(p)}
        matches = [dict(m, applicationRecorded=int(any(a["matchId"] == m["id"] for a in self.apps))) for m in self.matches]
        return {"person": dict(p), "profile": None, "preferences": {}, "matches": matches, "applications": list(self.apps)}

    def lease(self, body):
        p = self.person(body["candidateId"], body["email"])
        stage = body["stage"]
        if stage in self.busy:
            raise Reject(409, f"Agent desk-2 holds the {stage} step for this person until soon.")
        self.allowed(p, sync.KINDS[link.STAGES.index(stage)])
        self.leases[(p["candidateId"], stage)] = "desk-1"
        return {"lease": dict(candidateId=p["candidateId"], stage=stage, agent="desk-1", acquiredAt="2026-12-05T10:00:00Z",
                              expiresAt="2026-12-05T11:00:00Z")}

    def record(self, rec):
        if not re.fullmatch(r"[0-9a-f]{32}", str(rec.get("key"))) or rec.get("kind") not in sync.KINDS or rec["kind"] == "cv":
            raise Reject(422, "Bad key or kind.")
        kind, p = rec["kind"], self.person(rec.get("candidateId"), rec.get("email"))
        if rec["key"] in self.ledger:
            if self.ledger[rec["key"]][:2] != (p["candidateId"], kind):
                raise Reject(409, "This record key was already used for another record.")
            return {"state": "duplicate", "id": self.ledger[rec["key"]][2]}
        self.allowed(p, kind)
        stage = sync.STAGE[kind]
        if (p["candidateId"], stage) not in self.leases:
            raise Reject(409, f"Take the {stage} lease for this person first.")
        if kind == "deliverable":  # customer-services.mjs saveDeliverable: a score, detail or note left out keeps the saved one
            body = {k: v for k, v in rec.items() if k in sync.DELIVERABLE_FIELDS}
            if sync.deliverable_problem(body):
                raise Reject(422, "Send detail as {parts: [...]} with 1 to 20 parts.")
            saved = self.deliverables.setdefault(rec["service"], {})
            saved.update({k: v for k, v in body.items() if v is not None or k in ("note", "fileUrl")})
            res = {"state": "updated", "id": f"{p['candidateId']}:{rec['service']}"}
            self.ledger[rec["key"]] = (p["candidateId"], kind, res["id"])
            return res
        if not str(rec.get("url")).startswith("https://"):
            raise Reject(422, "Job URL must be a valid HTTPS link.")
        key = core.url_key(rec["url"])
        if key in self.reject:
            raise Reject(*self.reject[key])
        match = next((m for m in self.matches if core.url_key(m["url"]) == key), None)
        app = next((a for a in self.apps if match and a["matchId"] == match["id"]), None)
        if kind == "match":
            fit = rec.get("fit")
            if fit is not None and (type(fit.get("score")) is not int or not 0 <= fit["score"] <= 100 or len(fit.get("verdict") or "") > 40
                                    or len(fit.get("flags") or []) > 10 or any(not f.strip() or len(f) > 160 for f in fit.get("flags") or [])):
                raise Reject(422, "Send fit as {score, verdict, flags}.")
            if match:
                res = {"state": "duplicate", "id": match["id"]}
            else:
                new = self.add_match(rec["url"])
                new.update(notes=rec.get("notes", ""), fit=fit)
                res = {"state": "created", "id": new["id"]}
        elif kind == "application" and rec.get("past"):  # agents.mjs agentSyncPastApplication
            if not match:
                raise Reject(404, "This person has no match for this job. Sync the match first.")
            if app:
                res = {"state": "duplicate", "id": app["id"]}
            else:
                if not rec.get("submittedOn") or rec["submittedOn"] > p["joinedOn"]:
                    raise Reject(422, "A past application must be sent on or before " + p["joinedOn"] + ".")
                status = rec.get("status", "submitted")
                if (status == "submitted") != (rec.get("statusOn") is None) or (rec.get("statusOn") or "9") < rec["submittedOn"]:
                    raise Reject(422, "statusOn goes with a later status, on or after submittedOn.")
                if match["closedAt"] or match["decision"] == "declined":
                    raise Reject(409, "This job was closed or declined.")
                if match["reviewCvSha256"] != rec.get("cvSha256"):
                    raise Reject(409 if rec.get("cvSha256") else 422, "Send the SHA-256 of the CV uploaded for this job.")
                match.update(decision="approved", decidedAt=rec["submittedOn"] + "T12:00:00Z")
                self.apps.append(dict(id=f"a{len(self.apps) + 1}", matchId=match["id"], status=status, past=True,
                                      submittedOn=rec["submittedOn"], statusOn=rec.get("statusOn")))
                res = {"state": "created", "id": self.apps[-1]["id"]}
        elif kind == "email":  # agents.mjs agentSyncEmail: deduped by key, never in the ledger
            if not app:
                raise Reject(404, "This person has no application for this job. Sync the application first.")
            if rec["key"] in self.emails:
                return {"state": "duplicate", "id": app["id"]}
            self.emails[rec["key"]] = dict(rec, applicationId=app["id"])
            return {"state": "created", "id": f"u{len(self.emails)}"}
        elif kind == "application":
            if not match:
                raise Reject(404, "This person has no match for this job. Sync the match first.")
            if app:
                res = {"state": "duplicate", "id": app["id"]}
            else:
                if match["reviewCvSha256"] != rec.get("cvSha256"):
                    raise Reject(409, "This CV is not the one the team approved for this job.")
                if match["closedAt"]:
                    raise Reject(409, "This job was closed. Nothing can be applied to it.")
                if match["decision"] != "approved":
                    raise Reject(409, "The team has not approved this job and CV yet.")
                self.apps.append(dict(id=f"a{len(self.apps) + 1}", matchId=match["id"], status="submitted",
                                      coverLetter=rec.get("coverLetter")))
                res = {"state": "created", "id": self.apps[-1]["id"]}
        elif kind == "close":
            if not match:
                raise Reject(404, "This person has no match for this job. Sync the match first.")
            if app:
                raise Reject(409, "This job already has an application. Send its outcome as a status instead.")
            res = {"state": "duplicate" if match["closedAt"] else "updated", "id": match["id"]}
            if not match["closedAt"]:
                match.update(closedAt="2026-12-05T12:00:00Z", closedReason=rec.get("reason"))
        else:
            if not app:
                raise Reject(404, "This person has no application for this job. Sync the application first.")
            res = {"state": "duplicate" if app["status"] == rec["status"] else "updated", "id": app["id"]}
            app["status"] = rec["status"]
        self.ledger[rec["key"]] = (p["candidateId"], kind, res["id"])
        return res

    def cv(self, headers, raw):
        key = headers.get("X-Record-Key", "")
        p = self.person(headers.get("X-Candidate-Id"), headers.get("X-Candidate-Email"))
        if key in self.ledger:
            return 200, {"state": "duplicate", "id": self.ledger[key][2]}
        self.allowed(p, "cv")
        if (p["candidateId"], "tailor") not in self.leases:
            raise Reject(409, "Take the tailor lease for this person first.")
        match = next((m for m in self.matches if core.url_key(m["url"]) == core.url_key(headers.get("X-Job-Url"))), None)
        if not match:
            raise Reject(404, "This person has no match for this job. Sync the match first.")
        sha, score = headers.get("X-Content-SHA256"), headers.get("X-ATS-Score", "")
        if headers.get("Content-Type") != "application/pdf" or not link.pdf_complete(raw) or hashlib.sha256(raw).hexdigest() != sha \
                or not score.isdigit() or int(score) > 100:
            raise Reject(422, "Bad CV upload.")
        past = headers.get("X-Past-Application")  # agents.mjs agentCv (audit 16 Dec 2026, items 40 and 47)
        if past is not None and past != "true":
            raise Reject(422, "Send X-Past-Application: true only for the CV of a past application.")
        if past is None and int(score) < 85:
            raise Reject(422, f"This CV scores {score} on ATS Hound. A tailored CV needs 85 or more.")
        if match["decision"] == "approved":
            raise Reject(409, "The team already approved this role with its CV. Keep that CV; a new one would undo the decision.")
        report = headers.get("X-ATS-Report")
        if report is not None:  # agents.mjs agentAtsReport
            if len(report) > 8000 or not re.fullmatch(r"[A-Za-z0-9_-]+", report):
                raise Reject(422, "Send the ATS report as base64url JSON in X-ATS-Report.")
            data = json.loads(base64.urlsafe_b64decode(report + "=" * (-len(report) % 4)).decode("utf-8"))
            if data.get("overall") != int(score):
                raise Reject(422, "The ATS report's overall score must equal X-ATS-Score.")
            match["report"] = data
        vid = f"v-{key[:6]}"
        match.update(reviewCvId=vid, reviewCvSha256=sha, reviewCvAtsScore=int(score), reviewCvFilename=unquote(headers.get("X-Filename")))
        self.ledger[key] = (p["candidateId"], "cv", vid)
        return 201, {"state": "created", "id": vid, "sha256": sha, "atsScore": int(score)}

    def docx(self, vid, headers, raw):
        """agents.mjs agentCvDocx + cvs.mjs saveTailoredCvDocx: the Word copy of a CV version this agent uploaded."""
        p = self.person(headers.get("X-Candidate-Id"), headers.get("X-Candidate-Email"))
        self.allowed(p, "cv")
        if (p["candidateId"], "tailor") not in self.leases:
            raise Reject(409, "Take the tailor lease for this person first.")
        if not any(v == (p["candidateId"], "cv", vid) for v in self.ledger.values()):
            raise Reject(404, "This CV was not found among the ones this agent uploaded for this person.")
        sha = headers.get("X-Content-SHA256")
        if headers.get("Content-Type") != link.DOCX_TYPE or not link.docx_complete(raw) or hashlib.sha256(raw).hexdigest() != sha:
            raise Reject(422, "Bad Word CV upload.")
        self.words = getattr(self, "words", {})
        if self.words.get(vid, (sha,))[0] != sha:
            raise Reject(409, "This CV already has a different Word copy. Upload a new tailored CV instead.")
        state = "duplicate" if vid in self.words else "created"
        self.words[vid] = (sha, unquote(headers.get("X-Filename")))
        return (201 if state == "created" else 200), {"state": state, "id": vid, "sha256": sha, "filename": self.words[vid][1]}


    def cover(self, vid, body):
        """agents.mjs agentCvCoverLetter: the cover letter's text for a CV version this agent uploaded."""
        p = self.person(body.get("candidateId"), body.get("email"))
        self.allowed(p, "cv")
        if (p["candidateId"], "tailor") not in self.leases:
            raise Reject(409, "Take the tailor lease for this person first.")
        if not any(v == (p["candidateId"], "cv", vid) for v in self.ledger.values()):
            raise Reject(404, "This CV was not found among the ones this agent uploaded for this person.")
        text = body.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > 6000:
            raise Reject(422, "Send the cover letter as text of up to 6000 characters.")
        self.covers = getattr(self, "covers", {})
        state = "duplicate" if self.covers.get(vid) == text else "created"
        self.covers[vid] = text
        return (201 if state == "created" else 200), {"state": state, "id": vid}


@pytest.fixture
def server():
    fake = Fake()

    class Handler(BaseHTTPRequestHandler):
        def answer(self):
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            status, obj = fake.handle(self.command, self.path, self.headers, raw)
            data = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = do_PUT = answer

        def log_message(self, *args):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fake.url = f"http://127.0.0.1:{srv.server_address[1]}"
    yield fake
    srv.shutdown()
    srv.server_close()


def run_sync(fake, base, **kw):
    lines = []
    run = sync.sync_client(link.Link(fake.url, KEY, "desk-1", "test"), "t1", base, out=lines.append, **kw)
    return run, "\n".join(lines)


def status_by_url(base):
    return {r["url"]: r for r in core.read_status("t1", base)}


# ---- permission-fit filter
@pytest.mark.parametrize("text", ["We are unable to offer visa sponsorship for this role.",
                                  "Candidates must have the right to work in Ireland without sponsorship.",
                                  "No sponsorship available."])
def test_no_sponsorship_blocks_client_who_needs_it(tmp_path, text):
    p = make_client(str(tmp_path), sponsor="yes")
    ev = fit.evaluate(job(text=text), p)
    assert ev["verdict"] == "blocked" and "no sponsorship" in ev["reasons"][0]
    p2 = make_client(str(tmp_path), sponsor="no")
    assert fit.evaluate(job(text=text), p2)["verdict"] == "shortlist"


def test_eu_only_and_stamp4_only(tmp_path):
    p = make_client(str(tmp_path), ptype="Stamp 1G", sponsor="no")
    assert fit.evaluate(job(text="Open to EU citizens only."), p)["verdict"] == "blocked"
    assert fit.evaluate(job(text="Applicants must hold Stamp 4."), p)["verdict"] == "blocked"
    soft = fit.evaluate(job(text="Stamp 4 or Stamp 1G holders welcome."), p)
    assert soft["verdict"] == "shortlist" and any("Stamp 4" in f for f in soft["flags"])
    settled = make_client(str(tmp_path), ptype="Citizen or settled", sponsor="no")
    assert fit.evaluate(job(text="Open to EU citizens only."), settled)["verdict"] == "shortlist"


def test_permission_end_flag_and_other_filters(tmp_path):
    p = make_client(str(tmp_path), sponsor="no", end="2027-01-10")
    blocks, flags = fit.permission_fit("", p, on="2026-12-05")
    assert not blocks and any("ends 2027-01-10" in f for f in flags)
    assert fit.evaluate(job(title="Senior Recruiting Coordinator"), p)["verdict"] == "blocked"
    assert fit.evaluate(job(text="Fluent German required."), p)["reasons"] == ["needs german"]
    assert fit.evaluate(job(location="London, UK"), p)["verdict"] == "blocked"
    assert fit.evaluate(job(title="Software Engineer"), p)["verdict"] == "off_target"


# ---- duplicate drop
def test_duplicates_dropped_against_status_and_within_run(tmp_path):
    base = str(tmp_path)
    make_client(base, sponsor="no", rows=[row(url="https://job-boards.greenhouse.io/ex/jobs/1", status="applied")])
    fetched = [job(url="https://job-boards.greenhouse.io/ex/jobs/1?gh_src=x"),          # same URL, tracking param
               job(url="https://job-boards.greenhouse.io/ex/jobs/99"),                  # same company + role, new URL
               job(title="Customer Support Specialist", url="https://job-boards.greenhouse.io/ex/jobs/2"),
               job(title="Customer Support Specialist", url="https://job-boards.greenhouse.io/ex/jobs/2/")]
    res = find_jobs.run("t1", base=base, fetched=fetched)
    assert res["duplicates"] == 3 and res["shortlisted"] == 1
    status = core.read_status("t1", base)
    assert [r["role"] for r in status] == ["Recruiting Coordinator", "Customer Support Specialist"]
    assert os.path.exists(os.path.join(base, "t1", "jobs", core.job_id(fetched[2]["url"]), "jd.txt"))
    again = find_jobs.run("t1", base=base, fetched=fetched)
    assert again["shortlisted"] == 0 and len(core.read_status("t1", base)) == 2


# ---- job links: the platform's canonical key (server/agents.mjs agentCleanUrl / agentUrlKey)
# (link, clean link, key) as node computed them with the server's own functions.
PLATFORM_LINKS = [
    ("https://jobs.example.com/careers/analyst-1?utm_source=linkedin&gh_src=abc#apply",
     "https://jobs.example.com/careers/analyst-1", "https://jobs.example.com/careers/analyst-1"),
    ("https://www.JOBS.example.com/careers/analyst-1/", "https://www.jobs.example.com/careers/analyst-1/",
     "https://jobs.example.com/careers/analyst-1"),
    ("HTTPS://WWW.X.COM/Path/?B=1&A=2#/Route/X", "https://www.x.com/Path/?B=1&A=2#/Route/X", "https://x.com/path?a=2&b=1#/route/x"),
    ("https://x.com/careers#!/job/9", "https://x.com/careers#!/job/9", "https://x.com/careers#!/job/9"),
    ("https://x.com:443/a", "https://x.com/a", "https://x.com/a"),
    ("https://x.com/a/./b/../c", "https://x.com/a/c", "https://x.com/a/c"),
    ("https://x.com/a b?q=a b&r=c+d", "https://x.com/a%20b?q=a%20b&r=c+d", "https://x.com/a%20b?q=a+b&r=c+d"),
    ("https://x.com/a?q=%7E~&s=*-._!'()", "https://x.com/a?q=%7E~&s=*-._!%27()", "https://x.com/a?q=%7e%7e&s=*-._%21%27%28%29"),
    ("https://x.com/a^b`c{d}e|f", "https://x.com/a%5Eb%60c%7Bd%7De|f", "https://x.com/a%5eb%60c%7bd%7de|f"),
    ("https://WWW.Example.COM/%2e/careers?a=x=y&x y=%20&Src=x=y&ref=ABC#!/job/2",
     "https://www.example.com/careers?a=x%3Dy&x+y=+&ref=ABC#!/job/2", "https://example.com/careers?a=x%3dy&ref=abc&x+y=+#!/job/2"),
    ("https://x.com:8443/?gh_jid=%zz&x y=*&gh_jid=x=y#!/job/2", "https://x.com:8443/?gh_jid=%zz&x%20y=*&gh_jid=x=y#!/job/2",
     "https://x.com:8443/?gh_jid=%25zz&gh_jid=x%3dy&x+y=*#!/job/2"),
    ("HTTPS://boards.greenhouse.io/?gh_src=é&utm_source=ABC&ref=%7e&q=a b#Top", "https://boards.greenhouse.io/?ref=%7E&q=a+b",
     "https://boards.greenhouse.io/?q=a+b&ref=%7e"),
]


@pytest.mark.parametrize("href,clean,key", PLATFORM_LINKS)
def test_link_keys_match_the_platform(href, clean, key):
    assert core.clean_url(href) == clean and core.url_key(href) == key


def test_link_cases_from_the_platform_tests_and_job_ids():
    url = "https://jobs.example.com/careers/analyst-1"  # check-agent-link.mjs
    for same in (url + "?utm_source=linkedin&gh_src=abc#apply", "https://www.JOBS.example.com/careers/analyst-1/",
                 url + "/?utm_campaign=x"):
        assert core.url_key(same) == core.url_key(url) and core.job_id(same) == core.job_id(url)
    assert core.url_key("https://jobs.example.com/engine-job?utm_medium=feed") == core.url_key("https://jobs.example.com/engine-job")
    j11, j12 = "https://boards.example.com/embed?gh_jid=11", "https://boards.example.com/embed?gh_jid=12"
    assert core.url_key(j11) != core.url_key(j12) and core.job_id(j11) != core.job_id(j12)
    assert core.job_id("https://boards.example.com/embed") not in (core.job_id(j11), core.job_id(j12))
    assert core.url_key("mailto:x@example.com") == "" and core.url_key("not a link") == ""
    # job folder ids made before the platform keys stay the same (clients/demo-nora)
    assert [core.job_id(f"https://job-boards.greenhouse.io/intercom/jobs/{n}") for n in (8268911, 8335543, 8336999)] \
        == ["92ae615071", "13602699e0", "58cd2d9add"]


def test_record_keys_follow_the_contract():
    sha = "ab" * 32
    expect = lambda s: hashlib.sha256(s.encode()).hexdigest()[:32]
    assert sync.record_key("cand-1", "match", "https://www.Ex.test/jobs/1/?utm_source=x") == expect("v2|cand-1|match|https://ex.test/jobs/1")
    assert sync.record_key("cand-1", "cv", "https://ex.test/jobs/1", "|" + sha) == expect("v2|cand-1|cv|https://ex.test/jobs/1|" + sha)
    assert sync.record_key("cand-1", "status", "https://ex.test/jobs/1", "|interview") == expect("v2|cand-1|status|https://ex.test/jobs/1|interview")
    assert re.fullmatch(r"[0-9a-f]{32}", sync.record_key("cand-1", "application", "https://ex.test/jobs/1"))
    assert sync.record_key("cand-2", "match", "https://ex.test/jobs/1") != sync.record_key("cand-1", "match", "https://ex.test/jobs/1")


# ---- agent link settings
def test_link_config_precedence_and_key_rules(tmp_path):
    home, other = str(tmp_path / "home"), "gha_" + "o" * 43
    os.makedirs(os.path.join(home, ".gradharbour", "agents"))
    open(os.path.join(home, ".gradharbour", "agent.env"), "w").write(f"# default\nGRADHARBOUR_URL=https://a.example\nGRADHARBOUR_AGENT_KEY={KEY}\n")
    open(os.path.join(home, ".gradharbour", "agents", "desk-2.env"), "w").write(f'GRADHARBOUR_URL="https://b.example"\nGRADHARBOUR_AGENT_KEY={other}\n')
    assert link.config(env={}, home=home)[:3] == ("https://a.example", KEY, None)
    assert link.config("desk-2", env={}, home=home)[:3] == ("https://b.example", other, "desk-2")
    assert link.config(env={"GRADHARBOUR_AGENT": "desk-2"}, home=home)[:2] == ("https://b.example", other)
    url, key, _, source = link.config("desk-2", env={"GRADHARBOUR_URL": "https://env.example", "GRADHARBOUR_AGENT_KEY": KEY}, home=home)
    assert (url, key, source) == ("https://env.example", KEY, "environment")
    with pytest.raises(link.NotConfigured):
        link.config(env={}, home=str(tmp_path / "nobody"))
    with pytest.raises(link.LinkError):
        link.config("Desk 2", env={}, home=home)
    # a key file inside the repo is never read
    with pytest.raises(link.LinkError, match="inside the Apply Desk repo"):
        link.config(env={}, home=home, repo=home)
    bad = "gha_short"
    with pytest.raises(link.LinkError) as e:
        link.load(env={"GRADHARBOUR_URL": "https://a.example", "GRADHARBOUR_AGENT_KEY": bad}, home=home)
    assert bad not in str(e.value)
    for url in ("http://a.example", "https://user:pw@a.example", "ftp://a.example", "https://a.example/?x=1", ""):
        with pytest.raises(link.LinkError):
            link.Link(url, KEY)
    lk = link.Link("http://127.0.0.1:9/", KEY, "desk-1")
    assert lk.local and lk.url == "http://127.0.0.1:9" and KEY not in repr(lk)
    assert link.Link("https://www.gradharbour.ie", KEY).local is False


def test_pdf_check_matches_the_platform(tmp_path):
    assert link.pdf_complete(PDF) and link.pdf_complete(b"\n" * 5 + PDF + b"\n\n")
    assert not link.pdf_complete(PDF[:-12]) and not link.pdf_complete(b"%PDF-1.4\n%%EOF\n") and not link.pdf_complete(b"")
    p = tmp_path / "cv.docx"
    p.write_bytes(PDF)
    assert "not a PDF" in link.pdf_problem(str(p))


# ---- approval gate
def test_gate_blocks_everything_not_approved_with_this_cv(tmp_path):
    base = str(tmp_path)
    urls = [f"https://ex.test/jobs/{i}" for i in range(8)]
    sha = lambda i: f"{i:x}" * 64
    rows = [row(url=u, cv_file=f"jobs/x/Test_Person_CV_{i}.pdf", cv_sha256=sha(i)) for i, u in enumerate(urls)]
    rows[5]["status"] = "shortlisted"
    m = lambda i, **kw: dict(dict(id=f"m{i}", url=urls[i], decision="approved", reviewCvId=f"v{i}", reviewCvSha256=sha(i),
                                  applicationRecorded=0, withdrawnAt=None), **kw)
    matches = [m(0, decision="pending"), m(1, reviewCvId=None, reviewCvSha256=None), m(2, reviewCvSha256="f" * 64),
               m(3, withdrawnAt="2026-12-01T10:00:00Z"), m(4, applicationRecorded=1), m(5),
               m(6, url=urls[6] + "/?utm_source=linkedin", decidedAt="2026-12-04T09:00:00Z"), m(7), m(7, id="m7b", url=urls[7] + "/")]
    rows.append(row(url="https://ex.test/jobs/none", cv_file="a.pdf"))
    make_client(base, rows=rows, matches=matches)
    ready, blocked = gate.approved(core.read_status("t1", base), gate.load_approvals("t1", base))
    assert [r["url"] for r, _, _ in ready] == [urls[6]]
    reasons = " | ".join(why for _, why, _ in blocked)
    for expected in ("pending", "without a tailored CV", "another CV version", "client stopped", "already has an application",
                     "status is shortlisted", "not on the platform", "2 matches"):
        assert expected in reasons
    assert len(blocked) == 8


def test_gate_needs_current_approvals_for_this_person(tmp_path):
    base = str(tmp_path)
    r = row(cv_sha256="a" * 64)
    good = dict(id="m1", url=r["url"], decision="approved", reviewCvId="v1", reviewCvSha256="a" * 64)
    make_client(base, rows=[r], matches=[good])
    assert len(gate.approved([r], gate.load_approvals("t1", base))[0]) == 1
    old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=61)).isoformat()
    make_client(base, rows=[r], matches=[good], synced=old)
    ok, why, _ = gate.check(r, gate.load_approvals("t1", base))
    assert not ok and "older than 1 hour" in why
    json.dump([good], open(os.path.join(base, "t1", "approvals.json"), "w"))  # an export without syncedAt
    assert not gate.check(r, gate.load_approvals("t1", base))[0]
    json.dump({"candidateId": "cand-2", "syncedAt": core.now_iso(), "matches": [good]}, open(os.path.join(base, "t1", "approvals.json"), "w"))
    with pytest.raises(SystemExit, match="another person"):
        gate.load_approvals("t1", base)


def test_gate_with_no_approvals_file_blocks_all(tmp_path):
    base = str(tmp_path)
    make_client(base, rows=[row()])
    ready, blocked = gate.approved(core.read_status("t1", base), gate.load_approvals("t1", base))
    assert ready == [] and len(blocked) == 1


# ---- sync over the agent link (fake platform on 127.0.0.1)
def test_sync_pushes_in_order_and_marks_only_what_the_platform_took(tmp_path, server):
    base = str(tmp_path)
    a, b, c, d, e = (f"https://ex.test/jobs/{x}" for x in "abcde")
    rc = marked(tailored(base, c, status="applied", submitted_at="2026-12-04T23:30:00Z", confirmation="Thanks"), "match", "cv")
    rd = marked(tailored(base, d, status="interview", submitted_at="2026-12-01T10:00:00Z"), "match", "cv", "application")
    rows = [row(url=a, status="shortlisted"), tailored(base, b), rc, rd, tailored(base, e)]
    make_client(base, rows=rows)
    server.add_match(c, "approved", rc["cv_sha256"])
    server.add_match(d, "approved", rd["cv_sha256"], applied=True)
    server.reject[core.url_key(e)] = (422, "Location is required.")
    run, out = run_sync(server, base)
    writes = server.writes()
    assert [(m, p) for m, p, _ in writes] == [("POST", "/api/agent/leases")] * 4 + [
        ("POST", "/api/agent/sync"), ("PUT", "/api/agent/cv"), ("POST", "/api/agent/sync"), ("POST", "/api/agent/sync")] + [
        ("POST", "/api/agent/leases/release")] * 4
    assert [w[2]["stage"] for w in writes[:4]] == ["find", "tailor", "apply", "track"]
    assert [(r["kind"], r["url"]) for r in writes[4][2]["records"]] == [("match", a), ("match", b), ("match", e)]
    assert all("notes" not in r and r["fit"] == {"score": 80, "verdict": "Strong fit", "flags": []} for r in writes[4][2]["records"])
    application = writes[6][2]["records"][0]
    assert application["kind"] == "application" and application["cvSha256"] == rc["cv_sha256"]
    assert application["coverLetter"] is False and server.apps[-1]["coverLetter"] is False
    assert application["submittedOn"] == "2026-12-04" and application["key"] == sync.record_key("cand-1", "application", c)
    assert writes[7][2]["records"][0]["status"] == "interview"
    put = [h for m, p, _, h in server.calls if m == "PUT"][0]
    sb = status_by_url(base)[b]["cv_sha256"]
    assert (put["x-job-url"], put["x-content-sha256"], put["x-ats-score"], put["x-record-key"]) == (
        b, sb, "86", sync.record_key("cand-1", "cv", b, "|" + sb))
    assert put["x-filename"] == "Test_Person_CV_Example.pdf" and put["content-type"] == "application/pdf"
    assert [m.get("report") for m in server.matches if m["url"] == b] == [{"overall": 86, "missing": []}]  # from audit.json
    # status.csv: only accepted records are marked; the rejected match and the CV waiting for it are not
    got = {u: set(sync.marks(r)) for u, r in status_by_url(base).items()}
    assert got == {a: {"match"}, b: {"match", "cv"}, c: {"match", "cv", "application"},
                   d: {"match", "cv", "application", "status"}, e: set()}
    assert "rejected match" in out and "Location is required" in out and "waits for its match" in out
    assert not server.leases
    # approvals.json comes from the platform after the push
    saved = json.load(open(os.path.join(base, "t1", "approvals.json")))
    assert saved["candidateId"] == "cand-1" and saved["syncedAt"] and {m["url"] for m in saved["matches"]} == {a, b, c, d}
    assert [x["reviewCvSha256"] for x in saved["matches"] if x["url"] == b] == [sb]
    logs = os.listdir(os.path.join(base, "t1", "sync"))
    assert len(logs) == 1 and KEY not in open(os.path.join(base, "t1", "sync", logs[0])).read()
    assert run["errors"] == [] and len(run["results"]) == 6
    # a second run sends nothing new
    run2, _ = run_sync(server, base)
    assert [r["state"] for r in run2["results"]] == ["rejected"]


def test_sync_stops_when_the_platform_answers_for_someone_else(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted")])
    server.answer_as = dict(candidateId="cand-2", email="other@example.test", name="Other", mode="active", deleting=False)
    run, out = run_sync(server, base)
    assert "another person" in out and server.writes() == [] and not os.path.exists(os.path.join(base, "t1", "approvals.json"))
    assert sync.marks(core.read_status("t1", base)[0]) == {}
    server.answer_as = None
    server.people["cand-1"]["deleting"] = True
    assert "deleted" in run_sync(server, base)[1] and server.writes() == []
    server.people["cand-1"].update(deleting=False, mode="withdrawn")
    assert "withdrawn" in run_sync(server, base)[1] and server.writes() == []
    open(os.path.join(base, "t1", "profile.md"), "w").write(PROFILE.replace("email: t1@example.test\n", "").format(
        ptype="Stamp 1G", end="", sponsor="no"))
    assert "needs platform_candidate_id and email" in run_sync(server, base)[1]


def test_paused_person_gets_outcomes_only(tmp_path, server):
    base = str(tmp_path)
    d = marked(tailored(base, "https://ex.test/jobs/d", status="offer", submitted_at="2026-12-01T10:00:00Z"), "match", "cv", "application")
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted"), d])
    server.add_match(d["url"], "approved", d["cv_sha256"], applied=True)
    server.people["cand-1"]["mode"] = "paused"
    run, out = run_sync(server, base)
    assert [w[2]["stage"] for w in server.writes() if w[1] == "/api/agent/leases"] == ["track"]
    assert [r["kind"] for r in run["results"]] == ["status"] and "only outcomes" in out


def test_sync_refuses_cvs_that_are_not_the_scored_pdf(tmp_path, server):
    base = str(tmp_path)
    outside = os.path.join(base, "outside.pdf")
    os.makedirs(base, exist_ok=True)
    open(outside, "wb").write(PDF)
    x1 = tailored(base, "https://ex.test/jobs/x1")
    x1.update(cv_file="../outside.pdf")
    x2 = tailored(base, "https://ex.test/jobs/x2")
    open(os.path.join(base, "t1", x2["cv_file"]), "ab").write(b"% edited after scoring\n")
    x3 = tailored(base, "https://ex.test/jobs/x3", name="Test_Person_CV_Example.docx")
    x4 = tailored(base, "https://ex.test/jobs/x4", ats=59)
    x5 = tailored(base, "https://ex.test/jobs/x5")
    json.dump({"sha256": x5["cv_sha256"], "ats_hound": {"overall": 99}}, open(os.path.join(base, "t1", "jobs", x5["job_id"], "audit.json"), "w"))
    x6 = tailored(base, "https://ex.test/jobs/x6", pdf=PDF[:-20])
    make_client(base, rows=[x1, x2, x3, x4, x5, x6])
    run, out = run_sync(server, base)
    reasons = {s["job_id"]: s["reason"] for s in run["skips"] if s["kind"] == "cv"}
    assert "not in this client's folder" in reasons[x1["job_id"]]
    assert "changed after it was scored" in reasons[x2["job_id"]]
    assert "not a PDF" in reasons[x3["job_id"]]
    assert "below 60" in reasons[x4["job_id"]]
    assert "audit.json" in reasons[x5["job_id"]]
    assert "not complete" in reasons[x6["job_id"]]
    assert not [c for c in server.calls if c[0] == "PUT"] and len(run["results"]) == 6  # the six matches


def test_leases_are_released_when_a_call_fails(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted"), tailored(base, "https://ex.test/jobs/b")])
    server.fail.add("/api/agent/sync")
    run, out = run_sync(server, base)
    assert "500 boom" in out and run["errors"]
    assert [w[2]["stage"] for w in server.writes() if w[1] == "/api/agent/leases/release"] == ["find", "tailor"]
    assert not server.leases and all(not r["synced"] for r in core.read_status("t1", base))


def test_a_lease_held_by_another_agent_skips_that_step_only(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted"), tailored(base, "https://ex.test/jobs/b")])
    server.busy.add("tailor")
    run, out = run_sync(server, base)
    assert "desk-2 holds the tailor step" in out and not [c for c in server.calls if c[0] == "PUT"]
    assert [r["state"] for r in run["results"]] == ["created", "created"] and run["errors"] == []
    assert {u: set(sync.marks(r)) for u, r in status_by_url(base).items()} == {
        "https://ex.test/jobs/a": {"match"}, "https://ex.test/jobs/b": {"match"}}
    assert not server.leases


def test_dry_run_sends_and_writes_nothing(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted"), tailored(base, "https://ex.test/jobs/b")])
    before = open(os.path.join(base, "t1", "status.csv")).read()
    run, out = run_sync(server, base, dry_run=True)
    assert "would send 3 records" in out and "Test_Person_CV_Example.pdf ATS 86" in out
    assert {m for m, _, _, _ in server.calls} == {"GET"} and server.writes() == []
    assert open(os.path.join(base, "t1", "status.csv")).read() == before
    assert not os.path.exists(os.path.join(base, "t1", "approvals.json")) and not os.path.exists(os.path.join(base, "t1", "sync"))


def test_many_records_go_in_several_small_calls(tmp_path, server):
    # QA 23 Dec 2026 (D2): the site may make 50 database calls per request and a record needs up to 9, so a call carries few records
    base = str(tmp_path)
    make_client(base, rows=[row(url=f"https://ex.test/jobs/{i}", status="shortlisted") for i in range(20)])
    run, _ = run_sync(server, base)
    assert [len(b["records"]) for m, p, b in server.writes() if p == "/api/agent/sync"] == [6, 6, 6, 2]
    assert all(sync.marks(r) for r in core.read_status("t1", base)) and len(server.matches) == 20


def test_records_a_full_call_left_out_are_sent_again(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url=f"https://ex.test/jobs/{i}", status="shortlisted") for i in range(6)])
    server.room = 4                                         # the site answers 503 for the rest of the call
    run, _ = run_sync(server, base)
    assert [len(b["records"]) for m, p, b in server.writes() if p == "/api/agent/sync"] == [6, 2]
    assert [r["state"] for r in run["results"]] == ["created"] * 6 and len(server.matches) == 6
    # a site that saves nothing is not asked again and again, and the record stays unmarked for the next run
    make_client(str(tmp_path / "b"), rows=[row(url="https://ex.test/jobs/z", status="shortlisted")])
    server.room, before = 0, len(server.writes())
    run, _ = run_sync(server, str(tmp_path / "b"))
    assert [r["status"] for r in run["results"]] == [503]
    assert len([1 for m, p, b in server.writes()[before:] if p == "/api/agent/sync"]) == 1


def test_roster_and_cli(tmp_path, server, monkeypatch, capsys):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted")])
    monkeypatch.setenv("GRADHARBOUR_URL", server.url)
    monkeypatch.setenv("GRADHARBOUR_AGENT_KEY", KEY)
    monkeypatch.delenv("GRADHARBOUR_AGENT", raising=False)
    assert push_sync.main(["t1", "--base", base]) == 0
    assert push_sync.main(["--roster", "--base", base]) == 0
    out = capsys.readouterr().out
    assert "t1: 1 sent (1 created" in out and "Test Person <t1@example.test> cand-1 [t1]" in out and KEY not in out
    with pytest.raises(SystemExit):
        push_sync.main(["t1", "--all"])
    # --all leaves the fictional demo-* clients out unless the server is a local test server (nothing is contacted here)
    demo = str(tmp_path / "demo")
    os.makedirs(os.path.join(demo, "demo-x"))
    open(os.path.join(demo, "demo-x", "profile.md"), "w").write(PROFILE.format(ptype="Stamp 1G", end="", sponsor="no"))
    monkeypatch.setenv("GRADHARBOUR_URL", "https://gradharbour.invalid")
    assert push_sync.main(["--all", "--base", demo]) == 0 and "demo-x" not in capsys.readouterr().out


# ---- apply step
def test_apply_needs_the_link_and_holds_the_apply_lease(tmp_path, server, monkeypatch, capsys):
    base = str(tmp_path / "clients")
    r = marked(tailored(base, "https://ex.test/jobs/a"), "match", "cv")
    make_client(base, rows=[r])
    server.add_match(r["url"], "approved", r["cv_sha256"])
    gate.save_approvals("t1", server.context("cand-1", "t1@example.test"), base)  # current approvals on disk
    args = lambda *a: apply.parser().parse_args(list(a) + ["--base", base])
    for name in ("GRADHARBOUR_URL", "GRADHARBOUR_AGENT_KEY", "GRADHARBOUR_AGENT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
    apply.cmd_list(args("list", "t1"))
    out = capsys.readouterr().out
    assert "not ready: The agent link is not set up" in out and "READY" not in out
    with pytest.raises(SystemExit, match="refused"):
        apply.cmd_log(args("log", "t1", r["job_id"], "--confirmation", "Thanks"))
    monkeypatch.setenv("GRADHARBOUR_URL", server.url)
    monkeypatch.setenv("GRADHARBOUR_AGENT_KEY", KEY)
    apply.cmd_list(args("list", "t1"))
    assert "READY " + r["job_id"] in capsys.readouterr().out and ("cand-1", "apply") in server.leases
    apply.cmd_log(args("log", "t1", r["job_id"], "--confirmation", "Thanks for applying"))
    assert core.read_status("t1", base)[0]["status"] == "applied"
    run, _ = run_sync(server, base)  # sends the application and ends the apply session
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("application", "created")] and not server.leases
    apply.cmd_list(args("list", "t1"))
    assert "READY" not in capsys.readouterr().out and not server.leases  # nothing ready: lease given back at once
    server.fail.add("/api/agent/people/cand-1")  # no current approvals: the lease is given back too
    apply.cmd_list(args("list", "t1"))
    assert "not ready: GET /api/agent/people/cand-1: 500 boom" in capsys.readouterr().out and not server.leases


# ---- tailoring: ATS Hound floor and true facts only
JD = ("Recruiting Coordinator at Example. You will schedule interviews, keep the applicant tracking system current, "
      "work in Salesforce and support hiring managers. A bachelor's degree is required. Interview scheduling, "
      "interview scheduling and candidate communications every day.\n")
RECORD = "## Proof I can use\n- Recruiting Coordinator | Harbour Ltd | Dublin | Jan 2024 - Mar 2026: interview scheduling, scheduled 40 interviews a week\n- Education: MSc HRM | College | 2023\n"
RESUME = ("# CV\n\n## Summary\nRecruiting Coordinator with interview scheduling experience.\n\n## Experience\n"
          "Recruiting Coordinator | Harbour Ltd | Dublin | Jan 2024 - Mar 2026\n- Scheduled 40 interviews a week.\n\n"
          "## Education\n{degree} HRM | College | 2023\n")


def test_tailor_needs_ats_floor_and_proven_words(tmp_path, monkeypatch, capsys):
    base = str(tmp_path)
    r = row(url="https://ex.test/jobs/t", status="shortlisted", attempts="0")
    make_client(base, rows=[r])
    cdir, jdir = os.path.join(base, "t1"), os.path.join(base, "t1", "jobs", r["job_id"])
    os.makedirs(jdir)
    open(os.path.join(cdir, "record.md"), "w").write(RECORD)
    open(os.path.join(jdir, "jd.txt"), "w").write(JD)
    write_cv = lambda degree="MSc", extra="": open(os.path.join(jdir, "resume.md"), "w").write(RESUME.format(degree=degree) + extra)
    want = [60]
    real = tailor.ats_hound.score
    monkeypatch.setattr(tailor.ats_hound, "score", lambda cv, jd, title=None: dict(real(cv, jd, title), overall=want[0]))
    monkeypatch.setattr(tailor.resume_audit, "audit", lambda *a, **k: {"score": 90, "red_flags": [], "keywords": {"top": []}})
    monkeypatch.setattr(tailor.resume_audit, "to_md", lambda rep, path: "")
    monkeypatch.setattr(tailor.humanize_check, "check", lambda *a: [])
    monkeypatch.setattr(tailor, "to_pdf", lambda path: (None, None))
    write_cv()
    assert tailor.build("t1", r["job_id"], base) is True
    got = core.read_status("t1", base)[0]
    audit = json.load(open(os.path.join(jdir, "audit.json")))
    assert (got["status"], got["ats_score"]) == ("tailored", "60")
    assert audit["sha256"] == got["cv_sha256"] == core.sha256(os.path.join(cdir, got["cv_file"])) and audit["ats_hound"]["overall"] == 60
    want[0] = 59  # a failing rebuild sends the role back to shortlisted
    assert tailor.build("t1", r["job_id"], base) is False
    got = core.read_status("t1", base)[0]
    assert (got["status"], got["ats_score"]) == ("shortlisted", "59") and "keyword match 59 < 60" in capsys.readouterr().out
    want[0] = 95  # a high score bought with a degree and a skill record.md does not have still fails
    write_cv("BSc", "- Kept hiring notes in Salesforce.\n")
    assert tailor.build("t1", r["job_id"], base) is False
    got = core.read_status("t1", base)[0]
    assert got["status"] == "needs_human" and "BSc" in got["notes"] and "Salesforce" in got["notes"]
    open(os.path.join(jdir, "jd.txt"), "w").write("Too short.")
    with pytest.raises(SystemExit, match="No usable JD"):
        tailor.build("t1", r["job_id"], base)


# ---- weekly numbers
def test_weekly_numbers(tmp_path):
    base = str(tmp_path)
    rows = [
        row(url="https://ex.test/1", found_on="2026-11-30", status="applied", submitted_at="2026-12-01T10:00:00Z",
            tailored_on="2026-11-30", audit_score="90", ats_score="80"),
        row(url="https://ex.test/2", found_on="2026-12-02", status="interview", status_on="2026-12-03",
            submitted_at="2026-11-25T10:00:00Z", tailored_on="2026-12-02", audit_score="86", ats_score="70"),
        row(url="https://ex.test/3", found_on="2026-12-06", status="tailored", cv_file="c3.pdf", cv_sha256="c" * 64,
            tailored_on="2026-11-20", audit_score="99", ats_score="99"),
        row(url="https://ex.test/4", found_on="2026-11-29", status="needs_human"),
        row(url="https://ex.test/5", found_on="2026-12-07", status="offer", status_on="2026-12-07"),
    ]
    matches = [dict(id="a", url="https://ex.test/3", decision="approved", decidedAt="2026-12-04T09:00:00Z", reviewCvId="v3",
                    reviewCvFilename="c3.pdf", reviewCvSha256="c" * 64),
               dict(id="b", url="https://ex.test/1", decision="approved", decidedAt="2026-11-28T09:00:00Z"),
               dict(id="c", url="https://ex.test/9", decision="pending")]
    make_client(base, rows=rows, matches=matches)
    s = weekly.summary("t1", "2026-12-03", base)
    assert (s["weekStart"], s["weekEnd"]) == ("2026-11-30", "2026-12-07")
    assert (s["shortlisted"], s["approved"], s["submitted"], s["interviews"], s["offers"], s["replies"]) == (3, 1, 1, 1, 0, 1)
    assert (s["atsAverage"], s["averageScore"], s["approvedWaiting"], s["needsHuman"]) == (75, 88, 1, 1)
    assert s["nextSteps"][0] == "Our team is checking 1 new job for you."
    md, html_path = weekly.write("t1", s, base)
    assert "| Applications submitted | 1 |" in open(md, encoding="utf-8").read()
    page = open(html_path, encoding="utf-8").read()
    assert "<th scope=\"row\">Average ATS score</th><td>75 out of 100</td>" in page and "keyword match" not in page
    assert "| Average ATS score | 75 out of 100 |" in open(md, encoding="utf-8").read()
    assert "The ATS score is our applicant tracking system (ATS) check of each tailored CV, out of 100." in page


# ---- what the team sees: fit, the ATS report, closed jobs
AUDIT = {"score": 91, "verdict": "STRONG", "pages": 2, "humanize": ["x", "y"], "ats_hound": {
    "overall": 86,
    "technical": {"pct": 66, "got": 2, "total": 3, "rows": [["Excel", 1, 1], ["Workday", 0, 2], ["SQL", 0, 5]]},
    "abilities": {"pct": 50, "got": 1, "total": 2, "rows": [["scheduling", 1, 1], ["sql", 0, 1], ["Stakeholder management", 0, 3]]},
    "other": {"pct": 40, "got": 2, "total": 5, "rows": [["panels", 0, 4]]},
    "title": {"detected": "Recruiting Coordinator", "in_cv": True},
    "degree": {"ok": False, "note": "JD asks for a bachelor's"}}}
REPORT = {"overall": 86, "technical": {"pct": 66, "got": 2, "total": 3}, "abilities": {"pct": 50, "got": 1, "total": 2},
          "other": {"pct": 40, "got": 2, "total": 5}, "title": {"detected": "Recruiting Coordinator", "inCv": True},
          "degree": {"ok": False, "note": "JD asks for a bachelor's"}, "audit": {"score": 91, "verdict": "STRONG"},
          "pages": 2, "humanize": 2, "missing": ["SQL", "Workday", "Stakeholder management"]}
EMOJI = "\U0001F600"  # one character, two UTF-16 code units


def test_ats_report_follows_the_contract():
    # skill keywords the CV lacks: technical first, then abilities, most used in the advert first, no repeats
    assert sync.ats_report(AUDIT) == REPORT
    assert sync.ats_report({}) is None and sync.ats_report({"ats_hound": {"overall": 101}}) is None
    assert sync.ats_report({"ats_hound": {"overall": True}}) is None
    long = {"ats_hound": {"overall": 80, "title": {"detected": "T" * 130, "in_cv": 1},
                          "technical": {"pct": 1.5, "got": 2, "total": 3,
                                        "rows": [[f"term{i:02d}" + "x" * 90, 0, 30 - i] for i in range(30)]}}}
    rep = sync.ats_report(long)
    assert rep["title"] == {"detected": "T" * 120, "inCv": False} and rep["technical"] == {"got": 2, "total": 3}
    assert len(rep["missing"]) == 20 and all(len(x) == 80 for x in rep["missing"]) and rep["missing"][0].startswith("term00")
    assert sync.js_cut(EMOJI * 70, 120) == EMOJI * 60 and sync.js_len(EMOJI + "a") == 3  # lengths as the platform counts them
    text = link.encode_report({"overall": 86, "title": {"detected": "Coördinator"}})
    assert re.fullmatch(r"[A-Za-z0-9_-]+", text)
    assert json.loads(base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))) == {"overall": 86, "title": {"detected": "Coördinator"}}
    with pytest.raises(ValueError, match="over 8000"):
        link.encode_report({"overall": 86, "missing": ["x" * 80] * 100})


def test_cv_upload_carries_the_report(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/r", ats=86), "match")
    json.dump(dict(AUDIT, sha256=r["cv_sha256"]), open(os.path.join(base, "t1", "jobs", r["job_id"], "audit.json"), "w"))
    make_client(base, rows=[r])
    server.add_match(r["url"])
    run, out = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("cv", "created")] and server.matches[0]["report"] == REPORT
    assert json.load(open(run["log"], encoding="utf-8"))["records"][0]["report"] == REPORT  # the run log keeps it for the team
    lk = link.Link(server.url, KEY, "desk-1", "test")
    with pytest.raises(ValueError, match="not the CV's ATS Hound score"):
        lk.put_cv(os.path.join(base, "t1", r["cv_file"]), "f" * 32, "cand-1", "t1@example.test", r["url"], r["cv_sha256"], 86,
                  {"overall": 85})
    assert len([c for c in server.calls if c[0] == "PUT"]) == 1


def test_fit_goes_to_the_team_never_the_notes(tmp_path, server):
    base = str(tmp_path)
    urls = [f"https://ex.test/jobs/f{i}" for i in range(3)]
    make_client(base, rows=[row(url=urls[0], status="shortlisted", fit="66", flags="permission ends 2027-01-10; needs Excel; "),
                            row(url=urls[1], status="shortlisted", fit=""),
                            row(url=urls[2], status="shortlisted", fit="49", flags="x" * 200)])
    run, _ = run_sync(server, base)
    sent = {r["url"]: r for _, p, b in server.writes() if p == "/api/agent/sync" for r in b["records"]}
    assert sent[urls[0]]["fit"] == {"score": 66, "verdict": "Good fit", "flags": ["permission ends 2027-01-10", "needs Excel"]}
    assert "fit" not in sent[urls[1]] and sent[urls[2]]["fit"]["verdict"] == "Weak fit"
    assert len(sent[urls[2]]["fit"]["flags"][0]) == 160 and [x["state"] for x in run["results"]] == ["created"] * 3
    assert all("notes" not in r for r in sent.values()) and [m["notes"] for m in server.matches] == ["", "", ""]
    verdicts = [sync.fit_record(dict(fit=str(n), flags=""))["verdict"] for n in (100, 80, 79, 65, 64, 50, 49, 0)]
    assert verdicts == ["Strong fit", "Strong fit", "Good fit", "Good fit", "Fair fit", "Fair fit", "Weak fit", "Weak fit"]
    assert sync.fit_record(dict(fit="101", flags="")) is None and sync.fit_record(dict(fit="7a", flags="")) is None


def test_closed_jobs_go_up_as_close_even_while_paused(tmp_path, server):
    base = str(tmp_path)
    shut = marked(row(url="https://ex.test/jobs/c1", status="closed", notes="found on Greenhouse | posting removed by the employer"), "match")
    never = row(url="https://ex.test/jobs/c2", status="closed", notes="closed before any sync")
    taken = marked(row(url="https://ex.test/jobs/c3", status="closed", notes="gone"), "match")
    make_client(base, rows=[shut, never, taken])
    server.add_match(shut["url"])
    server.add_match(taken["url"], "approved", "a" * 64, applied=True)
    server.people["cand-1"]["mode"] = "paused"
    run, out = run_sync(server, base)
    sent = [r for _, p, b in server.writes() if p == "/api/agent/sync" for r in b["records"]]
    assert [(r["kind"], r["url"], r["reason"]) for r in sent] == [("close", shut["url"], "posting removed by the employer"),
                                                                 ("close", taken["url"], "gone")]
    assert sent[0]["key"] == sync.record_key("cand-1", "close", shut["url"])
    assert [w[2]["stage"] for w in server.writes() if w[1] == "/api/agent/leases"] == ["track"]
    assert [r["state"] for r in run["results"]] == ["updated", "rejected"] and "Send its outcome as a status" in out
    assert (server.matches[0]["closedAt"], server.matches[0]["closedReason"]) == ("2026-12-05T12:00:00Z", "posting removed by the employer")
    got = status_by_url(base)
    assert set(sync.marks(got[shut["url"]])) == {"match", "close"} and sync.marks(got[never["url"]]) == {}
    assert [r["state"] for r in run_sync(server, base)[0]["results"]] == ["rejected"]  # only the refused one goes again


def test_a_job_closed_on_the_platform_gets_no_cv_and_is_never_ready(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/z"), "match")
    make_client(base, rows=[r])
    m = server.add_match(r["url"], "approved")
    m["closedAt"] = "2026-12-05T08:00:00Z"
    run, out = run_sync(server, base)
    assert "closed on the platform" in out and not [c for c in server.calls if c[0] == "PUT"] and run["results"] == []
    m.update(reviewCvId="v1", reviewCvSha256=r["cv_sha256"])
    gate.save_approvals("t1", server.context("cand-1", "t1@example.test"), base)
    ok, why, _ = gate.check(r, gate.load_approvals("t1", base))
    assert not ok and why == "the job was closed on the platform"


def test_application_says_whether_a_cover_letter_went(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/cl", status="applied", submitted_at="2026-12-04T10:00:00Z",
                        confirmation="Thanks", cover_file="jobs/x/Test_Person_Cover_Letter_Example.pdf"), "match", "cv")
    make_client(base, rows=[r])
    server.add_match(r["url"], "approved", r["cv_sha256"])
    run, _ = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("application", "created")] and server.apps[0]["coverLetter"] is True


# ---- service deliverables (deliverables/<service>.json, linkedin.py)
LINKEDIN = {"service": "linkedin", "status": "in_progress", "scoreBefore": 30,
            "detail": {"parts": [{"id": "headline", "label": "Headline", "max": 12, "before": 2, "after": None}]}}


def test_deliverable_rules_match_the_platform():
    ok = lambda **kw: sync.deliverable_problem(dict(LINKEDIN, **kw))
    part = lambda **kw: {"detail": {"parts": [dict(LINKEDIN["detail"]["parts"][0], **kw)]}}
    assert ok() == "" and ok(score=0, note="", fileUrl="") == "" and ok(note=None, score=None) == ""
    assert "unknown fields" in ok(kind="deliverable") and "service" in ok(service="resume") and "status" in ok(status="done")
    assert "score" in ok(score=101) and "scoreBefore" in ok(scoreBefore=True) and "note" in ok(note="x" * 1001)
    assert "note" in ok(note="bad\x07bell") and ok(note=" " + "x" * 1000 + " ") == ""
    for url in ("http://docs.example.test/x", "https://user:pw@docs.example.test/x", "ftp://x", "https://"):
        assert "fileUrl" in ok(fileUrl=url)
    for bad in (part(id="Headline"), part(id=7), part(max=0), part(max=101), part(before=13), part(after=-1), part(label="L" * 61),
                {"detail": {"parts": []}}, {"detail": {"parts": [LINKEDIN["detail"]["parts"][0]] * 21}},
                {"detail": {"parts": LINKEDIN["detail"]["parts"], "extra": 1}}, {"detail": []}):
        assert "part" in ok(**bad)
    a = dict(LINKEDIN)
    b = dict(reversed(list(LINKEDIN.items())))  # same content, other key order: same key
    assert sync.deliverable_key("cand-1", a) == sync.deliverable_key("cand-1", b)
    assert sync.deliverable_key("cand-1", dict(a, score=31)) != sync.deliverable_key("cand-1", a)
    assert sync.deliverable_key("cand-2", a) != sync.deliverable_key("cand-1", a)
    body = json.dumps(a, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    content = hashlib.sha256(body.encode()).hexdigest()
    assert sync.deliverable_key("cand-1", dict(a, key="ignored")) == hashlib.sha256(
        f"v2|cand-1|deliverable|linkedin|{content}".encode()).hexdigest()[:32]
    with pytest.raises(ValueError):
        sync.save_deliverable("unused", dict(LINKEDIN, status="done"))


def test_deliverables_sync_once_per_change(tmp_path, server):
    base = str(tmp_path)
    make_client(base)
    cdir = os.path.join(base, "t1")
    sync.save_deliverable(cdir, LINKEDIN)
    run, out = run_sync(server, base, dry_run=True)
    assert "deliverable linkedin: in_progress" in out and server.writes() == []
    run, out = run_sync(server, base)
    sent = [r for _, p, b in server.writes() if p == "/api/agent/sync" for r in b["records"]]
    assert [(r["kind"], r["service"], r["status"], r["candidateId"]) for r in sent] == [("deliverable", "linkedin", "in_progress", "cand-1")]
    assert "url" not in sent[0] and sent[0]["key"] == sync.deliverable_key("cand-1", sent[0])
    assert [w[2]["stage"] for w in server.writes() if w[1] == "/api/agent/leases"] == ["tailor"] and not server.leases
    assert run["results"][0]["state"] == "updated" and server.deliverables["linkedin"]["scoreBefore"] == 30
    assert json.load(open(os.path.join(cdir, "sync", "deliverables.json"))) == {"linkedin": sent[0]["key"]}
    assert run_sync(server, base)[0]["results"] == []  # nothing new
    sync.save_deliverable(cdir, dict(LINKEDIN, status="delivered", score=88, note="Your new headline and About are live."))
    run, out = run_sync(server, base, dry_run=True)
    assert "deliverable linkedin: delivered score 88 (before 30)" in out
    run, _ = run_sync(server, base)
    saved = server.deliverables["linkedin"]
    assert run["results"][0]["state"] == "updated" and (saved["score"], saved["scoreBefore"], saved["status"]) == (88, 30, "delivered")
    # files the platform would refuse stay here, with the reason
    open(os.path.join(cdir, "deliverables", "cover-letter.json"), "w").write(json.dumps({"service": "cover-letter", "status": "done"}))
    open(os.path.join(cdir, "deliverables", "cv.json"), "w").write("{not json")
    open(os.path.join(cdir, "deliverables", "interview.json"), "w").write(json.dumps(dict(LINKEDIN)))
    run, out = run_sync(server, base)
    assert run["results"] == [] and "status must be one of" in out and "not readable JSON" in out
    assert "holds the linkedin deliverable" in out
    for name in ("cover-letter", "cv", "interview"):
        os.remove(os.path.join(cdir, "deliverables", name + ".json"))
    # a paused service: deliverables wait, like all new work
    sync.save_deliverable(cdir, dict(LINKEDIN, status="delivered", score=90))
    server.people["cand-1"]["mode"] = "paused"
    run, out = run_sync(server, base)
    assert run["results"] == [] and "only outcomes, employer emails and closed jobs" in out and server.deliverables["linkedin"]["score"] == 88


# ---- LinkedIn profile score (linkedin.py)
LI_RECORD = ("## Proof I can use\nTitles: Recruiting Coordinator (Harbour Ltd), HR Assistant (Example Team), Shop Assistant (Corner Shop)\n"
             "- Recruiting Coordinator | Harbour Ltd | 2024 - 2026: scheduled 40 interviews a week across 12 open roles\n"
             "- HR Assistant | Example Team | 2023: onboarding checklists for 25 new starters\n"
             "- Cut time-to-hire by 30% (not confirmed yet)\n")
FACTS = dict(date="2026-12-06", banner_custom="yes", banner_positioning="yes", banner_contact="no", photo="yes", photo_recent="yes",
             photo_face="no", featured="2", top_skills="Interview scheduling; Excel; Cooking", top_skills_endorsed="3",
             recommendations="3", last_activity="2026-11-20", custom_url="yes", contact_link="no", same_handle="yes")
HEADLINE = ("Recruiting coordinator for busy hiring teams | Scheduled 40 interviews a week across 12 open roles, with reminders "
            "and reschedules handled")
ABOUT = ("Interviews slip and you lose good candidates. You pick the panel and the times; I book it and keep everyone posted.\n\n"
         "At Harbour Ltd I scheduled 40 interviews a week across 12 open roles and kept every candidate record current. "
         "Before that I prepared onboarding checklists for 25 new starters at Example Team.\n\n"
         "If your team needs interviews booked and candidates looked after, message me here.")
SCOPE = "Interview scheduling for 12 open roles."


def snapshot(base, which, facts=None, headline=HEADLINE, about=ABOUT, scope=SCOPE, extra=""):
    d = os.path.join(base, "t1", "linkedin")
    os.makedirs(d, exist_ok=True)
    text = (f"# LinkedIn profile: Test Person ({which})\n<!-- help: date: and featured: inside a comment are ignored -->\n"
            + "".join(f"{k}: {v}\n" for k, v in (facts or FACTS).items())
            + f"\n## Headline\n{headline}\n\n## About\n{about}\n\n## Current role\n"
            "Recruiting Coordinator | Harbour Ltd | Jan 2024 - present\n" + (scope + "\n" if scope else "")
            + "- Scheduled 40 interviews a week for hiring managers.\n- Kept candidate records current for 12 open roles.\n\n"
            "## Experience\n### HR Assistant | Example Team | 2023 - 2023\n- Prepared onboarding checklists for 25 new starters.\n"
            "- Helped prepare weekly reports.\n### Shop Assistant | Corner Shop | 2010 - 2014\n- Served customers.\n- Ran the till.\n" + extra)
    open(os.path.join(d, which + ".md"), "w", encoding="utf-8").write(text)
    return os.path.join(d, which + ".md")


def li_client(base):
    make_client(base)
    open(os.path.join(base, "t1", "record.md"), "w").write(LI_RECORD)
    snapshot(base, "before", headline="Recruiting Coordinator", about="", scope="")
    snapshot(base, "after")
    return core.read_profile("t1", base)


def test_linkedin_score_is_fixed_rules(tmp_path):
    base = str(tmp_path)
    profile = li_client(base)
    after = linkedin.score(linkedin.read_snapshot(os.path.join(base, "t1", "linkedin", "after.md")), profile)
    assert {k: v[0] for k, v in after.items()} == {
        "headline": 12, "about_open": 10, "about_body": 10, "featured": 5, "banner": 4, "photo": 4, "current_role": 10,
        "experience_depth": 4, "skills": 5, "recommendations": 8, "activity": 5, "contact": 4}
    assert linkedin.total(after) == 81 and sum(top for _, _, top in linkedin.PARTS) == 100
    assert "Shop Assistant" in after["experience_depth"][1][0] and "Cooking" in " ".join(after["skills"][1])
    before = linkedin.score(linkedin.read_snapshot(os.path.join(base, "t1", "linkedin", "before.md")), profile)
    assert before["headline"] == (0, ["the headline is only the job title"]) and before["about_open"][0] == 0
    assert before["current_role"][0] == 8 and linkedin.total(before) == 47
    # each rule on its own
    snap = lambda **kw: linkedin.score(linkedin.read_snapshot(snapshot(base, "after", **kw)), profile)
    assert snap(headline="Recruiting coordinator for hiring teams")["headline"][0] == 4  # short, no number
    assert snap(headline="x" * 221 + " 4 for")["headline"][1][0].endswith("over LinkedIn's 220")
    assert snap(about="Test Person is passionate about hiring. " * 9)["about_open"] == (
        0, ["opens with the client's own name or a bio about them", "cliché in the first lines: passionate",
            "the first lines do not speak to the reader (no 'you')"])
    assert snap(scope="Responsible for interview scheduling.")["current_role"] == (8, ["duties, not outcomes: responsible for"])
    assert snap(facts=dict(FACTS, banner_custom="no"))["banner"][0] == 0  # positioning and contact need a custom banner
    assert snap(facts=dict(FACTS, photo="no"))["photo"][0] == 0
    assert snap(facts=dict(FACTS, last_activity="none"))["activity"] == (0, ["no posts or comments"])
    assert snap(facts=dict(FACTS, last_activity="2026-11-29"))["activity"] == (10, [])
    assert snap(facts=dict(FACTS, last_activity="2026-10-01"))["activity"][0] == 0


@pytest.mark.parametrize("change, message", [
    (lambda f: f.pop("date"), "date: the day the profile was read"),
    (lambda f: f.update(colour="blue"), "unknown fact colour"),
    (lambda f: f.update(photo="maybe"), "photo: write yes or no"),
    (lambda f: f.update(featured="three"), "featured: a whole number"),
    (lambda f: f.update(top_skills="a; b; c; d"), "list only the first three"),
    (lambda f: f.update(top_skills="a; b"), "more endorsed skills than top skills"),
    (lambda f: f.update(last_activity="2026-12-07"), "after the date the profile was read"),
])
def test_linkedin_snapshot_refuses_bad_facts(tmp_path, change, message):
    base = str(tmp_path)
    li_client(base)
    facts = dict(FACTS)
    change(facts)
    with pytest.raises(SystemExit, match=message):
        linkedin.read_snapshot(snapshot(base, "after", facts=facts))


def test_linkedin_snapshot_refuses_bad_sections(tmp_path):
    base = str(tmp_path)
    li_client(base)
    with pytest.raises(SystemExit, match="unknown section ## Skills"):
        linkedin.read_snapshot(snapshot(base, "after", extra="\n## Skills\nExcel\n"))
    path = snapshot(base, "after")
    text = open(path, encoding="utf-8").read()
    open(path, "w", encoding="utf-8").write(text.replace("Recruiting Coordinator | Harbour Ltd | Jan 2024 - present", "Recruiting Coordinator"))
    with pytest.raises(SystemExit, match="Title \\| Company \\| dates"):
        linkedin.read_snapshot(path)
    open(path, "w", encoding="utf-8").write(text.replace("### HR Assistant", "Some words first\n### HR Assistant"))
    with pytest.raises(SystemExit, match="before its first"):
        linkedin.read_snapshot(path)
    open(path, "w", encoding="utf-8").write(text.replace("featured: 2", "featured 2"))
    with pytest.raises(SystemExit, match="not a `key: value` fact: featured 2"):
        linkedin.read_snapshot(path)


@pytest.mark.parametrize("headline, about, expect", [
    (HEADLINE.replace("40 interviews", "30% faster hiring and 40 interviews"), ABOUT, "marked NOT confirmed in record.md: 30%"),
    (HEADLINE.replace("40 interviews", "55 interviews"), ABOUT, "numbers not in record.md's Proof I can use: 55"),
    (HEADLINE, ABOUT.replace("Before that", "Before that — briefly —"), "humanise: em dashes"),
    (HEADLINE, ABOUT.replace("Before that", "I hold Stamp 1G. Before that"), "remove visa / Stamp"),
    (HEADLINE, ABOUT.replace("Before that I prepared", "Before that I leveraged"), 'AI-sounding word "leverag"'),
    ("x" * 221 + " for 40 interviews", ABOUT, "headline is 239 characters"),
])
def test_linkedin_deliver_refuses_what_record_md_does_not_prove(tmp_path, headline, about, expect, capsys):
    base = str(tmp_path)
    li_client(base)
    snapshot(base, "after", headline=headline, about=about)
    assert linkedin.main(["deliver", "t1", "--base", base]) == 1
    assert expect in capsys.readouterr().out
    assert not os.path.exists(sync.deliverable_path(os.path.join(base, "t1"), "linkedin"))


def test_linkedin_deliver_needs_a_better_profile_and_real_titles(tmp_path):
    base = str(tmp_path)
    li_client(base)
    before, after = (linkedin.read_snapshot(os.path.join(base, "t1", "linkedin", w + ".md")) for w in ("before", "after"))
    assert linkedin.problems("t1", before, after, base) == []
    assert linkedin.problems("t1", after, after, base) == ["after score 81 is not above the before score 81"]
    weak = linkedin.read_snapshot(snapshot(base, "after", facts=dict(FACTS, featured="0")))
    assert linkedin.problems("t1", before, weak, base)[0] == "after score 76 is below 80"
    path = snapshot(base, "after")
    text = open(path, encoding="utf-8").read()  # read first: open(path, "w") empties the file
    open(path, "w", encoding="utf-8").write(text.replace("### HR Assistant", "### HR Manager"))
    assert linkedin.problems("t1", before, linkedin.read_snapshot(path), base) == [
        "job titles that are not record.md titles: HR Manager"]
    os.remove(os.path.join(base, "t1", "record.md"))
    assert "record.md is missing" in linkedin.problems("t1", before, after, base)[0]


def test_linkedin_start_deliver_and_sync(tmp_path, server, capsys):
    base = str(tmp_path)
    li_client(base)
    cdir = os.path.join(base, "t1")
    assert linkedin.main(["start", "t1", "--base", base]) == 0
    saved = json.load(open(sync.deliverable_path(cdir, "linkedin"), encoding="utf-8"))
    assert (saved["status"], saved["scoreBefore"], "score" in saved) == ("in_progress", 47, False)
    assert [p["after"] for p in saved["detail"]["parts"]] == [None] * 12 and sync.deliverable_problem(saved) == ""
    assert linkedin.main(["deliver", "t1", "--base", base, "--note", " Your new headline and About are live. ",
                          "--file-url", "https://docs.example.test/rewrite"]) == 0
    saved = json.load(open(sync.deliverable_path(cdir, "linkedin"), encoding="utf-8"))
    assert (saved["status"], saved["score"], saved["scoreBefore"], saved["note"], saved["fileUrl"]) == (
        "delivered", 81, 47, "Your new headline and About are live.", "https://docs.example.test/rewrite")
    assert saved["detail"]["parts"][0] == {"id": "headline", "label": "Headline", "max": 12, "before": 0, "after": 12}
    assert "PASS" in capsys.readouterr().out
    with pytest.raises(SystemExit, match="already delivered"):
        linkedin.main(["start", "t1", "--base", base])
    with pytest.raises(SystemExit, match="fileUrl must be an https link"):
        linkedin.main(["deliver", "t1", "--base", base, "--file-url", "http://docs.example.test/rewrite"])
    with pytest.raises(SystemExit, match="go with deliver only"):
        linkedin.main(["start", "t1", "--base", base, "--note", "x"])
    assert linkedin.main(["report", "t1", "--base", base]) == 0
    report = open(os.path.join(cdir, "linkedin", "report.md"), encoding="utf-8").read()
    assert "Before (2026-12-06): 47 / 100. After (2026-12-06): 81 / 100." in report and "| Headline | 12 | 0 | 12 | - |" in report
    assert "Yes: run python linkedin.py deliver." in report
    run, _ = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("deliverable", "updated")]
    assert server.deliverables["linkedin"]["score"] == 81 and server.deliverables["linkedin"]["detail"]["parts"][11]["id"] == "contact"
    for name in ("before.md", "after.md"):
        os.remove(os.path.join(cdir, "linkedin", name))
    capsys.readouterr()
    assert linkedin.main(["new", "t1", "--base", base]) == 0 and linkedin.main(["new", "t1", "--base", base]) == 0
    assert capsys.readouterr().out.splitlines()[-1].startswith("kept ")
    with pytest.raises(SystemExit, match="date: the day the profile was read"):
        linkedin.main(["score", "t1", "before", "--base", base])  # the template must be filled in first
    with pytest.raises(SystemExit, match="no client folder"):
        linkedin.main(["score", "nobody", "--base", base])


# ---- vendored tools read no one's personal files
def test_vendored_tools_read_no_personal_files():
    from applydesk.vendor import resume_audit
    vendor = os.path.join(ROOT, "applydesk", "vendor")
    assert resume_audit.DEFAULT_FACTS is None
    assert os.path.normcase(os.path.dirname(resume_audit.DICT_PATH)) == os.path.normcase(vendor) and os.path.isfile(resume_audit.DICT_PATH)
    rep = resume_audit.audit(os.path.join(ROOT, "clients", "demo-nora", "base_resume.md"), "Recruiting coordinator. " * 30,
                             "Recruiting Coordinator")
    assert "No official record found (record.md); truth check skipped." in rep["fixes"]
    for name in os.listdir(vendor):
        if name.endswith(".py"):
            code = open(os.path.join(vendor, name), encoding="utf-8").read().split('"""', 2)[-1]  # after the header
            assert "expanduser" not in code and ".claude" not in code and "job-hunt-cloud" not in code, name


# ---- past applications, employer emails and paid services (contract data rules 8 and 9)
def past(base, url, status="rejected", sent="2026-10-01", on="2026-10-12", cv=True, ats=70, **kw):
    """A row for an application sent before the client joined (status.csv past = yes), its CV scored or not."""
    r = tailored(base, url, ats=ats) if cv else row(url=url)
    r.update(status=status, status_on=on if status != "applied" else "", submitted_at=sent, past="yes", source="Indeed", **kw)
    return r


def email_row(r, category="rejection", on="2026-10-12", mid="<m1@ex.test>", subject="Your application", sender="Example"):
    return dict(job_id=r["job_id"], received_on=on, category=category, sender=sender, subject=subject, message_id=mid, synced="")


def sent_records(server, kind):
    return [rec for m, p, b in server.writes() if p == "/api/agent/sync" for rec in b["records"] if rec["kind"] == kind]


def test_past_application_goes_up_with_its_cv_outcome_and_emails(tmp_path, server):
    base = str(tmp_path)
    a, b = "https://ex.test/jobs/past-a", "https://ex.test/jobs/past-b"
    ra = past(base, a)  # CV scored 70: below the floor, but it was already sent
    rb = past(base, b, status="applied", cv=False, sent="2026-09-30T23:30:00Z", confirmation="Thanks for applying")
    make_client(base, rows=[ra, rb])
    core.write_emails("t1", [email_row(ra), email_row(rb, "received", "2026-12-01", "<m2@ex.test>")], base)
    run, out = run_sync(server, base)
    assert run["errors"] == [] and "joined 2026-12-01" in out and "Application support to 2027-03-01 (82 days left)" in out
    apps = sent_records(server, "application")
    got = {x["url"]: x for x in apps}
    assert got[a]["past"] is True and (got[a]["submittedOn"], got[a]["status"], got[a]["statusOn"]) == ("2026-10-01", "rejected", "2026-10-12")
    assert got[a]["cvSha256"] == ra["cv_sha256"] and "coverLetter" not in got[a] and "followUpOn" not in got[a]
    assert got[b]["submittedOn"] == "2026-10-01" and got[b]["status"] == "submitted" and "statusOn" not in got[b]  # Irish date
    assert "cvSha256" not in got[b] and got[b]["notes"] == "Sent via Indeed before joining GradHarbour. Confirmation: Thanks for applying"
    assert sent_records(server, "status") == []  # the past application carried its outcome
    assert [m["reviewCvAtsScore"] for m in server.matches if m["url"] == a] == [70]
    assert {x["url"]: x["category"] for x in sent_records(server, "email")} == {a: "rejection", b: "received"}
    assert [x["receivedOn"] for x in sent_records(server, "email")] == ["2026-10-12", "2026-12-01"]
    assert {x["status"] for x in server.apps} == {"rejected", "submitted"} and len(server.emails) == 2
    got = {u: set(sync.marks(r)) for u, r in status_by_url(base).items()}
    assert got == {a: {"match", "cv", "application", "status"}, b: {"match", "application"}}
    assert all(e["synced"] for e in core.read_emails("t1", base))
    # a second run sends nothing
    calls = len(server.writes())
    run2, out2 = run_sync(server, base)
    assert run2["results"] == [] and run2["skips"] == [] and len(server.writes()) == calls
    # a later outcome of a past application goes up as a status of its own
    rows = core.read_status("t1", base)
    for r in rows:
        if r["url"] == b:
            r.update(status="interview", status_on="2026-12-05")
    core.write_status("t1", rows, base)
    run3, _ = run_sync(server, base)
    assert [(x["url"], x["status"]) for x in sent_records(server, "status")] == [(b, "interview")]
    assert [r["state"] for r in run3["results"]] == ["updated"]


def test_past_application_held_back_until_its_data_is_right(tmp_path, server):
    base = str(tmp_path)
    u = [f"https://ex.test/jobs/hold-{x}" for x in "abcdef"]
    rows = [past(base, u[0], sent="2026-12-02"),                       # after the day the person joined
            past(base, u[1], on=""),                                   # no date for the outcome
            past(base, u[2], on="2026-09-30"),                         # outcome before it was sent
            past(base, u[3], sent=""),                                 # no sent date
            past(base, u[4]),
            past(base, u[5], status="applied", cv=False)]
    rows[4]["ats_score"] = ""                                          # a CV with no ATS Hound score
    make_client(base, rows=rows)
    core.write_emails("t1", [email_row(rows[0], mid="<x@ex.test>"), email_row(rows[5], "spam", mid="<y@ex.test>"),
                             dict(email_row(rows[5], mid="<z@ex.test>"), job_id="0123456789")], base)
    run, out = run_sync(server, base)
    why = {(s["job_id"], s["kind"]): s["reason"] for s in run["skips"]}
    jid = [r["job_id"] for r in rows]
    assert "after the day this person joined (2026-12-01)" in why[(jid[0], "application")]
    assert "status_on" in why[(jid[1], "application")] and "status_on" in why[(jid[2], "application")]
    assert "submitted_at must be a date" in why[(jid[3], "application")]
    assert why[(jid[4], "cv")] == "the CV has no ATS Hound score" and why[(jid[4], "application")] == "waits for its match"
    assert "category must be one of" in why[(jid[5], "email")] and why[("0123456789", "email")].startswith("emails.csv names")
    assert why[(jid[0], "email")] == "waits for its application"
    assert [x["url"] for x in sent_records(server, "application")] == [u[5]]
    # an old job whose application cannot go up sends nothing: its match alone would ask the team to decide on it
    for j in jid[:5]:
        assert why[(j, "match")].startswith("its past application is held back: ")
    assert [x["url"] for x in sent_records(server, "match")] == [u[5]] and not sent_records(server, "cv")
    assert "held back application" in out


def test_no_live_paid_service_holds_new_work_but_not_outcomes(tmp_path, server):
    base = str(tmp_path)
    a, b, c = "https://ex.test/jobs/s-a", "https://ex.test/jobs/s-b", "https://ex.test/jobs/s-c"
    rb = marked(tailored(base, b, status="offer", submitted_at="2026-12-01"), "match", "cv", "application")
    make_client(base, rows=[row(url=a, status="shortlisted"), rb, past(base, c)])
    server.add_match(b, "approved", rb["cv_sha256"], applied=True)
    core.write_emails("t1", [email_row(rb, "offer", "2026-12-06")], base)
    server.people["cand-1"]["services"] = []
    run, out = run_sync(server, base)
    assert "paid services: none live" in out
    held = {(s["job_id"], s["kind"]) for s in run["skips"] if "no live paid service" in s["reason"]}
    assert held == {(core.job_id(a), "match"), (core.job_id(c), "match"), (core.job_id(c), "cv"), (core.job_id(c), "application")}
    assert [w[2]["stage"] for w in server.writes() if w[1] == "/api/agent/leases"] == ["track"]
    assert {(x["kind"], x["url"]) for x in sent_records(server, "status") + sent_records(server, "email")} == {("status", b), ("email", b)}
    # the platform's own 409 (the context said the service was live) is held back too, never marked
    server.people["cand-1"]["services"] = [dict(service="job-search", label="Job search", expiresOn="2027-01-01", daysLeft=20)]
    server.reject[core.url_key(a)] = (409, "This person has no live paid service for this work (it ended, was removed or "
                                           "was never given): it needs Application support or Job search. Do no new work for them.")
    run2, out2 = run_sync(server, base)
    assert [r for r in run2["results"] if r["kind"] == "match" and r["state"] == "rejected"] == []
    assert any(s["kind"] == "match" and "it needs Application support" in s["reason"] for s in run2["skips"])
    assert "held back match" in out2 and "rejected match" not in out2 and not sync.marks(status_by_url(base)[a])


def test_roster_shows_paid_services(tmp_path, server, capsys):
    base = str(tmp_path)
    make_client(base, rows=[])
    lines = []
    sync.roster(link.Link(server.url, KEY, "desk-1", "test"), base, out=lines.append)
    text = "\n".join(lines)
    assert "paid services: Application support to 2027-03-01 (82 days left)" in text
    server.people["cand-1"]["services"] = []  # off the roster: no live paid service
    lines.clear()
    sync.roster(link.Link(server.url, KEY, "desk-1", "test"), base, out=lines.append)
    assert "0 people" in lines[0] and "no live paid service" in "\n".join(lines) and "t1" in lines[-1]


# ---- final review: needsPerson reaches the website, guard runs on what sync sends
def test_sync_sends_needs_person_for_the_roles_a_person_must_finish_and_never_a_route(tmp_path, server):
    base = str(tmp_path)
    rows = [row(url="https://ex.test/jobs/a", status="shortlisted", needs_person="captcha"),
            row(url="https://ex.test/jobs/b", status="shortlisted", needs_person="sign-in"),
            row(url="https://ex.test/jobs/c", status="shortlisted", needs_person="job-board"),   # not a reason: the site decides
            row(url="https://ex.test/jobs/d", status="shortlisted", needs_person="bogus"),
            row(url="https://ex.test/jobs/e", status="shortlisted")]
    make_client(base, rows=rows)
    run_sync(server, base)
    sent = {r["url"]: r for m, p, b in server.writes() if p == "/api/agent/sync" for r in b["records"]}
    assert sent["https://ex.test/jobs/a"]["needsPerson"] == "captcha" and sent["https://ex.test/jobs/b"]["needsPerson"] == "sign-in"
    for u in "cde":
        assert "needsPerson" not in sent["https://ex.test/jobs/" + u]
    assert all("route" not in r for r in sent.values())


def test_sync_guards_a_cloud_folder_before_sending(tmp_path, server):
    base = str(tmp_path)
    make_client(base, rows=[row(url="https://ex.test/jobs/a", status="shortlisted")])
    open(os.path.join(base, "t1", ".candidate"), "w").write("cand-9\n")  # a folder prepared for someone else
    run, out = run_sync(server, base)
    assert any("guard" in e and "cand-9" in e for e in run["errors"]) and server.writes() == []
    open(os.path.join(base, "t1", ".candidate"), "w").write("cand-1\n")
    run, out = run_sync(server, base)
    assert run["errors"] == [] and server.writes()


# ---- the Word CV (founder rule, 15 Dec 2026: application forms get the tailored .docx, not the PDF)
def word_file(names=("[Content_Types].xml", "word/document.xml")):
    import io
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for n in names:
            z.writestr(n, "<w:document/>")
    return buf.getvalue()


def with_word(base, r, data=None):
    """Put the Word copy tailor.py writes (same stem as the PDF) next to the row's PDF."""
    path = os.path.join(base, "t1", r["cv_file"][:-4] + ".docx")
    open(path, "wb").write(word_file() if data is None else data)
    return path


def test_docx_check_matches_the_platform():
    assert link.docx_complete(word_file())
    assert not link.docx_complete(word_file(("[Content_Types].xml", "word/styles.xml")))
    assert not link.docx_complete(PDF) and not link.docx_complete(b"PK\x03\x04")


def test_sync_sends_the_word_cv_after_its_pdf_once(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/w1"), "match")
    path = with_word(base, r)
    make_client(base, rows=[r])
    server.add_match(r["url"])
    run, out = run_sync(server, base)
    writes = [(m, p) for m, p, _ in server.writes() if "/api/agent/cv" in p]
    vid = server.matches[0]["reviewCvId"]
    assert writes == [("PUT", "/api/agent/cv"), ("POST", f"/api/agent/cv/{vid}/docx")], "the PDF first, then its Word copy"
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("cv", "created"), ("docx", "created")]
    sha = hashlib.sha256(open(path, "rb").read()).hexdigest()
    assert server.words[vid] == (sha, "Test_Person_CV_Example.docx")
    headers = [h for m, p, _, h in server.calls if p.endswith("/docx")][0]
    assert headers["content-type"] == link.DOCX_TYPE and headers["x-content-sha256"] == sha
    assert set(sync.marks(status_by_url(base)[r["url"]])) == {"match", "cv", "docx"}
    run2, _ = run_sync(server, base)
    assert run2["results"] == [] and len([c for c in server.calls if c[1].endswith("/docx")]) == 1, "never sent twice"


def test_a_word_cv_for_a_pdf_already_on_the_platform_uses_its_id(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/w2"), "match", "cv")
    with_word(base, r)
    make_client(base, rows=[r])
    m = server.add_match(r["url"], sha=r["cv_sha256"])
    server.ledger["e" * 32] = ("cand-1", "cv", m["reviewCvId"])  # the PDF went up in an earlier run
    run, _ = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("docx", "created")]
    assert [p for m_, p, _ in server.writes() if "/api/agent/cv" in p] == [f"/api/agent/cv/{m['reviewCvId']}/docx"]


def test_a_bad_or_missing_word_cv_holds_back_only_itself(tmp_path, server):
    base = str(tmp_path)
    bad = marked(tailored(base, "https://ex.test/jobs/w3"), "match")
    with_word(base, bad, b"not a word file")
    none = marked(tailored(base, "https://ex.test/jobs/w4"), "match")
    make_client(base, rows=[bad, none])
    server.add_match(bad["url"])
    server.add_match(none["url"])
    run, out = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("cv", "created"), ("cv", "created")]
    assert not [c for c in server.calls if c[1].endswith("/docx")]
    reasons = {s["job_id"]: s["reason"] for s in run["skips"] if s["kind"] == "docx"}
    assert reasons == {bad["job_id"]: "the Word CV is not a complete .docx"}
    assert sync.marks(status_by_url(base)[bad["url"]]).keys() == {"match", "cv"}


def test_no_word_cv_once_the_application_is_recorded(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/w5"), "match", "cv")
    with_word(base, r)
    make_client(base, rows=[r])
    server.add_match(r["url"], "approved", r["cv_sha256"], applied=True)
    run, _ = run_sync(server, base)
    assert run["results"] == [] and not [c for c in server.calls if c[1].endswith("/docx")]


# ---- the cover letter's text goes with its CV (audit 16 Dec 2026, item 42: it was lost before the form was filled)
def with_cover(base, r, text="# Cover letter\n\nDear team,\n\nI would **love** to join [Example](https://example.com).\n\nTest Person\n"):
    jdir = os.path.join(base, "t1", "jobs", r["job_id"])
    open(os.path.join(jdir, "cover.md"), "w", encoding="utf-8").write(text)
    r["cover_file"] = f"jobs/{r['job_id']}/cover.pdf"
    open(os.path.join(jdir, "cover.pdf"), "wb").write(PDF)
    return r


def test_sync_sends_the_cover_letter_text_after_its_cv_once(tmp_path, server):
    base = str(tmp_path)
    r = with_cover(base, marked(tailored(base, "https://ex.test/jobs/c1"), "match"))
    make_client(base, rows=[r])
    server.add_match(r["url"])
    run, out = run_sync(server, base)
    vid = server.matches[0]["reviewCvId"]
    writes = [(m, p) for m, p, _ in server.writes() if "/api/agent/cv" in p]
    assert writes == [("PUT", "/api/agent/cv"), ("POST", f"/api/agent/cv/{vid}/cover-letter")]
    assert server.covers[vid] == "Cover letter\n\nDear team,\n\nI would love to join Example.\n\nTest Person"
    assert set(sync.marks(status_by_url(base)[r["url"]])) == {"match", "cv", "cover"}
    run2, _ = run_sync(server, base)
    assert run2["results"] == [] and len([c for c in server.calls if c[1].endswith("/cover-letter")]) == 1, "never sent twice"


def test_a_cover_letter_for_a_cv_already_on_the_platform_uses_its_id(tmp_path, server):
    base = str(tmp_path)
    r = with_cover(base, marked(tailored(base, "https://ex.test/jobs/c2"), "match", "cv"))
    make_client(base, rows=[r])
    m = server.add_match(r["url"], sha=r["cv_sha256"])
    server.ledger["f" * 32] = ("cand-1", "cv", m["reviewCvId"])
    run, _ = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("cover", "created")]


def test_a_missing_cover_text_holds_back_only_the_letter(tmp_path, server):
    base = str(tmp_path)
    r = marked(tailored(base, "https://ex.test/jobs/c3"), "match")
    r["cover_file"] = f"jobs/{r['job_id']}/cover.pdf"
    make_client(base, rows=[r])
    server.add_match(r["url"])
    run, _ = run_sync(server, base)
    assert [(x["kind"], x["state"]) for x in run["results"]] == [("cv", "created")]
    assert any(s["kind"] == "cover" and "missing" in s["reason"] for s in run["skips"])
