"""Tests of the hourly work for GradHarbour's customers: settings, facts, scores, the outbox, the beat and gradharbour/run.py.

  python tests/test_gradharbour_run.py [name of a test ...]

They need GradHarbour's REAL code (GRADHARBOUR_CODE and Node, see tests/test_gradharbour.py). The small stand-in has no beat and no
settings of its own, so without the real code every test here is skipped, and the table at the end says so. No network, no real key,
made-up customers, and every folder and database is a temporary one.
"""
import concurrent.futures
import contextlib
import datetime as dt
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour as base  # noqa: E402  first: it is the guard that no test reaches the network
from test_gradharbour import FORM, PEOPLE, REAL, TODAY, World, batch, db, gh, ws  # noqa: E402

import config  # noqa: E402

sys.path.append(str(base.ROOT / "gradharbour"))
import few  # noqa: E402
import guard  # noqa: E402
import progress  # noqa: E402
import linkedin_profile  # noqa: E402
import minds  # noqa: E402
import pc  # noqa: E402
import run  # noqa: E402
import truth  # noqa: E402

# No test asks the real Claude or the real ChatGPT of whoever runs it.
minds.find_codex = pc.find_claude = lambda: None

REPORT = """# Acme Foods, Digital Marketing Executive

**SCORE: 4.2/5 (fit 84) | Confidence: Medium | Legitimacy: High Confidence**
VERDICT: build

| Requirement | Importance | Match | JD signal | Evidence / gap |
|---|---|---|---|---|
| Email campaigns | critical (stated) | Strong | "must have" | Grew a newsletter to 9,500 readers |
| Paid search | high (stated) | Missing | "Google Ads" | No proof in the facts |
| Canva | preferred (structural) | Partial | Nice to have | Used it in one project |

Top gaps: 1. Paid search; 2. A degree in marketing
Lead with: The newsletter; The blog
"""
AD = (base.DEMO / "jobs" / "jd_FernwaySoftware.txt").read_text(encoding="utf-8")
FOUND = {"change": "new", "id": "site:umbra:1", "title": "Content Marketing Executive", "company": "Umbra Foods", "domain": "umbra.ie", "place": "Cork, Ireland", "mode": "hybrid",
         "type": "full-time", "pay": "", "department": "Marketing", "url": "https://careers.umbra.ie/jobs/1", "apply_url": "https://careers.umbra.ie/jobs/1", "posted": TODAY, "until": "",
         "found_on": "Careers page", "system": "", "job_id": "1", "agency": False, "verdict": "true", "reason": "Open.", "checked_at": db.now(), "first_seen": db.now(), "last_seen": db.now()}


@unittest.skipUnless(REAL, "needs GRADHARBOUR_CODE and Node")
class Engine(World):
    """GradHarbour's real server with two customers."""

    def of(self, id, job):
        """This job at GradHarbour."""
        company = self.get(id, job)["company"]
        return next(m for m in self.there(id)["matches"] if m["company"] == company)


class Repairs(Engine):
    def test_catalogue(self):
        """every key and every value of the server's list of settings is taken by our tools, and the finished list always wins"""
        cid, = self.customers("p-nora")
        ways = {}
        for x in self.op("catalogue"):
            if x["home"] == "engine_settings":
                choices = [c["value"] for c in x.get("choices") or []]
                ways[x["key"]] = {"switch": [True, False], "choice": choices, "list": [*([c] for c in choices), choices], "order": [choices, choices[::-1]], "text": ["Say \"email\", never \"e-mail\"", ""],
                                  "hours": [[{"start": "00:00", "end": "24:00"}], [{"start": "08:30", "end": "17:00"}]]}[x["kind"]]
        self.assertGreaterEqual(len(ways), 40)
        ways["gh.format_3"].reverse()
        own = lambda name: json.loads((self.home / "clients" / cid / "data" / "settings" / name).read_text(encoding="utf-8"))
        for n in range(max(map(len, ways.values()))):
            want = {key: values[n % len(values)] for key, values in ways.items()}
            want["resume.limits.aim"] = max(want["resume.limits.aim"], want["resume.limits.ats"])        # the server's own rule
            taken = [want["resume.template"]]
            for place in ("gh.format_2", "gh.format_3"):                                                 # and another one: no look stands in two places
                want[place] = "none" if want[place] in taken else want[place]
                taken.append(want[place])
            self.op("settings", id="p-nora", settings=want)
            row, = self.tool("pull", cid)["clients"]
            self.assertEqual([x for x in row["waits"] if x["kind"] == "settings"], [], want)
            plan = own("schedule.json")
            self.assertEqual({k: plan[k] for k in gh.RHYTHM}, {k: want[f"schedule.{k}"] for k in gh.RHYTHM})
            self.assertEqual((gh.profile.schedule_problems(plan), plan["mode"]), ([], "prepare"))
            with ws.acting(cid):
                for key, value in want.items():
                    if key in ("sources.sites.workable.on", "sources.sites.personio.on"):      # read by our own search only: test_sites_of_ours
                        self.assertEqual(gh.engine(cid)[key], value, key)
                    elif key.startswith(("resume.", "sources.")):
                        self.assertEqual(config.get(key), value, key)
                    else:
                        self.assertTrue(key.startswith(("gh.", "schedule.")), key)
                self.assertEqual(config.get("resume.limits.pages"), 1 if want["gh.length"] == "1" else 2)
            self.assertEqual(gh.engine(cid)["gh.note"], want["gh.note"])
        with ws.acting(cid):                                     # somebody changes a copy here: it is never the master
            config.put("resume.limits.ats", 40)
        self.op("settings", id="p-nora", settings={"resume.limits.ats": 95, "resume.limits.aim": 95, "resume.font": None})
        self.tool("pull", cid)
        with ws.acting(cid):
            self.assertEqual(config.get("resume.limits.ats"), 95)

    def test_only_one_side(self):
        """a setting that is newer than this tool stops nothing: it is left out, said in one line and told GradHarbour, and so is one that only the tool has"""
        cid, = self.customers("p-nora")
        self.tool("pull", "--all")
        self.assertEqual(gh.only_one_side(cid), {"unknown": [], "more": []})
        there, listed = gh.engine(cid), {x["key"] for x in self.op("catalogue")}
        self.assertEqual({k for k in gh.OUR_SETTINGS if k not in listed}, set(), "a setting that our code reads is in the list of the website")
        later, out = dict(there), {"did": [], "waits": []}
        later.update({"gh.photo": True, "resume.photo": "left", "resume.font": "Wingdings", "resume.limits.ats": 75})
        gh.apply_settings(self.store, cid, later, "later", out)
        said = " ".join(x["text"] for x in out["did"])
        self.assertIn("does not know resume.photo yet", said)
        with ws.acting(cid):
            self.assertEqual(config.get("resume.limits.ats"), 75, "the others count all the same")
        self.assertEqual(gh.only_one_side(cid), {"unknown": ["gh.photo", "resume.photo"], "more": []})
        usual = config.cfg
        self.enterContext(unittest.mock.patch.object(config, "cfg", lambda part: {**usual(part), **({"photo_size": 3} if part == "resume" else {})}))    # a later ApplyJet
        self.assertEqual(gh.only_one_side(cid)["more"], [{"key": "resume.photo_size", "name": "Photo size"}])
        sent = []
        link = unittest.mock.Mock(call=lambda method, path, body=None, **kw: sent.append(body) or {})
        run.progress.beat(link, self.store, force=True)
        self.assertEqual(sent[0]["settings"], gh.only_one_side(cid))
        with self.store.batch():
            run.progress.keep(gh, self.store, at=0)
        run.progress.beat(link, self.store)
        self.assertNotIn("settings", sent[1], "not with every beat")
        # Many values are written one after the other. A slow clock gives two files the same time, and none may be lost.
        with unittest.mock.patch.object(config, "_stamp", os.path.exists):
            gh.apply_settings(self.store, cid, {**there, "resume.size.name": 17, "resume.size.heading": 13, "resume.margin.top": 1.4, "resume.margin.side": 1.2}, "last", out)
            with ws.acting(cid):
                self.assertEqual([config.get("resume." + key) for key in ("size.name", "size.heading", "margin.top", "margin.side")], [17, 13, 1.4, 1.2])

    def test_jobs_in_many_forms(self):
        """a job that somebody wrote in another way stands at GradHarbour in the form that our checks read, with the same title, employer and dates"""
        self.person("p-nora")
        for written, title, company, place, dates in (
                ("### Data Analyst, Example Logistik GmbH, Berlin, May 2021 to today", "Data Analyst", "Example Logistik GmbH", "Berlin", "May 2021 - Present"),
                ("Barista at Sample Coffee, Cork (2019 - 2020)", "Barista", "Sample Coffee", "Cork", "2019 - 2020"),
                ("### Example Foods, Galway | March 2022 - today\nDigital Marketing Executive", "Digital Marketing Executive", "Example Foods", "Galway", "March 2022 - today"),
                ("06/2019 - 08/2020: Waiter (part time), The Example, Galway", "Waiter (part time)", "The Example", "Galway", "Jun 2019 - Aug 2020"),
                ("### Kitchen Hand | Example Foods | Cork | 2019 - 2020", "Kitchen Hand", "Example Foods", "", "2019 - 2020"),
                ("### Data Analyst | Example Foods, Cork | Jan 2023 - Present", "Data Analyst", "Example Foods", "Cork", "Jan 2023 - Present")):
            text = self.op("facts", id="p-nora", text=f"## Experience\n\n{written}\n- Did good work there\n")["confirmed"]["text"]
            job, = truth.record(text).jobs
            when, = guard.ranges(dates)
            self.assertEqual((job["title"], job["company"], (job["start"], job["end"])), (title, ", ".join(x for x in (company, place) if x), when), text)
            self.assertTrue(any(names & guard._names(company) for names, _ in guard._employers(guard._Text(text))), text)

    def test_writers_rules(self):
        """what an owner publishes is what the writer reads, a CV keeps the number it was written with, also when that text is taken back meanwhile"""
        cid, = self.customers("p-nora")
        self.op("rules", kind="cv", text="- Our own first line, {summary_words} words.")
        self.tool("pull", "--all")
        job = self.job("p-nora", "Acme Foods")
        with ws.acting(cid):
            self.assertEqual(run.one_role.truth.how("resume")[0], "- Our own first line, 40 words.")
            run.one_role.to_write(job, next(d for d in self.store.list(cid, "applications") if d["id"] == job), cid)
        self.op("rules", kind="cv", number=0)                    # taken back while the CV is written
        self.tool("pull", "--all")
        with ws.acting(cid):
            self.assertTrue(run.one_role.truth.how("resume")[1].startswith("- First know the field"))
        self.push(cid)
        self.assertEqual(json.loads(self.there("p-nora")["cvs"][-1]["detail"])["writer"]["cv"], 1)

    def test_scores(self):
        """the scores of a role go to the team with the match table; what the team decided stays; the same score never goes twice"""
        self.customers("p-nora")
        folder = self.home / "clients" / "nora-byrne" / "jobs"
        (folder / "eval_acme.md").write_text(REPORT, encoding="utf-8")
        job = self.job("p-nora", "Acme Foods", status="shortlisted", gates_passed=None, eval_score=4.2, eval_verdict="build", eval_file="jobs/eval_acme.md")
        other = self.job("p-nora", "Globex", status="shortlisted", gates_passed=None, eval_score=3.9, fit=78)
        self.assertEqual(self.push()[0], {("match", job): "created", ("match", other): "created", ("evaluation", job): "saved", ("evaluation", other): "saved"})
        role = self.of("p-nora", job)
        self.assertEqual((role["fit"]["score"], role["eval"]["confidence"], role["eval"]["real"]), (84, "Medium", "High Confidence"))
        self.assertEqual((role["eval"]["gaps"], role["eval"]["lead"]), (["Paid search", "A degree in marketing"], ["The newsletter", "The blog"]))
        self.assertEqual([(r["need"], r["weight"], r["fit"], r["proof"]) for r in role["eval"]["rows"]],
                         [("Email campaigns", 5, "strong", "Grew a newsletter to 9,500 readers"), ("Paid search", 4, "missing", "No proof in the facts"),
                          ("Canva", 2, "partial", "Used it in one project")])
        self.assertEqual(self.push(), ({}, [], []))
        self.op("decide", match=self.of("p-nora", other)["id"], decision="decline", reason="level")
        self.set("p-nora", job, fit=70, eval_score=3.5)
        self.set("p-nora", other, fit=60, eval_score=3.0)
        self.assertEqual(self.push()[0], {("evaluation", job): "saved"})
        self.assertEqual((self.of("p-nora", job)["fit"]["score"], self.of("p-nora", other)["fit"]["score"]), (70, 78))
        seen = json.dumps(self.op("view", id="p-nora", email="nora.byrne@example.com"))
        for secret in ("Paid search", "High Confidence", "Weak fit"):
            self.assertNotIn(secret, seen)

    def test_many_records(self):
        """seven records in one call are too many for the server: all of them arrive, and none is lost or there twice"""
        self.customers("p-nora")
        jobs = [self.job("p-nora", f"Company {n}", status="shortlisted", gates_passed=None) for n in range(14)]
        self.assertEqual(self.push()[0], {("match", job): "created" for job in jobs})
        self.assertEqual(len(self.there("p-nora")["matches"]), 14)
        with unittest.mock.patch.object(gh, "FEW", 50):          # an older tool, or a server that takes fewer: what comes back as 503 goes again
            more = [self.job("p-nora", f"Firm {n}", status="shortlisted", gates_passed=None) for n in range(14)]
            self.assertEqual(self.push()[0], {("match", job): "created" for job in more})
        self.assertEqual(len(self.there("p-nora")["matches"]), 28)

    def test_report(self):
        """the CV goes with all we know about it: score and its parts, our own check, gates, pages, wording, words found and missing, the run"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods", gates={"pages": "PASS", "audit": "PASS", "facts": "PASS", "red_flags": "PASS", "people": "SKIP"})
        self.checked("p-nora", job, 78, "one date is missing", {"audit": "missing: one date"})
        gh.set_run(self.store, "nora-byrne", lambda run: run.update(id="aj-test-0001"))
        self.push()
        cv, = self.there("p-nora")["cvs"]
        report = json.loads(cv["detail"])
        self.assertEqual((report["scorer"], report["pages"], report["goal"], cv["runId"]), ("ATS Hound", 1, 90, "aj-test-0001"))
        self.assertEqual(report["audit"], {"score": 78, "verdict": "passed"})        # under 80, and the team sees why it may go
        self.assertEqual([(c["name"], c["ok"], c["note"] or "") for c in report["checks"]],
                         [("pages", True, ""), ("audit", True, "missing: one date"), ("facts", True, ""), ("red_flags", True, "")])
        gone = report["keywords"]["total"] - report["keywords"]["found"]
        self.assertEqual(min(gone, 20), len(json.loads(cv["missing"] or "[]")))
        self.assertTrue(report["matched"] and report["technical"]["total"] and report["rules"])
        self.assertEqual(self.of("p-nora", job)["runId"], "aj-test-0001")
        big = {**report, "missing": [], "checks": [{"name": f"check {n}", "ok": True, "note": "n" * 80} for n in range(20)], "matched": [f"word {n} " + "\u00e9" * 30 for n in range(40)]}
        self.assertLessEqual(len(gh.Job.pack(json.loads(json.dumps(big)))), 8000)

    def test_lowest_scores(self):
        """the lowest ATS score and our own check are what the team set, 85 at least, and no CV goes before the facts are confirmed"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        with unittest.mock.patch.object(gh.ats_hound, "score", lambda *_, real=gh.ats_hound.score: {**real(*_), "overall": 86}):
            self.op("settings", id="p-nora", settings={"resume.limits.ats": 90})
            self.assertIn("the CV scores 86 on ATS Hound and needs 90", self.push()[1])
            self.op("settings", id="p-nora", settings={"resume.limits.ats": 85})
            self.checked("p-nora", job, 79)
            self.assertIn("our own check of the CV gives 79 and it needs 80: python tools/applyjet.py gates", self.push()[1])
            path = self.home / "clients" / "nora-byrne" / "data" / "checks" / f"{job}.json"
            path.write_text(path.read_text(encoding="utf-8").replace('"docx": "', '"docx": "0'), encoding="utf-8")      # another file was checked
            self.assertIn("this file has not been through our own checks: python tools/applyjet.py gates", self.push()[1])
            self.checked("p-nora", job, 90)                      # "gates_passed" can be set by hand (tools/applyjet.py set). What the checks wrote down counts
            path.write_text(path.read_text(encoding="utf-8").replace('"passed"', '"not passed"'), encoding="utf-8")
            self.assertIn("this CV has not passed our own checks: python tools/applyjet.py gates", self.push()[1])
            self.checked("p-nora", job, 79, "one date is missing")
            self.assertEqual(self.push()[0], {("cv", job): "created"})
        self.assertEqual(self.there("p-nora")["cvs"][0]["ats"], 86)

    def test_lower_score_of_one_customer(self):
        """an owner gave one customer a lowest score of 75: their CV of 77 goes, and GradHarbour takes it. One of 74 waits, and so does one of 77 while 85 counts"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        points = {"overall": 77}
        with unittest.mock.patch.object(gh.ats_hound, "score", lambda *_, real=gh.ats_hound.score: {**real(*_), **points}):
            self.checked("p-nora", job, 90)
            self.assertIn("the CV scores 77 on ATS Hound and needs 85", self.push()[1])
            self.op("settings", id="p-nora", settings={"resume.limits.ats": 75})
            points["overall"] = 74
            self.assertIn("the CV scores 74 on ATS Hound and needs 75", self.push()[1])
            points["overall"] = 77
            self.assertEqual(self.push()[0], {("cv", job): "created"})
        self.assertEqual(self.there("p-nora")["cvs"][0]["ats"], 77)

    def test_customer_applied_alone(self):
        """a customer who applied by themselves: nobody approves that, and it is kept also while the daily work is paused"""
        self.customers("p-nora")
        first = self.job("p-nora", "Acme Foods", status="applied", date=TODAY, self_applied=True)
        self.assertEqual(self.push()[0], {("match", first): "created", ("application", first): "created"})
        self.op("desk", id="p-nora", on=False)
        second = self.job("p-nora", "Globex", status="applied", date=TODAY, self_applied=True)
        new = self.job("p-nora", "Initech")
        did, waits, _ = self.push()
        self.assertEqual(did, {("match", second): "created", ("application", second): "created"} if ("match", second) in did else {("application", second): "created"})
        self.assertIn(gh.PAUSED, " ".join(waits))                # the new role is work, and that waits
        there = self.there("p-nora")
        self.assertEqual(({m["company"] for m in there["matches"]}, len(there["applications"]), there["cvs"]), ({"Acme Foods", "Globex"}, 2, []))
        self.assertEqual(self.push()[0], {})
        self.assertTrue(new)

    def test_follow_up(self):
        """the day to ask again is so many days after sending as the team has set, and there is none when they said never"""
        self.customers("p-nora")
        for company, days, day in (("Acme Foods", 10, (gh.dt.date.fromisoformat(TODAY) + gh.dt.timedelta(days=10)).isoformat()), ("Globex", "never", None)):
            job = self.job("p-nora", company)
            self.op("settings", id="p-nora", settings={"gh.follow_days": days})
            self.push()
            self.op("decide", match=self.of("p-nora", job)["id"], decision="approve")
            self.set("p-nora", job, status="applied", date=TODAY, follow_up="2030-01-01")
            self.assertEqual(self.push()[0], {("application", job): "created"})
            self.assertEqual(self.there("p-nora")["applications"][-1]["followUpOn"], day)

    def test_ignored(self):
        """an answer that is final is kept and the record never goes again, until something about it has changed; a pause only waits"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        said = "This job was closed. Its CV is not changed any more."
        self.op("fault", path="/api/agent/cv", status=409, error=said)
        row, = self.tool("push", "--all", "--send")["clients"]
        self.assertEqual([(x["kind"], x["state"], x["text"]) for x in row["did"]][-1], ("cv", "ignored", said))
        self.assertEqual(self.push(), ({}, [], []))              # not again
        self.assertEqual(self.there("p-nora")["cvs"], [])
        path = self.home / "clients" / "nora-byrne" / "resumes" / "CV-acme-foods.docx"
        path.write_bytes(base.word(path.read_bytes(), "p-nora", "a newer version"))
        path.with_suffix(".pdf").write_bytes(base.pdf("p-nora a newer version"))     # with its PDF: not every computer has LibreOffice
        self.checked("p-nora", job)
        self.assertEqual(self.push()[0], {("cv", job): "created"})
        second = self.job("p-nora", "Globex")
        self.op("fault", path="/api/agent/cv", status=409, error="The team paused the daily work for this person. Do no new work for them until it is started again.")
        did, waits, _ = self.push()
        self.assertEqual((did, len(waits)), ({("match", second): "created"}, 1))
        self.assertEqual(self.push()[0], {("cv", second): "created"})

    def test_outbox(self):
        """the network goes away while a report is on its way: it waits here, goes with the next one, and is there only once"""
        self.customers("p-nora")
        self.job("p-nora", "Acme Foods", status="shortlisted", gates_passed=None, open_check="open", open_checked=TODAY)
        self.op("fault", path="/api/agent/runs", lose=True, times=9)     # it arrives, and we never hear so
        self.assertIn("No answer from GradHarbour", self.tool("run-report", "nora-byrne", "--send", ok=False)["error"])
        calls = self.store.remote("nora-byrne", gh.CONN, "agent_runs", "outbox")["base"]["calls"]
        self.assertEqual([x["path"] for x in calls], ["/api/agent/runs"])
        self.stop_faults()
        self.assertTrue(self.tool("run-report", "nora-byrne", "--send")["nothing_new"])
        self.assertEqual(self.store.remote("nora-byrne", gh.CONN, "agent_runs", "outbox")["base"]["calls"], [])
        run, = self.there("p-nora")["runs"]
        self.assertEqual((run["found"], run["runId"]), (1, calls[0]["body"]["runId"]))

    def stop_faults(self):
        while True:                                              # use up what is left of the bad day
            try:
                gh.Link(self.url, self.key).call("POST", "/api/agent/runs", {}, waits=())
            except gh.LinkError as e:
                if e.status is not None:
                    return

    def test_run_report(self):
        """all reasons for leaving a job out, and the links of the adverts that were seen open"""
        self.customers("p-nora")
        for n, (why, more) in enumerate(((None, {"status": "closed"}), ("Needs a work permit they do not have", {}), ("Needs fluent German", {}), ("Posted by an agency", {}),
                                         ("The same job as Acme", {}), ("ATS 41 at the honest ceiling", {}), ("Too senior", {}))):
            job = self.job("p-nora", f"Company {n}", status="shortlisted", gated_at=None, gates_passed=None)
            self.set("p-nora", job, **{"status": "skipped", "eval_reason": why, **more})
        seen = self.job("p-nora", "Seen", status="shortlisted", gated_at=None, gates_passed=None)
        self.push("nora-byrne", "--job", seen)
        self.set("p-nora", seen, open_check="open", open_checked=TODAY)
        self.job("p-nora", "Not there yet", status="shortlisted", gated_at=None, gates_passed=None, open_check="open", open_checked=TODAY)
        r = self.tool("run-report", "nora-byrne", "--send")
        self.assertEqual(r["dropped"], dict.fromkeys(("closed", "right-to-work", "language", "job-board", "duplicate", "ats", "fit"), 1))
        self.assertEqual((r["checkedOpen"], r["checkedOpenUrls"]), ([self.of("p-nora", seen)["id"]], ["https://jobs.example.com/not-there-yet/1?utm_source=mail"]))
        self.assertEqual(json.loads(self.there("p-nora")["runs"][0]["dropped"]), r["dropped"])

    def test_deliver(self):
        """how far a paid service is: nothing goes without --send, a new score takes the place of the old one"""
        self.customers("p-nora", services={"application-support": "2099-12-31", "linkedin": "2099-12-31"})
        detail = self.home / "clients" / "nora-byrne" / "linkedin.json"
        detail.write_text(json.dumps({"parts": [{"id": "headline", "label": "Headline", "max": 10, "before": 2, "after": 9}]}), encoding="utf-8")
        args = ("deliver", "nora-byrne", "linkedin", "--status", "in_progress", "--before", "41", "--score", "88", "--note", "Texts are ready")
        self.assertEqual(self.tool(*args)["state"], "would go")
        self.assertEqual(self.there("p-nora")["deliverables"], [])
        with unittest.mock.patch.dict(os.environ, {"APPLYJET_CLIENT": "nora-byrne"}):
            self.tool("deliver", "nora-byrne", "linkedin", *args[3:], "--detail", "linkedin.json", "--send")
        row, = self.there("p-nora")["deliverables"]
        self.assertEqual((row["service"], row["status"], row["score"], row["score_before"]), ("linkedin", "in_progress", 88, 41))
        self.tool("deliver", "nora-byrne", "linkedin", "--status", "delivered", "--score", "90", "--send")
        row, = self.there("p-nora")["deliverables"]
        self.assertEqual((row["status"], row["score"]), ("delivered", 90))
        self.assertIn("no live", self.tool("deliver", "nora-byrne", "interview", "--status", "delivered", "--send", ok=False)["error"])
        self.assertEqual(self.op("state")["leases"], [])

    def test_linkedin_profile(self):
        """the profile check in 12 parts: both scores and every part arrive, and nothing goes for a customer whom the team paused"""
        cid, = self.customers("p-nora", services={"application-support": "2099-12-31", "linkedin": "2099-12-31"})
        self.tool("pull", cid)
        folder = self.home / "clients" / cid / "linkedin"
        folder.mkdir()
        seen = "\n".join(f"{k}: {v}" for k, v in {"date": "2026-12-10", **dict.fromkeys(linkedin_profile.YES_NO, "no"), **dict.fromkeys(linkedin_profile.COUNTS, 0), "top_skills": "Mailchimp", "last_activity": "none"}.items())
        (folder / "before.md").write_text(f"# LinkedIn profile\n{seen}\n\n## Headline\nDigital Marketing Executive for food companies | 31% open rate\n", encoding="utf-8")

        def go(*args, code=0):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), unittest.mock.patch.dict(os.environ, {"APPLYJET_CLIENT": cid}):
                self.assertEqual(linkedin_profile.main(["start", *args]), code, out.getvalue())
            self.said.append(out.getvalue())
            return out.getvalue()
        self.assertIn("Nothing was sent", go())
        self.assertEqual(self.there("p-nora")["deliverables"], [])
        self.assertIn("Before: 10 of 100", go("--send"))
        row, = self.there("p-nora")["deliverables"]
        self.assertEqual((row["status"], row["score"], row["score_before"], len(json.loads(row["detail_json"])["parts"])), ("in_progress", None, 10, 12))
        self.op("desk", id="p-nora", on=False)
        self.assertIn("paused the daily work", go("--send", code=1))      # GradHarbour says so
        self.tool("roster", "--save")
        self.assertIn("Nothing was done", go("--send", code=1))           # and from then on we know it ourselves


class Agent(Engine):
    """An hour of work: gradharbour/run.py with the real server, and an agent that does what the plan says."""

    def setUp(self):
        super().setUp()
        self.board, self.asked = [self.advert("Acme Foods"), self.advert("Globex"), self.advert("Initech", title="Senior Java Developer")], 0

        def boards():
            self.asked += 1
            yield from self.board
        self.lists, self.days, self.elsewhere, self.asks = [], [], [], []      # what was asked of the employers' own lists, and what employers on no list have
        for where, name, fake in ((run, "boards", boards), (run.sources_ie, "scan", lambda days, sites: self.days.append(days) or self.lists.append(list(sites)) or []),
                                  (run, "large_employers", lambda need: []), (run.open_list, "scan", lambda asks: self.asks.append(list(asks)) or iter(self.elsewhere))):
            patch = unittest.mock.patch.object(where, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def advert(self, company, title="Digital Marketing Executive", **more):
        return {"company": company, "title": title, "location": "Hybrid, Cork, Ireland", "url": f"https://job-boards.greenhouse.io/{db.slug(company)}/jobs/1", "posted": TODAY,
                "source": "Greenhouse", "text": AD, **more}

    def customers(self, *ids, settings=None, **given):
        for id in ids:
            self.person(id, **given)
        self.tool("roster", "--save")
        for id in ids:
            cid = PEOPLE[id][1]
            for path in (base.DEMO / "profile").iterdir():
                if path.name != "facts.md":
                    (self.home / "clients" / cid / "profile" / path.name).write_bytes(base.theirs(path.read_bytes(), id))
            self.op("facts", id=id, text=base.theirs((base.DEMO / "profile" / "facts.md").read_bytes(), id).decode())
            self.op("settings", id=id, settings={"schedule.slots": [{"start": "00:00", "end": "24:00"}], "schedule.max_per_run": 1, **(settings or {})})
        return [PEOPLE[id][1] for id in ids]

    def go(self, *args, code=0):
        """gradharbour/run.py with --json. Returns its answer."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            got = run.main([*args, "--json"])
        gh.STOP.clear()
        self.said += [out.getvalue(), err.getvalue()]
        if code is not None:                                     # None: whatever it is
            self.assertEqual(got, code, out.getvalue() + err.getvalue())
        return json.loads(out.getvalue())

    def do(self, cid, *words, code=0):
        got, said = run.tool(cid, "applyjet.py", *words)
        self.said.append(said)
        self.assertEqual(got, code, said)
        return said

    def work(self, id, role, score="4.2"):
        """What the agent does for one role of the plan, up to the finished CV."""
        cid, job, folder = PEOPLE[id][1], role["id"], self.home / "clients" / PEOPLE[id][1]
        self.do(cid, "log", job, "open")
        self.do(cid, "jd", role["link"], "--id", job, "--whole", "--from-file", self.ad(cid))
        self.do(cid, "log", job, "evaluated", "--score", score)
        d, code = self.folder(cid)[job], db.slug(role["company"])
        if d["eval_verdict"] == "build":
            for name in ("resume", "letter"):
                demo = base.DEMO / json.loads((base.DEMO / "data" / "applications.json").read_text(encoding="utf-8"))["fernway-digital-marketing-executive"][name]
                (folder / "resumes" / f"{name}-{code}.docx").write_bytes(base.word(demo.read_bytes(), id, role["company"], ("Digital Marketing Executive", d["role"])))
                (folder / "resumes" / f"{name}-{code}.pdf").write_bytes(base.pdf(f"{id} {code} {role.get('step')} {name}"))
            (folder / "resumes_md" / f"{code}_v8.md").write_text("# CV", encoding="utf-8")
            self.edit(cid, job, status="tailored", resume=f"resumes/resume-{code}.docx", letter=f"resumes/letter-{code}.docx", resume_md=f"resumes_md/{code}_v8.md", keywords="email",
                      gates_passed=True, gates={"pages": "PASS"}, gated_at=f"{TODAY}T10:00:00", ats_score=91)
            self.checked(id, job, docx=f"resumes/resume-{code}.docx")
            with contextlib.closing(db.Store()) as store:
                progress.note(gh, store, cid, "check", job, True)

    def folder(self, cid):
        return json.loads((self.home / "clients" / cid / "data" / "applications.json").read_text(encoding="utf-8"))

    def edit(self, cid, job, **fields):
        path = self.home / "clients" / cid / "data" / "applications.json"
        d = self.folder(cid)
        d[job].update(fields, updated=db.now())
        path.write_text(json.dumps(d), encoding="utf-8")

    def another_hour(self):
        """Time goes by: the search is due again, and the jobs of the boards are read again."""
        file = self.home / "gradharbour-jobs.json"
        file.write_text(json.dumps({**json.loads(file.read_text(encoding="utf-8")), "at": 0}), encoding="utf-8")
        for name in ("FIND_AGAIN", "TRACK_AGAIN"):
            patch = unittest.mock.patch.object(batch, name, -1)
            patch.start()
            self.addCleanup(patch.stop)

    def ad(self, cid):
        path = self.home / "clients" / cid / "tmp" / "ad.md"
        path.parent.mkdir(exist_ok=True)
        path.write_text(AD, encoding="utf-8")
        return str(path)

    def found(self, *jobs):
        """Scrape Studio sends these jobs to GradHarbour, whose own check then compares them with every customer. Returns {customer: {company: state}}."""
        gh.Link(self.url, self.key).call("POST", "/api/agent/jobs", {"event": "jobs", "id": db.now(), "sent_at": db.now(), "project": "gradharbour", "part": 1, "parts": 1, "jobs": list(jobs)})
        fits = {}
        for x in self.op("check"):
            fits.setdefault(x["who"], {})[x["company"]] = x["state"]
        return fits

    def a_minute(self):
        progress.keep(gh, self.store, at=0)


class Shared(unittest.TestCase):
    """What the lines of one computer of the team have only once (gradharbour/few.py): the lists of the job boards, and LibreOffice."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)
        patch = unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_SHARED": folder.name})
        patch.start()
        self.addCleanup(patch.stop)

    def test_boards_once(self):
        """two lines at the same time: the boards are read once, for both of them. A country that a third one needs besides is read with those of the last day"""
        read, at_once = [], [0, 0]

        def boards():
            at_once[:] = at_once[0] + 1, max(at_once[1], at_once[0] + 1)
            time.sleep(0.4)
            at_once[0] -= 1
            yield {"company": "Acme Foods", "title": "Analyst", "location": "Cork, Ireland", "url": "https://job-boards.greenhouse.io/acme/jobs/1", "posted": TODAY, "source": "Greenhouse", "text": ""}
        with unittest.mock.patch.multiple(run, needs=set, every_employer=lambda need: [], boards=boards, employers=lambda need: [], large_employers=lambda need: read.append(need) or []):
            with concurrent.futures.ThreadPoolExecutor() as both:
                one, two = both.map(run.pool, (("greenhouse", "in IE"), ("greenhouse", "in IE")))
            self.assertEqual((one, len(one), read, at_once), (two, 1, [{"greenhouse", "in IE"}], [0, 1]))
            run.pool(("greenhouse", "in DE"))
            run.pool(("greenhouse", "in IE"))
            self.assertEqual(read[1:], [{"greenhouse", "in IE", "in DE"}])
            with unittest.mock.patch.object(run.time, "time", lambda now=time.time(): now + 25 * run.HOUR):
                run.pool(("greenhouse", "in DE"))
            self.assertEqual(read[2:], [{"greenhouse", "in DE"}], "who was not here for a day is not read for")

    def test_office_one_by_one(self):
        """LibreOffice works for one line at a time, for the checks too: nobody waits for the other checks of somebody else. Who waited long enough goes on all the same, and a computer of
        our own waits for nobody"""
        order, seen = [], {}

        def use(n):
            with few.one_by_one("office", 20):
                order.append(n)
                time.sleep(0.1)
                order.append(n)
        with concurrent.futures.ThreadPoolExecutor() as lines:
            list(lines.map(use, range(3)))
        self.assertEqual(order[::2], order[1::2])

        def child(words, **_):
            with pc.lock(self.folder / "office.lock") as free:
                seen[words[4]] = free
            return subprocess.CompletedProcess(words, 0, "", "")
        with unittest.mock.patch.object(run.subprocess, "run", child):
            for word in ("gates", "build"):
                run.tool("nora-byrne", "applyjet.py", word)

        def to_pdf(path, tmp):
            with pc.lock(self.folder / "office.lock") as free:
                seen["LibreOffice"] = free
            return path
        file = self.folder / "a.docx"
        file.write_bytes(b"made up")
        with unittest.mock.patch.object(gh.pagecount, "to_pdf", to_pdf), contextlib.suppress(Exception):
            truth.make_pdf(str(file))
        self.assertEqual(seen, {"gates": True, "build": True, "LibreOffice": False})
        with few.one_by_one("office", 0) as mine, few.one_by_one("office", 0.2) as late:
            self.assertEqual((mine, late), (True, False))
        del os.environ["GRADHARBOUR_SHARED"]
        with few.one_by_one("office", 0), few.one_by_one("office", 60):
            pass


class Large(Engine):
    def test_large_employers(self):
        """the career pages of big employers are read as a rule, Workday only with its switch, and a question names countries and never a customer"""
        import ats_boards
        import board_readers
        self.customers("p-nora", "p-omar")
        store, asked = self.store, []

        def scan(days, all_roles, me, only):
            asked.append((sorted(only), json.dumps(me, ensure_ascii=False, default=str)))
            return iter([{"company": "Amazon"}])
        own = sorted(s for s in board_readers.READERS if s not in run.sources_ie.LISTS)
        with unittest.mock.patch.object(ats_boards, "scan", scan):
            self.assertEqual([j["company"] for j in run.large_employers(run.needs(store))], ["Amazon"])
            self.op("settings", id="p-omar", settings={"sources.sites.workday.on": True})
            self.tool("pull", "--all")
            list(run.large_employers(run.needs(store)))
            for id in ("p-nora", "p-omar"):
                self.op("settings", id=id, settings={"sources.sites.boards.on": False, "sources.sites.workday.on": False})
            self.tool("pull", "--all")
            self.assertEqual(list(run.large_employers(run.needs(store))), [])
        self.assertEqual([only for only, _ in asked], [own, sorted([*own, "workday"])])
        for _, me in asked:
            self.assertIn("Ireland", me)
            self.assertEqual([x for x in ("Nora", "Omar", "@example.com", "+353", "Cork") if x in me], [])


class Hour(Agent):
    def test_whole_hour(self):
        """two customers from the settings to the report, twice: one search for both, each role where it belongs, and nothing stays taken"""
        self.op("settings", id=self.customers("p-nora", "p-omar") and "p-omar", settings={"sources.sites.greenhouse.on": False, "gh.jobs": "add"})
        self.found(FOUND)
        for hour, company in enumerate(("Acme Foods", "Hooli"), 1):
            if hour == 2:
                self.another_hour()
                self.board.append(self.advert("Hooli", location="Cork, Ireland", url="https://jobs.lever.co/hooli/1"))
            plan = self.go("start")
            with self.subTest(hour=hour):
                self.assertEqual((plan["problems"], self.asked), ([], hour))
                self.assertEqual([p["client"] for p in sorted(plan["plan"], key=lambda p: p["client"])], ["nora-byrne", "omar-haddad"], plan)
                by = {p["client"]: p for p in plan["plan"]}
                names = {c: {r["company"] for r in p["roles"]} for c, p in by.items()}
                self.assertIn(company, names["nora-byrne"])
                self.assertNotIn("Initech", names["nora-byrne"])
                self.assertEqual(names["omar-haddad"], {"Umbra Foods"} if hour == 1 else {"Hooli"})      # his Greenhouse is off, and the first one came from Jobs found
                self.assertEqual([p["cvs"] for p in plan["plan"]], [1, 1])
                pool = (self.home / "gradharbour-jobs.json").read_text(encoding="utf-8")
                self.assertEqual([x for x in ("Nora", "Omar", "@example.com", "p-nora", "p-omar", "+353") if x in pool], [])
                state = self.op("state")
                self.assertEqual({(x["who"], x["stage"]) for x in state["leases"]}, {(p, s) for p in ("p-nora", "p-omar") for s in ("find", "tailor")} - ({("p-omar", "find")} if hour == 1 else set()),
                                 "his only role is on the list already: no lease to find is needed")
                self.assertEqual([state["people"][p]["working"][-1]["state"] for p in ("p-nora", "p-omar")], ["working", "working"])
            for id in ("p-nora", "p-omar"):
                cid = PEOPLE[id][1]
                role = next(r for r in by[cid]["roles"] if id == "p-omar" or r["company"] == company)
                self.assertEqual((role["step"], "--client " + cid in role["do"]), ("open-check", True))
                self.work(id, role)
                for other in [r for r in by[cid]["roles"] if r["id"] != role["id"]]:
                    self.work(id, other, score="2.5")             # under the lowest fit: no CV, and the role is left out
                self.assertEqual(self.go("next", cid)["roles"], [])
                done = self.go("finish", cid)["clients"][0]
                self.assertEqual((done["problems"], done["report"]["built"]), ([], 1))
                self.assertEqual({x["kind"] for x in done["sent"]} - {"close"}, {"evaluation", "cv"} | ({"match"} if (id, hour) != ("p-omar", 1) else set()))
            state = self.op("state")
            self.assertEqual((state["leases"], self.store.leases()), ([], []))
            for id in ("p-nora", "p-omar"):
                there = state["people"][id]
                roles = [m for m in there["matches"] if not m["closedAt"]]
                self.assertEqual((len(there["cvs"]), len(roles), len(there["runs"]), len(there["working"])), (hour,) * 4)
                self.assertEqual({m["fit"]["score"] for m in there["matches"] if m["closedAt"]} - {50}, set(), "read and left out: there, with its fit, and closed")
                last = there["working"][-1]
                self.assertEqual((last["state"], last["done"] > 0, last["id"]), ("done", True, there["runs"][-1]["runId"]))
                self.assertTrue({"find", "read", "evaluate", "push"} <= {x["step"] for x in last["steps"]}, last["steps"])
                self.assertEqual((there["cvs"][-1]["runId"], roles[-1]["fit"]["score"]), (last["id"], 84))
        self.assertEqual({x["company"] for x in self.there("p-omar")["matches"] if not x["closedAt"]}, {"Umbra Foods", "Hooli"})

    def test_each_cv_goes_at_once(self):
        """a finished CV is at GradHarbour while the next one is written: the customer stays ours, nothing goes twice, and the end reports them all"""
        cid, = self.customers("p-nora")
        plan, = self.go("start")["plan"]
        first, second = plan["roles"][:2]
        before = self.op("state")["leases"]
        self.work("p-nora", first)
        self.assertEqual(len(self.there("p-nora")["cvs"]), 0)
        self.assertTrue(self.go("send", cid)["ok"])
        there = self.there("p-nora")
        self.assertEqual((len(there["cvs"]), there["working"][-1]["state"], there["runs"]), (1, "working", []))
        self.assertEqual((self.op("state")["leases"], [x["step"] for x in self.store.leases()]), (before, [run.batch.WORK]), "the customer is still ours, there and here")
        self.assertEqual(self.go("send", cid)["sent"], 0, "nothing goes twice")
        self.work("p-nora", second)
        for other in plan["roles"][2:]:
            self.work("p-nora", other, score="2.5")
        done = self.go("finish", cid)["clients"][0]
        self.assertEqual((done["problems"], done["report"]["built"], len(self.there("p-nora")["cvs"])), ([], 2, 2))

    def test_jobs_found_is_the_servers(self):
        """a job of the page Jobs found comes from the customer's list only: Suggest waits for a person, Add goes on to the CV, Off is nothing"""
        self.customers("p-nora", "p-omar", "p-mei")
        for id, jobs in (("p-nora", "suggest"), ("p-omar", "add"), ("p-mei", "off")):
            self.op("settings", id=id, settings={"gh.jobs": jobs})
        self.board.clear()
        german = {**FOUND, "id": "site:wayne:1", "company": "Wayne Foods", "domain": "wayne.ie", "url": "https://careers.wayne.ie/jobs/1", "apply_url": "https://careers.wayne.ie/jobs/1", "needs_language": "de"}
        self.assertEqual(self.found(FOUND, german), {"p-nora": {"Umbra Foods": "suggested"}, "p-omar": {"Umbra Foods": "added"}}, "the server's own rules")
        calls = []
        with unittest.mock.patch.object(gh.Link, "call", lambda link, method, path, *a, real=gh.Link.call, **k: (calls.append(path), real(link, method, path, *a, **k))[1]):
            plan = self.go("start")
        self.assertEqual([x for x in calls if x.startswith("/api/agent/jobs")], [], "the tool never reads the page itself")
        has = lambda: {c: [d["company"] for d in self.folder(c).values()] for c in ("nora-byrne", "omar-haddad", "mei-lin")}
        self.assertEqual(has(), {"nora-byrne": [], "omar-haddad": ["Umbra Foods"], "mei-lin": []})
        role = plan["plan"][0]["roles"][0]
        self.assertEqual((plan["plan"][0]["client"], role["company"], role["step"]), ("omar-haddad", "Umbra Foods", "open-check"))
        self.work("p-omar", role)
        self.assertEqual(self.go("finish", "omar-haddad")["clients"][0]["problems"], [])
        role, = self.there("p-omar")["matches"]
        self.assertEqual((role["fit"]["score"], len(self.there("p-omar")["cvs"]), self.op("state")["queue"][role["id"]]["state"]), (84, 1, "ready-to-decide"))

        self.op("addFound", id="p-nora", company="Umbra Foods")          # a person of the team presses Add
        plan = self.go("start")
        self.assertEqual([(p["client"], [r["company"] for r in p["roles"]]) for p in plan["plan"]], [("nora-byrne", ["Umbra Foods"])])
        self.work("p-nora", plan["plan"][0]["roles"][0])
        self.assertEqual(self.go("finish", "--all")["clients"][0]["problems"], [])
        self.assertEqual((len(self.there("p-nora")["matches"]), len(self.there("p-nora")["cvs"]), has()["mei-lin"]), (1, 1, []))

    def test_found_and_on_a_board(self):
        """a job that a board lists and Scrape Studio found too is one role on both sides, whichever came first"""
        self.customers("p-nora", "p-omar")
        self.op("settings", id="p-nora", settings={"gh.jobs": "add"})
        self.board[:] = [self.advert("Umbra Foods", title=FOUND["title"], url="https://job-boards.greenhouse.io/umbra/jobs/1")]
        self.found(FOUND)                                        # hers is there before the board is read
        self.go("start")
        self.go("finish", "--all")
        self.op("settings", id="p-omar", settings={"gh.jobs": "add"})
        self.found()                                             # his comes after
        self.another_hour()
        plan = {p["client"]: p for p in self.go("start")["plan"]}
        for id in ("p-nora", "p-omar"):
            cid = PEOPLE[id][1]
            self.assertEqual([d["company"] for d in self.folder(cid).values()], ["Umbra Foods"], id)
            self.work(id, plan[cid]["roles"][0])
        self.go("finish", "--all")
        for id in ("p-nora", "p-omar"):
            self.assertEqual((len(self.there(id)["matches"]), len(self.there(id)["cvs"])), (1, 1), id)

    def test_newest_first(self):
        """the jobs of the last 30 days, and the newest come on the list and into the plan first (rules/PLAYBOOK.md, C 4)"""
        cid, = self.customers("p-nora", settings={"gh.job_days": 30})
        day = lambda n: (dt.date.fromisoformat(TODAY) - dt.timedelta(days=n)).isoformat()
        self.board[:] = [self.advert(f"Firm {n}", posted=day(n)) for n in range(16)[::-1]] + [self.advert("Firm 25", posted=day(25))]
        plan, = self.go("start")["plan"]
        self.assertEqual([r["company"] for r in plan["roles"]], [f"Firm {n}" for n in range(15)])
        self.go("finish", cid)
        self.assertEqual((run.POOL_DAYS, self.days), (30, [30]))

    def test_best_first(self):
        """not only the newest: the title that says it, before one that has its words, and a level that is one step off after both. Two steps off is out"""
        self.customers("p-nora", settings={"gh.job_days": 30})
        titles = ("Mid-level Digital Marketing Specialist", "Digital Marketing Specialist", "Digital Marketing Executive", "Senior Digital Marketing Executive", "Head of Digital Marketing", "Chief Digital Marketing Officer")
        self.board[:] = [self.advert(f"Firm {n}", title=t, posted=(dt.date.fromisoformat(TODAY) - dt.timedelta(days=10 + n)).isoformat()) for n, t in enumerate(titles)]
        plan, = self.go("start")["plan"]
        self.assertEqual([r["role"] for r in plan["roles"]], ["Digital Marketing Executive", "Digital Marketing Specialist", "Mid-level Digital Marketing Specialist"])
        self.go("finish", "nora-byrne")

    def test_employers_on_no_list(self):
        """the whole open list is asked with titles and places, never with a name, with what each customer does not want, and a new customer has theirs in the same hour"""
        nora, = self.customers("p-nora", settings={"sources.sites.ashby.on": False})
        self.elsewhere = [self.advert("Tiny Cafe", url="https://tinycafe.recruitee.com/o/marketing"), self.board[0]]
        plan, = self.go("start")["plan"]
        self.assertEqual(sorted(r["company"] for r in plan["roles"]), ["Acme Foods", "Globex", "Tiny Cafe"])         # each one once
        ask, = self.asks[-1]
        self.assertEqual((ask.words[:2], ask.off, ask.never), (["Digital Marketing Executive", "Content Marketing"], {"ashby", "workday"}, {"umbrella"}))
        self.assertEqual([ask.fits("greenhouse:x", *x) for x in (("X", "Content Marketing Specialist", "Cork"), ("X", "Chef", "Cork"), ("X", "Marketing Executive", "Berlin, Germany"), ("Umbrella Corp.", "Marketing Executive", "Cork"))],
                         [True, False, False, False])
        self.assertEqual([x for x in ("Nora", "Byrne", "@example.com", "+353", "nora") if x in repr(vars(ask))], [])
        self.go("finish", nora)
        self.customers("p-omar")
        self.go("start")
        self.assertEqual((self.asked, [len(a) for a in self.asks]), (1, [1, 2]))                                     # our own lists were read once
        self.assertIn("Tiny Cafe", {d["company"] for d in self.folder("omar-haddad").values()})

    def test_never_apply_there(self):
        """an employer on the customer's never list gets no work at all, and a role in a language they do not speak is counted as that"""
        self.customers("p-nora")
        self.board += [self.advert("Umbrella (Ireland) Ltd"), self.advert("Wayne Foods", text="Fluent German is required for this role. " * 5)]
        self.go("start")
        self.assertFalse({"Umbrella (Ireland) Ltd", "Wayne Foods"} & {d["company"] for d in self.folder("nora-byrne").values()})
        self.go("finish", "--all")
        self.assertEqual(json.loads(self.there("p-nora")["runs"][-1]["dropped"]).get("language"), 1)

    def test_nothing_to_do(self):
        """nothing for a model: the run is told and over, without a step taken at GradHarbour and without another search"""
        self.customers("p-nora")
        self.board.clear()
        self.board.append(self.advert("Initech", title="Senior Java Developer"))
        calls = []
        with unittest.mock.patch.object(gh.Link, "call", lambda link, method, path, *a, real=gh.Link.call, **k: (calls.append(path), real(link, method, path, *a, **k))[1]):
            self.assertEqual(self.go("start", code=run.NOTHING)["plan"], [])
            self.assertEqual(len(self.there("p-nora")["runs"]), 1)
            self.assertEqual(self.go("start", code=run.NOTHING)["plan"], [])
        self.assertEqual([x for x in calls if "leases" in x], [])
        self.assertEqual((self.asked, len(self.there("p-nora")["runs"]), self.store.leases()), (1, 1, []))

    def test_no_job_in_the_facts(self):
        """facts that speak of jobs without one that can be read: every CV would be refused, so no AI is asked, and the team hears what to write. Somebody without any job gets CVs all the same"""
        cid, = self.customers("p-nora")
        file = self.home / "clients" / cid / "profile" / "facts.md"
        good = file.read_text(encoding="utf-8")
        self.assertEqual(run.no_job(cid), "")
        for text, says in ((good.split("## Experience")[0] + "## Experience\n\n- Worked at Acme Foods from 2019 to 2021, and sold bread\n\n## Education\n\n- BSc Marketing, 2016 - 2019\n", True),
                           ("# Nora Byrne\n\nSales work at Acme Foods, 2019 to 2021\n", True), ("# Nora Byrne\n\n## Education\n\n- BSc Marketing, Example University, 2016 - 2019\n", False),
                           ("## Experience\n\n- None yet\n\n## Projects\n\n- Ran the student paper, 2017 - 2019\n", False), ("## Experience\n\n### Baker | Acme Foods, Cork | 2019 - 2021\n", False)):
            file.write_text(text, encoding="utf-8")
            self.assertEqual("Each job is one line: ### Data Analyst | Example Ltd, Cork | Jan 2023 - Present" in run.no_job(cid), says, text)
        file.write_text(good, encoding="utf-8")
        self.op("oldFacts", id="p-nora", text="## Experience\n- Worked at Acme Foods from 2019 to 2021")
        self.op("order", customers=["p-nora"], kind="run")
        got = self.go("start", code=run.NOTHING)
        self.assertEqual((got["plan"], self.there("p-nora")["runs"]), ([], []))
        order, = self.op("state")["orders"]
        self.assertEqual(order["state"], "failed")
        self.assertIn("No work for this customer now: no job can be read in their facts", order["message"])

    def test_orders_first(self):
        """what the team asks for comes before the rest, for a role under the lowest fit too, and the team hears how it went"""
        self.customers("p-nora", "p-omar")
        self.go("start")
        self.go("finish", "--all")
        job = next(k for k, d in self.folder("omar-haddad").items() if d["company"] == "Globex")
        role = {"id": job, "link": self.folder("omar-haddad")[job]["link"], "company": "Globex", "step": "open-check"}
        self.set("p-omar", job, fit=60, eval_score=3.0, eval_verdict="build", open_check="open", open_checked=TODAY)
        self.push("omar-haddad")
        match = self.of("p-omar", job)["id"]
        self.op("order", customers=["p-omar"], kind="cv", matchId=match, note="Lead with the newsletter")
        plan = self.go("start", "--customers", "1")
        self.assertEqual([p["client"] for p in plan["plan"]], ["omar-haddad"])
        first = plan["plan"][0]["roles"][0]
        self.assertEqual((first["id"], first["asked"], first["note"]), (job, "cv", "Lead with the newsletter"))
        self.work("p-omar", role, score="3.0")
        done = self.go("finish", "omar-haddad")["clients"][0]
        self.assertEqual(done["problems"], [])
        order, = self.op("state")["orders"]
        self.assertEqual((order["state"], order["message"], order["runId"]), ("done", "The new CV is with the role.", self.there("p-omar")["runs"][-1]["runId"]))
        self.assertEqual(self.there("p-omar")["cvs"][-1]["matchId"], match)

        self.op("order", customers=["p-omar"], kind="cv", matchId=match, note="Shorter")       # Improve CV: written again, and this time it does not work
        plan = self.go("start", "--customers", "1")
        self.assertEqual([(r["id"], r["step"]) for r in plan["plan"][0]["roles"] if r["asked"]], [(job, "write")])
        self.go("finish", "omar-haddad", "--failed", "The model gave up")
        order = self.op("state")["orders"][-1]
        self.assertEqual((order["state"], order["message"]), ("failed", "The new CV was not made: The model gave up"))
        self.assertEqual(self.there("p-omar")["working"][-1]["state"], "failed")

    def test_employers_lists(self):
        """Workday is asked only when somebody has it on, and its jobs go to nobody else"""
        self.customers("p-nora", "p-omar")
        self.board.clear()
        found = [self.advert("Vandelay", location="Cork, Ireland", url="https://vandelay.wd3.myworkdayjobs.com/Careers/job/Cork/Digital-Marketing-Executive_R-204417", source="Workday"),
                 self.advert("Wonka", location="Cork, Ireland", url="https://apply.workable.com/j/AB12CD34", source="Workable")]
        with unittest.mock.patch.object(run.sources_ie, "scan", lambda days, sites: self.lists.append(list(sites)) or found):
            with contextlib.closing(db.Store()) as store:
                list(run.employers(run.needs(store)))
            self.assertEqual(self.lists.pop(), ["workable", "personio"])
            self.op("settings", id="p-omar", settings={"sources.sites.workday.on": True, "schedule.max_per_run": 2})
            self.go("start")
        self.assertEqual(self.lists, [["workday", "workable", "personio"]])
        has = {c: {d["company"] for d in self.folder(c).values()} for c in ("nora-byrne", "omar-haddad")}
        self.assertEqual(has, {"nora-byrne": {"Wonka"}, "omar-haddad": {"Wonka", "Vandelay"}})

    def test_sites_of_ours(self):
        """Workable and Personio are read by our own search only: the team's switch works for each customer, and a site that nobody wants is not read"""
        self.customers("p-nora", "p-omar")
        self.board.clear()
        off = {"sources.sites.workable.on": False, "sources.sites.personio.on": False, "schedule.max_per_run": 2}
        found = [self.advert("Wonka", location="Cork, Ireland", url="https://apply.workable.com/j/AB12CD34", source="Workable"),
                 self.advert("Umbra", location="Cork, Ireland", url="https://umbra.jobs.personio.de/job/77", source="Personio"),
                 self.advert("Vandelay", location="Cork, Ireland", url="https://jobs.lever.co/vandelay/1", source="Lever")]
        with unittest.mock.patch.object(run.sources_ie, "scan", lambda days, sites: self.lists.append(list(sites)) or found):
            self.op("settings", id="p-nora", settings=off)
            self.go("start")
            has = {c: {d["company"] for d in self.folder(c).values()} for c in ("nora-byrne", "omar-haddad")}
            self.op("settings", id="p-omar", settings=off)
            self.tool("pull", "omar-haddad")
            with contextlib.closing(db.Store()) as store:
                list(run.employers(run.needs(store)))
        self.assertEqual(has, {"nora-byrne": {"Vandelay"}, "omar-haddad": {"Wonka", "Umbra", "Vandelay"}})
        self.assertEqual(self.lists, [["workable", "personio"], []])

    def test_open_check_order(self):
        """an order to look at the adverts needs no model"""
        self.customers("p-nora")
        self.go("start")
        self.go("finish", "nora-byrne")
        real = run.tool
        with unittest.mock.patch.object(run, "tool", lambda cid, name, *words, **k: real(cid, name, "log", words[-1], "open") if words[0] == "open-check" else real(cid, name, *words, **k)):
            self.op("order", customers=["p-nora"], kind="open-check")
            self.board.clear()
            self.go("start")                                     # the roles that nobody has read yet are work for a model
            self.go("finish", "nora-byrne")
        order, = self.op("state")["orders"]
        self.assertEqual((order["state"], order["message"]), ("done", "2 adverts looked at, 0 closed."))
        self.assertTrue(all(d["open_check"] == "open" for d in self.folder("nora-byrne").values()))

    def test_pause(self):
        """the team pauses a customer in the middle of a run: the next command refuses, nothing new goes out, and the others go on"""
        self.customers("p-nora", "p-omar")
        plan = {p["client"]: p for p in self.go("start")["plan"]}
        self.work("p-nora", plan["nora-byrne"]["roles"][0])
        self.op("desk", id="p-nora", on=False)
        self.a_minute()
        self.do("omar-haddad", "log", plan["omar-haddad"]["roles"][0]["id"], "open")        # the beat goes with a command for somebody else
        self.assertEqual(self.store.client("nora-byrne")["status"], "paused")
        before = self.folder("nora-byrne")
        self.assertIn("STOP: the team paused the daily work for them", self.do("nora-byrne", "log", plan["nora-byrne"]["roles"][1]["id"], "open", code=1))
        self.assertEqual(self.folder("nora-byrne"), before)
        self.go("next", "nora-byrne", code=1)
        self.go("finish", "nora-byrne")
        self.assertEqual((self.there("p-nora")["cvs"], [x["who"] for x in self.op("state")["leases"] if x["who"] == "p-nora"]), ([], []))
        self.go("finish", "omar-haddad")
        self.assertEqual([p["client"] for p in self.go("start")["plan"]], ["omar-haddad"])
        self.go("finish", "omar-haddad")
        self.op("desk", id="p-nora", on=True)
        self.go("start")
        self.assertEqual(self.store.client("nora-byrne")["status"], "active")
        self.go("finish", "--all")
        self.assertEqual(len(self.there("p-nora")["cvs"]), 1)    # what was ready before the pause

    def test_beat(self):
        """one beat a minute for all customers together, sent by the commands themselves; a beat that fails stops nothing"""
        self.customers("p-nora")
        roles = self.go("start")["plan"][0]["roles"]
        first = self.there("p-nora")["working"][0]
        self.do("nora-byrne", "log", roles[0]["id"], "open")
        self.assertEqual(self.there("p-nora")["working"][0], first)        # not a minute yet
        self.a_minute()
        self.op("fault", path="/api/agent/beat", status=500)
        self.do("nora-byrne", "log", roles[1]["id"], "open")
        self.assertEqual(self.folder("nora-byrne")[roles[1]["id"]]["open_check"], "open")
        self.a_minute()
        self.op("desk", id="p-nora", on=True)                    # the team touched her settings
        self.do("nora-byrne", "log", roles[0]["id"], "evaluated", "--score", "4.2")
        now = self.there("p-nora")["working"][0]
        self.assertEqual((now["step"], now["note"]), ("evaluate", f"{roles[0]['company']}, {roles[0]['role']}"))
        self.assertEqual([(x["step"], x["count"]) for x in now["steps"]], [("find", 2), ("shortlist", 1), ("open-check", 2), ("evaluate", 1)])
        self.do("nora-byrne", "set", roles[0]["id"], "handoff=WAITING: a code by email is needed https://jobs.example.com/x")
        self.a_minute()
        self.do("nora-byrne", "set", roles[1]["id"], "keywords=email,seo")
        now = self.there("p-nora")["working"][0]
        self.assertEqual((now["step"], [x["kind"] for x in now["waits"]]), ("write", ["login"]))
        self.go("finish", "nora-byrne")

    def test_network_lost(self):
        """the network goes away at the end of a run: nothing is lost, the next start sends the rest, and nothing is there twice"""
        self.customers("p-nora")
        role = self.go("start")["plan"][0]["roles"][0]
        self.work("p-nora", role)
        self.op("fault", path="/api/agent/runs", lose=True, times=2)       # the report arrives, and we never hear so
        self.assertTrue(self.go("finish", "nora-byrne", code=1)["clients"][0]["problems"])
        self.assertTrue(gh.run_now(self.store, "nora-byrne")["ended"])
        self.go("start")                                         # and it goes on with the role that was left
        there = self.there("p-nora")
        self.assertEqual((len(there["runs"]), len(there["cvs"]), [x["state"] for x in there["working"]]), (1, 1, ["done", "working"]))
        said = self.go("finish", "nora-byrne")["clients"][0]     # nobody has read that role: the team gets no role without a score
        self.assertEqual((["nobody has read this role yet" in x["why"] for x in said["waits"]], len(self.there("p-nora")["matches"])), ([True], 1))
        self.assertEqual((gh.run_now(self.store, "nora-byrne"), self.op("state")["leases"], self.store.leases()), ({}, [], []))

    def test_lowest_fit(self):
        """the lowest fit of the team decides which role gets a CV, above and below ApplyJet's own 4.0; what they asked for passes"""
        cid, = self.customers("p-nora")
        for least, score, stage in ((90, "4.4", "skip"), (90, "4.5", "keywords"), (60, "3.0", "keywords"), (60, "2.9", "skip")):
            with self.subTest(least=least, score=score):
                self.op("settings", id="p-nora", settings={"schedule.min_fit": least})
                self.tool("pull", "--all")
                job = self.job("p-nora", f"Acme {score}", status="shortlisted", gates_passed=None, resume=None, resume_md=None, letter=None, ats_score=None)
                self.set("p-nora", job, open_check="open", open_checked=TODAY)
                run.clients.sync(self.store, cid)
                self.do(cid, "jd", "https://example.com/ad", "--id", job, "--whole", "--from-file", self.ad(cid))
                self.do(cid, "log", job, "evaluated", "--score", score)
                with ws.acting(cid):
                    self.assertEqual(run.tracker.stage_of(self.folder(cid)[job], job)[1], stage)
                    self.assertTrue(progress.worth({"eval_reason": progress.ASKED}, 1.0))
                    self.assertEqual(run.tracker.stage_of({**self.folder(cid)[job], "eval_verdict": "build", "eval_reason": progress.ASKED}, job)[1], "keywords")

    def test_one_employer(self):
        """one more role at an employer where enough are open gets no CV and is not left out; it comes by itself, and what the team asks for passes"""
        cid, = self.customers("p-nora", settings={"gh.at_employer": 1})
        self.board.clear()
        self.tool("pull", "--all")
        first, second = self.job("p-nora", "Acme Ltd"), self.job("p-nora", "ACME")
        waits = self.job("p-nora", "The Acme Group", status="shortlisted", gates_passed=None, resume=None, resume_md=None, letter=None, ats_score=None)
        self.set("p-nora", waits, open_check="open", open_checked=TODAY)
        self.push(cid)
        self.assertEqual(len(self.there("p-nora")["cvs"]), 1, "the server counts too")
        kept = [(self.store.remote(cid, gh.CONN, "applications", job) or {}).get("base") or {} for job in (first, second)]
        self.assertEqual(([k.get("ignored") for k in kept], sum("cv" in k for k in kept)), ([None, None], 1), "a CV that is written already waits and is not given up")
        self.do(cid, "jd", "https://example.com/ad", "--id", waits, "--whole", "--from-file", self.ad(cid))
        self.do(cid, "log", waits, "evaluated", "--score", "4.5")
        roles = lambda asked=(): {r["id"] for r in run.steps(self.store, cid, {"orders": [{"job": x, "kind": "cv"} for x in asked], "cvs": 9})}
        self.assertNotIn(waits, roles())
        self.assertIn(waits, roles([waits]), "a person may choose it at any time")
        self.assertEqual(self.folder(cid)[waits]["status"], "shortlisted")
        for job, end in ((first, "rejected"), (second, "closed")):
            self.assertNotIn(waits, roles())
            self.set("p-nora", job, status=end)
        self.assertIn(waits, roles())
        self.set("p-nora", first, status="interview")            # an application that was over opens again
        self.assertNotIn(waits, roles())
        # What the team closed after it was sent, an approval the customer took back, and 90 days without an answer hold no place, as on the server.
        day = lambda ago: (dt.date.fromisoformat(TODAY) - dt.timedelta(days=ago)).isoformat()
        there = lambda queue: gh.jobs_there({"matches": [{"id": "m", "url": "u", "company": "Acme", "role": "Analyst", "location": "Dublin", "queue": queue}],
                                             "applications": [{"matchId": "m", "id": "a", "status": "submitted", "submittedOn": day(3)}]})[0]["info"]
        held = lambda **d: gh.full({"a": {"company": "Acme", "status": "applied", "date": day(3), **d}, "c": {"company": "ACME Ltd"}}, "c", 1)
        self.assertEqual([held(external={gh.CONN: there(state)}) for state in ("applied", "closed")], [True, False])
        self.assertEqual([held(status="tailored", gates_passed=True, external={gh.CONN: mark}) for mark in ({}, {"withdrawn": "2026-12-20"})], [True, False])
        self.assertEqual([held(date=day(89)), held(date=day(92)), held(date=None), held(date=day(92), status="interview")], [True, False, True, True])
        apps = {"a": {"company": "Ltd", "gates_passed": True}, "b": {"company": "", "gates_passed": True}, "c": {"company": "Ltd"}}
        self.assertEqual([gh.full(apps, "c", most) for most in (1, 2, "none")], [False] * 3, "a name without a name is never one employer")

    def test_fresh_jobs(self):
        """an old role gets no CV by itself, and a person may still ask for it; an old advert is no choice; the days are the customer's own"""
        cid, = self.customers("p-nora", settings={"gh.job_days": 3})
        self.board.clear()
        self.tool("pull", "--all")
        day = lambda ago: (dt.date.fromisoformat(TODAY) - dt.timedelta(days=ago)).isoformat()
        self.assertEqual(gh.first_day(cid, dt.date.fromisoformat(TODAY)), day(3))
        kept = dict(status="shortlisted", gates_passed=None, resume=None, resume_md=None, letter=None, ats_score=None)
        old, new = self.job("p-nora", "Acme Ltd", **kept), self.job("p-nora", "Globex", **kept)
        for job, posted in ((old, day(4)), (new, day(1))):
            self.set("p-nora", job, open_check="open", open_checked=TODAY, notes=f"posted {posted}")
            run.clients.sync(self.store, cid)
            self.do(cid, "jd", "https://example.com/ad", "--id", job, "--whole", "--from-file", self.ad(cid))
            self.do(cid, "log", job, "evaluated", "--score", "4.5")
        roles = lambda asked=(): {r["id"] for r in run.steps(self.store, cid, {"orders": [{"job": x, "kind": "cv"} for x in asked], "cvs": 9})}
        self.assertEqual(roles() & {old, new}, {new})
        self.assertEqual(roles([old]) & {old, new}, {old, new})
        # What GradHarbour calls too old counts too, whatever the advert says.
        self.push(cid)
        there = (self.store.remote(cid, gh.CONN, "applications", new) or {}).get("remote_id")
        if there:
            ws.save_json(ws.path("data", "settings", "gradharbour-old.json", cid=cid), [there])
            self.assertNotIn(new, roles())

    def test_title_words(self):
        """the words of a title that the team wants or never wants: whole words, also with an s, whatever signs stand between them"""
        cid, = self.customers("p-nora", settings={"gh.title_never": "Senior, Part time, intern"})
        self.tool("pull", cid)
        out = lambda *titles: [gh.title_out(cid)(t) for t in titles]
        self.assertEqual(out("Senior Analyst", "Analyst (Part-Time)", "Interns, Data", "Internal Auditor", "International Sales", ""), [True, True, True, False, False, False])
        job = lambda title: {"url": f"https://example.com/{len(title)}", "company": "Initech", "title": title, "text": "", "posted": TODAY, "location": "Dublin"}
        found = [j["title"] for j in run.wanted(self.store, cid, [job("Data Analyst"), job("Senior Data Analyst")])]
        self.assertNotIn("Senior Data Analyst", found)
        path = ws.path("data", "settings", "gradharbour.json", cid=cid)
        kept = ws.read_json(path)
        ws.save_json(path, {**kept, "settings": {**kept["settings"], "gh.title_never": "", "gh.title_only": "analyst, QA"}})
        self.assertEqual(out("Data Analyst", "QA Engineer", "Business Analysts", "Support Engineer"), [False, False, False, True])
        ws.save_json(path, {**kept, "settings": {}})
        self.assertEqual(out("Anything at all"), [False])

    def test_team_order(self):
        """a role that the team put first by hand gets its CV first, also a worse one; one that a person asked for still goes before it"""
        cid, = self.customers("p-nora")
        self.board.clear()
        self.tool("pull", "--all")
        kept = dict(status="shortlisted", gates_passed=None, resume=None, resume_md=None, letter=None, ats_score=None)
        good, fair = self.job("p-nora", "Acme Ltd", **kept), self.job("p-nora", "Globex", **kept)
        for job, score in ((good, "4.8"), (fair, "4.2")):
            self.set("p-nora", job, open_check="open", open_checked=TODAY, posted=TODAY)
            run.clients.sync(self.store, cid)
            self.do(cid, "jd", "https://example.com/ad", "--id", job, "--whole", "--from-file", self.ad(cid))
            self.do(cid, "log", job, "evaluated", "--score", score)
        self.push(cid)
        line = lambda asked=(): [r["id"] for r in run.steps(self.store, cid, {"orders": [{"job": x, "kind": "cv"} for x in asked], "cvs": 9}) if r["id"] in (good, fair)]
        self.assertEqual(line(), [good, fair])
        there = (self.store.remote(cid, gh.CONN, "applications", fair) or {}).get("remote_id")
        self.assertTrue(there)
        ws.save_json(ws.path("data", "settings", "gradharbour-order.json", cid=cid), [there])
        self.assertEqual(line(), [fair, good])
        self.assertEqual(line([good]), [good, fair])

    def test_lowest_audit(self):
        """a CV under the team's lowest score of our own check is written again; without that setting the score never blocks"""
        cid, = self.customers("p-nora")
        role = self.go("start")["plan"][0]["roles"][0]
        self.work("p-nora", role)
        built = {**self.folder(cid)[role["id"]], "gates": {"pages": "PASS", "audit": "FAIL"}, "gates_passed": False, "gated_at": f"{TODAY}T23:59:00"}
        for least, step in ((80, "fix-resume"), (None, "gates")):
            with ws.acting(cid), unittest.mock.patch.object(progress, "setting", {"gh.audit": least}.get):
                self.assertEqual(run.tracker.stage_of(built, role["id"])[1], step)
        self.go("finish", cid)

    def test_agent_died(self):
        """an agent that stopped without a word: what it made goes out, the run is told as failed, and the customer is free again"""
        self.customers("p-nora")
        plan = self.go("start")["plan"][0]
        self.work("p-nora", plan["roles"][0])
        self.assertEqual(self.go("start", code=run.NOTHING)["at_work"], ["nora-byrne"])        # still in time: nobody else gets her
        self.store.release("nora-byrne", batch.WORK, plan["run"])
        self.go("start", code=run.NOTHING)
        there = self.there("p-nora")
        self.assertEqual((there["working"][0]["state"], len(there["cvs"]), self.op("state")["leases"]), ("failed", 1, []))
        self.assertIn("stopped without a word", there["runs"][0]["errors"])

    def test_computer_died(self):
        """after a power cut nobody says finish, and `start` comes every hour: an hour after the last step the customer is free. The beat of a `start`
        or of `watch` is no sign of the agent, it kept her for ever"""
        self.customers("p-nora")
        plan = self.go("start")["plan"][0]
        gh.set_run(self.store, "nora-byrne", lambda r: r.update(last=time.time() - 30 * 60))
        progress.beat(gh.Link(*gh.settings(None)), self.store, force=True)
        lease, = [x for x in self.store.leases() if x["step"] == batch.WORK]
        self.assertLess(lease["until"], db.stamp(dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=31)))    # half an hour is left, and not an hour from now
        self.store.renew("nora-byrne", batch.WORK, plan["run"], 1)
        gh.set_run(self.store, "nora-byrne", lambda r: r.update(last=time.time() - 61 * 60))
        time.sleep(1.2)
        self.assertEqual(self.go("start", code=run.NOTHING)["at_work"], [])
        self.assertIn("stopped without a word", self.there("p-nora")["runs"][0]["errors"])

    def test_cloud_with_papers_that_wait(self):
        """a CV that GradHarbour does not have yet is not deleted with the rest: the run is told, and it says what to do first"""
        self.customers("p-nora")
        role = self.go("start")["plan"][0]["roles"][0]
        self.work("p-nora", role)
        letter = self.home / "clients" / "nora-byrne" / self.folder("nora-byrne")[role["id"]]["letter"]
        good = letter.read_bytes()
        letter.write_bytes(base.word(good, "p-nora", role["company"], ("31%", "71%")))
        said = self.go("finish", "nora-byrne", "--cloud", code=1)["clients"][0]
        self.assertEqual((said.get("deleted"), letter.exists(), self.there("p-nora")["cvs"]), (None, True, []))
        self.assertIn("not deleted", " ".join(said["problems"]))
        letter.write_bytes(good)
        letter.with_suffix(".pdf").write_bytes(base.pdf("the letter"))
        self.assertEqual((len(self.there("p-nora")["runs"]), self.op("state")["leases"], self.store.leases()), (1, [], []))
        self.assertIn(("cv", role["id"]), self.push("nora-byrne")[0])

    def test_cloud(self):
        """after a run in the cloud nothing of the customer is left on that computer, and the next run there finds everything again"""
        self.customers("p-nora")
        for hour in (1, 2):
            role = self.go("start")["plan"][0]["roles"][0]
            self.work("p-nora", role)
            self.assertTrue(self.go("finish", "nora-byrne", "--cloud")["clients"][0]["deleted"])
            self.assertEqual(list((self.home / "clients").iterdir()), [])
            self.assertEqual([c["id"] for c in self.store.clients()], ["me"])
            self.assertEqual(len(self.there("p-nora")["cvs"]), hour)

    def test_cloud_with_a_refused_cv(self):
        """a finished CV that GradHarbour does not take: the team reads why beside the role, and no later run writes it again until somebody asks for it"""
        self.customers("p-nora")
        role, why = self.go("start")["plan"][0]["roles"][0], "GradHarbour did not take the finished CV: The CV is larger than 5 MB."
        self.work("p-nora", role)
        self.op("fault", path="/api/agent/cv", status=413, error="The CV is larger than 5 MB.")
        said = self.go("finish", "nora-byrne", "--cloud")["clients"][0]
        self.assertEqual((said["deleted"], self.there("p-nora")["cvs"]), (True, []))
        match, = [m["id"] for m in self.there("p-nora")["matches"] if m["company"] == role["company"]]
        self.assertEqual([x for run_ in self.there("p-nora")["working"] for x in run_["waits"]], [{"kind": "cv", "matchId": match, "text": why, "app": progress.version()}])
        self.assertNotIn(role["company"], [r["company"] for p in self.go("start")["plan"] for r in p["roles"]], "it is not written again by itself")
        self.go("finish", "nora-byrne", "--cloud")
        order = self.op("order", customers=["p-nora"], kind="cv", matchId=match)["asked"][0]["id"]
        role, = [r for r in self.go("start")["plan"][0]["roles"] if r["company"] == role["company"]]
        self.work("p-nora", role)
        self.op("fault", path="/api/agent/cv", status=413, error="The CV is larger than 5 MB.")
        self.go("finish", "nora-byrne", "--cloud")
        self.assertEqual([(o["state"], o["message"]) for o in self.op("state")["orders"] if o["id"] == order],
                         [("failed", "The new CV was written, and GradHarbour did not take it: The CV is larger than 5 MB.")])

    def test_watch(self):
        """watch asks for work first and starts the agent once, only when there is some, and tells GradHarbour that somebody listens"""
        self.customers("p-nora")
        self.op("order", customers=["p-nora"], kind="find")
        started, waits, asked, answer = [], [], [], [0]

        class Child:
            returncode = 1

            def __init__(self, command, **_):
                started.append(command)

            def poll(self):
                return None if len(waits) < 3 else 0

        def here(a, *words):
            asked.append(words)
            return answer[0]

        def wait(seconds):
            waits.append(seconds)
            return len(waits) > 4
        out = io.StringIO()
        with unittest.mock.patch.object(run.subprocess, "Popen", Child), unittest.mock.patch.object(gh.STOP, "wait", wait), unittest.mock.patch.object(run, "here", here), \
                contextlib.redirect_stdout(out):
            self.assertEqual(run.main(["watch", "--run", "an-agent start"]), 0)
            self.assertEqual((started, asked, waits), (["an-agent start"], [("start",)], [0, 60, 60, 60, 60]))
            waits[:], answer[0] = [], run.NOTHING
            self.assertEqual(run.main(["watch", "--run", "an-agent start"]), 0)
        self.assertEqual((started, asked), (["an-agent start"], [("start",)] * 2), "nothing to do for a model: no agent")
        self.assertEqual(self.op("state")["orders"][0]["state"], "taken")
        self.go("start")
        got = self.go("next")                                 # without a name: whoever has work left
        self.assertEqual((got["client"], got["cvs"]), ("nora-byrne", 1))
        waits[:], answer[0], asked[:] = [], 0, []
        with unittest.mock.patch.object(run.subprocess, "Popen", Child), unittest.mock.patch.object(gh.STOP, "wait", wait), unittest.mock.patch.object(run, "here", here), \
                contextlib.redirect_stdout(out):
            run.main(["watch", "--run", "an-agent start"])
        self.assertEqual(asked, [("start",), ("finish", "--all", "--failed", "The agent ended without finish (code 1)")])
        store = db.Store()                                    # an agent that hangs: it is stopped, and nobody is held any longer
        gh.set_run(store, "nora-byrne", lambda r: r.update(last=r["last"] - 2 * run.HOUR))
        store.close()
        waits[:], asked[:], killed, clock = [], [], [], [time.time()]
        Child.poll = lambda self: None

        def later(seconds):
            clock[0] += 30 * 60
            return wait(seconds)
        with unittest.mock.patch.object(run.subprocess, "Popen", Child), unittest.mock.patch.object(gh.STOP, "wait", later), unittest.mock.patch.object(run, "here", here), \
                unittest.mock.patch.object(run, "kill", killed.append), unittest.mock.patch.object(run.time, "time", lambda: clock[0]), contextlib.redirect_stdout(out):
            run.main(["watch", "--run", "an-agent start"])
        self.assertEqual((len(killed), asked[:2]), (1, [("start",), ("finish", "--all", "--failed", "The agent gave no sign for an hour")]))
        self.assertIn("The agent gave no sign for an hour, so it was stopped.", out.getvalue())
        self.go("finish", "nora-byrne")
        self.assertEqual(self.op("state")["orders"][0]["state"], "done")

    def test_fixed(self):
        """whatever a file here says: nobody submits, signs in, reads mail or writes to people, and the mode is prepare"""
        cid, = self.customers("p-nora")
        self.go("start")
        path = self.home / "clients" / cid / "data" / "settings" / "schedule.json"
        path.write_text(json.dumps({**json.loads(path.read_text(encoding="utf-8")), "mode": "auto_submit"}), encoding="utf-8")
        self.go("finish", cid)
        self.go("start")                                     # and that word blocks nobody
        self.assertEqual(self.store.get(cid, "settings", "schedule")["mode"], "prepare")
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["mode"], "prepare")
        job = next(iter(self.folder(cid)))
        self.assertIn("SUBMIT REFUSED", self.do(cid, "apply", job, "--submit", code=7))
        with ws.acting(cid):
            off = {x["id"] for x in config.items("agent") if not x["on"]}
        self.assertLessEqual({"apply-assistant", "inbox-monitor", "outreach-drafter"}, off)
        self.assertFalse({x.stem for x in (base.ROOT / "tools").iterdir()} & {"apply_form", "gmail_scan", "connect", "ai"})
        for word in ("--submit", "send_mail", "smtplib", "imaplib", "playwright", "/approve", "/decide"):
            for name in ("run.py", "progress.py"):
                self.assertNotIn(word, (base.ROOT / "gradharbour" / name).read_text(encoding="utf-8").split('"""', 2)[2], (name, word))


if __name__ == "__main__":
    base.main()
