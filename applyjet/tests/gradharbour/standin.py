"""A small stand-in for GradHarbour's agent link, for computers without a copy of GradHarbour's code (GRADHARBOUR_CODE).

Written from the contract (../docs/AGENT-LINK.md in the website's repo): the same addresses, answers, order of checks and test
commands (POST /__test) as server.mjs, everything in memory, on 127.0.0.1 only. It is NOT GradHarbour's code: a passed test says
that our side keeps to the contract as we understand it, and no more. Used by tests/test_gradharbour.py.

  server, info = start()      info: {"url", "key", "control"}

What it does not have: the beat, orders, the scores of roles and the services' pages. tests/test_gradharbour_run.py needs the real code.
"""
import base64
import datetime as dt
import hashlib
import json
import pathlib
import re
import secrets
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "tools"))
import db  # noqa: E402  TRACKING and link_key: the contract's rules for "the same job"
import ws  # noqa: E402

STAGE = {"match": "find", "cv": "tailor", "application": "apply", "status": "track", "email": "track", "close": "track"}
SERVICES = {"match": ("application-support", "job-search"), "cv": ("application-support",), "application": ("application-support",)}
LABELS = {"application-support": "Application Support", "job-search": "Job Search", "linkedin": "LinkedIn Profile"}
OUTCOMES = ("submitted", "interview", "offer", "rejected", "withdrawn")


class Refused(Exception):
    def __init__(self, status, error):
        super().__init__(error)
        self.status = status


def need(ok, status, error):
    if not ok:
        raise Refused(status, error)


def now(seconds=0):
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=seconds)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def clean(url):
    """The link without tracking parameters."""
    u = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((*u[:3], "&".join(x for x in u.query.split("&") if not db.TRACKING.fullmatch(x.partition("=")[0])), ""))


class File(bytes):
    """The customer's own CV. id: which one it is, sent with it as X-CV-Id."""
    @property
    def id(self):
        return "cv-" + hashlib.sha256(self).hexdigest()[:12]


def day(text):
    try:
        return "2020-01-01" <= dt.date.fromisoformat(text).isoformat()
    except (TypeError, ValueError):
        return False


class GradHarbour:
    """People, keys, leases and the ledger of records that were sent."""

    def __init__(self):
        self.people, self.agents, self.leases, self.ledger, self.queue, self.faults, self.lock = {}, {}, {}, {}, {}, [], threading.RLock()
        self.runs_left = 50                                      # the owner's daily limit: a new find lease is one run

    # ---- the rules for everybody
    def person(self, id, email):
        p = self.people.get(id)
        need(p and str(email or "").lower() == p["email"].lower(), 404, "No person with this candidate id and email.")
        return p

    def live(self, p):
        """Paid services that have not ended."""
        return [{"service": s, "label": LABELS[s], "purchasedOn": start, "expiresOn": end, "daysLeft": 1} for s, (start, end) in p["services"].items() if end >= ws.today()]

    def allowed(self, p, kind, ended):
        need(not p["deleting"], 409, "This person asked for their data to be deleted. Stop all work for them.")
        need(p["mode"] != "withdrawn", 409, "Application Support is stopped for this person. Stop all work for them.")
        if kind in SERVICES:
            need(p["mode"] == "active", 409, "This person's application service is not on. Do no new work for them.")
            need(any(s["service"] in SERVICES[kind] for s in self.live(p)), ended, "This person has no live paid service for this work.")

    def lease(self, agent, data, release):
        kind = next((k for k, stage in STAGE.items() if stage == data["stage"]), None)
        need(kind, 422, "Choose a stage: find, tailor, apply or track.")
        p, held = self.person(data["candidateId"], data["email"]), self.leases.get((data["candidateId"], data["stage"]))
        if release:
            if held and held[0] == agent:
                del self.leases[p["id"], data["stage"]]
            return {"released": True}
        self.allowed(p, kind, 409)
        need(60 <= data.get("seconds", 900) <= 3600, 422, "Hold a lease for 60 to 3600 seconds.")
        ours = held and held[1] > now() and held[0] == agent
        need(ours or not held or held[1] <= now(), 409, f"Agent {held and held[0]} holds the {data['stage']} step for this person until {held and held[1]}.")
        if data["stage"] == "find" and not ours:
            need(self.runs_left, 429, "Today's limit of cloud runs is reached, so no new customer run starts until tomorrow (Irish time).")
            self.runs_left -= 1
        self.leases[p["id"], data["stage"]] = (agent, now(data.get("seconds", 900)))
        return {"lease": {"candidateId": p["id"], "stage": data["stage"], "agent": agent, "expiresAt": self.leases[p["id"], data["stage"]][1]}}

    def begin(self, agent, key, kind, id, email):
        """Checks that every record goes through: (person, the id it had when it was sent before)."""
        need(re.fullmatch("[0-9a-f]{32}", key or ""), 422, "Send a record key of 32 hex characters.")
        need(kind in STAGE, 422, "Unknown kind of record.")
        p = self.person(id, email)
        before = self.ledger.get(key)
        need(not before or before[:2] == (id, kind), 409, "This key was used for another record.")
        self.allowed(p, kind, 403)
        held = self.leases.get((id, STAGE[kind]))
        need(held and held[0] == agent and held[1] > now(), 409, f"Take the {STAGE[kind]} lease for this person first.")
        return p, before and before[2]

    # ---- what an agent may ask
    def roster(self):
        people = [p for p in self.people.values() if p["mode"] == "active" and not p["deleting"] and self.live(p)]
        return {"parallel": 4, "people": [{
            "candidateId": p["id"], "email": p["email"], "name": p["name"], "weeklyGoal": p["preferences"].get("weeklyGoal"), "appliedThisWeek": len(p["applications"]),
            "services": self.live(p), "autopilot": p["autopilot"], "dailyCap": p["dailyCap"], "builtToday": self.built(p), "settingsRev": self.rev(p)} for p in people],
            "leases": [{"candidateId": who, "stage": stage, "agent": agent, "expiresAt": until} for (who, stage), (agent, until) in self.leases.items()]}

    def rev(self, p):
        return hashlib.sha256(json.dumps([p["settings"], p["facts"], p["file"] and len(p["file"])]).encode()).hexdigest()[:12]

    def take_facts(self, p, r):
        need(p["autopilot"], 409, "The team paused the daily work for this person. Do no new work for them until it is started again.")
        need(r.get("cvId") in (None, p["file"] and p["file"].id), 409, "The customer has another CV now. Read it and send the facts again.")
        p["facts"], p["draftOf"] = {**p["facts"], "draft": r["text"], "version": p["facts"]["version"] + 1}, r.get("cvId")
        return 201, {"state": "created", "version": p["facts"]["version"]}

    def built(self, p):
        return sum(1 for c in p["cvs"] if not c["past"])

    def about(self, p):
        who = {"candidateId": p["id"], "email": p["email"], "name": p["name"], "mode": p["mode"], "deleting": p["deleting"], "joinedOn": p["joinedOn"],
               "services": self.live(p), "linkedin": None}
        if p["deleting"]:
            return {"person": who}
        cvs = {c["id"]: c for c in p["cvs"]}
        matches = []
        for m in p["matches"]:
            cv = cvs.get(m["reviewCvId"]) or {}
            matches.append({**{k: m[k] for k in ("id", "company", "role", "location", "url", "notes", "decision", "withdrawnAt", "reviewCvId", "closedAt")},
                            **({"declineReason": m["declineReason"]} if m["declineReason"] else {}), "applicationRecorded": any(a["matchId"] == m["id"] for a in p["applications"]),
                            "reviewCvFilename": cv.get("filename"), "reviewCvSha256": cv.get("sha256"), "reviewCvAtsScore": cv.get("ats")})
        facts = p["facts"]
        facts = {"state": "confirmed" if facts["confirmed"] else "draft" if facts["draft"] else "none", "version": facts["version"], "text": facts["confirmed"]}
        return {"person": who, "settingsRev": self.rev(p), "settings": p["settings"], "facts": facts, "profile": p["profile"], "form": p["form"], "preferences": p["preferences"], "deliverables": [], "matches": matches,
                "applications": [{**a, "updates": [{**u, "source": "agent"} for u in p["updates"] if u["applicationId"] == a["id"]]} for a in p["applications"]]}

    # ---- records
    def sync(self, agent, data):
        need(data.get("schema") == "gradharbour.applyjet.push.v3" and 1 <= len(data["records"]) <= 50, 422, "Send 1 to 50 records.")
        out = []
        for r in data["records"]:
            row = {"key": r.get("key"), "kind": r.get("kind")}
            try:
                p, before = self.begin(agent, r["key"], r["kind"], r["candidateId"], r["email"])
                need(re.match("https://", r.get("url") or ""), 422, "Send the job's https link.")
                state, id = ("duplicate", before) if before else getattr(self, "take_" + r["kind"])(p, r)
                self.ledger[r["key"]] = (p["id"], r["kind"], id)
                out.append({**row, "state": state, "id": id})
            except Refused as e:
                out.append({**row, "state": "rejected", "status": e.status, "error": str(e)})
        return {"results": out}

    def match(self, p, url):
        return next((m for m in p["matches"] if db.link_key(m["url"]) == db.link_key(url)), None)

    def application(self, p, url):
        a = next((a for a in p["applications"] if db.link_key(a["url"]) == db.link_key(url)), None)
        need(a, 404, "This person has no application for this job.")
        return a

    def take_match(self, p, r):
        need(all(r.get(k) and len(r[k]) <= 160 for k in ("company", "role", "location")), 422, "Send company, role and location.")
        need(r.get("needsPerson") in (None, "captcha", "sign-in", "account", "code", "unreadable"), 422, "Unknown reason in needsPerson.")
        m = self.match(p, r["url"])
        if m:
            return "duplicate", m["id"]
        m = {"id": secrets.token_hex(8), "company": r["company"], "role": r["role"], "location": r["location"], "url": clean(r["url"]), "notes": r.get("notes", ""), "source": r.get("source"),
             "fit": r.get("fit"), "decision": "pending", "declineReason": None, "withdrawnAt": None, "closedAt": None, "closedReason": None, "reviewCvId": None}
        p["matches"].append(m)
        if p["autopilot"]:
            self.queue[m["id"]] = {"state": "ready-to-decide", "reason": r.get("needsPerson"), "route": r.get("route")}
        return "created", m["id"]

    def cv(self, agent, head, data):
        p, before = self.begin(agent, head["X-Record-Key"], "cv", head["X-Candidate-Id"], head["X-Candidate-Email"])
        need(head["Content-Type"] == "application/pdf" and data.startswith(b"%PDF-") and data.rstrip(b"\r\n").endswith(b"%%EOF"), 415, "Choose a complete PDF CV.")
        sha, past = hashlib.sha256(data).hexdigest(), head.get("X-Past-Application") == "true"
        need(sha == head["X-Content-SHA256"], 422, "The file does not match its SHA-256.")
        if before:
            return 200, {"state": "duplicate", "id": before}
        m = self.match(p, urllib.parse.unquote(head["X-Job-Url"]))
        need(m and m["id"] == head["X-Match-Id"], 404, "No match for this job.")
        need(m["decision"] == "pending" and not m["closedAt"], 409, "This job is decided or closed, so its CV stays.")
        need(past or int(head["X-ATS-Score"]) >= 60, 422, "A tailored CV needs an ATS score of 60.")
        need(past or self.built(p) < p["dailyCap"], 429, f"This person's daily cap of {p['dailyCap']} tailored CVs is reached for today. Try again tomorrow.")
        report = head.get("X-ATS-Report")
        detail = json.loads(base64.urlsafe_b64decode(report + "=" * (-len(report) % 4))) if report else None
        need(not detail or detail["overall"] == int(head["X-ATS-Score"]), 422, "The report does not belong to the score.")
        c = {"id": secrets.token_hex(8), "matchId": m["id"], "filename": urllib.parse.unquote(head["X-Filename"]), "sha256": sha, "ats": int(head["X-ATS-Score"]),
             "detail": json.dumps(detail) if detail else None, "docx": None, "letter": None, "letterDocx": None, "letterPdf": None, "source": None, "gains": None, "weak": None, "stored": True, "agent": agent, "past": past}
        p["cvs"].append(c)
        m["reviewCvId"], self.ledger[head["X-Record-Key"]] = c["id"], (p["id"], "cv", c["id"])
        return 201, {"state": "created", "id": c["id"], "sha256": sha}

    def extra(self, agent, id, who, field, value):
        """The Word copy or the cover letter of a CV that this agent sent."""
        p = self.person(*who)
        self.allowed(p, "cv", 403)
        need((self.leases.get((p["id"], "tailor")) or [None])[0] == agent, 409, "Take the tailor lease for this person first.")
        c = next((c for c in p["cvs"] if c["id"] == id and c["agent"] == agent), None)
        need(c, 404, "This CV was not found among the ones this agent uploaded for this person.")
        need(field != "docx" or c["docx"] in (None, value), 409, "This CV has another Word copy already.")
        if c[field] == value:
            return 200, {"state": "duplicate", "id": id}
        need(field not in ("letterDocx", "letterPdf") or c["letter"], 409, "Send the text of the cover letter first.")
        c[field] = value
        if field == "letter":
            c["letterDocx"] = c["letterPdf"] = None
        return 201, {"state": "created", "id": id}

    def take_application(self, p, r):
        m = self.match(p, r["url"])
        need(m, 404, "No match for this job.")
        cv = next((c for c in p["cvs"] if c["id"] == m["reviewCvId"]), {})
        old = next((a for a in p["applications"] if a["matchId"] == m["id"]), None)
        if old:
            return "duplicate", old["id"]
        need(not m["closedAt"] and m["decision"] != "declined", 409, "This job is declined or closed.")
        need(r.get("cvSha256") == cv.get("sha256"), 409, "Another CV was reviewed for this job.")
        need(day(r["submittedOn"]) and r["submittedOn"] <= (p["joinedOn"] if r.get("past") else ws.today()), 422, "submittedOn is not a possible day.")
        need(r.get("past") or m["decision"] == "approved", 409, "The team has not approved this job and CV yet.")
        need(r.get("status", "submitted") == "submitted" or r.get("past") and r["submittedOn"] <= r["statusOn"] <= ws.today(), 422, "statusOn is not a possible day.")
        return "created", self.record(p, m, r["submittedOn"], r.get("status", "submitted"), evidenceUrl=r.get("evidenceUrl"), followUpOn=r.get("followUpOn"), coverLetter=r.get("coverLetter"))["id"]

    def record(self, p, m, submitted_on, status="submitted", **more):
        cv = next((c for c in p["cvs"] if c["id"] == m["reviewCvId"]), {})
        a = {"id": secrets.token_hex(8), "matchId": m["id"], "url": m["url"], "status": status, "submittedOn": submitted_on, "notes": "", "evidenceUrl": None, "followUpOn": None,
             "coverLetter": None, "cvSha256": cv.get("sha256"), **more}
        p["applications"].append(a)
        return a

    def take_status(self, p, r):
        a = self.application(p, r["url"])
        need(r["status"] in OUTCOMES, 422, "Unknown status.")
        state, a["status"] = "duplicate" if a["status"] == r["status"] else "updated", r["status"]
        return state, a["id"]

    def take_email(self, p, r):
        a = self.application(p, r["url"])
        need(r["category"] in ("received", "assessment", "interview", "offer", "rejection", "info") and day(r["receivedOn"]) and r["receivedOn"] <= ws.today(), 422, "Send category and receivedOn.")
        return "created", self.news(p, a, r)

    def news(self, p, a, r):
        p["updates"].append({"applicationId": a["id"], "category": r["category"], "sender": r.get("from"), "subject": r.get("subject"), "receivedAt": r["receivedOn"] + "T12:00:00.000Z"})
        return secrets.token_hex(8)

    def take_close(self, p, r):
        m = self.match(p, r["url"])
        need(m, 404, "No match for this job.")
        need(not any(a["matchId"] == m["id"] for a in p["applications"]), 409, "This job has an application.")
        state = "duplicate" if m["closedAt"] else "updated"
        m.update(closedAt=m["closedAt"] or now(), closedReason=m["closedReason"] or r.get("reason"))
        return state, m["id"]

    def run(self, agent, data):
        p = self.person(data["candidateId"], data["email"])
        p["runs"].append({"agent": agent, "found": data["found"], "built": data["built"], "dropped": json.dumps(data["dropped"]), "avgAts": data.get("avgAts"), "errors": json.dumps(data["errors"])})
        return 201, {"id": secrets.token_hex(8)}

    # ---- the tests: the customer, the team or a bad day (the same names as OPS in server.mjs)
    def op(self, do, **given):
        return getattr(self, "op_" + do)(**given) or {}

    def op_person(self, id, name, email, mode="active", services=None, autopilot=True, dailyCap=12, joinedOn=None, profile=None, preferences=None, form=None):
        self.people[id] = {"id": id, "name": name, "email": email, "mode": mode, "autopilot": autopilot, "dailyCap": dailyCap, "joinedOn": joinedOn or ws.today(), "deleting": False,
                           "profile": {"name": name, "targetRoles": "Analyst", "location": "Dublin", **(profile or {})}, "preferences": preferences or {}, "form": form or {}, "file": None,
                           "settings": {}, "facts": {"draft": None, "confirmed": None, "version": 0}, "services": {}, "matches": [], "cvs": [], "applications": [], "updates": [], "runs": []}
        for service, end in (services or {"application-support": "2099-12-31"}).items():
            self.op_service(id, service, end)

    def op_service(self, id, service, expiresOn):
        had = self.people[id]["services"].get(service)
        self.people[id]["services"][service] = (min(had[0], expiresOn) if had else "2025-01-01" if expiresOn > "2028" else "2026-01-01", expiresOn)

    def op_form(self, id, form):
        self.people[id]["form"] = form

    def op_settings(self, id, settings):
        self.people[id]["settings"] = {**self.people[id]["settings"], **settings}

    def op_facts(self, id, text, confirm=True):
        facts = self.people[id]["facts"]
        self.people[id]["facts"] = {**facts, "confirmed" if confirm else "draft": text, "version": facts["version"] + 1}

    def op_readFacts(self, id):
        p = self.people[id]
        return {"draft": p["facts"]["draft"] and {"text": p["facts"]["draft"], "cvId": p["draftOf"]}, "confirmed": p["facts"]["confirmed"] and {"text": p["facts"]["confirmed"]},
                "cv": p["file"] and {"id": p["file"].id}}

    def op_cv(self, id, email, **file):
        self.person(id, email)["file"] = File(base64.b64decode(file["base64"]))

    def op_mode(self, id, mode):
        self.people[id]["mode"] = mode

    def op_deletion(self, id):
        self.people[id]["deleting"] = True

    def op_desk(self, id, on):
        self.people[id]["autopilot"] = on

    def op_cap(self, id, dailyCap):
        self.people[id]["dailyCap"] = dailyCap

    def op_runs(self, limit):
        self.runs_left = limit

    def op_revoke(self, name):
        self.agents = {key: agent for key, agent in self.agents.items() if agent != name}

    def op_agent(self, name):
        key = "gha_" + secrets.token_urlsafe(32)
        self.agents[key] = name
        return {"key": key}

    def found(self, what, id):
        return next((p, x) for p in self.people.values() for x in p[what] if x["id"] == id)

    def op_withdraw(self, id, email, match):
        self.found("matches", match)[1].update(decision="declined", withdrawnAt=now())

    def op_decide(self, match, decision, reason=None):
        self.found("matches", match)[1].update(decision={"approve": "approved", "decline": "declined"}[decision], declineReason=reason)

    def op_apply(self, match, submittedOn):
        return self.record(*self.found("matches", match), submittedOn)

    def op_status(self, application, status):
        self.found("applications", application)[1]["status"] = status

    def op_update(self, application, **r):
        self.news(*self.found("applications", application), r)

    def op_fault(self, path="/api/agent/", times=1, after=0, status=500, error="Something went wrong.", lose=False, headers=None):
        self.faults.append({"path": path, "times": times, "after": after, "status": status, "error": error, "lose": lose, "headers": headers or {}})

    def op_state(self):
        kept = ("email", "matches", "cvs", "applications", "updates", "runs")
        return {"people": {id: {k: p[k] for k in kept} for id, p in self.people.items()}, "queue": self.queue,
                "leases": [{"who": who, "stage": stage, "agent": agent} for (who, stage), (agent, until) in self.leases.items() if until > now()]}

    def op_view(self, id, email):
        return {"matches": [{k: m[k] for k in ("company", "role", "location", "url", "notes", "decision")} for m in self.person(id, email)["matches"]]}

    # ---- the addresses
    def answer(self, method, path, head, data):
        """(status, answer)."""
        agent = self.agents.get(head.get("Authorization", "")[7:])
        need(agent, 401, "Send a valid agent key.")
        body = json.loads(data) if head.get("Content-Type") == "application/json" else {}
        person = re.fullmatch(r"/api/agent/people/([^/]+)(/connections|/cv|/facts)?", path)
        extra = re.fullmatch(r"/api/agent/cv/([^/]+)/(docx|cover-letter|letter|words)", path)
        if (method, path) == ("GET", "/api/agent/roster"):
            return 200, self.roster()
        if method == "POST" and person and person[2] == "/facts":
            return self.take_facts(self.person(urllib.parse.unquote(person[1]), head.get("X-Candidate-Email")), body)
        if method == "GET" and person:
            p = self.person(urllib.parse.unquote(person[1]), head.get("X-Candidate-Email"))
            if person[2] == "/cv":
                need(p["file"] and p["autopilot"] and p["mode"] == "active" and self.live(p), 404, "No CV on file.")
                return 200, p["file"]
            return 200, {"connections": [{"site": "email", "label": "Job email (Gmail)", "status": "not-set-up"}]} if person[2] else self.about(p)
        if method == "POST" and path in ("/api/agent/leases", "/api/agent/leases/release"):
            return 200, self.lease(agent, body, path.endswith("release"))
        if (method, path) == ("POST", "/api/agent/sync"):
            return 200, self.sync(agent, body)
        if (method, path) == ("POST", "/api/agent/runs"):
            return self.run(agent, body)
        if (method, path) == ("PUT", "/api/agent/cv"):
            return self.cv(agent, head, data)
        if method == "POST" and extra and extra[2] == "docx":
            need(data[:2] == b"PK", 415, "This is not a Word file.")
            return self.extra(agent, extra[1], (head["X-Candidate-Id"], head["X-Candidate-Email"]), "docx", hashlib.sha256(data).hexdigest())
        if method == "POST" and extra and extra[2] == "letter":
            need(data[:2] == b"PK" or data[:5] == b"%PDF-", 415, "Send the cover letter as a Word file or a PDF.")
            return self.extra(agent, extra[1], (head["X-Candidate-Id"], head["X-Candidate-Email"]), "letterDocx" if data[:2] == b"PK" else "letterPdf", hashlib.sha256(data).hexdigest())
        if method == "PUT" and extra and extra[2] == "words":
            who = (body["candidateId"], body["email"])
            for field in ("gains", "weak", "source"):
                status, said = self.extra(agent, extra[1], who, field, json.dumps(body[field]) if field != "source" else body["source"])
            return 200, {"state": "saved", "id": extra[1]}
        if method == "POST" and extra:
            need(0 < len(body["text"]) <= 6000, 422, "Send the cover letter as text of up to 6000 characters.")
            return self.extra(agent, extra[1], (body["candidateId"], body["email"]), "letter", body["text"])
        raise Refused(404, "This agent route was not found.")


def start():
    """A new, empty GradHarbour in a thread. Returns (server, {"url", "key", "control"})."""
    site, control = GradHarbour(), secrets.token_hex(16)

    class Handler(BaseHTTPRequestHandler):
        def do(self):
            data, fault = self.rfile.read(int(self.headers.get("Content-Length") or 0)), None
            with site.lock:
                try:
                    if self.path == "/__test":
                        need(self.headers.get("x-control") == control, 403, "Not for you.")
                        given = json.loads(data)
                        status, answer = 200, site.op(given.pop("do"), **given)
                    else:
                        for f in site.faults:
                            if f["times"] > 0 and self.path.startswith(f["path"]):
                                f["after"] -= 1
                                if f["after"] < 0:
                                    fault = f
                                    f["times"] -= 1
                                    break
                        if fault and not fault["lose"]:
                            raise Refused(fault["status"], fault["error"])
                        status, answer = site.answer(self.command, self.path, self.headers, data)
                except Refused as e:
                    status, answer = e.status, {"error": str(e)}
                except Exception as e:                           # a mistake in this file, or a call that the contract does not know
                    status, answer = 599, {"error": f"stand-in: {type(e).__name__}: {e}"}
            if fault and fault["lose"]:
                return                                           # done, but the answer never arrives
            answer = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
            self.send_response(status)
            for name, value in {"Content-Length": str(len(answer)), **({"X-CV-Id": answer.id} if isinstance(answer, File) else {}), **(fault["headers"] if fault else {})}.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(answer)
        do_GET = do_POST = do_PUT = do

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
    return server, {"url": f"http://127.0.0.1:{server.server_port}", "key": site.op("agent", name="applyjet")["key"], "control": control}
