"""Tests of the hourly work for GradHarbour's customers: settings, facts, scores, the outbox, the beat and gradharbour/run.py.

  python tests/test_gradharbour_run.py [name of a test ...]

They need GradHarbour's REAL code (GRADHARBOUR_CODE and Node, see tests/test_gradharbour.py). The small stand-in has no beat and no
settings of its own, so without the real code every test here is skipped, and the table at the end says so. No network, no real key,
made-up customers, and every folder and database is a temporary one.
"""
import json
import os
import pathlib
import sys
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour as base  # noqa: E402  first: it is the guard that no test reaches the network
from test_gradharbour import FORM, PEOPLE, REAL, TODAY, World, batch, db, gh, ws  # noqa: E402

import config  # noqa: E402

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
                ways[x["key"]] = {"switch": [True, False], "choice": choices, "list": [*([c] for c in choices), choices], "text": ["Say \"email\", never \"e-mail\"", ""],
                                  "hours": [[{"start": "00:00", "end": "24:00"}], [{"start": "08:30", "end": "17:00"}]]}[x["kind"]]
        self.assertGreaterEqual(len(ways), 40)
        own = lambda name: json.loads((self.home / "clients" / cid / "data" / "settings" / name).read_text(encoding="utf-8"))
        for n in range(max(map(len, ways.values()))):
            want = {key: values[n % len(values)] for key, values in ways.items()}
            want["resume.limits.aim"] = max(want["resume.limits.aim"], want["resume.limits.ats"])        # the server's own rule
            self.op("settings", id="p-nora", settings=want)
            row, = self.tool("pull", cid)["clients"]
            self.assertEqual([x for x in row["waits"] if x["kind"] == "settings"], [], want)
            plan = own("schedule.json")
            self.assertEqual({k: plan[k] for k in gh.RHYTHM}, {k: want[f"schedule.{k}"] for k in gh.RHYTHM})
            self.assertEqual((gh.profile.schedule_problems(plan), plan["mode"]), ([], "prepare"))
            with ws.acting(cid):
                for key, value in want.items():
                    if key.startswith(("resume.", "sources.")):
                        self.assertEqual(config.get(key), value, key)
                    else:
                        self.assertTrue(key.startswith(("gh.", "schedule.")), key)
                self.assertEqual(config.get("resume.limits.pages"), 1 if want["gh.length"] == "1" else 2)
            self.assertEqual(gh.engine(cid)["gh.note"], want["gh.note"])
        with ws.acting(cid):                                     # somebody changes a copy here: it is never the master
            config.put("resume.limits.ats", 40)
        self.op("settings", id="p-nora", settings={"resume.limits.ats": 75, "resume.font": None})
        self.tool("pull", cid)
        with ws.acting(cid):
            self.assertEqual(config.get("resume.limits.ats"), 75)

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
        job = self.job("p-nora", "Acme Foods", gates={"pages": "PASS", "audit": "WARN", "red_flags": "PASS", "people": "SKIP"})
        gh.set_run(self.store, "nora-byrne", lambda run: run.update(id="aj-test-0001"))
        self.push()
        cv, = self.there("p-nora")["cvs"]
        report = json.loads(cv["detail"])
        self.assertEqual((report["scorer"], report["pages"], report["goal"], cv["runId"]), ("ATS Hound", 1, 85, "aj-test-0001"))
        self.assertGreaterEqual(report["audit"]["score"], 80)
        self.assertEqual([(c["name"], c["ok"]) for c in report["checks"]], [("pages", True), ("audit", False), ("red_flags", True)])
        gone = report["keywords"]["total"] - report["keywords"]["found"]
        self.assertEqual(min(gone, 20), len(json.loads(cv["missing"] or "[]")))
        self.assertTrue(report["matched"] and report["technical"]["total"] and report["rules"])
        self.assertEqual(self.of("p-nora", job)["runId"], "aj-test-0001")
        big = {**report, "missing": [], "checks": [{"name": f"check {n}", "ok": True, "note": "n" * 80} for n in range(20)], "matched": [f"word {n} " + "\u00e9" * 30 for n in range(40)]}
        self.assertLessEqual(len(gh.Job.pack(json.loads(json.dumps(big)))), 8000)

    def test_lowest_scores(self):
        """the lowest ATS score and our own check are what the team set, 60 at least, and no CV goes before the facts are confirmed"""
        self.customers("p-nora")
        job = self.job("p-nora", "Acme Foods")
        with unittest.mock.patch.object(gh.ats_hound, "score", lambda *_, real=gh.ats_hound.score: {**real(*_), "overall": 64}):
            self.op("settings", id="p-nora", settings={"resume.limits.ats": 65})
            self.assertIn("the CV scores 64 on ATS Hound and needs 65", self.push()[1])
            self.op("settings", id="p-nora", settings={"resume.limits.ats": 60})
            with unittest.mock.patch.object(gh.resume_audit, "audit", lambda *_, real=gh.resume_audit.audit: {**real(*_), "score": 79}):
                self.assertIn("our own check of the CV gives 79 and it needs 80: python tools/resume_audit.py", self.push()[1])
            self.assertEqual(self.push()[0], {("cv", job): "created"})
        self.assertEqual(self.there("p-nora")["cvs"][0]["ats"], 64)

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


if __name__ == "__main__":
    base.main()
