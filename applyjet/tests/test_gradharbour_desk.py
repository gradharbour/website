"""The ApplyJet window (gradharbour/desk.py) without a browser: whose browser stays, what the window may ask, and what is deleted. With real browsers and
the made-up employers: node server/check-apply-window.mjs of the website.

  python tests/test_gradharbour_desk.py [name of a test ...]
"""
import contextlib
import http.server
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base  # noqa: E402

import desk  # noqa: E402
import pc  # noqa: E402

PEOPLE = [{"candidateId": "c-nora", "name": "Nora Byrne", "email": "nora@example.com", "applicationEmail": "nora.jobs@example.com"}, {"candidateId": "c-omar", "name": "", "email": "omar@example.com"}]


class Window(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        env = unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder.name, "USERPROFILE": folder.name, "HOME": folder.name})
        env.start()
        self.addCleanup(env.stop)
        self.home, self.people, self.told, self.site = pathlib.Path(folder.name), list(PEOPLE), [], {}
        test = self

        class Site(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path.startswith("/api/agent/window"):
                    return self.window()
                self.send_response(200 if self.path == "/api/agent/roster" and test.people is not None else 401)
                self.end_headers()
                self.wfile.write(json.dumps({"people": test.people}).encode())

            def do_POST(self):
                self.window(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))

            def window(self, body=None):
                test.told.append((self.path.removeprefix("/api/agent/window"), body))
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
        """A browser that somebody signed in."""
        for one in people:
            pc.write(self.home / "people" / desk.short(one) / "Default" / "Cookies", "made up")

    def test_real_customers(self):
        """the customers of the list, with the address they apply with. No form of theirs can be filled in here yet"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        said = window.state()
        self.assertEqual([(p["name"], p["email"], p["roles"], p["open"]) for p in said["people"]], [("Nora Byrne", "nora.jobs@example.com", [], None), ("omar@example.com", "omar@example.com", [], None)])
        self.assertFalse(said["practice"])
        self.assertEqual([s["key"] for s in said["sites"]][:3], ["linkedin", "indeed", "job-email"])
        for what, data in (("role", None), ("answers", {"person": "c-nora", "role": "x"}), ("hand", {"person": "c-nora", "site": "https://evil.example"}), ("hand", {"person": "somebody", "site": "linkedin"}),
                           ("signed", {"person": "c-nora", "site": "evil", "yes": True}), ("cdp", {"person": "c-nora", "messages": [{"id": 1, "method": "Target.getTargets"}]}), ("rm", {})):
            with self.assertRaises(desk.Busy, msg=what):
                window.role("c-nora", "x") if what == "role" else window.do(what, data)
        window.do("signed", {"person": "c-nora", "site": "linkedin", "yes": True})
        self.assertEqual(window.state()["people"][0]["sites"], {"linkedin": time.strftime("%Y-%m-%d")})
        text = (self.home / "desk.json").read_text()
        for word in ("nora", "Nora", "example", "c-nora"):
            self.assertNotIn(word, text)
        window.do("signed", {"person": "c-nora", "site": "linkedin", "yes": False})
        self.assertEqual(json.loads((self.home / "desk.json").read_text()), {})

    def desk(self, practice=False):
        window = desk.Desk(self.box)
        window.practice = practice                               # the made-up employers are in the packed program only
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        return window

    def test_roles_of_a_customer(self):
        """a real role comes from GradHarbour, only while it gives it. Its facts stay in this program, and only they answer a question"""
        role = {"id": "m-1", "company": "Aldermoor", "role": "Analyst", "url": "https://jobs.example.com/1"}
        first = {"id": "c-omar", "on": False, "facts": "check", "decide": 18, "write": 17, "cv": 0, "ready": 0, "board": 11}
        self.site.update({"": (200, {"live": True, "people": [{"id": "c-nora", "roles": [role]}], "next": [first]}), "/roles/m-1/cv": (200, b"%PDF-made-up"),
                          "/roles/m-1/open": (200, {"fields": [{"key": "first-name", "value": "Nora"}], "facts": {"facts": "- Python", "advert": "Reports", "known": [["Q", "A"]]}})})
        window = self.desk()
        self.assertEqual([p["roles"] for p in window.state()["people"]], [[role], []])
        self.assertEqual([p["next"] for p in window.state()["people"]], [None, first])                             # what comes first, for who has no form yet
        self.assertEqual(window.role("c-nora", "m-1"), {"fields": [{"key": "first-name", "value": "Nora"}]})
        self.assertEqual(window.file("c-nora", "m-1", "cv"), b"%PDF-made-up")
        with self.assertRaises(KeyError):
            window.file("c-nora", "m-1", "../key")
        with unittest.mock.patch.object(desk.Here, "proven", lambda _, d: {"answers": d}):
            asked = window.answers("c-nora", {"role": "m-1", "questions": [{"id": "q"}], "known": [["Q2", "A2"]]})["answers"]
        self.assertEqual([asked[x] for x in ("facts", "advert", "known", "company")], ["- Python", "Reports", [["Q", "A"], ["Q2", "A2"]], "Aldermoor"])
        self.site["/roles/m-1/open"] = (409, {"error": "Somebody else has this role now."})
        with self.assertRaisesRegex(desk.Busy, "Somebody else has this role now"):
            window.role("c-nora", "m-1")
        with self.assertRaisesRegex(desk.Busy, "not on the list"):
            window.role("c-omar", "m-1")                         # the role of another customer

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
        base, went = self.box.state["url"] + "/staff#", []
        with unittest.mock.patch.object(desk.webbrowser, "open", lambda url: went.append(url) or True):
            for page in ("prompts", "templates", "customer", "switch", "facts", "roles"):
                window.do("operations", {"person": "c-nora", "page": page})
            for bad in ({"person": "c-nora", "page": "https://evil.example"}, {"person": "c-nora"}, {"person": "x&y", "page": "customer"}):
                with self.assertRaises(desk.Busy):
                    window.do("operations", bad)
            self.box.note(url=None)
            with self.assertRaisesRegex(desk.Busy, "not connected"):
                window.do("operations", {"person": "c-nora", "page": "prompts"})
        self.assertEqual(went, [base + "control?view=rules", base + "control?view=rules&page=templates", base + "customers?customer=c-nora&tab=resume",
                                base + "control?settings=c-nora", base + "customers?customer=c-nora&tab=details&part=facts", base + "apply-queue?customer=c-nora"])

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
        """a customer's browser is deleted whole, also when a helper of Chrome holds a file of it for some seconds more"""
        self.fill("c-nora", "c-omar")
        here = self.desk()
        held = open(self.home / "people" / desk.short("c-nora") / "held", "w")
        threading.Timer(2.5, held.close).start()
        self.assertEqual(here.do("forget", {"person": "c-nora"}), {"ok": True})
        self.assertEqual({x.name for x in (self.home / "people").iterdir()}, {desk.short("c-omar")})

    def test_who_leaves(self):
        """off the list for 14 days: the browser goes. Back on it before that: it stays. A website that is away deletes nobody"""
        self.fill("c-nora", "c-omar", "c-gone")
        shelf, day_ = desk.Shelf(self.home), pc.DAY
        here = {desk.short("c-nora"), desk.short("c-omar")}
        self.assertEqual(shelf.sweep(here, 1000), 0)
        self.assertEqual(shelf.sweep(here, 1000 + 13 * day_), 0)
        self.assertEqual(shelf.sweep(here | {desk.short("c-gone")}, 1000 + 13.5 * day_), 0)      # back again: it counts anew
        self.assertEqual(shelf.sweep(here, 1000 + 15 * day_), 0)
        self.assertEqual(shelf.sweep(here, 1000 + 29 * day_), 1)
        self.assertEqual({x.name for x in (self.home / "people").iterdir()}, here)
        self.assertEqual(shelf.read(), {})
        with unittest.mock.patch.object(desk, "KEEP", 0):
            self.box.state["url"] = "http://127.0.0.1:9"
            desk.sweep(self.box)
            desk.sweep(self.box)
        self.assertEqual({x.name for x in (self.home / "people").iterdir()}, here)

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
        chrome.tell({"id": 7, "method": "Page.navigate", "params": {"url": "https://jobs.example.com/linkedin.com"}})
        self.assertEqual(json.loads(os.read(into, 9999)[:-1])["id"], 7)
        chrome.mode = "hand"
        self.assertRaises(desk.Busy, chrome.tell, {"id": 8, "method": "Target.getTargets"})
        chrome.hang_up()

    def test_practice(self):
        """the window of the real customers opens the one for practice, with made-up customers and twelve made-up employers"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        with unittest.mock.patch.object(pc, "launch") as opened:
            self.assertEqual(window.do("practice", {}), {"ok": True})
        opened.assert_called_once_with("window", "--practice")

    def test_new_version(self):
        """the window sees that a newer program came in, and starts again only then"""
        window = desk.Desk(self.box)
        self.addCleanup(window.server.server_close)
        self.addCleanup(window.server.shutdown)
        self.assertFalse(window.state()["newer"])
        with unittest.mock.patch.object(pc, "CODE", self.home / "app" / "aaa"):
            pc.write(self.home / "app" / "current.txt", "aaa")
            window.do("renew", {})
            self.assertEqual((window.state()["newer"], window.renewing), (False, False))
            pc.write(self.home / "app" / "current.txt", "bbb")
            self.assertTrue(window.state()["newer"])
            window.do("renew", {})
            self.assertTrue(window.renewing)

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

    def test_icon(self):
        """ApplyJet stands in the menu of the computer, once, and goes with the program"""
        for on, there in ((True, True), (True, True), (False, False), (False, False)):
            pc.icon(on)
            self.assertEqual((self.home / "icon.txt").exists(), there)


if __name__ == "__main__":
    base.main()
