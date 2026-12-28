"""The ApplyJet window (gradharbour/desk.py) without a browser: whose browser stays, what the window may ask, and what is deleted. With real browsers and
the made-up employers: node server/check-apply-window.mjs of the website.

  python tests/test_gradharbour_desk.py [name of a test ...]
"""
import http.server
import json
import os
import pathlib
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
        self.home, self.people = pathlib.Path(folder.name), list(PEOPLE)
        test = self

        class Site(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/api/agent/roster" and test.people is not None else 401)
                self.end_headers()
                self.wfile.write(json.dumps({"people": test.people}).encode())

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

    def test_icon(self):
        """ApplyJet stands in the menu of the computer, once, and goes with the program"""
        for on, there in ((True, True), (True, True), (False, False), (False, False)):
            pc.icon(on)
            self.assertEqual((self.home / "icon.txt").exists(), there)


if __name__ == "__main__":
    base.main()
