"""The job lists that employers in Ireland publish themselves (gradharbour/sources_ie.py), and links that come from outside. No network:
the answers are in tests/gradharbour/lists, in the shape of the real ones of 16 December 2026, with made-up employers.

  python tests/test_sources_ie.py
"""
import contextlib
import io
import json
import pathlib
import sys
import unittest
import unittest.mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "gradharbour")]
import jd_fetch  # noqa: E402
import open_check  # noqa: E402
import progress  # noqa: E402
import requests  # noqa: E402
import sources_ie as ie  # noqa: E402

OPEN, SHUT = "User-agent: *\nAllow: /\n", "User-agent: *\nDisallow: /\n"
WD, WK, PS = "https://exampleco.wd3.myworkdayjobs.com", "https://apply.workable.com", "https://exampleps.jobs.personio.de"
API = WD + "/wday/cxs/exampleco/Careers"
OUT = [(2, 1, 6, "", ("93.184.216.34", 443))]            # a public address


def kept(name):
    return (ROOT / "tests" / "gradharbour" / "lists" / name).read_bytes()


PAGES = {
    WD + "/robots.txt": (200, OPEN), API + "/jobs": (200, kept("workday_jobs.json")),
    API + "/job/Dublin-Ireland/Sales-Development-Representative_R-101": (200, kept("workday_job_101.json")),
    API + "/job/Austin-TX/Inside-Sales-Representative_R-102": (200, kept("workday_job_102.json")),
    WK + "/robots.txt": (200, OPEN), WK + "/api/v1/widget/accounts/examplewk": (200, kept("workable_account.json")),
    PS + "/robots.txt": (200, OPEN), PS + "/xml": (200, kept("personio_feed.xml")),
}


class Text(unittest.TestCase):
    def test_text_of(self):
        """the text of an advert: from the record for search engines when the page itself is empty, a short advert too, and never a page without one"""
        plain = jd_fetch.plain
        duties = "<p>You will load the vans and check the stock.</p>" * 6
        record = lambda x: f'<html><title>Job</title><script type="application/ld+json">{json.dumps(x)}</script><div id="app"></div></html>'
        job = {"@type": "JobPosting", "title": "Warehouse Lead", "description": duties}
        for page in (record(job), record([{"@type": "WebSite"}, job]), record({"@graph": [job]}), record({**job, "description": duties.replace("<", "&lt;").replace(">", "&gt;")})):
            got = ie.text_of(page, plain)
            self.assertRegex(got, r"^Warehouse Lead\s+You will load")
            self.assertNotIn("<", got)
        short = "<html><title>Clerk</title><nav>Home Jobs</nav><h1>Clerk</h1><p>Requirements: one year of experience with stock. Salary 30,000. " + "We work in Naas and Kildare. " * 11 + "</p></html>"
        self.assertEqual((ie.text_of(short, plain).count("Clerk"), "Home" in ie.text_of(short, plain)), (1, False))
        plainly = "<main><h1>Team Manager</h1><p>We bring food to restaurants from our site in Naas.</p><ul>" + "<li>Plan the loading of 22 vans and the routes</li>" * 6 + \
                  "</ul><h2>You need</h2><p>Three years as a team leader in a warehouse, and good spoken English.</p></main>"
        self.assertIn("Three years as a team leader", ie.text_of(plainly, plain))
        for page in ("", "<script>app()</script>", '<script type="application/ld+json">{broken</script>', "<p>We use cookies. Read more about them here.</p>" * 10):
            self.assertIsNone(ie.text_of(page, plain), page[:40])


    def test_a_page_and_nothing_else(self):
        """a file, 50 MB and a page that never ends are left, and no more of them is loaded than needed"""
        class Page:
            status_code, ok, url = 200, True, "https://jobs.example.com/a"

            def __init__(self, kind, parts):
                self.headers, self.parts, self.closed, self.read = {"Content-Type": kind}, parts, False, 0

            def iter_content(self, size):
                for _ in range(self.parts):
                    self.read += size
                    yield b"x" * size

            def close(self):
                self.closed = True
        for kind, parts, why in (("application/pdf", 1, "a file"), ("application/octet-stream", 1, "a file"), ("text/html", 800, "too big")):
            page = Page(kind, parts)
            with self.assertRaisesRegex(ie.NotPublic, why):
                ie.page_only(page)
            self.assertTrue(page.closed)
            self.assertLess(page.read, 6 * 2 ** 20)
        good = Page("text/html; charset=utf-8", 2)
        self.assertEqual(len(ie.page_only(good)._content), 2 * 65536)


class World(unittest.TestCase):
    def setUp(self):
        self.pages, self.asked, self.how = dict(PAGES), [], []
        for where, name, fake in ((requests, "get", self.answer), (requests, "post", self.answer), (ie.time, "sleep", lambda s: None),
                                  (ie, "_rules", {}), (ie.socket, "getaddrinfo", lambda *a, **k: OUT)):
            patch = unittest.mock.patch.object(where, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def answer(self, url, **how):
        self.asked.append(url)
        self.how.append(how)
        status, body = self.pages.get(url, (404, b""))
        if isinstance(status, Exception):
            raise status
        r = requests.Response()
        r.status_code, r.url, r.encoding = status, url, "utf-8"
        if 300 <= status < 400:
            r.headers["Location"] = body
            body = b""
        r._content = body if isinstance(body, bytes) else body.encode()
        r._content_consumed = True
        return r

    def scan(self, days=3650, **employers):
        """scan() with these employers. Returns (jobs, what it said)."""
        said = io.StringIO()
        with unittest.mock.patch.dict(ie.LISTS, {k: (ie.LISTS[k][0], v) for k, v in employers.items()}), contextlib.redirect_stderr(said):
            return list(ie.scan(days, employers)), said.getvalue()


class Lists(World):
    def test_workday(self):
        """the public list, then the advert of each job in Ireland, and no other"""
        one, two = ie.workday("exampleco.wd3/Careers", "Example Co", "2026-12-16")
        self.assertEqual((one["title"], one["location"], one["posted"], one["source"]), ("Sales Development Representative", "Dublin, Ireland", "2026-12-14", "Workday"))
        self.assertTrue(one["url"].startswith(WD + "/Careers/job/") and one["text"].startswith("Book meetings for the Dublin team."), one)
        self.assertNotIn("<", one["text"])
        self.assertEqual((two["location"], two["posted"], two["url"]), ("Cork, Ireland", "2026-12-16", WD + "/Careers/job/Austin-TX/Inside-Sales-Representative_R-102"))
        self.assertEqual(self.asked[0], WD + "/robots.txt")
        self.assertEqual([u for u in self.asked if "Berlin" in u], [])
        self.assertEqual([h["json"] for h in self.how if "json" in h], [{"appliedFacets": {}, "limit": 20, "offset": 0, "searchText": ""}])

    def test_workday_name(self):
        """only a careers page of Workday can be asked"""
        for bad in ("exampleco", "exampleco.wd3", "exampleco.wd3/", "../x.wd1/Careers", "exampleco.wd3/Careers/../x", "evil.example/wd3"):
            with self.subTest(bad), self.assertRaises(ValueError):
                list(ie.workday(bad, "Example Co"))
        self.assertEqual(self.asked, [])

    def test_workday_age(self):
        for text, day in (("Posted Today", "2026-12-16"), ("Posted Yesterday", "2026-12-15"), ("Posted 3 Days Ago", "2026-12-13"), ("Posted 30+ Days Ago", "2026-11-15"), ("", "")):
            self.assertEqual(ie.posted(text, "2026-12-16"), day, text)

    def test_workable(self):
        jobs = list(ie.workable("examplewk", "Example Workable"))
        self.assertEqual([(j["title"], j["location"]) for j in jobs], [("Account Executive", "Galway, Ireland"), ("Customer Success Associate", "Ireland")])
        self.assertEqual((jobs[0]["url"], jobs[0]["posted"], jobs[0]["source"]), (WK + "/j/AB12CD34", "2026-12-12", "Workable"))

    def test_personio(self):
        job, = ie.personio("exampleps", "Example Personio")
        self.assertEqual((job["title"], job["location"], job["url"], job["posted"]), ("Sales Development Representative", "Dublin", PS + "/job/9001?language=en", "2026-12-10"))
        self.assertEqual(job["text"], "Your role Find new customers in Ireland . About you Good on the phone")

    def test_places(self):
        for yes in ("Dublin 2, Ireland", "Leixlip", "Co. Kildare", "IE", "irl", "Éire", "Remote - Ireland", "Ringaskiddy, Cork"):
            self.assertTrue(ie.in_ireland(yes), yes)
        for no in ("Irvine, CA", "London, United Kingdom", "Berlin", "", None, "Northern Territory", "Belfast, Northern Ireland"):
            self.assertFalse(ie.in_ireland(no), no)

    def test_robots(self):
        """a list that robots.txt closes is not read, and neither is one whose robots.txt we cannot read"""
        for answer in ((200, SHUT), (200, "User-agent: *\nDisallow: /wday/\n"), (500, "down"), (403, "no"), (302, "https://elsewhere.example/x"), (requests.ConnectionError("reset"), b"")):
            with self.subTest(str(answer)):
                ie._rules.clear()
                self.asked.clear()
                self.pages[WD + "/robots.txt"] = answer
                self.pages["https://elsewhere.example/x"] = (500, "")
                jobs, said = self.scan(workday={"exampleco.wd3/Careers": "Example Co"})
                self.assertEqual((jobs, [u for u in self.asked if "/wday/" in u]), ([], []))
                self.assertIn("not read, 1 of 1 employer lists: workday:exampleco.wd3/Careers (robots.txt does not allow", said)

    def test_robots_once(self):
        """no such file means no rules, and the file is read once for a site"""
        self.pages[WK + "/robots.txt"] = (404, "")
        for _ in range(2):
            self.assertEqual(len(list(ie.workable("examplewk", "Example Workable"))), 2)
        self.assertEqual(self.asked.count(WK + "/robots.txt"), 1)

    def test_one_fails(self):
        """an employer whose list is down or has moved is named, and the others are read"""
        for answer in ((502, "bad gateway"), (301, "http://127.0.0.1/xml"), (200, "<html>not a list")):
            with self.subTest(str(answer)):
                self.pages[PS + "/xml"] = answer
                jobs, said = self.scan(personio={"exampleps": "Example Personio"}, workable={"examplewk": "Example Workable"})
                self.assertEqual([j["source"] for j in jobs], ["Workable", "Workable"])
                self.assertIn("personio:exampleps (", said)
        self.assertNotIn("http://127.0.0.1/xml", self.asked)

    def test_old_jobs(self):
        jobs, _ = self.scan(days=0, workable={"examplewk": "Example Workable"})
        self.assertEqual(jobs, [])

    def test_no_account(self):
        """no log-in, cookie, key or proxy goes with a question, and we say who we are"""
        self.scan(workday={"exampleco.wd3/Careers": "Example Co"}, workable={"examplewk": "W"}, personio={"exampleps": "P"})
        self.assertEqual({k for h in self.how for k in h} - {"headers", "timeout", "allow_redirects", "json", "params", "stream"}, set())
        self.assertEqual({k for h in self.how for k in h["headers"]}, {"User-Agent", "Accept"})
        [name] = {h["headers"]["User-Agent"] for h in self.how}
        self.assertRegex(name, r"^\w+/[\d.]+ \(reads public job lists; obeys robots\.txt\)$")
        self.assertNotRegex(name.lower(), "harbour|applyjet|@|http")         # a site hears what reads it, and nothing about whose it is

    def test_employers(self):
        """the employers of the three sites, and none of the sites that do not want us"""
        self.assertEqual({k: len(v[1]) for k, v in ie.LISTS.items()}, {"workday": 2, "workable": 14, "personio": 7})
        for slug in ie.WORKDAY:
            self.assertRegex(slug, r"^[a-z0-9-]+\.wd\d{1,3}/[A-Za-z0-9_-]+$")

    def test_no_employer_twice(self):
        """an employer whom ApplyJet's own list reads on Workday is not in ours too: else its jobs were asked for twice"""
        import ats_boards
        known = {slug.split(".")[0].lower() for slug in ats_boards.boards()["workday"]}
        self.assertGreater(len(known), 10)
        self.assertEqual(known & {slug.split(".")[0].lower() for slug in ie.WORKDAY}, set())


class Boards(World):
    def test_lever(self):
        """Lever keeps what a job asks for beside its description: all of it is the advert"""
        import ats_boards
        self.pages["https://api.lever.co/v0/postings/example"] = (200, json.dumps([{"text": "Clerk", "hostedUrl": "https://jobs.lever.co/example/1", "descriptionPlain": "We sell tea.",
                                                                                   "lists": [{"text": "You need", "content": "<li>Two years with stock</li>"}], "additionalPlain": "Salary 30,000."}]))
        with unittest.mock.patch.object(ats_boards.board_readers, "web", lambda: requests):
            job, = ats_boards.lever("example", "Example Tea")
        self.assertEqual(job["text"], "We sell tea.\n\nYou need\nTwo years with stock\n\nSalary 30,000.")


class Links(World):
    def test_inside(self):
        """a link never leads into this computer or this network, however it is written"""
        for bad in ("http://127.0.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f.1/", "http://0x7f000001/", "http://017700000001/", "http://[::1]/", "http://[::ffff:10.0.0.1]/",
                    "http://10.0.0.8/a", "http://192.168.1.1/", "http://169.254.169.254/latest/meta-data", "http://100.64.0.1/", "http://localhost:8788/", "http://jobs.localhost/", "http://printer.local/",
                    "http://db.internal/", "file:///etc/passwd", "ftp://jobs.example.com/a", "https://name:word@jobs.example.com/", "https://jobs.example.com:99999/", "not a link", ""):
            with self.subTest(bad), self.assertRaises(ie.NotPublic):
                ie.get(bad)
        self.assertEqual(self.asked, [])

    def test_name_inside(self):
        """a public name that points into this network, and a name that nobody knows"""
        with unittest.mock.patch.object(ie.socket, "getaddrinfo", lambda *a, **k: OUT + [(2, 1, 6, "", ("10.0.0.5", 443))]), self.assertRaises(ie.NotPublic):
            ie.get("https://jobs.example.com/a")
        with unittest.mock.patch.object(ie.socket, "getaddrinfo", side_effect=OSError("no dns")), self.assertRaises(ie.NotPublic):
            ie.get("https://jobs.example.com/a")
        self.assertEqual(self.asked, [])

    def test_sent_on(self):
        """every address on the way is looked at first"""
        self.pages.update({"https://jobs.example.com/a": (302, "/b"), "https://jobs.example.com/b": (200, "the advert"),
                           "https://jobs.example.com/bad": (302, "http://169.254.169.254/latest"), "https://jobs.example.com/round": (302, "/round")})
        r = ie.get("https://jobs.example.com/a")
        self.assertEqual((r.text, r.url), ("the advert", "https://jobs.example.com/b"))
        for bad in ("bad", "round"):
            with self.subTest(bad), self.assertRaises(ie.NotPublic):
                ie.get("https://jobs.example.com/" + bad)
        self.assertNotIn("http://169.254.169.254/latest", self.asked)

    def test_adverts(self):
        """the two tools that open an advert go through it for a customer of GradHarbour"""
        patch = unittest.mock.patch.object(progress, "rules", lambda: True)
        patch.start()
        self.addCleanup(patch.stop)
        self.pages["https://jobs.example.com/bad"] = (302, "http://192.168.1.1/admin")
        for bad in ("http://127.0.0.1:8788/api/admin", "https://jobs.example.com/bad"):
            said = open_check.check(bad)
            self.assertEqual(said["status"], "unknown", said)
            self.assertIn("inside this network", said["reason"])
            with contextlib.redirect_stderr(io.StringIO()) as err:
                self.assertIsNone(jd_fetch.fetch(bad))
            self.assertIn("inside this network", err.getvalue())
        self.assertEqual([u for u in self.asked if "192.168" in u or "127.0" in u], [])
        self.pages["https://jobs.example.com/good"] = (200, "<h1>Role</h1>" + "<p>We look for a person who sells with care and writes well.</p>" * 40)
        self.assertIn("sells with care", jd_fetch.fetch("https://jobs.example.com/good"))


if __name__ == "__main__":
    unittest.main()
