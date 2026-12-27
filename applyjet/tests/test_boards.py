"""Tests of the employers' job boards: tools/board_readers.py, ats_boards.py, find_board.py, the order of the list and the open check of these systems.

  python tests/test_boards.py [-v]

Nothing goes out: every question ends in a stand-in. All employers, people and adverts are made up.
"""
import json, os, sys, threading, types, unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fakes import C, Case, Service, at, load  # noqa: E402  private folders, before a tool is loaded
import profile as P  # noqa: E402  tools/profile.py
import ats_boards, board_readers as R, companies, find_board, jd_fetch, open_check, requests, run_schedule, world  # noqa: E402,E401

DUBLIN = world.person({"home": "Dublin, Ireland", "places": ["Dublin, Ireland"], "rights": [{"cc": "IE", "may": True, "sponsor": True}]})
WEB = R.web
LONG = "You sell software to small companies and look after them. " * 12


class Answer:
    def __init__(self, body=b"", status=200, headers=None, url=""):
        self.content = body if isinstance(body, bytes) else body.encode("utf-8") if isinstance(body, str) else json.dumps(body).encode("utf-8")
        self.status_code, self.text, self.headers, self.ok, self.url = status, self.content.decode("utf-8"), headers or {}, status < 400, url

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"{self.status_code} Error")


class Board(Case):
    """self.site: {address without its query: an answer, a list of answers that go one after the other, or a function of the question}."""

    def setUp(self):
        super().setUp()
        self.site, self.asked, self.slept = {}, [], []

        def answer(url, said, headers):
            url, _, query = url.partition("?")
            self.asked.append(types.SimpleNamespace(url=url, said=said, query=query, headers=headers or {}))
            got = self.site.get(url, Answer(status=404))
            got = got.pop(0) if isinstance(got, list) and len(got) > 1 else got[0] if isinstance(got, list) else got
            got = got(said) if callable(got) else got
            if isinstance(got, Exception):
                raise got
            got.url = got.url or url
            return got
        get = lambda url, params=None, headers=None, timeout=None, **more: answer(url, params or {}, headers)
        post = lambda url, json=None, headers=None, timeout=None: answer(url, json, headers)
        for target, name, fn in ((R, "web", lambda: types.SimpleNamespace(get=get, post=post)), (requests, "get", get), (requests, "post", post), (R.time, "sleep", self.slept.append)):
            p = mock.patch.object(target, name, fn)
            p.start()
            self.addCleanup(p.stop)
        R._rules.clear()
        R._sites.clear()
        R.stop.clear()

    def read(self, system, slug, since="", me=DUBLIN, wanted=lambda title: "engineer" not in title.lower()):
        return list(R.READERS[system](slug, "Acme", R.Near(me, since, wanted)))

    def one(self, *a, **k):
        rows = self.read(*a, **k)
        self.assertEqual(len(rows), 1, rows)
        self.assertEqual(sorted(rows[0]), ["company", "location", "posted", "source", "text", "title", "url"])
        return [rows[0][k] for k in ("title", "location", "posted", "url", "text")]


class Manners(Board):
    def test_rules(self):
        """robots.txt: the group with our name, else *; the longest pattern decides."""
        text = "\ufeffUser-agent: otherbot\nDisallow: /\n\nUser-Agent: *\nDisallow: /api/ # not this\nAllow: /api/jobs$\nDisallow: /*?page=\nDisallow:\n"
        may = lambda url, name="applyjet": R.may_read(R.rules_of(text, name), "https://jobs.example" + url)
        self.assertEqual([may(u) for u in ("/api/x", "/api/jobs", "/api/jobs/1", "/list?page=2", "/list", "/")], [False, True, False, False, True, True])
        self.assertFalse(may("/list", "otherbot"))
        both = "User-agent: applyjet\nUser-agent: somebot\nDisallow: /a\nUser-agent: *\nDisallow: /"
        self.assertTrue(R.may_read(R.rules_of(both), "https://x.example/b"))
        self.assertFalse(R.may_read(R.rules_of(both), "https://x.example/a"))

    def test_who_may_not_is_not_asked(self):
        """No file: no rules. A no, or an answer that nobody understands: the list is not opened."""
        self.site["https://a.breezy.hr/json"] = Answer([])
        for robots, words in ((Answer("User-agent: *\nDisallow: /json"), "does not allow it"), (Answer(status=500), "could not be read"), (requests.ConnectionError("down"), "could not be read")):
            R._rules.clear()
            self.asked.clear()
            self.site["https://a.breezy.hr/robots.txt"] = robots
            with self.assertRaisesRegex(R.NotAllowed, words):
                self.read("breezy", "a")
            self.assertEqual([a.url for a in self.asked], ["https://a.breezy.hr/robots.txt"])
        for robots in (Answer(status=404), Answer("<!doctype html><p>Our jobs</p>"), Answer("")):
            R._rules.clear()
            self.site["https://a.breezy.hr/robots.txt"] = robots
            self.assertEqual(self.read("breezy", "a"), [])

    def test_pause(self):
        """429 gets one more try after the pause that the site asks for. A longer pause than we have, or a second 429: left alone."""
        self.site["https://a.breezy.hr/json"] = [Answer(status=429, headers={"Retry-After": "7"}), Answer([])]
        self.assertEqual(self.read("breezy", "a"), [])
        self.assertIn(7, self.slept)
        for headers in ({"Retry-After": "900"}, {}):
            self.asked.clear()
            self.site["https://b.breezy.hr/json"] = Answer(status=429, headers=headers)
            with self.assertRaises(requests.HTTPError):
                self.read("breezy", "b")
            self.assertEqual(sum(a.url.endswith("/json") for a in self.asked), 2 if not headers else 1)
        self.site["https://c.breezy.hr/json"] = [requests.ConnectionError("reset"), Answer([])]
        self.assertEqual(self.read("breezy", "c"), [])

    def test_moved_or_too_big(self):
        self.site["https://a.breezy.hr/json"] = Answer(status=302, headers={"Location": "https://elsewhere.example"})
        with self.assertRaisesRegex(OSError, "302"):
            self.read("breezy", "a")
        self.assertFalse([a for a in self.asked if "elsewhere" in a.url])
        self.site["https://a.breezy.hr/json"] = Answer("[" + " " * 50 + "]")
        with mock.patch.object(R, "BIGGEST", 40), self.assertRaisesRegex(OSError, "too big"):
            self.read("breezy", "a")

    def test_who_we_are(self):
        self.site["https://a.breezy.hr/json"] = Answer([])
        self.read("breezy", "a")
        self.assertTrue(all("ApplyJet" in a.headers["User-Agent"] and "Cookie" not in a.headers for a in self.asked))

    def test_one_line_for_each_thread(self):
        """The real one keeps no cookie."""
        s = Service(lambda r: (200, [], {"Set-Cookie": "sid=1; Path=/"}))
        self.addCleanup(s.close)
        a, b = WEB(), []
        t = threading.Thread(target=lambda: b.append(WEB()))
        t.start(); t.join()
        self.assertIs(a, WEB())
        self.assertIsNot(a, b[0])
        for _ in range(2):
            self.assertEqual(a.get(s.url, timeout=10).status_code, 200)
        self.assertFalse([r for r in s.sent() if "cookie" in r.headers])


class Words(Board):
    def test_day(self):
        cases = {"2026-12-18T09:00:00Z": "2026-12-18", "2026-12-18 09:00:00 UTC": "2026-12-18", "December  8, 2026": "2026-12-08", "Fri, 18 Dec 2026 09:00:00 +0000": "2026-12-18",
                 "Posted Today": "2026-12-20", "Posted Yesterday": "2026-12-19", "Posted 3 Days Ago": "2026-12-17", "Posted 30+ Days Ago": "2026-11-19", "": "", None: "", "soon": "", "Foo 99, 2026": ""}
        self.assertEqual({k: R.day(k) for k in cases}, cases)

    def test_plain(self):
        self.assertEqual(R.plain("&lt;p&gt;A team of <10 people &amp;amp; a dog&lt;/p&gt;<style>p{}</style><!-- no -->"), "A team of <10 people & a dog")
        self.assertEqual([R.way(x) for x in ("On-Site", "HYBRID", "fully_remote", "In person", None, "TELECOMMUTE?")], ["onsite", "hybrid", "remote", "onsite", "", ""])

    def test_xml(self):
        with self.assertRaisesRegex(ValueError, "entities"):
            R.xml(Answer('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'))
        self.assertEqual(R.xml(Answer("\ufeff\n<x>1</x>")).text, "1")


class Systems(Board):
    BASE = "https://acme.wd3.myworkdayjobs.com"

    def workday(self, facets, rows, adverts):
        api = f"{self.BASE}/wday/cxs/acme/Careers"
        self.site[f"{api}/jobs"] = lambda said: Answer({"facets": facets, "jobPostings": rows[said["offset"]:said["offset"] + 20]})
        for path, info in adverts.items():
            self.site[api + path] = Answer({"jobPostingInfo": info})

    def test_workday(self):
        """The filter for the country goes into the question; only a wanted title of the last days is opened; an advert that was withdrawn is left out."""
        lands = [{"facetParameter": "locationHierarchy1", "descriptor": "Location Country", "values": [{"descriptor": "Ireland", "id": "ie"}, {"descriptor": "Germany", "id": "de"}]}]
        rows = [{"title": t, "externalPath": f"/job/{n}", "locationsText": "2 Locations", "postedOn": "Posted 2 Days Ago"} for n, t in enumerate(("Account Manager", "Software Engineer", "Sales Lead"))]
        rows.append({**rows[0], "externalPath": "/job/old", "postedOn": "Posted 30+ Days Ago"})
        self.workday(lands, rows, {"/job/0": {"title": "Account Manager", "location": "Dublin", "additionalLocations": ["Cork"], "country": {"descriptor": "Ireland"}, "startDate": "2026-12-18",
                                              "jobDescription": "<p>You sell.</p>", "remoteType": "Hybrid", "externalUrl": f"{self.BASE}/Careers/job/0"}, "/job/2": {"title": "Sales Lead", "canApply": False}})
        self.assertEqual(self.one("workday", "acme.wd3/Careers", since="2026-12-13"),
                         ["Account Manager", "Hybrid, Dublin; Hybrid, Cork", "2026-12-18", f"{self.BASE}/Careers/job/0", "You sell."])
        asked = [a.said["appliedFacets"] for a in self.asked if a.url.endswith("/jobs")]
        self.assertEqual(asked, [{}, {"locationHierarchy1": ["ie"]}])
        self.assertFalse([a for a in self.asked if a.url.endswith(("/job/1", "/job/old"))])

    def test_workday_places(self):
        """Without a country in the filter its offices are looked at, and nothing is asked when none is at a wanted place."""
        near = R.Near(DUBLIN)
        office = lambda *names: [{"facetParameter": "locationMainGroup", "values": [{"facetParameter": "locations", "descriptor": "Locations", "values": [{"descriptor": n, "id": n} for n in names]}]}]
        self.assertEqual(R.workday_filter(office("Dublin, Ireland", "Berlin, Germany"), near), {"locations": ["Dublin, Ireland"]})
        self.assertEqual(R.workday_filter(office("Berlin, Germany"), near), {})
        self.assertIsNone(R.workday_filter([{"facetParameter": "timeType", "values": [{"descriptor": "Full time", "id": "1"}]}], near))
        self.workday(office("Berlin, Germany"), [{"title": "Account Manager", "externalPath": "/job/0"}], {})
        self.assertEqual(self.read("workday", "acme.wd3/Careers"), [])
        self.assertEqual(sum(a.url.endswith("/jobs") for a in self.asked), 1)
        for bad in ("acme", "acme.wd3/", "acme.evil.example/x", "acme.wd3/../x"):
            with self.assertRaises(ValueError):
                self.read("workday", bad)

    def test_workday_pages(self):
        """It goes on until a page is not full, and stops when a page only repeats the one before."""
        rows = [{"title": "Software Engineer", "externalPath": f"/job/{n}", "locationsText": "Dublin", "postedOn": "Posted Today"} for n in range(45)]
        self.workday([], rows, {})
        self.assertEqual(self.read("workday", "acme.wd3/Careers"), [])
        self.assertEqual([a.said["offset"] for a in self.asked if a.url.endswith("/jobs")], [0, 20, 40])
        self.asked.clear()
        self.site[f"{self.BASE}/wday/cxs/acme/Careers/jobs"] = lambda said: Answer({"jobPostings": rows[:20]})
        self.read("workday", "acme.wd3/Careers")
        self.assertEqual(len([a for a in self.asked if a.url.endswith("/jobs")]), 2)

    def test_workable(self):
        """One job in two towns comes twice in its list."""
        job = {"title": "Account Manager", "shortcode": "AB12CD34", "url": "https://apply.workable.com/j/AB12CD34", "published_on": "2026-12-18", "description": "<p>You sell.</p>", "telecommuting": False}
        self.site["https://apply.workable.com/api/v1/widget/accounts/acme"] = Answer({"jobs": [
            {**job, "city": "Dublin", "country": "Ireland", "locations": [{"city": "Dublin", "region": "County Dublin", "country": "Ireland"}, {"city": "Secret", "hidden": True}]},
            {**job, "city": "Cork", "country": "Ireland"}, {**job, "shortcode": "X", "title": "Software Engineer"}]})
        self.assertEqual(self.one("workable", "acme"), ["Account Manager", "Dublin, County Dublin, Ireland; Cork, Ireland", "2026-12-18", job["url"], "You sell."])

    def test_personio(self):
        """Two addresses: .de, else .com."""
        self.site["https://acme.jobs.personio.com/xml"] = Answer(
            "<workzag-jobs><position><id>7</id><office>Dublin</office><additionalOffices><office>Cork</office></additionalOffices><name>Account Manager</name><createdAt>2026-12-18T08:00:00+00:00</createdAt>"
            "<jobDescriptions><jobDescription><name>Your tasks</name><value><![CDATA[<ul><li>You sell.</li></ul>]]></value></jobDescription></jobDescriptions></position></workzag-jobs>")
        self.assertEqual(self.one("personio", "acme"), ["Account Manager", "Dublin; Cork", "2026-12-18", "https://acme.jobs.personio.com/job/7?language=en", "Your tasks You sell."])

    def test_recruitee(self):
        offer = "<offer><title>{}</title><published_at>2026-12-18 08:00:00 UTC</published_at><city>Dublin</city><country>Ireland</country><hybrid>true</hybrid><careers_url>https://acme.example/o/1</careers_url>" \
                "<description>&lt;p&gt;You sell.&lt;/p&gt;</description><requirements>&lt;p&gt;Irish.&lt;/p&gt;</requirements></offer>"
        self.site["https://acme.recruitee.com/api/feeds/offers.xml"] = Answer(f"<offers>{offer.format('Account Manager')}{offer.format('Office Manager (Sample)')}</offers>")
        self.assertEqual(self.one("recruitee", "acme"), ["Account Manager", "Hybrid, Dublin, Ireland", "2026-12-18", "https://acme.example/o/1", "You sell. Irish."])
        self.site["https://acme.recruitee.com/api/feeds/offers.xml"] = Answer("<html/>")
        with self.assertRaisesRegex(OSError, "no list"):
            self.read("recruitee", "acme")

    def test_teamtailor(self):
        """An employer's own address, a second page, and the same job never twice."""
        item = lambda n, title: (f"<item><title>{title}</title><link>https://careers.acme.example/jobs/{n}</link><pubDate>Fri, 18 Dec 2026 08:00:00 +0000</pubDate><remoteStatus>hybrid</remoteStatus>"
                                 f"<description>&lt;p&gt;You sell.&lt;/p&gt;</description><tt:locations><tt:location><tt:city>Dublin</tt:city><tt:country>Ireland</tt:country></tt:location></tt:locations></item>")
        feed = lambda items: Answer(f'<rss xmlns:tt="https://teamtailor.example"><channel>{"".join(items)}</channel></rss>')
        full = [item(n, "Software Engineer") for n in range(100)]
        self.site["https://careers.acme.example/jobs.rss"] = lambda said: feed(full if not said else [full[3], item(200, "Account Manager")])
        self.assertEqual(self.one("teamtailor", "careers.acme.example"), ["Account Manager", "Hybrid, Dublin, Ireland", "2026-12-18", "https://careers.acme.example/jobs/200", "You sell."])
        self.assertEqual([a.said for a in self.asked if a.url.endswith(".rss")], [{}, {"offset": 100}])

    def test_bamboohr(self):
        """Only an advert at a wanted place is opened: its text and its day stand there."""
        base = "https://acme.bamboohr.com/careers"
        self.site[base + "/list"] = Answer({"result": [{"id": 7, "jobOpeningName": "Account Manager", "locationType": "2", "atsLocation": {"city": "Dublin", "country": "Ireland"}},
                                                       {"id": 8, "jobOpeningName": "Account Manager", "atsLocation": {"city": "Berlin", "country": "Germany"}}]})
        self.site[base + "/7/detail"] = Answer({"result": {"jobOpening": {"datePosted": "2026-12-18", "description": "<p>You sell.</p>"}}})
        self.assertEqual(self.one("bamboohr", "acme"), ["Account Manager", "Hybrid, Dublin, Ireland", "2026-12-18", base + "/7", "You sell."])
        self.assertFalse([a for a in self.asked if "/8/" in a.url])

    def test_breezy(self):
        self.site["https://acme.breezy.hr/json"] = Answer([{"name": "Account Manager", "url": "https://acme.breezy.hr/p/1", "published_date": "2026-12-18T08:00:00Z",
                                                            "location": {"city": "Dublin", "country": {"name": "Ireland"}, "remote_details": {"value": "hybrid"}}}])
        self.assertEqual(self.one("breezy", "acme"), ["Account Manager", "Hybrid, Dublin, Ireland", "2026-12-18", "https://acme.breezy.hr/p/1", ""])

    def test_hirehive(self):
        job = {"title": "Account Manager", "location": "Dublin", "country": {"name": "Ireland"}, "hosted_url": "https://acme.hirehive.com/1", "published_date": "2026-12-18", "description": {"html": "<p>You sell.</p>"}}
        self.site["https://acme.hirehive.com/api/v2/jobs"] = lambda said: Answer({"items": [job] if said["page"] == 2 else [], "meta": {"has_next_page": said["page"] < 2}})
        self.assertEqual(self.one("hirehive", "acme"), ["Account Manager", "Dublin, Ireland", "2026-12-18", "https://acme.hirehive.com/1", "You sell."])

    def test_hibob(self):
        self.site["https://acme.careers.hibob.com/api/job-ad"] = Answer({"jobAdDetails": [{"id": "x1", "title": "Account Manager", "site": "Dublin", "country": "Ireland", "publishedAt": "2026-12-18", "workspaceType": "Hybrid",
                                                                                           "description": "<p>You sell.</p>", "requirements": "<p>Irish.</p>"}]})
        self.assertEqual(self.one("hibob", "acme"), ["Account Manager", "Hybrid, Dublin, Ireland", "2026-12-18", "https://acme.careers.hibob.com/jobs/x1", "You sell. Irish."])
        self.assertEqual(self.asked[-1].headers["companyidentifier"], "acme")

    def test_amazon(self):
        """Only the countries of the wanted places are asked."""
        self.site["https://www.amazon.jobs/en/search.json"] = Answer({"hits": 1, "jobs": [{"title": "Account Manager", "normalized_location": "Dublin, IRL", "job_path": "/en/jobs/1/account-manager",
                                                                                          "posted_date": "December 18, 2026", "description": "You sell.", "basic_qualifications": "- Irish"}]})
        self.assertEqual(self.one("amazon", "jobs"), ["Account Manager", "Dublin, Ireland", "2026-12-18", "https://www.amazon.jobs/en/jobs/1/account-manager", "You sell. - Irish"])
        self.assertEqual([a.said["normalized_country_code[]"] for a in self.asked if a.said], ["IRL"])

    def test_google(self):
        feed = "https://www.google.com/about/careers/applications/jobs/feed.xml"
        job = lambda n, *lands: f"<job><jobid>{n}</jobid><title>Account Manager</title><published>2026-12-18T08:00:00Z</published><description>You sell.</description><locations>" + \
            "".join(f"<location><city>{c}</city><country>{l}</country></location>" for c, l in lands) + "</locations></job>"
        self.site[feed] = Answer(f"<jobs>{job(1, ('Berlin', 'DE'), ('Dublin', 'IE'))}{job(2, ('Berlin', 'DE'))}</jobs>")
        self.assertEqual(self.one("google", "jobs"), ["Account Manager", "Dublin, Ireland; Berlin, Germany", "2026-12-18",
                                                      "https://www.google.com/about/careers/applications/jobs/results/1", "You sell."])

    def test_tiktok(self):
        self.site["https://api.lifeattiktok.com/api/v1/public/supplier/search/job/posts"] = Answer({"code": 0, "data": {"job_post_list": [
            {"id": "9", "title": "Account Manager", "description": "You sell.", "requirement": "Irish.", "city_info": {"en_name": "Dublin", "parent": {"en_name": "Ireland"}}}]}})
        self.assertEqual(self.one("tiktok", "CT_1"), ["Account Manager", "Dublin, Ireland", "", "https://lifeattiktok.com/search/9", "You sell. Irish."])
        self.site["https://api.lifeattiktok.com/api/v1/public/supplier/search/job/posts"] = Answer({"code": 7})
        with self.assertRaisesRegex(OSError, "error 7"):
            self.read("tiktok", "CT_1")

    def test_all_are_tested(self):
        self.assertEqual({n[5:] for n in dir(Systems) if n[5:] in R.READERS}, set(R.READERS))


class Scan(Board):
    def setUp(self):
        super().setUp()
        self.site["https://acme.breezy.hr/json"] = Answer([{"name": t, "url": f"https://acme.breezy.hr/{n}", "published_date": d, "location": {"city": "Dublin"}}
                                                           for n, (t, d) in enumerate((("Account Manager", "2026-12-18"), ("Account Manager", "2026-01-02"), ("Software Engineer", "2026-12-18")))])
        p = mock.patch.object(companies, "MORE", {"breezy": {"acme": "Acme", "gone": "Gone Ltd"}, "hibob": {"other": "Other"}})
        q = mock.patch.object(ats_boards, "boards", companies.boards)
        for x in (p, q):
            x.start(); self.addCleanup(x.stop)

    def test_scan(self):
        """The rows of the chosen systems, and one line about the boards that did not answer."""
        code, out = self.run_tool(lambda a: [print(j["title"], j["posted"]) for j in ats_boards.scan(7, me=DUBLIN, only={"breezy"})] and 0)
        self.assertIn("Account Manager 2026-12-18", out)
        self.assertEqual(out.count("Account Manager"), 1)
        self.assertFalse([a for a in self.asked if "breezy" not in a.url])
        self.assertIn("skip 1 of 2 job boards: breezy:gone", self.err)
        self.assertTrue(R.stop.is_set())
        self.assertEqual(len(list(ats_boards.scan(7, all_roles=True, me=DUBLIN, only={"breezy"}))), 2)

    def test_switches(self):
        self.assertEqual(ats_boards.switched_on(), {"greenhouse", "ashby", "lever", *R.READERS})
        C.put("sources.sites.boards.on", False)
        C.put("sources.sites.lever.on", False)
        self.assertEqual(ats_boards.switched_on(), {"greenhouse", "ashby"})
        C.put("sources.sites.boards.on", None)
        C.put("sources.sites.lever.on", None)

    def test_own_boards(self):
        """targets.boards of the profile: one line for each employer."""
        with mock.patch.object(P, "load", lambda *a: {"targets": {"boards": ["greenhouse:acme=Acme Ltd", "breezy:own", "nonsense"]}}):
            b = companies.boards()
        self.assertEqual((b["greenhouse"]["acme"], b["breezy"]["own"], b["breezy"]["acme"]), ("Acme Ltd", "own", "Acme"))
        self.assertNotIn("nonsense", b)

    def test_time(self):
        """A board that takes too long is named, and the others are not lost."""
        wait = threading.Event()
        self.addCleanup(wait.set)
        self.site["https://other.careers.hibob.com/api/job-ad"] = lambda said: wait.wait(20) and Answer({"jobAdDetails": []})
        with mock.patch.object(ats_boards, "LONGEST", 1.5):
            code, out = self.run_tool(lambda a: print(len(list(ats_boards.scan(7, me=DUBLIN, only={"breezy", "hibob"})))))
        self.assertRegex(out, r"(?s)^1\b|\n1\b")
        self.assertIn("hibob:other", self.err)

    def test_greenhouse_place(self):
        """A place that says only "Hybrid" is looked up in the fields of the employer, then in the offices."""
        w = lambda j: ats_boards._where(*ats_boards._greenhouse_places(j))
        self.assertEqual(w({"location": {"name": "Hybrid"}, "metadata": [{"name": "Job Location", "value": ["Dublin, Ireland"]}], "offices": [{"name": "Paris"}]}), "Hybrid, Dublin, Ireland")
        self.assertEqual(w({"location": {"name": "Hybrid"}, "offices": [{"name": "EMEA hub", "location": "Cork, Ireland"}]}), "Hybrid, Cork, Ireland")
        self.assertEqual((w({"location": {"name": "Dublin"}, "offices": [{"name": "Paris"}]}), w({"location": {"name": "Hybrid"}}), w({})), ("Dublin", "Hybrid", ""))


class Order(Board):
    def test_years(self):
        cases = {"You have 3+ years of experience in sales": 3, "Minimum of five (5) years' experience": 5, "2-4 years in a similar role": 2, "8+ years": 8, "Experience: 6 years": 6,
                 "5 years preferred. At least 3 years of sales experience.": 3, "7 years of experience would be an advantage": None, "We have over 20 years of experience in energy": None,
                 "Up to 2 years of experience": None, "Our company has 15 years experience": None, "Must be 18 years old": None, "A 5 year plan": None, "In the next 3 years you grow": None, "": None, None: None}
        self.assertEqual({k: companies.years_asked(k) for k in cases}, cases)

    def test_rank(self):
        """The wanted title, the town, a favourite employer and the day. A lone "manager" is no match."""
        with mock.patch.object(companies, "client_says", lambda *a: ["Account Manager", "Sales Development Representative"]), mock.patch.object(companies, "keywords", lambda: []), \
                mock.patch.object(companies, "is_top", lambda c: c == "Acme"):
            r = lambda title, place="", posted="", company="X": companies.rank({"title": title, "location": place, "posted": posted, "company": company}, DUBLIN)
            self.assertEqual(r("Senior Account Manager", "Dublin, Ireland", "2026-12-19", "Acme"), (6, '"Account Manager", Dublin, priority employer, new'))
            self.assertEqual([r(t)[0] for t in ("SDR", "Account Director", "Office Manager", "Chef", "Key Account Manager - Dublin")], [3, 1, 0, 0, 3])
            self.assertEqual([r("Chef", posted=d)[0] for d in ("2 days ago", "5 days ago", "3 hours ago", "2026-12-10", "2026-12-25")], [1, 0, 1, 0, 0])

    def test_every_board_has_a_reader(self):
        """The lists in tools/companies.py: a known system, a slug that its reader takes, and a name."""
        for system, found in companies.boards().items():
            self.assertIn(system, {"greenhouse", "ashby", "lever", *R.READERS})
            for slug, name in found.items():
                self.assertTrue(name and slug == slug.strip())
                if system == "workday":
                    self.assertRegex(slug, r"^[a-z0-9_-]+(\.wd\d{0,3})?/[\w-]+$")


class Finder(Board):
    PAGE = '<a href="https://jobs.ashbyhq.com/Acme%20Ltd/1">Jobs</a> <a href="https://jobs.ashbyhq.com/Acme%20Ltd">All</a> <script>"https:\\/\\/apply.workable.com\\/api\\/v3"</script>'

    def test_addresses(self):
        cases = {"https://boards.greenhouse.io/embed/job_board?for=acme": ("greenhouse", "acme"), "https://job-boards.eu.greenhouse.io/acme/jobs/1": ("greenhouse", "acme"),
                 "https://jobs.lever.co/acme/1": ("lever", "acme"), "https://apply.workable.com/acme/j/AB": ("workable", "acme"), "https://acme.jobs.personio.de/xml": ("personio", "acme"),
                 "https://acme.wd3.myworkdayjobs.com/en-US/Careers/job/1": ("workday", "acme.wd3/Careers"), "https://careers-acme.bamboohr.com/careers": ("bamboohr", "careers-acme"),
                 "https://acme.careers.hibob.com/jobs": ("hibob", "acme")}
        self.assertEqual({u: find_board.boards_in(u)[0] for u in cases}, cases)
        self.assertEqual(find_board.boards_in(self.PAGE), [("ashby", "Acme Ltd")])
        self.assertEqual(find_board.boards_in("https://www.bamboohr.com/jobs https://app.breezy.hr https://acme.example"), [])
        self.assertEqual({find_board.key(n) for n in ("Acme Ltd", "ACME, Inc.", "Acme (Ireland)", "The Acmé Group")}, {"acme"})

    def test_steps(self):
        """Their own site first, then the register, then a guess. A guess is not added by itself."""
        ashby = {"jobs": [{"title": "Account Manager", "location": "Dublin", "jobUrl": "u1"}, {"title": "Chef", "location": "Berlin, Germany", "jobUrl": "u2"}]}
        self.site.update({"https://acme.example": Answer("<p>Hello</p>"), "https://acme.example/careers": Answer(self.PAGE), "https://api.ashbyhq.com/posting-api/job-board/Acme Ltd": Answer(ashby)})
        self.assertEqual(find_board.find("Acme", "acme.example", DUBLIN), [{"board": "ashby:Acme Ltd", "how": "on their site", "jobs": 2, "near": 1}])
        line = json.dumps({"name": "Acme Limited", "board": "acme1", "careers_url": "https://boards.greenhouse.io/acme1"})
        old = json.dumps({"name": "Acme", "board": "gone", "careers_url": "https://boards.greenhouse.io/gone", "retired": True})
        self.site[find_board.REGISTER.format(system="greenhouse", letter="a")] = Answer(f"{old}\n{line}\n")
        jobs = {"jobs": [{"title": "Account Manager", "location": {"name": "Dublin"}, "absolute_url": "u"}]}
        self.site["https://boards-api.greenhouse.io/v1/boards/acme1/jobs"] = Answer(jobs)
        self.assertEqual(find_board.find("Acme", me=DUBLIN), [{"board": "greenhouse:acme1", "how": "in the register", "jobs": 1, "near": 1}])
        self.assertFalse([a for a in self.asked if "acme" in a.url and "githubusercontent" in a.url])                    # only the first letter goes out
        self.site["https://boards-api.greenhouse.io/v1/boards/bright/jobs"] = Answer(jobs)
        self.assertEqual([r["how"] for r in find_board.find("Bright", me=DUBLIN)], ["guessed"])
        self.assertEqual(find_board.find("Nobody", me=DUBLIN), [])

        def run(*argv):
            with mock.patch.object(sys, "argv", ["find_board.py", *argv]):
                return self.run_tool(lambda a: find_board.main())
        before = open(at("profile", "candidate.json"), encoding="utf-8").read()
        try:
            code, out = run("Bright", "--add")
            self.assertIn("not added", out)
            self.assertNotIn("boards", load(at("profile", "candidate.json"))["targets"])
            code, out = run("Bright", "--add", "--take-guessed")
            self.assertEqual(load(at("profile", "candidate.json"))["targets"]["boards"], ["greenhouse:bright=Bright"])
            self.assertEqual(companies.boards()["greenhouse"]["bright"], "Bright")
            self.assertIn("asked already", run("Bright", "--add", "--take-guessed")[1])
            self.assertEqual(run("Nobody")[0], 1)
        finally:
            with open(at("profile", "candidate.json"), "w", encoding="utf-8") as f:
                f.write(before)
            P._cache.clear()


class Open(Board):
    def check(self, url):
        r = open_check.check(url)
        return r["status"], r["method"]

    def test_workable(self):
        api = "https://apply.workable.com/api/v2/accounts/acme/jobs/"
        self.site.update({api + "AB12CD34": Answer({"title": "Account Manager", "state": "published", "description": LONG, "requirements": "<li>Irish</li>"}), api + "EF56GH78": Answer({"state": "archived"}),
                          "https://apply.workable.com/j/AB12CD34": Answer("<p></p>", url="https://apply.workable.com/acme/j/AB12CD34/"),
                          "https://apply.workable.com/j/ZZ999999": Answer("<p></p>", url="https://apply.workable.com/oops")})
        self.assertEqual([self.check("https://apply.workable.com/" + u) for u in ("acme/j/AB12CD34/", "j/AB12CD34", "acme/j/EF56GH78", "acme/j/NN000000", "j/ZZ999999")],
                         [("open", "workable-api")] * 2 + [("closed", "workable-api")] * 3)
        text = jd_fetch.fetch("https://apply.workable.com/j/AB12CD34")
        self.assertTrue(text.startswith("Account Manager\n\nYou sell") and text.endswith("Irish"), text)

    def test_bamboohr_and_workday(self):
        self.site["https://acme.bamboohr.com/careers/7/detail"] = Answer({"result": {"jobOpening": {"jobOpeningName": "Account Manager", "description": LONG}}})
        self.assertEqual([self.check(f"https://acme.bamboohr.com/careers/{n}") for n in (7, 8)], [("open", "bamboohr-api"), ("closed", "bamboohr-api")])
        self.assertTrue(jd_fetch.fetch("https://acme.bamboohr.com/careers/7").startswith("Account Manager\n\nYou sell"))
        base, api = "https://my-acme.wd3.myworkdayjobs.com", "https://my-acme.wd3.myworkdayjobs.com/wday/cxs/my_acme/Careers/job/Dublin/"
        self.site.update({api + "AM_1": Answer({"jobPostingInfo": {"title": "Account Manager", "jobDescription": LONG}}), api + "AM_2": Answer({"errorCode": "S22"}, 403)})
        self.assertEqual([self.check(f"{base}/en-US/Careers/job/Dublin/AM_{n}?source=x") for n in (1, 2)], [("open", "workday-cxs"), ("closed", "workday-cxs")])
        self.assertTrue(jd_fetch.fetch(f"{base}/Careers/job/Dublin/AM_1").startswith("Account Manager\n\nYou sell"))

    def test_words(self):
        """What closes a job, in five languages, and what only sounds like it."""
        page = lambda text: open_check.decide_page("https://x.example/job/12345", 200, "https://x.example/job/12345", f"<p>{text}</p><a>Apply now</a>")[0]
        closed = ("This role is no longer available", "The posting has now been filled.", "Sorry, this position has been filled", "Applications have closed", "This job posting has expired", "You cannot apply for this appointment",
                  "The job you are looking for may have closed", "Job not found", "The page you are looking for doesn't exist", "Closed on 12 December", "The deadline for applications has passed", "Diese Stelle ist leider nicht mehr verfügbar",
                  "Deze vacature is niet meer beschikbaar", "Cette offre n'est plus disponible", "Esta oferta cerrada")
        still = ("Open until the position has been filled", "If this job is no longer available, look at our other jobs", "Applications closed? Ask us", "We review applications once applications have closed", "We want you to fill this position")
        self.assertEqual([t for t in closed if page(t) != "closed"], [])
        self.assertEqual([t for t in still if page(t) != "open"], [])

    def test_page(self):
        """A check for robots, the record for search engines and its last day."""
        u = "https://x.example/job/12345"
        ld = lambda **more: '<script type="application/ld+json">' + json.dumps({"@graph": [{"@type": "JobPosting", "title": "Account Manager", "description": f"<p>{LONG * 2}</p>", **more}]}) + "</script><p>Menu</p>"
        d = lambda page, final=u: open_check.decide_page(u, 200, final, page)[0]
        self.assertEqual([d("<p>Just a moment... Verify you are human</p><a>Apply now</a>"), d(ld()), d(ld(validThrough="2099-01-01T00:00")), d(ld(validThrough="2026-01-01") + "<a>Apply now</a>"), d("<p>Menu</p>")],
                         ["unknown", "open", "open", "unknown", "unknown"])
        self.assertEqual(open_check.record("<script type='application/ld+json'>{broken</script>"), {})
        self.site[u] = Answer(ld() + "<p>Other jobs: Chef, Baker</p>" * 90)
        text = jd_fetch.direct(u)
        self.assertTrue(text.startswith("Account Manager\n\nYou sell") and "Baker" not in text, text[:200])


if __name__ == "__main__":
    unittest.main()
