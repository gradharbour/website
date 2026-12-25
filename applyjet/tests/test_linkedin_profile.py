"""The LinkedIn profile check in 12 parts (gradharbour/linkedin_profile.py). Made-up people and companies, no network, no server.

  python tests/test_linkedin_profile.py

The numbers of the points come from the older toolkit (apply-desk/tests/test_applydesk.py and test_linkedin_drafts.py): the same profile still gets the same
score. The way to GradHarbour is in tests/test_gradharbour_run.py.
"""
import contextlib
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest
import unittest.mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "gradharbour")]
_HOME = tempfile.mkdtemp(prefix="aj-linkedin-")
os.environ.update(APPLYJET_CLIENTS=os.path.join(_HOME, "clients"), APPLYJET_DB=os.path.join(_HOME, "applyjet.db"))
os.environ.pop("APPLYJET_CLIENT", None)
import linkedin_profile as li  # noqa: E402
import ws  # noqa: E402

ME = "test-person"
FACTS = """# Candidate facts: Test Person

## Experience

### Recruiting Coordinator | Harbour Ltd, Dublin | Jan 2024 - Present
- Scheduled 40 interviews a week for hiring managers across 12 open roles.
- Interview scheduling and candidate records.
- Cut time-to-hire by 30% (not confirmed yet)

### HR Assistant | Example Team, Dublin | Jan 2023 - Dec 2023
- Prepared onboarding checklists for 25 new starters.

### Shop Assistant | Corner Shop, Cork | 2010 - 2014
- Served customers and ran the till.

## Tools really used

Interview scheduling, Excel, candidate records
**Not used** (never claim): Kubernetes

## Open questions

- Managed a team of 9 recruiters at Invented Corp?
"""
SEEN = dict(date="2026-12-06", banner_custom="yes", banner_positioning="yes", banner_contact="no", photo="yes", photo_recent="yes", photo_face="no", featured="2",
            top_skills="Interview scheduling; Excel; Cooking", top_skills_endorsed="3", recommendations="3", last_activity="2026-11-20", custom_url="yes",
            contact_link="no", same_handle="yes")
HEAD = "Recruiting coordinator for busy hiring teams | Scheduled 40 interviews a week across 12 open roles, with reminders and reschedules handled"
ABOUT = ("Interviews slip and you lose good candidates. You pick the panel and the times; I book it and keep everyone posted.\n\n"
         "At Harbour Ltd I scheduled 40 interviews a week across 12 open roles and kept every candidate record current. "
         "Before that I prepared onboarding checklists for 25 new starters at Example Team.\n\n"
         "If your team needs interviews booked and candidates looked after, message me here.")
SCOPE = "Interview scheduling for 12 open roles."


class Profile(unittest.TestCase):
    def setUp(self):
        folder = pathlib.Path(_HOME) / "clients" / ME
        for name, text in (("profile/facts.md", FACTS), ("data/settings/gradharbour.json", json.dumps({"rev": "1", "settings": {}})), ("client.json", json.dumps({"id": ME, "name": "Test Person"})),
                           ("profile/candidate.json", json.dumps({"name": "Test Person", "targets": {"roles": ["People Operations Coordinator", "Recruiting Coordinator"]}}))):
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text, encoding="utf-8")
        for name in ("sent.json", "draft.md", "report.md", "before.md", "after.md"):
            (folder / "linkedin" / name).unlink(missing_ok=True)
        self.folder = folder
        use = ws.acting(ME)
        use.__enter__()
        self.addCleanup(use.__exit__, None, None, None)
        self.who = li.about_them()
        self.wrote("before", headline="Recruiting Coordinator", about="", scope="")
        self.wrote("after")

    def wrote(self, which, facts=None, headline=HEAD, about=ABOUT, scope=SCOPE, more="", change=lambda t: t):
        text = (f"# LinkedIn profile: Test Person ({which})\n<!-- help: date: and featured: inside a comment do not count -->\n" + "".join(f"{k}: {v}\n" for k, v in {**SEEN, **(facts or {})}.items() if v is not None)
                + f"\n## Headline\n{headline}\n\n## About\n{about}\n\n## Current role\nRecruiting Coordinator | Harbour Ltd | Jan 2024 - present\n" + (scope + "\n" if scope else "")
                + "- Scheduled 40 interviews a week for hiring managers.\n- Kept candidate records current for 12 open roles.\n\n"
                "## Experience\n### HR Assistant | Example Team | 2023 - 2023\n- Prepared onboarding checklists for 25 new starters.\n- Interview scheduling and candidate records.\n"
                "### Shop Assistant | Corner Shop | 2010 - 2014\n- Served customers.\n- Ran the till.\n" + more)
        path = self.folder / "linkedin" / (which + ".md")
        path.parent.mkdir(exist_ok=True)
        path.write_text(change(text), encoding="utf-8")
        return str(path)

    def points(self, **new):
        return li.score(li.read(self.wrote("after", **new)), self.who)

    def why(self, **new):
        return li.problems(li.read(str(self.folder / "linkedin" / "before.md")), li.read(self.wrote("after", **new)), self.who)

    def run_it(self, *args, code=0, sent=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), unittest.mock.patch.object(li.gh, "main", lambda words: sent.append(words) or 0 if sent is not None else self.fail("something was sent")):
            self.assertEqual(li.main([*args, "--client", ME]), code, out.getvalue())
        return out.getvalue()

    def test_points(self):
        """12 parts, 100 points, by fixed rules"""
        after = self.points()
        self.assertEqual({k: v[0] for k, v in after.items()}, {"headline": 12, "about_open": 10, "about_body": 10, "featured": 5, "banner": 4, "photo": 4, "current_role": 10,
                                                               "experience_depth": 4, "skills": 5, "recommendations": 8, "activity": 5, "contact": 4})
        self.assertEqual((li.total(after), sum(m for _, _, m in li.PARTS), len(li.PARTS)), (81, 100, 12))
        self.assertIn("Shop Assistant", after["experience_depth"][1][0])
        self.assertIn("Cooking", " ".join(after["skills"][1]))
        before = li.score(li.read(str(self.folder / "linkedin" / "before.md")), self.who)
        self.assertEqual((before["headline"], before["about_open"][0], before["current_role"][0], li.total(before)), ((0, ["the headline is only the job title"]), 0, 8, 47))

    def test_each_part(self):
        self.assertEqual(self.points(headline="Recruiting coordinator for hiring teams")["headline"][0], 4)          # short, and no number
        self.assertTrue(self.points(headline="x" * 221 + " 4 for")["headline"][1][0].endswith("LinkedIn takes 220"))
        self.assertEqual(self.points(headline="People Operations Coordinator | Interview scheduling and onboarding | 40 interviews a week")["headline"][0], 10)
        self.assertIn("which role it is about", self.points(headline="Hard worker | Interview scheduling and onboarding | 40 interviews a week, every week")["headline"][1][-1])
        self.assertEqual(self.points(about="Test Person is passionate about hiring. " * 9)["about_open"], (0, [
            "begins with the customer's own name or life story", "worn words in the first lines: passionate", "the first lines do not speak to the reader (no \"you\")"]))
        self.assertEqual(self.points(scope="Responsible for interview scheduling.")["current_role"], (8, ["duties, not results: responsible for"]))
        for facts, part, n in (({"banner_custom": "no"}, "banner", 0), ({"photo": "no"}, "photo", 0), ({"last_activity": "none"}, "activity", 0),
                               ({"last_activity": "2026-11-29"}, "activity", 10), ({"last_activity": "2026-10-01"}, "activity", 0), ({"featured": "0"}, "featured", 0)):
            self.assertEqual(self.points(facts=facts)[part][0], n, facts)

    def test_bad_file(self):
        """a file that is not filled in right gets no points, and says what is wrong"""
        for facts, said in (({"date": None}, "date: the day the profile was read"), ({"colour": "blue"}, "unknown name colour"), ({"photo": "maybe"}, "photo: write yes or no"),
                            ({"featured": "three"}, "featured: a whole number"), ({"featured": "51"}, "featured: a whole number"), ({"top_skills": "a; b; c; d"}, "only the first three"),
                            ({"top_skills": "a; b"}, "more than the skills in top_skills"), ({"last_activity": "2026-12-07"}, "after the day the profile was read")):
            with self.subTest(facts), self.assertRaisesRegex(li.Wrong, said):
                li.read(self.wrote("after", facts=facts))
        for change, said in ((lambda t: t + "\n## Skills\nExcel\n", "unknown section ## Skills"), (lambda t: t.replace("Recruiting Coordinator | Harbour Ltd | Jan 2024 - present", "Recruiting Coordinator"), "Title . Company . dates"),
                             (lambda t: t.replace("### HR Assistant", "Some words first\n### HR Assistant"), "before the first"), (lambda t: t.replace("featured: 2", "featured 2"), "featured 2")):
            with self.subTest(said), self.assertRaisesRegex(li.Wrong, said):
                li.read(self.wrote("after", change=change))

    def test_true(self):
        """a profile is delivered only with what the confirmed facts say"""
        self.assertEqual(self.why(), [])
        for new, said in (({"headline": HEAD.replace("40 interviews", "30% faster hiring and 40 interviews")}, "not in the confirmed facts: 30%"),
                          ({"headline": HEAD.replace("40 interviews", "55 interviews")}, "not in the confirmed facts: 55"),
                          ({"about": ABOUT.replace("Before that", "I run Kubernetes. Before that")}, "not in the confirmed facts: Kubernetes"),
                          ({"about": ABOUT.replace("Before that", "Before that \u2014 briefly \u2014")}, "em dash"),
                          ({"about": ABOUT.replace("Before that", "I hold Stamp 1G. Before that")}, "take out visa or work permission"),
                          ({"about": ABOUT.replace("Before that I prepared", "Before that I leveraged")}, "leverag"),
                          ({"headline": "x" * 221 + " for 40 interviews"}, "the headline is 239 characters"),
                          ({"about": ABOUT + " more" * 500}, "About is "),
                          ({"facts": {"featured": "0"}}, "the score is 76, and 80 is the lowest"),
                          ({"facts": {"date": "2026-12-01"}}, "after.md was read before before.md"),
                          ({"change": lambda t: t.replace("### HR Assistant", "### HR Manager")}, "not an official title: HR Manager"),
                          ({"change": lambda t: t.replace("| 2023 - 2023", "| Jun 2022 - Dec 2023")}, "start date at Example Team, Dublin")):
            with self.subTest(said):
                self.assertIn(said, " / ".join(self.why(**new)))
        before = li.read(self.wrote("before"))
        self.assertEqual(li.problems(before, before, self.who), ["the score is 81 and was 81 before"])
        (self.folder / "profile" / "facts.md").write_text("# Candidate facts\n\n## Experience\n", encoding="utf-8")
        self.who = li.about_them()
        self.assertIn("not in the confirmed facts: 40, 12, 25", " ".join(self.why()))

    def test_agree(self):
        """the same titles, employers and dates as in the facts"""
        self.assertIn("say the same", self.run_it("agree"))
        self.wrote("after", change=lambda t: t.replace("Recruiting Coordinator | Harbour Ltd | Jan 2024 - present", "Senior Recruiter | Harbour Ltd | Jan 2024 - Mar 2026").replace("Example Team", "Other Place"))
        said = self.run_it("agree", code=1)
        for x in ("title at Harbour Ltd, Dublin: Recruiting Coordinator in the facts, Senior Recruiter on LinkedIn", "end date at Harbour Ltd", "HR Assistant at Example Team, Dublin is in the facts and not on LinkedIn"):
            self.assertIn(x, said)

    def test_draft(self):
        """a first text from the confirmed facts, word for word; nothing is posted or sent"""
        self.assertIn("Nothing was posted", self.run_it("draft"))
        text = (self.folder / "linkedin" / "draft.md").read_text(encoding="utf-8")
        d = li.draft(self.who)
        self.assertIn("40 interviews a week", d["headline"])
        self.assertTrue(0 < len(d["headline"]) <= li.HEADLINE and len(d["about"]) <= li.ABOUT and len(d["banner"]) <= 120, d)
        self.assertEqual(sorted(d["skills"]), ["Excel", "Interview scheduling", "candidate records"])
        for bad in ("30%", "Invented Corp", "9 recruiters", "Kubernetes", "Stamp", "@", "+353"):
            self.assertNotIn(bad, text)
        (self.folder / "profile" / "facts.md").write_text("# Candidate facts\n", encoding="utf-8")
        with self.assertRaisesRegex(li.Wrong, "no job with a title"):
            self.run_it("draft")

    def test_steps(self):
        """what goes to GradHarbour: the two scores and the 12 parts, and only from a profile that is right"""
        sent = []
        self.assertIn("Before: 47 of 100", self.run_it("start", "--send", sent=sent))
        self.assertEqual(sent.pop(), ["deliver", ME, "linkedin", "--status", "in_progress", "--before", "47", "--detail", "linkedin/parts.json", "--send"])
        self.wrote("after", headline="x" * 230)
        self.assertIn("Not delivered. Put right:", self.run_it("deliver", "--send", code=1))
        self.wrote("after")
        self.run_it("deliver", "--note", " Your new page is live. ", "--send", sent=sent)
        self.assertEqual(sent.pop(), ["deliver", ME, "linkedin", "--status", "delivered", "--before", "47", "--detail", "linkedin/parts.json", "--score", "81", "--note", "Your new page is live.", "--send"])
        rows = json.loads((self.folder / "linkedin" / "parts.json").read_text(encoding="utf-8"))["parts"]
        self.assertEqual((len(rows), rows[0]), (12, {"id": "headline", "label": "Headline", "max": 12, "before": 0, "after": 12}))
        with self.assertRaisesRegex(li.Wrong, "delivered already"):
            self.run_it("start")

    def test_new_and_report(self):
        (self.folder / "linkedin" / "after.md").unlink()
        self.run_it("report")
        self.assertIn("after.md is not there yet", (self.folder / "linkedin" / "report.md").read_text(encoding="utf-8"))
        said = self.run_it("new")
        self.assertIn("before.md is there already", said)
        with self.assertRaisesRegex(li.Wrong, "date: the day"):                 # the empty form counts as not filled in
            li.read(str(self.folder / "linkedin" / "after.md"))
        self.wrote("after")
        self.run_it("report")
        text = (self.folder / "linkedin" / "report.md").read_text(encoding="utf-8")
        self.assertIn("Before (2026-12-06): 47 of 100. After (2026-12-06): 81 of 100.", text)
        self.assertIn("| Headline | 12 | 0 | 12 | - |", text)
        self.assertIn("Yes.", text)

    def test_no_access(self):
        """the file has no way into LinkedIn: it opens no address, and says that nobody signs in"""
        source = (ROOT / "gradharbour" / "linkedin_profile.py").read_text(encoding="utf-8")
        for word in ("requests", "urllib", "selenium", "playwright", "password"):
            self.assertNotIn(word, source)
        self.assertIn("Nobody signs in to a customer's LinkedIn", source)


if __name__ == "__main__":
    unittest.main()
