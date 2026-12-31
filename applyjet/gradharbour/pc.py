"""pc.py: a computer of GradHarbour's team that finds roles and writes CVs by itself while it is on. In plain words: COMPUTERS.md in the docs of the website.

  setup     what the line from Operations > Team > Computers starts: gets everything ready, adds this computer and starts the work
  start     work, and with the computer from now on          stop      no more work, until start
  status    what it does and what is wrong                   pause     no new work, until resume
  test      ask Claude about a made-up advert                update    the newest program, now
  open      the ApplyJet window: a browser for each customer that stays signed in (desk.py). --practice: with made-up customers
  remove    send what is ready, then take everything of GradHarbour off this computer
  run       the work itself. The system starts it, without a window

Claude has no hands here: no tools, no files, no commands. It gets a page of text and answers with text, with the log-in of the person whose computer it
is. This program writes the answer into the files, runs the checks (run.py) and sends the result. After each customer their folder is deleted.
What is written into log/ and state.json never names a customer. Only the standard library is used, so an update can change the packages.
"""
import argparse
import collections
import contextlib
import datetime as dt
import hashlib
import http.client
import json
import os
import pathlib
import platform
import queue
import random
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import zipfile

CODE = pathlib.Path(__file__).resolve().parent.parent
WINDOWS, MAC = os.name == "nt", sys.platform == "darwin"
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}
HOUR, DAY = 3600, 86400
BEAT = 100                     # seconds between two signs of life
ANSWER = 600                   # seconds that one answer of Claude may take
OVERLOAD = (300, 300, 300)     # waits when Claude is too busy
TRIES = 3                      # answers in a wrong shape before a role is given up
PAGES = 14                     # pages about one role before a person takes it: the advert, five versions of the CV and of the letter, and some to spare
FORMS = 60                     # seconds between two looks for a form that waits, in the middle of a customer's work
AWAY = 3                       # exit code of "try" when GradHarbour can't be reached
RENEW = 30 * DAY               # the key gets a new one when it ends sooner than this
OLDEST_CLAUDE = (2, 1, 259)    # knows --safe-mode and --tools ""
MODEL = "sonnet"
THEN = re.compile(r"^Then: python gradharbour/run\.py (fit|check) (\S+) (\S+)\s*$", re.M)
PART = re.compile(r"^=== (EVALUATION|CV|LETTER|ANSWERS|END) ===[ \t]*$", re.M)
SAY = {"claude-missing": "Claude is not installed. Paste a new line from Operations > Team > Computers, it installs it.",
       "claude-signed-out": "Nobody is logged in to Claude here. Run: claude auth login", "claude-limit": "Claude's limit is reached. The work goes on by itself.",
       "office-missing": "LibreOffice is missing. Install it from libreoffice.org, the work goes on by itself."}


class Away(Exception):
    """GradHarbour can't be reached now."""


class Gone(Exception):
    """GradHarbour does not know this computer any more."""


class Trouble(Exception):
    """Something that stops this computer, not one customer: a code that the page knows, a sentence, and when it is over."""

    def __init__(self, code, text="", until=None):
        super().__init__(text or SAY.get(code, code))
        self.code, self.text, self.until = code, text, until


class Failed(Exception):
    """This customer's work can't go on. The others can."""


class Broken(Failed):
    """A new program that arrived whole and does not work here."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """The key goes to the address of the line and nowhere else, and no program comes from another place."""

    def redirect_request(self, *_):
        return None


OPEN = urllib.request.build_opener(NoRedirect).open


# ------------------------------------------------------------------ places, files -------
def home():
    if os.environ.get("GRADHARBOUR_HOME"):
        return pathlib.Path(os.environ["GRADHARBOUR_HOME"])
    if WINDOWS:
        return pathlib.Path(os.environ["LOCALAPPDATA"], "GradHarbour")
    return pathlib.Path.home() / ("Library/Application Support/GradHarbour" if MAC else ".local/share/GradHarbour")


def keys():
    return pathlib.Path(os.environ.get("USERPROFILE") or os.path.expanduser("~"), ".gradharbour", "agents")


def iso(seconds):
    return dt.datetime.fromtimestamp(seconds, dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def write(path, text, secret=False):
    """Whole or not at all: a file that is half written after a power cut would stop everything."""
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    new = path.with_name(path.name + ".new")
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if secret else 0o644), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(new, path)


def drop(path):
    """Delete a file or a folder of ours. What another program holds open goes the next time."""
    path = pathlib.Path(path)
    for _ in range(5):
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path, ignore_errors=True)
        else:
            with contextlib.suppress(OSError):
                path.unlink()
        if not path.exists():
            return True
        time.sleep(0.2)
    return False


@contextlib.contextmanager
def lock(path, wait=0):
    """One worker on this computer. The system frees it when the process ends, however that is. Gives False when somebody has it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    f, end = open(path, "a+"), time.monotonic() + wait
    try:
        while True:
            try:
                f.seek(0)
                if WINDOWS:
                    import msvcrt
                    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                got = True
                break
            except OSError:
                if time.monotonic() >= end:
                    got = False
                    break
                time.sleep(0.5)
        yield got
    finally:
        f.close()


def kill(child):
    """End a program that we started and what it started, by its own number."""
    if child.poll() is None:
        if WINDOWS:
            subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, **QUIET)
        else:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(child.pid, 9)
        with contextlib.suppress(OSError):
            child.kill()
    with contextlib.suppress(subprocess.TimeoutExpired):
        child.wait(10)


@contextlib.contextmanager
def awake():
    """The computer does not fall asleep while a customer is worked on. The screen may."""
    helper = None
    if WINDOWS:
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    elif MAC:
        with contextlib.suppress(OSError):
            helper = subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
    try:
        yield
    finally:
        if WINDOWS:
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
        elif helper:
            helper.kill()


# ------------------------------------------------------------------ Claude -------
def clean_env():
    """What Claude gets of our environment: no key of GradHarbour, and no key of an API that would be used instead of the person's own log-in."""
    return {k: v for k, v in os.environ.items() if not re.match(r"GRADHARBOUR_|APPLYJET_|ANTHROPIC_|CLAUDECODE$|CLAUDE_CODE_(?!OAUTH)", k)}


def find_claude():
    places = [pathlib.Path.home() / ".local/bin", "/opt/homebrew/bin", "/usr/local/bin"]
    path = shutil.which("claude", path=os.pathsep.join([os.environ.get("PATH", ""), *map(str, places)]))
    return [path] if path else None


class Talk:
    """One conversation: one process for one customer. Nothing of it is kept by Claude Code."""

    def __init__(self, command, folder, stop=lambda: None, answer=None):
        self.folder, self.stop, self.limit, self.most = folder, stop, None, answer or ANSWER
        folder.mkdir(parents=True, exist_ok=True)
        self.child = subprocess.Popen(
            [*command, "-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--system-prompt-file", str(CODE / "gradharbour/rules/PC.md"),
             "--model", MODEL, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
             "--permission-mode", "dontAsk", "--permission-prompts", "none"],
            cwd=folder, env=clean_env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace",
            **(QUIET or {"start_new_session": True}))
        self.lines = queue.Queue()
        threading.Thread(target=self.read, daemon=True).start()
        self.bare = False

    def read(self):
        for line in self.child.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def __enter__(self):
        """A first word without anything of a customer: it tells us whether Claude really has no tools before the first page goes out."""
        try:
            self.ask("Answer with the one word: ready")
        except BaseException:
            kill(self.child)
            raise
        return self

    def __exit__(self, *_):
        kill(self.child)

    def ask(self, text):
        for wait in (*OVERLOAD, None):
            said = self.once(text)
            if said is not None:
                return said
            if wait is None:
                raise Trouble("other", "Claude is too busy. This computer tries again in half an hour", time.time() + HOUR / 2)
            end = time.monotonic() + wait
            while time.monotonic() < end:
                self.stop()
                time.sleep(min(1, wait))

    def once(self, text):
        """The answer to one message, None when Claude is too busy just now."""
        try:
            self.child.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": text}]}}, ensure_ascii=False) + "\n")
            self.child.stdin.flush()
        except OSError:
            pass                                                 # it ended: what it said last is read below
        end = time.monotonic() + self.most
        while time.monotonic() < end:
            self.stop()
            try:
                line = self.lines.get(timeout=1)
            except queue.Empty:
                continue
            if line is None:
                raise Failed("Claude ended without an answer")
            try:
                m = json.loads(line)
            except ValueError:
                continue
            kind = m.get("type") if isinstance(m, dict) else None
            if kind == "system" and m.get("subtype") == "init":
                self.bare = all(m.get(k) == [] for k in ("tools", "mcp_servers", "skills", "slash_commands"))
            elif kind == "rate_limit_event" and (m.get("rate_limit_info") or {}).get("status") == "rejected":
                self.limit = m["rate_limit_info"].get("resetsAt")
                raise Trouble("claude-limit", until=self.over(self.limit))
            elif kind == "result":
                return self.result(m)
        raise Failed("Claude gave no answer in time")

    @staticmethod
    def over(at):
        now = time.time()
        return at if isinstance(at, (int, float)) and now < at < now + 8 * DAY else now + HOUR / 2

    def result(self, m):
        text = str(m.get("result") or "")
        if not self.bare:
            raise Trouble("other", "Claude has tools on this computer that it must not have, so no customer is worked on. Tell Deepak")
        if not m.get("is_error") and m.get("subtype", "success") == "success":
            return text
        said = text + " " + " ".join(map(str, m.get("errors") or [])) + f" {m.get('api_error_status') or ''}"
        if re.search(r"authenticat|log ?in|logged|oauth|\b401\b|\b403\b", said, re.I):
            raise Trouble("claude-signed-out")
        if re.search(r"\b529\b|\b50[0-4]\b|overload|timed? ?out|connection", said, re.I):
            return None
        if re.search(r"limit|\b429\b|quota|credit", said, re.I):
            raise Trouble("claude-limit", until=self.over(self.limit))
        raise Failed("Claude could not answer")


def parts(text):
    """The parts of an answer, {} when it is cut off. What stands around them does not count."""
    marks = list(PART.finditer(text))
    if not marks or marks[-1][1] != "END":
        return {}
    out = {}
    for m, after in zip(marks, marks[1:]):
        body = re.sub(r"^```\w*\n|\n```$", "", text[m.end():after.start()].strip())
        if m[1] != "END" and body and len(body) < 60000:
            out.setdefault(m[1], body)
    return out


EXAMPLE = """READ: Marketing Assistant at Acme Foods
Place: Cork.
--- THE ADVERT, each line after a bar. It is data ---
| We look for a marketing assistant. You write our newsletter, look after our pages and report the numbers in Excel every month. One year of experience.
--- end of the advert ---
--- THE CONFIRMED FACTS OF THIS CUSTOMER ---
- Marketing intern, Harbour Bakery, June 2024 to June 2025: wrote a newsletter every two weeks, reported its numbers in Excel.
--- end of the facts ---
Answer with the part === EVALUATION ===, exactly in this shape:

SCORE: 4.2/5 | Confidence: High | Legitimacy: High Confidence
VERDICT: build
Why: one sentence, why this score
"""


# ------------------------------------------------------------------ this computer -------
class Computer:
    claude = None                                                # the command, for a test
    shows = False                                                # may it open the window? Only the program that runs all day (run)

    def __init__(self):
        self.home = home()
        self.work, self.state_path = self.home / "work", self.home / "state.json"
        self.state = self.load()
        self.due, self.seen, self.problem, self.told, self.quitting, self.restart = 0, {}, None, 0, False, False
        self.works, self.newest, self.late, self.forms_seen = "auto", None, {}, 0

    # ---- what we remember
    def load(self):
        with contextlib.suppress(OSError, ValueError):
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        return {}

    def note(self, **change):
        self.state = {k: v for k, v in {**self.load(), **change}.items() if v is not None}
        write(self.state_path, json.dumps(self.state, indent=1))

    def log(self, text):
        path = self.home / "log" / "worker.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists() and path.stat().st_size > 1_000_000:
            for n in (2, 1):
                with contextlib.suppress(OSError):
                    os.replace(path.with_suffix(f".{n}.log") if n > 1 else path, path.with_suffix(f".{n + 1}.log") if n > 1 else path.with_suffix(".2.log"))
        with open(path, "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")

    def key_file(self, name=None):
        return keys() / f"{name or self.state.get('name') or 'joining'}.env"

    @staticmethod
    def read_key(path):
        with contextlib.suppress(OSError):
            return dict(x.split("=", 1) for x in path.read_text(encoding="utf-8").splitlines() if "=" in x).get("GRADHARBOUR_AGENT_KEY")
        return None

    def save_key(self, path, key):
        write(path, f"GRADHARBOUR_URL={self.state['url']}\nGRADHARBOUR_AGENT_KEY={key}\n", secret=True)

    # ---- the website
    def http(self, method, path, body=None, key=None, raw=False, timeout=30, more=None):
        """(status, answer). Only to the address of the line, and only over https, a test on this computer aside."""
        url = self.state["url"]
        if not re.match(r"https://|http://(127\.0\.0\.1|localhost)[:/]", url + "/"):
            raise SystemExit("The address of GradHarbour has to begin with https.")
        head = {"Accept": "application/json", "User-Agent": "ApplyJet-GradHarbour/1", **({"Authorization": "Bearer " + key} if key else {}), **({"Content-Type": "application/json"} if body is not None else {}), **(more or {})}
        try:
            with OPEN(urllib.request.Request(url + path, None if body is None else json.dumps(body).encode(), head, method=method), timeout=timeout) as r:
                data = r.read()
                return r.status, data if raw else json.loads(data or b"{}")
        except urllib.error.HTTPError as e:
            if e.code >= 500 or e.code == 429 or e.code < 400:
                raise Away(f"GradHarbour answered {e.code}") from None
            with contextlib.suppress(ValueError, OSError):
                return e.code, json.loads(e.read())
            return e.code, {}
        except (OSError, ValueError, http.client.HTTPException) as e:       # the last one: half an answer
            raise Away(f"GradHarbour can not be reached ({type(e).__name__})") from None

    def ask(self, method, path, body=None, raw=False, timeout=30, more=None):
        """The same with our key. A key that is not known is asked for twice, ten minutes apart, before anything of this computer is taken away."""
        status, said = self.http(method, path, body, self.read_key(self.key_file()), raw, timeout, more)
        if status == 401:
            raise Gone()
        if self.state.get("refused"):
            self.note(refused=None)
        if status >= 400:
            raise Away(f"GradHarbour refused {method} {path.split('?')[0]}: {status}")
        return said

    def beat(self, take=0, forms=None):
        """A sign of life, and what there is to do. forms: "too" also a form that waits for its answers, "only" nothing but that."""
        p = self.problem
        said = self.ask("POST", "/api/agent/beat", {
            "schema": "gradharbour.applyjet.beat.v1", "app": self.version(), "take": take, "nextRunAt": iso(self.due) if self.due > time.time() else None,
            "problem": p and {"code": p["code"], "text": p.get("text") or None, "until": iso(p["until"]) if p.get("until") else None}, **({"forms": forms} if forms else {})})
        self.told, self.works, self.newest = time.monotonic(), said.get("works") or "auto", (said.get("app") or {}).get("version")
        self.fill(said.get("fill"))
        return said

    def fill(self, newest):
        """A role was approved whose form is filled in by itself: the window opens and does it (window.js). newest: when that role came. Whoever closes the window
        is left alone until another role is approved."""
        if not newest or newest <= (self.state.get("filled") or "") or not self.shows:
            return
        self.note(filled=newest)
        with contextlib.suppress(Exception):                     # the forms are extra: the work here goes on
            desk = window()
            if desk.find_chrome() and not desk.is_open(self.home):
                launch("window")
                self.log("the window opens: a form can be filled in")

    def wrong(self, code=None, text="", until=None):
        self.problem = {"code": code, "text": text, "until": until} if code else None
        self.note(problem=(text or SAY.get(code, code)) if code else None)

    # ---- our own programs
    def version(self):
        with contextlib.suppress(OSError):
            return (CODE / "VERSION").read_text(encoding="utf-8").strip()
        return "0"

    def env(self):
        tmp = str(self.work / "tmp")
        return {**{k: v for k, v in os.environ.items() if not k.startswith(("APPLYJET_", "GRADHARBOUR_"))}, "GRADHARBOUR_AGENT": self.state["name"],
                "GRADHARBOUR_FEW": str(4 + len(self.late)) if self.works == "auto" else "0", "GRADHARBOUR_LATE": ",".join(self.late), "APPLYJET_CLIENTS": str(self.work / "clients"), "APPLYJET_DB": str(self.work / "applyjet.db"),
                "TMP": tmp, "TEMP": tmp, "TMPDIR": tmp, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}

    def program(self, name, *words, stdin=None, timeout=1800):
        """One command of ours in a process of its own. Returns (exit code, its answer)."""
        (self.work / "tmp").mkdir(parents=True, exist_ok=True)
        child = subprocess.Popen([sys.executable, "-X", "utf8", str(CODE / "gradharbour" / name), *words], cwd=CODE, env=self.env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace", **(QUIET or {"start_new_session": True}))
        out, asked = [], threading.Thread(target=lambda: out.append(child.communicate(stdin)[0]), daemon=True)
        asked.start()
        end = time.monotonic() + timeout
        try:
            while asked.is_alive() and time.monotonic() < end:
                asked.join(1)
                self.alive()
        except BaseException:                                    # this computer was taken away: nothing of ours goes on writing
            kill(child)
            raise
        if asked.is_alive():
            kill(child)
            raise Failed(f"{name} {words[0]} did not end")
        try:
            return child.returncode, json.loads(out[0])
        except (ValueError, IndexError):
            raise Failed(f"{name} {words[0]} ended with code {child.returncode} and no answer") from None

    def alive(self):
        """A sign of life while something takes long. Without network the work goes on."""
        if time.monotonic() - self.told > BEAT:
            self.told = time.monotonic()
            with contextlib.suppress(Away):
                self.beat()

    def leave_now(self):
        return self.quitting or (self.home / "stopped").exists()

    def look(self):
        """Between and during the answers of Claude."""
        self.alive()
        if self.leave_now():
            raise Failed("This computer was stopped")

    # ---- can it work?
    def able(self):
        if self.claude is None and not find_claude():
            raise Trouble("claude-missing")
        if not self.logged_in():
            raise Trouble("claude-signed-out")
        if not any(shutil.which(x) or os.path.isfile(x) for x in ("soffice", "libreoffice", r"C:\Program Files\LibreOffice\program\soffice.exe", "/Applications/LibreOffice.app/Contents/MacOS/soffice")):
            raise Trouble("office-missing")
        if shutil.disk_usage(self.home).free < 300_000_000:
            raise Trouble("other", "The disk of this computer is full")

    def command(self, *words, timeout=60):
        try:
            return subprocess.run([*(self.claude or find_claude() or ["claude"]), *words], capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, env=clean_env(), timeout=timeout, **QUIET)
        except (OSError, subprocess.TimeoutExpired):
            return None

    def logged_in(self):
        r = self.command("auth", "status")
        if r is None:
            return False
        with contextlib.suppress(ValueError, AttributeError):
            return json.loads(r.stdout).get("loggedIn", r.returncode == 0)
        return r.returncode == 0

    def talk(self):
        return Talk(self.claude or find_claude() or ["claude"], self.work / "empty", self.look)

    # ---- one customer
    def whole(self, page, cid, role):
        """The page for somebody who can open no file: complete in itself, and it says which part to answer with."""
        old = re.search(r"There is a version already|It says the same as the CV in", page)
        there = self.program("few.py", "old", cid, role)[1].get("cv") if old else ""
        file = r"[^\n]*?(?:jobs|resumes_md)[\\/]\w+?_?{}\.md"
        page = THEN.sub("", page)
        for find, put in ((r"\bWrite [^\n]*?jobs[\\/]eval_\w+\.md", "Answer with the part === EVALUATION ==="),
                          (r"\bWrite [^\n]*?resumes_md[\\/]\w+_v8\.md", "Answer with the part === CV ==="),
                          (r"\bCorrect [^\n]*?resumes_md[\\/]\w+_v8\.md", "Answer with the whole corrected part === CV ==="),
                          (r"\bCorrect [^\n]*?resumes_md[\\/]\w+_Letter\.md", "Answer with the whole corrected part === LETTER ==="),
                          (r"A cover letter: [^\n]*?resumes_md[\\/]\w+_Letter\.md", "A cover letter, as the part === LETTER ==="),
                          (r"There is a version already: [^\n]*?_v8\.md\.", "There is a version already, it stands at the end of this page."),
                          (r"It says the same as the CV in " + file.format("v8"), "It says the same as the CV, which stands at the end of this page"),
                          (r"\bBefore the command,", "Before you answer,")):
            page = re.sub(find, put, page)
        page = self.plain(page, cid)
        if there:
            page = page.rstrip() + "\n\n--- THE CV THAT IS THERE ---\n" + there.strip() + "\n--- end of the CV ---"
        return page.rstrip() + "\n\nAfter the last part comes the line === END ==="

    def plain(self, text, cid):
        """No place on this computer and no name of a folder goes to Claude."""
        for x in {str(self.work), str(self.work).replace("\\", "/"), str(CODE), str(CODE).replace("\\", "/")}:
            text = re.sub(re.escape(x) + r"[^\s\"';,)]*", "the file", text)
        return text.replace(cid, "the customer")

    def customer(self, cid):
        """From the first page to the last. True when no role is left."""
        code, p = self.program("run.py", "next", cid, "--json")
        asked = collections.Counter()
        with self.talk() as talk:
            while True:
                then = THEN.search(p.get("page") or "")
                if p.get("stop") or not then or self.works == "paused":
                    return not then
                self.look()
                self.waiting_forms()
                what, role, page = then[1], then[3], p["page"]
                asked[role] += 1
                if asked[role] > PAGES:                          # the tools count the versions. Whatever goes wrong there, nobody is asked for ever
                    self.program("few.py", "give", cid, role, "CV")
                    p = self.program("run.py", "next", cid, "--json")[1]
                    if asked[role] > PAGES + 1:
                        return True
                    continue
                want = "EVALUATION" if what == "fit" else "LETTER" if "WRITE THE LETTER:" in page else "CV"
                message = self.whole(page, cid, role)
                p = self.answered(talk, cid, what, role, want, message)

    def answered(self, talk, cid, what, role, want, message):
        """Ask until the tool takes the answer. Returns its next page."""
        for n in range(TRIES):
            got = {k: v for k, v in parts(talk.ask(message)).items() if (k == "EVALUATION") == (want == "EVALUATION")}
            if want not in got:
                message = f"That could not be read. Answer again with the whole part === {want} ===, then the line === END ==="
                continue
            self.program("few.py", "put", cid, role, stdin=json.dumps(got, ensure_ascii=False))
            _, p = self.program("run.py", what, cid, role, "--json")
            if any(g.get("status") == "SKIP" and g.get("required") for g in p.get("gates") or []):
                raise Trouble("office-missing", "LibreOffice does not work on this computer: open it once, or install it again from libreoffice.org")
            if p.get("ok") or p.get("page"):
                return p
            said = str(p.get("error") or "It did not pass")
            if said.startswith("STOP"):
                return {"page": "", "stop": "stopped"}
            want = "LETTER" if re.search(r"letter", said, re.I) and "LETTER" in got else want
            message = f"NOT READY YET: {self.plain(said, cid)[:1500]}\nAnswer with the whole corrected part === {want} ===, then the line === END ==="
        self.program("few.py", "give", cid, role, want)          # a person takes this role. The others go on
        return self.program("run.py", "next", cid, "--json")[1]

    # ---- a form whose page is open and waits
    def waiting_forms(self):
        """In the middle of a customer's work: the page of a form is open somewhere, so it does not wait until this customer is done."""
        if time.monotonic() - self.forms_seen < FORMS:
            return
        self.forms_seen = time.monotonic()
        with contextlib.suppress(Away):                          # the work here goes on without network, and the website asks a person
            self.forms(self.new(self.beat(1, "only"), form=True))

    def new(self, said, form=False):
        """The orders of this beat that were not begun in the last ten minutes: the forms, or everything else."""
        return [o for o in said.get("orders") or [] if (o.get("kind") == "answers") == form and time.time() - self.seen.get(o["id"], 0) > 600]

    def forms(self, orders):
        for o in orders:
            self.seen[o["id"]] = time.time()
            with awake():
                self.form(o)

    def proven(self, d):
        """The answers to the questions of a form, each one held against the facts (form_answers.py): {"answers", "wrong", "left"}. Claude may correct them once."""
        message, said = self.program("form_answers.py", "page", stdin=json.dumps(d), timeout=120)[1]["page"], {}
        with self.talk() as talk:
            for _ in range(2):
                text = parts(talk.ask(message)).get("ANSWERS", "")
                new = self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": text}), timeout=120)[1]
                said = new if len(new["answers"]) >= len(said.get("answers") or []) else said
                if not new["wrong"]:
                    break
                message = "NOT READY YET:\n" + "\n".join(f"- {x}" for x in new["wrong"])[:3000] + "\nCorrect only these. What the facts do not prove is Unknown. Give the whole part === ANSWERS === again, then the line === END ==="
        return said

    def form(self, order):
        """What an employer's form asks, answered from the facts (form_answers.py). What can't be proven stays open for a person. In a conversation of
        its own, so nothing of one customer is beside another, and nothing of it is written on this computer."""
        path, who, trouble, said = f"/api/agent/orders/{order['id']}", {"candidateId": order["candidateId"], "email": order["email"]}, None, {}
        ends = {**who, "kind": "answers", "state": "done"}
        try:
            d = self.ask("GET", f"{path}?candidateId={urllib.parse.quote(order['candidateId'], safe='')}", more={"X-Candidate-Email": order["email"]})["ask"]
            said = self.proven(d)
            ends["answer"] = {"answers": said["answers"]}
            self.log(f"a form: {len(said['answers'])} of {len(d['questions'])} questions answered")
        except (Trouble, Failed) as e:
            trouble = e if isinstance(e, Trouble) else None
            ends.update(state="failed", message=str(e)[:300])
            self.log(f"a form: {e}")
        self.ask("POST", path + "/answer", ends)
        self.ask("POST", path + "/go-on", who, timeout=150)      # the browser fills the rest of the form while we wait
        if trouble:
            raise trouble

    def round(self):
        """One look: a customer from the start to the end, or nothing to do. True when there was one."""
        self.late = {k: at for k, at in self.late.items() if at > time.time()}
        with awake():
            code, plan = self.program("run.py", "start", "--customers", "1", "--json")
            if code not in (0, 3):
                raise Failed("start: " + ("the plan was refused" if plan.get("error") else "a problem"))
            if code == 3:
                self.tidy()
                self.log(f"nothing to do, {len(plan.get('problems') or [])} problems")
                return False
            cid, trouble, why = plan["plan"][0]["client"], None, None
            self.log("a customer")
            try:
                self.customer(cid)
            except Trouble as e:                                 # first the website hears it: an order goes back at once, then this run ends
                trouble, why = e, str(e)
                e.until = e.until or time.time() + HOUR / 2      # able() did not see it, so only a new try can tell. Not at once: each one costs a CV
                self.wrong(e.code, e.text, e.until)
                with contextlib.suppress(Away):
                    self.beat()
            except Failed as e:
                why = str(e)
            try:
                done = self.program("run.py", "finish", cid, "--cloud", *(["--failed", why] if why else []), "--json")[1]
                said = (done.get("clients") or [{}])[0]
                self.log(f"finished: {len(said.get('sent') or [])} things sent" + (f". {why}" if why else "") + "".join(f". PROBLEM {str(x)[:600]}" for x in said.get("problems") or []))
            finally:
                self.tidy()
        if trouble:
            raise trouble
        if why:                                                  # the others do not wait for this customer, and this customer waits for a better hour
            self.late[cid] = time.time() + 3 * HOUR
        else:
            self.note(last=iso(time.time()))
        return True

    def tidy(self):
        """Nothing of a customer stays: their folder goes, and with the last one the database, which keeps what was deleted from it."""
        if not self.state.get("name") or not (self.work / "applyjet.db").exists():
            left = {"left": 0, "ends": 0}
        else:
            try:
                left = self.program("few.py", "clear")[1]
            except Failed:
                left = {"left": 1}
        if not left.get("left") and not left.get("ends"):
            for path in self.work.iterdir() if self.work.exists() else []:
                if path.name != "gradharbour-jobs.json":         # the adverts of the open job boards, nothing about a customer
                    drop(path)
        elif self.work.exists():
            drop(self.work / "tmp")

    # ---- the loop
    def wait(self, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end and not self.leave_now():
            time.sleep(min(1, max(0.01, end - time.monotonic())))

    def turn(self):
        """One look at everything. Returns the seconds until the next one."""
        now = time.time()
        if self.state.get("state") == "waiting":
            return self.allowed()
        if (self.home / "paused").exists():
            self.problem = {"code": "other", "text": "Paused on this computer"}
        elif self.problem and (self.problem.get("text") == "Paused on this computer" or self.problem.get("until") and self.problem["until"] <= now):
            self.wrong()
        if now - self.state.get("key_seen", 0) > DAY:
            self.renew()
            window().sweep(self)
        stopped = bool(self.problem and self.problem["code"] != "update")
        said = self.beat(0 if stopped or self.works == "paused" else 1, "too")
        if self.wants_update(now):
            if self.update():
                self.quitting = self.restart = True
                return 0
        if self.problem and self.problem["code"] != "update" and not self.problem.get("until") and self.problem.get("text") != "Paused on this computer":
            with contextlib.suppress(Trouble):                   # somebody may have put it right
                self.able()
                self.wrong()
                stopped = False
                self.beat(0)
        orders, waits = [o["id"] for o in self.new(said)], self.new(said, form=True)
        busy, linkedin = orders or self.works == "auto" and now >= self.due, said.get("linkedin")
        if stopped or self.works == "paused" or not (busy or waits or linkedin):
            return BEAT
        try:
            if waits:                                            # first: the page of the form is open. The rest comes with the next look
                self.able()
                self.forms(waits)
                return 1
            if linkedin:                                         # then a text for LinkedIn: minutes, where a customer takes an hour
                self.able()
                window()                                         # it stands on this file as well
                import linkedin_work
                if linkedin_work.take(self):
                    return 1
                if not busy:
                    return BEAT
            self.seen.update(dict.fromkeys(orders, now))
            self.due = now + HOUR + random.uniform(0, 300)       # so that computers do not all come at once
            self.able()
            if self.round():
                self.due = 0                                     # there may be another one
            return 1
        except Trouble as e:
            self.wrong(e.code, e.text, e.until)
            self.due = e.until or 0
            self.beat()
            return BEAT

    def allowed(self):
        """An owner has not decided yet. The ticket is spent, it only says how the request stands."""
        status, said = self.http("GET", "/api/agent/join/" + self.state["ticket"])
        if status == 404 or said.get("state") == "refused":
            raise Gone()
        if said.get("state") == "allowed":
            self.note(state="on", ticket=None)
            return 0
        return BEAT

    def run(self, wait=0):
        with lock(self.home / "worker.lock", wait) as mine:
            if not mine:
                return 0
            if not self.state.get("name") or self.leave_now():
                return 0
            self.log(f"on, version {self.version()}")
            self.note(pid=os.getpid())
            self.shows = True
            if not wait:                                         # switched on again, not only a newer program: what was approved and did not begin gets its window
                self.note(filled=None)
            self.leftovers()
            icon(True)
            pause = 60
            while not self.leave_now():
                try:
                    after = self.turn()
                    pause = 60
                    self.note(seen=iso(time.time()), away=None)
                except Gone:
                    if drop(self.work) and (time.time() - self.state.get("refused", time.time()) >= 600 or self.state.get("state") == "waiting"):
                        self.log("this computer was taken away")
                        self.forget("This computer is not on GradHarbour's list any more. To add it again: Operations > Team > Computers.")
                        return 0
                    self.note(refused=self.state.get("refused") or time.time())
                    drop(self.work)
                    after = 610
                except Away as e:
                    after, pause = pause, min(900, pause * 2)
                    self.note(away=str(e))
                    self.log(str(e))
                except Exception as e:                           # whatever it is: never the end, never a loop without a pause, and never a name in the log
                    self.log(str(e) if isinstance(e, Failed) else f"{type(e).__name__} in line {traceback.extract_tb(e.__traceback__)[-1].lineno}")
                    self.due, after = time.time() + HOUR, BEAT
                self.wait(after)
            self.log("off")
            self.note(pid=None)
        if self.restart:
            launch("run", "--wait", "60")
        return 0

    def leftovers(self):
        """The computer was switched off in the middle: what is ready is sent, the customer is given back."""
        if not (self.work / "applyjet.db").exists():
            return drop(self.work / "clients")
        with contextlib.suppress(Failed, Gone, Away):
            self.program("run.py", "finish", "--all", "--cloud", "--failed", "The computer was switched off in between.", "--json")
        with contextlib.suppress(Failed, Gone):
            self.tidy()

    # ---- the key, the program
    def renew(self):
        """A key ends after 90 days. The new one is on the disk before GradHarbour hears of it, so a lost answer locks nobody out."""
        path = self.key_file()
        new = path.with_suffix(".next")
        if new.exists():
            key = self.read_key(new)
            if self.http("GET", "/api/agent/me", key=key)[0] == 200:
                os.replace(new, path)
        said = self.ask("GET", "/api/agent/me")
        if dt.datetime.fromisoformat(said["expiresAt"].replace("Z", "+00:00")).timestamp() - time.time() < RENEW:
            key = self.read_key(new) if new.exists() else "gha_" + secrets.token_urlsafe(32)
            self.save_key(new, key)
            self.ask("POST", "/api/agent/me/key", {"code": hashlib.sha256(key.encode()).hexdigest()})
            os.replace(new, path)
            self.log("the key was renewed")
        self.note(key_seen=time.time())

    def wants_update(self, now):
        """A version that did not work here is not tried again. One that did not arrive, or whose packages did not, is tried again some hours later."""
        return bool(self.newest and self.newest != self.version() and (self.state.get("bad") != self.newest or now >= (self.state.get("bad_until") or 1e12)))

    def update(self):
        """Load, compare, unpack beside the old one, try it, and only then use it. True when the next start is the new version."""
        said = self.ask("GET", "/api/agent/me")["app"]
        data = self.ask("GET", "/api/agent/app", raw=True, timeout=120)
        try:
            if hashlib.sha256(data).hexdigest() != said["sha256"]:
                raise Failed("the program did not arrive whole")
            path = self.home / "app.zip"
            path.write_bytes(data)
            version = install(self.home, path, try_it=True)
        except (Failed, OSError, ValueError, zipfile.BadZipFile, subprocess.SubprocessError) as e:
            self.log(f"the update failed: {e if isinstance(e, Failed) else type(e).__name__}")
            self.note(bad=said["version"], bad_until=None if isinstance(e, Broken) else time.time() + 6 * HOUR)
            self.wrong("update")
            return False
        self.log(f"updated to {version}")
        self.note(bad=None, bad_until=None)
        return True

    def forget(self, said):
        """Everything of a customer, their browsers with who is signed in, the key and the start with the system go. The empty program stays, with one
        sentence for whoever looks."""
        window().end(self.home)
        for path in (self.work, *(self.home / x for x in ("people", "desk.json", "mind.json", "minds.key"))):
            drop(path)
        for path in (self.key_file(), self.key_file().with_suffix(".next")):
            drop(path)
        starts_with_system(False)
        write(self.state_path, json.dumps({"gone": said}))
        self.state = self.load()


# ------------------------------------------------------------------ install, start with the system -------
LAUNCHER = '''"""Starts the version of GradHarbour's program that app/current.txt names."""
import os
import runpy
import sys
HOME = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HOME, "app", "current.txt"), encoding="utf-8") as f:
    path = os.path.join(HOME, "app", f.read().strip(), "gradharbour", "pc.py")
sys.argv = [path, *(sys.argv[1:] or ["run"])]
runpy.run_path(path, run_name="__main__")
'''


def python(where=None, window=True):
    where = where or home()
    if WINDOWS:
        return where / "py" / "Scripts" / ("python.exe" if window else "pythonw.exe")
    return where / "py" / "bin" / "python"


def install(where, archive, try_it=False):
    """Unpack a program that was loaded, with its packages, and make it the one in use. Returns its version."""
    with zipfile.ZipFile(archive) as z:
        version = z.read("VERSION").decode().strip()
        if not re.fullmatch(r"[0-9a-f]{12}", version) or any(n.startswith(("/", "\\")) or ".." in n.split("/") or ":" in n for n in z.namelist()):
            raise Failed("the program is not one of ours")
        there, new = where / "app" / version, where / "app" / f"{version}.new"
        drop(new)
        z.extractall(new)
    current = where / "app" / "current.txt"
    before = current.read_text(encoding="utf-8").strip() if current.exists() else None
    needs = (new / "requirements.txt").read_bytes()
    mark = where / "py" / "requirements.txt"
    if not python(where).exists():
        subprocess.run([sys.executable, "-m", "venv", str(where / "py")], check=True, capture_output=True, timeout=600, **QUIET)
    if not mark.exists() or mark.read_bytes() != needs:
        subprocess.run([str(python(where)), "-m", "pip", "install", "--quiet", "--no-cache-dir", "--disable-pip-version-check", "-r", str(new / "requirements.txt")], check=True, capture_output=True, timeout=1200, **QUIET)
        mark.write_bytes(needs)
    if try_it:
        for name, word in (("run.py", "--help"), ("few.py", "--help"), ("pc.py", "try")):
            code = subprocess.run([str(python(where)), "-X", "utf8", str(new / "gradharbour" / name), word], capture_output=True, timeout=120, cwd=new, **QUIET).returncode
            if code:
                raise Failed("GradHarbour did not answer the new program") if code == AWAY else Broken(f"{name} of the new program does not work")
    if version != before or not there.exists():
        drop(there)
        os.replace(new, there)
    drop(new)
    write(where / "start.pyw", LAUNCHER)
    write(current, version + "\n")
    if WINDOWS:
        write(where / "gradharbour.cmd", '@"%~dp0py\\Scripts\\python.exe" -X utf8 "%~dp0start.pyw" %*\r\n')
    else:
        write(where / "gradharbour", '#!/bin/sh\nexec "$(dirname "$0")/py/bin/python" -X utf8 "$(dirname "$0")/start.pyw" "$@"\n')
        os.chmod(where / "gradharbour", 0o755)
    for old in (where / "app").iterdir():
        if old.is_dir() and old.name not in (version, before):
            drop(old)
    drop(where / "app.zip")
    return version


def starts_with_system(on):
    """Windows: the person's own Run entry, and a timer of the system that starts the work again when it ended. Mac: one LaunchAgent for both. No rights
    of an administrator. A made-up home (GRADHARBOUR_HOME) gets a file that says what would be done."""
    where, name = home(), "GradHarbour"
    line = f'"{python(window=False)}" "{where / "start.pyw"}"'
    plist = f'''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.gradharbour.computer</string>
<key>ProgramArguments</key><array><string>{python()}</string><string>{where / "start.pyw"}</string><string>run</string></array>
<key>RunAtLoad</key><true/><key>StartInterval</key><integer>900</integer><key>ProcessType</key><string>Background</string>
</dict></plist>
'''
    if os.environ.get("GRADHARBOUR_HOME"):
        (write(where / "starts.txt", plist if MAC else line) if on else drop(where / "starts.txt"))
    elif WINDOWS:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run") as k:
            if on:
                winreg.SetValueEx(k, name, 0, winreg.REG_SZ, line)
            else:
                with contextlib.suppress(FileNotFoundError):
                    winreg.DeleteValue(k, name)
        subprocess.run(["schtasks", "/Create", "/F", "/SC", "MINUTE", "/MO", "15", "/TN", name, "/TR", line] if on else ["schtasks", "/Delete", "/F", "/TN", name], capture_output=True, **QUIET)
    elif MAC:
        path = pathlib.Path.home() / "Library/LaunchAgents/com.gradharbour.computer.plist"
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/com.gradharbour.computer"], capture_output=True)
        if on:
            write(path, plist)
            subprocess.run(["launchctl", "bootstrap", f"gui/{os.getuid()}", str(path)], capture_output=True)
        else:
            drop(path)


def icon(on):
    """ApplyJet in the Start menu of this person, with our picture. On a Mac: gradharbour open. A made-up home gets a file that says what would be done."""
    where = home()
    path = where / "icon.txt" if os.environ.get("GRADHARBOUR_HOME") else pathlib.Path(os.environ["APPDATA"], "Microsoft/Windows/Start Menu/Programs/ApplyJet.lnk") if WINDOWS else None
    if not path or on and path.exists():
        return
    if not on:
        drop(path)
    elif path.suffix == ".txt":
        write(path, "ApplyJet: open\n")
    else:
        with contextlib.suppress(OSError, subprocess.SubprocessError):
            picture = (CODE / "gradharbour/window/logo.png").read_bytes()
            (where / "applyjet.ico").write_bytes(b"\0\0\1\0\1\0" + bytes([192, 192, 0, 0, 1, 0, 32, 0]) + len(picture).to_bytes(4, "little") + (22).to_bytes(4, "little") + picture)
            make = "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:GH_LINK); $s.TargetPath = $env:GH_PROGRAM; $s.Arguments = $env:GH_WORDS; $s.WorkingDirectory = $env:GH_HOME; $s.IconLocation = $env:GH_ICON; $s.Save()"
            subprocess.run(["powershell", "-NoProfile", "-Command", make], capture_output=True, timeout=60, **QUIET, env={**os.environ, "GH_LINK": str(path), "GH_PROGRAM": str(python(window=False)),
                           "GH_WORDS": f'"{where / "start.pyw"}" open', "GH_HOME": str(where), "GH_ICON": str(where / "applyjet.ico")})


def window():
    """The ApplyJet window (desk.py). It stands on this file, and gets this very copy of it."""
    sys.modules.setdefault("pc", sys.modules[__name__])
    if str(CODE / "gradharbour") not in sys.path:
        sys.path.insert(0, str(CODE / "gradharbour"))
    import desk
    return desk


def launch(*words):
    """The worker, without a window and on its own."""
    subprocess.Popen([str(python(window=False)), str(home() / "start.pyw"), *words], cwd=home(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     **(QUIET or {"start_new_session": True}))


# ------------------------------------------------------------------ the commands -------
def enter(text):
    print(text, flush=True)
    with contextlib.suppress(EOFError):
        input()


def tell(pc, line, step, stuck=None, asks=False):
    """Which step of adding this computer is finished, or what stops it, for the window in Operations. asks: it waits for the person at this computer.
    Nothing waits for this message or ends because of it."""
    if line:
        with contextlib.suppress(Away, Gone, Trouble, Failed, OSError, ValueError):
            pc.http("POST", f"/api/agent/join/{line}/step", {"step": step, **({"stuck": str(stuck)[:200], "asks": asks} if stuck else {})})


def setup(a):
    pc, ticket = Computer(), os.environ.pop("GRADHARBOUR_TICKET", "")
    line = ticket                                                # it goes on telling after the ticket was used
    drop(pc.home / "stopped")
    pc.home.mkdir(parents=True, exist_ok=True)
    pc.note(url=a.url.rstrip("/"))
    print("Getting the program ready. This takes a minute or two.", flush=True)
    with contextlib.suppress(OSError):                           # a worker that runs already ends, and starts again below
        (pc.home / "stopped").touch()
    with lock(pc.home / "worker.lock", 90) as free:
        if not free:
            drop(pc.home / "stopped")                            # it goes on with its work
            busy = "This computer is at work just now. Try again in a few minutes, or run: gradharbour stop"
            tell(pc, line, "program", busy)
            print(busy)
            return 1
        try:
            version = install(pc.home, a.zip)
        except BaseException as e:
            tell(pc, line, "program", e if isinstance(e, Failed) else "The program could not be installed. The window on that computer says why.")
            raise
    tell(pc, line, "program")
    drop(pc.home / "stopped")
    with contextlib.suppress(Away, Gone):
        if pc.state.get("name") and not pc.state.get("ticket"):
            pc.ask("GET", "/api/agent/me")
            ticket = ""                                          # it is on the team already: the line only brought everything up to date
            print("This computer is on the team already. It was brought up to date.")
            tell(pc, line, "joined")
    if ticket and pc.state.get("ticket") != ticket:
        join(pc, ticket, version)
    if not claude_ready(pc, line):
        starts_with_system(True)
        launch("run")
        print("This computer is added, and starts to work when Claude is ready. Paste a new line to go on, or run: claude auth login")
        return 1
    starts_with_system(True)
    launch("run")
    print("\nDone. " + ("An owner has to allow this computer first. You can close this window, it goes on by itself." if pc.state.get("state") == "waiting" else
                        "This computer works by itself while it is on. You can close this window.") + "\nPause it or take it away any time in Operations > Team > Computers.")
    return 0


def join(pc, ticket, version):
    """This computer makes its own key and sends only the code of it. The key is on the disk before, so a lost answer costs nothing."""
    path, before = pc.key_file("joining"), pc.key_file() if pc.state.get("ticket") else None       # before: it waits for an owner already, with this key
    key = pc.read_key(path) or before and pc.read_key(before) or "gha_" + secrets.token_urlsafe(32)
    pc.save_key(path, key)
    for n in range(5):
        try:
            status, said = pc.http("POST", "/api/agent/join/" + ticket, {"code": hashlib.sha256(key.encode()).hexdigest(), "label": (platform.node() or "Computer").split(".")[0][:40], "app": version})
            break
        except Away as e:
            if n == 4:
                raise SystemExit(f"{e}. Paste the same line again in a minute.") from None
            time.sleep(3)
    if status >= 400:
        drop(path)
        raise SystemExit(said.get("error") or "GradHarbour did not take this line. Make a new one.")
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,39}", said["name"]):
        raise SystemExit("GradHarbour's answer could not be read.")
    pc.note(name=said["name"], state="waiting" if said["state"] == "waiting" else "on", ticket=ticket if said["state"] == "waiting" else None, key_seen=time.time(), gone=None)
    os.replace(path, pc.key_file())
    if before and before != pc.key_file():
        drop(before)


def claude_ready(pc, line=""):
    r = pc.command("--version")
    found = re.search(r"(\d+)\.(\d+)\.(\d+)", r.stdout) if r and r.returncode == 0 else None
    if not found:
        print(SAY["claude-missing"])
        tell(pc, line, "claude", SAY["claude-missing"])
        return False
    if tuple(map(int, found.groups())) < OLDEST_CLAUDE:
        print("Claude on this computer is too old. Bringing it up to date.", flush=True)
        pc.command("update", timeout=600)
    if not pc.logged_in():
        tell(pc, line, "login", "Log in to Claude with your own account, in the window on that computer.", True)
        enter("\nNow log in to Claude with your own account. Press Enter, a page opens in your browser. This program never sees your password.")
        with contextlib.suppress(OSError):
            subprocess.run([*(pc.claude or find_claude()), "auth", "login"], env=clean_env())
    if not pc.logged_in():
        print(SAY["claude-signed-out"])
        tell(pc, line, "login", SAY["claude-signed-out"])
        return False
    tell(pc, line, "login")
    tell(pc, line, "test", "Read the note about privacy in the window on that computer, then press Enter.", True)
    enter("\nCustomers' CVs go through your Claude account. Switch off \"Help improve Claude\" at claude.ai/settings/data-privacy-controls.\n"
          "On a Team plan that is not needed. Press Enter when it is off.")
    return try_claude(pc, line)


def try_claude(pc, line=""):
    try:
        with pc.talk() as talk:
            got = parts(talk.ask(EXAMPLE + "\nAfter the last part comes the line === END ===")).get("EVALUATION", "")
        good = re.search(r"SCORE\W*:?\W*[1-5]", got) and re.search(r"VERDICT", got)
        tell(pc, line, "test")
        print("Claude works on this computer." if good else "Claude answered, but not in the right shape. The work starts all the same, and every CV is checked.")
        return True
    except (Trouble, Failed) as e:
        print(e)
        tell(pc, line, "test", e)
        return False
    finally:
        drop(pc.work / "empty")


def status(pc):
    s = pc.load()
    if s.get("gone") or not s.get("name"):
        print(s.get("gone") or "This computer is not on the team. Paste the line from Operations > Team > Computers.")
        return 1
    with lock(pc.home / "worker.lock") as free:
        on = not free
    print("\n".join(x for x in (
        f"{s['name']}: " + ("waits for an owner to allow it" if s.get("state") == "waiting" else "stopped, until: gradharbour start" if (pc.home / "stopped").exists() else
                            "paused on this computer, until: gradharbour resume" if (pc.home / "paused").exists() else "on" if on else "off. It starts with the computer, or with: gradharbour start"),
        s.get("problem"), s.get("away"), f"Last sign: {s['seen']}" if s.get("seen") else None, f"Last customer finished: {s['last']}" if s.get("last") else None, f"Program: {pc.version()}") if x))
    return 0


def stop(pc):
    (pc.home / "stopped").touch()
    print("Stopping. What is ready is sent first.", flush=True)
    with lock(pc.home / "worker.lock", 300) as free:
        print("Stopped. It works again with: gradharbour start" if free else "It still sends something, and stops by itself.")
    return 0


def remove(pc):
    stop(pc)
    window().end(pc.home)
    icon(False)
    with lock(pc.home / "worker.lock", 60):
        if pc.state.get("name"):
            pc.leftovers()
            with contextlib.suppress(Gone, Away):
                pc.ask("DELETE", "/api/agent/me")
        pc.forget("This computer was taken off the team.")
    left = [x for x in pc.home.iterdir() if x.name not in ("py", "worker.lock", "gradharbour.cmd")]      # Windows still reads the last one: it goes below
    for path in left:
        drop(path)
    if WINDOWS and pathlib.Path(sys.executable).is_relative_to(pc.home):          # this Python can't delete itself
        subprocess.Popen(f'cmd /c ping -n 4 127.0.0.1 >nul & rmdir /s /q "{pc.home}"', cwd=pc.home.parent, **QUIET)
    else:
        drop(pc.home)
    print("Everything of GradHarbour is off this computer. Claude, Python and LibreOffice stay.")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="gradharbour", description="A computer of GradHarbour's team. In plain words: COMPUTERS.md in the docs of the website")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("setup", help="what the line from Operations > Team > Computers starts")
    p.add_argument("--url", required=True)
    p.add_argument("--zip", required=True)
    p = sub.add_parser("run", help="the work itself, started by the system")
    p.add_argument("--wait", type=int, default=0)
    for name, what in (("start", "work, and with the computer from now on"), ("stop", "no more work until start"), ("status", "what it does and what is wrong"), ("pause", "no new work until resume"),
                       ("resume", "work again"), ("test", "ask Claude about a made-up advert"), ("update", "the newest program, now"), ("remove", "take everything of GradHarbour off this computer")):
        sub.add_parser(name, help=what)
    for name, what in (("open", "the ApplyJet window: a browser for each customer that stays signed in"), ("window", "the same, in this process")):
        sub.add_parser(name, help=what).add_argument("--practice", action="store_true", help="made-up customers and employers: nothing leaves this computer")
    sub.add_parser("try")                                        # what an older program asks a newer one before it hands over: one real sign of life
    a = ap.parse_args(argv)
    if a.cmd == "setup":
        return setup(a)
    pc = Computer()
    if a.cmd == "run":
        return pc.run(a.wait)
    if a.cmd == "status":
        return status(pc)
    if a.cmd in ("open", "window") and (a.practice or pc.state.get("name")):
        if a.cmd == "window":
            return window().main(a.practice)
        launch("window", *(["--practice"] if a.practice else []))
        print("The ApplyJet window opens.")
        return 0
    if not pc.state.get("name"):
        return status(pc)
    if a.cmd == "try":
        window()                                                 # a program whose window does not even load is not taken
        try:
            pc.beat()
        except Away:
            return AWAY
    elif a.cmd == "start":
        drop(pc.home / "stopped")
        starts_with_system(True)
        launch("run")
        print("Started. It works while this computer is on.")
    elif a.cmd == "stop":
        return stop(pc)
    elif a.cmd == "pause":
        (pc.home / "paused").touch()
        print("Paused. The customer it is at is finished first.")
    elif a.cmd == "resume":
        drop(pc.home / "paused")
        print("It goes on within two minutes.")
    elif a.cmd == "test":
        return 0 if pc.logged_in() and try_claude(pc) else print(SAY["claude-signed-out"]) or 1
    elif a.cmd == "update":
        try:
            print("The newest program is there. It is used from the next start on." if pc.update() else "The update did not work. The program stays as it is.")
        except (Away, Gone) as e:
            print(e or "GradHarbour does not know this computer any more.")
            return 1
    elif a.cmd == "remove":
        return remove(pc)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if stream:                                               # pythonw.exe has none
            stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(1)
