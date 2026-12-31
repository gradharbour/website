"""The computers of the team (gradharbour/pc.py) against GradHarbour's REAL server code on this computer: they join, work, stop and go.

  python tests/test_gradharbour_pc.py [name of a test ...]

Every computer has a made-up home folder. The real start-up entry, the real key folder, a real Claude and the real website are never touched: Claude is
tests/gradharbour/claude.py, and making the Word file and the ten checks answer at once, as in tests/test_gradharbour_day.py.
"""
import contextlib
import http.server
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base, db, run  # noqa: E402

import few  # noqa: E402
import form_answers  # noqa: E402
import pc  # noqa: E402

FAKE = base.HERE / "gradharbour" / "claude.py"
NAMES = ("nora", "byrne", "omar", "haddad", "@example.com")


class Shapes(unittest.TestCase):
    def test_answer(self):
        """an answer counts by its marks alone: what is cut off is nothing, and words and names of files around it are not read"""
        self.assertEqual(pc.parts("Sure.\n=== CV ===\n```md\n# A\n```\n=== END ===\nBye"), {"CV": "# A"})
        for bad in ("", "# A", "=== CV ===\n# A", "=== CV ===\n=== END ===", "=== /etc/x ===\n# A\n=== END ==="):
            self.assertEqual(pc.parts(bad), {}, bad)

    def test_scripts(self):
        """the two programs that a line starts can be read by PowerShell 5.1 and by bash, and hold nothing but the two places for the server"""
        folder = pathlib.Path(pc.__file__).parent / "join"
        for name in ("windows.ps1", "mac.sh"):
            text = (folder / name).read_text(encoding="utf-8")
            self.assertEqual(sorted(set(re.findall(r"\{\{\w+\}\}", text))), ["{{TICKET}}", "{{URL}}"])
            text.encode("ascii")
        if os.name == "nt":
            said = subprocess.run(["powershell", "-NoProfile", "-Command", f"$e=$null; [void][Management.Automation.Language.Parser]::ParseFile('{folder / 'windows.ps1'}', [ref]$null, [ref]$e); $e.Count"],
                                  capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
            self.assertEqual(said.stdout.strip(), "0", said.stdout + said.stderr)
        elif shutil.which("bash"):
            self.assertEqual(subprocess.run(["bash", "-n", str(folder / "mac.sh")]).returncode, 0)

    @unittest.skipUnless(os.name == "nt", "PowerShell 5.1")
    def test_finds_python(self):
        """Python in the folder of somebody called Zo\u00e9 is found and runs, and a launcher without any Python says so without ending the set-up"""
        with tempfile.TemporaryDirectory() as root:
            there, empty = pathlib.Path(root, "Zo\u00e9 \u00d3 Byrne"), pathlib.Path(root, "empty")
            subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(there)], check=True, **pc.QUIET)
            empty.mkdir()
            (empty / "py.cmd").write_text("@echo No suitable Python runtime found 1>&2\n@exit /b 103\n")
            script = pathlib.Path(root, "try.ps1")
            text = (pathlib.Path(pc.__file__).parent / "join" / "windows.ps1").read_text(encoding="utf-8")
            script.write_text("$ErrorActionPreference = 'Stop'\n" + text[text.index("  function FindPython"):text.index("  function Get-Program")]
                              + "\n$p = FindPython\nif ($p) { & $p -c 'print(41 + 1)' } else { 'none' }\n", encoding="ascii")
            for path, want in ((there / "Scripts", "42"), (empty, "none")):
                said = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)], capture_output=True, text=True, errors="replace",
                                      env={**os.environ, "PATH": f"{path};C:\\Windows\\System32"}, **pc.QUIET)
                self.assertEqual(said.stdout.strip(), want, said.stderr)


class Alone(unittest.TestCase):
    def test_tells_the_steps(self):
        """adding a computer says each step, and goes on when nobody hears it"""
        heard = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                heard.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                self.send_response(200 if len(heard) < 3 else 500)
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *_):
                pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.box.note(url=f"http://127.0.0.1:{server.server_port}")
        pc.tell(self.box, "ticket", "login", "x" * 300, True)
        pc.tell(self.box, "ticket", "login")
        pc.tell(self.box, "ticket", "test", ValueError("no"))    # the website is away
        pc.tell(self.box, "", "test")                            # no line: nobody asked
        self.box.note(url="http://127.0.0.1:9")
        pc.tell(self.box, "ticket", "test")
        self.assertEqual(heard, [("/api/agent/join/ticket/step", x) for x in ({"step": "login", "stuck": "x" * 200, "asks": True}, {"step": "login"}, {"step": "test", "stuck": "no", "asks": False})])

    """One computer without a website: what goes wrong around the work never ends it, and never makes it run without a pause."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder.name, "USERPROFILE": folder.name, "HOME": folder.name})
        env.start()
        self.addCleanup(env.stop)
        self.box = pc.Computer()
        self.box.note(name="desk", url="http://127.0.0.1:9", key_seen=time.time(), state="on")

    def site(self, answer):
        """A website that answers every call in this way. Returns its address and the keys that it was sent."""
        keys = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                keys.append(self.headers.get("Authorization"))
                answer(self)

            def log_message(self, *_):
                pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}", keys

    def test_website(self):
        """half an answer is no answer, and the key never follows to another address"""
        def half(h):
            h.send_response(200)
            h.send_header("Content-Length", "1000")
            h.end_headers()
            h.wfile.write(b"PK")
        self.box.state["url"] = self.site(half)[0]
        self.assertRaises(pc.Away, self.box.http, "GET", "/api/agent/app", key="gha_x", raw=True)
        other, keys = self.site(lambda h: (h.send_response(200), h.end_headers(), h.wfile.write(b"{}")))

        def away(h):
            h.send_response(302)
            h.send_header("Location", other + "/api/agent/me")
            h.end_headers()
        self.box.state["url"] = self.site(away)[0]
        with contextlib.suppress(pc.Away):
            self.box.http("GET", "/api/agent/me", key="gha_x")
        self.assertEqual(keys, [])

    def test_goes_on(self):
        """a full disk that is empty again, and a fault that nobody thought of"""
        box, full = self.box, [True]

        def able():
            if full[0]:
                raise pc.Trouble("other", "The disk of this computer is full")
        with unittest.mock.patch.multiple(box, able=able, beat=lambda take=0, *forms: {}, round=lambda: False):
            box.turn()
            self.assertTrue(box.problem)
            full[0] = False
            box.turn()
            self.assertIsNone(box.problem)
        turns = []

        def turn():
            turns.append(1)
            if len(turns) == 1:
                raise TypeError("something new")
            box.quitting = True
            return 0
        with unittest.mock.patch.multiple(box, turn=turn, wait=lambda s: None):
            box.run()
        self.assertEqual(len(turns), 2)

    def test_no_loop(self):
        """what shows itself only at work (LibreOffice that is there and broken) is not tried again the next minute: each time costs a customer's CV"""
        box, rounds = self.box, []

        def program(name, *words, **_):
            if words[0] == "start":
                rounds.append(1)
                return 0, {"plan": [{"client": "x"}]}
            return 0, {}

        def customer(cid):
            raise pc.Trouble("office-missing", "LibreOffice does not work on this computer")
        with unittest.mock.patch.multiple(box, able=lambda: None, beat=lambda take=0, *forms: {}, program=program, customer=customer):
            for _ in range(4):
                box.turn()
        self.assertEqual(len(rounds), 1)

    def test_taken_away_at_work(self):
        """a computer that is taken away in the middle of a command: the command ends with it, and writes nothing after the folder is deleted"""
        code = pathlib.Path(os.environ["GRADHARBOUR_HOME"], "code")
        (code / "gradharbour").mkdir(parents=True)
        late = code / "late.txt"
        (code / "gradharbour" / "few.py").write_text(f"import time\ntime.sleep(4)\nopen({str(late)!r}, 'w').close()\n")

        def gone():
            raise pc.Gone()
        with unittest.mock.patch.object(pc, "CODE", code), unittest.mock.patch.object(self.box, "alive", gone):
            self.assertRaises(pc.Gone, self.box.program, "few.py", "x")
        time.sleep(4.5)
        self.assertFalse(late.exists())

    def test_opens_the_window(self):
        """A role was approved whose form is filled in by itself: the window opens once for it, and not again for whoever closed it"""
        desk = pc.window()
        with tempfile.TemporaryDirectory() as folder, unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder}), unittest.mock.patch.object(pc, "launch") as opened, \
                unittest.mock.patch.object(desk, "find_chrome", lambda: "chrome"):
            box, said = pc.Computer(), {}
            box.note(url="http://127.0.0.1:9", name="desk")
            box.ask = lambda method, path, body=None, **k: {"at": "x", "orders": [], **said}
            first, second = "2026-12-31T09:00:00.000Z", "2026-12-31T09:30:00.000Z"
            said["fill"] = first
            box.beat()
            opened.assert_not_called()                           # a command that only calls once opens nothing
            box.shows = True
            for _ in range(3):
                box.beat()
            opened.assert_called_once_with("window")
            self.assertTrue(pc.Computer().state["filled"] == first, "and it is known in the next program")
            said["fill"] = second
            with pc.lock(box.home / "window.lock") as mine:
                self.assertTrue(mine)
                box.beat()                                       # it is open: it looks for itself
            self.assertEqual(opened.call_count, 1)
            said["fill"] = "2026-12-31T10:00:00.000Z"
            box.beat()
            self.assertEqual(opened.call_count, 2)
            del said["fill"]
            box.beat()
            with unittest.mock.patch.object(desk, "find_chrome", lambda: None):
                said["fill"] = "2026-12-31T11:00:00.000Z"
                box.beat()                                       # no Chrome: no window, and the work goes on
            self.assertEqual(opened.call_count, 2)
            # The computer was switched off with a form that had not begun: it gets its window again. A newer program that took over (wait) opens nothing twice.
            for wait, opens in ((60, 2), (0, 3)):
                again = pc.Computer()

                def turn(one=again):
                    one.beat()
                    one.quitting = True
                    return 0
                again.ask, again.turn = box.ask, turn
                with unittest.mock.patch.object(pc, "icon"), unittest.mock.patch.object(again, "leftovers"), unittest.mock.patch.object(again, "wait"):
                    again.run(wait)
                self.assertEqual(opened.call_count, opens)

    def test_update_later(self):
        """an update that broke off is tried again the same day. Only a program that does not start waits for the next one"""
        box = self.box
        box.newest = "b" * 12
        with unittest.mock.patch.object(box, "ask", lambda *a, raw=False, **k: b"half" if raw else {"app": {"version": "b" * 12, "sha256": "0" * 64}}):
            self.assertFalse(box.update())
        self.assertTrue(box.wants_update(time.time() + pc.DAY))
        self.assertFalse(box.wants_update(time.time()))


@unittest.skipUnless(base.REAL, "needs GRADHARBOUR_CODE")
class Computers(day.Day):
    locals().update({name: None for name in dir(day.Day) if name.startswith("test")})       # its tools are used here, its tests are run there

    def setUp(self):
        super().setUp()
        self.root, self.first = self.home, self.store
        self.heard = self.home / "heard.txt"
        self.plan = self.home / "claude.json"
        self.says()
        for where, name, value in ((pc, "BEAT", 0), (pc, "OVERLOAD", (0.01,)), (run, "POOL", [])):
            patch = unittest.mock.patch.object(where, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        os.environ["FAKE_CLAUDE"] = str(self.plan)
        for name in ("GRADHARBOUR_URL", "GRADHARBOUR_AGENT_KEY", "APPLYJET_DB", "APPLYJET_CLIENTS"):
            os.environ.pop(name)

    def says(self, *how, **more):
        self.plan.write_text(json.dumps({"heard": str(self.heard), "next": list(how), **more}), encoding="utf-8")

    def ready(self, *ids):
        """Customers whom the team has started, with confirmed facts. This side has never heard of them."""
        for id in ids:
            self.person(id)
            self.op("facts", id=id, text=base.theirs((base.DEMO / "profile" / "facts.md").read_bytes(), id).decode())
            self.op("settings", id=id, settings={"schedule.slots": [{"start": "00:00", "end": "24:00"}], "schedule.max_per_run": 1})

    def computer(self, name="Desk", person="owner"):
        test, folder, newest = self, self.root / f"{person}-{name}", self.op("computers")["newest"]

        class Box(pc.Computer):
            claude = [sys.executable, str(FAKE)]

            def version(self):
                return newest                                    # no update by itself: test_key_and_program has that

            def able(self):
                if not self.logged_in():
                    raise pc.Trouble("claude-signed-out")

            def program(self, name, *words, stdin=None, timeout=0):
                """The same command in this process, where the slow parts are played (tests/test_gradharbour_day.py)."""
                (self.work / "tmp").mkdir(parents=True, exist_ok=True)
                out, err = io.StringIO(), io.StringIO()
                run.POOL.clear()
                with unittest.mock.patch.dict(os.environ, {**self.env(), "USERPROFILE": str(folder), "HOME": str(folder)}, clear=True), contextlib.closing(db.Store()) as test.store, \
                        unittest.mock.patch.object(test, "home", self.work), unittest.mock.patch.object(sys, "stdin", io.StringIO(stdin or "")):
                    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                        code = {"run.py": run, "few.py": few, "form_answers.py": form_answers}[name].main(list(words))
                test.store = test.first
                run.gh.STOP.clear()
                self.calls = [*getattr(self, "calls", []), (words[0], code, out.getvalue())]
                return code, json.loads(out.getvalue())

        with self.at(folder), unittest.mock.patch.object(pc.platform, "node", lambda: name):
            box = Box()
            box.note(url=self.url)
            pc.join(box, self.op("line", person=person)["ticket"], "0")
        box.folder = folder
        return box

    @contextlib.contextmanager
    def at(self, folder):
        with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": str(folder), "USERPROFILE": str(folder), "HOME": str(folder)}):
            yield

    def turn(self, box):
        with self.at(box.folder):
            return box.turn()

    def clean(self, *boxes):
        """Nothing of a customer lies on these computers."""
        for box in boxes:
            for path in box.folder.rglob("*"):
                if path.is_file():
                    text = (str(path) + path.read_bytes().decode("latin-1")).lower()
                    for name in NAMES:
                        self.assertNotIn(name, text, path)

    def texts(self):
        return [json.loads(x)["text"] for x in self.heard.read_text(encoding="utf-8").splitlines() if '"text"' in x]

    def built(self, *ids):
        return [len(self.there(id)["cvs"]) for id in ids]

    def test_two(self):
        """two fresh computers and three customers: each customer once, no search twice, Claude sees no key, place, email or phone, and nothing stays"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar", "p-mei")
        a, b = self.computer(), self.computer("Laptop")
        self.turn(a)
        self.assertEqual(sum(self.built("p-nora", "p-omar", "p-mei")), 1)
        self.clean(a)
        self.turn(b)
        self.turn(a)
        self.assertEqual(self.built("p-nora", "p-omar", "p-mei"), [1, 1, 1])
        for box in (a, b, a):
            self.turn(box)
        state = self.op("state")
        self.assertEqual([len(x["working"]) for x in state["people"].values()], [1, 1, 1], "nobody was looked at again within the hour")
        self.assertEqual({x["agent"] for p in state["people"].values() for x in p["working"]}, {"owner-desk", "owner-laptop"})
        self.assertEqual(state["leases"], [])
        self.clean(a, b)
        heard = self.heard.read_text(encoding="utf-8")
        for secret in (str(self.root), "gha_", "nora-byrne", "+353", "@example.com", "Stamp", "run.py"):
            self.assertNotIn(json.dumps(secret)[1:-1], heard)
        first = json.loads(heard.splitlines()[0])
        self.assertEqual((first["folder"], first["env"], first["args"][first["args"].index("--tools") + 1]), ([], [], ""))
        self.assertEqual(self.op("computers")["computers"][0]["problem"], None)

    ASKS = [{"question": "Have you used Mailchimp?", "kind": "choice", "options": ["Yes", "No"]}, {"question": "Have you used Salesforce?", "kind": "choice", "options": ["Yes", "No"]}]
    SAYS = "[1]\nAnswer: Yes\nProof: Runs the monthly and weekly email newsletters in Mailchimp to 9,500 subscribers.\n[2]\nAnswer: Yes\nProof: Mailchimp, Google Analytics"

    def form_of(self, match):
        return [(x["answer"], x["by"]) for x in self.op("form_asks", match=match)["questions"]]

    def test_form(self):
        """a form that waits comes before all other work: what the facts prove is answered, the rest stays open for a person, and nothing of it stays here"""
        self.ready("p-nora")
        a = self.computer()
        self.op("form_asks", id="p-nora", match="f-1", questions=self.ASKS)
        self.says(answers=self.SAYS)
        self.assertEqual(self.turn(a), 1)
        self.assertEqual(self.form_of("f-1"), [("Yes", "AI"), (None, None)])
        self.assertEqual(self.built("p-nora"), [0], "the CV comes with the next look")
        first, again = [x for x in self.texts() if "ANSWERS" in x]
        self.assertIn("| Have you used Mailchimp?", first)
        self.assertIn("[2] no fact names Salesforce", again)
        for secret in (str(self.root), "gha_", "+353", "@example.com", "Stamp", "p-nora"):
            self.assertNotIn(secret, first + again)
        self.clean(a)
        log = (a.folder / "log" / "worker.log").read_text(encoding="utf-8")
        self.assertIn("a form: 1 of 2 questions answered", log)
        self.assertNotRegex(log, "Salesforce|Acme|Mailchimp")

    def test_form_between(self):
        """a form that comes in the middle of a CV does not wait for its end. Claude's limit gives it to a person, and the CV later to a better hour"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a = self.computer()
        whole = a.whole

        def ask_now(*words):
            if not self.op("form_asks", match="f-2")["questions"]:
                self.op("form_asks", id="p-nora", match="f-2", questions=self.ASKS)
            return whole(*words)
        a.whole = ask_now
        self.says(answers=self.SAYS)
        with unittest.mock.patch.object(pc, "FORMS", 0):
            self.turn(a)
        self.assertEqual(self.form_of("f-2"), [("Yes", "AI"), (None, None)])
        self.assertEqual(self.built("p-nora"), [1])
        self.op("form_asks", id="p-nora", match="f-3", questions=self.ASKS)
        self.says("limit", answers=self.SAYS)
        self.turn(a)
        self.assertEqual(self.form_of("f-3"), [(None, None), (None, None)])
        order = self.op("state")["orders"][-1]
        self.assertEqual((order["kind"], order["state"], a.problem["code"]), ("answers", "failed", "claude-limit"))

    def test_answers(self):
        """an answer without its end is asked for again, names of files in it lead nowhere, a failed check comes back with only what is wrong"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a = self.computer()
        self.bad = ["two sentences read like a machine"]
        self.says("cut", "paths")
        self.turn(a)
        self.assertEqual(self.built("p-nora"), [1])
        texts = self.texts()
        self.assertTrue(any(x.startswith("That could not be read") for x in texts))
        self.assertTrue(any("read like a machine" in x and "whole corrected part === CV ===" in x for x in texts))
        self.assertFalse([x for x in self.root.rglob("evil*")])
        self.clean(a)

    def test_no_answer(self):
        """an advert that Claude gives no answer for goes to a person, and a customer whose work breaks off keeps nobody else waiting"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar")
        a = self.computer()
        self.says("cut", "cut", "cut")
        self.turn(a)
        self.assertEqual(self.op("state")["people"]["p-nora"]["working"][0]["state"], "done")
        waits = self.op("state")["queue"]
        self.assertEqual([waits[m["id"]]["reason"] for m in self.there("p-nora")["matches"]], ["unreadable"], waits)
        self.says("off")
        self.turn(a)
        self.assertEqual(self.built("p-omar"), [0])
        self.ready("p-mei")
        self.turn(a)
        self.assertEqual(self.built("p-omar", "p-mei"), [0, 1])
        self.ready("p-ana")
        self.op("settings", id="p-ana", settings={"gh.letter": "always"})
        self.says("", "", "cut", "cut", "cut")
        self.turn(a)
        self.assertEqual([(x["stored"], x["letter"]) for x in self.there("p-ana")["cvs"]], [(True, None)], "a letter that fails keeps no CV back")
        self.clean(a)

    def test_trouble(self):
        """Claude's limit, a log-in that ended, tools that Claude must not have: the order goes back, the page says why, and the work goes on by itself"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a, b = self.computer(), self.computer("Laptop")
        self.op("order", customers=["p-nora"], kind="run")
        self.says("limit")
        self.turn(a)
        problem = next(x for x in self.op("computers")["computers"] if x["name"] == a.state["name"])["problem"]
        self.assertTrue(problem["stops"] and problem["until"])
        self.assertEqual((self.op("state")["orders"][0]["state"], self.op("state")["leases"], self.built("p-nora")), ("waiting", [], [0]))
        self.clean(a)
        self.assertEqual(self.turn(a), pc.BEAT)                  # not before the limit is over
        self.turn(b)
        self.assertEqual((self.op("state")["orders"][0]["state"], self.built("p-nora")), ("done", [1]))
        a.problem["until"] = time.time() - 1
        self.says(**{"in": False})
        a.due = 0
        self.turn(a)
        self.assertIn("log in", next(x for x in self.op("computers")["computers"] if x["name"] == a.state["name"])["problem"]["text"])
        self.says(tools=["Bash"])
        self.turn(a)                                             # the person logged in again
        self.op("order", customers=["p-nora"], kind="run")
        self.assertIn("must not have", str(self.raises(pc.Trouble, a)))
        self.assertEqual([x for x in self.texts() if "ADVERT" in x][2:], [], "no page went out")

    def raises(self, kind, box):
        with self.at(box.folder), self.assertRaises(kind) as got, box.talk():
            pass
        return got.exception

    def test_cut_off(self):
        """switched off in the middle: another computer goes on, and what the first one sends later replaces nothing"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a, b = self.computer(), self.computer("Laptop")
        with self.at(a.folder):
            a.program("run.py", "start", "--customers", "1", "--json")
        self.op("order", customers=["p-nora"], kind="run")
        self.turn(b)
        self.assertEqual(self.built("p-nora"), [0], "the first one still has them")
        self.op("lapse")
        b.seen.clear()
        self.turn(b)
        self.assertEqual(self.built("p-nora"), [1])
        cv = self.there("p-nora")["cvs"][0]["sha256"]
        with self.at(a.folder):
            a.leftovers()
        self.assertEqual([x["sha256"] for x in self.there("p-nora")["cvs"]], [cv])
        self.clean(a, b)

    def test_stops(self):
        """paused on the page, asked only, paused here, stopped here, taken away: nothing new begins, and a computer that is gone keeps nothing"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar")
        a, b = self.computer(), self.computer("Mac", "mate")
        self.assertEqual((self.turn(b), b.state["state"]), (pc.BEAT, "waiting"))
        with self.at(b.folder), unittest.mock.patch.object(pc.platform, "node", lambda: "Mac"):       # a second line on the same computer, because the first one waits
            pc.join(b, self.op("line", person="mate")["ticket"], "0")
        self.assertEqual((len(self.op("computers")["requests"]), len(list(b.folder.rglob("*.env")))), (1, 1))
        self.op("allow")
        self.turn(b)
        self.assertEqual(b.state["state"], "on")
        self.op("computer", name=a.state["name"], works="paused")
        self.turn(a)
        self.assertEqual(self.built("p-nora", "p-omar"), [0, 0])
        self.op("computer", name=a.state["name"], works="asked")
        self.turn(a)
        self.assertEqual(self.built("p-nora", "p-omar"), [0, 0])
        self.op("order", customers=["p-omar"], kind="run")
        self.turn(a)
        self.assertEqual(self.built("p-nora", "p-omar"), [0, 1])
        (b.home / "paused").touch()
        self.turn(b)
        self.assertEqual(next(x for x in self.op("computers")["computers"] if x["name"] == b.state["name"])["problem"]["text"], "Paused on this computer")
        (b.home / "paused").unlink()
        self.op("takeAway", name=b.state["name"])
        with self.at(b.folder), unittest.mock.patch.object(b, "wait", lambda s: b.note(refused=1)):       # ten minutes later
            pc.starts_with_system(True)
            self.assertEqual(b.run(), 0)
        self.assertIn("not on GradHarbour's list", b.load()["gone"])
        self.assertEqual([x for x in b.folder.rglob("*.env")] + [b.home / x for x in ("work", "starts.txt") if (b.home / x).exists()], [])
        (a.home / "stopped").touch()
        with self.at(a.folder):
            self.assertEqual(a.run(), 0)
        self.clean(a, b)

    def test_key_and_program(self):
        """the key renews itself, also when the answer is lost. A new program is tried first: a broken one does not get in"""
        a = self.computer()
        old = a.read_key(a.key_file())
        self.op("fault", path="/api/agent/me/key", times=1, lose=True)
        a.note(key_seen=0)
        with self.at(a.folder), unittest.mock.patch.object(pc, "RENEW", 91 * pc.DAY):
            self.assertRaises(pc.Away, a.renew)
            a.renew()
            self.assertNotEqual(a.read_key(a.key_file()), old)
            self.assertEqual(a.ask("GET", "/api/agent/me")["name"], a.state["name"])
            # The packages are those of this Python, so that nothing is loaded.
            subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(a.home / "py")], check=True, **pc.QUIET)
            site = next((a.home / "py").rglob("site-packages"))
            (site / "here.pth").write_text("\n".join(x for x in sys.path if x.endswith("site-packages")), encoding="utf-8")
            (a.home / "py" / "requirements.txt").write_bytes((pathlib.Path(base.CODE) / "applyjet" / "requirements.txt").read_bytes().replace(b"\r\n", b"\n"))
            a.beat()
            self.assertTrue(a.update(), a.load())
            self.assertEqual((a.home / "app" / "current.txt").read_text().strip(), a.newest)
            broken = a.home / "broken.zip"
            with zipfile.ZipFile(broken, "w") as z:
                for name, text in (("VERSION", "0" * 12), ("requirements.txt", (a.home / "py" / "requirements.txt").read_text()), ("gradharbour/run.py", ""), ("gradharbour/few.py", ""),
                                   ("gradharbour/pc.py", "import sys\nsys.exit(0 if '--help' in sys.argv else 'it starts and can not work')")):
                    z.writestr(name, text)
            with self.assertRaises(pc.Broken):
                pc.install(a.home, broken, try_it=True)
            self.assertEqual((a.home / "app" / "current.txt").read_text().strip(), a.newest)
            said = subprocess.run([str(pc.python(a.home)), "-X", "utf8", str(a.home / "start.pyw"), "status"], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "GRADHARBOUR_HOME": str(a.home)}, **pc.QUIET)
            self.assertIn(a.state["name"], said.stdout, said.stderr)


if __name__ == "__main__":
    base.main()
