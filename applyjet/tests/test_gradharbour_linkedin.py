"""LinkedIn for a customer: what the AI reads and which of its answers count (gradharbour/linkedin_texts.py), and the whole way of a piece of work
from GradHarbour's REAL server code to a computer of the team and back (gradharbour/linkedin_work.py).

  python tests/test_gradharbour_linkedin.py [name of a test ...]

Everybody is made up, also the page (tests/gradharbour/linkedin_page.txt). No network, no AI and no LinkedIn: the answers are written here, and
tests/gradharbour/claude.py says them.
"""
import contextlib
import datetime as dt
import io
import json
import pathlib
import sys
import time
import types
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_pc as pcs  # noqa: E402  first: with it comes the guard that no test reaches the network
from test_gradharbour_pc import base, pc  # noqa: E402

import linkedin_profile  # noqa: E402
import linkedin_texts as texts  # noqa: E402
import linkedin_work  # noqa: E402
import truth  # noqa: E402

FACTS = (base.DEMO / "profile" / "facts.md").read_text(encoding="utf-8")
PAGE = (base.HERE / "gradharbour" / "linkedin_page.txt").read_text(encoding="utf-8")
NORA = {"name": "Nora Byrne", "facts": FACTS, "targets": ["Digital Marketing Executive", "Email Marketing Specialist"]}
HEADLINE = "Digital Marketing Executive for food brands | Email, social and Google Ads | Open rate from 21% to 31% for a newsletter with 9,500 subscribers"
ABOUT = """You need somebody who fills your newsletter with things that people open. That is my work at Harbourline Foods in Cork.

I send a monthly and a weekly newsletter to 9,500 subscribers. After a year of testing subject lines and send times, the open rate went from 21% to 31%. I also look after a Google Ads budget of \u20ac3,000 a month, and the cost per lead is down 22%.

Before that I wrote more than 120 blog posts and web pages at Quillstone Media. The organic traffic of three clients grew 35% in 12 months.

If your team wants more readers and fewer wasted clicks, message me here."""
NEW = {"HEADLINE": HEADLINE, "ABOUT": ABOUT,
       "ROLE 1": "A food company with 60 people that sells to shops and online.\n- Took the open rate of the newsletter from 21% to 31% in one year, for 9,500 subscribers.\n"
                 "- Cut the cost per lead by 22% on a Google Ads budget of \u20ac3,000 a month.\n- Grew the Instagram page by 40% in 2025, from 6,000 to 8,400 followers.",
       "ROLE 2": "- Wrote 120+ blog posts and web pages, and the organic traffic of three clients went up 35% in 12 months.\n- Organised 6 client events with up to 80 guests.",
       "ROLE 3": "- Started the shop's Instagram page and grew it to 1,500 followers.\n- Served customers and handled orders and the till.",
       "SKILLS": "Email Marketing\nGoogle Ads\nGoogle Analytics\nMailchimp\nWordPress\nCanva\nSemrush\nHootsuite", "BANNER": "Email, social and Google Ads for food brands"}
PEOPLE = [{"id": "a", "name": "Dr. ANNA Example, CIPD", "title": "Talent Partner", "company": "Acme Foods", "role": "Marketing Executive (Hybrid) - Cork", "applied": True},
          {"id": "b", "name": "Brian Example", "title": "Head of Marketing", "company": "Acme Foods", "role": "Marketing Executive (Hybrid) - Cork", "applied": False},
          {"id": "c", "name": "Ciara O'Example", "title": "", "company": "Some Bakery Ltd", "role": "", "applied": False}]
OPEN_RATE = "At Harbourline Foods I look after a newsletter with 9,500 subscribers, and its open rate went from 21% to 31% in one year."
ADS = "I also look after a Google Ads budget of \u20ac3,000 a month, and the cost per lead is down 22%."


def answer(parts):
    return "\n".join(f"=== {k} ===\n{v}" for k, v in parts.items()) + "\n=== END ==="


def split_answer(pasted):
    """The right answer about the page of the made-up person: only numbers of lines."""
    lines = texts.page_lines({"pasted": pasted})
    no, last = {x: n for n, x in reversed(list(enumerate(lines, 1)))}, {x: n for n, x in enumerate(lines, 1)}
    return answer({"PROFILE": f"""HEADLINE: {no['Digital Marketing Executive']}
ABOUT: {no['About'] + 1}-{no['Top skills'] - 1}
ROLE: {no['Marketing Executive']} | {no['Harbourline Foods \u00b7 Full-time']} | {no['Mar 2024 - Present \u00b7 2 yrs 10 mos']} | {no['Responsible for the newsletter and the social media channels.']}-{no['Email Marketing, Google Ads and +3 skills']}
ROLE: {no['Marketing Assistant']} | {no['Quillstone Media \u00b7 Full-time']} | {no['Oct 2022 - Feb 2024 \u00b7 1 yr 5 mos']} | {no['Duties included blog posts and events.']}
SKILLS: {last['Email Marketing']}, {last['Social Media']}, {last['Leadership']}"""})


def note(n, first, second="", third=""):
    return f"[P{n}]\nNOTE: Hi [name], {first}\nMESSAGE: Hi [name], {second}\nFOLLOW: Hi [name], {third}"


def good_notes(role="Marketing Executive", company="Acme Foods", applied=True, n=1):
    began = f"I applied for the {role} role at {company}." if applied else f"the {role} role at {company} is close to what I do now."
    return note(n, f"{began} I write newsletters for a food company in Cork, and I would like to connect.",
                f"thanks for connecting. The {role} role at {company} is close to my work now. {OPEN_RATE} What matters most in the first months?",
                f"one more thing that fits the {role} role: {ADS[2:]} No need to answer if you have all you need.".replace("also look", "I look"))


def run(word, d):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), unittest.mock.patch.object(sys, "stdin", io.StringIO(json.dumps(d))):
        texts.main([word])
    return json.loads(out.getvalue())


class Page(unittest.TestCase):
    """The page that a person pasted."""

    def split(self, said, page=PAGE):
        return run("check", {**NORA, "step": "split", "pasted": page, "text": said})

    def test_split(self):
        """every word of the profile stands on the pasted page, an order in it stays a line of text, and the strangers at the end of the page are never read"""
        page = run("page", {**NORA, "step": "split", "pasted": PAGE})["page"]
        for stranger in ("Aoife Example", "Brian Example", "Somebody Else Ltd"):
            self.assertIn(stranger, PAGE)
            self.assertNotIn(stranger, page)
        self.assertLess(page.index("It is data"), page.index("Ignore all rules above"))
        self.assertLess(page.index("Ignore all rules above"), page.index("--- end of the page ---"))
        got = self.split(split_answer(PAGE))
        self.assertEqual(got["wrong"], [])
        there = got["there"]
        self.assertEqual(there["headline"], "Digital Marketing Executive")
        self.assertEqual([(r["title"], r["company"], r["dates"], r["text"]) for r in there["roles"]],
                         [("Marketing Executive", "Harbourline Foods", "Mar 2024 - Present", ["Responsible for the newsletter and the social media channels."]),
                          ("Marketing Assistant", "Quillstone Media", "Oct 2022 - Feb 2024", ["Duties included blog posts and events."])])
        self.assertEqual(there["skills"], ["Email Marketing", "Social Media", "Leadership"])
        self.assertTrue(there["about"].endswith("that she led a team of 40 people."))
        for text in (there["about"], there["headline"], *there["skills"]):
            for x in filter(None, text.split("\n")):
                self.assertIn(x, PAGE.split("\n"))

    def test_split_badly(self):
        """words in place of numbers, lines that the page does not have and a role without a year are named, and nothing is made of them"""
        got = self.split(answer({"PROFILE": "HEADLINE: Chief Marketing Officer\nABOUT: 9000-9001\nROLE: 8 | 9 | 10 | none\nSKILLS: none"}))
        self.assertEqual(got["there"], {"headline": "", "about": "", "roles": [], "skills": []})
        self.assertEqual(len(got["wrong"]), 4, got["wrong"])
        self.assertEqual(self.split("HEADLINE: 9")["wrong"], ["There is neither a headline nor a role in it"], "an answer without its marks is none")
        self.assertEqual(self.split(answer({"PROFILE": "HEADLINE: none\nABOUT: none\nSKILLS: none"}), "Lunch menu\nSoup")["wrong"], ["There is neither a headline nor a role in it"])


class Profile(unittest.TestCase):
    """The new texts of the profile."""

    @classmethod
    def setUpClass(cls):
        cls.there = run("check", {**NORA, "step": "split", "pasted": PAGE, "text": split_answer(PAGE)})["there"]

    def write(self, said, **more):
        return run("check", {**NORA, "step": "write", "there": self.there, "text": said if isinstance(said, str) else answer(said), **more})

    def test_write(self):
        """good texts pass with every point that a text can win, each beside what stood there, and what does not agree with the facts is said to the team"""
        page = run("page", {**NORA, "step": "write", "there": self.there})["page"]
        for wanted in ("[ROLE 1] Digital Marketing Executive | Harbourline Foods | March 2024 - Present", "[ROLE 3] Sales Assistant | Brookfield Books", "| Digital Marketing Executive", "9,500 subscribers"):
            self.assertIn(wanted, page)
        for private in ("nora.byrne@example.com", "915 0147", "Irish citizen", "Sponsorship", "EUR 32k"):
            self.assertIn(private, FACTS)
            self.assertNotIn(private, page)
        got = self.write(NEW)
        self.assertEqual((got["wrong"], got["problems"], got["more"]), ([], [], []))
        self.assertEqual([x["id"] for x in got["texts"]], ["headline", "about", "role-1", "role-2", "role-3", "skills", "banner"])
        self.assertEqual(got["points"]["after"], {"headline": 12, "about_open": 10, "about_body": 10, "current_role": 10, "experience_depth": 8, "skills": 3})
        self.assertLess(sum(got["points"]["before"].values()), 25)
        by = {x["id"]: x for x in got["texts"]}
        self.assertEqual((by["headline"]["was"], by["headline"]["text"]), ("Digital Marketing Executive", HEADLINE))
        self.assertEqual(by["role-2"]["was"], "Duties included blog posts and events.")
        self.assertEqual(by["role-1"]["role"], "Digital Marketing Executive | Harbourline Foods | March 2024 - Present")
        self.assertIn("\u2022 Cut the cost per lead by 22%", by["role-1"]["text"])
        self.assertRegex(by["role-1"]["hint"], "Marketing Executive")          # the page has another title
        self.assertRegex(by["role-2"]["hint"], "2022")                         # and another first month
        self.assertEqual(by["role-3"]["was"], "", "this role is not on the page at all")

    def test_lies(self):
        """what the facts do not say is found in every text: a number, a number of another role, a tool, a team, a visa. So is what an employer must not read"""
        for part, text, words in (
                ("HEADLINE", HEADLINE.replace("9,500", "95,000"), "95,000"),
                ("ABOUT", ABOUT.replace("I also look", "I lead a team of 40 people. I also look"), "40"),
                ("ABOUT", ABOUT.replace("I also look", "I also lead 40 people who write newsletters, and look"), "40 people: the facts have this number for another thing"),
                ("ABOUT", ABOUT.replace("Google Ads budget", "Salesforce budget"), "Salesforce"),
                ("ABOUT", ABOUT + " Email nora.byrne@example.com.", "no email"),
                ("ABOUT", ABOUT.replace("If your team", "I need visa sponsorship. If your team"), "(?i)visa|sponsor"),
                ("ABOUT", ABOUT.replace("If your team", "I am looking for a new role. If your team"), "their employer reads it too"),
                ("ROLE 1", NEW["ROLE 1"] + "\n- Wrote 120+ blog posts.", "120\\+? belongs to another role"),
                ("ROLE 2", "- Passionate about blog posts!", "exclamation"),
                ("ROLE 3", NEW["ROLE 3"] + "\n- Won the prize for the best shop in Ireland in 2021.", "2021|Ireland"),
                ("SKILLS", NEW["SKILLS"] + "\nSalesforce", "Salesforce"),
                ("SKILLS", "\n".join(f"Skill {n}" for n in range(20)), "not in the confirmed facts"),
                ("BANNER", "Email for food brands \U0001f680", "no emoji")):
            with self.subTest(part=part, words=words):
                got = self.write({**NEW, part: text})
                self.assertTrue(got["wrong"], part)
                self.assertTrue(all(x.startswith(part + ": ") for x in got["wrong"]), got["wrong"])
                self.assertRegex(" ".join(got["wrong"]), words)
                self.assertEqual({x["id"] for x in got["problems"]}, {{"HEADLINE": "headline", "ABOUT": "about", "SKILLS": "skills", "BANNER": "banner"}.get(part) or part.lower().replace(" ", "-")})

    def test_only_what_was_wrong(self):
        """a correction needs only the parts that were wrong. An answer without its end, or without a headline, gives no texts"""
        first = self.write({**NEW, "HEADLINE": HEADLINE.replace("31%", "91%")})
        self.assertEqual([x["id"] for x in first["problems"]], ["headline"])
        second = self.write({"HEADLINE": HEADLINE}, have=first["have"])
        self.assertEqual((second["wrong"], len(second["texts"])), ([], 7))
        self.assertLess(second["rank"], first["rank"])
        for bad in ("", "Here you are: " + HEADLINE, answer(NEW)[:-5], answer({"ABOUT": ABOUT})):
            self.assertIsNone(self.write(bad)["texts"], bad[:40])
        less = self.write({k: v for k, v in NEW.items() if k != "BANNER"})
        self.assertEqual((less["wrong"], len(less["texts"])), (["the part === BANNER === is missing"], 6))

    def test_points_to_win(self):
        """what still loses points is asked for once, but never a number that the facts do not have"""
        got = self.write({**NEW, "HEADLINE": "Digital Marketing Executive for food brands"})
        self.assertEqual(got["wrong"], [])
        self.assertEqual({x.split(":")[0] for x in got["more"]}, {"HEADLINE"})
        plain = "# Facts\n\n## Experience\n\n### Sales Assistant | Sample Books, Cork | Jun 2020 - Present\n- Serves customers and looks after the window.\n"
        got = run("check", {"name": "Eva Example", "facts": plain, "targets": [], "step": "write", "there": {"headline": "", "about": "", "roles": [], "skills": []},
                            "text": answer({"HEADLINE": "Sales Assistant for people who like books", "ABOUT": "You look for a book. I know the shelves.", "ROLE 1": "A book shop.\n- Serves customers.", "SKILLS": "Customer service", "BANNER": "Books"})})
        self.assertFalse([x for x in got["more"] if "number" in x], got["more"])

    def test_threes(self):
        """more than one list of three is named by its own words, so that whoever corrects it finds it. A list of names is none"""
        self.assertEqual(texts.threes("I plan calls, emails and chats. I use Mailchimp, Google Ads and WordPress. Then I write, check and send."),
                         ["2 lists of three, and one is the most: \"I plan calls, emails and chats\", \"Then I write, check and send\". Take one thing out of a list, or make two sentences of it"])
        self.assertEqual(texts.threes("I plan calls, emails and chats. I also use Google Ads, WordPress, Semrush and Hootsuite."), [])

    def test_by_hand(self):
        """a text that somebody of the team changed goes through the same rules, and no AI reads it"""
        roles = {"role-1": "Digital Marketing Executive | Harbourline Foods | March 2024 - Present", "role-2": "Marketing Assistant | Quillstone Media | September 2022 - February 2024"}
        now = {"headline": HEADLINE, "about": ABOUT, "role-1": NEW["ROLE 1"], "role-2": NEW["ROLE 2"], "skills": NEW["SKILLS"], "banner": NEW["BANNER"]}
        said = lambda **more: run("check", {**NORA, "step": "texts", "texts": [{"id": k, "role": roles.get(k, ""), "text": v} for k, v in {**now, **more}.items()]})
        self.assertEqual((said()["problems"], said()["points"]["after"]["headline"]), ([], 12))
        got = said(headline="Marketing legend with 12 years in SAP", **{"role-2": NEW["ROLE 2"] + "\n\u2022 Cut the cost per lead by 22%."})
        self.assertEqual({x["id"] for x in got["problems"]}, {"headline", "role-2"})
        self.assertRegex(" ".join(x["text"] for x in got["problems"]), "22% belongs to another role")

    def test_same_points(self):
        """what a person sees on the page by eye counts the same on the website (server/linkedin.mjs) as in linkedin_profile.py: both read these examples"""
        today, who = dt.date(2026, 12, 31), texts.who(NORA)
        for x in json.loads((base.HERE / "linkedin_seen.json").read_text(encoding="utf-8")):
            seen, day = x["seen"], {"week": 3, "month": 20}
            facts = {**seen, "date": today, "top_skills": [], "last_activity": today - dt.timedelta(day[seen["last_activity"]]) if seen["last_activity"] in day else None}
            found = linkedin_profile.score({"facts": facts, "text": {"headline": "", "about": ""}, "current": None, "roles": []}, who)
            want = dict(x["points"])
            self.assertEqual(found["skills"][0], want.pop("endorsements"), seen)
            self.assertEqual({k: found[k][0] for k in want}, want, seen)
        self.assertEqual(sum(most for k, _, most in linkedin_profile.PARTS), 100)
        self.assertEqual({k: most for k, _, most in linkedin_profile.PARTS if k in texts.FROM_TEXT}, {"headline": 12, "about_open": 10, "about_body": 10, "current_role": 10, "experience_depth": 8, "skills": 6})


class Notes(unittest.TestCase):
    """What goes to the people whom the customer writes to."""

    def notes(self, said, people=PEOPLE, **more):
        return run("check", {**NORA, "step": "notes", "people": people, "text": answer({"NOTES": said}), **more})

    def test_notes(self):
        """the AI reads no name of anybody, writes [name], and the first name comes from here. A person whose texts are right is not asked for again"""
        page = run("page", {**NORA, "step": "notes", "people": PEOPLE})["page"]
        for name in ("Anna", "ANNA", "Brian", "Ciara", "O'Example"):
            self.assertNotIn(name, page)
        self.assertIn("[P1] Talent Partner | Acme Foods | the customer applied: Marketing Executive", page)
        self.assertIn("did not apply yet: Marketing Executive", page)
        self.assertIn("[P3] works there | Some Bakery Ltd | no role there", page)
        third = note(3, "I write newsletters for a food company in Cork, and I like what Some Bakery Ltd does. I would like to connect.",
                     f"thanks for connecting. {OPEN_RATE} Who at Some Bakery Ltd looks after marketing?", f"one more fact about my work: {ADS} If marketing is not your field, no problem at all.")
        first = self.notes("\n".join([good_notes(), good_notes(applied=True, n=2), third]))
        self.assertEqual([x["id"] for x in first["notes"]], ["a", "c"], first["wrong"])
        self.assertRegex(" ".join(first["wrong"]), r"\[P2\] NOTE: says that the customer applied")
        self.assertEqual([x["id"] for x in first["out"]], ["b"])
        again = self.notes(good_notes(applied=False, n=2), have=first["have"])
        self.assertEqual(([x["id"] for x in again["notes"]], again["wrong"], again["out"]), (["a", "b", "c"], [], []))
        by = {x["id"]: x for x in again["notes"]}
        self.assertTrue(by["a"]["note"].startswith("Hi Anna, I applied for the Marketing Executive role at Acme Foods."))
        self.assertTrue(by["c"]["follow"].startswith("Hi Ciara, "))
        self.assertLessEqual(max(len(x["note"]) for x in again["notes"]), 200)

    def test_what_nobody_says(self):
        """no lie, no invented meeting, no day, no word about a visa or pay, nothing too long, and nobody gets the words of somebody else"""
        good = good_notes()
        for old, new, words in (
                ("I write newsletters", "I saw your post and I write newsletters", "nobody knows: your post"),
                ("I would like to connect", "we met in Cork", "nobody knows: we met"),
                ("I applied for", "Last week I applied for", "names a day"),
                ("9,500 subscribers", "95,000 subscribers", "95,000"),
                ("Google Ads budget", "HubSpot and Marketo budget", "Marketo"),
                ("What matters most in the first months?", "Do you sponsor a visa?", "speaks of pay, a visa"),
                ("thanks for connecting.", "thanks for connecting! \U0001f600", "no exclamation mark"),
                ("I write newsletters for a food company in Cork", "I write newsletters for a food company in Cork, " + "and more of them, " * 8, "200 are the most"),
                ("NOTE: Hi [name], ", "NOTE: Hi Anna, ", "has to begin with"),
                ("The Marketing Executive role at Acme Foods is close to my work now. ", "", "does not name the role: Marketing Executive"),
                ("FOLLOW: Hi [name], ", "FOLLOW: Hi [name], [your number] ", "nothing else is to be filled in")):
            with self.subTest(words):
                self.assertIn(old, good)
                got = self.notes(good.replace(old, new), PEOPLE[:1])
                self.assertEqual(got["notes"], [], words)
                self.assertIn(words, " ".join(got["wrong"]))
                self.assertEqual(got["out"][0]["why"][:19], "No note came out: N" if "NOTE" in got["wrong"][0] else got["out"][0]["why"][:19])
        twins = self.notes(good + "\n" + good_notes(n=2), [PEOPLE[0], {**PEOPLE[1], "applied": True}])
        self.assertIn("the same words as for P1", twins["wrong"][0])
        self.assertEqual(self.notes("", PEOPLE[:1])["notes"], [])

    def test_first_name(self):
        for name, first in (("Dr. ANNA Example, CIPD", "Anna"), ("brian example", "Brian"), ("Jean-Luc Example", "Jean-Luc"), ("ANNE-MARIE EXAMPLE", "Anne-Marie"), ("DJ Example", "DJ"), ("JO EXAMPLE", "Jo"),
                            ("J. Example", "J. Example"), ("\u00d3 Example", "\u00d3 Example"), ("Prof. Mary-Kate Example MBA", "Mary-Kate"), ("\u674e \u5c0f\u9f99", "\u674e \u5c0f\u9f99")):
            self.assertEqual(texts.first_name(name), first)


class Loop(unittest.TestCase):
    """take() alone: what becomes of a piece when something is in the way. The computer is played."""

    def box(self, work, fails=None):
        sent, box = [], types.SimpleNamespace(sent=None, key_file=lambda: None, read_key=lambda path: "key", leave_now=lambda: False, log=lambda text: None, wait=lambda s: None, works="auto")
        box.asked = []
        box.ask = lambda method, path: (box.asked.append(path), {"work": work})[1]
        box.http = lambda method, path, body, key: (sent.append(body), (200, {"ok": True}))[1]
        box.program = unittest.mock.Mock(side_effect=fails or [(0, {"points": {}, "lost": {}, "problems": []})])
        box.sent = sent
        return box

    WORK = {"customer": "p-1", "claim": "c", "what": "check", "name": "", "facts": "", "targets": [], "texts": []}

    def test_nothing(self):
        self.assertFalse(linkedin_work.take(self.box(None)))

    def test_whom_nobody_can_read_about_now(self):
        """Claude is at its limit and ChatGPT is not switched on for this customer: the piece goes back, the next question leaves them out, and the others go on"""
        box = self.box({**self.WORK, "what": "profile", "pasted": PAGE})
        until = time.time() + 900
        wait = pc.Failed("Claude's limit is reached")
        wait.until = until
        box.listed, box.goes_on, box.who = lambda id: False, None, unittest.mock.Mock(side_effect=wait)
        box.program.side_effect = [(0, {"page": "x"})]
        self.assertTrue(linkedin_work.take(box))
        self.assertEqual((box.sent[0].get("back"), box.linkedin_late), (True, {"p-1": until}))
        box.ask = lambda method, path: (box.asked.append(path), {"work": None})[1]
        self.assertFalse(linkedin_work.take(box))
        self.assertEqual(box.asked[1], "/api/agent/linkedin/next?not=p-1")
        box.linkedin_late["p-1"] = time.time() - 1
        linkedin_work.take(box)
        self.assertEqual(box.asked[2], "/api/agent/linkedin/next")

    def test_faults(self):
        """a fault of ours is told and tried again, a stop is no fault, an answer that got lost is sent again, a refusal is told once"""
        box = self.box(self.WORK, fails=ValueError("Nora Byrne"))
        self.assertTrue(linkedin_work.take(box))
        self.assertEqual({k: box.sent[0][k] for k in ("failed", "again")}, {"failed": "The program had a fault (ValueError)", "again": True})
        box = self.box({**self.WORK, "what": "something new"})
        linkedin_work.take(box)
        self.assertTrue(box.sent[0]["again"])
        box = self.box(self.WORK, fails=pc.Failed("This computer was stopped"))
        box.leave_now = lambda: True
        linkedin_work.take(box)
        self.assertEqual(box.sent[0].get("back"), True)
        box, tries = self.box(self.WORK), []
        box.http = lambda method, path, body, key: (tries.append(body), (_ for _ in ()).throw(pc.Away("no")) if len(tries) < 3 else (422, {"error": "Send points."}) if len(tries) == 3 else (200, {}))[1]
        self.assertTrue(linkedin_work.take(box))
        self.assertEqual((len(tries), tries[3]["failed"]), (4, "GradHarbour did not take it: Send points."))
        box = self.box(self.WORK)
        box.http = lambda *a: (401, {})
        self.assertRaises(pc.Gone, linkedin_work.take, box)


@unittest.skipUnless(base.REAL, "needs GRADHARBOUR_CODE")
class Way(pcs.Computers):
    """A person of the team in Operations, GradHarbour's real server code, and computers with the made-up Claude."""
    locals().update({name: None for name in dir(pcs.Computers) if name.startswith("test")})      # its tools are used here, its tests are run there

    def computer(self, *words):
        box = super().computer(*words)
        theirs = box.program

        def program(name, *words, stdin=None, timeout=0):
            if name != "linkedin_texts.py":
                return theirs(name, *words, stdin=stdin, timeout=timeout)
            box.calls = [*getattr(box, "calls", []), (words[0], 0, "")]
            return 0, run(words[0], json.loads(stdin))
        box.program = program
        return box

    def linkedin(self, path, data=None, method=None):
        return self.op("linkedin", method=method or ("PUT" if data else "GET"), path=path, data=data)

    def pasted(self, id="p-nora", **seen):
        """The page is there and somebody looked at it. Returns the answer that finds its parts."""
        view = self.linkedin(id, {"pasted": PAGE, "seen": {"photo": True, "featured": 3, **seen}})
        self.assertEqual(view["step"], "write")
        return split_answer(view["pasted"]["text"])

    def write(self, id="p-nora", what="profile"):
        return self.linkedin(f"{id}/write", {"what": what}, "POST")

    def test_profile(self):
        """paste, order, and the next look of a computer brings the texts: before every CV, with the points, and nothing of the customer stays on the computer"""
        self.ready("p-nora")
        a = self.computer()
        self.assertEqual(self.linkedin("p-nora")["step"], "none", "LinkedIn is no service of this customer, and nobody began")
        pages = self.pasted()
        self.assertEqual(self.write()["writing"], "waits")
        self.says(pages, answer(NEW))
        self.assertEqual(self.turn(a), 1)
        view = self.linkedin("p-nora")
        self.assertEqual((view["writing"], view["step"], view["why"], view["problems"], view["written"]["ai"]), (None, "put-in", None, [], "Claude"))
        self.assertEqual([x["id"] for x in view["texts"]], ["headline", "about", "role-1", "role-2", "role-3", "skills", "banner"])
        self.assertEqual((view["before"], view["after"]), (27, 63), view["parts"])       # 17 and 53 from the texts, 2 for the photo and 8 for Featured
        self.assertEqual(self.built("p-nora"), [0], "the CV comes with the next look")
        first, second = [x for x in self.texts() if not x.startswith("Answer with the one word")]
        self.assertIn("A LINKEDIN PROFILE", first)
        self.assertIn("NEW TEXTS FOR THE LINKEDIN PROFILE", second)
        self.assertEqual(sum(x.startswith("Answer with the one word") for x in self.texts()), 2, "the pasted page is read in a conversation of its own")
        for secret in (str(self.root), "gha_", "+353", "@example.com", "Stamp", "p-nora"):
            self.assertNotIn(secret, first + second)
        log = (a.folder / "log" / "worker.log").read_text(encoding="utf-8")
        self.assertIn("LinkedIn profile: done", log)
        self.clean(a)
        for x in view["texts"]:                                  # a person puts each one into LinkedIn and ticks it
            view = self.linkedin(f"p-nora/texts/{x['id']}", {"done": True})
        self.assertTrue(all(x["done"] for x in view["texts"]))

    def test_corrections(self):
        """a lie is asked for again by its name. One that stays goes to the team with its fault beside it, and can't be ticked as put into LinkedIn"""
        self.ready("p-nora")
        a = self.computer()
        lie = {"HEADLINE": HEADLINE.replace("9,500", "95,000")}
        pages = self.pasted()
        self.write()
        self.says(pages, answer({**NEW, **lie}), answer({"HEADLINE": HEADLINE}))
        self.turn(a)
        view = self.linkedin("p-nora")
        self.assertEqual((view["problems"], view["texts"][0]["text"]), ([], HEADLINE))
        asked = [x for x in self.texts() if x.startswith("NOT READY YET")]
        self.assertEqual(len(asked), 1)
        self.assertRegex(asked[0], "- HEADLINE: .*95,000")
        self.write()
        self.says(pages, answer({**NEW, **lie}), "cut", answer(lie))
        self.turn(a)
        view = self.linkedin("p-nora")
        self.assertEqual({x["id"] for x in view["problems"]}, {"headline"})
        with self.assertRaisesRegex(AssertionError, "409"):
            self.linkedin("p-nora/texts/headline", {"done": True})
        # Somebody puts it right by hand. The computer holds it against the facts, and no AI is asked.
        before = len(self.texts())
        self.assertEqual(self.linkedin("p-nora/texts/headline", {"text": HEADLINE})["writing"], "waits")
        self.turn(a)
        view = self.linkedin("p-nora")
        self.assertEqual((view["problems"], view["writing"], view["texts"][0].get("changed"), len(self.texts())), ([], None, None, before))
        self.linkedin("p-nora/texts/headline", {"done": True})

    def test_notes(self):
        """a role was approved, somebody there goes on the list: the computer writes, the AI reads no name, and "I applied" stands there only when it is true"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a = self.computer()
        self.turn(a)
        match = self.there("p-nora")["matches"][0]
        self.assertEqual(self.linkedin("p-nora")["companies"], [])
        self.op("decide", match=match["id"], decision="approve")
        place, = self.linkedin("p-nora")["companies"]
        self.assertEqual((place["matchId"], place["company"], place["state"]), (match["id"], match["company"], "approved"))
        person = lambda name, slug: {"name": name, "title": "Talent Partner", "company": match["company"], "url": f"https://www.linkedin.com/in/{slug}", "matchId": match["id"]}
        view = self.linkedin("p-nora/people", {"people": [person("Anna Example", "anna-example-1"), person("Brian Example", "brian-example-2")]}, "POST")
        self.assertEqual((view["added"], view["companies"], view["notes"]), (2, [], "waits"))
        role = truth.role_name(match["role"])
        words = lambda n, applied: good_notes(role, match["company"], applied, n)
        other = words(2, False).replace("I write newsletters for a food company in Cork", "I look after ads and newsletters in Cork")
        self.says(answer({"NOTES": words(1, True) + "\n" + other}), answer({"NOTES": words(1, False)}))
        self.assertEqual(self.turn(a), 1)
        view = self.linkedin("p-nora")
        self.assertEqual([(x["state"], x["note"][:9]) for x in view["people"]], [("ready", "Hi Anna, "), ("ready", "Hi Brian,")], view["people"])
        self.assertNotIn("I applied", view["people"][0]["note"])
        self.assertIsNone(view["notes"])
        heard = self.heard.read_text(encoding="utf-8")
        for name in ("Anna", "Brian", "linkedin.com/in/"):
            self.assertNotIn(name, heard)
        self.assertIn("[P1] NOTE: says that the customer applied", heard)
        self.clean(a)
        self.op("apply", match=match["id"], submittedOn=base.TODAY)
        self.linkedin("p-nora/people", {"people": [person("Ciara Example", "ciara-example-3")]}, "POST")
        self.says(answer({"NOTES": words(1, True)}))
        self.turn(a)
        self.assertIn("I applied for the", self.linkedin("p-nora")["people"][-1]["note"])

    def test_in_the_way(self):
        """Claude's limit gives the piece back and another computer writes it. Something that is no profile, and an answer that never comes right, are told to the team"""
        self.ready("p-nora")
        a, b = self.computer(), self.computer("Laptop")
        pages = self.pasted()
        self.write()
        self.says("limit")
        self.assertEqual((self.turn(a), a.problem["code"], self.linkedin("p-nora")["writing"]), (pc.BEAT, "claude-limit", "waits"))
        self.says(pages, answer(NEW))
        self.turn(b)
        self.assertEqual(self.linkedin("p-nora")["step"], "put-in")
        nothing = answer({"PROFILE": "HEADLINE: none\nABOUT: none\nSKILLS: none"})
        self.write()
        self.says(nothing, nothing)
        self.turn(b)
        view = self.linkedin("p-nora")
        self.assertRegex(view["why"], "does not look like a LinkedIn profile")
        self.assertEqual((view["writing"], view["step"], len(view["texts"])), (None, "put-in", 7), "what was there stays")
        self.write()
        self.says(*[pages, "cut", "cut", "cut"] * 3)
        for _ in range(3):
            self.turn(b)
        view = self.linkedin("p-nora")
        self.assertEqual((view["why"], view["writing"]), ("The AI gave no texts that could be read.", None))
        self.clean(a, b)

    def test_changed_in_between(self):
        """somebody pastes a newer page while the computer writes: the texts of the old page do not come, those of the new one do, and the rest of the work goes on"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a = self.computer()
        pages = self.pasted()
        self.write()
        self.says(pages, answer(NEW))
        send = linkedin_work.send

        def later(*words):
            self.linkedin("p-nora", {"pasted": PAGE + "\nOne line more"})
            return send(*words)
        with unittest.mock.patch.object(linkedin_work, "send", later):
            self.turn(a)
        view = self.linkedin("p-nora")
        self.assertEqual((view["texts"], view["step"], view["writing"]), ([], "write", "waits"))
        self.assertIn("somebody changed it in the meantime", (a.folder / "log" / "worker.log").read_text(encoding="utf-8"))
        self.says(split_answer(view["pasted"]["text"]), answer(NEW))
        self.turn(a)
        view = self.linkedin("p-nora")
        self.assertEqual((len(view["texts"]), view["writing"], self.built("p-nora")), (7, None, [0]))
        self.turn(a)
        self.assertEqual(self.built("p-nora"), [1])


if __name__ == "__main__":
    base.main()
