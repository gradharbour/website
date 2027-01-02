"""The computers of the team (gradharbour/pc.py) against GradHarbour's REAL server code on this computer: they join, work, stop and go.

  python tests/test_gradharbour_pc.py [name of a test ...]

Every computer has a made-up home folder. The real start-up entry, the real key folder, a real Claude or ChatGPT and the real website are never touched: the
two that write are tests/gradharbour/claude.py and codex.py, and making the Word file and the ten checks answer at once, as in tests/test_gradharbour_day.py.
"""
import collections
import contextlib
import http.server
import io
import json
import os
import pathlib
import queue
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
from test_gradharbour_minds import codex, heard  # noqa: E402
from test_gradharbour_run import AD, FOUND, base, db, run  # noqa: E402

import few  # noqa: E402
import form_answers  # noqa: E402
import minds  # noqa: E402
import needs  # noqa: E402
import pc  # noqa: E402

FAKE = base.HERE / "gradharbour" / "claude.py"
NAMES = ("nora", "byrne", "omar", "haddad", "@example.com")
ALONE = threading.RLock()                                        # the environment, stdin and stdout belong to the whole process: one command of ours at a time in it


@contextlib.contextmanager
def around(env):
    """This environment and nothing else in it, for one command. What is the same is not touched: another line may start a program at this moment."""
    before = dict(os.environ)
    new, gone = {k: v for k, v in env.items() if before.get(k) != v}, before.keys() - env.keys()
    try:
        os.environ.update(new)
        for k in gone:
            del os.environ[k]
        yield
    finally:
        for k in new.keys() - before.keys():
            del os.environ[k]
        os.environ.update({k: before[k] for k in gone | new.keys() & before.keys()})


class Shapes(unittest.TestCase):
    def test_answer(self):
        """an answer counts by its marks alone: what is cut off is nothing, and words and names of files around it are not read"""
        self.assertEqual(pc.parts("Sure.\n=== CV ===\n```md\n# A\n```\n=== END ===\nBye"), {"CV": "# A"})
        for bad in ("", "# A", "=== CV ===\n# A", "=== CV ===\n=== END ===", "=== /etc/x ===\n# A\n=== END ==="):
            self.assertEqual(pc.parts(bad), {}, bad)

    def test_scripts(self):
        """the two programs that a line starts can be read by PowerShell 5.1 and by bash, and hold nothing but the two places for the server"""
        folder = pathlib.Path(pc.__file__).parent / "join"
        for name in ("windows.ps1", "mac-linux.sh"):
            text = (folder / name).read_text(encoding="utf-8")
            self.assertEqual(sorted(set(re.findall(r"\{\{\w+\}\}", text))), ["{{TICKET}}", "{{URL}}"])
            text.encode("ascii")
        if os.name == "nt":
            said = subprocess.run(["powershell", "-NoProfile", "-Command", f"$e=$null; [void][Management.Automation.Language.Parser]::ParseFile('{folder / 'windows.ps1'}', [ref]$null, [ref]$e); $e.Count"],
                                  capture_output=True, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
            self.assertEqual(said.stdout.strip(), "0", said.stdout + said.stderr)
        elif shutil.which("bash"):
            self.assertEqual(subprocess.run(["bash", "-n", str(folder / "mac-linux.sh")]).returncode, 0)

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
            script.write_text("$ErrorActionPreference = 'Stop'\n" + text[text.index("  function Works"):text.index("  function Sum-Of")]
                              + text[text.index("  function Find-Python"):text.index("\n  try {\n")] + "\n$p = Find-Python\nif ($p) { & $p -c 'print(41 + 1)' } else { 'none' }\n", encoding="ascii")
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
        with unittest.mock.patch.multiple(box, able=able, beat=lambda take=0, *forms: {}, waiting=lambda: []):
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

    def test_old_problem(self):
        """the program starts again, with a newer version too: what was wrong before is not said any more, until it is wrong again"""
        self.box.wrong("claude-signed-out", "Claude waits for the answer about learning")
        box, seen = pc.Computer(), []
        self.assertIn("waits for the answer", box.state["problem"])

        def turn():
            seen.append(box.load().get("problem"))
            box.quitting = True
            return 0
        with unittest.mock.patch.multiple(box, turn=turn, wait=lambda s: None):
            box.run()
        self.assertEqual(seen, [None])

    def test_no_loop(self):
        """what shows itself only at work (LibreOffice that is there and broken) is not tried again the next minute: each time costs a customer's CV"""
        box, rounds = self.box, []

        def program(line, name, *words, **_):
            if words[0] == "start":
                rounds.append(1)
                return 0, {"plan": [{"client": "x"}]}
            return 0, {}

        def customer(line, cid, gpt):
            raise pc.Trouble("office-missing", "LibreOffice does not work on this computer")
        with unittest.mock.patch.multiple(box, able=lambda: None, who=lambda *_: "claude", beat=lambda take=0, *forms: {}, waiting=lambda: ["x"]), \
                unittest.mock.patch.object(pc.Work, "program", program), unittest.mock.patch.object(pc.Line, "customer", customer):
            for _ in range(4):
                box.turn()
                for line in box.lines:
                    line.thread.join()
        self.assertEqual((len(rounds), box.problem["code"]), (1, "office-missing"))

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
        with tempfile.TemporaryDirectory() as folder, unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder, "GRADHARBOUR_HEADLESS": "1"}), \
                unittest.mock.patch.object(pc, "launch") as opened, unittest.mock.patch.object(desk, "find_chrome", lambda: "chrome"):      # HEADLESS: GitHub's Linux has no screen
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

    def test_start_in_the_app(self):
        """Start in the app (home/wake): the wait ends at once, the next look is now, and what waited for a better hour is tried again"""
        box = self.box
        box.due, box.late, box.out = time.time() + 3000, {"x": time.time() + 3000}, {"claude": pc.Rests("claude-limit", "Claude's limit is reached")}
        box.wrong("claude-limit", "", time.time() + 3000)
        threading.Timer(0.5, (box.home / "wake").touch).start()
        began = time.monotonic()
        box.wait(30)
        self.assertLess(time.monotonic() - began, 5)
        self.assertEqual((box.due, box.late, box.out, box.problem, (box.home / "wake").exists()), (0, {}, {}, None, False))
        box.wrong("update")
        (box.home / "wake").touch()
        box.wait(30)
        self.assertEqual(box.problem["code"], "update", "a new version that did not start is not forgotten")

    def test_what_the_app_sees(self):
        """home/now.json while the program runs: what it does, that it waits and why, that it is paused. It goes with the program, and no other command writes it"""
        box, seen, path = self.box, [], self.box.home / "now.json"
        box.doing(step="find")
        self.assertFalse(path.exists(), "a command that only calls once tells nothing")

        def turn():
            seen.append(json.loads(path.read_text(encoding="utf-8")))
            if len(seen) == 1:
                box.wrong("claude-limit", "Claude's limit is reached, and nobody is logged in to ChatGPT", time.time() + 60)
            elif len(seen) == 2:
                (box.home / "paused").touch()
            else:
                box.quitting = True
            return 2
        with unittest.mock.patch.object(box, "turn", turn), unittest.mock.patch.object(pc, "icon") as icon, unittest.mock.patch.object(box, "wait", lambda seconds: box.show(True)):
            box.run()
        icon.assert_called_once_with(True)
        self.assertEqual([(x["state"], x["problem"], x["text"], x["customer"], x["step"]) for x in seen],
                         [("waits", None, "", None, None), ("waits", "claude-limit", "Claude's limit is reached, and nobody is logged in to ChatGPT", None, None), ("paused", None, "", None, None)])
        self.assertLess(abs(time.time() - pc.dt.datetime.fromisoformat(seen[0]["at"].replace("Z", "+00:00")).timestamp()), 60)
        self.assertFalse(path.exists(), "and it ends with the program")

    def lines(self, *due, many=3):
        """Customers whose work goes on until the test says how it ends. Returns (who began, end(customer, how), what GradHarbour heard, its orders)."""
        box, due, began, ends, beats, orders = self.box, list(due), [], collections.defaultdict(queue.Queue), [], []

        def work(line):
            line.doing(step="write")
            while True:
                line.look()
                with contextlib.suppress(queue.Empty):
                    how = ends[line.only].get(timeout=0.02)
                    if isinstance(how, Exception):
                        raise how
                    return how

        def beat(take=0, forms=None):
            beats.append((take, forms, box.problem and box.problem["code"], sorted(x.only for x in box.lines if x.thread.is_alive())))
            box.told = time.monotonic()
            return {"orders": list(orders)}

        def end(id, how=True):
            line = next(x for x in box.lines if x.only == id)
            ends[id].put(how)
            line.thread.join(10)
            if how is True and id in due:
                due.remove(id)                                   # GradHarbour knows that they were looked at
        waiting, add = lambda: [x for x in due if x not in {line.only for line in box.lines} and box.late.get(x, 0) <= time.time()], box.add  # noqa: E731
        for where, name, value in ((pc.Line, "round", work), (pc, "most", lambda: many), (box, "able", lambda: None), (box, "beat", beat), (box, "waiting", waiting),
                                   (box, "add", lambda line: (began.append(line.only), add(line)))):
            patch = unittest.mock.patch.object(where, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(box.ends)
        return began, end, beats, orders

    def at_work(self):
        return sorted(x.only for x in self.box.lines if x.thread.is_alive())

    def test_side_by_side(self):
        """as many customers at once as there are lines, the next one when a place is free. Whom the team asks for begins at once in a free line, and nobody twice"""
        box = self.box
        began, end, beats, orders = self.lines("a", "b", "c", "d")
        self.assertEqual((box.turn(), began), (pc.FORMS, ["a", "b", "c"]))
        self.assertEqual(len({x.work for x in box.lines} | {box.work}), 4, "a folder for each")
        box.turn()
        self.assertEqual((self.at_work(), beats[-1][:2]), (["a", "b", "c"], (1, "only")), "no free line: only the forms are asked for")
        end("b")
        box.turn()
        self.assertEqual((self.at_work(), beats[-1][:2]), (["a", "c", "d"], (1, "too")))
        self.assertTrue(box.state["last"])
        end("a")
        end("d")
        box.works = "asked"                                      # nobody is looked for now
        orders += [{"id": 1, "candidateId": "e", "kind": "run"}, {"id": 2, "candidateId": "c", "kind": "run"}, {"id": 3, "candidateId": "e", "kind": "find"}]
        for _ in range(3):
            box.turn()
        self.assertEqual((self.at_work(), began), (["c", "e"], ["a", "b", "c", "d", "e"]))
        end("c")
        box.turn()
        self.assertEqual(began[5:], ["c"], "who was worked on already comes when that is done")

    def test_how_many(self):
        """how many customers at the same time: by the memory that is free when a line would begin, and never more than the owners want"""
        box = self.box
        for free, want in ((0, 1), (0.7e9, 1), (1.6e9, 2), (3.9e9, 2), (4.1e9, 3), (64e9, 3)):
            with unittest.mock.patch.object(pc, "memory", lambda: free):
                self.assertEqual((pc.most(), box.free()), (want, want), free)
        self.assertGreater(pc.memory(), 2e7, "this computer says it")
        with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_LINES": "5"}):
            self.assertEqual((pc.most(), box.free()), (5, 5))
            box.parallel = 2
            self.assertEqual(box.free(), 2)
            box.lines = [None]
            self.assertEqual(box.free(), 1)
            box.ages = True                                      # a new key, or a new program, comes when nobody is worked on
            self.assertEqual(box.free(), 0)

    def test_fault_of_one(self):
        """what goes wrong with one customer lets only that one wait: the others work on, and the next one gets the place"""
        box, now = self.box, time.time()
        began, end, *_ = self.lines("a", "b", "c", "d", "e")
        box.turn()
        end("a", TypeError("Nora"))                              # a fault that nobody thought of
        end("b", pc.Failed("Claude's limit is reached", now + 7200))
        box.turn()
        self.assertEqual((self.at_work(), began, box.problem), (["c", "d", "e"], ["a", "b", "c", "d", "e"], None))
        end("c", False)                                          # nothing to do
        box.turn()
        for id, wait in (("a", 3 * pc.HOUR), ("b", 7200), ("c", pc.HOUR)):
            self.assertAlmostEqual(box.late[id], now + wait, delta=60, msg=id)
        log = (box.home / "log" / "worker.log").read_text(encoding="utf-8")
        self.assertIn("TypeError in line", log)
        self.assertNotIn("Nora", log)

    def test_trouble_for_all(self):
        """a limit stops every line. GradHarbour hears it before they end, so what was asked for goes back at once. When it is over the work goes on by itself"""
        box, limit = self.box, pc.Trouble("claude-limit", "Claude's limit is reached, and ChatGPT is not installed", time.time() + 7200)
        began, end, beats, _ = self.lines("a", "b", "c")
        box.turn()
        others = [x for x in box.lines if x.only != "a"]
        box.able = unittest.mock.Mock(side_effect=limit)
        end("a", limit)
        for line in others:
            line.thread.join(10)
        self.assertEqual((self.at_work(), {str(x.error) for x in others}), ([], {"Claude's limit is reached, and ChatGPT is not installed"}))
        self.assertIn((0, None, "claude-limit", ["a", "b", "c"]), beats)
        for _ in range(3):
            box.turn()
        self.assertEqual((len(began), box.late, beats[-1][:3]), (3, {}, (0, "too", "claude-limit")))
        box.able.side_effect = None
        box.turn()                                               # over, or somebody logged in to the other one
        self.assertEqual((box.problem, self.at_work()), (None, ["a", "b", "c"]))

    def test_pause_for_all(self):
        """Pause ends every line: what is ready is sent, and GradHarbour hears of the pause first. On again, the same customers begin, and none of them waits longer"""
        box = self.box
        began, end, beats, _ = self.lines("a", "b", "c")
        for on, off in (((box.home / "paused").touch, lambda: pc.drop(box.home / "paused")), (lambda: setattr(box, "works", "paused"), lambda: setattr(box, "works", "auto"))):
            box.turn()
            self.assertEqual(self.at_work(), ["a", "b", "c"])
            lines, _ = list(box.lines), on()
            box.turn()
            self.assertEqual((beats[-1][0], beats[-1][3]), (0, ["a", "b", "c"]))
            for line in lines:
                line.thread.join(10)
            self.assertEqual({str(x.error) for x in lines}, {pc.SWITCHED})
            box.turn()
            self.assertEqual((self.at_work(), box.late, box.halt), ([], {}, None))
            off()
            (box.home / "wake").touch()
            self.assertTrue(box.woken())

    def test_ends_them_all(self):
        """the end of the program, and a computer that was taken away: no line is left behind"""
        box = self.box
        self.lines("a", "b", "c")
        for why, says in ((pc.Halted, pc.SWITCHED), (pc.Gone, "")):
            box.due = 0
            box.turn()
            lines = list(box.lines)
            self.assertEqual(self.at_work(), ["a", "b", "c"])
            box.ends(why)
            self.assertEqual(([x for x in lines if x.thread.is_alive()], box.lines, box.halt, {(type(x.error), str(x.error)) for x in lines}), ([], [], None, {(why, says)}))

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
        self.may, self.many, roster = set(), 1, run.gh.on_roster  # may: for whom an owner switched ChatGPT on (GET /api/agent/roster). many: how many lines there are
        alone = lambda real: lambda *words: self.one_by_one(real, *words)  # noqa: E731
        for where, name, value in ((pc, "BEAT", 0), (pc, "OVERLOAD", (0.01,)), (run, "POOL", []), (minds, "KEPT", 0), (run.gh, "on_roster", lambda link: self.marked(roster(link))),
                                   (pc, "most", lambda: self.many), (pc, "clean_env", alone(pc.clean_env)), (pc.Work, "env", alone(pc.Work.env)),
                                   (pc.Work, "program", lambda work, *words, **more: self.program(work, *words, **more))):
            patch = unittest.mock.patch.object(where, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        os.environ["FAKE_CLAUDE"] = str(self.plan)
        for name in ("GRADHARBOUR_URL", "GRADHARBOUR_AGENT_KEY", "APPLYJET_DB", "APPLYJET_CLIENTS"):
            os.environ.pop(name)

    @staticmethod
    def one_by_one(work, *words):
        with ALONE:
            return work(*words)

    def program(self, work, name, *words, stdin=None, timeout=0):
        """A command of a line (pc.Work.program) in this process, where the slow parts are played (tests/test_gradharbour_day.py). Only the AIs answer at the same time."""
        out = io.StringIO()
        with ALONE:
            (work.work / "tmp").mkdir(parents=True, exist_ok=True)
            run.POOL.clear()
            with around({**work.env(), "USERPROFILE": str(work.pc.folder), "HOME": str(work.pc.folder)}), contextlib.closing(db.Store()) as self.store, \
                    unittest.mock.patch.object(self, "home", work.work), unittest.mock.patch.object(sys, "stdin", io.StringIO(stdin or "")), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                code = {"run.py": run, "few.py": few, "form_answers.py": form_answers}[name].main(list(words))
            self.store = self.first
            run.gh.STOP.clear()
            work.pc.calls.append((words[0], code, out.getvalue()))
        return code, json.loads(out.getvalue())

    def marked(self, data):
        for p in data["people"]:
            p.update({"gpt": True} if p["candidateId"] in self.may else {})
        return data

    def says(self, *how, **more):
        self.plan.write_text(json.dumps({"heard": str(self.heard), "next": list(how), **more}), encoding="utf-8")

    def ready(self, *ids):
        """Customers whom the team has started, with confirmed facts. This side has never heard of them."""
        for id in ids:
            self.person(id)
            self.op("facts", id=id, text=base.theirs((base.DEMO / "profile" / "facts.md").read_bytes(), id).decode())
            self.op("settings", id=id, settings={"schedule.slots": [{"start": "00:00", "end": "24:00"}], "schedule.max_per_run": 1})

    def computer(self, name="Desk", person="owner", agreed=("claude", "chatgpt")):
        """agreed: for whom its person said in the app that this AI does not learn from customers' texts."""
        test, folder, newest = self, self.root / f"{person}-{name}", self.op("computers")["newest"]

        class Box(pc.Computer):
            claude = [sys.executable, str(FAKE)]

            def version(self):
                return newest                                    # no update by itself: test_key_and_program has that

            def able(self):
                self.who(True)

            def ask(self, method, path, *words, **more):
                said = super().ask(method, path, *words, **more)
                return test.marked(said) if path == "/api/agent/roster" else said

        with self.at(folder), unittest.mock.patch.object(pc.platform, "node", lambda: name):
            box = Box()
            box.folder, box.calls = folder, []
            box.note(url=self.url)
            pc.join(box, self.op("line", person=person)["ticket"], "0")
            for kind in agreed:
                needs.agrees(box.home, kind)
        return box

    @contextlib.contextmanager
    def at(self, folder):
        with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": str(folder), "USERPROFILE": str(folder), "HOME": str(folder)}):
            yield

    def turn(self, box):
        """One look, and the work that it began up to its end."""
        with self.at(box.folder):
            said = box.turn()
            self.over(box)
            return said

    def over(self, box):
        for line in box.lines:
            line.thread.join()
        box.ended()

    def clean(self, *boxes):
        """Nothing of a customer lies on these computers."""
        for box in boxes:
            for path in box.folder.rglob("*"):
                if path.is_file():
                    text = (str(path) + path.read_bytes().decode("latin-1")).lower()
                    for name in NAMES:
                        self.assertNotIn(name, text, path)

    def texts(self):
        return [x["text"] for x in heard(self.heard) if "text" in x]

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
        said = heard(self.heard)
        for secret in (str(self.root), "gha_", "nora-byrne", "+353", "@example.com", "Stamp", "run.py"):
            self.assertNotIn(json.dumps(secret)[1:-1], json.dumps(said))
        first = said[0]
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
        self.assertEqual(self.turn(a), pc.FORMS)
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
        a, whole, came, ready = self.computer(), pc.Line.whole, threading.Event(), threading.Event()

        def in_the_middle(*words):
            came.set()
            self.assertTrue(ready.wait(60), "the form waits for the end of the CV")
            return whole(*words)
        self.says(answers=self.SAYS)
        with self.at(a.folder), unittest.mock.patch.object(pc.Line, "whole", in_the_middle):
            a.turn()
            self.assertTrue(came.wait(60))
            self.op("form_asks", id="p-nora", match="f-2", questions=self.ASKS)
            a.turn()                                             # the next look, while the CV is written
            a.lines[-1].thread.join()
            self.assertEqual((self.form_of("f-2"), self.built("p-nora")), ([("Yes", "AI"), (None, None)], [0]))
            ready.set()
            self.over(a)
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
        a.problem["until"], a.out = time.time() - 1, {}
        self.says(**{"in": False})
        a.due = 0
        self.turn(a)
        self.assertIn("Nobody is logged in to Claude", next(x for x in self.op("computers")["computers"] if x["name"] == a.state["name"])["problem"]["text"])
        self.says(tools=["Bash"])
        self.turn(a)                                             # the person logged in again
        self.op("order", customers=["p-nora"], kind="run")
        self.assertIn("must not have", str(self.raises(pc.Trouble, a)))
        self.assertEqual([x for x in self.texts() if "ADVERT" in x][2:], [], "no page went out")

    def test_asks_first(self):
        """a new computer where nobody said yet that the AI does not learn: nothing about a customer goes there, a form waits for a person, and the tick in the app begins the work"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a = self.computer(agreed=())
        self.op("order", customers=["p-nora"], kind="run")
        self.turn(a)
        self.assertEqual((self.op("state")["orders"][0]["state"], self.built("p-nora"), self.texts()), ("waiting", [0], []))
        self.assertIn("Claude waits for the answer about learning", self.of(a)["problem"]["text"])
        with self.at(a.folder):
            needs.agrees(a.home, "claude")
        a.due, a.out = 0, {}
        self.turn(a)
        self.assertEqual((self.op("state")["orders"][0]["state"], self.built("p-nora"), self.of(a)["problem"]), ("done", [1], None))
        # A log-in through the app may be another account: it is asked again.
        with self.at(a.folder):
            needs.logged_in(a.home, "claude")
            self.assertEqual(a.writers()["claude"], "asks")

    def raises(self, kind, box):
        with self.at(box.folder), self.assertRaises(kind) as got, box.talk():
            pass
        return got.exception

    def pages(self, texts, *names):
        """Which pages somebody was given, in their order: the one part that each asks for."""
        return [next((k for k in ("EVALUATION", "CV", "LETTER", "ANSWERS") if f"part === {k} ===" in x.split("=== NOW ANSWER THIS ===")[-1]), "") for x in texts if not x.startswith("Answer with the one word")]

    def of(self, box):
        """What Operations says about this computer."""
        return next(x for x in self.op("computers")["computers"] if x["name"] == box.state["name"])

    def test_one_for_the_other(self):
        """one of the two that write reaches its limit in the middle of a customer: the other one goes on with the page that is open, and nothing is done twice"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar")
        self.may |= {"p-nora", "p-omar"}
        for id in ("p-nora", "p-omar"):
            self.op("settings", id=id, settings={"gh.letter": "asked"})  # this one is about the CV
        gpt, a = codex(self), self.computer()
        self.says("", "limit")
        self.turn(a)
        self.assertEqual((self.built("p-nora", "p-omar"), a.problem), ([1, 0], None))
        self.assertEqual((self.pages(self.texts()), self.pages(x["text"] for x in gpt.heard())), (["EVALUATION", "CV"], ["CV"]))
        page = gpt.heard()[0]["text"]
        for word in ("--- THE ADVERT", "--- THE CONFIRMED FACTS OF THIS CUSTOMER"):
            self.assertIn(word, page, "the new one gets the whole page")
        for secret in ("=== EARLIER", str(self.root), "gha_", "nora-byrne", "+353", "@example.com", "Stamp", "run.py"):
            self.assertNotIn(secret, page)
        gpt("", "limit7200")                                     # ChatGPT begins the next customer, and reaches its limit as well
        whole = pc.Line.whole

        def back(line, page, cid, role):
            if "part === CV ===" in (said := whole(line, page, cid, role)):
                a.out.pop("claude", None)                        # Claude's is over by now
            return said
        with unittest.mock.patch.object(pc.Line, "whole", back):
            self.turn(a)
        self.assertEqual((self.built("p-nora", "p-omar"), a.problem), ([1, 1], None))
        self.assertEqual((self.pages(self.texts())[2:], self.pages(x["text"] for x in gpt.heard())[1:]), (["CV"], ["EVALUATION", "CV"]))
        self.assertEqual(self.of(a)["problem"], None)
        self.clean(a)

    def test_only_who_may(self):
        """ChatGPT reads only about a customer whom an owner switched it on for. The others wait for Claude, an order says why, and nobody waits for them"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar")
        self.may.add("p-omar")
        gpt, a = codex(self), self.computer()
        self.says(**{"in": False})
        self.turn(a)
        self.assertEqual((self.built("p-nora", "p-omar"), a.problem), ([0, 1], None))
        self.assertEqual(a.word, "1 customer waits for Claude: ChatGPT is not switched on for them")
        self.op("order", customers=["p-nora"], kind="run")
        self.turn(a)
        order = self.op("state")["orders"][-1]
        self.assertEqual(order["state"], "failed")
        self.assertIn("ChatGPT is not switched on for them", json.dumps(order))
        self.assertEqual(self.built("p-nora"), [0])
        self.assertNotIn(base.PEOPLE["p-nora"][0], json.dumps(gpt.heard()))
        self.says()                                              # somebody logged in to Claude
        self.turn(a)
        self.assertEqual((self.built("p-nora", "p-omar"), a.word), ([1, 1], ""))
        self.clean(a)

    def test_limit_of_claude_for_one(self):
        """Claude's limit in the middle of a customer whom ChatGPT may not read about: they wait until it is over, the others go on with ChatGPT"""
        self.board[:] = self.board[:1]
        self.ready("p-nora", "p-omar")
        self.may.add("p-omar")
        gpt, a = codex(self), self.computer()
        self.op("order", customers=["p-nora"], kind="run")
        self.says("", "limit")
        self.turn(a)
        self.assertEqual((self.built("p-nora"), self.pages(self.texts()), gpt.heard(), a.problem), ([0], ["EVALUATION", "CV"], [], None))
        self.assertAlmostEqual(list(a.late.values())[0], time.time() + 7200, delta=60)
        self.turn(a)
        self.assertEqual(self.built("p-nora", "p-omar"), [0, 1])
        self.assertNotIn(base.PEOPLE["p-nora"][0], json.dumps(gpt.heard()))
        self.clean(a)

    def test_nobody_can(self):
        """neither of the two can write: the page names both, the order waits, and a log-in to one of them puts it right long before the other one's limit is over"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        self.may.add("p-nora")
        gpt, a = codex(self, **{"in": False}), self.computer()
        self.op("order", customers=["p-nora"], kind="run")
        self.says("limit")
        self.turn(a)
        problem = self.of(a)["problem"]
        self.assertEqual((problem["code"], problem["stops"], problem["text"]), ("claude-limit", True, "Claude's limit is reached, and nobody is logged in to ChatGPT"))
        self.assertAlmostEqual(pc.dt.datetime.fromisoformat(problem["until"].replace("Z", "+00:00")).timestamp(), time.time() + 7200, delta=60)
        self.assertEqual((self.op("state")["orders"][0]["state"], self.op("state")["leases"], self.built("p-nora")), ("waiting", [], [0]))
        self.assertEqual((self.turn(a), self.built("p-nora")), (pc.BEAT, [0]))
        gpt()
        self.turn(a)
        self.assertEqual((self.op("state")["orders"][0]["state"], self.built("p-nora"), a.problem, self.of(a)["problem"]), ("done", [1], None, None))
        self.says(**{"in": False})
        a.out = {"chatgpt": pc.Rests("gpt-limit", pc.WHY["chatgpt"]["limit"], time.time() + 7200)}
        with self.at(a.folder), self.assertRaises(pc.Trouble) as got:
            a.able()
        self.assertEqual((got.exception.code, str(got.exception)), ("gpt-limit", "Nobody is logged in to Claude, and ChatGPT's limit is reached"))
        a.out = {}
        gpt(**{"in": False})
        with self.at(a.folder), self.assertRaises(pc.Trouble) as got:
            a.able()
        self.assertEqual((got.exception.code, got.exception.until), ("claude-signed-out", None))

    def test_form_by_the_other(self):
        """a form that waits while Claude can't work: ChatGPT answers it for a customer whom it may read about, for another one a person is asked"""
        self.ready("p-nora", "p-omar")
        self.may.add("p-omar")
        gpt, a = codex(self, answers=self.SAYS), self.computer()
        self.says(**{"in": False})
        self.op("form_asks", id="p-omar", match="f-1", questions=self.ASKS)
        self.assertEqual(self.turn(a), pc.FORMS)
        self.assertEqual(self.form_of("f-1"), [("Yes", "AI"), (None, None)])
        n = len(gpt.heard())
        self.assertTrue(n)
        self.op("form_asks", id="p-nora", match="f-2", questions=self.ASKS)
        self.turn(a)
        order = self.op("state")["orders"][-1]
        self.assertEqual((self.form_of("f-2"), order["state"], len(gpt.heard())), ([(None, None), (None, None)], "failed", n))
        self.assertIn("ChatGPT is not switched on for this customer", json.dumps(order))

    def test_tells_the_app(self):
        """home/now.json: every step in its order, whose turn it is as a number, the role, who writes. Never a name, an address or a place on this computer"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        self.op("settings", id="p-nora", settings={"gh.letter": "always"})
        a, told, write = self.computer(), [], pc.write

        def heard(path, text, *more):
            if pathlib.Path(path).name == "now.json":
                told.append(json.loads(text))
            return write(path, text, *more)
        a.shows = True
        with unittest.mock.patch.object(pc, "write", heard), unittest.mock.patch.object(pc, "launch"):
            self.turn(a)
            with self.at(a.folder):
                a.wait(2)
        steps = [x["step"] for x in told]
        steps = [x for x, before in zip(steps, [None, *steps]) if x != before]
        self.assertEqual((steps[:8], steps[-2:]), (["find", "read", "judge", "read", "write", "check", "letter", "check"], ["send", None]))
        role = next(x for x in told if x["step"] == "write")
        self.assertEqual((role["state"], role["customer"], role["ai"], role["company"], role["role"], role["problem"]),
                         ("works", "p-nora", "claude", self.there("p-nora")["matches"][0]["company"], self.there("p-nora")["matches"][0]["role"], None))
        self.assertEqual(role["lines"], [{**{k: role[k] for k in pc.IDLE}, "match": None, "since": role["lines"][0]["since"]}], "GradHarbour does not have this role yet")
        self.assertLessEqual(role["lines"][0]["since"], role["at"])
        self.assertEqual({k: v for k, v in told[-1].items() if k != "at"}, {"state": "waits", "customer": None, "step": None, "company": "", "role": "", "ai": None, "problem": None, "text": "", "lines": []})
        for word in ("nora byrne", "byrne", "omar", "@", str(a.folder).lower(), "gha_", "+353"):
            self.assertNotIn(json.dumps(word)[1:-1], json.dumps(told).lower())

    # Whose is what: the employer and a number of their facts, and the company of the one role on their list.
    OWN = {"p-nora": ("Harbourline Foods", "9,500", "Acme Foods"), "p-omar": ("Quarrystone Foods", "7,310", "Globex Travel"), "p-mei": ("Lindenhof Foods", "4,280", "Umbra Tea")}

    def test_no_mix_up(self):
        """three customers at the same time, each with an employer, numbers and a role of their own, and an AI that answers in another order than it is asked: every
        page, every answer, every file and every letter is about the customer whose it is, and every role and every order ends with its own one"""
        self.board[:], self.many = [], 3
        self.ready(*self.OWN)
        letter = (base.DEMO / "resumes_md" / "FernwaySoftware_DigitalMarketing_CoverLetter.md").read_text(encoding="utf-8").split("\n\n", 1)[1].replace("I can start 4 weeks after an offer. ", "")
        words, of, match, word = {}, {}, {}, base.word
        self.found(*({**FOUND, "id": f"site:{id}:1", "company": own[2], "title": "Digital Marketing Executive", "domain": f"{id}.example", "url": f"https://careers.{id}.example/jobs/1",
                      "apply_url": f"https://careers.{id}.example/jobs/1"} for id, own in self.OWN.items()))
        for id, (employer, number, company) in self.OWN.items():
            mine = lambda text, id=id: base.theirs(text.encode(), id).decode().replace("Harbourline Foods", self.OWN[id][0]).replace("9,500", self.OWN[id][1])  # noqa: E731
            words[id] = (employer, number, company, base.PEOPLE[id][0], base.PEOPLE[id][1])
            of[employer] = {"CV": f"# CV\n{employer}: {number} readers. For {company}", "LETTER": mine(letter).replace("Fernway Software", company)}
            self.op("facts", id=id, text=mine((base.DEMO / "profile" / "facts.md").read_text(encoding="utf-8")))
            self.op("settings", id=id, settings={"gh.letter": "always"})
            self.op("addFound", id=id, company=company)
            match[id], = [x["id"] for x in self.there(id)["matches"]]
            self.op("paste", match=match[id], text=AD.replace("Fernway Software", company))
        self.op("order", customers=[*self.OWN], kind="run")
        whose = lambda text: {id for id, some in words.items() if any(x in text for x in some)}  # noqa: E731
        files, told, tool, write, command = [], [], run.tool, pc.write, self.program

        def tools(cid, name, *said, **how):
            if said[0] in ("gates", "letter"):
                files.append((cid, said[0], (self.home / "clients" / cid / said[1]).read_text(encoding="utf-8")))
            code, out = tool(cid, name, *said, **how)
            if said[0] == "letter" and not code:                 # the letter itself is made and checked in earnest. Its PDF would take LibreOffice
                (self.home / "clients" / cid / self.folder(cid)[said[-1]]["letter"]).with_suffix(".pdf").write_bytes(base.pdf(cid))
            return code, out

        def program(work, name, *said, stdin=None, **how):
            if said[0] == "put":
                files.append((base.PEOPLE[work.only][1], "put", stdin))
            got = command(work, name, *said, stdin=stdin, **how)
            here = {x.name for x in (work.work / "clients").glob("*") if x.name in {p[1] for p in base.PEOPLE.values()}}
            files.append((base.PEOPLE[work.only][1], "folder", " ".join(here)))
            return got

        def heard_of(path, text, *more):
            if pathlib.Path(path).name == "now.json":
                told.append(json.loads(text)["lines"])
            return write(path, text, *more)
        self.says(of=of, slow={"Harbourline Foods": 1.2, "Quarrystone Foods": 0.1, "Lindenhof Foods": 0.6})
        a = self.computer()
        a.shows = True
        with unittest.mock.patch.object(run, "tool", tools), unittest.mock.patch.object(self, "program", program), unittest.mock.patch.object(pc, "write", heard_of), unittest.mock.patch.object(pc, "launch"), \
                unittest.mock.patch.object(base, "word", lambda data, id, *more: word(data, id, *more, *zip(self.OWN["p-nora"], self.OWN[id][:2]))):
            self.turn(a)
        self.assertEqual(a.problem, None)
        talks = collections.defaultdict(str)
        for x in heard(self.heard):
            talks[x["talk"]] += x.get("text", "")
        self.assertEqual(sorted(map(sorted, map(whose, talks.values()))), [["p-mei"], ["p-nora"], ["p-omar"]], "one conversation for each, and nobody else in it")
        self.assertEqual({kind for _, kind, _ in files}, {"put", "gates", "letter", "folder"})
        for cid, kind, text in files:
            self.assertLessEqual(whose(text), {id for id in words if base.PEOPLE[id][1] == cid}, (cid, kind))
        for id in self.OWN:
            there, cid = self.there(id), base.PEOPLE[id][1]
            self.assertEqual({kind for one, kind, text in files if one == cid and whose(text)}, {"put", "gates", "letter", "folder"}, "and it was looked at")
            cv, = there["cvs"]
            self.assertEqual(([x["company"] for x in there["matches"]], cv["matchId"], cv["stored"], whose(cv["letter"]), whose(cv["source"])), ([self.OWN[id][2]], match[id], True, {id}, {id}))
            self.assertIn(of[self.OWN[id][0]]["LETTER"].split("\n\n")[2], cv["letter"])
            self.assertEqual([(x["state"], x["done"]) for x in there["working"]], [("done", 1)])
        orders = self.op("state")["orders"]
        self.assertEqual({(x["who"], x["id"]) for x in orders if x["state"] == "done"}, {(id, self.there(id)["working"][0]["orderId"]) for id in self.OWN}, "each order was done by the run of its own customer")
        for x in orders:
            self.assertLessEqual(whose(json.dumps(x)), {x["who"]})
        self.assertEqual(max(map(len, told)), 3)
        for x in (x for lines in told for x in lines):
            self.assertIn((x["company"], x["match"]), (("", None), (self.OWN[x["customer"]][2], match[x["customer"]])))
        asked, late = {}, 0                                      # and the answers did come in another order than the questions
        for x in heard(self.heard):
            if "text" in x:
                asked[x["talk"]] = x["at"]
            elif "done" in x:
                late += any(at < asked[x["talk"]] for talk, at in asked.items() if talk != x["talk"])
                del asked[x["talk"]]
        self.assertGreater(late, 1)
        self.clean(a)

    def test_cut_off(self):
        """switched off in the middle: another computer goes on, and what the first one sends later replaces nothing"""
        self.board[:] = self.board[:1]
        self.ready("p-nora")
        a, b = self.computer(), self.computer("Laptop")
        with self.at(a.folder):
            pc.Line(a, "p-nora").program("run.py", "start", "--customers", "1", "--json")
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
        self.assertEqual([x for x in b.folder.rglob("*.env")] + [b.home / x for x in ("work", "lines", "shared", "starts.txt") if (b.home / x).exists()], [])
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
