"""Which AI answers the forms (gradharbour/minds.py): GPT, Grok, Gemini or a model on this computer, with a stand-in that speaks their language. No real
key, no internet. The check of the answers is the real one (form_answers.py).

  python tests/test_gradharbour_minds.py [name of a test ...]
"""
import http.server
import json
import os
import pathlib
import re
import sys
import tempfile
import threading
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base  # noqa: E402

import desk  # noqa: E402
import minds  # noqa: E402
import pc  # noqa: E402

KEY = "sk-made-up-0123456789"
GOOD = {"Have you used SQL at work?": ("Yes", "Cleaned customer lists with Python and SQL"), "Which of these tools have you used?": ("Excel\nPower BI", "Wrote the weekly sales report in Excel and Power BI"),
        "Which email marketing tool have you used?": ("Mailchimp", "Sent the monthly newsletter with Mailchimp"), "Do you hold a master's degree?": ("Yes", "MSc Business Analytics, Fictional University, 2022"),
        "Which programming language did you use to clean data?": ("Python", "Cleaned customer lists with Python and SQL"), "Have you used Python at work?": ("Yes", "Cleaned customer lists with Python and SQL")}


class Made:
    """The made-up customers without their web pages, which only the packed program has."""

    def __init__(self, tell):
        data = json.loads((desk.PAGE / "people.json").read_text(encoding="utf-8"))
        self.people, self.employers = data["people"], data["employers"]

    def sites(self):
        return []

    def roles(self, person):
        return [{"id": name, "company": company, "role": role, "url": "http://made-up.localhost/"} for name, company, role in self.employers]


class Other(unittest.TestCase):
    """The stand-in: /models and /chat/completions, as OpenAI, xAI, Google, Ollama and LM Studio have them."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        env = unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder.name, "USERPROFILE": folder.name, "HOME": folder.name})
        env.start()
        self.addCleanup(env.stop)
        self.home, self.heard, self.key, self.says, self.status = pathlib.Path(folder.name), [], KEY, GOOD, 200
        self.models = ["gpt-5.6", "gpt-image-2", "text-embedding-3-large", "gpt-5.6-mini", "gpt-realtime"]
        test = self

        class Site(http.server.BaseHTTPRequestHandler):
            def give(self, status, data, more=()):
                out = json.dumps(data).encode()
                self.send_response(status)
                for k, v in (("Content-Length", str(len(out))), *more):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(out)

            def do_GET(self):
                test.heard.append((self.path, self.headers.get("Authorization"), None))
                if test.key and self.headers.get("Authorization") != "Bearer " + test.key:
                    return self.give(401, {"error": {"message": "wrong key " + str(self.headers.get("Authorization"))}})
                return self.give(200, {"data": [{"id": x} for x in test.models]} if self.path == "/v1/models" else {})

            def do_POST(self):
                d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                test.heard.append((self.path, self.headers.get("Authorization"), d))
                if test.status == 302:
                    return self.give(302, {}, [("Location", f"http://127.0.0.1:{test.port}/somewhere-else")])
                if test.status != 200:
                    return self.give(test.status, {"error": {"message": "Eva Example"}})
                asked, text = re.findall(r"^\[(\d+)\] .*\n\| (.*)$", d["messages"][-1]["content"], re.M), ""
                for n, question in asked:
                    answer, proof = test.says.get(question, ("Unknown", ""))
                    text += f"[{n}]\nAnswer: {answer}\nProof: {proof}\n\n"
                return self.give(200, {"choices": [{"message": {"role": "assistant", "content": f"<think>Hm, [1]\nAnswer: No</think>\n=== ANSWERS ===\n{text}=== END ==="}, "finish_reason": "stop"}]})

            def log_message(self, *_):
                pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        self.port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        there = unittest.mock.patch.dict(minds.MINDS["gpt"], {"base": f"http://127.0.0.1:{self.port}/v1"})
        there.start()
        self.addCleanup(there.stop)
        made = unittest.mock.patch.object(desk, "Practice", Made)
        made.start()
        self.addCleanup(made.stop)

    def window(self, practice=True):
        d = desk.Desk(desk.Here(), practice)
        self.addCleanup(d.close)
        return d

    def test_a_key_that_works_is_kept_sealed_and_never_told_again(self):
        """a key that works is kept sealed and never told again"""
        w = self.window()
        self.assertEqual(w.do("minds", {"what": "look", "kind": "gpt"}), {"models": [], "known": False})
        with self.assertRaisesRegex(desk.Busy, "GPT: It did not accept the key"):
            w.do("minds", {"what": "look", "kind": "gpt", "key": "sk-wrong"})
        self.assertFalse((self.home / "minds.key").exists(), "a wrong key is not kept")
        said = w.do("minds", {"what": "look", "kind": "gpt", "key": f" {KEY}\n"})
        self.assertEqual(said["models"], ["gpt-5.6", "gpt-5.6-mini"], "only what one can talk with")
        self.assertEqual(w.do("minds", {"what": "look", "kind": "gpt"})["models"], said["models"], "the next time without the key")
        kept = (self.home / "minds.key").read_text()
        self.assertNotIn(KEY, bytes.fromhex(kept).decode("latin-1") if pc.WINDOWS else "")
        self.assertNotIn(KEY, json.dumps(w.state()) + "".join(p.read_text(errors="replace") for p in self.home.rglob("*") if p.is_file() and p.name != "minds.key"))
        w.do("minds", {"what": "forget", "kind": "gpt"})
        self.assertFalse((self.home / "minds.key").exists())
        self.assertEqual(w.do("minds", {"what": "look", "kind": "gpt"})["known"], False)

    def test_who_passes_the_test_answers_the_forms(self):
        """who passes the test answers the forms"""
        w = self.window()
        w.do("minds", {"what": "look", "kind": "gpt", "key": KEY})
        said = w.do("minds", {"what": "try", "kind": "gpt", "model": "gpt-5.6"})
        self.assertEqual((said["passed"], said["right"], said["of"], said["wrong"], said["open"]), (True, 8, 8, [], []))
        self.assertEqual({k: w.state()["mind"][k] for k in ("kind", "model", "label", "right")}, {"kind": "gpt", "model": "gpt-5.6", "label": "GPT", "right": 8})
        asked = [d for path, _, d in self.heard if path == "/v1/chat/completions"]
        self.assertTrue(all(key == "Bearer " + KEY for _, key, d in self.heard if d))
        self.assertEqual({k for d in asked for k in d}, {"model", "messages", "stream"}, "no tool is sent along")
        self.heard.clear()
        d = {"role": "aldermoor", "questions": [{"id": "a", "question": "Have you used Python at work?", "kind": "choice", "options": ["Yes", "No"]}, {"id": "b", "question": "Have you used SAP at work?", "kind": "choice", "options": ["Yes", "No"]}]}
        self.assertEqual(w.do("answers", {"person": "practice-eva", **d})["answers"], [{"id": "a", "answer": "Yes", "proof": "Cleaned customer lists with Python and SQL"}])
        self.assertNotIn("Liam", json.dumps(self.heard), "one customer in one conversation")

    def test_who_says_what_the_facts_do_not_say_is_refused(self):
        """what the facts do not say never gets into a form, and one that leaves too much open is not used"""
        w = self.window()
        w.do("minds", {"what": "look", "kind": "gpt", "key": KEY})
        self.says = {**GOOD, "Have you used SAP at work?": ("Yes", "Wrote the weekly sales report in Excel and Power BI"), "Have you used SQL at work?": ("No", "Cleaned customer lists with Python and SQL")}
        said = w.do("minds", {"what": "try", "kind": "gpt", "model": "gpt-5.6-mini"})
        self.assertEqual((said["wrong"], said["right"]), ([], 7), "SAP was held back by the check, and SQL waits for a person")
        w.computer.choice.use("claude")
        self.says = {}
        said = w.do("minds", {"what": "try", "kind": "gpt", "model": "gpt-5.6-mini"})
        self.assertEqual((said["passed"], len(said["open"]), said["wrong"]), (False, 5, []), "one that leaves everything open helps nobody")
        self.assertEqual(w.state()["mind"]["kind"], "claude", "Claude stays")

    def test_a_wrong_answer_that_gets_through_fails_the_test(self):
        """a wrong answer that gets through fails the test"""
        asks = lambda d: {"answers": [{"id": q["id"], "answer": "Yes" if q["options"] and "Yes" in q["options"] else "Unknown"} for q in d["questions"]]}  # noqa: E731
        said = minds.exam(asks)
        self.assertFalse(said["passed"])
        self.assertIn("Have you used SAP at work?", said["wrong"])
        self.assertIn("Are you a certified project manager?", said["wrong"])

    def test_a_model_on_this_computer_without_a_key(self):
        """a model on this computer without a key"""
        self.key, self.models = None, ["llama3.3:latest", "nomic-embed-text:latest"]
        w = self.window()
        with unittest.mock.patch.dict(minds.MINDS["local"], {"ports": (self.port,)}):
            said = w.do("minds", {"what": "look", "kind": "local"})
            self.assertEqual(said, {"models": ["llama3.3:latest"], "known": True, "port": self.port})
            self.assertTrue(w.do("minds", {"what": "try", "kind": "local", "model": "llama3.3:latest", "port": self.port})["passed"])
        self.assertTrue(all(key is None for _, key, _ in self.heard), "no key goes to it")
        self.assertEqual(w.state()["mind"]["port"], self.port)
        with unittest.mock.patch.dict(minds.MINDS["local"], {"ports": (1,)}), self.assertRaisesRegex(desk.Busy, "Start the program with your model"):
            w.do("minds", {"what": "look", "kind": "local"})
        for bad in ({"kind": "local", "port": 0}, {"kind": "local", "port": "80"}, {"kind": "local", "port": True}, {"kind": "other"}, {}):
            with self.assertRaises(desk.Busy):
                w.do("minds", {"what": "look", **bad})

    def test_real_customers_only_with_who_is_on_the_privacy_notice(self):
        """real customers only with who is on the privacy notice"""
        here = desk.Here()
        here.choice.use("gpt", "gpt-5.6")
        with self.assertRaisesRegex(pc.Failed, "made-up customers only"):
            here.talk()
        here.practice = True
        self.assertIsInstance(here.talk(), minds.Mind)
        here.practice = False
        here.choice.use("local", "llama3.3", 11434)
        self.assertIsInstance(here.talk(), minds.Mind)
        self.assertEqual([k for k, v in minds.MINDS.items() if v["customers"]], ["claude", "local"])

    def test_trouble_is_said_in_plain_words_and_the_key_goes_nowhere_else(self):
        """trouble is said in plain words and the key goes nowhere else"""
        w = self.window()
        w.do("minds", {"what": "look", "kind": "gpt", "key": KEY})
        for status, words in ((302, "did not understand"), (401, "did not accept the key"), (429, "limit is reached"), (503, "not working just now"), (404, "Choose another one")):
            self.status = status
            with self.subTest(status), self.assertRaisesRegex(desk.Busy, words) as e:
                w.do("minds", {"what": "try", "kind": "gpt", "model": "gpt-5.6"})
            self.assertNotIn("Eva", str(e.exception))
        self.assertNotIn("/somewhere-else", [path for path, _, _ in self.heard])
        self.assertIsNone(w.computer.trying)


if __name__ == "__main__":
    base.main()
