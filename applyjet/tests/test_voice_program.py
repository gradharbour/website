"""Voice control on a computer: "computer, open Word" goes to the voice program for all windows (gradharbour/whole.py), and the app keeps its address, because Chrome remembers for that address
that somebody allowed the microphone (same_door in desk.py). The voice program is a stand-in in this file, and nothing on this computer is opened.

  python tests/test_voice_program.py [name of a test ...]
"""
import contextlib
import http.server
import json
import os
import pathlib
import sys
import tempfile
import threading
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network

import desk  # noqa: E402
import whole  # noqa: E402

KEY = "made-up-key-0001"
SAYS = {"open Word": {"did": "Opened Word.", "ms": 12}, "open nothing": {"no": "I found no program called nothing.", "why": "not_found"}, "delete the report": {"ask": "Delete report.txt?", "id": "q7", "s": 30},
        "find three hotels": {"doing": "Thinking about the steps.", "id": "t3"}, "strange": ["no", "form"], "long": {"did": "x" * 900}}


class Program(http.server.BaseHTTPRequestHandler):
    """As the address of the voice program says it (its SAY.md): one key, and no request that comes from a page."""
    key, asked = KEY, []

    def give(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def heard(self):
        if self.headers.get("Origin") or self.headers.get("Sec-Fetch-Site"):
            return self.give({"no": "Not for a page.", "why": "origin"}, 403)
        if self.headers.get("Authorization") != "Bearer " + type(self).key:
            return self.give({"no": "Wrong key.", "why": "key"}, 401)
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or "null")
        self.asked.append((self.path, data))
        if self.path == "/say":
            return self.give(SAYS.get(data["text"], {"no": "Not understood.", "why": "unknown"}))
        return self.give({"/yes": {"did": "Deleted report.txt.", "ms": 3}, "/no": {"did": "Left it.", "ms": 1}, "/stop": {"did": "Stopped.", "ms": 1}, "/answer?id=t3": {"did": "Three hotels are open.", "ms": 1500}}.get(self.path, {"no": "Gone.", "why": "gone"}))

    do_GET = do_POST = heard

    def log_message(self, *a):
        pass


class Whole(unittest.TestCase):
    def setUp(self):
        self.box = tempfile.TemporaryDirectory(prefix="gh-voice-")
        self.addCleanup(self.box.cleanup)
        self.file = pathlib.Path(self.box.name) / "say.json"
        set_ = unittest.mock.patch.dict(os.environ, {"FREEFALL_SAY_FILE": str(self.file)})
        set_.start()
        self.addCleanup(set_.stop)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Program)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        Program.key, Program.asked = KEY, []
        self.write()

    def write(self, **more):
        self.file.write_text(json.dumps({"v": 1, "url": f"http://127.0.0.1:{self.server.server_address[1]}", "key": Program.key, "pid": 1, **more}), encoding="utf-8")

    def test_said(self):
        self.assertEqual(whole.ask({"what": "say", "text": "  open   Word "}), {"did": "Opened Word."})
        self.assertEqual(whole.ask({"what": "say", "text": "open nothing"}), {"no": "I found no program called nothing.", "why": "not_found"})
        self.assertEqual(whole.ask({"what": "say", "text": "delete the report"}), {"ask": "Delete report.txt?", "id": "q7"})
        self.assertEqual([whole.ask({"what": what, "id": "q7"}) for what in ("yes", "no")], [{"did": "Deleted report.txt."}, {"did": "Left it."}])
        self.assertEqual(whole.ask({"what": "say", "text": "find three hotels"}), {"doing": "Thinking about the steps.", "id": "t3"})
        self.assertEqual([whole.ask({"what": "answer", "id": "t3"}), whole.ask({"what": "stop"})], [{"did": "Three hotels are open."}, {"did": "Stopped."}])
        self.assertEqual(Program.asked[0], ("/say", {"text": "open Word"}))
        self.assertEqual(whole.ask({"what": "say", "text": " "})["why"], "unknown")
        self.assertEqual((whole.ask({"what": "say", "text": "strange"})["why"], len(whole.ask({"what": "say", "text": "long"})["did"])), ("failed", 300))

    def test_a_question_has_only_letters(self):
        whole.ask({"what": "answer", "id": "../../state?x=1&id=t3"})
        self.assertEqual(Program.asked[-1][0], "/answer?id=statex1idt3")

    def test_it_was_started_anew(self):
        """Its key is another one now. The file says it."""
        was, Program.key = whole.door(), "made-up-key-0002"
        reads = [was, None]
        with unittest.mock.patch.object(whole, "door", side_effect=lambda: reads.pop(0) or (was[0], Program.key)):
            self.assertEqual(whole.ask({"what": "say", "text": "open Word"}), {"did": "Opened Word."})
        self.assertEqual(whole.ask({"what": "say", "text": "open Word"}), {"no": whole.STRANGE, "why": "away"})       # the old key stands in the file: asked twice, not for ever

    def test_nobody_is_there(self):
        self.server.shutdown()
        self.server.server_close()
        self.assertEqual(whole.ask({"what": "say", "text": "open Word"}), {"no": whole.AWAY, "why": "away"})
        self.file.unlink()
        self.assertEqual(whole.ask({"what": "yes", "id": "q7"}), {"no": whole.AWAY, "why": "away"})

    def test_only_this_computer(self):
        """What stands in the file may name another place. Nothing goes there."""
        for url in ("http://example.com:80", "http://127.0.0.1.example.com:47620", "https://127.0.0.1:47620", "http://127.0.0.1:47620/x", "http://10.0.0.2:47620"):
            self.write(url=url)
            self.assertIsNone(whole.door(), url)
        for key in ("", "short", "with a space in it", "line\nline-line"):
            self.write(key=key)
            self.assertIsNone(whole.door(), key)
        for text in ("", "[]", "{}", "null", "no json"):
            self.file.write_text(text, encoding="utf-8")
            self.assertIsNone(whole.door(), text)


class Door(unittest.TestCase):
    def setUp(self):
        self.box = tempfile.TemporaryDirectory(prefix="gh-voice-")
        self.addCleanup(self.box.cleanup)
        self.kept = pathlib.Path(self.box.name) / "window.port"

    def open(self):
        server = desk.same_door(self.kept, http.server.BaseHTTPRequestHandler)
        self.addCleanup(server.server_close)
        return server, server.server_address[1]

    def test_the_same_at_every_start(self):
        server, first = self.open()
        self.assertEqual(self.kept.read_text(encoding="utf-8"), str(first))
        server.server_close()
        self.assertEqual(self.open()[1], first)

    def test_somebody_else_has_it(self):
        server, first = self.open()
        self.assertNotEqual(self.open()[1], first)                  # the first one is still open, as another program may be
        self.assertNotEqual(self.kept.read_text(encoding="utf-8"), str(first))

    def test_what_stands_there_is_no_number(self):
        for text in ("", "80", "70000", "x"):
            self.kept.write_text(text, encoding="utf-8")
            server, port = self.open()
            self.assertTrue(1024 < port < 65536, text)
            server.server_close()

    def test_the_language_may_load(self):
        """Chrome fetches the words of a language as a part of itself. The window of the app lets it, the browsers of the customers do not."""
        started = []
        with tempfile.TemporaryDirectory(prefix="gh-voice-") as box, unittest.mock.patch.object(desk, "find_chrome", return_value="chrome"), unittest.mock.patch.object(desk.subprocess, "Popen", side_effect=lambda words, **more: started.append(words)):
            made = unittest.mock.Mock(home=pathlib.Path(box), address=lambda: "http://127.0.0.1:1/")
            desk.Desk.window(made)
        self.assertNotIn("--disable-component-update", started[0])
        self.assertIn("--disable-component-update", desk.LIGHT)


if __name__ == "__main__":
    with contextlib.suppress(AttributeError):
        sys.stdout.reconfigure(encoding="utf-8")
    unittest.main()
