"""desk.py: the ApplyJet app on a computer of the team. In plain words: APPLYJET-APP.md and APPLYJET-WINDOW.md in the docs of the website.

  gradharbour open               every customer of GradHarbour with all their services, and the forms that this computer fills in
  gradharbour open --practice    the same with three made-up customers and seventeen made-up employers. No real customer and no real employer.
                                 On a computer that is connected, Operations shows these forms as practice (server/window-link.mjs)

Every customer has two browsers of their own, each in a folder of its own, so any number of LinkedIn, Indeed or Gmail accounts stay signed in beside each other and
none can see another:

  by hand   for LinkedIn, Indeed, Glassdoor, Gmail and every page that a person opens. A Chrome as anybody starts it: no program is connected to it
  at work   to fill in the forms of employers, one window for each form, out of sight until somebody wants it (screen.py). Chrome takes orders only from this program,
            through a pipe that no other program and no page can reach. There is no open port. Only the orders in ORDERS go through: none of them opens the store
            where Chrome keeps who is signed in, or its passwords

Who is signed in to Gmail stands in the title of its window (mails.py).

The app is a page of this program (window/), served to this computer alone, and most of it is the website's own (dist/staff-app.js, packed by server/pack-computers.mjs).
What it asks of GradHarbour goes through this program with the computer's key, in the name of the person of this computer (server/app-person.mjs). The code that fills
in a form is the website's too (window/engine.js). It types a password only into the log-in of a career page, and only while an owner has that switched on for the customer (window/enter.js).
It never solves a CAPTCHA and never presses Submit: a person does.
desk.json never names a customer. Only the standard library is used.
"""
import argparse
import contextlib
import hashlib
import http.server
import json
import mimetypes
import os
import pathlib
import queue
import re
import secrets
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser

import mails
import minds
import needs
import pc
import pilot
import practice_accounts
import screen
import whole
import wishes

PAGE = pathlib.Path(__file__).resolve().parent / "window"
BEGUN = time.monotonic()
KEEP = 14 * pc.DAY              # how long the browser of a customer stays who is not on GradHarbour's list any more
SLOTS = 3                       # customers whose forms are filled in at the same time. The page reads it
SOON = 60                       # seconds between two looks for a role that was approved
ORDERS = {"Target.getTargets", "Target.attachToTarget", "Target.detachFromTarget", "Target.createTarget", "Target.closeTarget", "Browser.getWindowForTarget", "Browser.setWindowBounds",
          "Emulation.setFocusEmulationEnabled", "Page.enable", "Page.navigate", "Page.captureScreenshot", "Runtime.evaluate", "Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText"}
BY_HAND = re.compile(r"(?:^|\.)(?:linkedin|indeed|glassdoor)\.[a-z.]{2,6}$")
SITES = [{"key": "linkedin", "label": "LinkedIn", "url": "https://www.linkedin.com/jobs/", "board": True}, {"key": "indeed", "label": "Indeed", "url": "https://ie.indeed.com/", "board": True},
         {"key": "job-email", "label": "Gmail", "url": "https://mail.google.com/"}, {"key": "glassdoor", "label": "Glassdoor", "url": "https://www.glassdoor.ie/", "board": True},
         {"key": "irishjobs", "label": "IrishJobs", "url": "https://www.irishjobs.ie/"}, {"key": "jobs-ie", "label": "Jobs.ie", "url": "https://www.jobs.ie/"}]
CODES = {"everleigh": "482913", "fennimore": "730164", "merrowdale": "615208", "osprey-quay": "094731"}          # what the made-up employers email
DOORS = {"login": ("login", "want"), "said": ("login/said", "how"), "code": ("code", "since")}         # what the window asks about an account -> the address at GradHarbour, and the word that goes along
WAITS = "An owner of GradHarbour has to allow this computer first. After that it goes on by itself."
NO_CHROME = "There is no Google Chrome on this computer. Install it from google.com/chrome."
PROMPTS = {"advert": "Reading an advert", "cv": "CV", "letter": "Letter", "words": "Human wording", "form": "Answers in forms"}
USES = ("hand", "work")                                         # the two browsers of a customer
# At work a browser starts without a window, and without what nobody needs there: half the memory. Its pages go on at full speed though nobody sees them.
LIGHT = ["--no-startup-window", "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-component-update", "--disable-background-timer-throttling",
         "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=SpareRendererForSitePerProcess,OptimizationHints,OptimizationGuideModelDownloading,Translate,"
         "MediaRouter,DialMediaRouteProvider,GlobalMediaControls,InterestFeedContentSuggestions,CalculateNativeWinOcclusion,AutofillServerCommunication"]


class Busy(Exception):
    """A sentence for the person at the window. status: what GradHarbour answered with, code: its word for what the page can do about it."""

    def __init__(self, words, status=409, code=None):
        super().__init__(words)
        self.status, self.code = status, code


def log(home, text):
    """home/log/window.log: how each start of the window went, and after how many seconds, for whoever has to find out why none came. It names no customer."""
    path = home / "log" / "window.log"
    with contextlib.suppress(OSError):
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "w" if path.exists() and path.stat().st_size > 100_000 else "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {time.monotonic() - BEGUN:6.1f} s  {text}\n")


def find_chrome(folder=None):
    """Chrome itself: people know it, and Google lets them sign in there. A Windows without it has Edge, which is made of the same parts and does the same work. Never
    another browser. folder: that of a customer. One that began in Edge stays there, because each of the two locks up in its own way who is signed in."""
    places = [os.environ.get("CHROME_PATH")]
    if pc.WINDOWS:
        roots = [os.environ[x] for x in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA") if os.environ.get(x)]
        chrome, edge = ([os.path.join(root, x) for root in roots] for x in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"))
        places += edge + chrome if folder and (folder / "edge.txt").exists() else chrome + edge
    elif pc.MAC:
        places += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", str(pathlib.Path.home() / "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]
    else:
        places += [x for x in map(shutil.which, ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser")) if x and not boxed(x)]
    return next((x for x in places if x and os.path.exists(x)), None)


def boxed(path):
    """Ubuntu's own Chromium comes in a box (snap) that can not write into our folder."""
    real = os.path.realpath(path)
    with contextlib.suppress(OSError), open(real, "rb") as f:
        return os.path.basename(real) == "snap" or f.read(2) == b"#!" and b"/snap/bin/" in f.read(4000)
    return True


def brand(path):
    """What a browser calls itself, "" when there is none."""
    name = pathlib.PurePath(path or "").name.lower()
    return "" if not name else "Microsoft Edge" if name == "msedge.exe" else "Chromium" if name.startswith("chromium") else "Google Chrome"


def started(program, words):
    """The command that starts a browser. Edge has to be told more: that it ends with its last window, that nobody of this Windows is signed in to it by itself, and that it
    does not start itself a second time, because the pipe would end there."""
    if brand(program) == "Microsoft Edge":
        off = "msImplicitSignin,msForceBrowserSignIn,msStartupBoost"
        rest = [f"{x},{off}" if x.startswith("--disable-features=") else x for x in words]
        words = ["--disable-background-mode", "--edge-skip-compat-layer-relaunch", *([] if rest != words else [f"--disable-features={off}"]), *rest]
    return [program, *words]


def is_chrome(pid):
    """Windows gives a number away again: what runs under it now may be somebody else's program, and that one is never closed."""
    import ctypes
    kernel, size, name = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.c_ulong(1024), ctypes.create_unicode_buffer(1024)
    kernel.OpenProcess.restype = ctypes.c_void_p
    handle = ctypes.c_void_p(kernel.OpenProcess(0x1000, False, pid))
    if not handle.value:
        return False
    try:
        return bool(kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(size))) and pathlib.PurePath(name.value).name.lower() in ("chrome.exe", "msedge.exe")
    finally:
        kernel.CloseHandle(handle)


def short(person):
    """The name of a folder says nothing about who it belongs to."""
    return hashlib.sha256(b"gradharbour:" + person.encode()).hexdigest()[:20]


class Here(pc.Computer):
    """This computer, for the window. The program that runs all day tells GradHarbour how it is; the window does not, and has a folder of its own to work in."""

    def __init__(self, soon=150):
        super().__init__()
        self.work, self.soon, self.end = self.home / "window-work", soon, None
        self.choice, self.trying, self.practice = minds.Choice(self.home), None, False

    def alive(self):
        pass

    def look(self):
        if time.monotonic() > self.end:                          # somebody sits at the form: better a question to them than a long wait
            raise pc.Failed("Claude is busy")

    def talk(self, gpt=False, rules="PC", stop=None):
        """The AI that this computer uses for the forms (minds.py). Claude and ChatGPT stand in for each other. gpt: ChatGPT may read about this customer. rules, stop: of pilot.py,
        which asks those two its own way."""
        d = self.trying or self.choice.now()
        if not self.trying and d["kind"] in pc.WHY:
            return super().talk(gpt or self.practice, d["kind"])
        if not self.practice and not self.trying and minds.MINDS[d["kind"]]["customers"] is not True and gpt != "any":
            raise pc.Failed(f"{minds.MINDS[d['kind']]['label']} is not allowed for this customer yet. An owner switches it on in the app: Every linked AI")
        return minds.talk(self, self.choice, d, stop, rules) or super().talk()

    def agreed(self, kind):
        """Made-up people have nothing to hide: practice, and an AI that is examined."""
        return self.practice or bool(self.trying) or super().agreed(kind)

    def waits(self):
        """An owner has not allowed this computer yet. The program that runs all day hears of it and writes it down."""
        if self.state.get("state") == "waiting":
            self.state = self.load()
        return self.state.get("state") == "waiting"

    def call(self, method, path, body=None, raw=False):
        """To GradHarbour with this computer's key. When it says no, in its own words."""
        if not self.state.get("name") or not self.state.get("url"):
            raise Busy("This computer is not connected to GradHarbour. Add it in Operations, Team, Computers.")
        if self.waits():
            raise Busy(WAITS, 403)
        # A yes to a CV in another of its formats makes the PDF first, and there a browser may have to wait for its turn. Everything else answers in a moment.
        slow = re.search(r"/(?:decide|files/\w+)$", path)
        status, said = self.http(method, path, body, self.read_key(self.key_file()), raw, timeout=100 if slow else 30)
        if status >= 400:
            raise Busy("This computer is not on GradHarbour's list any more." if status == 401 else str((said or {}).get("error") or f"GradHarbour refused it ({status}).")[:300], status, (said or {}).get("code"))
        return said

    def env(self):
        tmp = str(self.work / "tmp")
        return {**{k: v for k, v in os.environ.items() if not k.startswith(("APPLYJET_", "GRADHARBOUR_"))}, "TMP": tmp, "TEMP": tmp, "TMPDIR": tmp, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}

    def proven(self, d):
        self.end = time.monotonic() + self.soon
        try:
            return super().proven(d)
        finally:
            pc.drop(self.work)


# ------------------------------------------------------------------ one Chrome -------
PATIENCE = 25                                                    # seconds: a slow computer needs its time to write down who is signed in


class Chrome:
    """One of the two browsers of a customer. mode: None, "hand" or "work"."""

    def __init__(self, folder, name, heard, changed):
        self.folder, self.name, self.heard, self.changed = pathlib.Path(folder), name, heard, changed
        self.child, self.mode, self.to, self.lock, self.pipe = None, None, None, threading.RLock(), threading.Lock()

    def on(self):
        return self.child is not None and self.child.poll() is None

    def stayed(self):
        """The process number of a browser that an earlier window opened and that is open still. 0: it is open, but nobody knows which one it is."""
        with contextlib.suppress(OSError, ValueError):           # not on Windows: Chrome's own sign says it, "computer-123"
            pid = int(os.readlink(self.folder / "SingletonLock").rpartition("-")[2])
            os.kill(pid, 0)
            return pid
        if pc.WINDOWS and not self.on() and (self.folder / "lockfile").exists():
            try:                                                 # left behind after a power cut it can be deleted, while Chrome has it open it can not
                (self.folder / "lockfile").unlink()
            except OSError:
                with contextlib.suppress(OSError, ValueError):
                    pid = int((self.folder / "gradharbour.pid").read_text())
                    if is_chrome(pid):
                        return pid
                return 0
        return None

    def now(self):
        """None, "hand" or "work", also for a browser that an earlier window opened."""
        return self.mode if self.on() else "hand" if self.stayed() is not None else None

    def end_of(self, pid, hard=False):
        """Asks a browser from before to close, as a person does. hard: ends it when it does not. False: it stays open."""
        if pid:
            if pc.WINDOWS and not os.environ.get("GRADHARBOUR_HEADLESS"):
                subprocess.run(["taskkill", "/PID", str(pid)], capture_output=True, **pc.QUIET)
            else:
                with contextlib.suppress(OSError):
                    os.kill(pid, 15)
        for _ in range(4 * PATIENCE):
            if self.stayed() is None:
                return True
            time.sleep(0.25)
        if hard and pid and (not pc.WINDOWS or is_chrome(pid)):
            with contextlib.suppress(OSError):
                subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, **pc.QUIET) if pc.WINDOWS else os.kill(pid, 9)
            time.sleep(1)
            return self.stayed() is None
        return False

    def flags(self, box=None, alone=False):
        """box: where its window opens. Without one it is at work, and has no window before the first form. alone: a window of its own, on which the name of the page stands and not the customer's."""
        out = [f"--user-data-dir={self.folder}", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--hide-crash-restore-bubble", "--new-window" if alone else f"--window-name={self.name}",
               *([f"--window-position={box[0]},{box[1]}", f"--window-size={box[2]},{box[3]}"] if box else LIGHT)]
        return out + (["--headless=new"] if os.environ.get("GRADHARBOUR_HEADLESS") else []) + (["--no-sandbox"] if sys.platform == "linux" and os.environ.get("CI") else [])

    def first(self, work=False):
        """The first time: the customer's name on the browser, and Chrome does not offer to take a customer's Google account for itself. At work it does not offer to
        keep passwords either: they have their place at GradHarbour."""
        path = self.folder / "Default" / "Preferences"
        if not path.exists():
            if brand(find_chrome()) == "Microsoft Edge":
                pc.write(self.folder / "edge.txt", "It began in Edge\n")
                pc.write(self.folder / "Local State", json.dumps({"background_mode": {"enabled": False}}))
            pc.write(path, json.dumps({"profile": {"name": self.name, **({"password_manager_enabled": False} if work else {})}, "signin": {"allowed": False, "allowed_on_next_startup": False},
                                       **({"credentials_enable_service": False} if work else {})}), secret=True)
            if not pc.WINDOWS:                                   # on Windows the folder is in the person's own part of the disk already
                os.chmod(self.folder, 0o700)

    def program(self):
        found = find_chrome(self.folder)
        if not found:
            raise Busy(NO_CHROME)
        return found

    def hand(self, url, box, alone=False):
        with self.lock:
            self.first()
            child = subprocess.Popen(started(self.program(), [*self.flags(box, alone), url]), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            if self.now():                                       # it is open: this one hands the page over to it as a new tab, and ends
                return
            pc.write(self.folder / "gradharbour.pid", str(child.pid))
            self.child, self.mode = child, "hand"
            self.watch(child)
        self.changed()

    def work(self):
        with self.lock:
            if self.on():
                return
            if not self.shut(hard=True):                         # one that an earlier window left behind
                raise Busy(f"An older browser of {self.name} is still open. Close it and try again.")
            self.first(True)
            words = started(self.program(), [*self.flags(), "--remote-debugging-pipe"])
            into, self.to = os.pipe()                            # what Chrome reads, and what we write into it
            back, out = os.pipe()
            quiet = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
            try:
                if pc.WINDOWS:
                    import msvcrt
                    ends = [msvcrt.get_osfhandle(x) for x in (into, out)]
                    for x in ends:
                        os.set_handle_inheritable(x, True)
                    child = subprocess.Popen([*words, f"--remote-debugging-io-pipes={ends[0]},{ends[1]}"], startupinfo=subprocess.STARTUPINFO(lpAttributeList={"handle_list": ends}), close_fds=True, **quiet)
                else:                                            # Chrome reads from number 3 and writes to number 4
                    # Not by /bin/sh: the one of Debian and Ubuntu takes only numbers of one digit there, and a busy program has higher ones.
                    swap = "import fcntl, os, sys; a, b = (fcntl.fcntl(int(x), fcntl.F_DUPFD, 10) for x in sys.argv[1:3]); os.dup2(a, 3); os.dup2(b, 4); os.closerange(5, 64); os.execv(sys.argv[3], sys.argv[3:])"
                    child = subprocess.Popen([sys.executable, "-c", swap, str(into), str(out), *words], pass_fds=(into, out), **quiet)
            except OSError:
                os.close(back)
                self.hang_up()
                raise
            finally:
                os.close(into)
                os.close(out)
            self.child, self.mode = child, "work"
            threading.Thread(target=self.listen, args=(back,), daemon=True).start()
            self.watch(child)
        self.changed()

    def listen(self, back):
        """Chrome ends each message with a zero."""
        rest = b""
        with contextlib.suppress(OSError):
            while got := os.read(back, 1 << 16):
                *whole, rest = (rest + got).split(b"\0")
                for one in whole:
                    self.heard(one.decode("utf-8", "replace"))
        os.close(back)

    def tell(self, message):
        """One order of the window. What is not on the list is refused here, whatever the page asks."""
        if not isinstance(message, dict) or message.get("method") not in ORDERS:
            raise Busy("This order is not allowed.")
        if BY_HAND.search(urllib.parse.urlsplit(str((message.get("params") or {}).get("url") or "")).hostname or ""):
            raise Busy("On LinkedIn, Indeed and Glassdoor a person applies.")
        with self.pipe:
            if self.mode != "work" or self.to is None:
                raise Busy("The browser is closed.")
            data = json.dumps(message).encode() + b"\0"
            try:
                while data:
                    data = data[os.write(self.to, data):]
            except OSError:
                raise Busy("The browser is closed.") from None

    def watch(self, child):
        def wait():
            child.wait()
            with self.lock:
                if self.child is child:
                    self.child, self.mode = None, None
                    self.hang_up()
            self.changed()
        threading.Thread(target=wait, daemon=True).start()

    def hang_up(self):
        with self.pipe:
            if self.to is not None:
                with contextlib.suppress(OSError):
                    os.close(self.to)
                self.to = None

    def shut(self, hard=False):
        """Closes it as a person does, so that Chrome writes down who is signed in. False: it asks something and stays open."""
        child = self.child
        if child is None or child.poll() is not None:
            before = self.stayed()
            return before is None or self.end_of(before, hard)
        if self.mode == "work":
            with self.pipe, contextlib.suppress(OSError):        # the one order that the window can not give
                os.write(self.to, b'{"id":1,"method":"Browser.close"}\0')
        elif pc.WINDOWS and not os.environ.get("GRADHARBOUR_HEADLESS"):
            subprocess.run(["taskkill", "/PID", str(child.pid)], capture_output=True, **pc.QUIET)
        else:
            child.terminate()
        try:
            child.wait(PATIENCE)
        except subprocess.TimeoutExpired:
            if not hard:
                return False
            child.kill()
            child.wait(10)
        self.child, self.mode = None, None
        self.hang_up()
        return True


# ------------------------------------------------------------------ what is kept -------
class Shelf:
    """The browsers' folders, and desk.json: which site somebody said is signed in, and since when a customer is not on the list. No name, no address."""

    def __init__(self, home):
        self.folder, self.path, self.lock = home / "people", home / "desk.json", threading.Lock()

    def read(self):
        with contextlib.suppress(OSError, ValueError):
            return json.loads(pc.read(self.path))
        return {}

    def change(self, key, **what):
        with self.lock:
            all_, one = self.read(), {}
            one = {k: v for k, v in {**all_.get(key, {}), **what}.items() if v not in (None, {})}
            all_ = {**all_, key: one} if one else {k: v for k, v in all_.items() if k != key}
            pc.write(self.path, json.dumps(all_, indent=1))

    def where(self, key, use="hand"):
        return self.folder / (key if use == "hand" else key + "-work")

    def signed(self, key, site, yes):
        sites = dict(self.read().get(key, {}).get("sites", {}))
        sites.pop(site, None)
        if site == mails.SITE and not yes and (self.read().get(key, {}).get("mail") or {}).get("is") == "in":
            self.change(key, mail=None)
        if yes:
            sites[site] = time.strftime("%Y-%m-%d")
        self.change(key, sites=sites)

    def forget(self, key, wait=0):
        """Everything of one customer. wait: how many seconds the helpers of a Chrome that was just closed may still hold a file. True when nothing is left."""
        end = time.monotonic() + wait
        while not (gone := all([pc.drop(self.where(key, use)) for use in USES])) and time.monotonic() < end:
            time.sleep(0.5)
        if gone:
            self.change(key, sites=None, missing=None, mail=None)
        return gone

    def sweep(self, here, now=None):
        """here: the folders of everybody on GradHarbour's list. Who is not there for KEEP is deleted. Returns how many were."""
        now, gone = now or time.time(), 0
        if not self.folder.is_dir():
            return 0
        known = self.read()
        for key in {path.name.removesuffix("-work") for path in self.folder.iterdir()}:
            since = known.get(key, {}).get("missing")
            if key in here:
                if since:
                    self.change(key, missing=None)
            elif not since:
                self.change(key, missing=now)
            elif now - since >= KEEP:
                gone += self.forget(key)
        return gone


def sweep(computer):
    """For the program that runs all day (pc.py): the browsers of customers whose service ended go, also when nobody opens the window."""
    shelf = Shelf(computer.home)
    with contextlib.suppress(pc.Away):                           # no answer deletes nobody. Tomorrow is another day
        people = computer.ask("GET", "/api/agent/roster")["people"] if shelf.folder.is_dir() else []
        gone = shelf.sweep({short(p["candidateId"]) for p in people})
        if gone:
            computer.log(f"{gone} browsers deleted: not on the list for {KEEP // pc.DAY} days")


# ------------------------------------------------------------------ made-up customers and employers -------
def paper(title, lines):
    """A small PDF for the practice customers."""
    say = lambda x: x.encode("latin-1", "replace").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")  # noqa: E731
    text = b"BT /F1 18 Tf 60 780 Td (" + say(title) + b") Tj /F1 11 Tf 0 -14 Td " + b"".join(b"0 -16 Td (" + say(x) + b") Tj " for x in lines) + b"ET"
    parts = [b"<</Type/Catalog/Pages 2 0 R>>", b"<</Type/Pages/Kids[3 0 R]/Count 1>>", b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
             b"<</Length %d>>stream\n" % len(text) + text + b"\nendstream", b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    out, at = b"%PDF-1.4\n", []
    for n, x in enumerate(parts, 1):
        at.append(len(out))
        out += b"%d 0 obj" % n + x + b"endobj\n"
    return out + b"xref\n0 6\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % x for x in at) + b"trailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % len(out)


class Practice:
    """Made-up customers, employers and job sites, on this computer alone."""

    def __init__(self, tell):
        self.tell, self.sent, self.seen = tell, [], []
        data = json.loads((PAGE / "people.json").read_text(encoding="utf-8"))
        self.people, self.employers = data["people"], data["employers"]
        self.accounts = practice_accounts.Accounts(self.people, CODES)
        self.files = {p.name: p.read_bytes() for p in (PAGE / "practice").iterdir()}
        self.server = Server(("127.0.0.1", 0), self.handler())
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def at(self, name, path="/"):
        return f"http://{name}.localhost:{self.port}{path}"

    def sites(self):
        return [{"key": "network", "label": "Practice network", "url": self.at("network"), "board": True}, {"key": "board", "label": "Practice job board", "url": self.at("board"), "board": True},
                {"key": mails.SITE, "label": "Practice mail", "url": self.at("mail")}]

    def roles(self, person):
        return [{"id": name, "company": company, "role": role, "url": self.at(name, "/job")} for name, company, role in self.employers]

    def file(self, person, kind):
        p = next(x for x in self.people if x["id"] == person)
        name = p["name"].replace(" ", "-")
        return (f"{name}-Letter.pdf", paper("Cover letter", p["letter"].split("\n"))) if kind == "letter" else (f"{name}-CV.pdf", paper(p["name"], ["A made-up CV for practice.", "", *p["facts"].split("\n")]))

    def handler(practice):
        class Pages(Quiet):
            def name(self):
                return (self.headers.get("Host") or "").split(":")[0].split(".")[0]

            def do_GET(self):
                name, path = self.name(), self.path.split("?")[0]
                if path in ("/controls.js", "/look.css"):
                    return self.give(200, practice.files[path[1:]], "text/css" if path.endswith("css") else "text/javascript")
                if name in ("network", "board", "mail"):
                    return self.job_site(name) if path == "/" else self.give(404, b"")
                named = lambda words: next((x for x in practice.files if x[3:] == words + ".html"), None)  # noqa: E731
                found = (named(name + "-advert") if path == "/job" else None) or named(name)
                return self.give(200, practice.files[found], "text/html; charset=utf-8") if found else self.give(404, b"")

            def do_POST(self):
                name, path, body = self.name(), self.path.split("?")[0], self.body()
                if name in ("network", "board", "mail"):
                    said = urllib.parse.parse_qs(body.decode()).get("email", [""])[0][:80]
                    who = said if re.fullmatch(r"[\w.+-]+@example\.com", said) else ""
                    return self.give(303, b"", more={"Location": "/", "Set-Cookie": f"who={who}; Max-Age={30 * pc.DAY if who else 0}; HttpOnly; SameSite=Lax; Path=/"})
                status = practice.accounts.site(name, path, body)
                if status:
                    return self.give(status, b"")
                if path == "/send" and name in CODES:
                    practice.accounts.mails[name] = time.time()
                    practice.tell({"t": "mail", "company": name.capitalize(), "code": CODES[name]})
                    return self.give(204, b"")
                if path == "/code":
                    return self.give(204 if body.decode() == CODES.get(name) else 422, b"")
                if path == "/submitted":
                    practice.sent.append(name)
                    return self.give(200, b"<!doctype html><title>Thank you</title><link rel=stylesheet href=/look.css><main><h1>Thank you for applying</h1><p class=note>A practice form. Nothing was sent to anybody.</p></main>", "text/html; charset=utf-8")
                return self.give(404, b"")

            def job_site(self, name):
                """Where a practice customer signs in, to see that each browser keeps its own."""
                who = dict(x.strip().split("=", 1) for x in (self.headers.get("Cookie") or "").split(";") if "=" in x).get("who", "")
                practice.seen.append((name, who))
                what = {"network": "Practice network", "board": "Practice job board", "mail": "Practice mail"}[name]
                page = (f"<h1>Signed in</h1><p class=note>You are signed in to the {what} as <b id=who>{who}</b>. Close this window: next time you are still signed in.</p><form method=post><input type=hidden name=email value=''><button class=go>Sign out</button></form>"
                        if who else f"<h1>Sign in</h1><p class=note>The {what} does not exist: it is for practice. Any address that ends in @example.com works.</p><form method=post><label class=field><span class=name>Email</span><input name=email type=email required></label>"
                        "<label class=field><span class=name>Password</span><input name=password type=password></label><button class=go>Sign in</button></form>")
                self.give(200, f"<!doctype html><html lang=en><meta charset=utf-8><title>{f'Inbox (2) - {who} - ' if who and name == 'mail' else ''}{what}</title><link rel=stylesheet href=/look.css><main>{page}</main>".encode(), "text/html; charset=utf-8")
        practice.files.setdefault("look.css", b"")
        return Pages


# ------------------------------------------------------------------ the window's server -------
class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"                        # Linux and Mac keep the door of a window that was closed shut for a minute. On Windows this word would let two programs stand at one door
    request_queue_size = 128                                     # with the usual 5, several browsers that begin at once are turned away

    def server_bind(self):
        """Not the one of HTTPServer: it asks for the name that belongs to our own address, and where the network does not answer the window would wait for that."""
        socketserver.TCPServer.server_bind(self)

    def handle_error(self, *_):
        """A page that closed in the middle of an answer. A name may stand in the address: nothing is written down."""


class Quiet(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 120

    def log_message(self, *_):
        pass

    def version_string(self):
        return "ApplyJet"

    def body(self, most=4_000_000):
        size = int(self.headers.get("Content-Length") or 0)
        if not 0 <= size <= most:
            self.close_connection = True
            raise Busy("Too long.")
        return self.rfile.read(size)

    def give(self, status, data, kind="application/json", more=None):
        self.send_response(status)
        for k, v in {"Content-Type": kind, "Content-Length": str(len(data)), "Cache-Control": "no-store", **(more or {})}.items():
            self.send_header(k, v)
        if self.close_connection:                                # say so, or the other side asks again on a line that is gone
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)


def same_door(kept, handler):
    """The app has the same address at every start: Chrome remembers what somebody allowed this address, as the microphone for voice control. Where another program has it just now, a new one."""
    try:
        last = int(kept.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        last = 0
    for port in dict.fromkeys((last if 1024 < last < 65536 else 0, 0)):
        try:
            server = Server(("127.0.0.1", port), handler)
        except OSError:
            continue
        with contextlib.suppress(OSError):
            kept.write_text(str(server.server_address[1]), encoding="utf-8")
        return server
    raise Busy("ApplyJet could not open its window on this computer. Start it again.")


class Desk:
    def __init__(self, computer, practice=False):
        self.computer, self.home = computer, computer.home / "practice" if practice else computer.home
        computer.practice, self.sign = bool(practice), self.home / "window.on"
        self.shelf, self.browsers, self.listeners, self.lock = Shelf(self.home), {}, set(), threading.Lock()
        self.key, self.codes = secrets.token_urlsafe(32), set()
        self.practice = Practice(self.say) if practice else None
        self.files = {"/" + p.name: p.read_bytes() for p in PAGE.iterdir() if p.is_file()}     # all of it now: an update may take the folder away
        self.asking = threading.Lock()                           # one conversation with the AI at a time
        self.people, self.asked, self.trouble, self.renewing = [], 0, None, False
        self.at = ""                                             # the page of the app that the window before this one showed
        self.roster, self.listed, self.over = [], 0, threading.Event()
        self.up_till = 0                                         # until when the computer stays awake for a form
        self.shown = None                                        # the app's own Chrome
        self.papers = {}                                         # (customer, role) -> what the AI may answer from. In memory only
        self.wishes, self.hears = wishes.Wishes(computer), None  # what somebody says to the app (wishes.py), here and on the website
        self.pilots = pilot.Pilot(computer, self.asking)         # a page of a form that our filler does not know
        self.panel = needs.MadeUp(self.say, computer.version()) if practice else needs.Panel(computer, self.say, self.asking, lambda: brand(find_chrome()))     # "This computer"
        self.mails = mails.Mails(self, short)                    # who is signed in to Gmail
        self.server = same_door(self.home / "window.port", self.handler())
        self.host = f"127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        threading.Thread(target=self.panel.watch, args=(self.over,), daemon=True).start()
        threading.Thread(target=self.pulse, daemon=True).start()
        if not practice:
            threading.Thread(target=self.watch, daemon=True).start()
            self.hears = wishes.Listener(self.wishes, wishes.window_hears(self.home, computer))

    # ---- what the window hears
    def say(self, message):
        with self.lock:
            for q in self.listeners:
                q.put(message)

    def changed(self):
        self.say({"t": "state"})

    def watch(self):
        """Once a minute: was a role approved, or is one gone? The window hears of it when there is something, and begins the form (window.js)."""
        def seen():
            return self.trouble, [(p["id"], p["roles"], p.get("next")) for p in self.people]
        while not self.over.wait(SOON):
            before = seen()
            with contextlib.suppress(Exception):                 # whatever it is: the next look comes in a minute
                self.look()
                if before != seen():
                    self.changed()

    def pulse(self):
        """The program that runs all day works beside this one: what it does goes to the window as soon as it changes, and that it brought a new version in."""
        before, newer = None, self.newer()
        while not self.over.wait(1.5):
            if self.newer() != newer:
                newer = not newer
                self.changed()
            now = self.day()
            if now != before:
                before = now
                self.say({"t": "day", "day": now})

    def day(self):
        """What the program that runs all day does at this moment (pc.py writes it down once a minute at least), and whether it runs at all."""
        if self.practice:
            return None
        home, now = self.computer.home, {}
        with contextlib.suppress(OSError, ValueError, KeyError, TypeError, AttributeError):
            now = json.loads(pc.read(home / "now.json"))
            if time.time() - pc.dt.datetime.fromisoformat(now["at"].replace("Z", "+00:00")).timestamp() > 150:
                now = {}
        state = "paused" if (home / "paused").exists() else now.get("state") or "off"
        return {**{k: v for k, v in now.items() if k != "at"}, "state": state}

    def work_day(self, what):
        """Start and Pause of the app. Start also wakes a program that waits for its next look, and begins one that does not run."""
        if self.practice:                                        # this program would pause the work for the real customers
            raise Busy("That is for real customers.")
        home = self.computer.home
        if what == "wake":                                       # something was ordered: no waiting for the next look
            (home / "wake").touch()
        elif what == "pause":
            (home / "paused").touch()
        elif what == "start":
            pc.drop(home / "paused")
            (home / "wake").touch()
            if self.day()["state"] == "off":
                pc.drop(home / "stopped")
                pc.launch("run")
        else:
            raise Busy("Nothing here has this name.")

    def as_person(self, d):
        """What the app asks of GradHarbour, in the name of the person of this computer. What it may ask is decided there (server/app-person.mjs)."""
        said = self.computer.call(self.word(d.get("method"), ("GET", "POST", "PUT", "PATCH", "DELETE")), "/api/agent/as/" + self.path_of(d.get("path")), d.get("body"))
        if self.hears and isinstance(said, dict) and said.get("wishes"):               # the look of every five seconds (app/pulse) says how many wait on the website
            self.hears.wake()
        return said

    @staticmethod
    def path_of(path):
        if not isinstance(path, str) or not re.fullmatch(r"[\w-][\w./%-]*(\?[\w=&%.,:+~*()!'-]*)?", path) or ".." in urllib.parse.unquote(path):
            raise Busy("This page is not on the list.")
        return path

    @staticmethod
    def word(one, words):
        return one if one in words else Desk.miss("order")

    def most(self):
        """How many forms may stand open at once. One takes about 60 MB, a customer's browser 200, and this computer has other work too."""
        free = screen.free()
        return int(os.environ.get("GRADHARBOUR_MOST") or (4 if free is None else 2 if free < 900 else 3 if free < 2000 else 5 if free < 4000 else 8))

    def place(self, who, how):
        """Where the windows stand (screen.py). beside: the app goes to the left, and where the form goes comes back. front: the form that is in sight comes to the front. quiet: what is
        out of sight has no button in the taskbar. whole: the app has the screen again."""
        own, at_work = self.shown and self.shown.pid, self.browser(who, "work").child if who else None
        if how == "beside":
            return {"box": screen.beside(own) if own else None}
        if how == "whole" and own:
            screen.whole(own)
        elif how in ("front", "quiet") and at_work:
            getattr(screen, how)(at_work.pid)
        return {"ok": True}

    def page(self, url):
        """An address that a person opens: a job page, a LinkedIn profile, a log-in. Only the web, and never one that carries a name and a password."""
        part = urllib.parse.urlsplit(url if isinstance(url, str) and len(url) < 3000 else "")
        if part.scheme != "https" and not (self.practice and part.scheme == "http" and (part.hostname or "").endswith(".localhost")) or not part.hostname or "@" in part.netloc:
            raise Busy("This address can not be opened.")
        return url

    def look(self, now=False):
        """Who the customers are: the made-up ones, or everybody on GradHarbour's list."""
        if self.practice:
            self.people = [{"id": p["id"], "name": p["name"], "email": p["email"], "roles": self.practice.roles(p["id"])} for p in self.practice.people]
        elif self.computer.waits():
            self.trouble = WAITS
        elif now or time.monotonic() - self.asked > SOON * 0.9 or not self.asked:
            self.asked = time.monotonic()
            try:
                if not self.listed or time.monotonic() - self.listed > (30 if now else 300):      # who the customers are changes seldom, what is approved often
                    self.roster, self.listed = self.computer.ask("GET", "/api/agent/roster")["people"], time.monotonic()
                got = self.roster
                said = self.roles()
                ready, first = {p["id"]: p["roles"] for p in said["people"]}, {p["id"]: p for p in said.get("next") or []}
                reads = {}                                       # adverts that no program could read: the window opens their pages
                for one in said.get("reads") or []:
                    reads.setdefault(one["person"], []).append({k: one.get(k) for k in ("id", "company", "role", "url")})
                self.people = [{"id": p["candidateId"], "name": p.get("name") or p["email"], "email": p.get("applicationEmail") or p["email"], "roles": ready.get(p["candidateId"], []), "reads": reads.get(p["candidateId"], []), "next": first.get(p["candidateId"]), "gpt": p.get("gpt") is True, "ai": p.get("ai") is True} for p in got]
                self.trouble = None
                self.shelf.sweep({short(p["id"]) for p in self.people})
            except (pc.Away, pc.Gone) as e:                      # the browsers open all the same, for whoever was on the list a moment ago
                self.trouble = str(e) or "This computer is not on GradHarbour's list any more."
        return self.people

    def roles(self):
        """The real roles that are ready, while an owner has the window switched on for them, and what comes first for everybody else (server/window-link.mjs)."""
        with contextlib.suppress(Busy):                          # an older GradHarbour does not know the question
            return self.computer.call("GET", "/api/agent/window")
        return {"people": []}

    def line(self):
        """The one address beside its own that the window may open: our server passes a live look on where no direct line works (look.js)."""
        kind, _, host = str(self.computer.state.get("url") or "").partition("://")
        host = host.split("/")[0]
        return f" {'wss' if kind == 'https' else 'ws'}://{host}" if re.fullmatch(r"[\w.-]+(:\d+)?", host) else ""

    def link(self, d):
        """What the window tells Operations, and what comes back. A practice form always says that it is one."""
        self.up_till = time.monotonic() + 90 if d.get("awake") is True else 0          # the window calls at least every 30 seconds
        if not self.computer.state.get("name"):
            return {"on": None, "why": ""}                       # practice on a computer that is not connected: nobody has to be told
        forms = [{**one, "practice": bool(self.practice)} for one in d.get("forms") or [] if isinstance(one, dict)]
        try:
            return {"on": True, "why": "", **self.computer.call("POST", "/api/agent/window/forms", {"forms": forms, "looks": d.get("looks") or []})}
        except (Busy, pc.Away) as e:
            return {"on": False, "why": str(e)}

    def state(self, now=False):
        kept, most = self.shelf.read(), self.most()
        people = [{**p, "open": {use: self.browser(p["id"], use).now() is not None for use in USES}, "sites": kept.get(short(p["id"]), {}).get("sites", {}), "mail": self.mails.told(p["id"], kept),
                   "kept": any(self.shelf.where(short(p["id"]), use).is_dir() for use in USES)} for p in self.look(now)]
        return {"practice": bool(self.practice), "people": people, "mailing": bool(self.mails.now or self.mails.line), "sites": self.practice.sites() if self.practice else SITES, "slots": min(SLOTS, most), "most": most, "aside": screen.aside(), "trouble": self.trouble,
                "chrome": bool(find_chrome()), "newer": self.newer(), "mind": self.mind(), "day": self.day(), "computer": self.panel.last, "name": self.computer.state.get("name"), "url": (self.computer.state.get("url") or "").rstrip("/")}

    def mind(self):
        d = self.computer.choice.now()
        return {**d, "label": minds.MINDS[d["kind"]]["label"], "kinds": [{"kind": k, "label": v["label"], "maker": v["maker"], "needs": v["key"], "keys": v.get("keys"), "customers": v["customers"]} for k, v in minds.MINDS.items()]}

    def minds(self, d):
        """The choice of the AI. The key is put in by a person, goes to the maker of that AI alone, and is never told again."""
        kind, port, choice = d.get("kind"), d.get("port"), self.computer.choice
        if kind not in minds.MINDS or port is not None and not (type(port) is int and 0 < port < 65536):
            raise Busy("Choose one of the list.")
        what, needs, label = d.get("what"), minds.MINDS[kind]["key"], minds.MINDS[kind]["label"]
        try:
            if what == "forget":
                choice.keep(kind, None)
            elif what == "look":                                 # what it offers. With a new key: only a key that works is kept
                key = re.sub(r"\s", "", str(d.get("key") or ""))
                if kind == "claude":
                    return {"models": [], "known": True}
                if needs and not (key or choice.key(kind)):
                    return {"models": [], "known": False}
                if len(key) > 400 or not key.isascii():
                    raise Busy("This is not a key.")
                names, at = minds.models(kind, key or choice.key(kind), port)
                if needs and key:
                    choice.keep(kind, key)
                return {"models": names, "known": True, "port": at}
            elif what == "try":                                  # the exam. Who passes it is used from now on
                model = str(d.get("model") or "")[:200]
                if kind != "claude" and not model:
                    raise Busy("Choose a model.")
                with self.asking:
                    self.computer.trying = {"kind": kind, "model": model, **({"port": port} if port else {})}
                    try:
                        said = minds.exam(self.computer.proven)
                    finally:
                        self.computer.trying = None
                if said["passed"]:
                    choice.use(kind, model, port, said["right"])
                    self.changed()
                return said
            else:
                raise Busy("Nothing here has this name.")
        except (pc.Trouble, pc.Failed) as e:
            raise Busy(f"{label}: {e}.".replace("..", ".")) from None
        self.changed()
        return {"ok": True}

    def opened(self):
        """The page is there and asks for the first time: whoever pasted the line sees the app now (pc.opens), and so does the window in Operations."""
        if not (self.over.is_set() or self.sign.exists()):       # over: a page may ask once more while everything closes
            log(self.home, "the app is there")
            with contextlib.suppress(OSError):
                self.sign.touch()
            if not self.practice and needs.read(self.computer.home)["welcome"]:
                if self.shown:                                   # in front of the terminal that the line was pasted into
                    screen.whole(self.shown.pid)
                threading.Thread(target=needs.tell, args=(self.computer.home, "window"), daemon=True).start()

    def this_computer(self, d):
        """What its buttons do (needs.py). The newest program comes in here, because it is this window that starts again with it."""
        try:
            if d.get("what") != "update" or self.practice:
                return self.panel.do(d)
            if self.computer.call("GET", "/api/agent/me")["app"]["version"] == pc.installed(self.computer.home):
                return {"newer": self.newer()}
            if not self.computer.update():
                raise Busy("The update did not work. The program stays as it is, and tries it again by itself.")
        except (pc.Trouble, pc.Failed, pc.Gone) as e:
            raise Busy(f"{e or 'GradHarbour does not know this computer any more'}.".replace("..", ".")) from None
        (self.computer.home / "wake").touch()                    # the program that runs all day begins anew with it as well
        self.changed()
        return {"newer": True}

    def newer(self):
        """The program that runs all day brought a new version in (pc.py). This window still is the one before."""
        with contextlib.suppress(OSError):
            return pc.CODE.parent == self.computer.home / "app" and (self.computer.home / "app" / "current.txt").read_text(encoding="utf-8").strip() != pc.CODE.name
        return False

    def writing(self, who):
        """What the AI writes by for this customer: the CV template that counts, how it is written, and the prompts. A made-up customer has what everybody has, and
        without a connection the texts of this program are shown. Nothing here changes any of it: this computer's key has no right to."""
        self.person(who)
        try:
            return self.computer.call("GET", "/api/agent/window/writing" + ("" if self.practice else "?person=" + urllib.parse.quote(who, safe="")))
        except (Busy, pc.Away) as e:
            if not self.practice:
                raise Busy(str(e)) from None
        texts = pathlib.Path(__file__).parent / "rules" / "writer"
        return {"template": {"name": "GradHarbour", "mine": False, "style": ""}, "prompts": [{"id": k, "label": v, "text": (texts / f"{k}.md").read_text(encoding="utf-8").strip(), "number": 0} for k, v in PROMPTS.items()]}

    def operations(self, place):
        """Opens a page of Operations in the browser of whoever sits here, where they are logged in with their own name and rights. The app knows the places (staff-app.js)."""
        if not isinstance(place, str) or not re.fullmatch(r"([a-z][\w-]*(\?[\w=&%.-]*)?)?", place):
            raise Busy("This page is not on the list.")
        if not self.computer.state.get("url"):
            raise Busy("This computer is not connected to GradHarbour. Add it in Operations, Team, Computers.")
        if not webbrowser.open(self.computer.state["url"].rstrip("/") + "/staff" + ("#" + place if place else "")):
            raise Busy("No browser opened. Open Operations by hand.")

    def person(self, who):
        return next((p for p in self.people or self.look() if p["id"] == who), None) or self.miss()

    def part(self, who, role):
        return next((r for r in self.person(who)["roles"] if r["id"] == role), None) or self.miss("role")

    @staticmethod
    def miss(what="customer"):
        raise Busy(f"This {what} is not on the list any more.")

    def browser(self, who, use):
        p = self.person(who)
        with self.lock:
            if (who, use) not in self.browsers:
                self.browsers[who, use] = Chrome(self.shelf.where(short(who), use), p["name"], lambda text: self.say({"t": "cdp", "p": who, "m": text}), self.changed)
            return self.browsers[who, use]

    def site(self, key):
        return next((s for s in (self.practice.sites() if self.practice else SITES) if s["key"] == key), None)

    # ---- what the window may ask
    def do(self, what, d):
        who = str(d.get("person") or "")
        box = d.get("box") if isinstance(d.get("box"), list) and len(d["box"]) == 4 and all(isinstance(x, int) and -20000 < x < 20000 for x in d["box"]) else [460, 0, 1100, 900]
        if what == "refresh":
            return self.state(True)
        if what == "as":
            return self.as_person(d)
        if what == "hand":                                       # in the customer's own browser: a site of the list, or a page that somebody pressed
            site = self.site(d.get("site"))
            one, gmail = self.browser(who, "hand"), bool(site) and site["key"] == mails.SITE
            self.mails.leave(who)
            if gmail:
                self.mails.asked[who] = time.monotonic()
            one.hand(site["url"] if site else self.page(d.get("url")), box, alone=gmail)
        elif what == "mails":                                    # who is signed in to Gmail: looks at everybody's, out of sight
            self.mails.all()
            self.changed()
        elif what == "open":                                     # in the browser of whoever sits here
            webbrowser.open(self.page(d.get("url")))
        elif what == "work":
            self.browser(who, "work").work()
        elif what == "cdp":
            for message in d.get("messages") or []:
                self.browser(who, "work").tell(message)
        elif what == "place":
            return self.place(who, d.get("how"))
        elif what == "day":
            self.work_day(d.get("what"))
            return {"day": self.day()}
        elif what == "shut":
            if not self.browser(who, self.word(d.get("use"), USES)).shut(hard=d["use"] == "work"):
                raise Busy("Something in that window asks a question. Close it there.")
            self.changed()
        elif what == "signed":
            if not self.site(d.get("site")):
                raise Busy("This site is not on the list.")
            self.person(who)
            self.shelf.signed(short(who), d["site"], d.get("yes") is True)
            self.changed()
        elif what == "forget":
            if not all([self.browser(who, use).shut(hard=True) for use in USES]) or not self.shelf.forget(short(who), PATIENCE):
                raise Busy("Some files are still in use. Close the window of this customer and try again.")
            self.changed()
        elif what == "renew":                                    # the same page of the app stands there again afterwards
            if self.newer():
                with contextlib.suppress(OSError):
                    (self.home / "window.at").write_text(place_of(d.get("at")), encoding="utf-8")
                self.renewing = True
        elif what == "practice":                                 # made-up customers and employers, in a window of its own. If that is open already, it shows itself
            pc.launch("window", "--practice")
        elif what == "answers":
            return self.answers(who, d)
        elif what == "pilot":
            return self.pilot(who, d)
        elif what == "send":
            return self.send(who, str(d.get("role") or ""))
        elif what == "advert":
            return self.advert(who, d)
        elif what == "wish":
            return self.wish(d)
        elif what == "whole":                                    # "computer, open Word": the voice program for all windows of this computer
            return whole.ask(d)
        elif what == "writing":
            return self.writing(who)
        elif what == "operations":
            self.operations(d.get("place"))
        elif what == "minds":
            return self.minds(d)
        elif what == "computer":
            return self.this_computer(d)
        elif what == "link":
            return self.link(d)
        elif what in DOORS:
            return self.door(what, who, d)
        else:
            raise Busy("Nothing here has this name.")
        return {"ok": True}

    def door(self, what, who, d):
        """The way into a form behind a log-in (window/enter.js): the account of a career page, what became of it, and the code or link that the page emailed. GradHarbour
        decides whether there is one, for this role and this page. The answer goes to the window and nowhere else: nothing of it is kept, written down or shown here."""
        role, (path, word) = self.part(who, d.get("role"))["id"], DOORS[what]
        ask = {"url": str(d.get("url") or "")[:500], word: str(d.get(word) or "")[:40]}
        for rest in (3, 0):
            try:
                return self.practice.accounts.answer(what, who, ask) if self.practice else self.computer.call("POST", f"/api/agent/window/roles/{urllib.parse.quote(role, safe='')}/{path}", ask)
            except practice_accounts.No as e:
                raise Busy(str(e)) from None
            except pc.Away as e:                                 # GradHarbour, or the mailbox behind it, does not answer just now
                if what == "code":
                    return {"none": True, "why": str(e)}         # the window asks again in a few seconds
                if what == "said" or not rest:                   # told once only: the same refusal twice would be one too many
                    raise Busy(str(e)) from None
                time.sleep(rest)

    def wish(self, d):
        """Somebody says what shall become of a text, or a sentence that no button understands. The answer is always one of the wishes (wishes.py), never a fault. "ready" opens the
        conversation while the person still speaks."""
        who, role = str(d.get("customer") or ""), str(d.get("matchId") or "")
        about = [who] if who else [str(x.get("id")) for x in (d["world"].get("customers") or [] if isinstance(d.get("world"), dict) else []) if isinstance(x, dict)]
        gpt = bool(self.practice) or all(x in {p["id"] for p in self.people if p.get("gpt")} for x in about)

        def papers():
            if self.practice:
                p, one = next((p for p in self.practice.people if p["id"] == who), None), next((r for r in self.practice.roles(who) if r["id"] == role), {})
                if not p:
                    raise wishes.No("This customer is not on the list any more.")
                return {"name": p["name"], "facts": p["facts"], "role": one.get("role") or "", "company": one.get("company") or "", "advert": ""}
            try:
                return self.computer.call("GET", "/api/agent/wishes/papers?" + urllib.parse.urlencode({"customer": who, "role": role}))
            except Busy as e:
                raise wishes.No(str(e)) from None
        if d.get("what") == "ready":
            threading.Thread(target=self.wishes.ready, args=(who, gpt, papers, role), daemon=True).start()
            return {"state": "done"}
        return self.wishes.answer(d, gpt, papers)

    def role(self, who, role):
        """What goes into the form of one role: of a made-up customer from this program, of a real one from GradHarbour, which gives it only while an owner has it switched on. past: what
        the window takes out of a page before an AI reads it (pilot.py)."""
        if not self.practice:
            self.part(who, role)
            said = self.computer.call("POST", f"/api/agent/window/roles/{urllib.parse.quote(role, safe='')}/open", {})
            if said.get("whose") not in (None, {"customer": who, "role": role}):          # never the papers of one customer in the form of another
                raise Busy("GradHarbour sent the papers of somebody else. Nothing was filled in.", 424)     # a number of its own: the page always says this one (work.js)
            self.papers[who, role] = said.pop("facts")
            return {**said, "past": pilot.past(self.papers[who, role].get("facts"))}
        p = next(x for x in self.practice.people if x["id"] == who)
        soon = time.strftime("%Y-%m-%d", time.localtime(time.time() + 45 * pc.DAY))
        return {"profile": {**p["profile"], "startDate": soon}, "name": p["name"], "email": p["email"], "letter": p["letter"], "sends": p.get("sends") is True, "past": pilot.past(p["facts"]), "files": {kind: {"name": self.practice.file(who, kind)[0], "type": "application/pdf"} for kind in ("cv", "letter")}}

    def file(self, who, role, kind):
        if kind not in ("cv", "letter"):
            raise KeyError(kind)
        return self.practice.file(who, kind)[1] if self.practice else self.computer.call("GET", f"/api/agent/window/roles/{urllib.parse.quote(role, safe='')}/{kind}", raw=True)

    def answers(self, who, d):
        """The open questions of a form, answered from the facts by the AI and checked (form_answers.py). What no fact proves is left for a person."""
        role = self.part(who, d.get("role"))
        page = self.papers.get((who, role["id"]), {}) if not self.practice else {"facts": next(x for x in self.practice.people if x["id"] == who)["facts"]}
        ask = {"role": role["role"], "company": role["company"], "advert": page.get("advert") or "", "facts": page.get("facts") or "", "known": [*page.get("known", []), *(d.get("known") or [])], "questions": d.get("questions") or [], "rules": page.get("rules"), "gpt": self.may(who)}
        if not ask["facts"].strip():
            return {"answers": [], "why": "The facts of this customer are not confirmed yet."}
        with self.asking:
            try:
                return {"answers": self.computer.proven(ask)["answers"]}
            except (pc.Trouble, pc.Failed, pc.Away, pc.Gone, OSError) as e:
                return {"answers": [], "why": str(e)[:200] or "It is not ready on this computer."}

    def may(self, who):
        """Which AI besides Claude may read about this customer: "any" that is linked, True: ChatGPT, False: none. An owner says so in the app."""
        one = self.person(who)
        return "any" if one.get("ai") is True else one.get("gpt") is True

    def send(self, who, role):
        """May the window press Submit itself? GradHarbour says yes once for a role. Of a made-up customer nothing leaves this computer."""
        self.part(who, role)
        return {"press": True} if self.practice else self.computer.call("POST", f"/api/agent/window/roles/{urllib.parse.quote(role, safe='')}/send", {})

    def advert(self, who, d):
        """What stood on the page of an advert that no program could read, or why there was none. GradHarbour keeps it, and the next run writes the CV from it."""
        mine = self.person(who).get("reads") or []
        one = next((r for r in mine if r["id"] == d.get("role")), None) or self.miss("role")
        said = {"no": str(d["no"])[:200]} if d.get("no") else {"text": str(d.get("text") or "")}
        self.computer.call("POST", f"/api/agent/window/roles/{urllib.parse.quote(one['id'], safe='')}/advert", said)
        mine.remove(one)
        return {"ok": True}

    def pilot(self, who, d):
        """The next steps on a page of a form that our filler does not know, as the AI says them (pilot.py). The window checks each of them and does it (window/pilot.js)."""
        role = self.part(who, d.get("role"))["id"]
        return self.pilots.steps(f"{who}/{role}", bool(self.practice) or self.may(who), d)

    def handler(desk):
        class Window(Quiet):
            def mine(self):
                """Only our own window: the right address (no other name that leads here), and the key that it was given at the start."""
                kept = dict(x.strip().split("=", 1) for x in (self.headers.get("Cookie") or "").split(";") if "=" in x).get("desk", "")
                return self.headers.get("Host") == desk.host and secrets.compare_digest(kept.encode(), desk.key.encode())

            def do_GET(self):
                url = urllib.parse.urlsplit(self.path)
                asked = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
                if url.path == "/start" and self.headers.get("Host") == desk.host and asked.get("code") in desk.codes:
                    desk.codes.discard(asked["code"])            # it opens the window once
                    log(desk.home, "the browser asks for the app")
                    return self.give(303, b"", more={"Location": "/", "Set-Cookie": f"desk={desk.key}; HttpOnly; SameSite=Strict; Path=/"})
                if not self.mine():
                    return self.give(403, b"Open this window with: gradharbour open", "text/plain")
                try:
                    if url.path == "/state":
                        said = desk.state()
                        desk.opened()
                        return self.say(said)
                    if url.path == "/as":                        # a file of GradHarbour, such as a CV
                        return self.give(200, desk.computer.call("GET", "/api/agent/as/" + desk.path_of(asked.get("path")), raw=True), "application/octet-stream")
                    if url.path == "/role":
                        return self.say(desk.role(asked["person"], asked["role"]))
                    if url.path == "/file":
                        return self.give(200, desk.file(asked["person"], asked["role"], asked["kind"]), "application/octet-stream")
                    if url.path == "/events":
                        return self.events()
                except (Busy, pc.Away) as e:
                    return self.say({"error": str(e)}, getattr(e, "status", 503))
                except (KeyError, StopIteration):
                    return self.say({"error": "Not found."}, 404)
                name = "/index.html" if url.path == "/" else url.path
                if name not in desk.files or name.endswith(".json"):
                    return self.give(404, b"")
                kind = "text/javascript" if name.endswith((".js", ".mjs")) else mimetypes.guess_type(name)[0] or "text/plain"
                return self.give(200, desk.files[name], kind + "; charset=utf-8", {
                    "Content-Security-Policy": "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'" + desk.line() + "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
                    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})

            def do_POST(self):
                if not self.mine() or self.headers.get("Origin") != "http://" + desk.host:
                    self.close_connection = True                 # what it sent is not read, so nothing may follow on this line
                    return self.give(403, b"")
                try:
                    d = json.loads(self.body())
                    return self.say(desk.do(self.path[1:], d if isinstance(d, dict) else {}))
                except (Busy, pc.Away) as e:
                    return self.say({"error": str(e), **({"code": e.code} if getattr(e, "code", None) else {})}, getattr(e, "status", 503))
                except (OSError, ValueError, StopIteration):
                    return self.say({"error": "That did not work. Try again."}, 409)

            def say(self, data, status=200):
                self.give(status, json.dumps(data, ensure_ascii=False).encode())

            def events(self):
                """One line of JSON after another for as long as the window is open."""
                q = queue.Queue()
                self.close_connection = True
                self.send_response(200)
                for k, v in (("Content-Type", "application/x-ndjson"), ("Cache-Control", "no-store"), ("Connection", "close")):
                    self.send_header(k, v)
                self.end_headers()
                with desk.lock:                                  # one window at a time: an older one hears that it is over
                    for old in desk.listeners:
                        old.put({"t": "moved"})
                    desk.listeners.add(q)
                try:
                    while True:
                        try:
                            message = q.get(timeout=15)
                        except queue.Empty:
                            message = {"t": "beat"}
                        self.wfile.write(json.dumps(message, ensure_ascii=False).encode() + b"\n")
                        self.wfile.flush()
                except OSError:
                    pass
                finally:
                    with desk.lock:
                        desk.listeners.discard(q)
        return Window

    # ---- from the start to the end
    def address(self):
        code = secrets.token_urlsafe(24)
        self.codes.add(code)
        at, self.at = self.at, ""
        return f"http://{self.host}/start?code={code}{at}"

    def window(self):
        """The app itself: a Chrome without tabs, in a folder of its own, as large as the screen."""
        found = find_chrome()
        if not found:
            raise Busy(NO_CHROME)
        log(self.home, f"the browser starts: {found}")
        folder = self.home / ("window-edge" if brand(found) == "Microsoft Edge" else "window")
        words = [f"--app={self.address()}", f"--user-data-dir={folder}", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--start-maximized",
                 *[f"{flag},WebRtcHideLocalIpsWithMdns" if flag.startswith("--disable-features") else flag for flag in LIGHT if flag not in ("--no-startup-window", "--disable-component-update")],     # the last one: a phone in the same Wi-Fi finds this window (look.js)
                 *(["--headless=new"] if os.environ.get("GRADHARBOUR_HEADLESS") else []), *(["--no-sandbox"] if sys.platform == "linux" and os.environ.get("CI") else [])]
        return subprocess.Popen(started(found, words), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def close(self, all_=False):
        """The browsers at work close. One that is open by hand stays, because somebody may be in the middle of something, unless all of it has to go."""
        self.over.set()
        self.wishes.close()
        self.pilots.close()
        if self.hears:
            pc.drop(self.home / wishes.HEARS)                    # from now on the program that runs all day hears the wishes of the website
        self.panel.close()
        pc.drop(self.sign)
        ends = [threading.Thread(target=one.shut, kwargs={"hard": True}) for one in list(self.browsers.values()) if all_ or one.mode == "work"]
        for one in ends:
            one.start()
        for one in ends:
            one.join()
        self.server.shutdown()


def place_of(text):
    """A page of the app as its address names it, such as #c/<customer>/cv. Anything else is none."""
    return text if isinstance(text, str) and re.fullmatch(r"#[\w/&=%.?:-]{1,200}", text) else ""


def stay(desk, going, turn):
    """As long as the window is open. While a form is under way the computer does not fall asleep: somebody may answer it from a phone."""
    while going():
        if time.monotonic() < desk.up_till:
            with pc.awake():
                while going() and time.monotonic() < desk.up_till:
                    turn()
        else:
            turn()


def main(practice=False, show=True):
    """Runs until the window is closed. show: False for a test, which opens the page itself and says "more" for another address."""
    computer = Here()
    folder = computer.home / "practice" if practice else computer.home
    again, over = folder / "window.show", folder / "window.end"
    with pc.lock(folder / "window.lock") as mine:
        if not mine:                                             # it is open already, and shows itself
            again.touch()
            return 0
        for path in (again, over, folder / "window.on"):
            pc.drop(path)
        log(folder, f"version {computer.version()} starts")
        desk, shown = Desk(computer, practice), None
        with contextlib.suppress(OSError, ValueError):
            desk.at = place_of((folder / "window.at").read_text(encoding="utf-8"))
        pc.drop(folder / "window.at")
        try:
            if show:
                shown = desk.shown = desk.window()

                def turn():
                    if again.exists():
                        pc.drop(again)
                        desk.window()
                    time.sleep(0.5)
                stay(desk, lambda: shown.poll() is None and not over.exists() and not desk.renewing, turn)
            else:
                print(json.dumps({"url": desk.address()}), flush=True)
                while sys.stdin.readline():
                    print(json.dumps({"url": desk.address()}), flush=True)
        except Exception as e:
            log(folder, f"it can not open: {e if isinstance(e, Busy) else pc.fault(e)}")
            raise
        finally:
            if shown:
                log(folder, "closed" if desk.sign.exists() else f"the browser ended before the app was there (code {shown.poll()})")
            desk.close(over.exists())
            if shown and shown.poll() is None:                   # our own window goes too: its folder is free before anybody else goes on
                shown.terminate()
                shown.wait(20)
            pc.drop(over)
    if desk.renewing:                                            # the same window again, from the new version. Browsers that are open by hand stay open
        pc.launch("window", *(["--practice"] if practice else []))
    return 0


def is_open(home):
    """Is the window for the real customers open on this computer?"""
    path = home / "window.lock"
    if not path.exists():
        return False
    with pc.lock(path) as free:
        return not free


def end(home):
    """Closes a window that is open with all its browsers, before everything is taken off this computer."""
    for folder in (home, home / "practice"):
        if (folder / "window.lock").exists():
            with pc.lock(folder / "window.lock") as free:
                pass
            if not free:
                (folder / "window.end").touch()
                with pc.lock(folder / "window.lock", 40):
                    pc.drop(folder / "window.end")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="The ApplyJet window")
    ap.add_argument("--practice", action="store_true")
    ap.add_argument("--no-window", action="store_true", help="for a test: prints the address and goes on until its input ends")
    a = ap.parse_args()
    sys.exit(main(a.practice, not a.no_window))
