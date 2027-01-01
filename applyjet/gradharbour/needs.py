"""needs.py: what a computer needs to write CVs, and gets by itself: LibreOffice, which makes the PDF of a CV, and Claude, which writes it. ChatGPT when somebody asks
for it. In plain words: COMPUTERS.md in the docs of the website.

  gradharbour get      gets them, one after the other, out of sight. The app and the work start it (care), and the app shows how far it is ("This computer")

Nothing here needs an administrator, and nothing asks. LibreOffice and OpenAI's program for ChatGPT come into our own folder, where our programs find them (pc.reach).
Each is one file of its maker, with its size and its SHA-256 written down below: it is compared before anybody opens it. Claude comes with its maker's own installer.
What this computer has already is used and never touched. After a break everything goes on where it was.

home/needs.json   what is still to get (gets), what went wrong, who said that an AI does not learn from customers' texts (agreed), what was tried and works
home/get.json     what comes at this moment, and how much of it is here
None of them names a customer. Only the standard library is used, and python-docx for the page that LibreOffice is tried with.
"""
import contextlib
import functools
import hashlib
import http.client
import json
import os
import pathlib
import platform
import re
import shutil
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser

import minds
import pc

LABEL = {"office": "LibreOffice", "claude": "Claude", "chatgpt": "ChatGPT"}
# One version for everybody, because it was tried on all three systems (.github/workflows/install.yml). A newer one: its folder at download.documentfoundation.org/libreoffice/stable,
# where each file has its sum beside it (.sha256). (version, its full number, {(system, processor): (file, bytes, SHA-256)})
OFFICE = ("26.2.7", "26.2.7.3", {
    ("windows", "x64"): ("win/x86_64/LibreOffice_{}_Win_x86-64.msi", 373121024, "480fecf759fc6393bd614fbf43753eb95a8198fc1a065d41b727e3b664cd1e59"),
    ("windows", "arm64"): ("win/aarch64/LibreOffice_{}_Win_aarch64.msi", 359571456, "2dde2f3564a0df375070395b7bf3a93c65b144100f2892eb112082ac1476cab2"),
    ("mac", "x64"): ("mac/x86_64/LibreOffice_{}_MacOS_x86-64.dmg", 308070986, "26a830205c617cc624b2a83783ef46434a4d6c337c3a873f79c43012171f83de"),
    ("mac", "arm64"): ("mac/aarch64/LibreOffice_{}_MacOS_aarch64.dmg", 297813809, "58601808ae2b919c82dc7c4d6a26389de0e167f344ca48e5b6c9189218eb95ae"),
    ("linux", "x64"): ("deb/x86_64/LibreOffice_{}_Linux_x86-64_deb.tar.gz", 218569368, "8cd04a88396a9230264ff784ec89cc090cbfd0960c192483ba2b80fa53939416"),
    ("linux", "arm64"): ("deb/aarch64/LibreOffice_{}_Linux_aarch64_deb.tar.gz", 207217464, "d871da75fe387f9dab5acb7569d46d1098835c25b53695c89152f5194ad34411")})
# The version that minds.py was tried with: it switches every tool of Codex off by its name. A newer one: github.com/openai/codex/releases, and minds.OFF has to fit it.
CODEX = ("0.169.0", {
    ("windows", "x64"): ("codex-x86_64-pc-windows-msvc.exe.tar.gz", 129448151, "b343596ad41844c0d3f7e0059e39db1075befe9e06bff0d4881a379aecb054a6"),
    ("windows", "arm64"): ("codex-aarch64-pc-windows-msvc.exe.tar.gz", 119136776, "ad817a768fc70d8ca8f3be44f763d56ffbc804d123d9d8a38c6da4625c6ccab3"),
    ("mac", "x64"): ("codex-x86_64-apple-darwin.tar.gz", 123311233, "6a2be05a75ecb88f92baf3e6988ce6efbe1d68341b68dac3ae505c4b8bbce475"),
    ("mac", "arm64"): ("codex-aarch64-apple-darwin.tar.gz", 113553246, "7f4c49c80bae1d0b4e347acfcdf11faa3475d87ae5e65a5eb1261d3c358145ee"),
    ("linux", "x64"): ("codex-x86_64-unknown-linux-musl.tar.gz", 117805733, "9af4d751fce183faedea629437d5252dbf458eeb04130cf4f97be844621ea985"),
    ("linux", "arm64"): ("codex-aarch64-unknown-linux-musl.tar.gz", 119987185, "97b97d87eea075c5cb7709c7f6156a451622a7667953ecda40e0276637196f3f")})
CLAUDE = "https://downloads.claude.ai/claude-code-releases"              # only for the size on the bar: the file itself is loaded and checked by its maker's installer
ROOM = {"office": 2.5e9, "claude": 9e8, "chatgpt": 6e8}                  # bytes on the disk while it is loaded and unpacked
AGAIN = (120, 600, 1800, 7200)   # seconds until it is tried again by itself: after the first time that it did not work, the second, ...
FULL = 28                        # what the system says when the disk is full
SLOW, AFTER = 1_000_000, 15      # an address that gives less than so many bytes a second, after so many seconds, is left for another one
LOGIN = 600                      # seconds that somebody has for the page of a log-in
LOG_IN = {"claude": ("auth", "login"), "chatgpt": ("login",)}
LEARNING = {"claude": "https://claude.ai/settings/data-privacy-controls", "chatgpt": "https://chatgpt.com/#settings/DataControls"}
TERMINAL = "There is no screen there. Log in to Claude in its terminal: ~/.local/share/GradHarbour/gradharbour login"
EMPTY = {"gets": [], "wrong": {}, "agreed": {}, "asks": [], "works": {}, "welcome": False, "line": None}


class Ended(Exception):
    """This program has to stop: everything is taken off this computer."""


class Never(pc.Failed):
    """It will not work here, however often it is tried."""


# ------------------------------------------------------------------ what is kept -------
def read(home):
    kept = json.loads(json.dumps(EMPTY))
    with contextlib.suppress(OSError, ValueError, TypeError):
        kept.update(json.loads(pc.read(home / "needs.json")))
    return kept


def change(home, work):
    """work(kept) changes it. One program at a time: the app, the work and the one that gets things all write here."""
    with pc.lock(home / "needs.lock", 10):
        kept = read(home)
        work(kept)
        pc.write(home / "needs.json", json.dumps(kept, indent=1))
    return kept


def wants(home, *what):
    """These are to come, now: what went wrong with them before is forgotten."""
    def work(kept):
        kept["gets"] += [x for x in what if x not in kept["gets"]]
        for x in what:
            kept["wrong"].pop(x, None)
    return change(home, work)


def begins(home, line):
    """The line was pasted here: what is missing comes, the app opens with "This computer", and for a day the line hears how it goes on."""
    def work(kept):
        kept.update(welcome=True, wrong={}, works={}, line={"ticket": line, "until": time.time() + pc.DAY, "screen": pc.seat()} if line else None)
        kept["gets"] = [*dict.fromkeys(["office", "claude", *kept["gets"]])]
    change(home, work)
    care(home)


def logged_in(home, kind):
    """Somebody logged in with a page that we opened. It may be another account than before, one that learns from what it reads: the question comes with every log-in."""
    def work(kept):
        kept["agreed"].pop(kind, None)
        kept["works"].pop(kind, None)
        kept["asks"] = sorted({*kept["asks"], kind})
    change(home, work)


def agrees(home, kind):
    """Its person says that this AI does not learn from what it reads."""
    change(home, lambda kept: kept["agreed"].update({kind: time.strftime("%Y-%m-%d")}))


def works(home, kind):
    """It answered the made-up advert as it was asked to."""
    def work(kept):
        kept["works"][kind] = time.strftime("%Y-%m-%d")
    change(home, work)


def coming(home):
    """What comes at this moment: {"what", "step", "done", "size"}. {}: nothing."""
    with contextlib.suppress(OSError, ValueError, KeyError, TypeError):
        now = json.loads(pc.read(home / "get.json"))
        if time.time() - now["at"] < 20:
            return now
    return {}


def due(kept):
    """What is next, None when nothing can be done now."""
    return next((x for x in kept["gets"] if x not in kept["wrong"] or (kept["wrong"][x]["again"] or 1e12) <= time.time()), None)


def care(home):
    """The work and the app call it again and again: what is still to come begins, or goes on after a break."""
    if due(read(home)):
        with pc.lock(home / "get.lock") as free:
            pass
        if free:
            pc.launch("get")


def end(home):
    """What is on its way stops, before everything is taken off this computer."""
    if (home / "get.lock").exists():
        (home / "get.end").touch()
        with pc.lock(home / "get.lock", 60):
            pc.drop(home / "get.end")


def waits(what, home=None):
    """What the work waits for, as a sentence for GradHarbour."""
    kept = read(home or pc.home())
    if what not in kept["gets"]:
        return f"{LABEL[what]} is missing. {pc.THERE}"
    if what in kept["wrong"]:
        return f"{LABEL[what]}: {kept['wrong'][what]['text']}"[:200]
    return f"{LABEL[what]} is on its way to this computer. The work begins by itself after that"


def tell(home, step, stuck=None, asks=False):
    """For the window in Operations, where somebody sees this computer being added: which step is finished, or what stops it. With the line that added it, for a day."""
    line = read(home)["line"]
    if line and line["until"] > time.time():
        pc.tell(pc.Computer(), line["ticket"], step, stuck, asks)


def terminal(home):
    """A computer without a screen: nobody sees an app there, so the window in Operations says what it waits for."""
    kept = read(home)
    if kept["line"] and not kept["line"].get("screen", True) and not kept["works"]:
        tell(home, "login", TERMINAL, True)


# ------------------------------------------------------------------ getting it -------
@functools.lru_cache(maxsize=None)
def machine():
    """(system, processor) of this computer itself: this Python may be made for another processor, and run all the same."""
    chip = platform.machine().lower()
    if pc.WINDOWS:
        import ctypes
        ours, its, kernel = ctypes.c_ushort(), ctypes.c_ushort(), ctypes.WinDLL("kernel32")
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        with contextlib.suppress(AttributeError):                # a Windows before 2016 does not know it, and runs on Intel
            if kernel.IsWow64Process2(ctypes.c_void_p(kernel.GetCurrentProcess()), ctypes.byref(ours), ctypes.byref(its)):
                chip = "arm64" if its.value == 0xAA64 else "x64"
    elif pc.MAC and subprocess.run(["sysctl", "-n", "hw.optional.arm64"], capture_output=True, text=True).stdout.strip() == "1":
        chip = "arm64"
    return "windows" if pc.WINDOWS else "mac" if pc.MAC else "linux", {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64"}.get(chip, chip)


class Secure(urllib.request.HTTPRedirectHandler):
    """The makers send us on to a computer near by. Never to one without https."""

    def redirect_request(self, request, fp, code, msg, headers, url):
        if not url.startswith("https://") and not request.full_url.startswith("http://127.0.0.1:"):
            raise urllib.error.URLError("not over https")
        return super().redirect_request(request, fp, code, msg, headers, url)


def web(address, start=0):
    opener = urllib.request.build_opener(Secure, urllib.request.HTTPSHandler(context=pc.trusted()))
    return opener.open(urllib.request.Request(address, headers={"User-Agent": pc.OUTSIDE, **({"Range": f"bytes={start}-"} if start else {})}), timeout=30)


def sum_of(path):
    code = hashlib.sha256()
    with open(path, "rb") as f:
        while part := f.read(1 << 20):
            code.update(part)
    return code.hexdigest()


class Slice:
    """So many bytes of a file that is open, for whoever reads to the end."""

    def __init__(self, file, size):
        self.file, self.left = file, size

    def read(self, size=-1):
        got = self.file.read(self.left if size is None or size < 0 else min(size, self.left))
        self.left -= len(got)
        return got


def unpack(archive, folder, members=None):
    """data_filter: nothing gets out of the folder. The Pythons of some older computers do not know it yet."""
    archive.extractall(folder, members, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))


class Get:
    """The program that gets things. There is one on this computer at a time (get.lock)."""

    def __init__(self, home):
        self.home, self.now, self.written, self.system = home, {}, 0, machine()

    # ---- what others see of it
    def says(self, **now):
        new = {**self.now, **now}
        if [new.get(k) for k in ("what", "step")] != [self.now.get(k) for k in ("what", "step")] or time.monotonic() - self.written > 0.5:
            self.written = time.monotonic()
            with contextlib.suppress(OSError):
                pc.write(self.home / "get.json", json.dumps({**new, "at": time.time()}))
        self.now = new

    def log(self, text):
        path = self.home / "log" / "get.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "w" if path.exists() and path.stat().st_size > 300_000 else "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")

    def look(self):
        """Again and again while something takes long: are we still wanted?"""
        if (self.home / "get.end").exists():
            raise Ended()
        self.says()

    def pause(self, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self.look()
            time.sleep(0.5)

    # ---- one after the other
    def all(self):
        while what := due(read(self.home)):
            begun = time.monotonic()
            self.says(what=what, step="loads", done=0, size=0)
            try:
                getattr(self, what)()
            except Exception as e:                               # whatever it is: the next one comes, and this one is tried again
                self.fails(what, e)
                continue
            self.log(f"{LABEL[what]} is here, {time.monotonic() - begun:.0f} s")

            def done(kept, what=what):
                kept["gets"] = [x for x in kept["gets"] if x != what]
                kept["wrong"].pop(what, None)
            change(self.home, done)
            if pc.Computer().state.get("name"):
                (self.home / "wake").touch()                     # the work looks at once whether it can begin
            if what != "chatgpt":
                tell(self.home, what)
        terminal(self.home)                                      # both are said once more at the end: a step that worked takes them off the page
        for what, wrong in read(self.home)["wrong"].items():
            if what != "chatgpt":
                tell(self.home, what, f"{LABEL[what]}: {wrong['text']}")

    def fails(self, what, e):
        text = str(e) if isinstance(e, pc.Failed) else "The disk of this computer is full" if getattr(e, "errno", None) == FULL else f"It did not work ({type(e).__name__}). It is tried again by itself"
        self.log(f"{LABEL[what]}: {text}" + ("" if isinstance(e, pc.Failed) else f" {e}"))

        def work(kept):
            n = (kept["wrong"].get(what) or {}).get("n", 0) + 1
            kept["wrong"][what] = {"text": text, "n": n, "again": None if isinstance(e, Never) else time.time() + AGAIN[min(n, len(AGAIN)) - 1]}
        change(self.home, work)

    # ---- what each of them needs
    def room(self, what, less=0):
        """Is there room on the disk? less: what is here already."""
        free, want = shutil.disk_usage(self.home).free, ROOM[what] - less
        if free < want:
            raise pc.Failed(f"{LABEL[what]} needs {want / 1e9:.1f} GB of room, and this disk has {free / 1e9:.1f} GB. Make some room, then it goes on by itself")

    def load(self, addresses, size, sha, name):
        """One file, whole and checked. After a break it goes on where it was, from the other address when one does not answer or gives almost nothing."""
        path, breaks, anew, slow = self.home / name, 0, True, {}

        def best(n):
            """The next address that is not known to be slow. When all of them are, this computer's own line is: the fastest of them."""
            turn = n % len(addresses)
            return next((x for x in addresses[turn:] + addresses[:turn] if x not in slow), None) or max(slow, key=slow.get)
        for n in range(200):
            here = path.stat().st_size if path.exists() else 0
            if here >= size:
                self.says(step="checks", done=size, size=size)
                if here == size and sum_of(path) == sha:
                    return path
                pc.drop(path)                                    # not what its maker published: once more from the start
                self.log(f"{name}: a wrong sum")
                if not anew:
                    raise pc.Failed("What arrived is not what its maker published, so nobody opened it. It is tried again by itself")
                anew, here = False, 0
            address, start = best(n), here
            self.says(step="loads", done=here, size=size)
            try:
                with web(address, here) as r, open(path, "ab") as f:
                    if here and r.status != 206:                 # this one does not know how to go on: from the start
                        f.truncate(0)
                        here = 0
                    begun, first = time.monotonic(), here
                    while here <= size and (got := r.read(1 << 16)):
                        f.write(got)
                        here, breaks = here + len(got), 0
                        self.look()
                        self.says(done=min(here, size))
                        if (passed := time.monotonic() - begun) > AFTER:
                            speed, begun, first = (here - first) / passed, time.monotonic(), here
                            if speed < SLOW and address not in slow and size - here > SLOW * AFTER:
                                slow[address] = speed
                                self.log(f"{name} from {address.split('/')[2]}: {speed / 1e6:.2f} MB a second")
                                if best(n) != address:
                                    break
                    else:
                        if here < size:
                            raise OSError("it broke off")
            except (OSError, http.client.HTTPException) as e:
                if getattr(e, "errno", None) == FULL:
                    raise
                self.log(f"{name} from {address.split('/')[2]}: {type(e).__name__} {e}")
                if slow and here == start:
                    slow[address] = 0                            # a slow one that answers is better than one that gives nothing
                breaks += 1
                if breaks > 5:
                    break
                self.pause(2 ** breaks)
        raise pc.Failed("It can not be loaded just now. Is there internet? It goes on by itself")

    def run(self, command, seconds, env=None, each=None):
        """A program of somebody else, out of sight. Returns (its code, what it said last). It ends with this one, and when it takes longer than that."""
        with tempfile.TemporaryFile() as said:
            child = subprocess.Popen(command, env=env, cwd=self.home, stdin=subprocess.DEVNULL, stdout=said, stderr=subprocess.STDOUT, **(pc.QUIET or {"start_new_session": True}))
            until = time.monotonic() + seconds
            try:
                while child.poll() is None:
                    time.sleep(0.3)
                    self.look()
                    if each:
                        each()
                    if time.monotonic() > until:
                        raise pc.Failed("It took too long. It is tried again by itself")
            except BaseException:
                pc.kill(child)
                raise
            said.seek(0)
            text = said.read().decode("utf-8", "replace").strip()[-1500:]
        self.log(f"{pathlib.PurePath(command[0] if isinstance(command, list) else command.split()[0]).name}: code {child.returncode} {text}")
        return child.returncode, text

    def into(self, new, place):
        """Its place is taken by the new one in one step. Windows lets go of a program that just ended a moment later."""
        pc.drop(place)
        for n in range(60):
            try:
                return os.replace(new, place)
            except OSError:
                if n == 59:
                    raise
                self.pause(1)

    # ---- LibreOffice
    def office(self):
        if pc.office():
            return
        version, full, files = OFFICE
        if self.system not in files:
            raise Never("There is none for the processor of this computer")
        path, size, sha = files[self.system]
        new, mark = self.home / "office.new", self.home / "office.new" / "unpacked.txt"
        if not mark.exists():                                    # else it was unpacked before and did not start: nothing is loaded again
            name = "office" + re.search(r"\.(?:msi|dmg|tar\.gz)$", path)[0]
            self.room("office", (self.home / name).stat().st_size if (self.home / name).exists() else 0)
            # The first address sends us to a computer near by, for as long as this is the newest version. The second one keeps every version.
            file = self.load([f"https://download.documentfoundation.org/libreoffice/stable/{version}/{path.format(version)}",
                              f"https://downloadarchive.documentfoundation.org/libreoffice/old/{full}/{path.format(full)}"], size, sha, name)
            self.says(step="unpacks")
            pc.drop(new)
            {"windows": self.msi, "mac": self.dmg, "linux": self.debs}[self.system[0]](file, new)
            pc.write(mark, full + "\n")
            pc.drop(file)
        self.says(step="tries")
        self.makes_a_pdf(new / ("LibreOffice.app/Contents/MacOS/soffice" if pc.MAC else "program/soffice.exe" if pc.WINDOWS else "program/soffice"))
        self.into(new, self.home / "office")

    def msi(self, file, new):
        """The installer of Windows unpacks it (/a) and installs nothing: no administrator, no entry, no icon."""
        code, _ = self.run(f'msiexec /a "{file}" /qn TARGETDIR="{new}"', 1800)
        if code not in (0, 3010):
            raise pc.Failed({1618: "Windows installs something else just now. It is tried again by itself", 1625: "The rules of this Windows do not allow it. Install LibreOffice from libreoffice.org, or ask who looks after this computer"}
                            .get(code, f"Windows could not unpack it (code {code}). It is tried again by itself"))
        for one in (*new.glob("*.msi"), *new.glob("System*")):
            pc.drop(one)
        self.runtime(file, new / "program")

    def runtime(self, file, program):
        """The parts of Microsoft that LibreOffice is built with. Not every Windows has them, and some have too old ones, so they lie beside the program, where Windows looks first.
        Its installer brings them for three processors, and unpacked all of them have the same names. In its cabinet they have different ones."""
        import ctypes
        box, msi, database, view, row, part = self.home / "office.box", ctypes.WinDLL("msi"), *(ctypes.c_uint() for _ in range(3)), ctypes.create_string_buffer(1 << 20)

        def ask(name, *words):
            code = getattr(msi, name)(*words)
            if code:
                raise pc.Failed(f"Windows could not read it (code {code}). It is tried again by itself")
        pc.drop(box)
        box.mkdir()
        try:
            ask("MsiOpenDatabaseW", str(file), None, ctypes.byref(database))
            ask("MsiDatabaseOpenViewW", database, "SELECT `Data` FROM `_Streams` WHERE `Name` = 'libreoffice1.cab'", ctypes.byref(view))
            ask("MsiViewExecute", view, 0)
            ask("MsiViewFetch", view, ctypes.byref(row))
            with open(box / "all.cab", "wb") as f:
                size = ctypes.c_uint(1)
                while size.value:
                    size.value = len(part)
                    ask("MsiRecordReadStream", row, 1, part, ctypes.byref(size))
                    f.write(memoryview(part)[:size.value])
                    self.look()
        finally:
            for one in (row, view, database):
                msi.MsiCloseHandle(one)
        self.run(["expand.exe", str(box / "all.cab"), "-F:*.dll_" + {"x64": "amd64"}.get(self.system[1], self.system[1]) + ".*", str(box)], 900)
        for one in box.glob("*.dll_*"):
            os.replace(one, program / (one.name.partition(".dll_")[0] + ".dll"))
        pc.drop(box)

    def dmg(self, file, new):
        disk = self.home / "office.disk"
        subprocess.run(["hdiutil", "detach", "-force", str(disk)], capture_output=True)      # one that a break left open
        disk.mkdir(exist_ok=True)
        code, _ = self.run(["hdiutil", "attach", "-nobrowse", "-noautoopen", "-readonly", "-mountpoint", str(disk), str(file)], 600)
        try:
            if code or self.run(["ditto", str(disk / "LibreOffice.app"), str(new / "LibreOffice.app")], 1200)[0]:
                raise pc.Failed("This Mac could not unpack it. It is tried again by itself")
        finally:
            subprocess.run(["hdiutil", "detach", "-force", str(disk)], capture_output=True)
            with contextlib.suppress(OSError):
                disk.rmdir()

    def debs(self, file, new):
        """The packages for Debian and Ubuntu, unpacked by us: they run on Fedora too, and no package manager has to know of it."""
        box = self.home / "office.box"
        pc.drop(box)
        with tarfile.open(file) as whole:
            for one in whole:
                if not one.name.endswith(".deb"):
                    continue
                deb = whole.extractfile(one)
                if deb.read(8) != b"!<arch>\n":
                    raise pc.Failed("It could not be unpacked. It is tried again by itself")
                while len(head := deb.read(60)) == 60:           # its parts: a name, a size, and so many bytes, always an even number
                    self.look()
                    size = int(head[48:58])
                    part = Slice(deb, size)
                    if head.startswith(b"data.tar"):
                        with tarfile.open(fileobj=part, mode="r|*") as files:
                            unpack(files, box, (x for x in files if x.name.lstrip("./").startswith("opt/")))
                    while part.read(1 << 20):
                        pass
                    deb.read(size % 2)
        os.replace(next((box / "opt").iterdir()), new)
        pc.drop(box)

    def makes_a_pdf(self, program):
        """Only a LibreOffice that makes a PDF here is taken."""
        import docx
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as box:
            box, page = pathlib.Path(box), docx.Document()
            page.add_paragraph("ApplyJet")
            page.save(box / "page.docx")
            _, said = self.run([str(program), f"-env:UserInstallation={(box / 'lo').as_uri()}", "--headless", "--convert-to", "pdf", "--outdir", str(box), str(box / "page.docx")], 400)
            if (box / "page.pdf").exists():
                return
        part = re.search(r"([\w.+-]+\.so[\w.]*): cannot open", said)
        if part:                                                 # what is unpacked stays: it starts when that part is here
            raise pc.Failed(f"This Linux has no {part[1]}, which it needs. Install LibreOffice with the programs of this Linux, or only that part")
        pc.drop(self.home / "office.new")
        raise Never("It was loaded and does not start here. Install LibreOffice from libreoffice.org")

    # ---- who writes
    def claude(self):
        command = pc.find_claude()
        if command:
            if self.age(command) < pc.OLDEST_CLAUDE:
                self.says(step="updates")
                self.run([*command, "update"], 1200, pc.clean_env())
            return
        self.room("claude")
        folder, size = pathlib.Path.home() / ".claude" / "downloads", self.claude_size()

        def grown():
            with contextlib.suppress(OSError):                   # its installer takes the file away at the end, also between two looks of ours
                here = max(((x.stat().st_size, x.suffix == ".zst") for x in folder.glob("claude-*")), default=(0, False))    # .zst: pressed together, and nobody says how large that is
                self.says(done=here[0], size=0 if here[1] else size)
        env = {k: v for k, v in pc.clean_env().items() if k.upper() != "PSMODULEPATH"}        # of a newer PowerShell, whose parts the one of Windows can not read
        code, said = self.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", f"irm -UserAgent {pc.OUTSIDE} https://claude.ai/install.ps1 | iex"] if pc.WINDOWS else
                              ["bash", "-c", f"set -o pipefail; a={pc.OUTSIDE} u=https://claude.ai/install.sh; {{ curl -fsSL -A $a $u || wget -qO- -U $a $u; }} | bash"], 5400, env, grown)
        if not pc.find_claude():
            raise pc.Failed("Claude is not offered where this computer is" if "supported-countries" in said else f"Its installer ended without it (code {code}). It is tried again by itself")

    @staticmethod
    def age(command):
        with contextlib.suppress(OSError, subprocess.SubprocessError, TypeError):
            said = subprocess.run([*command, "--version"], capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, env=pc.clean_env(), timeout=60, **pc.QUIET).stdout
            return tuple(map(int, re.search(r"(\d+)\.(\d+)\.(\d+)", said).groups()))
        return (0, 0, 0)

    def claude_size(self):
        """How large the file of its maker is, 0 when nobody says it."""
        with contextlib.suppress(OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
            with web(CLAUDE + "/latest") as r:
                version = r.read(100).decode().strip()
            if re.fullmatch(r"[\w.-]+", version):
                with web(f"{CLAUDE}/{version}/manifest.json") as r:
                    return int(json.loads(r.read(1_000_000))["platforms"][f"{ {'windows': 'win32', 'mac': 'darwin'}.get(self.system[0], 'linux')}-{self.system[1]}"]["size"])
        return 0

    def chatgpt(self):
        if minds.find_codex():
            return
        version, files = CODEX
        if self.system not in files:
            raise Never("There is none for the processor of this computer")
        self.room("chatgpt")
        name, size, sha = files[self.system]
        file, new = self.load([f"https://github.com/openai/codex/releases/download/rust-v{version}/{name}"], size, sha, "codex.tar.gz"), self.home / "codex.new"
        self.says(step="unpacks")
        pc.drop(new)
        new.mkdir()
        program = new / ("codex.exe" if pc.WINDOWS else "codex")
        with tarfile.open(file) as whole, open(program, "wb") as f:
            shutil.copyfileobj(whole.extractfile(next(x for x in whole if x.isfile())), f)
        program.chmod(0o755)
        pc.drop(file)
        self.says(step="tries")
        if self.run([str(program), "--version"], 120)[0]:
            raise pc.Failed("It was unpacked and does not start here")
        self.into(new, self.home / "codex")


def main():
    home = pc.home()
    with pc.lock(home / "get.lock") as mine:
        if mine:
            try:
                Get(home).all()
            except Ended:
                pass
            finally:
                pc.drop(home / "get.json")
    return 0


# ------------------------------------------------------------------ "This computer" in the app -------
def on_their_way(names):
    return [" and ".join(names) + (" are on their way" if len(names) > 1 else " is on its way")] if names else []


class Panel:
    """What stands there, and what its buttons do (window/computer.js). It says nothing about a customer, and no password and no key comes past here: whoever logs in
    does it on the page of the maker, in their own browser."""

    def __init__(self, computer, say, asking, browser):
        """say: tells the window. asking: one conversation with an AI at a time. browser: the name of the one that the app opens in."""
        self.computer, self.home, self.say, self.asking, self.browser = computer, computer.home, say, asking, browser
        self.logins, self.tests, self.wrong, self.guard = {}, None, {}, threading.Lock()
        self.there, self.slow, self.last = {}, {}, None          # there: who is logged in. slow: what takes long to find out. last: what the window knows
        self.asked = self.seen = self.looked = 0                 # when the first two of them were found out, and when somebody had this window open

    # ---- what it shows
    def state(self):
        at = time.monotonic()
        if at - self.seen > (3 if at - self.looked < 60 else 30) or not self.slow:
            self.seen = at
            self.slow = {"office": bool(pc.office()), "browser": self.browser(), "memory": round(pc.memory() / 1e9), "most": pc.most(), "disk": round(shutil.disk_usage(self.home).free / 1e9), "starts": pc.starts()}
        if at - self.asked > (60 if at - self.looked < 60 or self.stops(read(self.home)) else 600) or not self.there:
            self.there, self.asked = minds.signed(), at
        kept, now = read(self.home), coming(self.home)           # last of all: the two above take seconds, and something may have come meanwhile
        return {**self.slow, "welcome": kept["welcome"], "office": self.thing("office", kept, now, "on" if self.slow["office"] else "missing"),
                **{kind: self.mind(kind, kept, now) for kind in pc.WHY}, "stops": self.stops(kept), "version": self.computer.version()}

    @staticmethod
    def thing(what, kept, now, state):
        """on: it is here. comes: it is loaded and unpacked now. waits: its turn comes after another one, or it is tried again by itself. missing: nobody gets it."""
        if now.get("what") == what:
            return {"is": "comes", "step": now.get("step"), "done": now.get("done") or 0, "size": now.get("size") or 0}
        if state != "missing":
            return {"is": state}
        return {"is": "waits" if what in kept["gets"] else state, **({"wrong": kept["wrong"][what]["text"]} if what in kept["wrong"] else {})}

    def mind(self, kind, kept, now):
        """The same for one that writes. out: nobody is logged in. login: its page is open. asks: the question about learning. tests: it answers the made-up advert."""
        one = self.thing(kind, kept, now, self.there.get(kind, "missing"))
        if one["is"] == "out" and kind in self.logins:
            one["is"] = "login"
        elif one["is"] == "on":
            one["is"] = "asks" if not self.agreed(kind) else "tests" if self.tests == kind else "on"
            one["works"] = kept["works"].get(kind)
        return {**one, **({"wrong": self.wrong[kind]} if kind in self.wrong else {})}

    def agreed(self, kind):
        return pc.Computer.agreed(self.computer, kind)           # not the window's own answer, which is yes while an AI is examined with made-up people

    def stops(self, kept):
        """Why no CV can be written here now, as a part of a sentence. "": it can."""
        out, comes, on = [], [], [k for k in pc.WHY if self.there.get(k) == "on"]
        if not self.slow.get("office"):
            comes.append("LibreOffice") if "office" in kept["gets"] else out.append("LibreOffice is missing")
        if not any(map(self.agreed, on)):
            kind = next(iter(on), None) or next((k for k in pc.WHY if self.there.get(k) == "out"), "claude")                 # who needs the least
            here = "asks" if on else self.there.get(kind, "missing")
            comes.append(LABEL[kind]) if here == "missing" and kind in kept["gets"] else out.append(pc.WHY[kind][here])
        return " and ".join([*on_their_way(comes), *out])

    def watch(self, over):
        """As long as the window is open: what is missing comes, and what changes here is seen there."""
        while not over.wait(1):
            with contextlib.suppress(Exception):                 # whatever it is: the next look comes in a second
                care(self.home)
                self.next()
                self.tells()

    def tells(self):
        new = self.state()
        if new != self.last:
            self.say({"t": "computer", "computer": self.knows(new)})

    def knows(self, new):
        """What the window hears last, also as the answer to a button: when that was older than what it was told meanwhile, the next look sees it and tells it again."""
        if self.last and self.last["office"]["is"] == "comes" != new["office"]["is"]:
            self.seen = 0                                        # it is here since a moment
        if self.last and any(self.last[k]["is"] == "comes" != new[k]["is"] for k in pc.WHY):
            self.again()
        self.last = new
        return new

    def again(self):
        """Everything is looked at anew."""
        minds.SEEN.clear()
        self.asked = self.seen = 0

    def next(self):
        """What goes on by itself: whoever is logged in and may read is tried with a made-up advert, once."""
        kept = read(self.home)
        if not self.tests and (kept["line"] or self.computer.state.get("asks")):
            kind = next((k for k in pc.WHY if self.there.get(k) == "on" and self.agreed(k) and k not in kept["works"] and k not in self.wrong), None)
            if kind:
                tell(self.home, "login")
                self.test(kind)

    # ---- what its buttons do
    def do(self, d):
        what, kind = d.get("what"), d.get("kind")
        if what in ("get", "login", "agree", "test", "learning") and kind not in (LABEL if what == "get" else pc.WHY):
            raise pc.Failed("Nothing here has this name")
        self.looked = time.monotonic()
        if what == "look":                                       # the window is open: all of it is looked at more often
            pass
        elif what == "get":
            self.wrong.pop(kind, None)
            wants(self.home, kind)
            care(self.home)
        elif what == "login":
            self.login(kind)
        elif what == "agree":
            agrees(self.home, kind)
            (self.home / "wake").touch()
        elif what == "test":
            self.test(kind)
        elif what == "starts":
            pc.starts_with_system(d.get("on") is True, ends=False)
            self.seen = 0
        elif what == "seen":                                     # it does not open by itself any more
            change(self.home, lambda kept: kept.update(welcome=False))
        elif what == "learning":                                 # where the maker lets a person switch learning off
            webbrowser.open(LEARNING[kind])
        else:
            raise pc.Failed("Nothing here has this name")
        return self.knows(self.state())

    def login(self, kind):
        """The maker's own program opens the maker's page in the browser of whoever sits here. We see nothing of it, and ask that program afterwards whether somebody is logged in."""
        command = pc.find_claude() if kind == "claude" else minds.find_codex()
        if not command:
            raise pc.Failed(f"{LABEL[kind]} is not installed yet")
        with self.guard:
            self.wrong.pop(kind, None)
            if kind in self.logins:                              # pressed once more: the page was closed
                pc.kill(self.logins[kind])
            child = self.logins[kind] = subprocess.Popen([*command, *LOG_IN[kind]], cwd=self.home, env=pc.clean_env() if kind == "claude" else minds.surroundings(command), stdin=subprocess.DEVNULL,
                                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **(pc.QUIET or {"start_new_session": True}))
        threading.Thread(target=self.logs_in, args=(kind, command, child), daemon=True).start()

    def logs_in(self, kind, command, child):
        until, on = time.monotonic() + LOGIN, False
        while self.logins.get(kind) is child and time.monotonic() < until:
            over = child.poll() is not None
            on = minds.state(kind, command) == "on"
            if on or over:
                break
            time.sleep(3)
        with self.guard:
            if self.logins.get(kind) is not child:               # it was pressed once more: that one goes on
                return
            del self.logins[kind]
        pc.kill(child)
        if on:
            logged_in(self.home, kind)
            tell(self.home, "login")
        else:
            self.wrong[kind] = "Nobody logged in. Try again"
        self.again()

    def test(self, kind):
        if not self.tests:
            self.tests = kind
            self.wrong.pop(kind, None)
            threading.Thread(target=self.tries, args=(kind,), daemon=True).start()

    def tries(self, kind):
        try:
            with self.asking:
                self.computer.end = time.monotonic() + 200       # so long it may think
                wrong = pc.tries(self.computer, kind)
            if wrong:
                self.wrong[kind] = wrong
            else:
                works(self.home, kind)
            tell(self.home, "test", wrong)
            if not wrong:
                change(self.home, lambda kept: kept.update(line=None))
        except Exception:                                        # whatever it is: the button stands there again
            self.wrong[kind] = "It did not work. Try again"
        finally:
            self.tests = None

    def close(self):
        """The window closes: a page of a log-in that nobody used is forgotten."""
        for child in list(self.logins.values()):
            pc.kill(child)


class MadeUp:
    """The same for practice (--practice), with made-up states that go on by themselves. Nothing is loaded, nobody logs in, no page opens, and nothing here is changed."""

    def __init__(self, say, version):
        self.say, self.version, self.looked, self.last, self.at = say, version, 0, None, {}
        self.starts = True

    def since(self, what):
        return time.monotonic() - self.at[what] if what in self.at else None

    def state(self):
        size, waits, all_ = {"office": 373121024, "claude": 328540832, "chatgpt": 129448151}, [], {}
        for what in LABEL:
            s = self.since(what)
            if s is None:
                all_[what] = {"is": "missing"}
            elif s < 0:
                all_[what] = {"is": "waits"}
            elif s < 10:
                all_[what] = {"is": "comes", "step": "loads" if s < 8 else "unpacks", "done": int(size[what] * min(1, s / 8)), "size": size[what]}
            else:
                all_[what] = {"is": "on"}
        for kind in pc.WHY:
            if all_[kind]["is"] == "on":
                page, test = self.since(kind + "-login"), self.since(kind + "-test")
                all_[kind] = {"is": "out" if page is None else "login" if page < 4 else "asks" if test is None else "tests" if test < 4 else "on", "works": time.strftime("%Y-%m-%d") if test is not None and test >= 4 else None}
        if self.at:
            now = all_["claude"]["is"]
            waits = on_their_way([LABEL[k] for k in ("office", "claude") if all_[k]["is"] in ("comes", "waits")])
            if now in ("out", "login", "asks"):
                waits.append(pc.WHY["claude"]["asks" if now == "asks" else "out"])
        return {**all_, "browser": "Google Chrome", "memory": 6, "most": 3, "disk": 120, "starts": self.starts, "welcome": False, "stops": " and ".join(waits), "version": self.version}

    def watch(self, over):
        while not over.wait(1):
            new = self.state()
            if new != self.last:
                self.last = new
                self.say({"t": "computer", "computer": new})

    def do(self, d):
        what, kind, now = d.get("what"), d.get("kind"), time.monotonic()
        if what == "look" and not self.at:                       # it begins when somebody looks
            self.at.update(office=now, claude=now + 10)
        elif what == "get" and kind in LABEL:
            self.at[kind] = now
        elif what == "login" and kind in pc.WHY:
            self.at[kind + "-login"] = now
        elif what in ("agree", "test") and kind in pc.WHY:
            self.at[kind + "-test"] = now
        elif what == "starts":
            self.starts = d.get("on") is True
        return self.state()

    def close(self):
        pass
