"""Rules that the older toolkit of GradHarbour proved with its tests and that nothing else here proved yet: titles that mean the same, languages,
sponsorship, places in Ireland, the day a job was posted, and what is proof. And the pages in gradharbour/rules/ say what the tools do.

  python tests/test_carried_over.py [-v]

No network. The customers and employers are made up.
"""
import json
import os
import re
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fakes import ROOT  # noqa: E402  private folders, before a tool is loaded
sys.path.append(os.path.join(ROOT, "gradharbour"))
import ats_boards  # noqa: E402
import gradharbour as gh  # noqa: E402
import run_schedule  # noqa: E402
import humanize_check  # noqa: E402
import same_words  # noqa: E402
import truth  # noqa: E402
import world  # noqa: E402

SDR = "Sales Development Representative"


def person(**more):
    return world.person({"home": "Dublin, Ireland", "places": ["Ireland"], "way": "any", "languages": ["English"],
                         "rights": [{"cc": "IE", "may": True, "sponsor": True}], **more})


def fits(text, title=SDR, location="Dublin, Ireland", **more):
    return world.fits({"title": title, "location": location, "text": text}, person(**more))


class Search(unittest.TestCase):
    def test_titles_that_mean_the_same(self):
        for role, title in ((SDR, "SDR - EMEA"), ("SDR", SDR), (SDR, "Business Development Representative"), ("BDR", "Sales Development Rep, Dublin"),
                            ("Account Executive", "AE, Mid-Market"), ("Customer Success Manager", "CSM (French speaking)"),
                            ("Software Engineer", "Software Developer"), ("Software Developer", "Backend Engineer, Software"),
                            ("Data Analyst", "Analyst, Data & Insights"), ("Marketing Executive", "Digital Marketing Exec"),
                            ("SDR / Account Executive", "AE, Mid-Market"), ("Customer Service Representative", "Customer Experience Agent"),
                            ("Customer Service Advisor", "Customer Support Executive"), ("Healthcare Assistant", "Health Care Assistant - Nights"), ("Healthcare Assistant", "HCA"),
                            ("Staff Nurse", "Registered General Nurse"), ("Staff Nurse", "RGN - Theatre"), ("Warehouse Operative", "Warehouse Associate"), ("Recruiter", "Talent Acquisition Specialist"),
                            ("HR Administrator", "Human Resources Coordinator"), ("Accounts Assistant", "Accounts Clerk"), ("Digital Marketing Executive", "Digital Marketing Specialist"),
                            ("Frontend Engineer", "Front-End Developer"), ("Office Administrator", "Administrative Assistant"), ("QA Engineer", "Software Tester"), ("QA Engineer", "SDET II"),
                            ("QA Engineer", "Quality Assurance Engineer"), ("Sales Executive", "Sales Rep, Cork"), ("BI Analyst", "Business Intelligence Analyst")):
            self.assertTrue(run_schedule.family_ok(title, [role]), (role, title))

    def test_titles_of_other_jobs(self):
        for role, title in (("SDR", "Business Development Manager"), ("Account Executive", "Accounts Payable Clerk"), ("Data Analyst", SDR),
                            ("Software Engineer", "Sales Engineer"), ("Marketing Executive", "Account Executive"), ("Healthcare Assistant", "Animal Care Assistant"),
                            ("Healthcare Assistant", "Social Care Worker"), ("Healthcare Assistant", "Customer Care Assistant"), ("Staff Nurse", "Veterinary Nurse"), ("Recruiter", "Recruitment Consultant"),
                            ("Customer Service Representative", "Customer Support Engineer"), ("Warehouse Operative", "Warehouse Manager"), ("HR Administrator", "HR Business Partner"),
                            ("Marketing Executive", "Marketing Manager"), ("QA Engineer", "QA Analyst"), ("Accounts Assistant", "Accountant"), ("Sales Executive", "Sales Manager")):
            self.assertFalse(run_schedule.family_ok(title, [role]), (role, title))

    def test_a_place_in_ireland(self):
        for place in ("Dublin", "Dublin 2", "Cork", "Galway, County Galway", "Limerick"):
            self.assertTrue(fits("You sell software to shops.", location=place)["ok"], place)
        self.assertFalse(fits("You sell software to shops.", location="London, UK")["ok"])

    def test_no_employer_is_lost(self):
        """The Irish employers whose own boards the older toolkit read."""
        boards = ats_boards.boards()
        self.assertLessEqual({"intercom", "stripe", "toast", "mongodb"}, set(boards["greenhouse"]))
        self.assertIn("wayflyer", boards["ashby"])

    def test_the_day_it_was_posted(self):
        """Greenhouse changes updated_at with every edit of an advert, so an old job looked new. Not known is better than wrong."""
        jobs = {"jobs": [{"title": "SDR", "absolute_url": "https://boards.greenhouse.io/acme/jobs/1", "updated_at": "2026-12-15T10:00:00Z", "first_published": "2026-09-01T10:00:00Z"},
                         {"title": "BDR", "absolute_url": "https://boards.greenhouse.io/acme/jobs/2", "updated_at": "2026-12-15T10:00:00Z"}]}
        with mock.patch.object(ats_boards.board_readers, "web", lambda: mock.Mock(get=lambda *a, **k: mock.Mock(json=lambda: jobs))):
            self.assertEqual([j["posted"] for j in ats_boards.greenhouse("acme", "Acme")], ["2026-09-01", ""])


class Permission(unittest.TestCase):
    NO = ("We cannot offer visa sponsorship for this role.", "We can't offer sponsorship.", "The company will not sponsor visas.",
          "We are unable to sponsor work permits.", "We do not provide visa sponsorship.", "This role does not offer sponsorship.",
          "We are not in a position to offer sponsorship.", "Sponsorship is not available for this position.", "No visa sponsorship.",
          "Candidates must have the right to work in Ireland without sponsorship.", "We won't be able to sponsor a visa.",
          "We won’t be able to sponsor a visa.", "Unfortunately we are not able to provide employment permit sponsorship.",
          "Visa sponsorship is not offered.", "We cannot sponsor.", "We don't sponsor work visas.")
    YES = ("We offer visa sponsorship.", "Sponsorship is available for the right candidate.", "We can sponsor a Critical Skills permit.",
           "We are happy to sponsor visas.")

    def test_no_sponsor(self):
        for text in self.NO:
            self.assertEqual(world.sponsor_words(text, "IE")["offer"], "no", text)
        for text in self.YES:
            self.assertNotEqual(world.sponsor_words(text, "IE")["offer"], "no", text)

    def test_who_needs_one(self):
        """An employer without a sponsor: marked for a customer who needs one later, left out for one who may not work here now."""
        text = "You sell software to shops. We do not provide visa sponsorship."
        self.assertIn("no sponsor offered", fits(text)["marks"])
        now = fits(text, rights=[{"cc": "IE", "may": False, "sponsor": True}])
        self.assertEqual((now["ok"], gh.why_out(now["why"])), (False, "right-to-work"))
        self.assertNotIn("no sponsor offered", fits(text, rights=[{"cc": "IE", "may": True, "sponsor": False}])["marks"])


    def test_what_the_customer_said(self):
        """The right to work of the form decides, as in the older toolkit: who needs a sponsor gets no role without one."""
        none, eu, four = "You sell software. We do not provide visa sponsorship.", "You sell software. EU citizens only.", "You sell software. Stamp 4 only."
        ok = lambda text, **form: fits(text, rights=gh.rights({"country": "IE", "authorised": "yes", **form}))
        for form, said in (({"visaType": "stamp-1g", "sponsorship": "needs"}, (False, False, False)),
                           ({"visaType": "stamp-1g", "sponsorship": "no"}, (True, False, False)),
                           ({"visaType": "stamp-4", "sponsorship": "no"}, (True, True, True)),
                           ({"visaType": "eu-eea-uk", "sponsorship": "no"}, (True, True, True)),
                           ({"visaType": "citizen", "sponsorship": "no"}, (True, True, True)),
                           ({"sponsorship": "no"}, (True, False, False))):
            got = [ok(text, **form) for text in (none, eu, four)]
            self.assertEqual(tuple(x["ok"] for x in got), said, form)
            self.assertEqual({gh.why_out(x["why"]) for x in got if not x["ok"]} - {"right-to-work"}, set(), form)
        self.assertTrue(ok("You sell software to shops.", visaType="stamp-1g", sponsorship="needs")["ok"])       # it says nothing about it
        self.assertFalse(ok(none, authorised="no", sponsorship="needs")["ok"])
        self.assertEqual(gh.rights({"visaType": "stamp-4"}), None)                                               # nothing said, nothing noted
        self.assertEqual(gh.permission({"visaType": "citizen"}, {}), "Citizen or permanent resident where they want to work")
        self.assertNotIn("citizen", json.dumps(gh.rights({"authorised": "yes", "visaType": "citizen"})))         # the form also means a permanent resident


class Languages(unittest.TestCase):
    def test_an_advert_that_needs_one(self):
        for text, name in (("Fluent German is required for this role.", "German"), ("A fluent Irish speaker is required.", "Irish")):
            got = fits(text)
            self.assertEqual((got["ok"], gh.why_out(got["why"])), (False, "language"), text)
            self.assertTrue(fits(text, languages=["English", name])["ok"], text)

    def test_the_irish_market_is_no_language(self):
        for text in ("You will grow our Irish market. Irish Life is our partner.", "Strong knowledge of the Irish market."):
            self.assertTrue(fits(text)["ok"], text)
        self.assertTrue(fits("You sell software to shops.", title="Irish Life " + SDR)["ok"])

    def test_all_are_known(self):
        for name in "Romanian Ukrainian Slovak Bulgarian Croatian Serbian Slovenian Lithuanian Latvian Estonian Irish".split():
            self.assertEqual(world.language(name), name)

    def test_what_the_customer_says(self):
        for text, name in (("Fluent in French and keen on customer calls", "French"), ("Languages: English, German (B2)", "German"), ("Spanish: native", "Spanish"),
                           ("Italian: conversational", "Italian"), ("Fluent German and English", "German"), ("I speak Dutch", "Dutch"),
                           ("Bilingual in English and Polish", "Polish"), ("Spanish (native)", "Spanish"), ("Languages: English, Irish (fluent)", "Irish"),
                           ("## Languages\nEnglish, Portuguese", "Portuguese"), ("- Languages: English (native), German (C1)", "German")):
            self.assertEqual(same_words.languages_in(text) - {"English"}, {name}, text)

    def test_nouns_are_no_languages(self):
        for text in ("Supported Spanish speakers in our EMEA helpdesk", "Sold to German speakers across DACH", "Proficient in Excel and Italian cuisine",
                     "Fluent English and Irish Gaelic games coach", "Fluent in English and keen on Spanish culture", "Worked with French partners and Dutch customers",
                     "Native English speaker coaching Polish colleagues", "Loves Japanese food and speaks to customers daily", "Spanish, advanced Excel",
                     "Italian - professional cooking classes", "Italian (cuisine)", "Managed Irish Life accounts in the Irish market",
                     "Fluent in\nSpanish customers", "Fluent in English\nFrench Open fan"):
            self.assertEqual(same_words.languages_in(text) - {"English"}, set(), text)

    def test_a_few_words_are_not_enough_for_a_job(self):
        self.assertEqual(same_words.languages_in("Languages: English, French (basic), Italian (A1), German (B2)"), {"English", "German"})

    def test_the_plan(self):
        """The form counts first. Confirmed facts and what they wrote on the form add to it, never a draft that nobody confirmed."""
        form = {"languages": [{"language": "English", "level": "native"}], "currentTitle": "Fluent in Spanish"}
        ctx = {"person": {}, "form": form, "facts": {"state": "confirmed", "text": "- Languages: English, German (B2)"}}
        self.assertEqual(gh.plan_there(ctx)["languages"], ["English", "German", "Spanish"])
        self.assertEqual(gh.plan_there({**ctx, "facts": {**ctx["facts"], "state": "draft"}})["languages"], ["English", "Spanish"])
        self.assertEqual(gh.plan_there({**ctx, "form": {}})["languages"], ["English", "German"])
        self.assertNotIn("languages", gh.plan_there({**ctx, "form": {}, "facts": {"state": "confirmed", "text": "- Languages: English"}}))     # nothing new said


class Proof(unittest.TestCase):
    def test_a_search_word_is_no_skill(self):
        """What they want to be found by is a wish. Only what they say they can do goes into the draft of their facts."""
        ctx = {"person": {"name": "Nora Byrne", "email": "nora@example.com"}, "form": {"skills": "Salesforce, Excel"}, "preferences": {"keywords": "outbound"}}
        draft = gh.facts_draft(ctx)
        self.assertIn("Skills they named: Salesforce, Excel", draft)
        self.assertNotIn("outbound", draft)
        self.assertEqual(gh.looking_for(ctx)["keywords"], ["outbound"])


class Rules(unittest.TestCase):
    """The pages for people say what the tools do: gradharbour/rules/."""
    PAGES = {}

    @classmethod
    def setUpClass(cls):
        for name in ("CV-RULES", "PLAYBOOK", "COMPANY", "RUN"):
            with open(os.path.join(ROOT, "gradharbour", "rules", name + ".md"), encoding="utf-8") as f:
                cls.PAGES[name] = f.read()

    def test_the_commands_are_there(self):
        for name, text in self.PAGES.items():
            for path in re.findall(r"`python (\S+\.py)", text) + re.findall(r"`((?:tools|gradharbour|docs|profile\.template)/[\w./]+\.\w+)", text):
                self.assertTrue(os.path.isfile(os.path.join(ROOT, path)), (name, path))

    def test_no_command_of_the_older_toolkit(self):
        for name, text in self.PAGES.items():
            self.assertNotRegex(text.split("\n## How this")[0], r"\b(?:autopilot|tailor|sync)\.py|status\.csv|record\.md|profile\.md|new_client|apply-desk", name)

    def test_the_numbers(self):
        text = self.PAGES["CV-RULES"]
        for key, said in (("gh.summary", "40 words at most"), ("gh.skills", "- 3 groups"), ("gh.audit", "at least 80")):
            self.assertIn(str(truth.STANDARD[key]), said)
            self.assertIn(said, text)
        self.assertIn(f"{truth.LETTER[0]} to {truth.LETTER[1]} words", text)
        self.assertEqual(sorted(int(n) for n in re.findall(r"^\| [\w ]+ \| (\d+) \|", text, re.M)), sorted(truth.FULL.values()))
        now, recent, _ = truth.BULLETS["full"]
        self.assertIn(f"The job now 4 to {now} bullets, earlier ones 3 to {recent}", text)

    def test_every_banned_word_is_stopped(self):
        said = re.search(r"Never use \(checked\): (.+?)\. The whole list", self.PAGES["CV-RULES"])[1]
        for word in said.split(", "):
            line = f"The team {word} the plan for the shop in Cork."
            self.assertTrue(truth.wording([line]) or humanize_check.check("- " + line), word)

    def test_the_reasons_for_a_person(self):
        for reason, _ in gh.NEEDS_PERSON:
            for name in ("PLAYBOOK", "RUN"):
                self.assertIn(f"`{reason}`", self.PAGES[name])


class NeverRules(unittest.TestCase):
    def test_never_rules(self):
        """what the older toolkit never does stands in the new rules too"""
        text = " ".join(open(os.path.join(ROOT, "gradharbour", "rules", "PLAYBOOK.md"), encoding="utf-8").read().split())
        for rule in ("never judge their right to work", "Never contact a real employer or submit anything for a made-up customer (`demo-*`)", "Never use a customer's personal email"):
            self.assertIn(rule, text)


if __name__ == "__main__":
    unittest.main()
