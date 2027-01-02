"""Which AI answers the forms (gradharbour/minds.py): GPT, Grok, Gemini or a model on this computer, with a stand-in that speaks their language, and ChatGPT
through a stand-in for OpenAI's program (tests/gradharbour/codex.py). No real key, no real log-in, no internet. The check of the answers is the real one
(form_answers.py).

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
import time
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base  # noqa: E402

import desk  # noqa: E402
import minds  # noqa: E402
import pc  # noqa: E402

KEY = "sk-made-up-0123456789"
CODEX = base.HERE / "gradharbour" / "codex.py"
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
        test, names = self, set()
        self.addCleanup(lambda: self.assertLessEqual(names, {"setup/1.0"}, "an AI does not hear our name"))

        class Site(http.server.BaseHTTPRequestHandler):
            def give(self, status, data, more=()):
                out = json.dumps(data).encode()
                self.send_response(status)
                for k, v in (("Content-Length", str(len(out))), *more):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(out)

            def do_GET(self):
                names.add(self.headers.get("User-Agent"))
                test.heard.append((self.path, self.headers.get("Authorization"), None))
                if test.key and self.headers.get("Authorization") != "Bearer " + test.key:
                    return self.give(401, {"error": {"message": "wrong key " + str(self.headers.get("Authorization"))}})
                return self.give(200, {"data": [{"id": x} for x in test.models]} if self.path == "/v1/models" else {})

            def do_POST(self):
                d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                names.add(self.headers.get("User-Agent"))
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
        with self.assertRaisesRegex(pc.Failed, "not allowed for this customer yet"):
            here.talk(True)
        self.assertIsInstance(here.talk("any"), minds.Mind)          # an owner allowed every linked AI for this customer
        here.practice = True
        self.assertIsInstance(here.talk(), minds.Mind)
        here.practice = False
        here.choice.use("local", "llama3.3", 11434)
        self.assertIsInstance(here.talk(), minds.Mind)
        self.assertEqual({k: v["customers"] for k, v in minds.MINDS.items() if v["customers"]}, {"claude": True, "chatgpt": "listed", "gpt": "any", "grok": "any", "gemini": "any", "local": True})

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

    def test_chatgpt_passes_the_test_and_answers_for_whom_it_may(self):
        """ChatGPT with the log-in of this computer: tested like the others, for made-up customers and for those whom an owner switched it on for"""
        says = codex(self, answers="".join(f"[{n}]\nAnswer: {a}\nProof: {b}\n" for n, (a, b) in enumerate([GOOD.get(q[0], ("Unknown", "")) for q in minds.QUESTIONS], 1)))
        full, w = says.last, self.window()
        says(**{**full, "in": False})
        with self.assertRaisesRegex(desk.Busy, "logged in to ChatGPT"):
            w.do("minds", {"what": "look", "kind": "chatgpt"})
        minds.SEEN.clear()
        says(**full)
        said = w.do("minds", {"what": "look", "kind": "chatgpt"})
        self.assertEqual((len(said["models"]), said["known"]), (1, True))
        self.assertTrue(w.do("minds", {"what": "try", "kind": "chatgpt", "model": said["models"][0]})["passed"])
        self.assertEqual((w.state()["mind"]["kind"], w.state()["mind"]["right"]), ("chatgpt", 8))
        says("limit7200", **full)
        with self.assertRaisesRegex(desk.Busy, "ChatGPT's limit is reached"):
            w.do("minds", {"what": "try", "kind": "chatgpt", "model": said["models"][0]})       # nobody else sits the test for it
        here = desk.Here()
        here.claude = ["no-such-program"]
        self.assertEqual(here.talk(gpt=True).who, "chatgpt")
        with self.assertRaisesRegex(pc.Failed, "ChatGPT is not switched on for this customer"):
            here.talk()
        here.practice = True
        self.assertEqual(here.talk().who, "chatgpt")


def heard(path):
    """What a stand-in was given, in the order of time. Each of its processes writes a file of its own (gradharbour/says.py): talk says which one it was."""
    return sorted(({"talk": one.name, **json.loads(x)} for one in path.parent.glob(path.name + ".*") for x in one.read_text(encoding="utf-8").splitlines()), key=lambda x: x["at"])


def codex(test, *how, **more):
    """tests/gradharbour/codex.py instead of the real program. Returns the function that says how it answers from now on; its .heard() is what it was given."""
    folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    test.addCleanup(folder.cleanup)
    plan, given = pathlib.Path(folder.name, "codex.json"), pathlib.Path(folder.name, "heard.txt")

    def says(*how, **more):
        says.last = more
        plan.write_text(json.dumps({"heard": str(given), "next": list(how), **more}), encoding="utf-8")
    says.heard = lambda: heard(given)
    says.folder = pathlib.Path(folder.name)
    says(*how, **more)
    minds.SEEN.clear()
    test.addCleanup(minds.SEEN.clear)
    for patch in (unittest.mock.patch.dict(os.environ, {"FAKE_CODEX": str(plan)}), unittest.mock.patch.object(minds, "find_codex", lambda: [sys.executable, str(CODEX)]), unittest.mock.patch.object(pc, "OVERLOAD", (0.01,))):
        patch.start()
        test.addCleanup(patch.stop)
    return says


class Begins(unittest.TestCase):
    def test_a_refused_plan_names_its_reason(self):
        """what stops the work before it begins stands in the log in the words of the command, on one line"""
        line = pc.Line.__new__(pc.Line)
        line.doing, line.tidy, line.log = lambda **now: None, lambda: None, lambda text: None
        line.pc = unittest.mock.Mock(**{"who.return_value": "claude"})
        line.program = lambda *words, **more: (1, {"ok": False, "error": "There is no agent key on this computer yet.\n  The owner makes one."})
        with self.assertRaisesRegex(pc.Failed, "^start: the plan was refused: There is no agent key on this computer yet. The owner makes one.$"):
            line.round()


class Codex(unittest.TestCase):
    """ChatGPT with a person's own log-in, through OpenAI's program."""

    def talk(self, stop=lambda: None):
        return minds.ChatGPT(self.says.folder / "empty", stop)

    def trouble(self, *how, **more):
        self.says = codex(self, *how, **more)
        with self.assertRaises(pc.Trouble) as got, self.talk() as talk:
            talk.ask("PAGE part === CV ===")
        return got.exception

    def test_a_conversation(self):
        """a conversation: no tool, no key of ours, nothing on this computer, and everything said before is given again"""
        self.says = codex(self)
        with unittest.mock.patch.dict(os.environ, {"OPENAI_API_KEY": "sk-no", "CODEX_API_KEY": "sk-no", "GRADHARBOUR_AGENT_KEY": "gha_no", "CLAUDE_CODE_OAUTH_TOKEN": "no", "CODEX_HOME": "/there"}), self.talk() as talk:
            self.assertEqual(talk.ask("Caf\u00e9 \u2019 PAGE ONE part === CV ==="), "=== CV ===\n# CV\n=== END ===", "the last thing it says is the answer")
            self.assertIn("SCORE: 4.4/5", talk.ask("PAGE TWO part === EVALUATION ==="))
        one, two = self.says.heard()
        self.assertEqual(one["text"], "Caf\u00e9 \u2019 PAGE ONE part === CV ===")
        self.assertRegex(two["text"], r"(?s)PAGE ONE.*# CV.*PAGE TWO")
        self.assertEqual((one["folder"], one["env"]), ([], ["CODEX_HOME"]))
        args = one["args"]
        for name in ("shell_tool", "unified_exec", "code_mode_host", "multi_agent", "browser_use", "computer_use", "plugins", "apps", "hooks"):
            self.assertIn(name, [b for a, b in zip(args, args[1:]) if a == "--disable"])
        for word in ("--ephemeral", "--ignore-user-config", "--ignore-rules", "--strict-config", "read-only", "web_search=disabled"):
            self.assertIn(word, args)
        self.assertNotIn("PAGE", " ".join(args), "what stands in the command every program here can read")
        self.assertEqual([p for p in self.says.folder.rglob("*") if p.is_file() and not p.name.startswith(("codex.json", "heard.txt"))], [])

    def test_the_limit(self):
        """the limit: until when, as it says it. Without a time: half an hour"""
        for how, seconds in (("limit7200", 7200), (f"limit{20 * pc.DAY}", 20 * pc.DAY), ("limit", 1800)):
            with self.subTest(how):
                e = self.trouble(how)
                self.assertIsInstance(e, pc.Rests)
                self.assertEqual(e.code, "gpt-limit")
                self.assertAlmostEqual(e.until, time.time() + seconds, delta=3700 if seconds > pc.DAY else 70)

    def test_logged_out_or_too_busy(self):
        """a log-in that ended, too many at once, a program that does not know our settings"""
        e = self.trouble("out")
        self.assertEqual((type(e), e.code), (pc.Rests, "gpt-signed-out"))
        e = self.trouble("busy", "busy")
        self.assertEqual((type(e), e.code, len(self.says.heard())), (pc.Rests, "other", 2))
        self.assertIn("too busy", str(e))
        e = self.trouble("old")
        self.assertIsInstance(e, pc.Rests)
        self.assertIn("another version than ApplyJet knows", str(e))
        self.says = codex(self, "busy")
        with self.talk() as talk:
            self.assertIn("# CV", talk.ask("PAGE part === CV ==="), "the second try is good")
        self.says = codex(self, "off")
        with self.talk() as talk, self.assertRaisesRegex(pc.Failed, "ChatGPT"):
            talk.ask("PAGE part === CV ===")

    def test_a_tool_is_refused(self):
        """an answer that came with a command or a helper is not used, and nobody goes on"""
        for how in ("tool", "helper"):
            with self.subTest(how):
                e = self.trouble(how)
                self.assertNotIsInstance(e, pc.Rests)
                self.assertIn("must not have", str(e))

    def test_it_stops_at_once(self):
        """whoever stops this computer or closes the form does not wait for the answer, and the program ends with it"""
        self.says = codex(self, "hang")
        began = time.monotonic()

        def stop():
            if time.monotonic() - began > 1:
                raise pc.Failed("stopped")
        with self.talk(stop) as talk, self.assertRaisesRegex(pc.Failed, "stopped"):
            talk.ask("PAGE part === CV ===")
        time.sleep(3.5)
        self.assertFalse((self.says.folder / "late.txt").exists())

    def test_who_is_signed_in(self):
        """who is signed in costs nothing, is kept for a minute and never fails"""
        says = codex(self)
        self.assertEqual(minds.signed(["no-such-program"]), {"claude": "missing", "chatgpt": "on"})
        says(**{"in": False})
        self.assertEqual(minds.signed(["no-such-program"])["chatgpt"], "on", "asked a moment ago")
        for logged_in, said in ((False, "out"), ("key", "out"), (True, "on")):
            minds.SEEN.clear()
            says(**{"in": logged_in})
            self.assertEqual(minds.signed(["no-such-program"])["chatgpt"], said, logged_in)
        with unittest.mock.patch.object(minds, "find_codex", lambda: None):
            self.assertEqual(minds.signed(["no-such-program"])["chatgpt"], "missing")
        with unittest.mock.patch.object(minds, "find_codex", lambda: [sys.executable, "-c", "print('?')"]), unittest.mock.patch.object(pc, "find_claude", lambda: [sys.executable, "-c", "print('?')"]):
            self.assertEqual(minds.signed(), {"claude": "on", "chatgpt": "on"}, "it ended well: the first question tells the rest")


if __name__ == "__main__":
    base.main()
