"""Tests of tools/gradharbour.py: ApplyJet and GradHarbour together, with made-up customers. No real network, no real key.

  python tests/test_gradharbour.py [name of a test ...]

With GRADHARBOUR_CODE=<a copy of GradHarbour's repo, built once there with: node server/build.mjs> and Node 22 or later the
tests talk to GradHarbour's REAL code (tests/gradharbour/server.mjs). Without it they talk to a small stand-in that was written
from the contract (tests/gradharbour/standin.py), and the table at the end says so. Takes less than 90 seconds.

Every test gets a new GradHarbour and a new, empty ApplyJet in a temporary folder.
"""
import base64
import contextlib
import gc
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(ROOT / "tools"), str(HERE / "gradharbour")]


def only_this_computer():
    """The guard: a connection to any other address than 127.0.0.1 fails the test before anything is sent."""
    connect, look_up = socket.socket.connect, socket.getaddrinfo

    def guarded(self, address):
        if address[0] != "127.0.0.1":
            raise AssertionError(f"A test tried to reach {address}")
        return connect(self, address)

    def guarded_look_up(host, *args, **kw):
        if host not in ("127.0.0.1", "localhost"):
            raise AssertionError(f"A test tried to reach {host}")
        return look_up(host, *args, **kw)
    socket.socket.connect, socket.getaddrinfo = guarded, guarded_look_up


only_this_computer()
import batch  # noqa: E402
import db  # noqa: E402
import demo_papers  # noqa: E402
import gradharbour as gh  # noqa: E402
import truth  # noqa: E402
import ws  # noqa: E402

gh.WAITS = (float(os.environ.get("TEST_WAITS") or 0.05),) * 3
CODE = os.environ.get("GRADHARBOUR_CODE") or ""
REAL = bool(CODE and shutil.which("node") and (pathlib.Path(CODE) / "dist" / "server" / "index.js").is_file())
TODAY = ws.today()
DEMO = pathlib.Path(demo_papers.folder())  # a copy of clients/demo-nora with its Word files
PEOPLE = {  # id at GradHarbour: (name, id here, email, phone)
    "p-nora": ("Nora Byrne", "nora-byrne", "nora.byrne@example.com", "+353 20 915 0147"),
    "p-omar": ("Omar Haddad", "omar-haddad", "omar.haddad@example.com", "+353 20 915 0148"),
    "p-mei": ("Mei Lin", "mei-lin", "mei.lin@example.com", "+353 20 915 0149"),
    "p-ana": ("Ana Duarte", "ana-duarte", "ana.duarte@example.com", "+353 20 915 0150"),
    "p-jonas": ("Jonas Weber", "jonas-weber", "jonas.weber@example.com", "+353 20 915 0151"),
}
FORM = {"roles": "Marketing executive, Content marketing", "locations": "Cork, Dublin", "workRight": "I hold Stamp 1G until 1 May 2028",
        "facts": "Grew a newsletter to 9,500 readers\nWrote 120 blog posts", "skills": "Mailchimp, WordPress", "experience": "3 years in marketing",
        "exclusions": "Umbrella Corp", "workModes": "Hybrid, Remote", "seniority": "entry", "minimumPay": 32000, "country": "IE", "authorised": "yes", "sponsorship": "no",
        "city": "Cork", "visaType": "stamp-1g", "visaExpiry": "2028-05-01", "noticePeriod": "2-weeks", "currentTitle": "Marketing Assistant",
        "currentEmployer": "Quillstone Media", "drivingLicence": "yes", "languages": [{"language": "English", "level": "native"}], "diversity": "prefer-not",
        "jobWantedAt": "2026-12-02T10:00:00.000Z"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pdf(*lines):
    """A small real PDF with these lines of text on its page."""
    text = "BT /F1 11 Tf 50 780 Td 14 TL " + " ".join(f"({x}) Tj T*" for x in lines) + " ET"
    objects = ("<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
               f"<< /Length {len(text)} >>\nstream\n{text}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out, at = b"%PDF-1.4\n", []
    for n, x in enumerate(objects, 1):
        at.append(len(out))
        out += f"{n} 0 obj\n{x}\nendobj\n".encode()
    return out + (f"xref\n0 {len(at) + 1}\n0000000000 65535 f \n" + "".join(f"{x:010} 00000 n \n" for x in at)
                  + f"trailer\n<< /Size {len(at) + 1} /Root 1 0 R >>\nstartxref\n{len(out)}\n%%EOF\n").encode()


class World(unittest.TestCase):
    """GradHarbour with nobody in it, and an ApplyJet with nothing in it."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(lambda: (gc.collect(), tmp.cleanup()))   # Windows keeps a file that a database still has open, and nobody hears of it
        self.home = pathlib.Path(tmp.name)
        self.start()
        env = {"APPLYJET_DB": str(self.home / "applyjet.db"), "APPLYJET_CLIENTS": str(self.home / "clients"), "USERPROFILE": str(self.home), "HOME": str(self.home),
               "GRADHARBOUR_URL": self.url, "GRADHARBOUR_AGENT_KEY": self.key}
        gone = ("APPLYJET_CLIENT", "GRADHARBOUR_AGENT")
        patch = unittest.mock.patch.dict(os.environ, env)
        patch.start()
        self.addCleanup(patch.stop)
        for name in gone:
            os.environ.pop(name, None)
        gh.STOP.clear()
        self.store = db.Store()
        self.addCleanup(self.store.close)
        self.said = []                                           # everything the tool printed

    def start(self):
        if REAL:
            p = subprocess.Popen(["node", str(HERE / "gradharbour" / "server.mjs")], stdout=subprocess.PIPE, text=True, encoding="utf-8",
                                 env={**os.environ, "NODE_NO_WARNINGS": "1"})
            self.addCleanup(lambda: (p.kill(), p.wait(), p.stdout.close()))
            info = json.loads(p.stdout.readline())
            self.stop = lambda: (p.kill(), p.wait())
        else:
            import standin
            server, info = standin.start()
            self.stop = lambda: (server.shutdown(), server.server_close())
            self.addCleanup(self.stop)
        self.url, self.key, self.control = info["url"], info["key"], info["control"]

    def tearDown(self):
        """Whatever a test does: the key is in no output and in no file, and no step stays taken."""
        for path in self.home.rglob("*"):
            if path.is_file() and path.suffix not in (".env",):
                self.assertNotIn(self.key.encode(), path.read_bytes(), path)
        self.assertNotIn(self.key, "".join(self.said))
        self.assertEqual([x for x in self.store.leases() if x["step"] == gh.CONN], [])

    # ---- GradHarbour's side
    def op(self, do, **given):
        r = urllib.request.Request(self.url + "/__test", json.dumps({"do": do, **given}).encode(), {"x-control": self.control, "content-type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=30) as answer:
                return json.loads(answer.read())
        except urllib.error.HTTPError as e:
            raise AssertionError(e.read().decode()) from None

    def person(self, id, form=None, **given):
        name, _, email, phone = PEOPLE[id]
        self.op("person", **{"id": id, "name": name, "email": email, "joinedOn": "2026-12-01", "form": {**FORM, "name": name, "phone": phone, **(form or {})},
                             "preferences": {"roleFamily": "marketing", "seniority": "entry", "minimumAnnualPay": 32000, "currency": "EUR", "keywords": "content, email",
                                             "weeklyGoal": 5, "permissionType": "Stamp 1G", "permissionEnd": "2028-05-01"}, **given})

    def there(self, id):
        return self.op("state")["people"][id]

    # ---- our side
    def tool(self, *args, ok=True):
        """Run the tool with --json. Returns its answer."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = gh.main([*args, "--json"])
        gh.STOP.clear()
        self.said += [out.getvalue(), err.getvalue()]
        self.assertEqual(code, 0 if ok else 1, out.getvalue() + err.getvalue())
        return json.loads(out.getvalue())

    def process(self, *args, **kw):
        """The same in a process of its own, with the same guard."""
        return subprocess.Popen([sys.executable, str(HERE / "test_gradharbour.py"), "--tool", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", **kw)

    def customers(self, *ids, **given):
        """People of GradHarbour who are active clients here, with their facts confirmed there by the team. Returns their ids here."""
        for id in ids:
            self.person(id, **given)
        self.tool("roster", "--save")
        for id in ids:
            _, cid, _, _ = PEOPLE[id]
            for path in (DEMO / "profile").iterdir():
                (self.home / "clients" / cid / "profile" / path.name).write_bytes(theirs(path.read_bytes(), id))
            self.op("facts", id=id, text=(self.home / "clients" / cid / "profile" / "facts.md").read_text(encoding="utf-8"))
            self.store.save_client({"id": cid, "status": "active"})
        return [PEOPLE[id][1] for id in ids]

    def job(self, id, company, status="tailored", **fields):
        """A job here, with a resume, a letter and the PDF. Returns its id."""
        _, cid, _, _ = PEOPLE[id]
        demo = json.loads((DEMO / "data" / "applications.json").read_text(encoding="utf-8"))["fernway-digital-marketing-executive"]
        code = db.slug(company)
        names = {"resume": f"resumes/CV-{code}.docx", "letter": f"resumes/Letter-{code}.docx", "jd_file": f"jobs/jd-{code}.txt"}
        for field, name in names.items():
            path = self.home / "clients" / cid / name
            data = (DEMO / demo[field]).read_bytes()
            path.write_bytes(word(data, id, company) if name.endswith(".docx") else data)
            if field != "jd_file":
                path.with_suffix(".pdf").write_bytes(pdf(f"{id} {company}" + " letter" * (field == "letter")))
        doc = {"company": company, "role": "Digital Marketing Executive", "location": "Cork, Ireland", "source": "Greenhouse", "status": status, "ats_score": 91,
               "link": f"https://jobs.example.com/{code}/1?utm_source=mail", "fit": 84, "gates_passed": True, "gated_at": f"{TODAY}T10:00:00", **names, **fields}
        doc, state = self.store.add(cid, "applications", doc)
        self.assertEqual(state, "created")
        if doc.get("resume"):
            self.checked(id, doc["id"], docx=doc["resume"])
        return doc["id"]

    def checked(self, id, job, score=88, asks="", notes=None, docx=None):
        """Our own checks have seen the Word file of this job as it is now (gradharbour/truth.py writes this in `applyjet.py gates`)."""
        home = self.home / "clients" / PEOPLE[id][1]
        path = home / "data" / "checks" / f"{job}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"docx": sha((home / (docx or self.get(id, job)["resume"])).read_bytes()), "score": score, "verdict": "passed", "asks": asks, "notes": notes or {}, "tries": []}), encoding="utf-8")

    def missing(self, cid):
        """What python tools/clients.py check says about this client."""
        return batch.clients.missing(cid, self.store.client(cid), batch.clients.schedule(cid, self.store))

    def set(self, id, job, **fields):
        self.store.put(PEOPLE[id][1], "applications", {"id": job, **fields})

    def get(self, id, job):
        return self.store.get(PEOPLE[id][1], "applications", job)

    def push(self, *args, ok=True):
        """push --send. Returns (what was done as {(kind, job): state}, the reasons of what waits, the problems)."""
        rows = self.tool("push", *(args or ["--all"]), "--send", ok=ok)["clients"]
        return ({(x["kind"], x["job"]): x["state"] for r in rows for x in r["did"]}, [x["why"] for r in rows for x in r["waits"]],
                [r["error"] for r in rows if r["error"]])


def theirs(data, id):
    """A paper of the example client, turned into the same paper of another made-up person."""
    name, cid, email, phone = PEOPLE[id]
    for old, new in (("Nora Byrne", name), ("NORA BYRNE", name.upper()), ("nora.byrne@example.com", email), ("+353 20 915 0147", phone),
                     ("020 915 0147", "0" + phone[5:]), ("nora-byrne-example", cid + "-example"), ("4 Example Quay, Cork, T12 X0X0", f"{len(id) * 7} {cid} Street, Cork")):
        data = data.replace(old.encode(), new.encode())
    return data


def word(data, id, company, *changes):
    """The same Word file for another person and another company. A letter names the company, and says nothing that the facts do not have."""
    changes = (("Fernway Software", company), ("I can start 4 weeks after an offer. ", ""), *changes)
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as old, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as new:
        for item in old.infolist():
            text = theirs(old.read(item), id) if item.filename.endswith(".xml") else old.read(item)
            for a, b in changes if item.filename == "word/document.xml" else ():
                text = text.replace(a.encode(), b.encode())
            if item.filename == "docProps/core.xml":             # so that every file is different
                text = text.replace(b"</cp:coreProperties>", f"<dc:subject>{id} {company}</dc:subject></cp:coreProperties>".encode())
            new.writestr(item, text)
    # As the builders leave it: GradHarbour refuses a file that says what made it.
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp, "word.docx")
        path.write_bytes(out.getvalue())
        truth.tidy(str(path), PEOPLE[id][0])
        return path.read_bytes()


class OneCustomer(World):
    def test_whole_life(self):
        """one job from the role to the offer: CV with report, Word copy and letter, decision, application, results"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods", notes="Internal: pays badly", warning="Needs a car", eval_reason="Internal reason")
        folder = self.home / "clients" / "nora-byrne" / "resumes"
        before = self.op("state")
        plan = self.tool("push", "--all")["clients"][0]
        self.assertEqual([(x["kind"], x["state"]) for x in plan["did"]], [("match", "would go"), ("cv", "would go")])
        self.assertEqual(self.op("state"), before)               # only shown, nothing sent

        self.assertEqual(self.push(), ({("match", job): "created", ("cv", job): "created"}, [], []))
        there = self.there("p-nora")
        (role,), (cv,) = there["matches"], there["cvs"]
        self.assertEqual((role["company"], role["url"], role["notes"], role["fit"]["score"], role["decision"]),
                         ("Acme Foods", "https://jobs.example.com/acme-foods/1", "", 84, "pending"))
        self.assertEqual((cv["sha256"], cv["docx"], cv["ats"], cv["matchId"], cv["stored"]),       # 94: the file is scored again, the 91 of job() does not go
                         (sha((folder / "CV-acme-foods.pdf").read_bytes()), sha((folder / "CV-acme-foods.docx").read_bytes()), 94, role["id"], True))
        self.assertEqual(json.loads(cv["detail"])["technical"], {"pct": 93, "got": 43, "total": 46})
        self.assertTrue(cv["letter"].startswith("Dear Hiring Team,\n\n") and cv["letter"].endswith("Best regards,\nNora Byrne"), cv["letter"])
        self.assertEqual((cv["letterDocx"], cv["letterPdf"]), tuple(sha((folder / f"Letter-acme-foods.{x}").read_bytes()) for x in ("docx", "pdf")))
        self.assertEqual(self.push(), ({}, [], []))              # nothing goes twice
        kept = json.loads((self.home / "clients" / "nora-byrne" / "data" / "applications.json").read_text(encoding="utf-8"))
        self.assertEqual(kept[job]["handoff"], gh.WITH_TEAM)     # so that no worker opens the form, and tools/batch.py counts it as ready

        self.set("p-nora", job, status="applied", date=TODAY)
        did, waits, _ = self.push()
        self.assertEqual((did, len(waits)), ({}, 1))
        self.assertIn("has not approved this role yet", waits[0])
        self.op("decide", match=role["id"], decision="approve")
        self.assertEqual(self.push()[0], {("application", job): "created"})
        app, = self.there("p-nora")["applications"]
        self.assertEqual((app["status"], app["submittedOn"], app["cvSha256"], app["coverLetter"]), ("submitted", TODAY, cv["sha256"], 1))

        self.op("status", application=app["id"], status="interview")      # the team changes the stage, and here only an email is new
        self.set("p-nora", job, email_summary="Interview: Can you come on Monday?", email_date=TODAY, email_from="jobs@acme.example")
        did, waits, _ = self.push()
        self.assertEqual((did, waits), ({("email", job): "created"}, ["GradHarbour says interview now: run pull first"]))
        self.tool("pull", "--all")
        self.assertEqual(self.get("p-nora", job)["status"], "interview")
        self.set("p-nora", job, status="offer", email_summary="Offer: Welcome to Acme", email_date=TODAY)
        self.assertEqual(self.push()[0], {("status", job): "updated", ("email", job): "created"})
        self.assertEqual(self.push(), ({}, [], []))
        there = self.there("p-nora")
        self.assertEqual(there["applications"][0]["status"], "offer")
        self.assertEqual({(u["category"], u["sender"], u["subject"]) for u in there["updates"]},
                         {("interview", "jobs@acme.example", "Can you come on Monday?"), ("offer", "jobs@acme.example", "Welcome to Acme")})
        mine = self.get("p-nora", job)
        self.tool("pull", "--all")                               # and nothing of ours is changed when it comes back
        again = self.get("p-nora", job)
        self.assertEqual({k: v for k, v in again.items() if k not in ("external", "rev", "updated")}, {k: v for k, v in mine.items() if k not in ("external", "rev", "updated")})
        self.assertEqual((again["external"]["gradharbour"]["decision"], again.get("handoff")), ("approved", None))
        seen = json.dumps(self.op("view", id="p-nora", email="nora.byrne@example.com"))
        for secret in ("Internal", "Needs a car", "Strong fit", "technical", "Dear Hiring Team"):
            self.assertNotIn(secret, seen)                       # what the customer's own pages get

    def test_pull(self):
        """pull: record, answers, wishes, schedule, confirmed facts, roles, decisions, employer news; newer work here stays"""
        cid, = self.customers("p-nora")
        desk = gh.Link(self.url, self.op("agent", name="other-run")["key"])
        nora = gh.Person(desk, "p-nora", "nora.byrne@example.com")
        roles = {}
        for company in ("Acme Foods", "Globex", "Initech"):      # roles that the other run found
            url = f"https://jobs.example.com/{db.slug(company)}/1"
            r, = nora.sync("match", [{"key": gh.record_key("p-nora", "match", url), "url": url, "company": company, "role": "Marketing Executive", "location": "Cork"}])
            roles[company] = r["id"]
            file = pdf(company)
            nora.file("PUT", "", file, "cv.pdf", "application/pdf", {"X-Record-Key": gh.record_key("p-nora", "cv", url, "|" + sha(file)), "X-Match-Id": r["id"],
                                                                     "X-Job-Url": url, "X-ATS-Score": "88"})
        nora.release()
        self.op("decide", match=roles["Globex"], decision="decline", reason="level")
        self.store.save_client({"id": cid, "city": "Kinsale"})   # changed here before the first pull

        self.tool("pull", cid)
        c = self.store.client(cid)
        self.assertEqual((c["city"], c["phone"], c["consent_on"], c["start"]), ("Kinsale", "+353 20 915 0147", "2026-12-02", "2025-01-01"))
        self.assertEqual(c["permission"], "Stamp 1G, valid until 2028-05-01. In their own words: I hold Stamp 1G until 1 May 2028")
        said = {x["q"]: x["a"] for x in self.store.list(cid, "answers")}
        self.assertEqual((said["Notice period"], said["Needs visa sponsorship now or in the future"], said["Full driving licence"]), ("2 weeks", "No", "Yes"))
        self.assertNotIn("Stamp", json.dumps(said))              # the permission itself is only in the record
        wants = self.store.get(cid, "settings", "gradharbour")
        self.assertEqual((wants["roles"], wants["never_apply_to"], wants["minimum_pay"], wants["declined"]),
                         (["Marketing executive", "Content marketing"], ["Umbrella Corp"], 32000, {"level": 1}))
        plan = self.store.get(cid, "settings", "schedule")
        self.assertEqual((plan["job_families"], plan["places"], plan["way"], plan["daily_target"], plan["weekly_target"]),
                         (["Marketing executive", "Content marketing"], ["Cork, Ireland", "Dublin, Ireland"], "any", 12, 5))
        self.assertEqual((plan["locations"], plan["remote_ok"], plan["old_was"]),        # the old fields, for older pages and tools
                         (["Cork", "Dublin", "Remote (Ireland)", "Hybrid"], True, {"locations": plan["locations"], "remote_ok": True}))
        self.assertEqual((plan["languages"], plan["min_pay"]), (["English"], {"amount": 32000, "currency": "EUR", "period": "year"}))
        jobs = {d["company"]: d for d in self.store.list(cid, "applications")}
        self.assertEqual({k: d["status"] for k, d in jobs.items()}, {"Acme Foods": "tailored", "Globex": "skipped", "Initech": "tailored"})
        self.assertEqual((jobs["Globex"]["external"]["gradharbour"]["declined"], jobs["Acme Foods"]["ats_score"], jobs["Acme Foods"]["source"]),
                         ("level", 88, "GradHarbour"))
        self.assertEqual([jobs[x].get("handoff") for x in ("Acme Foods", "Globex")], [gh.WITH_TEAM, None])       # it has its CV: nothing to do here
        papers = self.home / "clients" / cid / "profile"
        self.assertNotIn("DRAFT", (papers / "facts.md").read_text(encoding="utf-8"))          # the facts that the team confirmed
        seq = self.store.changes(limit=100000)["next"]
        self.assertEqual(self.tool("pull", cid)["clients"][0]["did"], [])
        self.assertEqual(self.store.changes(seq)["items"], [])   # a second pull changes nothing
        self.assertEqual(self.push(), ({}, [], []))              # and what came from there does not go back

        acme, initech = jobs["Acme Foods"]["id"], jobs["Initech"]["id"]
        for role in ("Acme Foods", "Initech"):
            self.op("decide", match=roles[role], decision="approve")
        app = self.op("apply", match=roles["Acme Foods"], submittedOn=TODAY)
        self.op("update", application=app["id"], category="interview", **{"from": "jobs@acme.example"}, subject="Talk on Friday?", receivedOn=TODAY)
        self.op("status", application=app["id"], status="interview")
        self.store.put(cid, "applications", {"id": acme, "location": "Cork city"})
        self.store.put(cid, "answers", {"id": "notice-period", "a": "None, I left"})
        self.op("form", id="p-nora", form={**FORM, "name": "Nora Byrne", "phone": "+353 20 915 0147", "noticePeriod": "1-month", "city": "Dublin", "drivingLicence": ""})
        self.tool("pull", cid)
        d = self.store.get(cid, "applications", acme)
        self.assertEqual((d["status"], d["date"], d["email_summary"], d["email_tone"], d["email_from"], d["location"]),
                         ("interview", TODAY, "Interview: Talk on Friday?", "positive", "jobs@acme.example", "Cork city"))
        self.assertEqual([x["to"] for x in d["activity"]], ["tailored", "interview"])
        said = {x["q"]: x["a"] for x in self.store.list(cid, "answers")}
        self.assertEqual((said["Notice period"], said["City or county"], said.get("Full driving licence")), ("None, I left", "Dublin", None))

        self.set("p-nora", acme, status="offer")                 # newer here: stays, and goes up with the next push
        app2 = self.op("apply", match=roles["Initech"], submittedOn=TODAY)
        self.tool("pull", cid)
        self.assertEqual([self.get("p-nora", x)["status"] for x in (acme, initech)], ["offer", "applied"])
        self.set("p-nora", initech, status="interview")
        self.op("status", application=app2["id"], status="rejected")      # both sides moved: the one that is further along is right
        self.tool("pull", cid)
        self.assertEqual(self.get("p-nora", initech)["status"], "rejected")
        self.assertEqual(self.push()[0], {("status", acme): "updated"})

    def test_where(self):
        """where and how they want to work: read from the form at each pull; what a person changed here stays, also in the old fields"""
        cid, = self.customers("p-nora")
        form = lambda **more: self.op("form", id="p-nora", form={**FORM, "name": "Nora Byrne", "phone": "+353 20 915 0147", **more})
        plan = lambda *names: tuple(self.store.get(cid, "settings", "schedule")[k] for k in names)
        self.tool("pull", cid)
        form(locations="Berlin, Germany; Vienna; Cork", workModes="Remote", languages=[{"language": "Deutsch", "level": "C1"}, {"language": "French", "level": "basic"}, {"language": "English", "level": "native"}])
        self.tool("pull", cid)
        self.assertEqual(plan("places", "way", "languages"), (["Berlin, Germany", "Vienna, Austria", "Cork, Ireland"], "remote", ["German", "English"]))
        self.assertEqual(plan("locations", "remote_ok"), (["Remote (Ireland)"], True))
        form(locations="Dublin", workModes="On-site, Hybrid", languages=[])
        self.tool("pull", cid)
        self.assertEqual(plan("places", "way", "languages"), (["Dublin, Ireland"], "onsite", ["German", "English"]))     # nothing said about languages: nothing changed
        gh.clients.set_schedule(self.store, cid, {"places": ["Galway, Ireland"]})                                      # a person here
        form(locations="Limerick", workModes="Hybrid")
        self.tool("pull", cid)
        self.assertEqual(plan("places", "way"), (["Galway, Ireland"], "onsite"))
        # a customer from before the new fields: only the old ones are saved, on both sides
        self.store.put(cid, "settings", {"id": "schedule", "locations": ["Cork"], "remote_ok": True, "places": [], "way": "any", "old_was": None, "languages": [], "min_pay": None}, "test")
        mark = self.store.remote(cid, gh.CONN, "settings", "schedule")["base"]
        base = {k: v for k, v in mark.items() if k not in ("places", "way", "old_was", "languages", "min_pay")}
        gh.remember(self.store, cid, "settings", "schedule", "schedule", {**base, "locations": ["Cork"], "remote_ok": True})
        self.tool("pull", cid)
        self.assertEqual(plan("places", "way", "locations", "min_pay"), (["Limerick, Ireland"], "onsite", ["Limerick", "Hybrid"], {"amount": 32000, "currency": "EUR", "period": "year"}))
        self.store.put(cid, "settings", {"id": "schedule", "locations": ["Sligo"], "remote_ok": False}, "test")        # an older page here
        form(locations="Waterford", workModes="Hybrid, Remote")
        self.tool("pull", cid)
        with unittest.mock.patch.dict(os.environ, {"APPLYJET_CLIENT": cid}):       # where they live comes from their own folder
            self.assertEqual(gh.run_schedule.where_line(gh.world.settle(self.store.get(cid, "settings", "schedule"), "Cork, Ireland")).split(";")[0], "Jobs in: Sligo")

    def test_another_country(self):
        """the form names a country: the places, the money and the questions are of that country"""
        ctx = {"form": {**FORM, "country": "DE", "locations": "Munich, Bad Aibling, Remote", "minimumPay": "45,000", "expectedPay": 50000}, "preferences": {}, "person": {}}
        self.assertEqual(gh.plan_there(ctx), {"places": ["Munich, Germany", "Bad Aibling, Germany"], "way": "any", "languages": ["English"],
                                              "min_pay": {"amount": 45000, "currency": "EUR", "period": "year"}})
        said = lambda cc: [q for q, _ in gh.answers({**ctx["form"], "country": cc}) if "work in" in q or "salary" in q]
        self.assertEqual(said("GB"), ["Right to work in the United Kingdom", "Expected salary (GBP per year)", "Minimum salary (GBP per year)"])
        self.assertEqual(said(None), ["Right to work in Ireland", "Expected salary (EUR per year)", "Minimum salary (EUR per year)"])
        self.assertEqual(gh.profile_parts({**ctx, "form": {**ctx["form"], "country": "GB"}})["min_salary"]["currency"], "GBP")
        self.assertEqual(gh.plan_there({"form": {}, "person": {}}), {})

    def test_folder(self):
        """the client's folder: what the job tools wrote there goes up, what comes back is there too, and a worker's files are left alone"""
        cid, = self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods", status="shortlisted", gates_passed=None)
        self.assertEqual(self.push()[0], {("match", job): "created"})
        home = self.home / "clients" / cid

        def saved(name):
            return json.loads((home / name).read_text(encoding="utf-8"))
        apps = saved("data/applications.json")
        apps[job].update(status="tailored", gates_passed=True)   # as tools/applyjet.py does it
        (home / "data" / "applications.json").write_text(json.dumps(apps), encoding="utf-8")
        self.assertEqual(self.push()[0], {("cv", job): "created"})
        self.store.claim(cid, batch.WORK, "w1")
        self.op("decide", match=self.there("p-nora")["matches"][0]["id"], decision="decline", reason="pay")
        self.op("form", id="p-nora", form={**FORM, "name": "Nora Byrne", "phone": "+353 20 915 0199"})
        self.assertIn("w1 is at work for nora-byrne", self.tool("pull", cid)["clients"][0]["waits"][0]["why"])
        self.assertEqual((self.get("p-nora", job)["status"], saved("data/applications.json")[job]["status"]), ("skipped", "tailored"))
        self.store.release(cid, batch.WORK, "w1")
        self.tool("pull", cid)                                   # the worker is ready, so the folder follows
        self.assertEqual(saved("data/applications.json")[job]["status"], "skipped")
        self.assertEqual((saved("client.json")["phone"], {x["field"]: x["value"] for x in saved("profile/candidate.json")["contact"]}["phone"]),
                         ("+353 20 915 0199",) * 2)              # a new number is on the next resume

    def test_facts(self):
        """facts of a new customer: our draft goes to the team, only what they confirmed comes back, no CV goes before, and then the work starts"""
        self.person("p-nora")
        self.op("cv", id="p-nora", email="nora.byrne@example.com", base64=base64.b64encode(pdf("Marketing Assistant", "Quillstone Media, 2022 to 2025")).decode())
        self.tool("roster", "--save")
        row = self.tool("pull", "nora-byrne")["clients"][0]
        self.assertEqual([x["state"] for x in row["did"] if x["kind"] == "facts"], ["sent"])
        self.assertIn("nobody has confirmed the customer's facts", " ".join(x["why"] for x in row["waits"]))
        path = self.home / "clients" / "nora-byrne" / "profile" / "facts.md"
        draft = path.read_text(encoding="utf-8")
        for text in ("**DRAFT, to be confirmed.**", "## Identity and contact (to be confirmed)\n\n- Name: Nora Byrne\n", "- Missing: one line for each job", "### Marketing Assistant | Quillstone Media | Jan 2024 - Present",
                     "## What else they wrote (to be confirmed)", "\n- Quillstone Media, 2022 to 2025\n"):
            self.assertIn(text, draft)
        self.assertNotIn("Stamp", draft)                         # the permission itself is only in the record
        theirs_now = self.op("readFacts", id="p-nora")
        # The page takes our marks out: whoever presses Confirm confirms every part (engineFactsRead, server/engine-staff.mjs).
        marked = "\n".join(x.removesuffix(" (to be confirmed)") if x.startswith("## ") else x for x in draft.splitlines() if not x.startswith("**DRAFT, to be confirmed.**"))
        self.assertEqual((theirs_now["draft"]["text"].strip(), theirs_now["confirmed"]), (re.sub(r"\n{3,}", "\n\n", marked).strip(), None))
        self.assertNotIn("to be confirmed", theirs_now["draft"]["text"])
        self.assertTrue(theirs_now["cv"]["id"])                  # which CV it was made from, so the page can say when there is a newer one
        self.assertEqual(theirs_now["draft"]["cvId"], theirs_now["cv"]["id"])
        self.assertEqual([x.name for x in self.home.rglob("*") if x.suffix == ".pdf"], [])      # GradHarbour's rule: the file is never kept
        self.assertIn("never saved here", path.with_name("base_cv.txt").read_text(encoding="utf-8"))
        self.assertEqual({what for what, _ in self.missing("nora-byrne")}, {"facts"})        # only what a person has to do
        file = path.with_name("candidate.json")                  # their wishes are where the search for jobs reads them
        c = json.loads(file.read_text(encoding="utf-8"))
        self.assertEqual((c["targets"], c["locations"]["accept"], c["min_salary"]["amount"], c["languages"]["fluent"], [x["field"] for x in c["contact"]]),
                         ({"roles": ["Marketing executive", "Content marketing"], "avoid_employers": ["Umbrella Corp"]}, ["Cork", "Dublin"], 32000, ["English (native)"],
                          ["city", "phone", "email"]))
        self.assertEqual(c["rights"], [{"cc": "IE", "may": True}])               # a Stamp 1G ends, so "no sponsor" is not noted as for good
        self.assertNotIn("<", json.dumps(c))
        file.write_text(json.dumps({**c, "min_salary": {"currency": "EUR", "amount": 35000, "period": "year"}}), encoding="utf-8")
        self.assertEqual(self.tool("pull", "nora-byrne")["clients"][0]["did"], [])
        self.op("form", id="p-nora", form={**FORM, "name": "Nora Byrne", "skills": "Mailchimp, WordPress, Canva", "roles": "Copywriter", "minimumPay": 30000,
                                           "linkedin": "https://www.linkedin.com/in/nora-byrne-example/"})
        self.tool("pull", "nora-byrne")                          # nobody touched the draft, so the new one takes its place
        self.assertIn("Canva", path.read_text(encoding="utf-8"))
        c = json.loads(file.read_text(encoding="utf-8"))
        self.assertEqual((c["targets"]["roles"], c["min_salary"]["amount"], c["contact"][-1]["value"]), (["Copywriter"], 35000, "linkedin.com/in/nora-byrne-example"))
        self.store.save_client({"id": "nora-byrne", "status": "active"})        # a person here starts them too early
        job = self.job("p-nora", "Acme Foods")
        did, waits, _ = self.push()
        self.assertEqual(did, {("match", job): "created"})
        self.assertIn("facts are not confirmed yet", waits[0])
        self.store.save_client({"id": "nora-byrne", "status": "paused"})
        path.with_name("projects_certs.md").write_bytes((DEMO / "profile" / "projects_certs.md").read_bytes())
        good = (DEMO / "profile" / "facts.md").read_text(encoding="utf-8").strip() + "\n"
        self.op("facts", id="p-nora", text=good)                 # a named person of the team read them and confirmed them
        row = self.tool("pull", "nora-byrne")["clients"][0]
        self.assertEqual({(x["kind"], x["state"]) for x in row["did"]}, {("facts", "written"), ("client", "active")})
        self.assertEqual((path.read_text(encoding="utf-8"), self.missing("nora-byrne")), (good, []))
        self.assertEqual(self.push()[0], {("cv", job): "created"})
        path.write_text(good + "- Ran a team of 40\n", encoding="utf-8")        # changed here by hand: the team's text comes back
        self.op("form", id="p-nora", form={**FORM, "name": "Nora Byrne", "skills": "Excel"})
        row = self.tool("pull", "nora-byrne")["clients"][0]
        self.assertEqual([x["state"] for x in row["did"] if x["kind"] == "facts"], ["written", "sent"])     # and a new draft goes up
        self.assertEqual(path.read_text(encoding="utf-8"), good)
        theirs_now = self.op("readFacts", id="p-nora")
        self.assertIn("Excel", theirs_now["draft"]["text"])
        self.assertEqual(theirs_now["confirmed"]["text"].strip(), good.strip())

    def test_closed_and_skipped(self):
        """closed jobs: one that was there or that we read and left out is closed there, any other never goes; closed or taken back there is so here"""
        self.customers("p-nora")
        gone, never, theirs_first = self.job("p-nora", "Acme Foods"), self.job("p-nora", "Globex", status="skipped", fit=None), self.job("p-nora", "Initech")
        left_out, unwanted = self.job("p-nora", "Wayne Foods", status="skipped", fit=48), self.job("p-nora", "Umbrella", status="skipped", fit=48)
        did, waits, _ = self.push()
        self.assertEqual((did[("match", left_out)], ("match", unwanted) in did, waits), ("created", False, []), "an employer they never want: no word about it")
        self.set("p-nora", gone, status="closed", open_reason="The page says: this job is filled")
        self.assertEqual(self.push(), ({("close", gone): "updated"}, [], []))
        there = {m["company"]: m for m in self.there("p-nora")["matches"]}
        self.assertEqual(there["Acme Foods"]["closedReason"], "The advert is closed: The page says: this job is filled")
        self.assertNotIn("Globex", there)
        self.assertEqual((there["Wayne Foods"]["closedReason"], there["Wayne Foods"]["fit"]["score"]), ("Left out by ApplyJet", 48))
        desk = gh.Person(gh.Link(self.url, self.op("agent", name="other-run")["key"]), "p-nora", "nora.byrne@example.com")
        url = there["Initech"]["url"]                            # the other run saw that this one is closed
        desk.sync("close", [{"key": gh.record_key("p-nora", "close", url), "url": url, "reason": "No longer listed"}])
        desk.release()
        self.tool("pull", "--all")
        self.assertEqual([self.get("p-nora", x)["status"] for x in (gone, never, theirs_first)], ["closed", "skipped", "closed"])
        self.assertEqual(self.push(), ({}, [], []))
        back = self.job("p-nora", "Hooli")
        self.push()
        role = self.there("p-nora")["matches"][-1]["id"]
        self.op("decide", match=role, decision="approve")
        self.op("withdraw", id="p-nora", email="nora.byrne@example.com", match=role)       # the customer changed their mind
        self.set("p-nora", back, status="applied", date=TODAY)
        self.assertIn("at GradHarbour this role is skipped, and here it says applied", self.push()[1][0])
        self.set("p-nora", back, status="tailored")
        self.tool("pull", "--all")
        self.assertEqual(self.get("p-nora", back)["status"], "skipped")

    def test_history(self):
        """applications from before the customer joined: only when named, with their result and its day"""
        self.customers("p-nora")
        old = self.job("p-nora", "Acme Foods", status="rejected", date="2026-11-10", email_date="2026-11-20", email_summary="Rejection: Sorry", ats_score=61, gates_passed=None)
        did, waits, _ = self.push()
        self.assertEqual(did, {})
        self.assertIn(f"To add it as history: --job {old}", waits[0])
        did, waits, _ = self.push("nora-byrne", "--job", old)
        self.assertEqual((did, waits), ({("match", old): "created", ("cv", old): "created", ("application", old): "created", ("email", old): "created"}, []))
        app, = self.there("p-nora")["applications"]
        self.assertEqual((app["status"], app["submittedOn"]), ("rejected", "2026-11-10"))
        self.assertEqual(self.push(), ({}, [], []))
        self.assertIn("has no application nothing", self.push("nora-byrne", "--job", "nothing", ok=False)[2][0])

    @unittest.skipUnless(shutil.which("soffice") or os.path.exists(r"C:/Program Files/LibreOffice/program/soffice.exe"), "LibreOffice is not installed")
    def test_real_pdf(self):
        """the PDF of a CV is made from the Word file with LibreOffice"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        path = self.home / "clients" / "nora-byrne" / "resumes" / "CV-acme-foods.pdf"
        path.unlink()
        self.assertEqual(self.push()[0][("cv", job)], "created")
        self.assertGreater(path.stat().st_size, 10000)
        self.assertEqual(self.there("p-nora")["cvs"][0]["sha256"], sha(path.read_bytes()))


class ManyCustomers(World):
    def test_roster(self):
        """the list: new, the same name twice, left, back, changed, paused there, deletion; a first look saves nothing"""
        for id in ("p-nora", "p-omar"):
            self.person(id)
        self.person("p-ana", services={"linkedin": "2027-06-30"})         # bought no job work: not for this tool
        self.person("p-mei", name="Nora Byrne", email="n.byrne@example.org", dailyCap=3, services={"application-support": "2027-03-31", "linkedin": "2027-06-30"})
        first = self.tool("roster")["people"]
        self.assertEqual([p["state"] for p in first], ["new"] * 3)
        self.assertEqual([c["id"] for c in self.store.clients()], ["me"])
        self.assertEqual(self.tool("push", "--all")["clients"], [])
        self.assertIn("nora-byrne is not a GradHarbour customer here. There are: none yet", self.tool("pull", "nora-byrne", ok=False)["error"])
        self.tool("roster", "--save")
        clients = {c["id"]: c for c in self.store.clients() if c["id"] != "me"}
        self.assertEqual(set(clients), {"nora-byrne", "nora-byrne-2", "omar-haddad"})
        second, = [c for c in clients.values() if c["email"] == "n.byrne@example.org"]
        self.assertEqual((second["external"]["gradharbour"], second["end"], second["consent_on"], second["status"]),
                         ({"id": "p-mei", "email": "n.byrne@example.org", "new": True}, "2027-03-31", "2026-12-02", "paused"))
        plan = json.loads((self.home / "clients" / second["id"] / "data" / "settings" / "schedule.json").read_text(encoding="utf-8"))
        self.assertEqual((plan["daily_target"], plan["weekly_target"]), (3, 5))
        self.assertEqual({p["state"] for p in self.tool("roster", "--save")["people"]}, {"same"})

        self.store.save_client({"id": "omar-haddad", "status": "active"})
        self.op("service", id="p-omar", service="linkedin", expiresOn="2027-06-30")
        self.op("service", id="p-omar", service="application-support", expiresOn="2026-12-10")
        self.op("deletion", id="p-nora")
        self.op("cap", id="p-mei", dailyCap=2)
        states = {p["client"]: p for p in self.tool("roster", "--save")["people"]}
        nora = next(c for c in clients if c != second["id"] and c.startswith("nora"))
        self.assertEqual({k: p["state"] for k, p in states.items()}, {nora: "delete", second["id"]: "changed", "omar-haddad": "left"})
        self.assertIn("python tools/clients.py delete", states[nora]["why"])
        self.assertEqual({c["id"]: c["status"] for c in self.store.clients()}, {"me": "active", nora: "paused", second["id"]: "paused", "omar-haddad": "paused"})
        self.assertEqual(self.store.get(second["id"], "settings", "schedule")["daily_target"], 2)
        self.assertIn("asked GradHarbour to delete their data", self.tool("pull", nora, ok=False)["clients"][0]["error"])

        def omar():
            state, = [p["state"] for p in self.tool("roster", "--save")["people"] if p["client"] == "omar-haddad"]
            c = self.store.client("omar-haddad")
            return state, c["status"], c["end"]
        self.op("service", id="p-omar", service="application-support", expiresOn="2027-02-28")
        self.assertEqual(omar(), ("back", "active", "2027-02-28"))
        self.op("desk", id="p-omar", on=False)                   # the team pressed Pause ApplyJet
        self.assertEqual([omar(), omar()], [("paused", "paused", "2027-02-28")] * 2)
        self.op("desk", id="p-omar", on=True)
        self.assertEqual([omar(), omar()], [("back", "active", "2027-02-28"), ("same", "active", "2027-02-28")])
        self.store.save_client({"id": "omar-haddad", "status": "paused"})        # a person here paused them: that stays
        self.assertEqual(omar(), ("same", "paused", "2027-02-28"))

    def test_roster_and_clients_added_by_hand(self):
        """the list: somebody added here by hand is linked when email and name fit; when the name is another one nobody is linked"""
        for id in ("p-nora", "p-omar"):
            self.person(id)
        self.store.save_client({"id": "wrong", "name": "Mei Lin", "email": "nora.byrne@example.com"})
        self.store.save_client({"id": "omar", "name": "Omar Haddad", "email": "Omar.Haddad@example.com"})
        self.store.put("omar", "settings", {"id": "schedule", "daily_target": 2, "days": ["mon"], "mode": "prepare"})
        rows = {p["name"]: p for p in self.tool("roster", "--save")["people"]}
        self.assertEqual([(rows[n]["client"], rows[n]["state"]) for n in ("Nora Byrne", "Omar Haddad")], [(None, "unsure"), ("omar", "changed")])
        self.assertIn("is also on the record of wrong (Mei Lin). Nobody was linked.", rows["Nora Byrne"]["why"])
        self.assertIsNone(self.store.client("wrong").get("external"))
        self.assertEqual(self.store.client("omar")["external"]["gradharbour"]["id"], "p-omar")
        self.assertEqual({c["id"] for c in self.store.clients()}, {"me", "omar", "wrong"})

    def test_times(self):
        """a time that ends in Z, as other programs write it, is read on every Python that we promise"""
        real = gh.dt.datetime

        class Old(real):
            @classmethod
            def fromisoformat(cls, text):                        # the rule of Python 3.10
                if text.endswith("Z"):
                    raise ValueError(text)
                return real.fromisoformat(text)
        with unittest.mock.patch.object(gh.dt, "datetime", Old):
            self.assertEqual(gh.irish_day("2026-12-22T23:30:00Z"), "2026-12-22")
            self.assertEqual(batch.clients._time("2026-12-22T23:30:00Z").isoformat(), "2026-12-22T23:30:00+00:00")

    def test_two_and_five_at_once(self):
        """two, then five customers at the same time, from two processes: every role, CV and letter is with the right person"""
        for ids in (("p-nora", "p-omar"), tuple(PEOPLE)):
            with self.subTest(customers=len(ids)):
                new = [x for x in ids if not self.store.client(PEOPLE[x][1])]
                self.customers(*new)
                made = {(x, f"{PEOPLE[x][0].split()[0]} Works {len(ids)}{n}") for x in ids for n in range(2)}
                for id, company in sorted(made):
                    self.job(id, company)
                runs = [self.process("push", "--all", "--send", "--json") for _ in range(2)]
                for run in runs:                                 # at the same time; a customer that the other process has is left to it
                    out, err = run.communicate(timeout=60)
                    self.said += [out, err]
                    for r in json.loads(out)["clients"]:
                        self.assertTrue(r["ok"] or "works on 'gradharbour'" in r["error"], r)
                self.push()                                      # what neither of them did
                people = self.op("state")["people"]
                for id in ids:
                    name, cid, email, _ = PEOPLE[id]
                    mine = {c for x, c in made if x == id}
                    there = people[id]
                    self.assertEqual({m["company"] for m in there["matches"][-2:]}, mine)
                    for m in there["matches"][-2:]:
                        cv, = [c for c in there["cvs"] if c["matchId"] == m["id"]]
                        self.assertEqual(cv["sha256"], sha((self.home / "clients" / cid / "resumes" / f"CV-{db.slug(m['company'])}.pdf").read_bytes()))
                        self.assertTrue(cv["letter"].endswith(name), cv["letter"][-60:])
                self.assertEqual(self.op("state")["leases"], [])
        for id in PEOPLE:                                        # five at once the other way, with a different answer for each
            self.op("form", id=id, form={**FORM, "name": PEOPLE[id][0], "phone": PEOPLE[id][3], "expectedPay": f"pay of {id}"})
        self.tool("pull", "--all")
        for id, (_, cid, _, phone) in PEOPLE.items():
            said = {x["q"]: x["a"] for x in self.store.list(cid, "answers")}
            self.assertEqual((said["Expected salary (EUR per year)"], said["Phone"]), (f"pay of {id}", phone))
            self.assertEqual({d["company"].split()[0] for d in self.store.list(cid, "applications")}, {PEOPLE[id][0].split()[0]})

    def test_wrong_person(self):
        """a wrong pair of id and email reaches nobody, another client's paper is refused, one client's run stays with that client"""
        self.customers("p-nora", "p-omar")
        job, other = self.job("p-nora", "Acme Foods"), self.job("p-omar", "Globex")
        link = {"id": "p-nora", "email": "omar.haddad@example.com"}
        self.store.save_client({"id": "nora-byrne", "external": {"gradharbour": link}})
        did, _, problems = self.push(ok=False)
        self.assertEqual(did, {("match", other): "created", ("cv", other): "created"})
        self.assertIn("knows nobody with the id and email we keep for nora-byrne", problems[0])
        self.store.save_client({"id": "nora-byrne", "external": {"gradharbour": {"id": "p-omar", "email": "omar.haddad@example.com"}}})
        self.assertIn("linked to the same GradHarbour person", self.tool("push", "--all", "--send", ok=False)["error"])
        self.store.save_client({"id": "nora-byrne", "external": {"gradharbour": {"id": "p-nora", "email": "nora.byrne@example.com"}}})
        clients = self.home / "clients"
        shutil.copy(clients / "omar-haddad" / "resumes" / "CV-globex.docx", clients / "nora-byrne" / "resumes" / "CV-acme-foods.docx")
        did, waits, _ = self.push()
        self.assertEqual(did, {("match", job): "created"})
        self.assertIn("client omar-haddad is in it", waits[0])
        self.set("p-nora", job, resume="../omar-haddad/resumes/CV-globex.docx")
        self.assertIn("not a file inside the client's folder", self.push()[1][0])
        self.assertEqual(self.there("p-nora")["cvs"], [])
        with unittest.mock.patch.dict(os.environ, {"APPLYJET_CLIENT": "nora-byrne"}):
            for args in (["push", "--all"], ["push", "omar-haddad"], ["roster"]):
                self.assertIn("This run works for nora-byrne only", self.tool(*args, ok=False)["error"])
            self.assertEqual([r["client"] for r in self.tool("push")["clients"]], ["nora-byrne"])


class Limits(World):
    def test_held_back_before_the_call(self):
        """ATS under the team's lowest score, checks not passed, daily limit, paused there or here, an employer they do not want, no https link: held back with the reason"""
        self.customers("p-nora", dailyCap=1)
        best, second = self.job("p-nora", "Acme Foods", fit=95, handoff="Stopped: CAPTCHA on the form"), self.job("p-nora", "Globex", fit=70)
        did, waits, _ = self.push()
        self.assertEqual(did, {("match", best): "created", ("match", second): "created", ("cv", best): "created"})
        self.assertEqual(waits, ["the limit of 1 CVs a day is reached. The rest goes tomorrow"])
        queue = self.op("state")["queue"]
        self.assertEqual({q["reason"] for q in queue.values()} - {None, ""}, {"captcha"})
        self.op("cap", id="p-nora", dailyCap=12)
        self.op("settings", id="p-nora", settings={"resume.limits.ats": 85})     # the standard; only an owner gives one customer a lower one
        low, unchecked, plain_http = self.job("p-nora", "Initech"), self.job("p-nora", "Hooli", gates_passed=False), self.job("p-nora", "Vandelay", link="http://jobs.example.com/v")
        self.job("p-nora", "Umbrella (Ireland) Ltd")             # "Umbrella Corp" is on their list of employers they never want
        (self.home / "clients" / "nora-byrne" / "jobs" / "jd-initech.txt").write_text(
            "Staff Nurse\n" + "Theatre nurse with NMBI registration, wound care, medication, patient care and infection control. " * 5, encoding="utf-8")
        did, waits, _ = self.push()
        self.assertEqual({k for k in did if k[0] == "cv"}, {("cv", second)})
        text = "\n".join(waits)
        for reason in ("on ATS Hound and needs 85", "has not passed the checks", "job link that starts with https", "never wants to work for Umbrella"):
            self.assertIn(reason, text)
        self.op("desk", id="p-nora", on=False)
        self.set("p-nora", low, jd_file=None)                    # would go now
        did, waits, _ = self.push()
        self.assertEqual(did, {})
        self.assertIn(gh.PAUSED, " ".join(waits))
        self.op("desk", id="p-nora", on=True)
        self.store.save_client({"id": "nora-byrne", "status": "paused"})
        self.set("p-nora", second, status="closed")
        did, waits, _ = self.push()
        self.assertEqual(did, {("close", second): "updated"})    # results still go
        self.assertTrue(any("gets no new work now: paused" in w for w in waits), waits)
        self.assertEqual(len(self.there("p-nora")["cvs"]), 2)

    def test_untrue_letter(self):
        """a letter that says something the facts do not have, or that was written for another company, stays here with the reason, however it got its place"""
        self.customers("p-nora")
        for company, change, reason in (("Acme Foods", ("31%", "71%"), "not in the facts: 71%"), ("Globex", ("join Globex", "join Initech"), "it does not name the company (Globex)")):
            with self.subTest(company):
                job = self.job("p-nora", company)
                letter = self.home / "clients" / "nora-byrne" / self.get("p-nora", job)["letter"]
                good = letter.read_bytes()
                letter.write_bytes(word(good, "p-nora", company, change))
                did, waits, _ = self.push("nora-byrne", "--job", job)
                self.assertEqual(did, {("match", job): "created"})
                self.assertIn(reason, " ".join(waits))
                letter.write_bytes(good)
                letter.with_suffix(".pdf").write_bytes(pdf(company))
                self.assertEqual(self.push("nora-byrne", "--job", job)[0], {("cv", job): "created"})

    def test_letter_files(self):
        """the letter goes as Word and PDF beside its text. A website that does not know them yet, or a computer without LibreOffice, never holds the CV back"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        folder = self.home / "clients" / "nora-byrne" / "resumes"
        self.op("fault", path="/api/agent/cv/", after=2, times=1, status=404)     # after the Word copy and the text of the letter
        self.assertEqual(self.push(), ({("match", job): "created", ("cv", job): "created"}, [], []))
        cv, = self.there("p-nora")["cvs"]
        self.assertEqual((bool(cv["letter"]), cv["letterDocx"], cv["letterPdf"]), (True, None, None))
        self.assertEqual(self.push(), ({}, [], []))              # and is not asked every hour

        other = self.job("p-nora", "Globex")
        (folder / "Letter-globex.pdf").unlink()
        with unittest.mock.patch.object(gh.pagecount, "soffice", side_effect=SystemExit("LibreOffice was not found")):     # also on a computer that has it
            did, waits, problems = self.push()
        self.assertEqual((did, problems), ({("match", other): "created"}, []))
        self.assertIn("LibreOffice could not make the PDF of Letter-globex.docx", waits[0])
        cv = self.there("p-nora")["cvs"][1]
        self.assertEqual((bool(cv["letter"]), cv["letterDocx"], cv["letterPdf"]), (True, sha((folder / "Letter-globex.docx").read_bytes()), None))
        (folder / "Letter-globex.pdf").write_bytes(pdf("p-nora Globex letter"))
        self.assertEqual(self.push(), ({("cv", other): "updated"}, [], []))
        self.assertEqual(self.there("p-nora")["cvs"][1]["letterPdf"], sha((folder / "Letter-globex.pdf").read_bytes()))

    def test_opened_in_word(self):
        """a letter that somebody opened in Word goes clean, and the file on this computer stays the one that was approved. A file that still says what made it is
        refused with the reason in the report, and what belongs to the CV goes all the same"""
        self.customers("p-nora")
        folder = self.home / "clients" / "nora-byrne" / "resumes"

        def change(path, **parts):
            was = path.stat()
            with zipfile.ZipFile(path) as z:
                kept = {n: z.read(n) for n in z.namelist()}
            kept.update({k.replace("__", "/") + ".xml": v for k, v in parts.items()})
            with zipfile.ZipFile(path, "w") as z:
                for n, data in kept.items():
                    z.writestr(n, data)
            os.utime(path, ns=(was.st_atime_ns, was.st_mtime_ns))        # its PDF stays, also on a computer without LibreOffice
        job = self.job("p-nora", "Acme Foods")
        letter = folder / "Letter-acme-foods.docx"
        change(letter, docProps__app=b"<Properties><Application>Microsoft Office Word</Application></Properties>")
        before = letter.read_bytes()
        self.assertEqual(self.push(), ({("match", job): "created", ("cv", job): "created"}, [], []))
        cv, = self.there("p-nora")["cvs"]
        self.assertTrue(cv["letterDocx"] and cv["letterPdf"])
        self.assertEqual(letter.read_bytes(), before)
        self.assertEqual(self.push(), ({}, [], []))

        other = self.job("p-nora", "Globex")
        change(folder / "Letter-globex.docx", word__comments=b'<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')
        rows = self.tool("push", "--all", "--send", ok=False)["clients"]
        self.assertIn("it has the part word/comments.xml", " ".join(x["text"] for r in rows for x in r["did"] if x["state"] == "rejected"))
        self.assertEqual(self.push(), ({}, [], []))              # said once: the CV has its place

        third = self.job("p-nora", "Initech")
        with unittest.mock.patch.object(gh.Job, "clean", lambda job, docx: before if docx.name.startswith("CV") else docx.read_bytes()):
            rows = self.tool("push", "--all", "--send", ok=False)["clients"]
        self.assertIn("docProps/app.xml", " ".join(x["text"] for r in rows for x in r["did"] if x["state"] == "rejected"))
        self.assertTrue(self.there("p-nora")["cvs"][2]["letterDocx"], "the letter goes although the Word copy was refused")
        self.assertEqual(self.push()[0], {("cv", third): "updated"})      # and the Word copy goes as soon as it may

    def test_words(self):
        """the words of a CV go with it, what would raise its score, and its weak lines. A page that was changed after the Word file was made does not"""
        self.customers("p-nora")
        folder = self.home / "clients" / "nora-byrne"
        page = folder / "resumes_md" / "acme_v8.md"
        page.parent.mkdir(exist_ok=True)
        page.write_text("## Professional Summary\nMarketing executive.\n\n## Professional Experience\n**Marketing Assistant**\n- Responsible for the newsletter\n- Grew the list by 31% with weekly tests\n\n"
                        "## Key Optimizations Summary\nMissing from the customer: nothing", encoding="utf-8")
        job = self.job("p-nora", "Acme Foods", resume_md="resumes_md/acme_v8.md")
        advert = folder / self.get("p-nora", job)["jd_file"]
        advert.write_text(advert.read_text(encoding="utf-8") + "\nTableau, Tableau, Tableau and Salesforce.", encoding="utf-8")
        self.assertEqual(self.push(), ({("match", job): "created", ("cv", job): "created"}, [], []))
        cv, = self.there("p-nora")["cvs"]
        self.assertTrue(cv["source"].startswith("## Professional Summary") and "Key Optimizations" not in cv["source"], cv["source"])
        self.assertEqual([x["line"] for x in json.loads(cv["weak"])], ["Responsible for the newsletter"])
        got = json.loads(cv["gains"])
        self.assertEqual((got[0]["what"].lower(), len(got) <= 5, all(x["points"] > 0 for x in got)), ("tableau", True, True), got)
        self.assertEqual(got, sorted(got, key=lambda x: -x["points"]))
        self.assertEqual(self.push(), ({}, [], []))

        other = self.job("p-nora", "Globex", resume_md="resumes_md/globex_v8.md")
        late = page.with_name("globex_v8.md")
        late.write_text("## Professional Summary\nThe next version.", encoding="utf-8")
        os.utime(late, (time.time() + 600, time.time() + 600))
        self.push()
        self.assertEqual(self.there("p-nora")["cvs"][1]["source"], None)
        self.assertEqual(self.push(), ({}, [], []))

    def test_job_search_only(self):
        """a customer who bought only the search for jobs: the role goes, no CV goes, and nobody here goes on with it"""
        self.customers("p-nora", services={"job-search": "2027-06-30"})
        job = self.job("p-nora", "Acme Foods", status="shortlisted")
        self.assertEqual(self.push(), ({("match", job): "created"}, [], []))
        self.assertEqual(self.get("p-nora", job)["handoff"], gh.WITH_TEAM)
        self.set("p-nora", job, status="tailored")
        self.assertRegex(self.push()[1][0], "has no live service for this at GradHarbour")
        self.assertEqual(self.there("p-nora")["cvs"], [])

    def test_refused_by_gradharbour(self):
        """another agent has the step, the service ends in the middle, the daily limits there, a refused record: clear, and tried again"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        desk = gh.Link(self.url, self.op("agent", name="other-run")["key"])
        nora = gh.Person(desk, "p-nora", "nora.byrne@example.com")
        nora.lease("cv")
        did, waits, _ = self.push()
        self.assertEqual(did, {("match", job): "created"})
        self.assertRegex(waits[0], "other-run holds the tailor step")
        nora.release()
        ends = unittest.mock.patch.object(gh.Push, "cvs", autospec=True, side_effect=lambda run, ready, go=gh.Push.cvs: (
            self.op("service", id="p-nora", service="application-support", expiresOn="2026-12-10"), go(run, ready)))
        with ends:
            did, waits, _ = self.push()
        self.assertEqual(did, {})
        self.assertRegex(waits[0], "no live paid service")
        self.assertRegex(self.push()[1][0], "has no live service for this at GradHarbour")
        self.op("service", id="p-nora", service="application-support", expiresOn="2027-12-31")
        self.op("fault", path="/api/agent/cv", status=429, error="This person's daily cap of 12 tailored CVs is reached for today. Try again tomorrow.")
        self.assertRegex(self.push()[1][0], "Try again tomorrow")
        for status, said in ((413, "The CV is larger than 5 MB."), (415, "This is not a PDF."), (422, "The file does not match its fingerprint.")):
            self.op("fault", path="/api/agent/cv", status=status, error=said)
            row, = self.tool("push", "--all", "--send", ok=False)["clients"]
            self.assertEqual([(x["kind"], x["state"], x["text"]) for x in row["did"]], [("cv", "rejected", said)])
        self.assertEqual(self.push()[0], {("cv", job): "created"})
        second = self.job("p-nora", "Globex")
        self.op("runs", limit=0)                                 # the owner's daily limit of runs: a push with new roles is one
        did, waits, _ = self.push()
        self.assertEqual(did, {})
        self.assertRegex(waits[0], "[Cc]loud runs")
        self.op("runs", limit=500)
        self.assertEqual(self.push()[0], {("match", second): "created", ("cv", second): "created"})
        self.op("mode", id="p-nora", mode="withdrawn")
        self.assertIn("Application Support is stopped", self.push()[1][0])
        self.assertIn("Application Support is stopped", self.tool("pull", "--all")["clients"][0]["waits"][0]["why"])

    def test_cv_already_there(self):
        """a CV of another agent stays unless the job is named, and an approved CV always stays"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        desk = gh.Link(self.url, self.op("agent", name="other-run")["key"])
        nora, url = gh.Person(desk, "p-nora", "nora.byrne@example.com"), "https://www.jobs.example.com/acme-foods/1/"
        r, = nora.sync("match", [{"key": gh.record_key("p-nora", "match", url), "url": url, "company": "Acme Foods Ltd", "role": "Executive", "location": "Cork"}])
        file = pdf("their CV")
        nora.file("PUT", "", file, "cv.pdf", "application/pdf", {"X-Record-Key": gh.record_key("p-nora", "cv", url, "|" + sha(file)), "X-Match-Id": r["id"],
                                                                 "X-Job-Url": url, "X-ATS-Score": "88"})
        nora.release()
        did, waits, _ = self.push()
        self.assertEqual(did, {})                                # the same job, known by its link
        self.assertIn(f"To put yours in its place: --job {job}", waits[0])
        self.assertEqual(self.push("nora-byrne", "--job", job)[0], {("cv", job): "created"})
        self.op("decide", match=r["id"], decision="approve")
        path = self.home / "clients" / "nora-byrne" / "resumes" / "CV-acme-foods.docx"
        path.write_bytes(word(path.read_bytes(), "p-nora", "a newer version"))
        self.assertIn("the version before this one, and that one stays", self.push()[1][0])


class BadDays(World):
    def test_server_errors(self):
        """an error once is tried again; a longer one stops that customer, gives the steps back, and the next run does the rest"""
        self.customers("p-nora", "p-omar")
        job, other = self.job("p-nora", "Acme Foods"), self.job("p-omar", "Globex")
        self.op("fault", path="/api/agent/sync", status=502)
        self.op("fault", path="/api/agent/cv/", status=503, times=8)      # after the PDF: Word copy and letter fail for both
        did, _, problems = self.push(ok=False)
        self.assertEqual(did, {("match", job): "created", ("match", other): "created"})
        self.assertEqual(len(problems), 2)
        self.assertRegex(problems[0], r"problem of its own \(503.*run the same command again later")
        self.assertEqual(self.op("state")["leases"], [])
        first = self.there("p-nora")["cvs"]
        self.assertEqual((len(first), first[0]["docx"], first[0]["letter"]), (1, None, None))
        did, _, _ = self.push()
        self.assertEqual(did, {("cv", job): "updated", ("cv", other): "updated"})
        again = self.there("p-nora")["cvs"]
        self.assertEqual((len(again), again[0]["id"]), (1, first[0]["id"]))
        self.assertTrue(again[0]["docx"] and again[0]["letter"])

    def test_lost_answers(self):
        """an answer that never arrives: the same record is known again, nothing is there twice"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        self.op("fault", path="/api/agent/sync", lose=True)
        self.op("fault", path="/api/agent/cv", lose=True)
        self.assertEqual(self.push()[0], {("match", job): "duplicate", ("cv", job): "duplicate"})
        second = self.job("p-nora", "Globex")
        self.op("fault", path="/api/agent/sync", lose=True, times=4)      # and when it never comes at all, the next run sees it
        self.assertIn("No answer from GradHarbour", self.push(ok=False)[2][0])
        self.assertEqual(self.push()[0], {("cv", second): "created"})
        third = self.job("p-nora", "Initech")
        self.op("fault", path="/api/agent/cv", lose=True, times=4)
        self.push(ok=False)
        self.assertEqual(self.push()[0], {("cv", third): "updated"})
        there = self.there("p-nora")
        self.assertEqual((len(there["matches"]), len(there["cvs"])), (3, 3))
        self.assertTrue(all(c["docx"] and c["letter"] for c in there["cvs"]))

    def test_key_and_network(self):
        """key refused, server gone, wrong address, wrong or missing key file: one clear sentence; no other address is ever called"""
        self.customers("p-nora", "p-omar")
        self.job("p-nora", "Acme Foods"), self.job("p-omar", "Globex")
        self.op("fault", path="/api/agent/people", status=401, error="Send a valid agent key.", times=9)
        problems = self.push(ok=False)[2]
        self.assertTrue(any("An owner makes a new key" in p for p in problems), problems)
        self.assertEqual(self.there("p-nora")["matches"] + self.there("p-omar")["matches"], [])
        folder = self.home / ".gradharbour" / "agents"
        folder.mkdir(parents=True)
        second = self.op("agent", name="second")["key"]
        (folder / "second.env").write_text(f"# made by the owner\nGRADHARBOUR_URL={self.url}\nGRADHARBOUR_AGENT_KEY='{second}'\n", encoding="utf-8")
        with unittest.mock.patch.dict(os.environ):
            del os.environ["GRADHARBOUR_URL"], os.environ["GRADHARBOUR_AGENT_KEY"]
            self.assertIn("no agent key on this computer", self.tool("check", ok=False)["error"])
            self.assertIn("second.env", self.tool("check", "--agent", "second")["key"])
            with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_AGENT": "second"}):
                self.assertIn("second.env", self.tool("check")["key"])
            with unittest.mock.patch.object(ws, "CODE", str(self.home)):
                self.assertIn("inside this repo", self.tool("check", "--agent", "second", ok=False)["error"])
            for address in ("http://gradharbour.com", "https://user:pass@gradharbour.com", "gradharbour.com", "ftp://127.0.0.1", "http://127.0.0.1.example.com"):
                os.environ.update(GRADHARBOUR_URL=address, GRADHARBOUR_AGENT_KEY=second)
                self.assertIn("GRADHARBOUR_URL must look like https://gradharbour.com", self.tool("check", ok=False)["error"])
        self.assertNotIn(second, "".join(self.said))
        with self.assertRaisesRegex(AssertionError, "tried to reach"):
            gh.Link("https://gradharbour.com", self.key).call("GET", "/api/agent/roster")
        self.op("fault", path="/api/agent/roster", status=302, headers={"Location": "https://example.com/"})
        self.assertIn("the key only goes to the one in GRADHARBOUR_URL", self.tool("check", ok=False)["error"])
        self.op("revoke", name="applyjet")
        self.assertIn("An owner makes a new key", self.tool("check", ok=False)["error"])
        self.stop()
        with unittest.mock.patch.object(gh, "WAITS", ()):        # one try: Windows needs two seconds for each
            self.assertIn("No answer from GradHarbour", self.tool("check", ok=False)["error"])

    def test_ctrl_c(self):
        """Ctrl+C in the middle: the steps are given back at once and the next run does the rest"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        self.op("fault", path="/api/agent/cv", status=503, times=1)
        windows = os.name == "nt"
        with unittest.mock.patch.dict(os.environ, {"TEST_WAITS": "30"}):
            run = self.process("push", "--all", "--send", "--json", **({"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if windows else {}))
        end = time.monotonic() + 20
        while time.monotonic() < end and not any(x["stage"] == "tailor" for x in self.op("state")["leases"]):
            time.sleep(0.1)
        time.sleep(0.3)
        run.send_signal(signal.CTRL_BREAK_EVENT if windows else signal.SIGINT)
        out, err = run.communicate(timeout=20)
        self.said += [out, err]
        self.assertEqual(run.returncode, 1, out + err)
        self.assertIn("Stopped. What is done stays done", json.loads(out)["clients"][0]["error"])
        self.assertEqual(self.op("state")["leases"], [])
        self.assertEqual(self.push()[0], {("cv", job): "created"})


class Rest(World):
    def test_report_check_connections(self):
        """run-report, check and connections"""
        self.person("p-omar", autopilot=False)
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        self.job("p-nora", "Globex", status="shortlisted", gates_passed=None, gated_at=None)
        self.set("p-nora", self.job("p-nora", "Initech"), status="skipped")
        self.push()
        self.set("p-nora", job, open_check="open", open_checked=TODAY)
        r = self.tool("run-report", "nora-byrne", "--error", "One page did not open")
        self.assertEqual((r["found"], r["built"], r["dropped"], r["avgAts"], len(r["checkedOpen"]), r["sent"]), (3, 2, {"fit": 1}, 91, 1, False))
        self.assertEqual(self.there("p-nora")["runs"], [])
        self.tool("run-report", "nora-byrne", "--error", "One page did not open", "--send")
        run, = self.there("p-nora")["runs"]
        self.assertEqual((run["agent"], run["found"], run["built"], json.loads(run["errors"])), ("applyjet", 3, 2, ["One page did not open"]))
        self.assertTrue(self.tool("run-report", "nora-byrne", "--send")["nothing_new"])      # the same work is never reported twice
        self.assertEqual(len(self.there("p-nora")["runs"]), 1)
        with batch.clients.database() as s:                      # a worker looks for jobs and finds nothing: GradHarbour hears of that run too
            batch.claim(s, "w1", "nora-byrne", any_time=True)
        with unittest.mock.patch.dict(os.environ, {"APPLYJET_CLIENT": "nora-byrne"}):
            self.tool("run-report", "--send")
        with batch.clients.database() as s:
            batch.finish(s, "w1", "nora-byrne", "done", "found 0, built 0, applied 0", 0)
        self.assertEqual(sorted((x["found"], x["built"]) for x in self.there("p-nora")["runs"]), [(0, 0), (3, 2)])
        self.assertTrue(self.tool("run-report", "nora-byrne", "--send")["nothing_new"])
        out = self.tool("check")
        self.assertEqual((out["customers"], out["clients_here"], out["not_here_yet"], out["autopilot_off"]), (2, ["nora-byrne", "omar-haddad"], [], ["Omar Haddad"]))
        self.assertIsInstance(self.tool("connections", "nora-byrne")["connections"], list)

    def test_no_name(self):
        """a customer whose name stands only in their own form is called by it. One who has no name at GradHarbour yet: check and roster go on, and show the email address"""
        self.person("p-nora", name=None)
        self.op("person", id="p-omar", email="omar.haddad@example.com", joinedOn="2026-12-01", autopilot=False)
        self.op("person", id="p-mei", email="mei.lin@example.com", joinedOn="2026-12-01")
        out = self.tool("check")
        self.assertEqual((out["not_here_yet"], out["autopilot_off"]), (["Nora Byrne", "mei.lin@example.com", "omar.haddad@example.com"], ["omar.haddad@example.com"]))
        text = io.StringIO()
        with contextlib.redirect_stdout(text):
            self.assertEqual(gh.main(["check"]), 0)
        self.assertIn("Not here yet: Nora Byrne, mei.lin@example.com, omar.haddad@example.com.", text.getvalue())
        rows = {r["name"]: r["state"] for r in self.tool("roster", "--save")["people"]}
        self.assertEqual(rows, {"Nora Byrne": "new", "mei.lin@example.com": "new", "omar.haddad@example.com": "new"})
        mei = next(c for c in self.store.clients() if c.get("email") == "mei.lin@example.com")
        self.assertNotIn("example", mei["id"])                   # the folder is not called after an email address
        self.assertIn("name", dict(self.missing(mei["id"])))     # and no work starts before there is one

    def test_record_key(self):
        """the key of a record does not depend on how the link was written, so a job that is sent twice is known as the same job"""
        link = "https://www.Example.com/Jobs/1/?utm_source=x&b=2&a=1#top"
        self.assertEqual(gh.record_key("p-1", "match", link), sha(b"v2|p-1|match|https://example.com/jobs/1?a=1&b=2")[:32])


class Table(unittest.TextTestResult):
    """Keeps a row for every test: (state, seconds, what was checked)."""

    def __init__(self, *args, **kw):
        super().__init__(*args, **kw)
        self.rows = []

    def startTest(self, test):
        self.begun, self.bad = time.monotonic(), len(self.failures) + len(self.errors)
        self.left_out = len(self.skipped)
        super().startTest(test)

    def stopTest(self, test):
        state = "FAILED" if len(self.failures) + len(self.errors) > self.bad else "skipped" if len(self.skipped) > self.left_out else "ok"
        self.rows.append((state, time.monotonic() - self.begun, (test.shortDescription() or str(test)) + (f" ({self.skipped[-1][1]})" if state == "skipped" else "")))
        super().stopTest(test)


def main():
    if "--tool" in sys.argv:                                     # a child process of World.process
        for stream in (sys.stdout, sys.stderr):
            stream.reconfigure(encoding="utf-8")
        sys.exit(gh.main(sys.argv[sys.argv.index("--tool") + 1:]))
    names = [x for x in sys.argv[1:] if not x.startswith("-")]
    tests = unittest.defaultTestLoader.loadTestsFromNames(names, sys.modules["__main__"]) if names else unittest.defaultTestLoader.loadTestsFromModule(sys.modules["__main__"])
    begun = time.monotonic()
    result = unittest.TextTestRunner(resultclass=Table, verbosity=0, warnings="ignore").run(tests)
    print("\nGradHarbour's real code, on this computer:" if REAL else "\nThe small stand-in, NOT GradHarbour's real code (set GRADHARBOUR_CODE for that):")
    for state, seconds, what in result.rows:
        print(f"  {state:<8}{seconds:5.1f} s  {what}")
    print(f"  {len(result.rows)} checks in {time.monotonic() - begun:.0f} s")
    sys.exit(0 if result.wasSuccessful() else 1)


if __name__ == "__main__":
    main()
