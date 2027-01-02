"""The ApplyJet app on a computer (gradharbour/desk.py, screen.py) without a browser: whose browser stays, what the window may ask, where windows stand, and what is
deleted. With real browsers and the made-up employers: node server/check-apply-window.mjs of the website.

  python tests/test_gradharbour_desk.py [name of a test ...]
"""
import contextlib
import http.client
import http.server
import json
import os
import pathlib
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base  # noqa: E402

import desk  # noqa: E402
import pc  # noqa: E402
import screen  # noqa: E402

CLOSED = {"hand": False, "work": False}
PEOPLE = [{"candidateId": "c-nora", "name": "Nora Byrne", "email": "nora@example.com", "applicationEmail": "nora.jobs@example.com"}, {"candidateId": "c-omar", "name": "", "email": "omar@example.com"}]


class Window(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        env = unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder.name, "USERPROFILE": folder.name, "HOME": folder.name})
        env.start()
        self.addCleanup(env.stop)
        for what, name in ((desk.webbrowser, "open"), (pc, "launch")):          # no test opens the browser of whoever sits here, or starts a program that stays
            real = unittest.mock.patch.object(what, name, side_effect=AssertionError(f"{name} in a test"))
            real.start()
            self.addCleanup(real.stop)
        self.home, self.people, self.told, self.site = pathlib.Path(folder.name), list(PEOPLE), [], {}
        test = self

        class Site(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path.startswith(("/api/agent/window", "/api/agent/as/")):
                    return self.window()
                self.send_response(200 if self.path == "/api/agent/roster" and test.people is not None else 401)
                self.end_headers()
                self.wfile.write(json.dumps({"people": test.people}).encode())

            def do_POST(self):
                self.window(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or "null"))
            do_PUT = do_PATCH = do_DELETE = do_POST

            def window(self, body=None):
                as_person = self.path.startswith("/api/agent/as/")          # told with its method: a person changes things there
                test.told.append((f"{self.command} {self.path.removeprefix('/api/agent/as/')}" if as_person else self.path.removeprefix("/api/agent/window"), body))
                status, said = test.site.get(test.told[-1][0], (404, {"error": "Not found."}))
                self.send_response(status)
                self.end_headers()
                self.wfile.write(said if isinstance(said, bytes) else json.dumps(said).encode())

            def log_message(self, *_):
                pass
        site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        self.box = desk.Here()
        self.box.note(name="desk", url=f"http://127.0.0.1:{site.server_port}", key_seen=time.time(), state="on")
        key = unittest.mock.patch.object(pc.Computer, "key", lambda *_: "gha_made-up") if hasattr(pc.Computer, "key") else None
        if key:
            key.start()
            self.addCleanup(key.stop)

    def fill(self, *people):
        """Both browsers of a customer, signed in."""
        for one in people:
            for use in desk.USES:
                pc.write(desk.Shelf(self.home).where(desk.short(one), use) / "Default" / "Cookies", "made up")

    def folders(self):
        return {x.name for x in (self.home / "people").iterdir()}

    @staticmethod
    def both(*people):
        return {desk.short(one) + end for one in people for end in ("", "-work")}

    def test_the_line_of_a_live_look(self):
        """the window may open a line to our own server and to no other, whatever stands in the address"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        for url, line in (("https://gradharbour.com", " wss://gradharbour.com"), ("http://127.0.0.1:8080/", " ws://127.0.0.1:8080"), ("https://a b; script-src *", ""), ("", ""), (None, "")):
            self.box.state["url"] = url
            self.assertEqual(window.line(), line, url)

    def test_real_customers(self):
        """the customers of the list, with the address they apply with. No form of theirs can be filled in here yet"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        said = window.state()
        self.assertEqual([(p["name"], p["email"], p["roles"], p["open"], p["kept"]) for p in said["people"]], [("Nora Byrne", "nora.jobs@example.com", [], CLOSED, False), ("omar@example.com", "omar@example.com", [], CLOSED, False)])
        self.assertEqual((said["practice"], said["name"], said["url"]), (False, "desk", self.box.state["url"]))
        self.assertEqual([s["key"] for s in said["sites"]][:3], ["linkedin", "indeed", "job-email"])
        for what, data in (("role", None), ("answers", {"person": "c-nora", "role": "x"}), ("hand", {"person": "c-nora", "site": "https://evil.example"}), ("hand", {"person": "somebody", "site": "linkedin"}),
                           ("signed", {"person": "c-nora", "site": "evil", "yes": True}), ("cdp", {"person": "c-nora", "messages": [{"id": 1, "method": "Target.getTargets"}]}), ("shut", {"person": "c-nora"}),
                           ("shut", {"person": "c-nora", "use": "both"}), ("place", {"person": "somebody", "how": "front"}), ("day", {"what": "sleep"}), ("rm", {})):
            with self.assertRaises(desk.Busy, msg=what):
                window.role("c-nora", "x") if what == "role" else window.do(what, data)
        window.do("signed", {"person": "c-nora", "site": "linkedin", "yes": True})
        self.assertEqual(window.state()["people"][0]["sites"], {"linkedin": time.strftime("%Y-%m-%d")})
        text = (self.home / "desk.json").read_text()
        for word in ("nora", "Nora", "example", "c-nora"):
            self.assertNotIn(word, text)
        window.do("signed", {"person": "c-nora", "site": "linkedin", "yes": False})
        self.assertEqual(json.loads((self.home / "desk.json").read_text()), {})
        self.fill("c-nora")
        self.assertEqual([p["kept"] for p in window.state()["people"]], [True, False])             # there is something to delete

    def desk(self, practice=False):
        window = desk.Desk(self.box)
        window.practice = practice                               # the made-up employers are in the packed program only
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        return window

    def test_roles_of_a_customer(self):
        """a real role comes from GradHarbour, only while it gives it. Its facts stay in this program, and only they answer a question. The window hears only which
        earlier jobs and schools no AI may read on a page"""
        role = {"id": "m-1", "company": "Aldermoor", "role": "Analyst", "url": "https://jobs.example.com/1"}
        first = {"id": "c-omar", "on": False, "facts": "check", "decide": 18, "write": 17, "cv": 0, "ready": 0, "board": 11}
        self.site.update({"": (200, {"live": True, "people": [{"id": "c-nora", "roles": [role]}], "next": [first]}), "/roles/m-1/cv": (200, b"%PDF-made-up"),
                          "/roles/m-1/open": (200, {"fields": [{"key": "first-name", "value": "Nora"}], "facts": {"facts": "### Night Manager | Example Hotel, Naas | 2019\n- Python", "advert": "Reports", "known": [["Q", "A"]]}})})
        window = self.desk()
        self.assertEqual([p["roles"] for p in window.state()["people"]], [[role], []])
        self.assertEqual([p["next"] for p in window.state()["people"]], [None, first])                             # what comes first, for who has no form yet
        self.assertEqual(window.role("c-nora", "m-1"), {"fields": [{"key": "first-name", "value": "Nora"}], "past": {"firms": ["Example Hotel"], "rest": ["Night Manager", "Example Hotel, Naas"]}})
        self.assertEqual(window.file("c-nora", "m-1", "cv"), b"%PDF-made-up")
        with self.assertRaises(KeyError):
            window.file("c-nora", "m-1", "../key")
        with unittest.mock.patch.object(desk.Here, "proven", lambda _, d: {"answers": d}):
            asked = window.answers("c-nora", {"role": "m-1", "questions": [{"id": "q"}], "known": [["Q2", "A2"]]})["answers"]
        self.assertEqual([asked[x] for x in ("facts", "advert", "known", "company")], ["### Night Manager | Example Hotel, Naas | 2019\n- Python", "Reports", [["Q", "A"], ["Q2", "A2"]], "Aldermoor"])
        self.site["/roles/m-1/open"] = (409, {"error": "Somebody else has this role now."})
        with self.assertRaisesRegex(desk.Busy, "Somebody else has this role now"):
            window.role("c-nora", "m-1")
        with self.assertRaisesRegex(desk.Busy, "not on the list"):
            window.role("c-omar", "m-1")                         # the role of another customer

    def test_adverts(self):
        """the window gets the pages of adverts that no program could read, and what it found there goes to GradHarbour once, only of that customer"""
        page = {"id": "m-7", "company": "Aldermoor", "role": "Analyst", "url": "https://jobs.example.com/7"}
        self.site.update({"": (200, {"live": True, "people": [], "next": [], "reads": [{**page, "person": "c-nora"}]}), "/roles/m-7/advert": (201, {"advert": {}})})
        window = self.desk()
        self.assertEqual([p["reads"] for p in window.state()["people"]], [[page], []])
        for who in ("c-omar", "somebody"):
            with self.assertRaisesRegex(desk.Busy, "not on the list"):
                window.do("advert", {"person": who, "role": "m-7", "text": "An advert"})
        window.do("advert", {"person": "c-nora", "role": "m-7", "text": "An advert"})
        self.assertEqual([x for x in self.told if x[0]], [("/roles/m-7/advert", {"text": "An advert"})])
        self.assertEqual([p["reads"] for p in window.state()["people"]], [[], []])                    # each page once
        with self.assertRaisesRegex(desk.Busy, "not on the list"):
            window.do("advert", {"person": "c-nora", "role": "m-7", "no": "The page shows no advert."})

    def test_whose_papers(self):
        """what goes into a form says whose it is. The papers of another customer, or of another role, are never used"""
        role, answer = {"id": "m-1", "company": "Aldermoor", "role": "Analyst", "url": "https://jobs.example.com/1"}, {"fields": [], "facts": {"facts": "- Python"}}
        self.site[""] = (200, {"live": True, "people": [{"id": "c-nora", "roles": [role]}, {"id": "c-omar", "roles": [{**role, "id": "m-2"}]}]})
        window = self.desk()
        for whose in ({"customer": "c-omar", "role": "m-1"}, {"customer": "c-nora", "role": "m-2"}, {}, "c-nora"):
            self.site["/roles/m-1/open"] = (200, {**answer, "whose": whose})
            with self.assertRaisesRegex(desk.Busy, "papers of somebody else") as said:
                window.role("c-nora", "m-1")
            self.assertEqual(said.exception.status, 424)         # the page says it also of a form that began by itself
        self.assertEqual(window.papers, {})                      # and no question is answered from them
        self.site["/roles/m-1/open"] = (200, {**answer, "whose": {"customer": "c-nora", "role": "m-1"}})
        self.assertEqual(window.role("c-nora", "m-1")["fields"], [])
        self.assertEqual(window.papers, {("c-nora", "m-1"): {"facts": "- Python"}})
        self.assertEqual(window.answers("c-omar", {"role": "m-2"}), {"answers": [], "why": "The facts of this customer are not confirmed yet."})

    def test_as_the_person(self):
        """what the app asks of GradHarbour goes there with its method, its body and the computer's key, and the answer comes back, a refusal with its own words and number"""
        window = self.desk()
        self.site.update({"GET app": (200, {"customers": []}), "GET apply-queue?customer=c-nora": (200, {"items": []}), "PUT app/rooms": (200, {"changed": 1}), "DELETE engine/orders/o-1": (200, {}),
                          "POST apply-queue/m-1/decide": (409, {"error": "Somebody decided it already."}), "GET cvs/v-1/word": (200, b"PK made up")})
        self.assertEqual(window.do("as", {"method": "GET", "path": "app"}), {"customers": []})
        self.assertEqual(window.do("as", {"method": "GET", "path": "apply-queue?customer=c-nora"}), {"items": []})
        self.assertEqual(window.do("as", {"method": "PUT", "path": "app/rooms", "body": {"goal": 5}}), {"changed": 1})
        self.assertEqual(self.told[-1], ("PUT app/rooms", {"goal": 5}))
        window.do("as", {"method": "DELETE", "path": "engine/orders/o-1"})
        with self.assertRaisesRegex(desk.Busy, "Somebody decided it already") as said:
            window.do("as", {"method": "POST", "path": "apply-queue/m-1/decide", "body": {"decision": "approve"}})
        self.assertEqual(said.exception.status, 409)
        many = len(self.told)
        for path in ("../window", "app/../../window", "app/%2e%2e/%2E%2e/window", "app/.%2e/x", "/app", "//evil.example/app", "https://evil.example/app", "app#x", "app?a=<b>", "app\nx", "", None, 7):
            with self.assertRaisesRegex(desk.Busy, "not on the list", msg=str(path)):
                window.do("as", {"method": "GET", "path": path})
        for method in ("HEAD", "get", "TRACE", None):
            with self.assertRaises(desk.Busy, msg=str(method)):
                window.do("as", {"method": method, "path": "app"})
        self.assertEqual(len(self.told), many)                   # nothing of that left this computer
        # A file goes to the page as it is. Only our own page gets it: the right name of this computer, and the key it was given.
        def got(path, **head):
            line = http.client.HTTPConnection(window.host, timeout=20)
            self.addCleanup(line.close)
            line.request("GET", path, headers={"Cookie": "desk=" + window.key, **head})
            answer = line.getresponse()
            return answer.status, answer.read()
        self.assertEqual(got("/as?path=cvs%2Fv-1%2Fword"), (200, b"PK made up"))
        self.assertEqual([got("/as?path=" + path)[0] for path in ("cvs%2Fv-2%2Fword", "..%2Fwindow", "%252e%252e%2Fwindow")], [404, 409, 409])
        self.assertEqual([got("/as?path=cvs%2Fv-1%2Fword", **head)[0] for head in ({"Cookie": "desk=x"}, {"Host": "evil.example"})], [403, 403])

    def test_link(self):
        """what the window tells Operations: practice always says that it is practice, and a computer without a connection goes on working"""
        self.site["/forms"] = (200, {"answers": [], "looks": [], "refused": []})
        self.assertEqual(self.desk(True).do("link", {"forms": [{"form": "practice-eva:aldermoor", "practice": False}, "x"], "looks": []}), {"on": True, "why": "", "answers": [], "looks": [], "refused": []})
        self.assertEqual(self.told[-1], ("/forms", {"forms": [{"form": "practice-eva:aldermoor", "practice": True}], "looks": []}))
        self.desk().do("link", {"forms": [{"form": "m-1", "practice": True}]})
        self.assertIs(self.told[-1][1]["forms"][0]["practice"], False)
        self.site["/forms"] = (401, {})
        self.assertEqual(self.desk(True).do("link", {}), {"on": False, "why": "This computer is not on GradHarbour's list any more."})
        self.site["/forms"] = (503, {})
        self.assertIs(self.desk(True).do("link", {})["on"], False)
        self.box.note(name=None)
        many = len(self.told)
        self.assertEqual((self.desk(True).do("link", {"forms": []}), len(self.told)), ({"on": None, "why": ""}, many))

    def test_door(self):
        """the account of a career page, what became of it and the emailed code: asked at GradHarbour for the role in hand, handed on to the window, and kept nowhere"""
        role = {"id": "m-1", "company": "Aldermoor", "role": "Analyst", "url": "https://jobs.example.com/1"}
        account = {"host": "jobs.example.com", "email": "nora.jobs@example.com", "password": "Made-up-word-1", "isNew": False, "terms": False}
        self.site.update({"": (200, {"live": True, "people": [{"id": "c-nora", "roles": [role]}]}), "/roles/m-1/login": (200, account), "/roles/m-1/login/said": (200, {"again": True}), "/roles/m-1/code": (200, {"code": "482913"})})
        window, page = self.desk(), {"person": "c-nora", "role": "m-1", "url": "https://jobs.example.com/sign-in"}
        window.state()
        # Each question goes to its own address, with the page and one word more, whatever else the window says.
        for what, word, path, said in (("login", {"want": "in"}, "/roles/m-1/login", account), ("said", {"how": "refused"}, "/roles/m-1/login/said", {"again": True}), ("code", {"since": "2026-12-31T12:00:00.000Z"}, "/roles/m-1/code", {"code": "482913"})):
            self.assertEqual(window.do(what, {**page, **word, "password": "x", "more": 1}), said)
            self.assertEqual(self.told[-1], (path, {"url": page["url"], **word}))
        many = len(self.told)
        for wrong in ({"person": "c-omar"}, {"role": "m-2"}, {"role": "../m-1"}):                                  # a role of somebody else, or of nobody
            with self.assertRaisesRegex(desk.Busy, "not on the list"):
                window.do("login", {**page, **wrong, "want": "in"})
        self.assertEqual(len(self.told), many)
        # Where GradHarbour says no, the person at the window reads its own words.
        self.site["/roles/m-1/login"] = (409, {"error": "No owner has switched on the passwords of this customer."})
        with self.assertRaisesRegex(desk.Busy, "^No owner has switched on the passwords of this customer.$"):
            window.do("login", {**page, "want": "new"})
        # Where it does not answer: a password is asked for once more, a code as long as the window waits for it, and what became of a password is told once, for a refusal counts.
        away, rests = pc.Away("GradHarbour answered 502"), []
        for what, word, answers, asked in (("login", {"want": "in"}, [away, account], 2), ("login", {"want": "in"}, [away, away, account], 2), ("said", {"how": "refused"}, [away, {"again": True}], 1), ("code", {"since": "now"}, [away], 1)):
            with unittest.mock.patch.object(desk.Here, "call", side_effect=answers) as call, unittest.mock.patch.object(desk.time, "sleep", rests.append):
                if answers[-1] is account and len(answers) == 2:
                    self.assertEqual(window.do(what, {**page, **word}), account)
                elif what == "code":
                    self.assertEqual(window.do(what, {**page, **word}), {"none": True, "why": "GradHarbour answered 502"})
                else:
                    with self.assertRaisesRegex(desk.Busy, "^GradHarbour answered 502$"):
                        window.do(what, {**page, **word})
                self.assertEqual(call.call_count, asked, what)
        self.assertEqual(rests, [3, 3])
        self.assertNotIn("Made-up-word-1", json.dumps(window.state()))
        for file in self.home.rglob("*"):
            self.assertNotIn(b"Made-up-word-1", file.read_bytes() if file.is_file() else b"", file)

    def test_practice_accounts(self):
        """in practice this program answers as GradHarbour does: one saved account, one with an old password, one that nobody has saved, a password of its own for each new one"""
        pages = self.home / "pages"
        (pages / "practice").mkdir(parents=True)                 # the pages of the made-up employers are in the packed program only
        shutil.copy(desk.PAGE / "people.json", pages)
        with unittest.mock.patch.object(desk, "PAGE", pages):
            made = desk.Practice(self.told.append)
        self.addCleanup(made.server.server_close)
        self.addCleanup(made.server.shutdown)
        window, now = self.desk(made), lambda after=0: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + after))
        mail = {p["id"]: p["email"] for p in made.people}

        def ask(what, who, site, **word):
            return window.do(what, {"person": "practice-" + who, "role": site, "url": made.at(site, "/job"), **word})

        def employer(site, path, **said):
            asked = urllib.request.Request(f"http://127.0.0.1:{made.port}{path}", json.dumps(said).encode(), {"Host": f"{site}.localhost:{made.port}"})
            try:
                return urllib.request.urlopen(asked, timeout=10).status
            except urllib.error.HTTPError as e:
                return e.code
        # The right one opens the account, the old one does not, and after two refusals there is none any more.
        for who, opens in (("eva", 204), ("priya", 401)):
            one = ask("login", who, "northolme", want="in")
            self.assertEqual((one["host"], one["email"], one["isNew"], one["terms"]), ("northolme.localhost", mail["practice-" + who], False, True))
            self.assertEqual(employer("northolme", "/sign-in", email=one["email"], password=one["password"]), opens)
        self.assertEqual([ask("said", "priya", "northolme", how="refused") for _ in range(2)], [{"again": True}, {"again": False}])
        with self.assertRaisesRegex(desk.Busy, "refused the saved password twice"):
            ask("login", "priya", "northolme", want="in")
        self.assertEqual(ask("login", "eva", "northolme", want="new")["isNew"], False)                              # there is one: no second account
        # Nobody saved the third: the employer says so when a new one is made, and then nothing is left of it here.
        self.assertEqual(ask("login", "liam", "northolme", want="in"), {"host": "northolme.localhost", "email": mail["practice-liam"], "terms": True, "none": True})
        one = ask("login", "liam", "northolme", want="new")
        self.assertEqual((one["isNew"], employer("northolme", "/account", email=one["email"], password=one["password"])), (True, 409))
        self.assertEqual(ask("said", "liam", "northolme", how="exists"), {"again": False})
        self.assertTrue(ask("login", "liam", "northolme", want="in")["none"])
        # A new account: the same password until the employer has said yes, another one for each customer, and a weak one is not taken.
        first, again, other = ask("login", "eva", "merrowdale", want="new"), ask("login", "eva", "merrowdale", want="new"), ask("login", "liam", "merrowdale", want="new")
        self.assertEqual((first["isNew"], first["password"] == again["password"], first["password"] == other["password"], len(first["password"])), (True, True, False, 16))
        self.assertTrue(ask("login", "eva", "merrowdale", want="in")["none"])
        self.assertEqual([employer("merrowdale", "/account", email=first["email"], password=word) for word in ("short", first["password"], first["password"])], [422, 201, 409])
        ask("said", "eva", "merrowdale", how="made")
        one = ask("login", "eva", "merrowdale", want="in")
        self.assertEqual((one["isNew"], one["password"], employer("merrowdale", "/sign-in", email=one["email"], password=one["password"])), (False, first["password"], 204))
        # A code is there only after the employer has sent it, and none from before the page asked.
        asked = now(-1)
        self.assertEqual(ask("code", "eva", "osprey-quay", since=asked), {"none": True})
        self.assertEqual(employer("osprey-quay", "/send"), 204)
        self.assertEqual(ask("code", "eva", "osprey-quay", since=asked), {"code": desk.CODES["osprey-quay"]})
        self.assertEqual(ask("code", "eva", "osprey-quay", since=now(60)), {"none": True})
        self.assertNotIn(first["password"], json.dumps([self.told, window.state()["people"]]))

    def test_writing(self):
        """what the AI writes by: from GradHarbour for a real customer, from this program without a connection. It is changed in the person's own browser, and only the pages of the list open"""
        said = {"template": {"name": "House style", "mine": True, "style": "Short words."}, "prompts": []}
        self.site.update({"/writing?person=c-nora": (200, said), "/writing": (200, {**said, "template": {"name": "Everybody"}})})
        window, practice = self.desk(), self.desk(True)
        practice.practice = unittest.mock.Mock(people=[{"id": "practice-eva", "name": "Eva", "email": "eva@example.com"}], roles=lambda _: [], sites=lambda: [])
        self.assertEqual((window.do("writing", {"person": "c-nora"}), practice.do("writing", {"person": "practice-eva"})["template"]), (said, {"name": "Everybody"}))
        self.site.clear()                                        # an older GradHarbour, or none
        with self.assertRaisesRegex(desk.Busy, "Not found"):
            window.do("writing", {"person": "c-nora"})
        with self.assertRaisesRegex(desk.Busy, "not on the list"):
            window.do("writing", {"person": "somebody"})
        own = practice.do("writing", {"person": "practice-eva"})
        self.assertEqual((own["template"]["name"], [(p["label"], p["number"]) for p in own["prompts"]]), ("GradHarbour", [(x, 0) for x in desk.PROMPTS.values()]))
        self.assertTrue(all(len(p["text"]) > 200 for p in own["prompts"]))
        base, went = self.box.state["url"] + "/staff", []
        places = ("control?view=rules", "control?view=rules&page=templates", "customers?customer=c-nora&tab=resume&job=m-1", "customers", "your-alerts", "apply-queue?live=0a-1")
        with unittest.mock.patch.object(desk.webbrowser, "open", lambda url: went.append(url) or True):
            for place in ("", *places):
                window.do("operations", {"place": place})
            for bad in ("https://evil.example", "//evil.example", "control?view=<b>", "Control", "control/../x", "javascript:x", None, 1):
                with self.assertRaisesRegex(desk.Busy, "not on the list", msg=str(bad)):
                    window.do("operations", {"place": bad})
            self.box.note(url=None)
            with self.assertRaisesRegex(desk.Busy, "not connected"):
                window.do("operations", {"place": "customers"})
        self.assertEqual(went, [base, *(base + "#" + place for place in places)])

    def test_addresses(self):
        """a page that a person opens is on the web, over https, and carries no name and no password. Practice has its own made-up sites on this computer beside that"""
        window, practice, went = self.desk(), self.desk(True), []
        with unittest.mock.patch.object(desk.webbrowser, "open", lambda url: went.append(url) or True):
            for url in ("https://jobs.example.com/1?a=b#c", "https://www.linkedin.com/in/nora"):
                self.assertEqual(window.do("open", {"url": url}), {"ok": True})
            practice.do("open", {"url": "http://aldermoor.localhost:8123/job"})
            for bad in ("http://jobs.example.com/", "http://aldermoor.localhost:8123/job", "https://nora:secret@jobs.example.com/", "https://jobs.example.com@evil.example/", "file:///C:/x", "javascript:alert(1)", "chrome://settings", "https://", "https:///x", "jobs.example.com",
                        "https://jobs.example.com/" + "x" * 3000, "", None, 5):
                for what in ("open", "hand"):
                    with self.assertRaisesRegex(desk.Busy, "can not be opened", msg=f"{what} {bad}"):
                        window.do(what, {"person": "c-nora", "url": bad})
            for bad in ("http://localhost.evil.example/", "http://jobs.example.com/", "http://127.0.0.1:8123/"):
                with self.assertRaisesRegex(desk.Busy, "can not be opened", msg=bad):
                    practice.do("open", {"url": bad})
        self.assertEqual(went, ["https://jobs.example.com/1?a=b#c", "https://www.linkedin.com/in/nora", "http://aldermoor.localhost:8123/job"])

    def test_day(self):
        """what the program that runs all day does, from what it writes down itself, and the buttons Start and Pause: a file each, that it looks for"""
        window, there = self.desk(), lambda: {x for x in ("paused", "wake", "stopped") if (self.home / x).exists()}
        write = lambda ago, **what: pc.write(self.home / "now.json", json.dumps({"at": (pc.dt.datetime.now(pc.dt.timezone.utc) - pc.dt.timedelta(seconds=ago)).strftime("%Y-%m-%dT%H:%M:%SZ"), **what}))  # noqa: E731
        self.assertEqual(window.day(), {"state": "off"})         # it never ran here
        write(5, state="works", step="write", customer="c-nora")
        self.assertEqual(window.state()["day"], {"state": "works", "step": "write", "customer": "c-nora"})
        write(400, state="works", step="write")
        self.assertEqual(window.day(), {"state": "off"})         # it ended without a word
        pc.write(self.home / "now.json", "{")
        self.assertEqual(window.day(), {"state": "off"})
        write(5, state="waits")
        self.assertEqual((window.do("day", {"what": "pause"}), there()), ({"day": {"state": "paused"}}, {"paused"}))
        with unittest.mock.patch.object(pc, "launch") as began:
            self.assertEqual((window.do("day", {"what": "start"}), there()), ({"day": {"state": "waits"}}, {"wake"}))
            began.assert_not_called()                            # it runs already
            (self.home / "wake").unlink()
            window.do("day", {"what": "wake"})
            self.assertEqual(there(), {"wake"})
            (self.home / "now.json").unlink()
            (self.home / "stopped").touch()
            window.do("day", {"what": "start"})
        began.assert_called_once_with("run")
        self.assertNotIn("stopped", there())
        practice, before = self.desk(True), there()
        self.assertIsNone(practice.day())                        # nobody works all day for made-up customers
        for what in ("pause", "start", "wake"):                  # and from there nobody pauses the work for the real ones
            self.assertRaisesRegex(desk.Busy, "for real customers", practice.do, "day", {"what": what})
        self.assertEqual(there(), before)

    def test_how_many(self):
        """as many forms open at once as this computer has memory for, and never more customers side by side than forms"""
        window = self.desk()
        with unittest.mock.patch.dict(os.environ):
            os.environ.pop("GRADHARBOUR_MOST", None)
            for free, most in ((None, 4), (500, 2), (899, 2), (900, 3), (1999, 3), (2000, 5), (3999, 5), (4000, 8), (30000, 8)):
                with unittest.mock.patch.object(screen, "free", lambda free=free: free):
                    self.assertEqual((window.most(), window.state()["slots"]), (most, min(3, most)), free)
            os.environ["GRADHARBOUR_MOST"] = "6"
            self.assertEqual(window.most(), 6)

    def test_two_browsers(self):
        """by hand a customer's Chrome is one as anybody starts it. At work it is another one, in another folder, that takes orders from this program alone and offers to keep no password"""
        window, started, over = self.desk(), [], threading.Event()
        self.addCleanup(over.set)

        class Started:
            pid = 1

            def __init__(self, words, **_):
                started.append(words)

            def poll(self):
                return None

            def wait(self, *_):
                over.wait(60)
        with unittest.mock.patch.object(desk.subprocess, "Popen", Started), unittest.mock.patch.object(desk, "find_chrome", lambda *_: "chrome"), unittest.mock.patch.dict(os.environ):
            os.environ.pop("GRADHARBOUR_HEADLESS", None)
            window.do("hand", {"person": "c-nora", "site": "linkedin", "box": [413, 0, 1100, 860]})
            window.do("hand", {"person": "c-nora", "url": "https://jobs.example.com/1"})
            window.do("work", {"person": "c-nora"})
            window.do("work", {"person": "c-nora"})              # it is open: nothing starts twice
            self.assertEqual(window.state()["people"][0]["open"], {"hand": True, "work": True})
            self.assertEqual(window.state()["people"][1]["open"], CLOSED)
        self.assertEqual(len(started), 3)
        site, page, work = started
        self.assertEqual((site[0], site[-1], page[-1]), ("chrome", "https://www.linkedin.com/jobs/", "https://jobs.example.com/1"))
        self.assertTrue({"--window-position=413,0", "--window-size=1100,860"} <= set(site))
        for words in (site, page):
            self.assertFalse([x for x in words if x.startswith(("--remote-debugging", "--headless", "--enable-automation", "--load-extension", *desk.LIGHT))])
        self.assertTrue({"--remote-debugging-pipe", *desk.LIGHT} <= set(work))
        self.assertFalse([x for x in work if x.startswith("--remote-debugging-port")])                 # no open port
        folder = [next(x for x in words if x.startswith("--user-data-dir=")).partition("=")[2] for words in started]
        self.assertEqual([pathlib.Path(x) for x in folder], [self.home / "people" / x for x in (desk.short("c-nora"), desk.short("c-nora"), desk.short("c-nora") + "-work")])
        hand, at_work = (json.loads((pathlib.Path(x) / "Default" / "Preferences").read_text(encoding="utf-8")) for x in folder[1:])
        self.assertEqual((hand.get("credentials_enable_service"), at_work["credentials_enable_service"]), (None, False))
        self.assertIs(hand["signin"]["allowed"], False)
        with self.assertRaises(desk.Busy):                       # nothing reaches the browser by hand
            window.browser("c-nora", "hand").tell({"id": 1, "method": "Target.getTargets"})

    def test_shut(self):
        """closing says which of the two browsers. By hand it asks as a person does, and stays when something in it asks a question"""
        window, asked = self.desk(), []
        with unittest.mock.patch.object(desk.Chrome, "shut", lambda chrome, hard=False: asked.append((chrome.folder.name, hard)) or hard):
            with self.assertRaisesRegex(desk.Busy, "asks a question"):
                window.do("shut", {"person": "c-nora", "use": "hand"})
            self.assertEqual(window.do("shut", {"person": "c-nora", "use": "work"}), {"ok": True})
        self.assertEqual(asked, [(desk.short("c-nora"), False), (desk.short("c-nora") + "-work", True)])

    def test_places(self):
        """the window of a form comes beside the app, and goes out of sight again: always that of the right browser. Where this system can not do it, the app is told so and shows a picture"""
        window, moved = self.desk(), []
        self.assertEqual(window.do("place", {"how": "beside"}), {"box": None})                       # a test has no window of its own
        self.assertEqual(window.do("place", {"how": "whole"}), {"ok": True})
        window.shown, window.browser("c-nora", "work").child = unittest.mock.Mock(pid=11), unittest.mock.Mock(pid=22)
        with unittest.mock.patch.multiple(screen, beside=lambda pid: moved.append(("beside", pid)) or [413, 0, 1100, 860], **{x: lambda pid, x=x: moved.append((x, pid)) for x in ("front", "quiet", "whole")}):
            self.assertEqual(window.do("place", {"how": "beside"}), {"box": [413, 0, 1100, 860]})
            for how in ("front", "quiet"):
                window.do("place", {"person": "c-nora", "how": how})
                window.do("place", {"person": "c-omar", "how": how})                                 # has no browser open: nothing moves
            window.do("place", {"how": "whole"})
        self.assertEqual(moved, [("beside", 11), ("front", 22), ("quiet", 22), ("whole", 11)])

    def test_screen(self):
        """without a screen, or on another system, no window is moved or hidden, and nothing goes wrong. Out of sight is far to the left of every screen"""
        with unittest.mock.patch.object(screen, "HIDDEN", False), unittest.mock.patch.object(screen, "user32", side_effect=AssertionError("asked for a window")):
            self.assertEqual((screen.aside(), screen.beside(1), screen.front(1), screen.quiet(1), screen.whole(1), screen.tells()), (None, None, False, None, None, False))
            self.assertIsNone(self.desk().state()["aside"])
        with unittest.mock.patch.object(screen, "HIDDEN", True), unittest.mock.patch.object(screen, "edge", lambda: -1920):
            x, _, width, _ = screen.aside()
            self.assertLess(x + width, -1920 - 1000)
        self.assertGreater(screen.free() or 1, 0)
        with unittest.mock.patch.object(pc, "WINDOWS", False):
            with unittest.mock.patch("builtins.open", unittest.mock.mock_open(read_data="MemTotal:  8000000 kB\nMemAvailable:  2048000 kB\n")):
                self.assertEqual(screen.free(), 2000)
            with unittest.mock.patch("builtins.open", side_effect=OSError):
                self.assertIsNone(screen.free())                 # a Mac: nobody knows
        asked = subprocess.run([sys.executable, "-X", "utf8", "-c", "import screen; print(screen.HIDDEN)"], cwd=pathlib.Path(desk.__file__).parent, env={**os.environ, "GRADHARBOUR_HEADLESS": "1"}, capture_output=True, text=True, timeout=60)
        self.assertEqual(asked.stdout.strip(), "False", asked.stderr)

    def mailbox(self):
        """A desk that looks at Gmail only when the test says so."""
        with unittest.mock.patch.object(desk.mails.Mails, "run", lambda _: None):
            window = self.desk()
        window.state()                                           # the list of customers
        return window, window.mails

    def test_who_is_signed_in(self):
        """the title of its window says who is signed in to Gmail: the customer, somebody else, or after a while nobody. Another page says nothing"""
        window, gmail = self.mailbox()
        said = lambda title: unittest.mock.patch.object(screen, "titles", lambda pid: ["Something else - Google Chrome", title])  # noqa: E731
        for title, answer in (("Inbox (3) - nora.jobs@example.com - Gmail - Google Chrome", ("in", "")), ("Inbox \u2013 Nora.Jobs@Example.com \u2013 Gmail", ("in", "")), ("Interview on Monday - omar@example.com - Gmail - Google Chrome", ("other", "omar@example.com")),
                              ("Gmail", (None, "")), ("Sign in - Google Accounts", (None, "")), ("nora.jobs@example.com - LinkedIn", (None, ""))):
            with said(title):
                self.assertEqual(gmail.read("c-nora", 7), answer, title)
        gmail.asked["c-nora"] = time.monotonic() - desk.mails.LATE - 1
        for title, answer in (("Gmail: Private and secure email - Google Chrome", ("out", "")), ("Sign in - Google Accounts", ("out", "")), ("Inbox - nora.jobs@example.com - Gmail", ("in", "")), ("Jobs at Aldermoor", (None, ""))):
            with said(title):
                self.assertEqual(gmail.read("c-nora", 7), answer, title)
        plain = desk.mails.plain
        self.assertEqual(plain("Eva.Jobs+x@googlemail.com"), plain("evajobs@gmail.com"))
        self.assertNotEqual(plain("eva.jobs@example.com"), plain("evajobs@example.com"))           # only Google reads both as one

    def test_gmail_is_kept(self):
        """kept is yes, another one or no, and when. The address of somebody else is shown and never written down"""
        window, gmail = self.mailbox()
        state = lambda: (lambda one: ((one["mail"] or {}).get("is"), (one["mail"] or {}).get("address"), list(one["sites"])))(window.state()["people"][0])  # noqa: E731
        self.assertEqual(state(), (None, None, []))
        for said, after in ((("in",), ("in", "", ["job-email"])), ((None,), ("in", "", ["job-email"])), (("other", "omar@example.com"), ("other", "omar@example.com", [])), (("out",), ("out", "", [])), (("in",), ("in", "", ["job-email"]))):
            gmail.keep("c-nora", *said)
            self.assertEqual(state(), after, said)
            text = (self.home / "desk.json").read_text()
            for word in ("nora", "omar", "example"):
                self.assertNotIn(word, text)
        self.assertIsNone(window.state()["people"][1]["mail"])                                       # nobody else's is touched
        window.do("signed", {"person": "c-nora", "site": "job-email", "yes": False})                 # "Not any more", pressed by a person
        self.assertEqual(state(), (None, None, []))

    def test_gmail_is_looked_at(self):
        """once a day, out of sight, and closed as a person closes it. Never while somebody has that browser open, and never when the memory is short"""
        window, gmail = self.mailbox()
        gmail.keep("c-nora", "in")
        with unittest.mock.patch.object(screen, "free", lambda: 2000):
            self.assertEqual(gmail.due(), [])                    # seen just now
            window.shelf.change(desk.short("c-nora"), mail={"is": "in", "at": int(time.time()) - desk.mails.DAY - 60})
            self.assertEqual(gmail.due(), ["c-nora"])            # the other customer was never signed in here
        for free, due in ((500, []), (None, ["c-nora"])):
            with unittest.mock.patch.object(screen, "free", lambda free=free: free):
                self.assertEqual(gmail.due(), due)
        gmail.all()
        self.assertEqual(gmail.line, ["c-nora"])
        did, started, title = [], threading.Event(), ["Inbox - nora.jobs@example.com - Gmail"]

        def hand(chrome, url, box, alone=False):
            did.append(("open", url, box and box[0], alone))
            chrome.child, chrome.mode = unittest.mock.Mock(pid=31, poll=lambda: None), "hand"
            started.set()

        def shut(chrome, hard=False):
            did.append(("shut", hard))
            chrome.child = None
            return True
        with unittest.mock.patch.multiple(desk.Chrome, hand=hand, shut=shut, stayed=lambda _: None), unittest.mock.patch.multiple(screen, titles=lambda pid: title, quiet=lambda pid: None, aside=lambda: [-3200, 40, 1180, 860], close=lambda pid: did.append(("close", pid))):
            gmail.visit("c-nora")
            self.assertEqual(did, [("open", "https://mail.google.com/", -3200, True), ("close", 31), ("shut", True)])
            self.assertLess(time.time() - window.shelf.read()[desk.short("c-nora")]["mail"]["at"], 60)
            # A person has it open: nothing is opened a second time, and nothing of theirs is closed.
            window.do("hand", {"person": "c-nora", "site": "job-email"})
            did.clear()
            gmail.visit("c-nora")
            self.assertEqual(did, [])
            # A person wants it while the program looks: that look ends first, and then their page opens where they see it.
            window.browser("c-nora", "hand").child = None
            title.clear()
            started.clear()
            look = threading.Thread(target=gmail.visit, args=("c-nora",))
            look.start()
            self.assertTrue(started.wait(10))
            window.do("hand", {"person": "c-nora", "site": "job-email", "box": [413, 0, 1100, 860]})
            look.join(10)
            self.assertEqual([one[0] for one in did], ["open", "close", "shut", "open"])
            self.assertEqual(did[-1], ("open", "https://mail.google.com/", 413, True))
        self.assertEqual(window.shelf.read()[desk.short("c-nora")]["mail"]["is"], "in")              # it never said anything else

    def test_awake(self):
        """the computer stays awake while the window says that a form is under way, and no longer than that"""
        here, seen = self.desk(True), []

        @contextlib.contextmanager
        def awake():
            seen.append("on")
            yield
            seen.append("off")
        steps = iter([False, True, True, False, True])

        def turn():
            here.do("link", {"forms": [], "awake": next(steps)})
            seen.append("turn")
        self.site["/forms"] = (200, {"answers": [], "looks": [], "refused": []})
        with unittest.mock.patch.object(pc, "awake", awake):
            desk.stay(here, lambda: seen.count("turn") < 5, turn)
        self.assertEqual(seen, ["turn", "turn", "on", "turn", "turn", "off", "turn"])
        self.assertGreater(here.up_till, 0)
        self.assertNotIn("awake", self.told[-1][1])
        with unittest.mock.patch.object(desk.time, "monotonic", lambda: here.up_till + 1):       # the page went away without a word
            with unittest.mock.patch.object(pc, "awake", awake):
                desk.stay(here, lambda: len(seen) < 8, lambda: seen.append("alone"))
        self.assertEqual(seen[7:], ["alone"])

    def test_forget(self):
        """both browsers of a customer are deleted whole, also when a helper of Chrome holds a file of one for some seconds more"""
        self.fill("c-nora", "c-omar")
        here = self.desk()
        held = open(self.home / "people" / (desk.short("c-nora") + "-work") / "held", "w")
        threading.Timer(2.5, held.close).start()
        self.assertEqual(here.do("forget", {"person": "c-nora"}), {"ok": True})
        self.assertEqual(self.folders(), self.both("c-omar"))

    def test_who_leaves(self):
        """off the list for 14 days: both browsers go. Back on it before that: they stay. A website that is away deletes nobody"""
        self.fill("c-nora", "c-omar", "c-gone")
        shelf, day_ = desk.Shelf(self.home), pc.DAY
        here = {desk.short("c-nora"), desk.short("c-omar")}
        self.assertEqual(shelf.sweep(here, 1000), 0)
        self.assertEqual(shelf.sweep(here, 1000 + 13 * day_), 0)
        self.assertEqual(shelf.sweep(here | {desk.short("c-gone")}, 1000 + 13.5 * day_), 0)      # back again: it counts anew
        self.assertEqual(shelf.sweep(here, 1000 + 15 * day_), 0)
        self.assertEqual(shelf.sweep(here, 1000 + 29 * day_), 1)
        self.assertEqual(self.folders(), self.both("c-nora", "c-omar"))
        self.assertEqual(shelf.read(), {})
        with unittest.mock.patch.object(desk, "KEEP", 0):
            self.box.state["url"] = "http://127.0.0.1:9"
            desk.sweep(self.box)
            desk.sweep(self.box)
        self.assertEqual(self.folders(), self.both("c-nora", "c-omar"))

    def test_key_is_gone(self):
        """a computer that is taken away deletes every browser with who is signed in"""
        self.fill("c-nora", "c-omar")
        desk.Shelf(self.home).signed(desk.short("c-nora"), "linkedin", True)
        with unittest.mock.patch.object(pc, "starts_with_system", lambda on: None):
            self.box.forget("gone")
        self.assertFalse((self.home / "people").exists())
        self.assertFalse((self.home / "desk.json").exists())

    def test_orders(self):
        """nothing that is not on the list reaches a browser, and nothing at all one that is open by hand"""
        into, to = os.pipe()
        self.addCleanup(os.close, into)
        chrome = desk.Chrome(self.home / "people" / "x", "Nora Byrne", print, lambda: None)
        chrome.mode, chrome.to = "work", to
        for bad in ({}, [], "Browser.close", {"method": "Browser.close"}, {"method": "Storage.getCookies"}, {"method": "Network.enable"}, {"method": "Page.navigate", "params": {"url": "https://www.linkedin.com/jobs"}},
                    {"method": "Target.createTarget", "params": {"url": "https://uk.indeed.com/viewjob"}}):
            self.assertRaises(desk.Busy, chrome.tell, bad)
        # Whoever adds an order thinks of this list: none of them reads cookies, passwords or files, and none reaches outside of the pages.
        self.assertEqual(sorted(desk.ORDERS), ["Browser.getWindowForTarget", "Browser.setWindowBounds", "Emulation.setFocusEmulationEnabled", "Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText", "Page.captureScreenshot", "Page.enable",
                                               "Page.navigate", "Runtime.evaluate", "Target.attachToTarget", "Target.closeTarget", "Target.createTarget", "Target.detachFromTarget", "Target.getTargets"])
        chrome.tell({"id": 7, "method": "Page.navigate", "params": {"url": "https://jobs.example.com/linkedin.com"}})
        self.assertEqual(json.loads(os.read(into, 9999)[:-1])["id"], 7)
        chrome.tell({"id": 8, "method": "Target.closeTarget", "params": {"targetId": "x"}})                        # the tab in which the link of an email was opened
        self.assertEqual(json.loads(os.read(into, 9999)[:-1])["method"], "Target.closeTarget")
        chrome.mode = "hand"
        self.assertRaises(desk.Busy, chrome.tell, {"id": 8, "method": "Target.getTargets"})
        chrome.hang_up()

    def test_practice(self):
        """the window of the real customers opens the one for practice, with made-up customers and seventeen made-up employers"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        with unittest.mock.patch.object(pc, "launch") as opened:
            self.assertEqual(window.do("practice", {}), {"ok": True})
        opened.assert_called_once_with("window", "--practice")

    def test_new_version(self):
        """the window hears by itself that a newer program came in, starts again only then, and shows the same page afterwards"""
        window, heard = desk.Desk(self.box), queue.Queue()
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        self.addCleanup(window.over.set)
        self.assertFalse(window.state()["newer"])
        with unittest.mock.patch.object(pc, "CODE", self.home / "app" / "aaa"):
            pc.write(self.home / "app" / "current.txt", "aaa")
            window.do("renew", {})
            self.assertEqual((window.state()["newer"], window.renewing), (False, False))
            self.assertFalse((self.home / "window.at").exists())
            time.sleep(2)                                        # the look of every second and a half has seen that version
            window.listeners.add(heard)
            pc.write(self.home / "app" / "current.txt", "bbb")
            while heard.get(timeout=10) != {"t": "state"}:        # nobody pressed anything, and nothing else happened
                pass
            self.assertTrue(window.state()["newer"])
            window.do("renew", {"at": "#c/c-nora/cv"})
            self.assertTrue(window.renewing)
        addresses = []

        def opens(self):
            addresses.extend([self.address().partition("code=")[2].partition("#")[2], self.address().partition("#")[2]])
            return subprocess.Popen([sys.executable, "-c", ""])
        with unittest.mock.patch.object(desk.Desk, "window", opens):
            self.assertEqual(desk.main(), 0)
            self.assertEqual(desk.main(), 0)
        self.assertEqual(addresses, ["c/c-nora/cv", "", "", ""])    # once, for the window that takes its place
        self.assertEqual([desk.place_of(x) for x in ("#rooms", "rooms", "#a b", "https://example.com/#x", "#" + "x" * 300, None, 5)], ["#rooms", "", "", "", "", "", ""])

    def test_end(self):
        """taking ApplyJet off the computer closes its own window too, and only then goes on"""
        opened, tick = [], threading.Event()

        def window(_):
            opened.append(subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"]))
            tick.set()
            return opened[0]
        with unittest.mock.patch.object(desk.Desk, "window", window):
            runs = threading.Thread(target=desk.main, daemon=True)
            runs.start()
            self.assertTrue(tick.wait(20))
            self.assertIsNone(opened[0].poll())
            desk.end(self.home)
            self.assertIsNotNone(opened[0].poll())               # gone when end() comes back, not some time after it
            runs.join(20)
        self.assertFalse(runs.is_alive())
        self.assertFalse((self.home / "window.end").exists())

    def test_log(self):
        """how each start of the window went is written down with its seconds, for whoever has to find out why none came. It names no customer"""
        def said():
            return [x[30:] for x in (self.home / "log" / "window.log").read_text(encoding="utf-8").splitlines()]
        with unittest.mock.patch.object(desk, "find_chrome", lambda *_: None):
            self.assertRaises(desk.Busy, desk.main)
        self.assertEqual((said()[0][:8], said()[1:]), ("version ", ["it can not open: " + desk.NO_CHROME]))
        with unittest.mock.patch.object(desk, "find_chrome", lambda *_: sys.executable):          # it ends at once, because it is no browser
            self.assertEqual(desk.main(), 0)
        self.assertEqual(said()[3:], ["the browser starts: " + sys.executable, "the browser ended before the app was there (code 2)"])
        window = self.desk()
        line = http.client.HTTPConnection(*window.server.server_address, timeout=20)
        self.addCleanup(line.close)
        for path in (window.address().partition(window.host)[2], "/state", "/state"):
            line.request("GET", path, headers={"Cookie": "desk=" + window.key})
            self.assertIn((answer := line.getresponse()).status, (200, 303))
            answer.read()
        self.assertEqual(said()[5:], ["the browser asks for the app", "the app is there"])
        self.assertNotIn("Nora", "".join(said()))

    def test_icon(self):
        """ApplyJet stands in the menu of the computer, once, and goes with the program"""
        for on, there in ((True, True), (True, True), (False, False), (False, False)):
            pc.icon(on)
            self.assertEqual((self.home / "icon.txt").exists(), there)


if __name__ == "__main__":
    base.main()
