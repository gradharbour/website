"""The computers of the team (gradharbour/pc.py) against GradHarbour's REAL server code on this computer: they join, work, stop and go.

  python tests/test_gradharbour_pc.py [name of a test ...]

Every computer has a made-up home folder. The real start-up entry, the real key folder, a real Claude and the real website are never touched: Claude is
tests/gradharbour/claude.py, and making the Word file and the ten checks answer at once, as in tests/test_gradharbour_day.py.
"""
import contextlib
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import unittest
import unittest.mock
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base, db, run  # noqa: E402

import few  # noqa: E402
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
                        code = {"run.py": run, "few.py": few}[name].main(list(words))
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
                for name, text in (("VERSION", "0" * 12), ("requirements.txt", (a.home / "py" / "requirements.txt").read_text()), ("gradharbour/pc.py", "import nothing_like_this")):
                    z.writestr(name, text)
            with self.assertRaises(subprocess.CalledProcessError):
                pc.install(a.home, broken, try_it=True)
            self.assertEqual((a.home / "app" / "current.txt").read_text().strip(), a.newest)
            said = subprocess.run([str(pc.python(a.home)), "-X", "utf8", str(a.home / "start.pyw"), "status"], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "GRADHARBOUR_HOME": str(a.home)}, **pc.QUIET)
            self.assertIn(a.state["name"], said.stdout, said.stderr)


if __name__ == "__main__":
    base.main()
