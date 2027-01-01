"""From the pasted line to the first CV: the two programs that a line starts (gradharbour/join), the set-up (pc.py), what a computer gets by itself (gradharbour/needs.py)
and "This computer" in the app.

  python tests/test_gradharbour_needs.py [name of a test ...]

A small website on this computer stands in for the makers and for GradHarbour. Nothing is installed, no log-in is started for real, no page opens, and no test
reaches the internet. The real way on clean computers is .github/workflows/install.yml.
"""
import contextlib
import errno
import hashlib
import http.server
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import types
import unittest
import unittest.mock
import urllib.error
import urllib.request
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_gradharbour_day as day  # noqa: E402,F401  first: with it comes the guard that no test reaches the network
from test_gradharbour_run import base  # noqa: E402

import minds  # noqa: E402
import needs  # noqa: E402
import pc  # noqa: E402

FAKE = base.HERE / "gradharbour" / "claude.py"
JOIN = pathlib.Path(pc.__file__).parent / "join"
FILE = b"".join(hashlib.sha256(bytes([n])).digest() for n in range(250)) * 40                       # 320 000 bytes that are not all the same
SUM = hashlib.sha256(FILE).hexdigest()


class Maker:
    """The website of a maker, and GradHarbour's. files: {path: bytes, or a function(handler) that answers itself}. asked: every request, with the place where it goes on.
    A maker never hears our name."""

    def __init__(self, test, **files):
        self.files, self.asked, self.told, self.names, maker = {"/" + k: v for k, v in files.items()}, [], [], set(), self
        test.addCleanup(lambda: test.assertLessEqual(self.names, {"setup/1.0"}, "who asked a maker"))

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                maker.asked.append((self.path, self.headers.get("Range")))
                maker.names.update([] if self.path.startswith("/api/") else [self.headers.get("User-Agent")])
                what = maker.files.get(self.path)
                if callable(what):
                    return what(self)
                return self.give(what) if what is not None else self.give(b"", 404)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path.endswith("/step"):
                    maker.told.append(tuple(v for v in (body["step"], body.get("stuck"), body.get("asks")) if v is not None))
                else:
                    maker.asked.append((self.path, body))
                what = maker.files.get(self.path, b"{}")
                return what(self) if callable(what) else self.give(what)

            def give(self, body, status=200, cut=None):
                """cut: so many bytes, then the line breaks."""
                start = int(re.search(r"\d+", self.headers.get("Range") or "0")[0])
                self.send_response(206 if start and status == 200 else status)
                self.send_header("Content-Length", str(len(body) - start))
                self.end_headers()
                with contextlib.suppress(OSError):
                    self.wfile.write(body[start:start + cut if cut else None])
                self.close_connection = True

            def log_message(self, *_):
                pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        test.addCleanup(server.server_close)
        test.addCleanup(server.shutdown)
        self.address = f"http://127.0.0.1:{server.server_port}"


class Home(unittest.TestCase):
    """A made-up home folder, and nothing of this computer in the environment."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.home = pathlib.Path(folder.name)
        self.patch(unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_HOME": folder.name, "USERPROFILE": folder.name, "HOME": folder.name}))
        self.launched = []
        self.patch(unittest.mock.patch.object(pc, "launch", lambda *words: self.launched.append(words)))
        self.patch(unittest.mock.patch.object(pc, "seat", lambda: True))

    def patch(self, one):
        value = one.start()
        self.addCleanup(one.stop)
        return value

    def set(self, place, name, value):
        return self.patch(unittest.mock.patch.object(place, name, value))

    def get(self, system=("linux", "x64")):
        """The program that gets things, which does not wait between two tries."""
        get = needs.Get(self.home)
        get.system, get.steps, says = system, [], get.says

        def told(**now):
            if now.get("step"):
                get.steps.append(now["step"])
            says(**now)
        get.says, get.pause = told, lambda seconds: get.look()
        return get

    def kept(self):
        return needs.read(self.home)


class Files(Home):
    """One file of a maker, whole and checked, whatever happens on the way."""

    def load(self, maker, *names, size=len(FILE), sha=SUM):
        self.one = self.get()
        return self.one.load([f"{maker.address}/{name}" for name in names or ("file",)], size, sha, "file.bin")

    def test_whole(self):
        """a file comes whole, is compared with its sum before anybody opens it, and the bar has its size from the first moment"""
        maker = Maker(self, file=FILE)
        self.assertEqual(self.load(maker).read_bytes(), FILE)
        self.assertEqual((self.one.steps, maker.asked), (["loads", "checks"], [("/file", None)]))
        self.assertEqual({k: self.one.now[k] for k in ("done", "size")}, {"done": len(FILE), "size": len(FILE)})

    def test_goes_on(self):
        """a line that breaks two times: it goes on where it was. A computer that was switched off in the middle goes on there too"""
        breaks = [100_000, 60_000]
        maker = Maker(self, file=lambda h: h.give(FILE, cut=breaks.pop(0) if breaks else None))
        self.assertEqual(self.load(maker).read_bytes(), FILE)
        self.assertEqual([at for _, at in maker.asked], [None, "bytes=100000-", "bytes=160000-"])
        (self.home / "file.bin").write_bytes(FILE[:200_000])     # what the program before this one had
        self.load(maker)
        self.assertEqual(maker.asked[-1], ("/file", "bytes=200000-"))
        self.load(maker)                                         # all of it is here: nothing is asked
        self.assertEqual(len(maker.asked), 4)

    def test_from_the_start(self):
        """a website that does not know how to go on sends all of it again, and nothing stands in the file twice"""
        breaks = [100_000]

        def plain(h):
            h.headers.replace_header("Range", "0") if h.headers.get("Range") else None
            h.give(FILE, cut=breaks.pop() if breaks else None)
        self.assertEqual(self.load(Maker(self, file=plain)).read_bytes(), FILE)

    def test_other_address(self):
        """the first address has it no more: the second one is asked"""
        maker = Maker(self, second=FILE)
        self.load(maker, "first", "second")
        self.assertEqual([path for path, _ in maker.asked], ["/first", "/second"])

    def slowly(self, speed):
        """A mirror that gives so many bytes a second."""
        def give(h):
            start = int(re.search(r"\d+", h.headers.get("Range") or "0")[0])
            h.send_response(206 if start else 200)
            h.send_header("Content-Length", str(len(FILE) - start))
            h.end_headers()
            with contextlib.suppress(OSError):
                for at in range(start, len(FILE), 8000):
                    h.wfile.write(FILE[at:at + 8000])
                    time.sleep(8000 / speed)
            h.close_connection = True
        return give

    def test_slow_address(self):
        """the first address gives almost nothing: it is left for the second one, which goes on where the first one was"""
        self.set(needs, "SLOW", 1_000_000), self.set(needs, "AFTER", 0.1)
        maker = Maker(self, first=self.slowly(200_000), second=FILE)
        begun = time.monotonic()
        self.assertEqual(self.load(maker, "first", "second").read_bytes(), FILE)
        self.assertEqual([path for path, _ in maker.asked], ["/first", "/second"])
        self.assertGreater(int(re.search(r"\d+", maker.asked[1][1])[0]), 0, "nothing is loaded twice")
        self.assertLess(time.monotonic() - begun, 1.4, "from the first one alone it takes longer")

    def test_slow_line(self):
        """the line of this computer is slow: each address is tried once, and the faster one goes on to the end. One that does not answer does not count as faster"""
        self.set(needs, "SLOW", 1_000_000), self.set(needs, "AFTER", 0.1)
        maker = Maker(self, first=self.slowly(400_000), second=self.slowly(150_000))
        self.assertEqual(self.load(maker, "first", "second").read_bytes(), FILE)
        self.assertEqual([path for path, _ in maker.asked], ["/first", "/second", "/first"])
        (self.home / "file.bin").unlink()
        maker = Maker(self, first=self.slowly(400_000))
        self.assertEqual(self.load(maker, "first", "second").read_bytes(), FILE)
        self.assertEqual([path for path, _ in maker.asked], ["/first", "/second", "/first"])
        (self.home / "file.bin").unlink()
        maker = Maker(self, file=self.slowly(400_000))
        self.assertEqual((self.load(maker).read_bytes(), len(maker.asked)), (FILE, 1), "there is only one address")

    def test_wrong_sum(self):
        """what is not the file of its maker is deleted, loaded once more, and then said. Nobody opens it"""
        maker = Maker(self, file=FILE[:-1] + b"x")
        with self.assertRaisesRegex(pc.Failed, "not what its maker published, so nobody opened it"):
            self.load(maker)
        self.assertEqual((len(maker.asked), (self.home / "file.bin").exists()), (2, False))

    def test_too_long(self):
        """a file that is longer than it should be is not taken either, and does not fill the disk"""
        maker = Maker(self, file=FILE * 40)
        with self.assertRaises(pc.Failed):
            self.load(maker)
        self.assertFalse((self.home / "file.bin").exists())

    def test_no_internet(self):
        """no internet: some tries, one sentence, and what is here already stays for the next time"""
        (self.home / "file.bin").write_bytes(FILE[:1000])
        with self.assertRaisesRegex(pc.Failed, "Is there internet"):
            self.load(types.SimpleNamespace(address="http://127.0.0.1:9"))
        self.assertEqual((self.home / "file.bin").stat().st_size, 1000)

    def test_only_https(self):
        """a maker may send us on to a computer near by, and never to one without https"""
        ask = urllib.request.Request("https://example.org/file")
        with self.assertRaises(urllib.error.URLError):
            needs.Secure().redirect_request(ask, None, 302, "", {}, "http://example.net/file")
        self.assertEqual(needs.Secure().redirect_request(ask, None, 302, "", {}, "https://example.net/file").full_url, "https://example.net/file")

    def test_ends(self):
        """everything is taken off this computer while it loads: it stops at once"""
        maker = Maker(self, file=FILE)
        (self.home / "get.end").touch()
        with self.assertRaises(needs.Ended):
            self.load(maker)


class Getting(Home):
    """LibreOffice, Claude and ChatGPT, one after the other."""

    def all(self, **how):
        """how: {name: what it does}. Returns the names in the order in which they were tried."""
        get, tried, told = self.get(), [], []

        def one(name):
            def work():
                tried.append(name)
                if isinstance(how.get(name), BaseException):
                    raise how[name]
            return work
        for name in needs.LABEL:
            setattr(get, name, one(name))
        with unittest.mock.patch.object(needs, "tell", lambda home, step, stuck=None, asks=False: told.append((step, stuck))):
            get.all()
        return tried, told

    def test_one_after_the_other(self):
        """what the line begins: LibreOffice, then Claude. Operations hears of each, the work looks at once whether it can begin, and nothing stays to be done"""
        pc.Computer().note(name="made-up-pc")
        needs.begins(self.home, "ticket")
        self.assertEqual((self.launched, self.kept()["welcome"], self.kept()["line"]["ticket"]), ([("get",)], True, "ticket"))
        self.assertEqual(self.all(), (["office", "claude"], [("office", None), ("claude", None)]))
        self.assertEqual((self.kept()["gets"], (self.home / "wake").exists()), ([], True))
        with unittest.mock.patch.object(pc, "seat", lambda: False):
            needs.begins(self.home, "ticket")
        self.assertEqual(self.all()[1], [("office", None), ("claude", None), ("login", needs.TERMINAL)], "without a screen: what waits for a person there is said once more at the end")

    def test_one_fails(self):
        """what does not work keeps nothing else waiting. It is tried again by itself, later each time, and at once when somebody asks for it"""
        needs.begins(self.home, "ticket")
        tried, told = self.all(office=pc.Failed("It can not be loaded just now"))
        self.assertEqual((tried, told), (["office", "claude"], [("claude", None), ("office", "LibreOffice: It can not be loaded just now")]))
        wrong = self.kept()["wrong"]["office"]
        self.assertEqual((wrong["n"], round(wrong["again"] - time.time(), -1)), (1, 120))
        self.launched.clear()
        needs.care(self.home)
        self.assertEqual((self.launched, self.all()), ([], ([], [("office", "LibreOffice: It can not be loaded just now")])), "not before its time")
        needs.wants(self.home, "office")
        needs.care(self.home)
        self.assertEqual((self.launched, self.all()[0], self.kept()["wrong"]), ([("get",)], ["office"], {}))
        waits = []
        for _ in range(6):
            needs.wants(self.home, "office")
            needs.change(self.home, lambda kept, n=len(waits): kept["wrong"].update(office={"text": "", "n": n, "again": 1}) if n else None)
            self.all(office=pc.Failed("no"))
            waits.append(round(self.kept()["wrong"]["office"]["again"] - time.time(), -1))
        self.assertEqual(waits, [120, 600, 1800, 7200, 7200, 7200])

    def test_never(self):
        """what can not work here is said once and not tried again by itself. A full disk is said in words"""
        needs.wants(self.home, "chatgpt", "office")
        _, told = self.all(chatgpt=needs.Never("There is none for the processor of this computer"), office=OSError(errno.ENOSPC, "No space left on device"))
        self.assertIsNone(self.kept()["wrong"]["chatgpt"]["again"])
        self.assertEqual(told, [("office", "LibreOffice: The disk of this computer is full")], "the line hears nothing of ChatGPT, which it did not ask for")
        with unittest.mock.patch("time.time", lambda now=time.time: now() + 9e6):
            self.assertEqual(self.all()[0], ["office"])

    def test_room(self):
        """too little room on the disk is said before anything is loaded, with how much it needs"""
        get = self.get()
        self.set(shutil, "disk_usage", lambda _: types.SimpleNamespace(free=1.2e9))
        self.set(pc, "office", lambda: None)
        with self.assertRaisesRegex(pc.Failed, r"LibreOffice needs 2\.5 GB of room, and this disk has 1\.2 GB"):
            get.office()
        self.assertEqual(get.steps, [])

    def test_office(self):
        """LibreOffice for Linux: the packages of its maker are unpacked in our folder, only what belongs there, and it takes its place when it made a PDF here"""
        get, tried = self.get(), []
        maker = Maker(self, file=self.packages({"./opt/libreoffice26.2/program/soffice": b"soffice", "./usr/bin/elsewhere": b"no", "./opt/libreoffice26.2/NOTICE": b"words"}))
        self.office(get, maker)
        get.makes_a_pdf = lambda program: tried.append((program.parent.parent.name, program.parent.is_dir()))
        get.office()
        self.assertEqual((get.steps, tried), (["loads", "checks", "unpacks", "tries"], [("office.new", True)]))
        self.assertEqual(sorted(x.relative_to(self.home).as_posix() for x in self.home.rglob("*") if x.is_file() and x.name != "get.json"), ["office/NOTICE", "office/program/soffice", "office/unpacked.txt"])

    def test_office_goes_on(self):
        """it was unpacked and one part of the system was missing: when it is there, nothing is loaded a second time"""
        get, maker = self.get(), Maker(self, file=self.packages({"opt/libreoffice26.2/program/soffice": b"soffice"}))
        self.office(get, maker)
        said = ["", 127, "soffice.bin: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory"]
        get.run = lambda command, seconds, env=None, each=None: tuple(said[1:])
        with self.assertRaisesRegex(pc.Failed, r"This Linux has no libnss3\.so, which it needs"):
            get.office()

        def works(command, seconds, env=None, each=None):
            pathlib.Path(command[-1]).with_suffix(".pdf").write_bytes(b"%PDF")
            return 0, ""
        get.run = works
        get.office()
        self.assertEqual((len(maker.asked), (self.home / "office/program/soffice").exists()), (1, True))

    def test_office_does_not_start(self):
        """one that does not start here at all is taken away again, and what a person can do is said"""
        get = self.get()
        self.office(get, Maker(self, file=self.packages({"opt/libreoffice26.2/program/soffice": b"soffice"})))
        get.run = lambda command, seconds, env=None, each=None: (1, "Segmentation fault")
        with self.assertRaisesRegex(needs.Never, "Install LibreOffice from libreoffice.org"):
            get.office()
        self.assertFalse((self.home / "office.new").exists())

    def test_windows_says_no(self):
        """what the installer of Windows answers, in words: it is busy, a rule forbids it, or a number"""
        get = self.get(("windows", "x64"))
        for code, words in ((1618, "installs something else just now"), (1625, "The rules of this Windows do not allow it"), (1603, r"could not unpack it \(code 1603\)")):
            get.run = lambda command, seconds, env=None, each=None, code=code: (code, "")
            with self.assertRaisesRegex(pc.Failed, words):
                get.msi(self.home / "office.msi", self.home / "office.new")

    def test_there_already(self):
        """a LibreOffice, a Claude and a Codex that are here are used, and nothing is loaded. A Claude that is too old gets its own update"""
        get, ran = self.get(), []
        get.load = get.room = lambda *_: self.fail("nothing is loaded")
        get.run = lambda command, *_: ran.append(command) or (0, "")
        self.set(pc, "office", lambda: "soffice")
        self.set(pc, "find_claude", lambda: [sys.executable, str(FAKE)])
        self.set(minds, "find_codex", lambda: ["codex"])
        self.patch(unittest.mock.patch.dict(os.environ, {"FAKE_CLAUDE": "none"}))
        for what in needs.LABEL:
            getattr(get, what)()
        self.assertEqual(ran, [])
        self.set(pc, "OLDEST_CLAUDE", (99, 0, 0))
        get.claude()
        self.assertEqual(ran, [[sys.executable, str(FAKE), "update"]])

    def test_claude(self):
        """Claude comes with the installer of its maker, with a bar that knows the size, and no key of ours goes along"""
        get, ran, here = self.get(), [], []
        self.set(pc, "find_claude", lambda: here and ["claude"] or None)
        maker = Maker(self, latest=b"9.9.9\n", **{"9.9.9/manifest.json": json.dumps({"platforms": {"linux-x64": {"size": 4000}}}).encode()})
        self.set(needs, "CLAUDE", maker.address)

        def run(command, seconds, env=None, each=None):
            ran.append((" ".join(command), env))
            folder = self.home / ".claude/downloads"
            folder.mkdir(parents=True)
            (folder / "claude-9.9.9-linux-x64").write_bytes(b"x" * 1500)
            each()
            with unittest.mock.patch.object(pathlib.Path, "stat", side_effect=FileNotFoundError):       # the installer has just taken it away
                each()
            here.append(1)
            return 0, ""
        get.run = run
        with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_AGENT_KEY": "secret", "ANTHROPIC_API_KEY": "secret"}):
            get.claude()
        self.assertEqual((get.now["done"], get.now["size"]), (1500, 4000))
        self.assertIn("https://claude.ai/install", ran[0][0])
        self.assertIn("setup/1.0", ran[0][0])
        self.assertNotIn("secret", ran[0][1].values())
        here.clear()
        for said, words in (("... See anthropic.com/supported-countries", "not offered where this computer is"), ("", r"ended without it \(code 1\)")):
            get.run = lambda command, seconds, env=None, each=None, said=said: (1, said)
            with self.assertRaisesRegex(pc.Failed, words):
                get.claude()

    def test_chatgpt(self):
        """OpenAI's program is one file in an archive: it is unpacked, tried and put in its place"""
        get, box = self.get(), io.BytesIO()
        with tarfile.open(fileobj=box, mode="w:gz") as whole:
            one = tarfile.TarInfo("codex-x86_64-unknown-linux-musl")
            one.size = 5
            whole.addfile(one, io.BytesIO(b"codex"))
        self.set(minds, "find_codex", lambda: None)
        maker = Maker(self, file=box.getvalue())
        self.set(needs, "CODEX", ("1.0", {get.system: ("codex.tar.gz", len(box.getvalue()), hashlib.sha256(box.getvalue()).hexdigest())}))
        self.set(needs, "web", lambda address, start=0, web=needs.web: web(maker.address + "/file", start))
        get.run = lambda command, *_: (0, "codex-cli 1.0")
        get.chatgpt()
        self.assertEqual([(x.name, x.read_bytes()) for x in (self.home / "codex").iterdir()], [("codex.exe" if pc.WINDOWS else "codex", b"codex")])
        self.assertEqual(maker.asked, [("/file", None)])
        with self.assertRaises(needs.Never):
            self.get(("linux", "riscv64")).chatgpt()

    def test_pinned(self):
        """every file that is loaded has its size and its sum, for each system and both processors, and comes from its maker"""
        both = {(system, chip) for system in ("windows", "mac", "linux") for chip in ("x64", "arm64")}
        for files in (needs.OFFICE[2], needs.CODEX[1]):
            self.assertEqual(set(files), both)
            for name, size, sha in files.values():
                self.assertTrue(size > 1e8 and re.fullmatch(r"[0-9a-f]{64}", sha), name)
        for name in ("windows.ps1", "mac-linux.sh"):
            text = (JOIN / name).read_text(encoding="utf-8")
            self.assertEqual(len(set(re.findall(r"\b[0-9a-f]{64}\b", text))), 1 if name.endswith("ps1") else 4)
            self.assertEqual(set(re.findall(r"https://([\w.-]+)", text)) - {"github.com"}, set())
        releases = [re.search(r"release ?= ?'([^']+)'", (JOIN / name).read_text(encoding="utf-8"))[1] for name in ("windows.ps1", "mac-linux.sh")]
        self.assertEqual(*releases)

    @staticmethod
    def packages(files):
        """An archive of packages as LibreOffice's maker publishes it: a .tar.gz with .deb files, each with its files in a data.tar.xz."""
        inner, deb, outer = io.BytesIO(), io.BytesIO(), io.BytesIO()
        with tarfile.open(fileobj=inner, mode="w:xz") as t:
            for name, body in files.items():
                one = tarfile.TarInfo(name)
                one.size = len(body)
                t.addfile(one, io.BytesIO(body))
        deb.write(b"!<arch>\n")
        for name, body in ((b"debian-binary", b"2.0\n"), (b"control.tar.xz", b"odd"), (b"data.tar.xz", inner.getvalue())):
            deb.write(name.ljust(16) + b"0".ljust(12) + b"0".ljust(6) + b"0".ljust(6) + b"100644".ljust(8) + str(len(body)).encode().ljust(10) + b"`\n" + body + b"\n" * (len(body) % 2))
        with tarfile.open(fileobj=outer, mode="w:gz") as t:
            for name, body in (("LibreOffice/readmes/README", b"words"), ("LibreOffice/DEBS/one.deb", deb.getvalue())):
                one = tarfile.TarInfo(name)
                one.size = len(body)
                t.addfile(one, io.BytesIO(body))
        return outer.getvalue()

    def office(self, get, maker):
        body = maker.files["/file"]
        self.set(needs, "OFFICE", ("1", "1.0", {get.system: ("x_{}.tar.gz", len(body), hashlib.sha256(body).hexdigest())}))
        self.set(needs, "web", lambda address, start=0, web=needs.web: web(maker.address + "/file", start))
        self.set(pc, "office", lambda: None)


class Panels(Home):
    """"This computer" in the app: what it says in each state, and what each button does."""

    def setUp(self):
        super().setUp()
        self.there, self.heard, self.opened = {"claude": "missing", "chatgpt": "missing"}, [], []
        self.office = None
        self.set(pc, "office", lambda: self.office)
        self.set(minds, "signed", lambda *_: dict(self.there))
        self.set(needs.webbrowser, "open", self.opened.append)
        self.box = pc.Computer()
        self.box.note(name="made-up-pc", url="http://127.0.0.1:9", key_seen=time.time(), state="on", asks=True)
        self.panel = needs.Panel(self.box, self.heard.append, threading.Lock(), lambda: "Google Chrome")

    def now(self):
        self.panel.again()
        return self.panel.state()

    def test_states(self):
        """what is missing, what comes, whose turn is next, what went wrong, who has to log in, who is asked: and one sentence for what stops the writing"""
        state = self.now()
        self.assertEqual((state["office"], state["claude"], state["stops"]), ({"is": "missing"}, {"is": "missing"}, "LibreOffice is missing and " + pc.WHY["claude"]["missing"]))
        needs.begins(self.home, "ticket")
        pc.write(self.home / "get.json", json.dumps({"what": "office", "step": "loads", "done": 5, "size": 10, "at": time.time()}))
        state = self.now()
        self.assertEqual((state["office"], state["claude"]["is"], state["stops"]), ({"is": "comes", "step": "loads", "done": 5, "size": 10}, "waits", "LibreOffice and Claude are on their way"))
        pc.write(self.home / "get.json", json.dumps({"what": "office", "step": "loads", "at": time.time() - 60}))
        self.assertEqual(self.now()["office"], {"is": "waits"}, "the program that got it ended, and the next one goes on")
        needs.change(self.home, lambda kept: kept["wrong"].update(office={"text": "No internet", "n": 1, "again": time.time() + 99}))
        self.assertEqual(self.now()["office"], {"is": "waits", "wrong": "No internet"})
        self.office, self.there["claude"] = "soffice", "out"
        state = self.now()
        self.assertEqual((state["office"]["is"], state["claude"]["is"], state["stops"]), ("on", "out", pc.WHY["claude"]["out"]))
        self.there["claude"] = "on"
        state = self.now()
        self.assertEqual((state["claude"]["is"], state["stops"]), ("asks", pc.WHY["claude"]["asks"]))
        needs.agrees(self.home, "claude")
        self.assertEqual((self.now()["claude"]["is"], self.now()["stops"]), ("on", ""))
        self.there["claude"] = "missing"
        self.there["chatgpt"] = "on"
        needs.agrees(self.home, "chatgpt")
        self.assertEqual(self.now()["stops"], "", "one that writes is enough")

    def test_nothing_older_comes_back(self):
        """To ask who is logged in takes seconds. What came meanwhile is in the answer, and an older answer that reaches the window late is put right a moment later"""
        needs.wants(self.home, "claude")
        pc.write(self.home / "get.json", json.dumps({"what": "claude", "step": "loads", "done": 329, "size": 349, "at": time.time()}))

        def slow(*_):                                            # while that is asked, the program that gets Claude is done and ends
            pc.drop(self.home / "get.json")
            needs.change(self.home, lambda kept: kept.update(gets=[]))
            return {"claude": "out", "chatgpt": "missing"}
        self.set(minds, "signed", slow)
        state = self.panel.do({"what": "look"})
        self.assertEqual((state["claude"]["is"], state["stops"]), ("out", "LibreOffice is missing and " + pc.WHY["claude"]["out"]), "not what stood there when it began to ask")
        self.panel.tells()
        self.heard.clear()
        old = {**state, "claude": {"is": "comes", "step": "loads", "done": 329, "size": 349}}
        with unittest.mock.patch.object(self.panel, "state", lambda: old):
            self.assertEqual(self.panel.do({"what": "look"}), old)
        self.panel.tells()
        self.assertEqual([one["computer"]["claude"]["is"] for one in self.heard], ["out"], "the window hears again how it is")
        self.panel.tells()
        self.assertEqual(len(self.heard), 1, "once")

    def test_log_in(self):
        """Log in starts the maker's own program and asks it whether somebody is there. After it comes the question about learning, then the test, each by itself"""
        plan = self.home / "claude.json"
        plan.write_text(json.dumps({"in": False, "heard": str(self.home / "heard")}))
        self.patch(unittest.mock.patch.dict(os.environ, {"FAKE_CLAUDE": str(plan)}))
        self.set(pc, "find_claude", lambda: [sys.executable, str(FAKE)])
        self.set(pc, "clean_env", lambda: dict(os.environ))
        self.set(minds, "signed", lambda *_: {"claude": minds.state("claude", pc.find_claude()), "chatgpt": "missing"})
        self.set(pc, "tries", lambda computer, kind: None)
        self.office = "soffice"
        needs.begins(self.home, "ticket")
        told = []
        self.set(needs, "tell", lambda home, step, stuck=None, asks=False: told.append(step))
        self.assertEqual(self.now()["claude"]["is"], "out")
        self.assertEqual(self.panel.do({"what": "login", "kind": "claude"})["claude"]["is"], "login")
        self.until(lambda: self.panel.state()["claude"]["is"] == "asks")
        self.panel.next()
        self.assertFalse(self.panel.tests, "nothing is read before its person said that it does not learn")
        self.panel.do({"what": "agree", "kind": "claude"})
        self.panel.next()
        self.until(lambda: self.panel.state()["claude"].get("works"))
        self.assertEqual((told, self.kept()["line"], self.panel.state()["stops"]), (["login", "login", "test"], None, ""))
        self.assertTrue((self.home / "wake").exists(), "the work begins")
        # Another log-in may be another account: the question comes again, and until then nothing of a customer goes there.
        needs.logged_in(self.home, "claude")
        self.assertEqual(self.now()["claude"]["is"], "asks")

    def test_nobody_logged_in(self):
        """the page of the log-in was closed: it says so, and the button is there again"""
        self.set(pc, "find_claude", lambda: [sys.executable, "-c", "raise SystemExit(1)"])
        self.set(pc, "clean_env", lambda: dict(os.environ))
        self.there["claude"] = "out"
        self.now()
        self.panel.do({"what": "login", "kind": "claude"})
        self.until(lambda: self.panel.state()["claude"] == {"is": "out", "wrong": "Nobody logged in. Try again"})
        with self.assertRaisesRegex(pc.Failed, "ChatGPT is not installed yet"), unittest.mock.patch.object(minds, "find_codex", lambda: None):
            self.panel.do({"what": "login", "kind": "chatgpt"})

    def test_buttons(self):
        """Get it, Test, the switch for the start, the page where learning is switched off, and nothing that has no name here"""
        self.now()
        self.assertEqual(self.panel.do({"what": "get", "kind": "chatgpt"})["chatgpt"]["is"], "waits")
        self.assertEqual((self.launched, self.kept()["gets"]), ([("get",)], ["chatgpt"]))
        self.assertTrue(self.panel.do({"what": "starts", "on": True})["starts"])
        self.assertFalse(self.panel.do({"what": "starts", "on": False})["starts"])
        self.panel.do({"what": "learning", "kind": "claude"})
        self.assertEqual(self.opened, ["https://claude.ai/settings/data-privacy-controls"])
        needs.change(self.home, lambda kept: kept.update(welcome=True))
        self.assertFalse(self.panel.do({"what": "seen"})["welcome"])
        self.there["claude"] = "on"
        needs.agrees(self.home, "claude")
        self.now()
        self.set(pc, "tries", lambda computer, kind: "Claude answered, but not in the right shape")
        self.panel.do({"what": "test", "kind": "claude"})
        self.until(lambda: self.panel.state()["claude"].get("wrong") == "Claude answered, but not in the right shape")
        for bad in ({"what": "get", "kind": "../x"}, {"what": "login", "kind": "office"}, {"what": "remove"}, {}):
            with self.assertRaisesRegex(pc.Failed, "Nothing here has this name"):
                self.panel.do(bad)

    def test_practice(self):
        """practice: the same words in the same places, made up. Nothing is loaded, no program starts, no page opens, nothing is written"""
        made = needs.MadeUp(self.heard.append, "0123456789ab")
        self.assertEqual(set(made.state()), set(self.now()))
        no = unittest.mock.Mock(side_effect=AssertionError("practice does nothing"))
        before = sorted(self.home.rglob("*"))
        with unittest.mock.patch.object(subprocess, "Popen", no), unittest.mock.patch.object(needs, "change", no), unittest.mock.patch.object(pc, "launch", no), unittest.mock.patch.object(needs.webbrowser, "open", no):
            for what in ("look", "get", "login", "agree", "learning", "test", "starts", "seen", "update"):
                for kind in ("claude", "chatgpt"):
                    made.do({"what": what, "kind": kind})
        self.assertEqual(sorted(self.home.rglob("*")), before)

    def until(self, look, seconds=30):
        end = time.monotonic() + seconds
        while not look():
            self.assertLess(time.monotonic(), end, self.panel.state())
            time.sleep(0.1)


class Setup(Home):
    """What the line starts when the program is there: joined, the start with the system, the work, and the app that opens."""

    def setUp(self):
        super().setUp()
        self.maker = Maker(self, **{"api/agent/join/ticket": json.dumps({"name": "desk-pc", "state": "allowed"}).encode(), "api/agent/me": b"{}"})
        self.set(pc, "install", lambda home, archive: "0123456789ab")
        self.set(pc.window(), "find_chrome", lambda: "chrome")

        def launch(*words):
            self.launched.append(words)
            if words == ("window",) and self.opens:
                (self.home / "window.on").touch()
        self.opens = True
        self.set(pc, "launch", launch)

    def line(self):
        """The line is pasted. Returns the code and the last words in the terminal."""
        out = io.StringIO()
        with unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_TICKET": "ticket"}), contextlib.redirect_stdout(out):
            code = pc.main(["setup", "--url", self.maker.address, "--zip", "none"])
        return code, out.getvalue().strip().splitlines()[-1]

    def test_app_first(self):
        """the app is open at the end, and LibreOffice and Claude only begin: nobody waits for them in the terminal"""
        self.assertEqual(self.line(), (0, "ApplyJet is open. You can close this window."))
        self.assertEqual(self.maker.told, [("program",), ("window",)])
        self.assertEqual(self.launched, [("get",), ("run",), ("window",)])
        self.assertEqual((self.kept()["gets"], self.kept()["welcome"], pc.Computer().state["name"]), (["office", "claude"], True, "desk-pc"))
        self.assertTrue((self.home / "starts.txt").exists() and not (self.home / "stopped").exists())
        self.assertFalse((self.home / "icon.txt").exists(), "the work makes the icon: nobody waits for that in the terminal")
        join = next(body for path, body in self.maker.asked if path.endswith("/join/ticket"))
        self.assertEqual((sorted(join), join["system"]), (["app", "code", "label", "system"], pc.SYSTEM))
        self.assertNotIn(pc.Computer().read_key(pc.Computer().key_file()), json.dumps(self.maker.asked), "the website gets the code of the key, never the key")

    def test_on_the_team(self):
        """a computer that is on the team keeps its name, its key and what it knows. The line only brings it up to date"""
        self.line()
        before, key = pc.Computer().state, pc.Computer().read_key(pc.Computer().key_file())
        needs.agrees(self.home, "claude")
        self.maker.asked.clear()
        self.assertEqual(self.line()[0], 0)
        self.assertEqual([path for path, _ in self.maker.asked], ["/api/agent/me"], "the ticket is not used")
        after = pc.Computer().state
        self.assertEqual(({k: after[k] for k in ("name", "state", "key_seen")}, pc.Computer().read_key(pc.Computer().key_file())), ({k: before[k] for k in ("name", "state", "key_seen")}, key))
        self.assertEqual(self.kept()["agreed"].keys(), {"claude"})
        self.assertIn(("joined",), self.maker.told)

    def test_owner_allows(self):
        """the computer of an admin: the app opens all the same, and the terminal says who has to allow it"""
        self.maker.files["/api/agent/join/ticket"] = json.dumps({"name": "desk-pc", "state": "waiting"}).encode()
        out = io.StringIO()
        with contextlib.redirect_stdout(out), unittest.mock.patch.dict(os.environ, {"GRADHARBOUR_TICKET": "ticket"}):
            self.assertEqual(pc.main(["setup", "--url", self.maker.address, "--zip", "none"]), 0)
        self.assertIn("An owner has to allow this computer first.", out.getvalue())
        self.assertIn(("window",), self.launched)

    def test_stops(self):
        """each way in which it can end: one sentence in the terminal, the same one in Operations, and the work of a computer that has one goes on"""
        full = unittest.mock.patch.object(pc, "install", side_effect=OSError(errno.ENOSPC, "full"))
        with full:
            self.assertEqual(self.line(), (1, "The program could not be installed (OSError). Is the disk full?"))
        self.assertEqual((self.maker.told, (self.home / "stopped").exists()), ([("program", "The program could not be installed (OSError). Is the disk full?", False)], False))
        with pc.lock(self.home / "worker.lock"), unittest.mock.patch.object(pc, "lock", lambda path, wait=0, lock=pc.lock: lock(path, 0)):
            self.assertRegex(self.line()[1], "^This computer is at work just now")
        self.assertFalse((self.home / "stopped").exists())
        self.maker.told.clear()
        with unittest.mock.patch.object(pc.window(), "find_chrome", lambda: None):
            code, said = self.line()
        self.assertEqual((code, said[:36], self.maker.told[-1][0], self.maker.told[-1][2]), (1, "ApplyJet opens in Google Chrome, and", "window", True))
        self.assertIn(("run",), self.launched, "it works all the same")
        self.opens = False
        with unittest.mock.patch.object(pc, "opens", lambda pc_, line, opens=pc.opens: opens(pc_, line, 0.3)):
            self.assertRegex(self.line()[1], "^ApplyJet is installed, and its window did not open")

    def test_mac_starts(self):
        """a Mac: the switch in the app is about the next start, so the work of today goes on. Off the team, the file goes first and then the work that launchd began, which may be this program"""
        file, said = self.home / "Library/LaunchAgents/com.gradharbour.computer.plist", []
        self.patch(unittest.mock.patch.multiple(pc, WINDOWS=False, MAC=True, quietly=lambda *words: said.append((words[1], file.exists()))))
        self.patch(unittest.mock.patch.object(pathlib.Path, "home", lambda: self.home))
        self.patch(unittest.mock.patch.object(os, "getuid", lambda: 501, create=True))
        self.patch(unittest.mock.patch.dict(os.environ)).pop("GRADHARBOUR_HOME")
        for on, ends, orders in ((True, True, [("bootout", True), ("bootstrap", True)]), (False, False, []), (True, False, [("bootstrap", True)]), (False, True, [("bootout", False)])):
            said.clear()
            pc.starts_with_system(on, ends)
            self.assertEqual((said, file.exists(), pc.starts()), (orders, on, on))

    def test_no_screen(self):
        """a server has no window: it says how to log in to Claude there, and works"""
        with unittest.mock.patch.object(pc, "seat", lambda: False):
            code, said = self.line()
        self.assertEqual(code, 0)
        self.assertRegex(said, r"gradharbour'? login$")
        self.assertNotIn(("window",), self.launched)
        self.assertEqual(self.maker.told, [("program",), ("login", needs.TERMINAL, True)])              # Operations says what to do there, until somebody did it
        needs.works(self.home, "claude")
        with unittest.mock.patch.object(needs, "tell", lambda *_: self.fail("nothing is left to do there")):
            needs.terminal(self.home)


class Scripts(Home):
    """The two programs that a line starts, with a website of ours in place of GitHub's: a Python that comes, one that does not, and one that is here already."""
    PROGRAM = "import os, sys\nprint('SETUP', os.environ['GRADHARBOUR_TICKET'], *sys.argv[1:2], sys.executable)\n"

    def site(self):
        box = io.BytesIO()
        with zipfile.ZipFile(box, "w") as z:
            z.writestr("gradharbour/pc.py", self.PROGRAM)
        self.maker = Maker(self, **{"api/agent/join/ticket/app": box.getvalue()})
        return self.maker.address

    @unittest.skipUnless(pc.WINDOWS, "a Windows")
    def test_windows(self):
        """Windows: Python does not arrive as it was published, or not at all, and there is none here: it ends with one sentence that stands in Operations too. One that is here helps, and one of before stays"""
        there = self.home / "Zo\u00e9 there"
        subprocess.run([sys.executable, "-m", "venv", str(there)], check=True, **pc.QUIET)

        def line(github, path=""):
            address = self.site()
            text = (JOIN / "windows.ps1").read_text(encoding="utf-8").replace("{{URL}}", address).replace("{{TICKET}}", "ticket")
            stand_in = f"""function Invoke-WebRequest($Uri, $OutFile, $UserAgent, [switch]$UseBasicParsing) {{
  if ($Uri -like 'https://github.com/*') {{ if ($UserAgent -ne 'setup/1.0') {{ throw 'GitHub hears who asks' }}; {github} }} else {{ Microsoft.PowerShell.Utility\\Invoke-WebRequest -UseBasicParsing $Uri -OutFile $OutFile }}
}}
"""
            script = self.home / "line.ps1"
            script.write_text(stand_in + text, encoding="ascii")
            said = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)], capture_output=True, encoding="utf-8", errors="replace", timeout=100,
                                  env={**os.environ, "GRADHARBOUR_HOME": str(self.home / "GradHarbour"), "PATH": f"{path};C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0"}, **pc.QUIET)
            return (said.stdout + said.stderr).strip().splitlines()[-1]
        wrong = "Set-Content $OutFile 'something else'"
        for github, words in ((wrong, "Python did not arrive as its maker published it."), ("throw 'The remote name could not be resolved'", "The remote name could not be resolved")):
            said = line(github)
            self.assertTrue(said.startswith("ApplyJet was not installed. Python could not be put on this computer.") and words in said, said)
            self.assertEqual([one[0] for one in self.maker.told], ["python"])
            self.assertIn(words, self.maker.told[0][1])
        self.assertRegex(line(wrong, there / "Scripts"), r"^SETUP ticket setup .*there\\Scripts\\python\.exe$")
        self.assertEqual(self.maker.told, [("python",)])
        self.assertEqual(sorted(x.name for x in (self.home / "GradHarbour").iterdir()), ["app.zip", "first"], "nothing that did not work stays")
        shutil.copytree(there, self.home / "GradHarbour/py")
        self.assertRegex(line("throw 'nothing is loaded'"), r"^SETUP ticket setup .*GradHarbour\\py\\Scripts\\python\.exe$")

    @unittest.skipIf(pc.WINDOWS, "a Mac or a Linux")
    def test_mac_and_linux(self):
        """the same with bash. And the python3 of a Mac without Apple's tools, which opens a window, is not called"""
        there, tools = self.home / "Zo\u00e9 there", self.home / "tools"
        subprocess.run([sys.executable, "-m", "venv", str(there)], check=True)
        tools.mkdir()

        def tool(name, text):
            (tools / name).write_text("#!/bin/bash\n" + text + "\n")
            (tools / name).chmod(0o755)

        def line(github, path="", system="Linux"):
            address = self.site()
            tool("curl", f'case "$*" in *"-A setup/1.0 "*https://github.com/*) {github} ;; *https://github.com/*) exit 99 ;; *) exec {shutil.which("curl")} "$@" ;; esac')
            tool("uname", f'[ "$1" = -s ] && echo {system} || echo x86_64')
            tool("sysctl", "exit 1")
            tool("xcode-select", "exit 2")
            for name in ("python3.13", "python3.12", "python3.11", "python3.10", "python3"):
                tool(name, f'echo called >> "{self.home}/called"; exit 1')
            script = self.home / "line.sh"
            script.write_text((JOIN / "mac-linux.sh").read_text(encoding="utf-8").replace("{{URL}}", address).replace("{{TICKET}}", "ticket").replace("= /usr/bin/python3 ]", f'= "{tools}/python3" ]'))
            said = subprocess.run(["bash", str(script)], capture_output=True, text=True, timeout=100, env={**os.environ, "GRADHARBOUR_HOME": str(self.home / "GradHarbour"), "PATH": f"{path}:{tools}:/usr/bin:/bin"})
            return (said.stdout + said.stderr).strip().splitlines()[-1]
        for github, words in (('while [ "$1" != -o ]; do shift; done; echo else > "$2"', "It did not arrive as its maker published it."), ("exit 6", "It could not be loaded from github.com. Is there internet?")):
            self.assertEqual(line(github), "ApplyJet was not installed. Python could not be put on this computer. " + words)
            self.assertEqual(self.maker.told, [("python", "Python could not be put on this computer. " + words)])
        (self.home / "called").write_text("")
        line("exit 6", system="Darwin")
        self.assertEqual((self.home / "called").read_text().count("called"), 4, "every one but the python3 of the Mac")
        self.assertRegex(line("exit 6", there / "bin"), r"^SETUP ticket setup .*there/bin/python3?")
        shutil.copytree(there, self.home / "GradHarbour/py", symlinks=True)
        self.assertRegex(line("exit 6"), r"^SETUP ticket setup .*GradHarbour/py/bin/python$")


if __name__ == "__main__":
    base.main()
