"""Every employer that has a job for our customers now (gradharbour/open_list.py), and the reader of the files that say so (gradharbour/parquet.py).

  python tests/test_open_list.py [-v]

Nothing goes out: every question ends in a stand-in, and every employer is made up. The files are written here in the form of the real ones.
"""
import contextlib
import gzip
import io
import json
import os
import re
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "gradharbour")]
from test_boards import Answer, Board as Web  # noqa: E402  the stand-in for the internet, with private folders before a tool is loaded
import parquet_writer as W  # noqa: E402

sys.path.append(os.path.join(os.path.dirname(HERE), "gradharbour"))
import board_readers as R  # noqa: E402
import open_list as O  # noqa: E402
import parquet as Q  # noqa: E402
import same_words  # noqa: E402
import world  # noqa: E402

AT = O.HOME.rsplit("/", 1)[0]
IRELAND, LONDON = ("Dublin", "IE"), ("London", "GB")
ROWS = {"title": ["Data Analyst", None, "Chef", "Chef", "Ingénieur"] * 7, "count": [1, 2, None, -4, 5_000_000_000] * 7, "remote": [True, None, False, True, True] * 7, "empty": [None] * 35}
SAMPLE = "You look after our guests and the kitchen, every day. " * 8


def table(data):
    return Q.Table(lambda a, b: data[a:b], len(data))


class Files(unittest.TestCase):
    def test_what_was_written_is_what_is_read(self):
        """every packing and every way of writing that the open list has used"""
        for codec in W.CODEC:
            for words in (False, True):
                for v2 in (False, True):
                    with self.subTest(codec=codec, words=words, v2=v2):
                        t, out = table(W.file(ROWS, group=10, codec=codec, words=words, v2=v2)), {n: [] for n in ROWS}
                        for g in range(len(t.groups)):
                            for n, values in t.read(g, list(ROWS)).items():
                                out[n] += values
                        self.assertEqual((t.rows, out), (35, ROWS))

    def test_broken_files(self):
        """no file of this kind, a page that was damaged on the way, and a page that says that it is a gigabyte: an error, never a wrong value"""
        for data in (b"", b"<html>moved</html>" * 9, b"PAR1" + b"\xff" * 40 + b"\x28\0\0\0PAR1", b"PAR1\xff\xff\xff\x7fPAR1"):
            with self.assertRaises(ValueError):
                table(data)
        good = W.file({"title": ["Chef", "Cook", "Data Analyst"]}, codec="none", words=False)
        with self.assertRaises(ValueError):
            table(good.replace(b"\x04\0\0\0Chef", b"\xff\xff\0\0Chef")).read(0, ["title"])
        with self.assertRaisesRegex(ValueError, "a page of"):
            Q._unpack(6, b"x", 1 << 30)

    def test_without_the_package(self):
        """zstandard is not installed: it says what to do"""
        data = W.file({"title": ["Chef"]})
        with mock.patch.dict(sys.modules, {"compression": None, "zstandard": None}), self.assertRaisesRegex(ImportError, "pip install -r requirements.txt"):
            table(data).read(0, ["title"])


class List(Web):
    """The open list as it is on a day, and the boards of the employers behind it."""

    def setUp(self):
        super().setUp()
        self.clock, self.dir, answer = 1_800_000_000.0, tempfile.mkdtemp(prefix="open_list_", dir=os.path.dirname(os.environ["APPLYJET_DATA"])), R.web().get
        for target, name, new in ((O.time, "time", lambda: self.clock), (O, "_path", lambda name: os.path.join(self.dir, name)), (O, "read_already", lambda: {"greenhouse:known"})):
            p = mock.patch.object(target, name, new)
            p.start()
            self.addCleanup(p.stop)
        self.site.update({f"https://{host}/robots.txt": Answer("User-agent: *\nAllow: /\n") for host in (
            "storage.stapply.ai", "boards-api.greenhouse.io", "api.eu.lever.co", "api.lever.co", "apply.workable.com", "zorg.recruitee.com")})

        def get(url, headers=None, **more):                  # only this stand-in gives pieces of a file
            got, piece = answer(url, headers=headers, **more), re.match(r"bytes=(\d+)-(\d+)$", (headers or {}).get("Range") or "")
            return types.SimpleNamespace(status_code=206, content=got.content[int(piece[1]):int(piece[2]) + 1], headers={}) if piece and got.ok else got
        p = mock.patch.object(R, "web", lambda: types.SimpleNamespace(get=get, post=None))
        p.start()
        self.addCleanup(p.stop)

    def files(self, boards=(), workable=(), **systems):
        """greenhouse=[(title, employer, (place, country), address[, day])], boards=[(system, slug, employer, address)], workable=[(employer, slug)]."""
        man = {"by_ats": {}, "by_ats_companies": {"workable": {"csv": f"{AT}/workable/companies.csv"}}}
        for system, rows in systems.items():
            raw = W.file({"url": [r[3] for r in rows], "description": ["x" * 90] * len(rows), "title": [r[0] for r in rows], "company": [r[1] for r in rows], "location": [r[2][0] for r in rows],
                          "country_iso": [r[2][1] for r in rows], "posted_at": [(r[4] if len(r) > 4 else "2026-12-15") + "T08:00:00+00:00" for r in rows], "is_remote": [r[2][0] == "Remote" for r in rows]}, group=3)
            self.site[f"{AT}/{system}/jobs.parquet"] = types.SimpleNamespace(status_code=200, ok=True, content=raw, url="", headers={})
            man["by_ats"][system] = {"parquet": f"{AT}/{system}/jobs.parquet", "parquet_size_bytes": len(raw)}
        raw = W.file({"ats": [b[0] for b in boards], "slug": [b[1] for b in boards], "name": [b[2] for b in boards], "url": [b[3] for b in boards]})
        self.site[f"{AT}/tenant_status.parquet"] = types.SimpleNamespace(status_code=200, ok=True, content=raw, url="", headers={})
        man["tenant_status"] = {"parquet": f"{AT}/tenant_status.parquet", "parquet_size_bytes": len(raw)}
        csv = "name,slug,url\n" + "".join(f"{n},{s},https://apply.workable.com/{s}\n" for n, s in workable)
        self.site[f"{AT}/workable/companies.csv"] = types.SimpleNamespace(status_code=200, ok=True, content=csv.encode(), url="", headers={}, raise_for_status=lambda: None)
        self.site[O.HOME] = Answer(man)

    def greenhouse(self, slug, *jobs):
        """[(title, place)] on the board of one employer."""
        self.site[f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"] = Answer({"jobs": [
            {"title": t, "absolute_url": f"https://boards.greenhouse.io/{slug}/jobs/{n}", "location": {"name": p}, "first_published": "2026-12-14T10:00:00Z", "content": SAMPLE} for n, (t, p) in enumerate(jobs, 1)]})

    def ask(self, *words, places=("Dublin, Ireland",), **more):
        return O.Ask(world.person({"places": list(places)}), words, **more)

    def scan(self, *asks, **more):
        self.err = io.StringIO()
        with contextlib.redirect_stderr(self.err):
            return [(j["company"], j["title"]) for j in O.scan(asks, **more)]

    def of_list(self):
        return [a.url for a in self.asked if a.url.startswith(AT)]

    def boards_asked(self):
        return [m[1] for a in self.asked for m in [re.match(r"https://boards-api\.greenhouse\.io/v1/boards/(\w+)/", a.url)] if m]

    def board(self, slug, n=1):
        return f"https://boards.greenhouse.io/{slug}/jobs/{n}"

    def test_who_is_hiring_and_what_their_board_says(self):
        """an employer nobody has on a list: found by title and place, and only what the employer's own board shows counts"""
        self.files(greenhouse=[("Head Chef", "Acme Hotels", IRELAND, self.board("acme")), ("Sous Chef", "Orbit", LONDON, self.board("orbit")), ("Nurse", "Lumen", IRELAND, self.board("lumen")),
                               ("Chef", "Gone", IRELAND, self.board("gone")), ("Chef", "Known", IRELAND, self.board("known")), ("Chef", "Old", IRELAND, self.board("old"), "2026-10-01")])
        self.greenhouse("acme", ("Head Chef", "Dublin, Ireland"), ("Pastry Chef", "Dublin, Ireland"), ("Waiter", "Dublin, Ireland"), ("Chef", "Paris, France"))
        self.greenhouse("gone", ("Porter", "Dublin, Ireland"))
        self.assertEqual(self.scan(self.ask("Chef")), [("Acme Hotels", "Head Chef"), ("Acme Hotels", "Pastry Chef")])
        self.assertEqual(sorted(self.boards_asked()), ["acme", "gone"])      # not the known one (it is read anyway), no other place, title or month
        self.assertEqual([a for a in self.asked if re.search("chef|dublin", f"{a.url} {a.query} {a.said}", re.I)], [])      # nothing about anybody goes out

    def test_kept_and_asked_again(self):
        """the list twice a day at most, a board once a day, and at once for somebody who looks for something else"""
        self.files(greenhouse=[("Chef", "Acme", IRELAND, self.board("acme")), ("Nurse", "Acme", IRELAND, self.board("acme", 2))])
        self.greenhouse("acme", ("Chef", "Dublin, Ireland"), ("Nurse", "Dublin, Ireland"))
        chef, nurse = self.ask("Chef"), self.ask("Nurse")
        self.assertEqual(self.scan(chef), [("Acme", "Chef")])
        n = len(self.asked)
        self.assertEqual((self.scan(chef), len(self.asked)), ([("Acme", "Chef")], n))
        self.assertEqual((sorted(self.scan(chef, nurse)), self.boards_asked()), ([("Acme", "Chef"), ("Acme", "Nurse")], ["acme", "acme"]))
        self.clock += O.LIST_TIME + 1
        lists = len(self.of_list())
        self.scan(chef, nurse)
        self.assertEqual((len(self.of_list()) > lists, len(self.boards_asked())), (True, 2))
        self.clock += O.BOARD_TIME
        self.greenhouse("acme", ("Nurse", "Dublin, Ireland"))
        self.assertEqual((self.scan(chef, nurse), len(self.boards_asked())), ([("Acme", "Nurse")], 3))      # the chef's job is gone
        with open(O._path("gradharbour-boards.json"), encoding="utf-8") as f:
            self.assertEqual({k for x in json.load(f).values() for k in x}, {"at", "for", "jobs"})            # who looks for what is not written down

    def test_one_customer_at_a_time(self):
        """a search for one customer keeps what the others asked for: nobody is asked again for them, and the next list has the countries of all of them"""
        self.files(greenhouse=[("Chef", "Acme", IRELAND, self.board("acme")), ("Nurse", "Acme", IRELAND, self.board("acme", 2)), ("Chef", "Orbit", LONDON, self.board("orbit"))])
        self.greenhouse("acme", ("Chef", "Dublin, Ireland"), ("Nurse", "Dublin, Ireland"))
        self.greenhouse("orbit", ("Chef", "London, United Kingdom"))
        people = {("Acme", "Chef"): self.ask("Chef"), ("Acme", "Nurse"): self.ask("Nurse"), ("Orbit", "Chef"): self.ask("Chef", places=("London, United Kingdom",))}
        have = lambda: [job in self.scan(one) for job, one in people.items()]  # noqa: E731
        self.assertEqual((have(), sorted(self.boards_asked())), ([True] * 3, ["acme", "acme", "orbit"]))
        n = len(self.asked)
        self.assertEqual((have(), len(self.asked)), ([True] * 3, n))
        self.clock += O.LIST_TIME + 1
        self.scan(people["Acme", "Chef"])
        n = len(self.of_list())
        self.assertEqual((have(), len(self.of_list())), ([True] * 3, n))

    def test_a_town_without_a_country(self):
        """a board that writes "Keswick, Cumbria": the list says that it is in England, so nobody who looks in Ireland gets it. What the list does not have yet waits"""
        self.files(greenhouse=[("Chef", "Acme", ("Keswick, Cumbria", "GB"), self.board("acme", 1)), ("Chef", "Acme", ("Longford", "IE"), self.board("acme", 2)), ("Chef", "Acme", ("Remote", "IE"), self.board("acme", 4))])
        self.greenhouse("acme", ("Chef", "Keswick, Cumbria"), ("Chef", "Longford"), ("Chef", "Bourn, Cambridgeshire"), ("Chef", ""))
        both = self.ask("Chef"), self.ask("Chef", places=("London, United Kingdom", "Leeds, United Kingdom"))
        with contextlib.redirect_stderr(io.StringIO()):
            got = [j["location"] for j in O.scan(both)]
        self.assertEqual(got, ["Keswick, Cumbria, United Kingdom", "Longford, Ireland", "Remote, Ireland"])
        self.assertEqual([R.Near(world.person({"places": ["Ireland"]})).place(p) for p in got], [False, True, True])

    def test_everybody_in_turn(self):
        """no time for all boards: each customer gets the next one with the newest job, and the rest comes with the next search"""
        self.files(greenhouse=[("Chef", f"Hotel {n}", IRELAND, self.board(f"hotel{n}"), f"2026-12-1{n}") for n in range(5)] + [("Nurse", "Ward", IRELAND, self.board("ward"), "2026-12-01")])
        for n in range(5):
            self.greenhouse(f"hotel{n}", ("Chef", "Dublin, Ireland"))
        self.greenhouse("ward", ("Nurse", "Dublin, Ireland"))
        two = self.ask("Chef"), self.ask("Nurse")
        self.scan(*two, most=2)
        self.assertEqual(sorted(self.boards_asked()), ["hotel4", "ward"])
        self.assertEqual(len(self.scan(*two, most=2)), 4)
        self.assertEqual(sorted(self.boards_asked()), ["hotel2", "hotel3", "hotel4", "ward"])

    def test_what_a_customer_never_gets(self):
        """a system that the team switched off for them, an employer where they never want to work, and a customer who named no role"""
        self.files(greenhouse=[("Chef", "Acme Hotels Ltd", IRELAND, self.board("acme"))], recruitee=[("Chef", "Zorg", IRELAND, "https://zorg.recruitee.com/o/chef")])
        self.greenhouse("acme", ("Chef", "Dublin, Ireland"))
        name = lambda x: x.lower().replace(" ltd", "")
        self.assertEqual(list(O.ask_first([self.ask("Chef", off={"boards"})], O.jobs({"IE"}))), ["greenhouse:acme"])
        self.assertEqual(list(O.ask_first([self.ask("Chef", never={"acme hotels"}, name=name)], O.jobs({"IE"}))), ["recruitee:zorg"])
        self.assertEqual((self.scan(self.ask()), self.boards_asked()), ([], []))

    def test_whose_board_it_is(self):
        """an address that does not name the board: by the employer's name when only one board has it, at Workable by where the address leads. Lever in Europe"""
        self.files(greenhouse=[("Chef", "Acme  Hotels", IRELAND, "https://acme.example/jobs?gh_jid=1"), ("Chef", "Twin", IRELAND, "https://twin.example/jobs?gh_jid=2")],
                   lever=[("Chef", "Lumen", IRELAND, "https://jobs.eu.lever.co/lumen/aa-bb")], workable=[], boards=[
                       ("greenhouse", "acmehotels", "Acme Hotels", self.board("acmehotels")), ("greenhouse", "twin1", "Twin", self.board("twin1")), ("greenhouse", "twin2", "Twin", self.board("twin2"))])
        man = json.loads(self.site[O.HOME].text)
        raw = W.file({"url": ["https://apply.workable.com/j/AA11", "https://apply.workable.com/j/BB22"], "title": ["Chef", "Chef"], "company": ["Belmond", "Two Names"], "location": ["Dublin", "Dublin"],
                      "country_iso": ["IE", "IE"], "posted_at": [None, None], "is_remote": [False, False]})
        self.site[f"{AT}/workable/jobs.parquet"] = types.SimpleNamespace(status_code=200, ok=True, content=raw, url="", headers={})
        man["by_ats"]["workable"] = {"parquet": f"{AT}/workable/jobs.parquet", "parquet_size_bytes": len(raw)}
        self.site[O.HOME] = Answer(man)
        self.site[f"{AT}/workable/companies.csv"] = types.SimpleNamespace(status_code=200, ok=True, url="", headers={}, raise_for_status=lambda: None,
                                                                         content=b"name,slug,url\nBelmond,belmond-hotels,x\nTwo Names,two-1,x\nTwo Names,two-2,x\n")
        self.assertEqual({(x[1], x[0]) for x in O.jobs({"IE"})}, {("Acme Hotels", "greenhouse:acmehotels"), ("Twin", ""), ("Lumen", "lever:eu/lumen"), ("Belmond", "workable:belmond-hotels"),
                                                                  ("Two Names", "workable:?https://apply.workable.com/j/BB22")})
        self.site["https://apply.workable.com/j/BB22"] = Answer(status=302, headers={"Location": "https://apply.workable.com/two-2/j/BB22/"})
        self.assertEqual(O._of_job("https://apply.workable.com/j/BB22"), "two-2")
        self.site["https://api.eu.lever.co/v0/postings/lumen"] = Answer([{"text": "Chef", "createdAt": 1_797_000_000_000, "categories": {"location": "Dublin, Ireland"}, "hostedUrl": "https://jobs.eu.lever.co/lumen/aa-bb", "descriptionPlain": SAMPLE}])
        self.assertIn(("Lumen", "Chef"), self.scan(self.ask("Chef")))

    def test_the_list_is_not_to_be_had(self):
        """down, moved, another form, no pieces: never the end of a run. The last copy does for three weeks"""
        chef = self.ask("Chef")
        self.assertEqual(self.scan(chef), [])
        self.assertIn("skip the open list of employers", self.err.getvalue())
        self.files(greenhouse=[("Chef", "Acme", IRELAND, self.board("acme"))])
        self.greenhouse("acme", ("Chef", "Dublin, Ireland"))
        good, man = self.site[O.HOME], json.loads(self.site[O.HOME].text)
        self.assertEqual(self.scan(chef), [("Acme", "Chef")])
        moved = {**man, "by_ats": {"greenhouse": {**man["by_ats"]["greenhouse"], "parquet": "https://evil.example/jobs.parquet"}}}
        for bad in (Answer(status=503), Answer({"jobs": []}), Answer("<html>"), Answer(moved), Answer({**man, "by_ats": {"greenhouse": {**man["by_ats"]["greenhouse"], "parquet_size_bytes": 400}}})):
            self.site[O.HOME] = bad
            self.clock += O.LIST_TIME + 1
            self.assertEqual(self.scan(chef), [("Acme", "Chef")])
            self.assertIn("skip the open list of employers", self.err.getvalue())
        self.assertFalse([a for a in self.asked if "evil" in a.url])
        self.clock += O.LIST_OLD
        self.assertEqual(self.scan(chef), [])
        self.site[O.HOME] = good
        with open(O._path("gradharbour-open-list.json.gz"), "wb") as f:
            f.write(b"no archive")
        self.assertEqual(self.scan(chef), [("Acme", "Chef")])        # a damaged copy is no copy
        self.site["https://storage.stapply.ai/robots.txt"] = Answer("User-agent: *\nDisallow: /\n")
        R._rules.clear()
        self.clock += O.LIST_TIME + 1
        n = len(self.of_list())
        self.scan(chef)
        self.assertEqual(len(self.of_list()), n)                     # the owner of the list says no: we stay out

    def test_a_board_that_does_not_answer(self):
        """one that is down has nothing today, and one that there was no time for is asked by the next search"""
        self.files(greenhouse=[("Chef", "Acme", IRELAND, self.board("acme")), ("Chef", "Down", IRELAND, self.board("down"))])
        self.greenhouse("acme", ("Chef", "Dublin, Ireland"))
        self.site["https://boards-api.greenhouse.io/v1/boards/down/jobs"] = Answer(status=500)
        self.assertEqual(self.scan(self.ask("Chef")), [("Acme", "Chef")])
        self.assertIn("2 boards of the open list: 1 did not answer, for 0 there was no time", self.err.getvalue())
        os.remove(O._path("gradharbour-boards.json"))
        address = "https://boards-api.greenhouse.io/v1/boards/acme/jobs"
        good, late = self.site[address], threading.Event()
        self.site[address] = lambda said: late.wait(5) and good
        self.assertEqual(self.scan(self.ask("Chef"), seconds=0.2), [])
        late.set()
        self.site[address] = good
        self.assertEqual(self.scan(self.ask("Chef")), [("Acme", "Chef")])


class Words(unittest.TestCase):
    def test_places(self):
        """a job at home counts in the country it names. "Remote" alone counts nowhere. The list gives the country that a text leaves out"""
        self.assertEqual(["IE" in O._lands(p) for p in ("Cork", "Ireland (Remote)", "Co. Meath, Ireland", "Remote", "", None, "Berlin")], [True, True, True, False, False, False, False])
        self.assertEqual([O._whole(*x) for x in (("Keswick, Cumbria", "GB", False), ("Cork", "IE", True), (None, "IE", True), ("Remote", "IE", True), ("", "", True), ("Dublin", "IE", False), ("Grimsby / Brigg, United Kingdom", "GB", False))],
                         ["Keswick, Cumbria, United Kingdom", "Remote, Cork", "Remote, Ireland", "Remote, Ireland", "", "Dublin", "Grimsby, United Kingdom; Brigg, United Kingdom"])

    def test_the_level(self):
        """the rule of the website: two steps away is another job"""
        for title, wants, off in (("Senior Accountant", "entry", 2), ("Head of Finance", "Entry or graduate", 4), ("Chief Marketing Officer", "entry", 4), ("Graduate Accountant", "entry", 0), ("Accountant", "entry", 0), ("Senior Accountant", "mid", 1),
                                  ("Junior Accountant", "senior", 2), ("Lead Generation Executive", "entry", 0), ("Senior Accountant", "", 0), ("Accounting Intern", "Mid-level", 2)):
            self.assertEqual(same_words.steps_off(title, wants), off, (title, wants))
        self.assertEqual(same_words.steps_off("Senior Accountant", "entry", ["Senior Accountant"]), 0)       # their own role says so

    def test_care_for_animals(self):
        self.assertEqual([same_words.for_animals("Animal Care Assistant", r) for r in (["Care Assistant"], ["Animal Care Assistant"], ["Veterinary Nurse"])], [True, False, False])
        self.assertFalse(same_words.for_animals("Care Assistant", ["Care Assistant"]))


if __name__ == "__main__":
    unittest.main()
