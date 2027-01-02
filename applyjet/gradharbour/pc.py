"""pc.py: a computer of GradHarbour's team that finds roles and writes CVs by itself while it is on. In plain words: COMPUTERS.md in the docs of the website.

  setup     what the line from Operations > Team > Computers starts: installs the program, adds this computer, starts the work and opens the app
  start     work, and with the computer from now on          stop      no more work, until start
  status    what it does and what is wrong                   pause     no new work, until resume
  test      ask the AI about a made-up advert                update    the newest program, now
  wishes    how fast the AI answers what somebody says to the app (wishes.py), about somebody made up
  open      the ApplyJet window: a browser for each customer that stays signed in (desk.py). --practice: with made-up customers
  login     log in to Claude in this terminal, for a computer without a screen. With one, the app does it ("This computer")
  get       what this computer still needs to write CVs: LibreOffice, Claude (needs.py). The app and the work start it by themselves
  remove    send what is ready, then take everything of GradHarbour off this computer
  run       the work itself. The system starts it, without a window

Claude writes, or ChatGPT (minds.py) for the customers whom an owner switched it on for: when one can't go on, the other one does (Computer.goes_on). Neither
has hands here: no tools, no files, no commands. It gets a page of text and answers with text, with the log-in of the person whose computer it is.
This program writes the answer into the files, runs the checks (run.py) and sends the result.
Several customers are worked on at the same time, as many as the memory allows (most), each in a line of their own (Line): one folder, one conversation and our
programs for this one customer only. After each customer their folder is deleted. home/shared has the lists of the job boards, which name nobody.
home/now.json tells the app on this computer what is done at this moment (show), and home/wake is its Start: no waiting until the next look (woken).
What is written into log/ and state.json never names a customer. Only the standard library is used, so an update can change the packages.
"""
import argparse
import collections
import contextlib
import datetime as dt
import functools
import hashlib
import html
import http.client
import importlib
import json
import os
import pathlib
import platform
import queue
import random
import re
import secrets
import shlex
import shutil
import ssl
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
SYSTEM = "windows" if WINDOWS else "mac" if MAC else "linux"
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}
HOUR, DAY = 3600, 86400
BEAT = 100                     # seconds between two signs of life
ANSWER = 600                   # seconds that one answer of Claude may take
OVERLOAD = (300, 300, 300)     # waits when Claude is too busy
TRIES = 3                      # answers in a wrong shape before a role is given up
PAGES = 14                     # pages about one role before a person takes it: the advert, five versions of the CV and of the letter, and some to spare
FORMS = 60                     # seconds between two looks while somebody is worked on: a form, or whoever the team asks for, does not wait for the end of that
AGAIN = 1.5 * HOUR             # so long nobody is searched for again, whichever computer looked last
AWAY = 3                       # exit code of "try" when GradHarbour can't be reached
OUTSIDE = "setup/1.0"          # what we call ourselves where we load a program or ask an AI: never by our name. GradHarbour itself hears it (Computer.http)
RENEW = 30 * DAY               # the key gets a new one when it ends sooner than this
OLDEST_CLAUDE = (2, 1, 259)    # knows --safe-mode and --tools ""
MODEL = "sonnet"
THEN = re.compile(r"^Then: python gradharbour/run\.py (fit|check) (\S+) (\S+)\s*$", re.M)
PART = re.compile(r"^=== (EVALUATION|CV|LETTER|ANSWERS|END) ===[ \t]*$", re.M)
THERE = "In ApplyJet on that computer: More, This computer"           # where a person puts it right (window/computer.js)
MENU = "from the Start menu" if WINDOWS else "from your Applications" if MAC else "from your programs"                # where the icon is
SAY = {"claude-missing": "Claude is not installed. " + THERE, "claude-signed-out": "Nobody is logged in to Claude. " + THERE, "claude-limit": "Claude's limit is reached. The work goes on by itself.",
       "office-missing": "LibreOffice is missing. " + THERE}
# Why one of the two that write can't work now, as a part of a sentence (Computer.who). asks: its person has not said yet that it does not learn from customers' texts.
WHY = {"claude": {"missing": "Claude is not installed", "out": "nobody is logged in to Claude", "asks": "Claude waits for the answer about learning", "limit": "Claude's limit is reached"},
       "chatgpt": {"missing": "ChatGPT is not installed", "out": "nobody is logged in to ChatGPT", "asks": "ChatGPT waits for the answer about learning", "limit": "ChatGPT's limit is reached"}}
STEPS = {"EVALUATION": "judge", "CV": "write", "LETTER": "letter"}
IDLE = {"customer": None, "step": None, "company": "", "role": "", "ai": None}
PAUSED = "Paused on this computer"
SWITCHED = "The computer was switched off in between."           # GradHarbour knows this sentence (engine-link.mjs): what was asked for waits again, for any computer


class Away(Exception):
    """GradHarbour can't be reached now."""


class Gone(Exception):
    """GradHarbour does not know this computer any more."""


class Trouble(Exception):
    """Something that stops this computer, not one customer: a code that the page knows, a sentence, and when it is over."""

    def __init__(self, code, text="", until=None):
        super().__init__(text or SAY.get(code, code))
        self.code, self.text, self.until = code, text, until


class Rests(Trouble):
    """One of the two that write can't go on for a while: its limit, a log-in that ended, too many at once. The other one may."""

    def __init__(self, code, text, until=None):
        now = time.time()
        super().__init__(code, text, until if isinstance(until, (int, float)) and now < until < now + 40 * DAY else now + HOUR / 2)


class Failed(Exception):
    """This customer's work can't go on. The others can. until: from when on it can again, when that is known."""

    def __init__(self, text="", until=None):
        super().__init__(text)
        self.until = until


class Halted(Failed):
    """Pause, or the end of this program: what is ready is sent, and the customer is given back."""

    def __init__(self):
        super().__init__(SWITCHED)


class Broken(Failed):
    """A new program that arrived whole and does not work here."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """The key goes to the address of the line and nowhere else, and no program comes from another place."""

    def redirect_request(self, *_):
        return None


@functools.lru_cache(maxsize=None)
def trusted():
    """Who may vouch for a website: the list of this system, and the one that comes with our packages. A new Windows fetches its own list piece by piece, and some
    Linux systems keep it where Python does not look."""
    context = ssl.create_default_context()
    for name in ("certifi", "pip._vendor.certifi"):
        with contextlib.suppress(ImportError, OSError):
            context.load_verify_locations(importlib.import_module(name).where())
            break
    return context


@functools.lru_cache(maxsize=None)
def opener():
    return urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=trusted()))


def fault(e):
    """A fault for the log. One that nobody thought of says only what it is and where: its text could name a customer."""
    return str(e) if isinstance(e, (Trouble, Failed, Away)) else f"{type(e).__name__} in line {traceback.extract_tb(e.__traceback__)[-1].lineno}"


# ------------------------------------------------------------------ places, files -------
def home():
    if os.environ.get("GRADHARBOUR_HOME"):
        return pathlib.Path(os.environ["GRADHARBOUR_HOME"])
    if WINDOWS:
        return pathlib.Path(os.environ["LOCALAPPDATA"], "GradHarbour")
    return pathlib.Path.home() / ("Library/Application Support/GradHarbour" if MAC else ".local/share/GradHarbour")


def keys():
    return pathlib.Path(os.environ.get("USERPROFILE") or os.path.expanduser("~"), ".gradharbour", "agents")


def reach(env):
    """The same surroundings, where the programs that needs.py put into our own folder are found too: LibreOffice, and OpenAI's for ChatGPT. What the person has comes first."""
    return {**env, "PATH": os.pathsep.join([env.get("PATH", ""), str(home() / "office" / ("LibreOffice.app/Contents/MacOS" if MAC else "program")), str(home() / "codex")])}


def office():
    """The LibreOffice of this computer, None when there is none. Our tools look in the same places (tools/pagecount.py)."""
    places = reach(os.environ)["PATH"]
    there = (shutil.which(x, path=places) or (x if os.path.isfile(x) else None) for x in ("soffice", "libreoffice", r"C:\Program Files\LibreOffice\program\soffice.exe", "/Applications/LibreOffice.app/Contents/MacOS/soffice"))
    return next(filter(None, there), None)


def seat():
    """Is there a screen that a window can open on? A server with Linux has none."""
    return WINDOWS or MAC or any(os.environ.get(x) for x in ("DISPLAY", "WAYLAND_DISPLAY", "GRADHARBOUR_HEADLESS"))


def iso(seconds):
    return dt.datetime.fromtimestamp(seconds, dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def ago(text):
    """Seconds since a time of GradHarbour, a lot when there is none."""
    try:
        return time.time() - dt.datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 1e12


def write(path, text, secret=False):
    """Whole or not at all: a file that is half written after a power cut would stop everything."""
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    new = path.with_name(path.name + ".new")
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if secret else 0o644), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    for n in range(20):
        try:
            return os.replace(new, path)
        except PermissionError:                                  # Windows: somebody reads it at this moment
            if n == 19:
                raise
            time.sleep(0.05)


def read(path):
    """What stands in a file of ours. Windows refuses it for an instant, while a newer one takes its place."""
    for n in range(20):
        try:
            return pathlib.Path(path).read_text(encoding="utf-8")
        except PermissionError:
            if n == 19:
                raise
            time.sleep(0.01)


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
    f, end, got = open(path, "a+"), time.monotonic() + wait, False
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
                    break
                time.sleep(0.5)
        yield got
    finally:
        if WINDOWS and got:                                      # it frees what was closed whenever it has the time for it
            with contextlib.suppress(OSError):
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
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


def memory():
    """How many bytes of memory are free. 0: this computer does not say it."""
    with contextlib.suppress(OSError, ValueError, TypeError, subprocess.SubprocessError):
        if WINDOWS:
            import ctypes
            said = (ctypes.c_ulonglong * 8)(64)                  # MEMORYSTATUSEX: its own size, all memory, what is free of it, and what we do not need
            return said[2] if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(said)) else 0
        if MAC:
            said = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=10).stdout
            return int(re.search(r"page size of (\d+)", said)[1]) * sum(map(int, re.findall(r"^Pages (?:free|inactive|speculative): +(\d+)", said, re.M)))
        return 1024 * int(re.search(r"^MemAvailable: +(\d+)", pathlib.Path("/proc/meminfo").read_text(), re.M)[1])
    return 0


def most():
    """How many customers this computer may work on at the same time, by the memory that is free now. GRADHARBOUR_LINES: so many, for a test."""
    free = memory()
    return int(os.environ.get("GRADHARBOUR_LINES") or (3 if free >= 4e9 else 2 if free >= 1.5e9 else 1))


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
    who, name = "claude", "Claude"

    def __init__(self, command, folder, stop=lambda: None, answer=None, rules="PC", model=None):
        """rules: the file in rules/ that says who it is here. model: another one than MODEL (wishes.py)."""
        self.folder, self.stop, self.limit, self.most = folder, stop, None, answer or ANSWER
        folder.mkdir(parents=True, exist_ok=True)
        self.child = subprocess.Popen(
            [*command, "-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--system-prompt-file", str(CODE / f"gradharbour/rules/{rules}.md"),
             "--model", model or MODEL, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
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
                raise Rests("other", f"{self.name} is too busy")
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
                raise Rests("claude-limit", WHY["claude"]["limit"], self.limit)
            elif kind == "result":
                return self.result(m)
        raise Failed("Claude gave no answer in time")

    def result(self, m):
        text = str(m.get("result") or "")
        if not self.bare:
            raise Trouble("other", "Claude has tools on this computer that it must not have, so no customer is worked on. Tell Deepak")
        if not m.get("is_error") and m.get("subtype", "success") == "success":
            return text
        said = text + " " + " ".join(map(str, m.get("errors") or [])) + f" {m.get('api_error_status') or ''}"
        if re.search(r"authenticat|log ?in|logged|oauth|\b401\b|\b403\b", said, re.I):
            raise Rests("claude-signed-out", WHY["claude"]["out"])
        if re.search(r"\b529\b|\b50[0-4]\b|overload|timed? ?out|connection", said, re.I):
            return None
        if re.search(r"limit|\b429\b|quota|credit", said, re.I):
            raise Rests("claude-limit", WHY["claude"]["limit"], self.limit)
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


# ------------------------------------------------------------------ one line of work -------
class Work:
    """What the work for one customer needs: a folder of its own, our programs in it, and a conversation with whoever writes now. pc: the computer that it is on."""
    only = None                                                  # the customer whom our programs may read in this folder

    def __init__(self, pc, work):
        self.pc, self.work, self.now = pc, work, {**IDLE, "match": None, "since": None}

    def log(self, text):
        self.pc.log(text)

    def doing(self, **now):
        """What it is at, for the app on this computer (Computer.show). A customer is a number there, never a name. since: when this step began."""
        with self.pc.guard:
            if any(self.now[k] != x for k, x in now.items()):
                since = self.now["since"] if now.get("step", self.now["step"]) == self.now["step"] else iso(time.time())
                self.now = {**self.now, **now, "since": since}
                self.pc.show(True)

    # ---- our own programs
    def env(self):
        tmp = str(self.work / "tmp")
        return {**reach({k: v for k, v in os.environ.items() if not k.startswith(("APPLYJET_", "GRADHARBOUR_"))}), "GRADHARBOUR_AGENT": self.pc.state["name"],
                "GRADHARBOUR_ONLY": self.only or "-", "GRADHARBOUR_SHARED": str(self.pc.home / "shared"), "APPLYJET_CLIENTS": str(self.work / "clients"), "APPLYJET_DB": str(self.work / "applyjet.db"),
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
        """A sign of life while something takes long and nobody else gave one. Without network the work goes on."""
        pc = self.pc
        if pc.halt is Gone:
            raise Gone()
        pc.show()
        if time.monotonic() - pc.told > BEAT:
            pc.told = time.monotonic()
            with contextlib.suppress(Away):
                pc.beat()

    def look(self):
        """Between and during the answers of the AI: does this work go on?"""
        self.alive()
        if self.pc.halt:
            raise self.pc.halt()
        if self.pc.leave_now():
            raise Halted()

    # ---- whoever writes
    def talk(self, gpt=False, first="claude"):
        """A conversation with whoever writes now."""
        who = self.pc.who(gpt, first)
        self.doing(ai=who)
        if who == "chatgpt":
            return ours("minds").ChatGPT(self.work / "empty", self.look)
        return Talk(self.pc.claude or find_claude() or ["claude"], self.work / "empty", self.look)

    def goes_on(self, gpt, work):
        """work(talk) with whoever writes now. When that one can't go on, the other one does the same work, in a conversation of its own."""
        while True:
            talk = self.talk(gpt)
            try:
                with talk:
                    return work(talk)
            except Rests as e:
                if self.pc.trying:                               # nobody sits the exam for another one
                    raise
                with self.pc.guard:
                    self.pc.out[talk.who] = e
                self.log(str(e))

    def proven(self, d):
        """The answers to the questions of a form, each one held against the facts (form_answers.py): {"answers", "wrong", "left"}. The AI may correct them once.
        gpt in d: ChatGPT may read about this customer."""
        page = self.program("form_answers.py", "page", stdin=json.dumps(d), timeout=120)[1]["page"]

        def work(talk):
            message, said = page, {}
            for _ in range(2):
                text = parts(talk.ask(message)).get("ANSWERS", "")
                new = self.program("form_answers.py", "check", stdin=json.dumps({**d, "text": text}), timeout=120)[1]
                said = new if len(new["answers"]) >= len(said.get("answers") or []) else said
                if not new["wrong"]:
                    break
                message = "NOT READY YET:\n" + "\n".join(f"- {x}" for x in new["wrong"])[:3000] + "\nCorrect only these. What the facts do not prove is Unknown. Give the whole part === ANSWERS === again, then the line === END ==="
            return said
        return self.goes_on(d.get("gpt"), work)

    def tidy(self):
        """Nothing of a customer stays: the folder goes, with the database, which keeps what was deleted from it. Only what GradHarbour does not have yet waits."""
        left = {}
        if self.pc.state.get("name") and (self.work / "applyjet.db").exists():
            try:
                left = self.program("few.py", "clear")[1]
            except Failed:
                left = {"left": 1}
        drop(self.work / "tmp" if left.get("left") or left.get("ends") else self.work)


class Line(Work):
    """One customer from the start to the end, in a thread of its own beside the others: nothing of one customer is in the folder or in the conversation of another."""

    def __init__(self, pc, id, work=None):
        super().__init__(pc, work or pc.place(id))
        self.only, self.did, self.error = id, None, None         # did: there was something to do. error: what ended it
        self.now["customer"] = id
        self.thread = threading.Thread(target=self.run, daemon=True)

    def log(self, text):
        self.pc.log(f"{self.work.name[:5]}: {text}")             # which line it was. Nobody can read from it who

    def run(self):
        try:
            with awake():
                self.look()
                self.did = self.round()
        except BaseException as e:
            self.error = e
            if isinstance(e, Trouble):
                self.pc.stops(e, HOUR / 2)
            self.log(fault(e))
        finally:
            self.doing(step=None)

    def round(self):
        """True when this customer was worked for."""
        try:
            self.doing(step="find")
            alone = self.pc.who(True) == "chatgpt"               # Claude can't work now: only when ChatGPT may read about this customer
            code, plan = self.program("run.py", "start", "--customers", "1", *(["--gpt"] if alone else []), "--json", timeout=HOUR)      # another line may read the boards first
            if code == 3:
                self.log(f"nothing to do, {len(plan.get('problems') or [])} problems")
                return False
            if code:
                raise Failed("start: " + (f"the plan was refused: {' '.join(str(plan['error']).split())[:300]}" if plan.get("error") else "a problem"), time.time() + HOUR)
            one = plan["plan"][0]
            cid = one["client"]
            self.log("a customer")
            try:
                self.look()
                self.customer(cid, one.get("gpt"))
            except (Trouble, Failed) as e:
                self.error = e
                if isinstance(e, Trouble):                       # first the website hears it: what was asked for goes back at once. Then this run ends
                    self.pc.stops(e, HOUR / 2)
            self.doing(step="send", ai=None)
            done = self.program("run.py", "finish", cid, "--cloud", *(["--failed", str(self.error)] if self.error else []), "--json")[1]
            said = (done.get("clients") or [{}])[0]
            self.log(f"finished: {len(said.get('sent') or [])} things sent" + (f". {self.error}" if self.error else "") + "".join(f". PROBLEM {str(x)[:600]}" for x in said.get("problems") or []))
            return not self.error
        finally:
            self.tidy()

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
        """No place on this computer and no name of a folder goes to the AI."""
        for x in {str(self.pc.home), str(self.pc.home).replace("\\", "/"), str(CODE), str(CODE).replace("\\", "/")}:
            text = re.sub(re.escape(x) + r"[^\s\"';,)]*", "the file", text)
        return text.replace(cid, "the customer")

    def customer(self, cid, gpt=False):
        """From the first page to the last. True when no role is left. gpt: ChatGPT may read about them."""
        asked = collections.Counter()
        return self.goes_on(gpt, lambda talk: self.pages(talk, cid, asked))

    def pages(self, talk, cid, asked):
        """The same from the page that is open now: what was taken before stays, whoever wrote it."""
        self.doing(step="read")
        p, at = self.program("run.py", "next", cid, "--json")[1], None
        while True:
            then = THEN.search(p.get("page") or "")
            if p.get("stop") or not then:
                return True
            what, role, page = then[1], then[3], p["page"]
            if talk.who == "chatgpt" and at not in (None, role):         # it is given the whole conversation with every question, so each role has one of its own
                talk.said, at = [], None
                p = self.program("run.py", "next", cid, "--json")[1]     # and a page that is complete in itself
                continue
            at = role
            self.look()
            asked[role] += 1
            if asked[role] > PAGES:                              # the tools count the versions. Whatever goes wrong there, nobody is asked for ever
                self.program("few.py", "give", cid, role, "CV")
                p = self.program("run.py", "next", cid, "--json")[1]
                if asked[role] > PAGES + 1:
                    return True
                continue
            job = next((x for x in p.get("roles") or [] if x["id"] == role), None)
            if job:
                self.doing(match=job.get("match"), company=job.get("company") or "", role=job.get("role") or "")
            want = "EVALUATION" if what == "fit" else "LETTER" if "WRITE THE LETTER:" in page else "CV"
            message = self.whole(page, cid, role)
            p = self.answered(talk, cid, what, role, want, message)
            if p.get("roles") and role not in {x["id"] for x in p["roles"]}:         # this one is done, and others wait: its form need not wait for them
                with contextlib.suppress(Failed):                # the end of the run sends what did not go now
                    self.program("run.py", "send", cid, "--json")

    def answered(self, talk, cid, what, role, want, message):
        """Ask until the tool takes the answer. Returns its next page."""
        for n in range(TRIES):
            self.doing(step=STEPS[want])
            got = {k: v for k, v in parts(talk.ask(message)).items() if (k == "EVALUATION") == (want == "EVALUATION")}
            if want not in got:
                message = f"That could not be read. Answer again with the whole part === {want} ===, then the line === END ==="
                continue
            self.doing(step="check" if what == "check" else "read")
            self.program("few.py", "put", cid, role, stdin=json.dumps(got, ensure_ascii=False))
            _, p = self.program("run.py", what, cid, role, "--json")
            if any(g.get("status") == "SKIP" and g.get("required") for g in p.get("gates") or []):
                raise Trouble("office-missing", "LibreOffice does not work on this computer. Install it again from libreoffice.org, or take it away: ApplyJet gets one of its own then")
            if p.get("ok") or p.get("page"):
                return p
            said = str(p.get("error") or "It did not pass")
            if said.startswith("STOP"):
                return {"page": "", "stop": "stopped"}
            want = "LETTER" if re.search(r"letter", said, re.I) and "LETTER" in got else want
            message = f"NOT READY YET: {self.plain(said, cid)[:1500]}\nAnswer with the whole corrected part === {want} ===, then the line === END ==="
        self.program("few.py", "give", cid, role, want)          # a person takes this role. The others go on
        return self.program("run.py", "next", cid, "--json")[1]


class Forms(Line):
    """The forms that wait for answers, one after the other: the page of each is open somewhere, so none of them waits for a customer's work."""

    def __init__(self, pc, orders):
        super().__init__(pc, None, pc.home / "lines" / "forms")
        self.orders, self.now = orders, {**self.now, "form": True}

    def round(self):
        try:
            for order in self.orders:
                self.look()
                self.pc.seen[order["id"]] = time.time()
                self.form(order)
        finally:
            drop(self.work)
        return True

    def form(self, order):
        """What an employer's form asks, answered from the facts (form_answers.py). What can't be proven stays open for a person. In a conversation of
        its own, so nothing of one customer is beside another, and nothing of it is written on this computer."""
        path, who, trouble, said = f"/api/agent/orders/{order['id']}", {"candidateId": order["candidateId"], "email": order["email"]}, None, {}
        ends = {**who, "kind": "answers", "state": "done"}
        try:
            d = self.pc.ask("GET", f"{path}?candidateId={urllib.parse.quote(order['candidateId'], safe='')}", more={"X-Candidate-Email": order["email"]})["ask"]
            self.doing(customer=order["candidateId"], match=order.get("matchId"), step="write", company=d.get("company") or "", role=d.get("role") or "")
            said = self.proven({**d, "gpt": self.pc.listed(order["candidateId"])})
            ends["answer"] = {"answers": said["answers"]}
            self.log(f"a form: {len(said['answers'])} of {len(d['questions'])} questions answered")
        except (Trouble, Failed) as e:
            trouble = e if isinstance(e, Trouble) else None
            ends.update(state="failed", message=str(e)[:300])
            self.log(f"a form: {e}")
        self.pc.ask("POST", path + "/answer", ends)
        self.pc.ask("POST", path + "/go-on", who, timeout=150)   # the browser fills the rest of the form while we wait
        if trouble:
            raise trouble


class Texts(Line):
    """One text for LinkedIn (linkedin_work.py), beside the customers: it takes minutes, where a customer takes an hour."""

    def __init__(self, pc):
        super().__init__(pc, None, pc.home / "lines" / "linkedin")

    def __getattr__(self, name):                                 # what there is only once: the key, what GradHarbour says, and who can write
        return getattr(self.__dict__["pc"], name)

    def wait(self, seconds):
        time.sleep(seconds)

    def round(self):
        self.pc.late["linkedin"] = time.time() + BEAT            # when nothing comes of it, it is not asked for with every look
        try:
            if not ours("linkedin_work").take(self):
                return False
        finally:
            self.pc.linkedin_late = vars(self).get("linkedin_late", {})      # who waits for an AI that can't write now
            drop(self.work)
        self.pc.late.pop("linkedin", None)
        return True


# ------------------------------------------------------------------ this computer -------
class Computer(Work):
    """The lines, and what there is only once: the name and the key of this computer, what GradHarbour says, and what the app shows."""
    claude = None                                                # the command, for a test
    shows = False                                                # may it open the window, and tell the app what it does? Only the program that runs all day (run)
    trying = None                                                # an AI that is examined in the window (desk.py)

    def __init__(self):
        self.home = home()
        super().__init__(self, self.home / "work")
        self.guard, self.talks = threading.RLock(), threading.RLock()        # one line at a time: what this computer writes down, and what it says to GradHarbour
        self.state_path = self.home / "state.json"
        self.state = self.load()
        self.due, self.seen, self.problem, self.told, self.quitting, self.restart = 0, {}, None, 0, False, False
        self.works, self.newest, self.late, self.paused, self.held, self.parallel = "auto", None, {}, False, 0, 8
        self.out, self.word, self.written = {}, "", 0            # out: who of the two that write can't go on (Rests). word: who waits for that
        self.lines, self.halt, self.ages = [], None, False       # halt: makes the reason why every line has to end. ages: the key has to be a new one
        self.wishes = None                                       # what somebody says to the app on the website (wishes.py), while no window is open here

    # ---- what we remember
    def load(self):
        with contextlib.suppress(OSError, ValueError):
            return json.loads(read(self.state_path))
        return {}

    def note(self, **change):
        with self.guard:
            self.state = {k: v for k, v in {**self.load(), **change}.items() if v is not None}
            write(self.state_path, json.dumps(self.state, indent=1))

    def log(self, text):
        path = self.home / "log" / "worker.log"
        with self.guard:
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

    def place(self, id):
        """Where the work for this customer lies. The name of the folder says nobody's, and it is short: LibreOffice writes far below it, and Windows ends at 260 signs."""
        return self.home / "lines" / hashlib.sha256(f"gradharbour:{id}".encode()).hexdigest()[:12]

    # ---- the website
    def http(self, method, path, body=None, key=None, raw=False, timeout=30, more=None):
        """(status, answer). Only to the address of the line, and only over https, a test on this computer aside."""
        url = self.state["url"]
        if not re.match(r"https://|http://(127\.0\.0\.1|localhost)[:/]", url + "/"):
            raise SystemExit("The address of GradHarbour has to begin with https.")
        head = {"Accept": "application/json", "User-Agent": "ApplyJet-GradHarbour/1", **({"Authorization": "Bearer " + key} if key else {}), **({"Content-Type": "application/json"} if body is not None else {}), **(more or {})}
        try:
            with opener().open(urllib.request.Request(url + path, None if body is None else json.dumps(body).encode(), head, method=method), timeout=timeout) as r:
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
        """A sign of life, and what there is to do. take: how many orders this computer may hold. forms: "too" also a form that waits for its answers, "only" nothing
        but that."""
        with self.talks:
            p = self.problem
            said = self.ask("POST", "/api/agent/beat", {
                "schema": "gradharbour.applyjet.beat.v1", "app": self.version(), "take": take, "nextRunAt": iso(self.due) if self.due > time.time() else None,
                "problem": p and {"code": p["code"], "text": p.get("text") or None, "until": iso(p["until"]) if p.get("until") else None}, **({"forms": forms} if forms else {})})
            self.told, self.works, self.newest, self.held = time.monotonic(), said.get("works") or "auto", (said.get("app") or {}).get("version"), len(said.get("orders") or [])
            if forms:                                            # what went back to GradHarbour is new when it comes again
                self.seen = {o["id"]: self.seen[o["id"]] for o in said.get("orders") or [] if o["id"] in self.seen}
        self.fill(said.get("fill"))
        return said

    def news(self, free):
        """What there is to do, for so many free places. A form that waits for its answers needs none."""
        return self.beat(min(5, self.held + free), "too") if free else self.beat(1, "only")

    def fill(self, newest):
        """A role was approved whose form is filled in by itself: the window opens and does it (window.js). newest: when that role came. Whoever closes the window
        is left alone until another role is approved."""
        with self.guard:
            if not newest or newest <= (self.state.get("filled") or "") or not self.shows:
                return
            self.note(filled=newest)
        with contextlib.suppress(Exception):                     # the forms are extra: the work here goes on
            desk = window()
            if seat() and desk.find_chrome() and not desk.is_open(self.home):
                launch("window")
                self.log("the window opens: a form can be filled in")

    def wrong(self, code=None, text="", until=None):
        self.problem = {"code": code, "text": text, "until": until} if code else None
        self.note(problem=(text or SAY.get(code, code)) if code else None)

    def stops(self, e, again=0):
        """What stops one line stops them all: a limit, nobody logged in, no LibreOffice. GradHarbour hears it first, so what was asked for goes back to it at once.
        Then every line ends. again: it is tried again after so many seconds, when nothing says how long it takes."""
        with self.talks:
            if self.halt:
                return
            until = e.until or (time.time() + again if again else None)
            self.wrong(e.code, e.text, until)
            self.due = until or 0
            with contextlib.suppress(Away, Gone):
                self.beat()
            self.halt = lambda: Trouble(e.code, e.text, until)   # never Rests: a line would go on with the other one of the two

    def show(self, now=False):
        """home/now.json, for the app on this computer: every customer in work with the role and the step (lines), and the first of them once more on top. It is written
        when something changes (now) and once a minute besides: when "at" is older, nobody works here."""
        with self.guard:
            if not self.shows or not now and time.monotonic() - self.written < 60:
                return
            self.written = time.monotonic()
            lines, paused = [x.now for x in self.lines if x.now["step"]], self.works == "paused" or (self.home / "paused").exists()
            p, waits = None if paused else self.problem, "An owner has to allow this computer first" if self.state.get("state") == "waiting" else self.word
            text = "" if lines or paused else p and (p["text"] or SAY.get(p["code"])) or self.state.get("away") or waits
            with contextlib.suppress(OSError):
                write(self.home / "now.json", json.dumps({"at": iso(time.time()), "state": "works" if lines else "paused" if paused else "waits", **{k: (lines or [IDLE])[0][k] for k in IDLE},
                                                          "problem": p and p["code"], "text": text, "lines": lines}))

    @contextlib.contextmanager
    def app(self):
        """The app sees what this program does while it runs."""
        try:
            yield
        finally:
            if self.wishes:
                self.wishes.close()
            if self.shows:
                drop(self.home / "now.json")

    def version(self):
        with contextlib.suppress(OSError):
            return (CODE / "VERSION").read_text(encoding="utf-8").strip()
        return "0"

    def leave_now(self):
        return self.quitting or (self.home / "stopped").exists()

    # ---- can it work?
    def able(self):
        """What writing a CV needs. The window needs none of it: the forms, the rooms and the sign-ins go on without (desk.py)."""
        needs = ours("needs")
        try:
            self.who(True)
        except Trouble as e:
            if e.code == "claude-missing" and "claude" in needs.read(self.home)["gets"]:
                raise Trouble(e.code, needs.waits("claude")) from None
            raise
        if not office():
            raise Trouble("office-missing", needs.waits("office"))
        if shutil.disk_usage(self.home).free < 300_000_000:
            raise Trouble("other", "The disk of this computer is full")

    def command(self, *words, timeout=60):
        try:
            return subprocess.run([*(self.claude or find_claude() or ["claude"]), *words], capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, env=clean_env(), timeout=timeout, **QUIET)
        except (OSError, subprocess.TimeoutExpired):
            return None

    def agreed(self, kind):
        """May the texts of a customer go to this AI? Its person says first that it does not learn from them, in the app ("This computer"). A computer that was added
        before the app asked this was asked in its terminal: asks is not in its state. For a log-in through the app it is asked there as well (needs.py)."""
        kept = ours("needs").read(self.home)
        return kind in kept["agreed"] or not self.state.get("asks") and kind not in kept["asks"]

    def writers(self, old=0):
        """How the two that write stand here: on, asks (WHY), out or missing. old: as in minds.signed."""
        return {k: "asks" if v == "on" and not self.agreed(k) else v for k, v in ours("minds").signed(self.claude, old).items()}

    def logged_in(self):
        """Is one of the two that write ready here?"""
        return "on" in self.writers().values()

    def who(self, gpt=False, first="claude", old=0):
        """Who writes now: Claude, or ChatGPT, which reads only about a customer whom an owner switched it on for (gpt). Failed: this customer has to wait, the
        others go on. Trouble, which names both: nobody can. old: so many seconds old may be what we know of who is signed in (minds.signed)."""
        now, there = time.time(), self.writers(old)
        with self.guard:
            for k in [k for k, e in self.out.items() if e.until <= now]:
                del self.out[k]
            out = dict(self.out)
        can = [k for k in sorted(WHY, key=lambda k: k != first) if there[k] == "on" and k not in out]
        if can and (gpt or "claude" in can):
            return can[0] if gpt else "claude"
        a, b = (str(out[k]) if k in out else WHY[k].get(there[k]) or "ChatGPT is not switched on for this customer" for k in WHY)
        text, back = f"{a[0].upper()}{a[1:]}, and {b}", out.get("claude")
        if can:
            raise Failed(text, back and back.until)
        rest = min(out.values(), key=lambda e: e.until, default=None)
        if rest and (back or rest.until < now + DAY):
            raise Trouble(rest.code, text, rest.until)
        wait = [k for k, v in there.items() if v in ("out", "asks")]
        raise Trouble("claude-signed-out" if "claude" in wait else "gpt-signed-out" if wait else "claude-missing", f"{text}. {THERE}")

    def listed(self, id):
        """Did an owner switch ChatGPT on for this customer? Asked only where it could work."""
        with contextlib.suppress(Away):
            if self.writers()["chatgpt"] == "on":
                return any(p["candidateId"] == id and p.get("gpt") is True for p in self.ask("GET", "/api/agent/roster")["people"])
        return False

    # ---- the lines
    def free(self):
        """How many customers more can be worked on now: as the memory allows, and not more than the owners want at once (Operations > Control). None while everything
        ends, and none while something waits that is only done when nobody is worked on: a new program, a new key."""
        if self.halt or self.ages or self.leave_now() or self.wants_update(time.time()):
            return 0
        return max(0, min(most(), self.parallel) - len(self.lines))

    def add(self, line):
        self.lines.append(line)
        line.thread.start()

    def ended(self):
        """The lines that are over give their place to the next one. A fault of one customer lets only that one wait, and what stops all of them stands in problem."""
        for line in [x for x in self.lines if not x.thread.is_alive()]:
            self.lines.remove(line)
            e, id = line.error, line.only
            if isinstance(e, Gone):
                raise e
            if not id or isinstance(e, (Trouble, Halted)):
                continue
            if line.did:
                self.note(last=iso(time.time()))
            else:                                                # nothing to do, or it broke off: this customer waits for a better hour
                self.late[id] = getattr(e, "until", None) or time.time() + (3 * HOUR if e else HOUR)
            if line.did or e:
                self.due = 0                                     # there may be another one
        if not self.lines:
            self.halt = None

    def ends(self, why=Halted):
        """Every line ends, and we wait for it: what is ready is sent first."""
        self.halt = why
        while self.lines:
            self.lines[0].thread.join(1)
            self.show()
            with contextlib.suppress(Gone):
                self.ended()
        self.halt = None

    def new(self, said, form=False):
        """The orders of this beat that were not begun in the last ten minutes: the forms, or everything else."""
        return [o for o in said.get("orders") or [] if (o.get("kind") == "answers") == form and time.time() - self.seen.get(o["id"], 0) > 600]

    def waiting(self):
        """The customers who are due, as GradHarbour's list says it: first whose papers lie here still, then who waits longest. When only ChatGPT can work, nobody whom an
        owner did not switch it on for, and word says how many wait for Claude."""
        said, now = self.ask("GET", "/api/agent/roster"), time.time()
        self.parallel = said.get("parallel") or 8
        taken = {x.only for x in self.lines} | {x["candidateId"] for x in said.get("leases") or [] if x.get("stage") in ("find", "tailor") and x.get("agent") != self.state["name"]}
        free = [p for p in said["people"] if p["candidateId"] not in taken]
        here = [p for p in free if self.place(p["candidateId"]).exists()]
        due = [p for p in free if p not in here and p.get("autopilot") and not p.get("elsewhere") and p.get("builtToday", 0) < p.get("dailyCap", 0)
               and (ago(p.get("lookedAt")) > AGAIN or str(p.get("jobsRev") or "") > str(p.get("lookedAt") or ""))]
        due.sort(key=lambda p: p.get("lookedAt") or "")
        n = sum(p.get("gpt") is not True for p in due) if self.who(True) == "chatgpt" else 0
        self.word = f"{n} customer{' waits' if n == 1 else 's wait'} for Claude: ChatGPT is not switched on for them" if n else ""
        if n:
            due = [p for p in due if p.get("gpt") is True]
        self.leftovers({self.work, *(self.place(p["candidateId"]) for p in said["people"])})
        return [p["candidateId"] for p in here + due if self.late.get(p["candidateId"], 0) <= now]

    def begins(self, said, now):
        """A line for everybody who is next: the forms that wait, then whom the team asked for, then who is due."""
        forms, asked, busy, free = self.new(said, form=True), {}, {x.only or type(x) for x in self.lines}, self.free()
        for o in self.new(said) if free else []:
            if o["candidateId"] not in busy:                     # who is worked on already comes when that is done
                asked.setdefault(o["candidateId"], []).append(o["id"])
        looks = self.works == "auto" and now >= self.due and free > len(asked)
        text = said.get("linkedin") and free and Texts not in busy and self.late.get("linkedin", 0) <= now
        if not (forms or asked or looks or text):
            return
        self.able()
        if forms and Forms not in busy:                          # they do not wait for a free place
            self.add(Forms(self, forms))
        if text:                                                 # the customers come with the next look
            return self.add(Texts(self))
        todo = list(asked)
        if looks:
            todo += [id for id in self.waiting() if id not in asked]
            self.due = now + HOUR + random.uniform(0, 300)       # so that computers do not all come at once
        for id in todo:
            if not self.free():
                self.due = 0
                break
            self.seen.update(dict.fromkeys(asked.get(id, []), now))
            self.add(Line(self, id))

    # ---- the loop
    def wait(self, seconds):
        """Until the next look. It comes at once when a line is over, with Start or Pause in the app, and when this program has to end."""
        end = time.monotonic() + seconds
        self.show(True)
        while time.monotonic() < end and not self.leave_now() and not self.woken() and (self.home / "paused").exists() == self.paused and all(x.thread.is_alive() for x in self.lines):
            self.show()
            time.sleep(min(1, max(0.01, end - time.monotonic())))

    def woken(self):
        """Somebody pressed Start in the app (home/wake): the next look is now, and what waited for a better hour is tried again."""
        if not (self.home / "wake").exists() or not drop(self.home / "wake"):
            return False
        ours("minds").SEEN.clear()
        with self.guard:
            self.out.clear()
        self.due, self.late, self.seen = 0, {}, {}
        if self.problem and self.problem["code"] != "update":
            self.wrong()
        return True

    def turn(self):
        """One look at everything: which line is over, what GradHarbour says, and who is next. The lines work on meanwhile. Returns the seconds until the next look."""
        now, self.paused = time.time(), (self.home / "paused").exists()
        if self.state.get("state") == "waiting":
            return self.allowed()
        self.ended()
        if self.paused:
            self.problem = {"code": "other", "text": PAUSED}
        elif self.problem and (self.problem.get("text") == PAUSED or self.problem.get("until") and self.problem["until"] <= now):
            self.wrong()
        if now - self.state.get("key_seen", 0) > DAY:
            self.renew()
            window().sweep(self)
        stopped, free = bool(self.problem and self.problem["code"] != "update"), self.free()
        try:                                                     # GradHarbour hears of a pause before the lines end, so what was asked for goes back to it
            said = self.beat(0, "too") if stopped or self.works == "paused" else self.news(free)
        finally:
            if self.lines and (self.paused or self.works == "paused"):
                self.halt = self.halt or Halted
        if self.wants_update(now) and not self.lines:
            if self.update():
                self.quitting = self.restart = True
                return 0
        p = self.problem
        if p and p["code"] != "update" and not self.paused and not self.lines and (not p.get("until") or re.match("claude|gpt", p["code"])):
            with contextlib.suppress(Trouble):                   # somebody may have put it right, or logged in to the other one
                self.able()
                self.wrong()
                stopped, self.due, said = False, 0, self.news(free)
        if self.word:
            with contextlib.suppress(Trouble):
                if self.who(True) == "claude":                   # now for those who waited for Claude
                    self.word, self.due, self.late = "", 0, {}
        if not (stopped or self.works == "paused" or self.halt):
            try:
                self.begins(said, now)
            except Trouble as e:
                self.stops(e)
        return FORMS if self.lines else BEAT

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
        with lock(self.home / "worker.lock", wait or 5) as mine, self.app():     # "stop" and "status" have it for an instant too
            if not mine:
                return 0
            if not self.state.get("name") or self.leave_now():
                return 0
            self.log(f"on, version {self.version()}")
            self.note(pid=os.getpid())
            self.wrong()                                         # what the program before had to say, perhaps an older version: the first look says it again when it is still so
            self.shows = True
            self.show(True)
            if not wait:                                         # switched on again, not only a newer program: what was approved and did not begin gets its window
                self.note(filled=None)
            self.leftovers()
            icon(True)
            self.wishes = ours("wishes").all_day(self)
            ours("needs").care(self.home)
            pause = 60
            while not self.leave_now():
                try:
                    after = self.turn()
                    ours("needs").care(self.home)
                    pause = 60
                    self.note(seen=iso(time.time()), away=None)
                except Gone:
                    self.ends(Gone)
                    if drop(self.work) & drop(self.home / "lines") and (time.time() - self.state.get("refused", time.time()) >= 600 or self.state.get("state") == "waiting"):
                        self.log("this computer was taken away")
                        self.forget("This computer is not on GradHarbour's list any more. To add it again: Operations > Team > Computers.")
                        return 0
                    self.note(refused=self.state.get("refused") or time.time())
                    after = 610
                except Away as e:
                    after, pause = pause, min(900, pause * 2)
                    self.note(away=str(e))
                    self.log(str(e))
                except Exception as e:                           # whatever it is: never the end, never a loop without a pause, and never a name in the log
                    self.log(fault(e))
                    self.due, after = time.time() + HOUR, BEAT
                self.wait(after)
            self.ends()
            self.log("off")
            self.note(pid=None)
        if self.restart:
            launch("run", "--wait", "60")
        return 0

    def leftovers(self, known=()):
        """The computer was switched off in the middle: what is ready is sent, the customers are given back. known: the folders that somebody comes back to."""
        for folder in {self.work, *(self.home / "lines").glob("*")} - {x.work for x in self.lines} - set(known):
            left = Work(self, folder)
            with contextlib.suppress(Failed, Gone, Away):
                if (folder / "applyjet.db").exists():
                    left.program("run.py", "finish", "--all", "--cloud", "--failed", SWITCHED, "--json")
            with contextlib.suppress(Failed, Gone):
                left.tidy()

    # ---- the key, the program
    def renew(self):
        """A key ends after 90 days. The new one is on the disk before GradHarbour hears of it, so a lost answer locks nobody out. A line that works now has the old
        one: then the new one comes when it is done."""
        path = self.key_file()
        new = path.with_suffix(".next")
        if new.exists():
            key = self.read_key(new)
            if self.http("GET", "/api/agent/me", key=key)[0] == 200:
                os.replace(new, path)
        said = self.ask("GET", "/api/agent/me")
        self.ages = dt.datetime.fromisoformat(said["expiresAt"].replace("Z", "+00:00")).timestamp() - time.time() < RENEW
        if self.ages:
            if self.lines:
                return
            key = self.read_key(new) if new.exists() else "gha_" + secrets.token_urlsafe(32)
            self.save_key(new, key)
            self.ask("POST", "/api/agent/me/key", {"code": hashlib.sha256(key.encode()).hexdigest()})
            os.replace(new, path)
            self.ages = False
            self.log("the key was renewed")
        self.note(key_seen=time.time())

    def wants_update(self, now):
        """A version that did not work here is not tried again. One that did not arrive, or whose packages did not, is tried again some hours later."""
        return bool(self.newest and self.newest != self.version() and (self.state.get("bad") != self.newest or now >= (self.state.get("bad_until") or 1e12)))

    def update(self):
        """Load, compare, unpack beside the old one, try it, and only then use it. True when the next start is the new version."""
        said = self.ask("GET", "/api/agent/me")["app"]
        with lock(self.home / "update.lock", 300):               # the app has a button for it: the work and the app never do it at the same time
            if installed(self.home) == said["version"]:
                return True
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
        ours("needs").end(self.home)
        for path in (self.work, *(self.home / x for x in ("lines", "shared", "people", "wish-work", "window.hears", "desk.json", "mind.json", "minds.key", "needs.json")), *self.home.glob("office*"), *self.home.glob("codex*")):
            drop(path)
        for path in (self.key_file(), self.key_file().with_suffix(".next")):
            drop(path)
        write(self.state_path, json.dumps({"gone": said}))
        self.state = self.load()
        starts_with_system(False)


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


def installed(where):
    """The version that the next start uses, None when there is none."""
    with contextlib.suppress(OSError):
        return (where / "app" / "current.txt").read_text(encoding="utf-8").strip()


def did(where, *command, seconds=1200):
    """One step of installing. False: it did not work, and what the system said stands in log/setup.log."""
    try:
        r = subprocess.run(list(map(str, command)), capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, timeout=seconds, **QUIET)
        code, said = r.returncode, r.stdout + r.stderr
    except (OSError, subprocess.SubprocessError) as e:
        code, said = 1, f"{type(e).__name__} {e}"
    if code:
        write(where / "log" / "setup.log", f"{time.strftime('%Y-%m-%d %H:%M:%S')} {' '.join(map(str, command[1:4]))}: code {code}\n{said[-8000:]}\n")
    return not code


def install(where, archive, try_it=False):
    """Unpack a program that was loaded, with its packages, and make it the one in use. Returns its version."""
    with zipfile.ZipFile(archive) as z:
        version = z.read("VERSION").decode().strip()
        if not re.fullmatch(r"[0-9a-f]{12}", version) or any(n.startswith(("/", "\\")) or ".." in n.split("/") or ":" in n for n in z.namelist()):
            raise Failed("the program is not one of ours")
        there, new = where / "app" / version, where / "app" / f"{version}.new"
        drop(new)
        z.extractall(new)
    before = installed(where)
    needs = (new / "requirements.txt").read_bytes()
    mark = where / "py" / "requirements.txt"
    if python(where).exists() and pathlib.Path(sys.prefix) != where / "py" and not did(where, python(where), "-c", "import pip", seconds=120):
        drop(where / "py")                                       # the Python that it was made of is gone: a new one
    if not python(where).exists() and not did(where, sys.executable, "-m", "venv", where / "py"):
        raise Failed("Python could not be made ready here. Is the disk full?")
    if not mark.exists() or mark.read_bytes() != needs:          # only packages that are ready-made: nothing is built here, so no other program is needed
        if not did(where, python(where), "-m", "pip", "install", "--isolated", "--quiet", "--no-cache-dir", "--disable-pip-version-check", "--only-binary", ":all:", "-r", new / "requirements.txt"):
            raise Failed("The packages of the program could not be loaded from pypi.org. Is there internet?")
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
    write(where / "app" / "current.txt", version + "\n")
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


RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
PLIST = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
%s
</dict></plist>
"""


def starters():
    """What starts the work with a Mac or with Linux: {file: what stands in it}. All of them are this person's own."""
    run = [str(python()), str(home() / "start.pyw"), "run"]
    if MAC:                                                      # Interactive: the work opens the app and its browsers by itself, and as Background a Mac holds all of them back
        return {pathlib.Path.home() / "Library/LaunchAgents/com.gradharbour.computer.plist": PLIST % f"""<key>Label</key><string>com.gradharbour.computer</string>
<key>ProgramArguments</key><array>{"".join(f"<string>{html.escape(x)}</string>" for x in run)}</array>
<key>RunAtLoad</key><true/><key>StartInterval</key><integer>900</integer><key>ProcessType</key><string>Interactive</string>"""}
    line, mine = quoted(run), pathlib.Path(os.environ.get("XDG_CONFIG_HOME") or pathlib.Path.home() / ".config")
    # The first one starts it when the screen is there: only then the work can open the app by itself. The other two start it again when it ended, as on Windows.
    return {mine / "autostart/gradharbour.desktop": f"[Desktop Entry]\nType=Application\nName=ApplyJet, the work\nExec={line}\nNoDisplay=true\n",
            mine / "systemd/user/gradharbour.service": f"[Unit]\nDescription=ApplyJet, the work\n\n[Service]\nExecStart={line}\nKillMode=process\n",
            mine / "systemd/user/gradharbour.timer": f"[Unit]\nDescription=ApplyJet, the work\n\n[Timer]\nOnStartupSec={'15min' if seat() else '1min'}\nOnUnitInactiveSec=15min\n\n[Install]\nWantedBy=timers.target\n"}


def quoted(words):
    """A line for the files of Linux: a folder may have a space in its name, or a sign that means something there."""
    return " ".join('"' + re.sub(r'(["`$\\])', r"\\\1", x).replace("%", "%%") + '"' for x in words)


def quietly(*command):
    """An order to the system. When it does not know it, the rest goes on."""
    with contextlib.suppress(OSError, subprocess.SubprocessError):
        subprocess.run(list(map(str, command)), capture_output=True, stdin=subprocess.DEVNULL, timeout=60, **QUIET)


def starts():
    """Does the work start with this computer?"""
    if os.environ.get("GRADHARBOUR_HOME"):
        return (home() / "starts.txt").exists()
    if WINDOWS:
        import winreg
        with contextlib.suppress(OSError), winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN) as k:
            return bool(winreg.QueryValueEx(k, "GradHarbour"))
        return False
    return next(iter(starters())).exists()


def starts_with_system(on, ends=True):
    """Windows: the person's own Run entry, and a timer of the system that starts the work again when it ended. Mac: one LaunchAgent for both. Linux: an entry for
    the desktop, and a timer of systemd. No rights of an administrator. A made-up home (GRADHARBOUR_HOME) gets a file that says what would be done.
    ends: a Mac also ends the work that its LaunchAgent began. Not for the switch in the app, which is about the next start of the computer."""
    where, name = home(), "GradHarbour"
    line = f'"{python(window=False)}" "{where / "start.pyw"}"'
    if os.environ.get("GRADHARBOUR_HOME"):
        (write(where / "starts.txt", line if WINDOWS else "\n".join(starters().values())) if on else drop(where / "starts.txt"))
    elif WINDOWS:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN) as k:
            if on:
                winreg.SetValueEx(k, name, 0, winreg.REG_SZ, line)
            else:
                with contextlib.suppress(FileNotFoundError):
                    winreg.DeleteValue(k, name)
        quietly(*(["schtasks", "/Create", "/F", "/SC", "MINUTE", "/MO", "15", "/TN", name, "/TR", line] if on else ["schtasks", "/Delete", "/F", "/TN", name]))
    else:
        if not MAC:                                              # what was there before ends first
            quietly("systemctl", "--user", "disable", "--now", "gradharbour.timer")
        for path, text in starters().items():
            write(path, text) if on else drop(path)
        if MAC and ends:                                         # after the file: this very program may be the one that ends here
            quietly("launchctl", "bootout", f"gui/{os.getuid()}/com.gradharbour.computer")
        if MAC and on:
            quietly("launchctl", "bootstrap", f"gui/{os.getuid()}", path)
        elif not MAC:
            quietly("systemctl", "--user", "daemon-reload")
            if on:
                quietly("systemctl", "--user", "enable", "--now", "gradharbour.timer")
                if not seat():                                   # a server: it works also while nobody is logged in there
                    quietly("loginctl", "enable-linger")


def icon(on):
    """ApplyJet among the programs of this person, with our picture: in the Start menu of Windows, in ~/Applications of a Mac, in the menu of Linux. A made-up home
    gets a file that says what would be done."""
    where, people = home(), pathlib.Path.home()
    path = (where / "icon.txt" if os.environ.get("GRADHARBOUR_HOME") else pathlib.Path(os.environ["APPDATA"], "Microsoft/Windows/Start Menu/Programs/ApplyJet.lnk") if WINDOWS else
            people / "Applications/ApplyJet.app" if MAC else pathlib.Path(os.environ.get("XDG_DATA_HOME") or people / ".local/share", "applications/applyjet.desktop"))
    if not on:
        return drop(path)
    if path.exists() or not (seat() or path.suffix == ".txt"):
        return
    pictures = CODE / "gradharbour/window"
    with contextlib.suppress(OSError, subprocess.SubprocessError):
        if path.suffix == ".txt":
            write(path, "ApplyJet: open\n")
        elif WINDOWS:
            picture = (pictures / "logo.png").read_bytes()
            (where / "applyjet.ico").write_bytes(b"\0\0\1\0\1\0" + bytes([192, 192, 0, 0, 1, 0, 32, 0]) + len(picture).to_bytes(4, "little") + (22).to_bytes(4, "little") + picture)
            make = "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:GH_LINK); $s.TargetPath = $env:GH_PROGRAM; $s.Arguments = $env:GH_WORDS; $s.WorkingDirectory = $env:GH_HOME; $s.IconLocation = $env:GH_ICON; $s.Save()"
            subprocess.run(["powershell", "-NoProfile", "-Command", make], capture_output=True, timeout=60, **QUIET, env={**os.environ, "GH_LINK": str(path), "GH_PROGRAM": str(python(window=False)),
                           "GH_WORDS": f'"{where / "start.pyw"}" open', "GH_HOME": str(where), "GH_ICON": str(where / "applyjet.ico")})
        elif MAC:                                                # a folder that a Mac takes for a program: what it starts is one line for the shell
            new, picture = path.with_name("ApplyJet.new"), (pictures / "logo-512.png").read_bytes()
            drop(new)
            write(new / "Contents/MacOS/ApplyJet", f"#!/bin/sh\nexec {shlex.quote(str(where / 'gradharbour'))} open\n")
            os.chmod(new / "Contents/MacOS/ApplyJet", 0o755)
            write(new / "Contents/Info.plist", PLIST % "\n".join([*(f"<key>{k}</key><string>{v}</string>" for k, v in (("CFBundleName", "ApplyJet"), ("CFBundleExecutable", "ApplyJet"), ("CFBundleIconFile", "ApplyJet"),
                  ("CFBundleIdentifier", "com.gradharbour.applyjet"), ("CFBundlePackageType", "APPL"), ("CFBundleShortVersionString", "1.0"))), "<key>LSUIElement</key><true/>",
                  "<key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>"]))     # else a Mac with Apple's chip asks for its old Intel helper first
            (new / "Contents/Resources").mkdir()
            (new / "Contents/Resources/ApplyJet.icns").write_bytes(b"icns" + (len(picture) + 16).to_bytes(4, "big") + b"ic09" + (len(picture) + 8).to_bytes(4, "big") + picture)
            os.replace(new, path)
        else:
            shutil.copyfile(pictures / "logo-512.png", where / "applyjet.png")
            write(path, f"[Desktop Entry]\nType=Application\nName=ApplyJet\nExec={quoted([str(where / 'gradharbour')])} open\nIcon={where / 'applyjet.png'}\nTerminal=false\nCategories=Office;\n")


def ours(name):
    """A file of ours that stands on this one (desk.py, minds.py). It gets this very copy of it."""
    sys.modules.setdefault("pc", sys.modules[__name__])
    if str(CODE / "gradharbour") not in sys.path:
        sys.path.insert(0, str(CODE / "gradharbour"))
    return importlib.import_module(name)


def window():
    """The ApplyJet window."""
    return ours("desk")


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
    """What the line starts. The app comes first: what it needs to write CVs is loaded and asked for there, where a person sees it (needs.py)."""
    pc, ticket = Computer(), os.environ.pop("GRADHARBOUR_TICKET", "")
    line, needs = ticket, ours("needs")                          # line: it goes on telling after the ticket was used
    drop(pc.home / "stopped")
    pc.home.mkdir(parents=True, exist_ok=True)
    pc.note(url=a.url.rstrip("/"))
    print("Getting the program ready.", flush=True)
    with contextlib.suppress(OSError):                           # a worker that runs already ends, and starts again below
        (pc.home / "stopped").touch()
    with lock(pc.home / "worker.lock", 90) as free:
        if not free:
            drop(pc.home / "stopped")                            # it goes on with its work
            return ends(pc, line, "program", "This computer is at work just now. Try again in a few minutes, or run: gradharbour stop")
        try:
            version = install(pc.home, a.zip)
        except (Failed, OSError, zipfile.BadZipFile) as e:
            drop(pc.home / "stopped")
            return ends(pc, line, "program", e if isinstance(e, Failed) else f"The program could not be installed ({type(e).__name__}). Is the disk full?")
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
    needs.begins(pc.home, line)
    starts_with_system(True)
    launch("run")                                                # it also makes the icon: that takes a while on some computers, and nobody waits for it here
    return opens(pc, line)


def ends(pc, line, step, text, asks=False):
    """One clear sentence, here and in Operations."""
    tell(pc, line, step, text, asks)
    print(f"{text}")
    return 1


def opens(pc, line, seconds=60):
    """The app opens in front of whoever pasted the line."""
    if pc.state.get("state") == "waiting":
        print("An owner has to allow this computer first. After that it goes on by itself.")
    if not seat():
        ours("needs").terminal(pc.home)
        print(f"There is no screen here, so there is no window, and this computer works all the same. To write CVs it needs your Claude. Run this now:\n  {shlex.quote(str(pc.home / 'gradharbour'))} login")
        return 0
    if not window().find_chrome():
        return ends(pc, line, "window", f"ApplyJet opens in Google Chrome, and there is none here. Install it from google.com/chrome, then open ApplyJet {MENU}.", True)
    sign, before = pc.home / "window.on", window().is_open(pc.home)
    drop(sign)
    launch("window")
    end = time.monotonic() + seconds
    while not (before or sign.exists()) and time.monotonic() < end:
        time.sleep(0.2)
    if not before and not sign.exists():
        return ends(pc, line, "window", f"ApplyJet is installed, and its window did not open. Open it {MENU}.", True)
    tell(pc, line, "window")
    print("ApplyJet is open. You can close this window.")
    return 0


def join(pc, ticket, version):
    """This computer makes its own key and sends only the code of it. The key is on the disk before, so a lost answer costs nothing."""
    path, before = pc.key_file("joining"), pc.key_file() if pc.state.get("ticket") else None       # before: it waits for an owner already, with this key
    key = pc.read_key(path) or before and pc.read_key(before) or "gha_" + secrets.token_urlsafe(32)
    pc.save_key(path, key)
    for n in range(5):
        try:
            status, said = pc.http("POST", "/api/agent/join/" + ticket, {"code": hashlib.sha256(key.encode()).hexdigest(), "label": (platform.node() or "Computer").split(".")[0][:40], "app": version, "system": SYSTEM})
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
    pc.note(name=said["name"], state="waiting" if said["state"] == "waiting" else "on", ticket=ticket if said["state"] == "waiting" else None, key_seen=time.time(), gone=None, asks=True)
    os.replace(path, pc.key_file())
    if before and before != pc.key_file():
        drop(before)


def tries(pc, kind):
    """One of the two that write answers a made-up advert. Returns what is wrong, None when it works."""
    folder = pc.work / "empty"
    talk = ours("minds").ChatGPT(folder, pc.look, 180) if kind == "chatgpt" else None
    try:
        with talk or Talk(pc.claude or find_claude() or ["claude"], folder, pc.look, 180) as talk:
            got = parts(talk.ask(EXAMPLE + "\nAfter the last part comes the line === END ===")).get("EVALUATION", "")
        good = re.search(r"SCORE\W*:?\W*[1-5]", got) and re.search(r"VERDICT", got)
        return None if good else f"{talk.name} answered, but not in the right shape. The work begins all the same, and every CV is checked"
    except (Trouble, Failed) as e:
        return str(e)
    finally:
        drop(folder)


def test(pc):
    """A made-up advert for everybody who can write here."""
    can, good = [k for k, v in pc.writers().items() if v == "on"], False
    for kind in can:
        wrong = tries(pc, kind)
        good = good or not wrong
        print(wrong or f"{ours('needs').LABEL[kind]} works on this computer.")
    if not can:
        with contextlib.suppress(Failed):
            try:
                pc.who(True)
            except Trouble as e:
                print(e)
    return 0 if good else 1


def login(pc):
    """Claude for a computer without a screen, in this terminal: its maker's installer, its maker's log-in, the question about learning, and the test. With a screen the app does it."""
    needs, said = ours("needs"), 0
    if not find_claude():
        needs.wants(pc.home, "claude")
    while not find_claude():
        needs.care(pc.home)
        now, wrong = needs.coming(pc.home), needs.read(pc.home)["wrong"].get("claude")
        if wrong:
            print(f"Claude: {wrong['text']}")
            return 1
        if now and time.monotonic() - said > 10:
            said = time.monotonic()
            print(f"{needs.LABEL[now['what']]} is on its way" + (f", {now['done'] / 1e6:.0f} of {now['size'] / 1e6:.0f} MB" if now.get("size") else ""), flush=True)
        time.sleep(1)
    minds = ours("minds")
    if minds.state("claude", find_claude()) != "on":
        print("Log in to Claude with your own account. This is the program of its maker: ApplyJet does not see what you type there.", flush=True)
        with contextlib.suppress(OSError):
            subprocess.run([*find_claude(), "auth", "login"], env=clean_env())
        if minds.state("claude", find_claude()) != "on":
            print("Nobody is logged in to Claude yet. Run the same line again.")
            return 1
        needs.logged_in(pc.home, "claude")
    needs.tell(pc.home, "login")
    if not pc.agreed("claude"):
        enter("\nCustomers' CVs go through your Claude account. Switch off \"Help improve Claude\" at claude.ai/settings/data-privacy-controls. On a Team plan that is not needed. Press Enter when it is off.")
        needs.agrees(pc.home, "claude")
    wrong = tries(pc, "claude")
    needs.tell(pc.home, "test", wrong)
    print(wrong or "Claude works on this computer.")
    if not wrong:
        needs.works(pc.home, "claude")
    (pc.home / "wake").touch()
    return 1 if wrong else 0


def status(pc):
    s = pc.load()
    if s.get("gone") or not s.get("name"):
        print(s.get("gone") or "This computer is not on the team. Paste the line from Operations > Team > Computers.")
        return 1
    with lock(pc.home / "worker.lock") as free:
        on = not free
    now = ours("needs").coming(pc.home)
    print("\n".join(x for x in (
        f"{s['name']}: " + ("waits for an owner to allow it" if s.get("state") == "waiting" else "stopped, until: gradharbour start" if (pc.home / "stopped").exists() else
                            "paused on this computer, until: gradharbour resume" if (pc.home / "paused").exists() else "on" if on else "off. It starts with the computer, or with: gradharbour start"),
        s.get("problem"), s.get("away"), f"{ours('needs').LABEL[now['what']]} is on its way" if now else None,
        f"Last sign: {s['seen']}" if s.get("seen") else None, f"Last customer finished: {s['last']}" if s.get("last") else None, f"Program: {pc.version()}") if x))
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
    ours("needs").end(pc.home)
    icon(False)
    with lock(pc.home / "worker.lock", 60):
        if pc.state.get("name"):
            pc.leftovers()
            with contextlib.suppress(Gone, Away):
                pc.ask("DELETE", "/api/agent/me")
        pc.forget("This computer was taken off the team.")
    for path in pc.home.iterdir():
        if path.name not in ("py", "python", "worker.lock", "gradharbour.cmd"):   # this program runs with the first two, and Windows still reads the last one: they go below
            drop(path)
    print("Everything of GradHarbour is off this computer, and so are the Python and the LibreOffice that came with it. Claude stays, and what was here before.", flush=True)
    if WINDOWS and pathlib.Path(sys.executable).is_relative_to(pc.home):          # this Python can't delete itself
        subprocess.Popen(f'cmd /c for /l %i in (1,1,20) do @(ping -n 3 127.0.0.1 >nul & rmdir /s /q "{pc.home}" 2>nul & if not exist "{pc.home}" exit)', cwd=pc.home.parent, **QUIET)
    else:
        drop(pc.home)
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
                       ("resume", "work again"), ("test", "ask the AI about a made-up advert"), ("wishes", "how fast the AI answers a wish in the app, about somebody made up"), ("login", "log in to Claude in this terminal, where there is no screen"),
                       ("get", "what is missing to write CVs: LibreOffice, Claude"), ("update", "the newest program, now"), ("remove", "take everything of GradHarbour off this computer")):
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
    if a.cmd == "get":
        return ours("needs").main()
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
        print("Paused. What is ready is sent first.")
    elif a.cmd == "resume":
        drop(pc.home / "paused")
        (pc.home / "wake").touch()
        print("It goes on.")
    elif a.cmd == "test":
        return test(pc)
    elif a.cmd == "login":
        return login(pc)
    elif a.cmd == "wishes":
        ours("wishes").trial()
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
