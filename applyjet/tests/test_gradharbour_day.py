"""One day of hourly runs, as the agent and the team live it: every place where the rehearsal of 25 December 2026 stopped is a case here.

  python tests/test_gradharbour_day.py [name of a test ...]

Two parts. The first needs nothing: the draft of the facts, the pages that the agent reads, and the reading of what it wrote. The second plays
hours against GradHarbour's REAL server code on this computer (see tests/test_gradharbour_run.py). No model, no network, made-up people. Making
the Word file and the ten checks have tests of their own (tests/test_truth.py), so here they answer at once.
"""
import json
import pathlib
import re
import sys
import tempfile
import time
import unittest
import unittest.mock
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_run as hours  # noqa: E402  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base, db, gh, progress, run, ws  # noqa: E402

import few  # noqa: E402
import guard  # noqa: E402
import one_role  # noqa: E402
import own_words  # noqa: E402
import truth  # noqa: E402

TODAY = base.TODAY
CV_LINES = """Professional Summary
Data graduate who likes clean tables.
Work Experience
Sales Assistant (part time), Example Books Ltd, Dublin, September 2023 - present
• Serves customers and
counts the stock each Friday
Barista | Sample Coffee | Cork | 06/2021 - 08/2022
Education
BSc Data Science, Example University, 2022 - 2025
Technical Skills
SQL, Python, Excel""".splitlines()
JUDGED = """SCORE: 4.4/5 | Confidence: High | Legitimacy: High Confidence
VERDICT: build
Why: Email and social media are proven, paid search is not.
Letter: yes
Words: email marketing, seo, copywriting, canva, mailchimp, social media
Top gaps: 1. Paid search
Lead with: The newsletter

| Requirement | Importance | Match | Words of the advert | Proof in the facts, or the gap |
|---|---|---|---|---|
| Email | critical | Strong | "email campaigns" | Grew a newsletter |
| Social media | high | Strong | "social" | Ran four channels |
| Paid search | high | Missing | "Google Ads" | Not in the facts |
"""


class Pages(unittest.TestCase):
    def test_own_words(self):
        """the lines of a CV stand under their headings, a job with its dates is one line that the checks read, and no word is added or lost"""
        got = own_words.sort_out(own_words.whole(CV_LINES))
        self.assertEqual(got["experience"], ["### Sales Assistant (part time) | Example Books Ltd, Dublin | September 2023 - present", "- Serves customers and counts the stock each Friday", "",
                                             "### Barista | Sample Coffee, Cork | 06/2021 - 08/2022"])
        self.assertEqual((got["education"], got["tools"], got["other"], got["projects"]),
                         (["- BSc Data Science, Example University, 2022 - 2025"], ["- SQL, Python, Excel"], ["- Data graduate who likes clean tables."], []))
        for line, wanted in (("Team Lead at Example Freight, Naas - Jan 2019 to Present", "### Team Lead | Example Freight, Naas | Jan 2019 to Present"),
                             ("Grew sales from 2019 to 2021", None), ("Led 12 people in Naas", None), ("MSc Logistics, Example College, 2015 - 2016", None)):
            self.assertEqual(own_words.job_line(line), wanted, line)

    def test_title_above(self):
        """many CVs have the title on a line of its own above "Company | City | dates": the checks then read the title, the employer and the dates, and no word changes"""
        lines = ["Work Experience", "QA Test Engineer", "Example TV (via Sample Group) | Dublin, Ireland | June 2025 - Present", "• Tests the apps", "Test Engineer - Contract",
                 "Example Networks | Cork, Ireland | January 2021 - February 2024", "• Mentored junior testers", "Barista | Sample Coffee | Cork | 06/2019 - 08/2020"]
        facts = "## Experience\n\n" + "\n".join(own_words.sort_out(lines)["experience"]) + "\n"
        got = own_words.titles_first(facts)
        self.assertEqual([(x["title"], x["company"]) for x in truth.record(got).jobs],
                         [("QA Test Engineer", "Example TV (via Sample Group), Dublin, Ireland"), ("Test Engineer - Contract", "Example Networks, Cork, Ireland"), ("Barista", "Sample Coffee, Cork")])
        known = [names for names, _ in guard._employers(guard._Text(got))]
        for company in ("Example TV (via Sample Group)", "Example Networks", "Sample Coffee"):
            self.assertTrue(any(names & guard._names(company) for names in known), company)
        words = lambda text: sorted(re.findall(r"[\w()/]+", text))
        self.assertEqual(words(got), words(facts))
        self.assertEqual(own_words.titles_first(got), got)
        for text in ("- Worked with the QA Lead\n\n### Example Ltd | Dublin | 2020 - 2021\n", "- QA Lead\n\n### Test Engineer | Example Ltd, Dublin | 2020 - 2021\n", "- Test Engineer\n\n## Education\n"):
            self.assertEqual(own_words.titles_first(text), text)

    def test_confirmed_facts_for_the_writer(self):
        """the copy of the confirmed facts that the writer and the checks read has each job on one line, and it is written once"""
        theirs = "# Facts\n\n## Experience\n\n- QA Test Engineer\n\n### Example TV | Dublin, Ireland | June 2025 - Present\n- Tests the apps"
        ctx = {"person": {"name": "Example Person", "email": "person@example.com", "phone": None}, "form": {}, "facts": {"state": "confirmed", "text": theirs, "version": 2}}
        with tempfile.TemporaryDirectory() as folder, unittest.mock.patch.object(gh.ws, "path", lambda *a, **k: str(pathlib.Path(folder, "facts.md"))), \
                unittest.mock.patch.object(gh, "own_cv", lambda *a: None):
            store, out = unittest.mock.Mock(remote=lambda *a: None), {"did": [], "waits": []}
            gh.write_facts(store, "example", None, ctx, out)
            self.assertIn("### QA Test Engineer | Example TV, Dublin, Ireland | June 2025 - Present\n- Tests the apps\n", pathlib.Path(folder, "facts.md").read_text(encoding="utf-8"))
            n = len(out["did"])
            gh.write_facts(store, "example", None, ctx, out)
            self.assertEqual((n, len(out["did"])), (1, 1))

    def test_judged(self):
        """what the agent wrote about a role is read, and a missing part is named"""
        for company, short in {"Prudentia Sciences": "PS", "CarGurus": "CG", "Foundant": "FOU", "Rippling": "RI", "IBM Ireland": "IBM"}.items():
            self.assertEqual(one_role.code({"company": company, "role": "Analyst"}, []), short)  # as server/check-cv-builder.mjs
        got, wrong = one_role.judged(JUDGED)
        self.assertEqual((got["score"], got["verdict"], got["letter"], wrong), (4.4, "build", True, []))
        self.assertEqual(got["words"].split(",")[:2], ["email marketing", "seo"])
        self.assertEqual(one_role.judged("")[1], ["the file is not there or empty"])
        self.assertEqual(one_role.judged("**SCORE:** 2/5\n**VERDICT:** skip\n**Why:** Another field.")[1], [])
        for part, name in (("SCORE: 4.4/5", "SCORE"), ("VERDICT: build", "VERDICT"), ("Why: Email", "Why"), ("Words: email marketing", "Words"), ("| Email |", "table")):
            text = JUDGED.replace(part, "x") if name != "table" else JUDGED.split("| Email |")[0]
            self.assertIn(name, " ".join(one_role.judged(text)[1]))

    def test_names(self):
        """two roles at one employer never share a file, nor the Word file"""
        a, b = ({"company": "Example Retail (Ireland) Ltd", "role": x} for x in ("Data Analyst", "Business Analyst (Graduate)"))
        self.assertEqual(set(one_role.names(a).values()) & set(one_role.names(b).values()), set())
        self.assertNotEqual(one_role.code(a, []), one_role.code(b, [a]))
        self.assertEqual(one_role.code(a, []), one_role.code(a, [{"company": "Another Firm", "role": "Data Analyst"}]))

    def test_same_role(self):
        """a closed role hides only the same title at this employer, a role at work hides the ones that sound like it"""
        for status, title, same in (("closed", "Stock Data Analyst", False), ("closed", "Data Analyst", True), ("skipped", "Junior Data Analyst", False), ("tailored", "Stock Data Analyst", True)):
            have = {"acme": {"company": "Acme Foods", "role": "Data Analyst", "status": status}}
            self.assertEqual(bool(run.tracker.find_dup(have, "Acme Foods", title)), same, (status, title))


    def test_declined(self):
        """a role like one that the team declined is named with the reason, and comes last"""
        def like(why, title="Data Analyst", company="Another Firm", place="Dublin"):
            old = {"id": "a", "role": "Senior Data Analyst", "company": "Acme Foods", "location": "Cork", "external": {"gradharbour": {"declined": why}}}
            return one_role.declined({"id": "b", "role": title, "company": company, "location": place}, [old, {"id": "c", "role": title, "company": company}])
        self.assertEqual(like("level"), ["Senior Data Analyst at Acme Foods (wrong level)"])
        self.assertEqual([like("level", "Accountant"), like("employer"), like("location"), like(None)], [[]] * 4)
        self.assertTrue(like("employer", "Accountant", "Acme Foods") and like("other", company="Acme Foods") and like("location", place="cork"))
        self.assertIn("The team declined roles like this one: X at Y (pay too low).", one_role.to_read("b", {"role": "X"}, 70, "saoirse", True, ["X at Y (pay too low)"]))


class Day(hours.Agent):
    """The hours of a day. make() stands for LibreOffice and the ten checks. The facts of the made-up people are enough for every advert here."""

    def setUp(self):
        super().setUp()
        self.bad, real = [], run.tool                            # self.bad: what the checks say the next time
        self.enough = unittest.mock.patch.object(run, "too_thin", lambda *a, **k: None)
        self.enough.start()
        self.addCleanup(self.enough.stop)

        def tool(cid, name, *words, **how):
            if words[0] == "open-check":
                self.edit(cid, words[-1], open_check="open", open_checked=TODAY)
                return 0, "OPEN"
            if words[0] == "build":
                return self.make(cid, words[words.index("--id") + 1], words[2])
            if words[0] == "gates":
                job, bad = words[words.index("--id") + 1], self.bad.pop(0) if self.bad else None
                self.edit(cid, job, gates_passed=not bad, gates={"pages": "PASS", **({"wording": "FAIL"} if bad else {})}, gated_at=db.now(), ats_score=88, resume_md=words[1])
                with ws.acting(cid):
                    self.edit(cid, job, approved=run.tracker.fingerprint(self.folder(cid)[job]))
                self.checked(next(i for i, p in base.PEOPLE.items() if p[1] == cid), job, docx=self.folder(cid)[job]["resume"])
                if not bad:
                    progress.note(gh, self.store, cid, "check", job, True)
                rows = [{"gate": "wording", "status": "FAIL", "required": True, "detail": bad}] if bad else [{"gate": "audit", "status": "PASS", "required": True, "detail": "91 of 100"}]
                return 1 if bad else 0, json.dumps({"ok": not bad, "gates": rows, "ats_score": 88})
            return real(cid, name, *words, **how)
        patch = unittest.mock.patch.object(run, "tool", tool)
        patch.start()
        self.addCleanup(patch.stop)

    def make(self, cid, job, code):
        id, folder, d = next(i for i, p in base.PEOPLE.items() if p[1] == cid), self.home / "clients" / cid, self.folder(cid)[job]
        demo = base.DEMO / json.loads((base.DEMO / "data" / "applications.json").read_text(encoding="utf-8"))["fernway-digital-marketing-executive"]["resume"]
        (folder / "resumes" / f"resume-{code}.docx").write_bytes(base.word(demo.read_bytes(), id, d["company"], ("Digital Marketing Executive", d["role"])))
        self.made = getattr(self, "made", 0) + 1
        with zipfile.ZipFile(folder / "resumes" / f"resume-{code}.docx", "a") as z:
            z.comment = str(self.made).encode()                  # another version is another file
        (folder / "resumes" / f"resume-{code}.pdf").write_bytes(base.pdf(f"{id} {code} {job} {self.made}"))
        self.edit(cid, job, status="tailored", resume=f"resumes/resume-{code}.docx", resume_code=code)
        return 0, ""

    def write(self, cid, job, text=JUDGED, kind="eval"):
        with ws.acting(cid):
            path = pathlib.Path(ws.path(one_role.names(self.folder(cid)[job])[kind]))
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")

    def cv(self, cid, page):
        """The agent's part for one role, from the page to the finished CV. Returns the next answer."""
        job = page["roles"][0]["id"]
        self.write(cid, job, JUDGED.replace("Letter: yes", "Letter: no"))
        self.assertIn(f"check {cid} {job}", self.go("fit", cid, job)["page"])
        self.write(cid, job, "# CV", "cv")
        return self.go("check", cid, job)

    def test_judged_as_worth_a_cv_is_first(self):
        """a role that a run found worth a CV, and that ended before the CV was made, comes before everything that nobody has judged yet"""
        cid, = self.customers("p-nora")
        plan = self.go("start")["plan"][0]["roles"]
        last = plan[-1]["id"]
        self.assertGreater(len(plan), 1)
        self.assertNotEqual(plan[0]["id"], last)
        self.edit(cid, last, eval_verdict="build", eval_score=4.4, fit=88)
        self.assertEqual(run.steps(self.store, cid, gh.run_now(self.store, cid))[0]["id"], last)

    def test_a_finished_cv_is_never_lost(self):
        """a CV that passed and can't go to GradHarbour stays here, the team reads why, and it goes with the next look. For a while it was deleted without a word"""
        cid, = self.customers("p-nora", settings={"gh.letter": "asked"})
        self.board[:] = self.board[:1]
        page = self.go("next", self.go("start")["plan"][0]["client"])
        job = page["roles"][0]["id"]
        self.cv(cid, page)
        with unittest.mock.patch.object(gh.guard, "check", lambda *a, **k: {"ok": False, "problems": ["Employer 'Analyst' is not in facts.md."]}):
            said = self.go("finish", cid, "--cloud", code=1)["clients"][0]
            self.assertIn("Employer 'Analyst'", said["problems"][0])
            self.assertEqual([x for x in said["report"]["errors"] if "Analyst" in x][0][:40], f"The CV is ready and waits here, {job}: "[:40])
            for _ in range(2):                                   # nobody deletes it, however often this computer looks
                self.assertEqual(few.clear(None)["left"], 1)
                self.go("start", code=run.NOTHING)
            self.assertEqual(self.there("p-nora")["cvs"], [])
        self.go("start", code=run.NOTHING)
        self.assertEqual(len(self.there("p-nora")["cvs"]), 1)
        self.assertEqual(few.clear(None)["left"], 0)

    def test_facts_wait(self):
        """a customer that the team has started while nobody confirmed the facts: start names what a person must do, not \"paused\""""
        self.person("p-nora")
        self.tool("roster", "--save")
        self.go("start", code=run.NOTHING)
        why = {x["client"]: x["why"] for x in self.go("start", code=run.NOTHING)["not_now"]}["nora-byrne"]
        self.assertIn("Facts to check", why)

    def test_one_role(self):
        """one role is two commands: the advert and the facts on one page, the words that count and the rules on the next, and only what is wrong after that"""
        cid, = self.customers("p-nora")
        self.board[:] = self.board[:1]
        self.go("start")
        page = self.go("next", cid)
        job, d = page["roles"][0]["id"], self.folder(cid)[page["roles"][0]["id"]]
        self.assertEqual((d["open_check"], bool(d["jd_file"]), page["roles"][0]["step"]), ("open", True, "evaluate"))      # nobody had to ask for that
        for words in ("--- THE ADVERT", "Digital Marketing Executive", "--- THE CONFIRMED FACTS", "Harbourline Foods", f"fit {cid} {job}"):
            self.assertIn(words, page["page"])
        for words in ("nora.byrne@example.com", "+353", "Stamp"):
            self.assertNotIn(words, page["page"].split("CONFIRMED FACTS")[1])
        self.assertLess(len(page["page"]), 14000)
        self.assertEqual(self.there("p-nora")["working"][0]["step"], "evaluate")           # the team sees what is being done, not what was done last
        self.write(cid, job, "SCORE: 4.4/5")
        self.assertIn("VERDICT", self.go("fit", cid, job, code=1)["error"])
        self.write(cid, job)
        self.op("settings", id="p-nora", settings={"gh.summary": 50, "gh.note": "She likes short sentences"})      # the team changes something in the middle
        self.a_minute()
        page = self.go("fit", cid, job)                          # the beat of this command hears of it, and the page has it already
        self.assertIn("50 words at most", page["page"])
        d = self.folder(cid)[job]
        self.assertEqual((d["eval_verdict"], d["letter_needed"], d["eval_reason"], d["keywords"].split(",")[0]), ("build", True, "Email and social media are proven, paid search is not.", "email marketing"))
        for words in ("Words of the advert that the facts prove", "Never write them", "**Digital Marketing Executive**", "A cover letter:", f"check {cid} {job}"):
            self.assertIn(words, page["page"])
        self.assertNotIn("--- THE ADVERT", page["page"])         # it was shown once
        self.assertEqual(self.there("p-nora")["working"][0]["step"], "write")
        again = self.go("next", cid)["page"]                     # whoever asks again has lost it: everything
        for words in ("--- THE ADVERT", "--- THE CONFIRMED FACTS", "Never these words", "She likes short sentences"):
            self.assertIn(words, again)
        self.assertIn("There is no", self.go("check", cid, job, code=1)["error"])
        self.write(cid, job, "# CV", "cv")
        self.bad = ["\"passionate\" is a word of the list"]
        wrong = self.go("check", cid, job, code=1)
        self.assertIn("passionate", wrong["page"])
        self.assertLess(len(wrong["page"]), 900)                 # what is wrong, and nothing else
        done = self.go("check", cid, job)
        self.assertIn("every check passed. ATS 88, our own check 91", " ".join(done["said"]))
        self.assertIn("WRITE THE LETTER", done["page"])
        self.go("finish", cid)
        role = self.of("p-nora", job)
        self.assertEqual((role["fit"]["score"], len(role["eval"]["rows"]), role["eval"]["gaps"]), (88, 3, ["Paid search"]))     # and the team sees why

    def test_two_roles_at_one_employer(self):
        """two roles at one employer are two adverts and two judgements. One is left out: the team sees why, and no other computer reads it again"""
        cid, = self.customers("p-nora", settings={"schedule.max_per_run": 2, "gh.letter": "asked"})
        self.board[:] = [self.advert("Acme Foods"), self.advert("Acme Foods", title="Email Content Marketing Officer", url="https://job-boards.greenhouse.io/acme-foods/jobs/2")]
        self.go("start")
        page = self.cv(cid, self.go("next", cid))
        self.assertIn("--- THE ADVERT", page["page"])
        self.assertLess(len(page["page"]), 3500)                 # the facts and the rules stand above
        job = page["roles"][0]["id"]
        self.write(cid, job, "SCORE: 2.5/5\nVERDICT: skip\nWhy: They want ten years of paid search.")
        self.assertIn("Left out", self.go("fit", cid, job)["said"][0])
        for field in ("jd_file", "eval_file"):
            self.assertEqual(len({d[field] for d in self.folder(cid).values() if d["company"] == "Acme Foods"}), 2, field)
        self.go("finish", cid, "--cloud")
        role = next(m for m in self.there("p-nora")["matches"] if m["url"].endswith("jobs/2"))
        self.assertIn("ten years of paid search", role["closedReason"])
        self.assertEqual(len(self.there("p-nora")["cvs"]), 1)
        self.tool("roster", "--save")                            # another computer, or the next hour in the cloud
        for path in (base.DEMO / "profile").iterdir():
            (self.home / "clients" / cid / "profile" / path.name).write_bytes(base.theirs(path.read_bytes(), "p-nora"))
        self.go("start", code=run.NOTHING)
        self.assertEqual({d["status"] for d in self.folder(cid).values()}, {"closed", "tailored"})

    def test_two_computers(self):
        """two computers with one key: the later start has the customer, and the other one stops without a word to the team and takes nothing away"""
        cid, = self.customers("p-nora")
        one = self.go("start")["plan"][0]["run"]
        first = gh.run_now(self.store, cid)
        gh.set_run(self.store, cid, None)                        # the other computer knows nothing of it
        run.batch.finish(self.store, one, cid, None, "given back")
        time.sleep(1.1)                                          # of two starts in one second the first one keeps the customer
        self.go("start")
        gh.set_run(self.store, cid, lambda now: (now.clear(), now.update(first)))
        self.a_minute()
        self.assertEqual(self.go("next", cid, code=1)["stop"], "another run works for them")
        self.go("finish", cid)
        self.assertEqual(([x["who"] for x in self.op("state")["leases"]], self.there("p-nora")["runs"], [x["state"] for x in self.there("p-nora")["working"]]),
                         (["p-nora"] * 2, [], ["stopped", "working"]))

    def test_order_paused(self):
        """the team asks for a better CV and pauses when it is ready: the order says so, and the CV goes out when the team starts them again"""
        cid, = self.customers("p-nora")
        self.board[:] = self.board[:1]
        self.go("start")
        self.cv(cid, self.go("next", cid))
        self.go("finish", cid)
        self.op("order", customers=["p-nora"], kind="cv", matchId=self.there("p-nora")["matches"][0]["id"], note="Shorter")
        page = self.go("start") and self.go("next", cid)
        self.assertIn("\"Shorter\"", page["page"])
        self.write(cid, page["roles"][0]["id"], "# CV again", "cv")
        self.go("check", cid, page["roles"][0]["id"])
        self.op("desk", id="p-nora", on=False)
        self.go("finish", cid)
        self.assertIn("is ready and goes out with a later run: the team has paused", self.op("state")["orders"][0]["message"])
        self.go("start", code=run.NOTHING)
        self.assertEqual(len(self.there("p-nora")["cvs"]), 1)
        self.op("desk", id="p-nora", on=True)
        self.go("start", code=run.NOTHING)                       # nothing else to do, and still the CV goes out
        self.assertEqual(len(self.there("p-nora")["cvs"]), 2)

    def test_whole_adverts_only(self):
        """no CV from half an advert, a log-in page or the advert of another job: the role waits for a person with the sentence why, nothing is written, and
        the text of a whole one, however long, goes to the team once"""
        cid, = self.customers("p-nora", settings={"schedule.max_per_run": 10})
        long = hours.AD + "\n" + "We are what we are and you are who you are. " * 500 + "\nThis is the last line of the advert."
        self.assertGreater(len(long), 20000)
        pages = {"half": hours.AD + "\nWe also expect that you ... Read more", "log-in": None, "other": "Warehouse Operative\n\n" + "You load the vans and check the stock at night. " * 60,
                 "tiny": "Digital Marketing Executive. " + "Apply today or tomorrow. " * 11, "huge": hours.AD + "One more line about another job. " * 2000, "whole": long}
        self.board[:] = [self.advert(f"{name.title()} Foods", url=f"https://careers.{name}.example/jobs/1", text="") for name in pages]
        fake, sent = run.tool, []

        def tool(c, name, *words, **how):
            if words[0] == "jd":
                page = pages[words[1].split(".")[1]]
                if page is None:
                    return 1, json.dumps({"ok": False, "wall": "Sign in to continue", "error": "Could not fetch the JD."})
                file = self.home / "clients" / c / "tmp" / "page.txt"
                file.parent.mkdir(exist_ok=True)
                file.write_text(page, encoding="utf-8")
                return fake(c, name, *words, "--from-file", str(file), "--whole", **how)
            return fake(c, name, *words, **how)
        with unittest.mock.patch.object(run, "tool", tool):
            self.go("start")
            page = self.go("next", cid)
            left = {d["company"].split()[0].lower(): d for d in self.folder(cid).values()}
            self.assertEqual([k for k, d in left.items() if not d.get("handoff")], ["whole"], left)
            self.assertIn("the last line of the advert", page["page"])
            for name, words in (("half", "only the first part"), ("log-in", 'it says "Sign in to continue"'), ("other", "advert of another job"), ("tiny", "only 49 words"), ("huge", "more than this one advert")):
                self.assertRegex(left[name]["handoff"], rf"^unreadable: .*{words}")
                self.assertFalse(left[name].get("jd_file"), name)
            self.cv(cid, page)
            real = gh.Link.call

            def call(link, method, path, *a, **how):
                if path.endswith("/advert"):                     # the website that is live today does not have this place yet
                    sent.append((method, path, how["data"].decode(), how["headers"]["X-Candidate-Id"]))
                    if len(sent) == 1:
                        raise gh.LinkError("gone for a moment", 500)
                    raise gh.LinkError("Not found", 404)
                return real(link, method, path, *a, **how)
            with unittest.mock.patch.object(gh.Link, "call", call):
                self.go("finish", cid, code=1)
                self.assertEqual((len(sent), len(self.there("p-nora")["cvs"])), (1, 1))            # the CV is there, and only the text waits
                self.go("start", code=run.NOTHING)
                self.go("start", code=run.NOTHING)
        there = self.there("p-nora")["matches"]
        self.assertEqual((len(sent), len(self.there("p-nora")["cvs"])), (2, 1))
        self.assertIn("the last line of the advert", sent[1][2])
        self.assertEqual(sent[1][:2], ("PUT", f"/api/agent/roles/{next(m['id'] for m in there if 'whole' in m['url'])}/advert"))
        queue = self.op("state")["queue"]
        rows = {m["url"].split(".")[1]: queue[m["id"]] for m in there}
        self.assertEqual(([rows[k]["reason"] for k in ("half", "log-in", "other", "tiny", "huge", "whole")], rows["whole"]["note"]), (["unreadable"] * 5 + [None], None))
        self.assertEqual(rows["half"]["note"], "The page shows only the first part of the advert. Open it in a browser")

    def test_unread_on_the_list(self):
        """a role that the team has on its list already, and its page asks for a log-in: they hear why, once"""
        cid, = self.customers("p-nora", settings={"gh.jobs": "add"})
        self.board[:] = []
        self.found(hours.FOUND)
        fake = run.tool

        def tool(c, name, *words, **how):
            return (1, json.dumps({"ok": False, "wall": "Sign in to continue"})) if words[0] == "jd" else fake(c, name, *words, **how)
        with unittest.mock.patch.object(run, "tool", tool):
            self.go("start")
            self.assertEqual(self.go("next", cid)["roles"], [])
            sent = {(x["kind"], x["state"]) for x in self.go("finish", cid)["clients"][0]["sent"]}
        row, = self.op("state")["queue"].values()
        self.assertEqual((sent, row["state"], row["reason"], row["note"]), ({("match", "duplicate")}, "ready-to-decide", "unreadable",
                                                                          'The page is not the advert, it says "Sign in to continue". Open it in a browser'))
        self.assertEqual(self.push(cid)[0], {})

    def test_pasted_advert(self):
        """the page lets no program read it, and a person pastes the advert: the CV is written from that text, on this computer and on one that keeps nothing,
        and the page is not asked for it any more"""
        cid, = self.customers("p-nora")
        self.board[:] = [self.advert("Wall Foods", url="https://careers.wall.example/jobs/1", text="")]
        fake, read = run.tool, []

        def tool(c, name, *words, **how):
            if words[0] == "jd" and "--from-file" not in words:
                read.append(words[1])
                return 1, json.dumps({"ok": False, "wall": "Sign in to continue"})
            return fake(c, name, *words, **how)
        with unittest.mock.patch.object(run, "tool", tool):
            self.go("start")
            self.assertEqual(self.go("next", cid)["roles"], [])
            self.go("finish", cid)
            match = next(m["id"] for m in self.there("p-nora")["matches"] if "wall" in m["url"])
            self.assertEqual((len(read), self.op("state")["queue"][match]["reason"]), (1, "unreadable"))
            self.op("paste", match=match, text=hours.AD + "\nThis line stands only in what the person pasted.")
            self.assertEqual((self.op("state")["queue"][match]["reason"], self.op("state")["queue"][match]["note"]), (None, None))
            self.op("order", customers=["p-nora"], kind="cv", matchId=match)
            self.go("start", "--customers", "1")
            page = self.go("next", cid)
            self.assertIn("This line stands only in what the person pasted.", page["page"])
            self.assertNotIn("handoff", {k for k, v in next(d for d in self.folder(cid).values() if d["company"] == "Wall Foods").items() if v})
            self.assertEqual(len(read), 1, "the page is not asked again")
            self.go("finish", cid, "--failed", "Stopped by the test", "--cloud")
            self.assertEqual(self.op("state")["orders"][-1]["state"], "failed")

            self.op("order", customers=["p-nora"], kind="cv", matchId=match)       # nothing of the customer is left on this computer
            self.go("start", "--customers", "1")
            self.assertIn("This line stands only in what the person pasted.", self.go("next", cid)["page"])
            self.assertEqual(len(read), 1)

    def test_network_away(self):
        """the network is away for two starts: nothing new begins before the last run has arrived"""
        cid, = self.customers("p-nora")
        self.board[:] = self.board[:1]
        self.go("start")
        self.op("fault", path="/api/agent/runs", status=500, times=20)
        self.go("finish", cid, code=1)
        self.another_hour()
        self.assertIn("not at GradHarbour yet", self.go("start", code=run.NOTHING)["not_now"][0]["why"])
        self.assertEqual(self.store.leases(), [])


if __name__ == "__main__":
    base.main()
