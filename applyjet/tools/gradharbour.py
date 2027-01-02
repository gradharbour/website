r"""gradharbour.py: ApplyJet does the job work for GradHarbour's customers, through GradHarbour's own door: the agent link
(/api/agent/*, contract: ../docs/AGENT-LINK.md in the website's repo). GradHarbour's database is never touched.

  python tools/gradharbour.py check                     does the key work, who is on the list, who is a client here (only reads)
  python tools/gradharbour.py roster [--save]           customers with a live service become clients; who left the list is paused
  python tools/gradharbour.py pull <client>|--all       settings, facts, wishes, answers, roles, decisions and employer news to us
  python tools/gradharbour.py push <client>|--all [--send] [--job <application id> ...]
                                                        roles, their scores, CVs, applications, results, emails, closed jobs to GradHarbour
  python tools/gradharbour.py run-report <client> [--send]    the numbers since the last report for GradHarbour's team
  python tools/gradharbour.py deliver <client> <service> --status in_progress [--send]    how far the LinkedIn work or another service is
  python tools/gradharbour.py connections <client>            the customer's job accounts, never a password

roster, push, run-report and deliver only show what would happen until --save or --send is added. Every command takes --json.
The whole hour of work is one command: python gradharbour/run.py start (docs/gradharbour.md).
Exit code 1: something failed or was refused. Run the same command again: nothing is ever saved twice.

The key: GRADHARBOUR_URL and GRADHARBOUR_AGENT_KEY in the environment, else %USERPROFILE%\.gradharbour\agent.env (with --agent NAME
.gradharbour\agents\NAME.env), the same file the older toolkit used. It stays outside every repo and is never printed.

How customers are kept apart: every call goes through one Person, which carries one id and one email; files come only from
that client's own folder (tools/ws.py); what GradHarbour already has is remembered per client and job (Store.remote).
Where the data is: this tool works in the database (tools/db.py), the job tools in the client's folder. tools/clients.py makes
both the same, before and after. In plain words, with the daily routine: docs/gradharbour.md.
"""
import argparse
import base64
import contextlib
import datetime as dt
import hashlib
import http.client
import io
import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor, wait

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.append(os.path.join(os.path.dirname(sys.path[0]), "gradharbour"))
import ats_hound  # noqa: E402
import batch  # noqa: E402
import clients  # noqa: E402
import config  # noqa: E402
import db  # noqa: E402
import guard  # noqa: E402
import humanize_check  # noqa: E402
import pagecount  # noqa: E402
import profile  # noqa: E402  tools/profile.py
import resume_audit  # noqa: E402
import run_schedule  # noqa: E402
import few  # noqa: E402  gradharbour/few.py
import own_words  # noqa: E402  gradharbour/own_words.py
import same_words  # noqa: E402  gradharbour/same_words.py
import truth  # noqa: E402  gradharbour/truth.py
import world  # noqa: E402
import ws  # noqa: E402

CONN = ACTOR = "gradharbour"         # our name for this connection in the database, and in its change feed
SCHEMA = "gradharbour.applyjet.push.v3"
KINDS = ("match", "evaluation", "cv", "application", "status", "email", "close")      # the order GradHarbour asks for
STAGE = {"match": "find", "cv": "tailor", "deliverable": "tailor", "application": "apply", "status": "track", "email": "track", "close": "track"}
SERVICES = {"match": ("application-support", "job-search"), "cv": ("application-support",), "application": ("application-support",)}
SERVICES["evaluation"] = SERVICES["match"]
FEW, EVALS = 6, 20                   # records, and scores of roles, in one call
ATS_LOWEST = 85                      # the lowest score where GradHarbour names none (resume.limits.ats). An owner may give one customer a lower one there, and the website refuses what is under it
MOST_PDF, MOST_DOCX, MOST_LETTER, MOST_FACTS = 5 * 1024 * 1024, 2 * 1024 * 1024, 6000, 60000
MOST_ADVERT = 60000                                              # characters of the text of an advert
LEASE = 3600                         # seconds a step at GradHarbour is ours; taken again when less than two minutes are left
CLAIM = 900                          # seconds a client is ours in our own database
WAITS = (1, 3, 9)                    # seconds before another try after no answer or an error of the server itself
STOP = threading.Event()             # Ctrl+C: every customer ends the current call, gives the leases back and stops
OFFICE = threading.Lock()            # LibreOffice needs a lot of memory: one PDF at a time

SENT = ("applied", "interview", "offer", "rejected")        # our statuses that mean: an application went out
NEWER = "GradHarbour has another CV for this role already|the team approved this role with"      # what cv() says when ours came too late
ENDED = ("closed", "skipped", "dropped")                    # ... and: no more work on this job
HOLDS_DAYS = 90                                             # so long an application without an answer counts as open at its employer
THEIRS = {"applied": "submitted", "interview": "interview", "offer": "offer", "rejected": "rejected", "dropped": "withdrawn"}
OURS = {v: k for k, v in THEIRS.items()}
NEWS = {"received": ("Acknowledgement", "neutral"), "assessment": ("Assessment", "positive"), "interview": ("Interview", "positive"),
        "offer": ("Offer", "positive"), "rejection": ("Rejection", "negative"), "info": ("Action", "neutral")}      # as tools/gmail_scan.py
NEEDS_PERSON = (("unreadable", r"^unreadable"), ("captcha", r"captcha"), ("code", r"\b(code|otp)\b"), ("sign-in", r"\b(sign|log)[ -]?in\b"), ("account", r"\baccount\b"),
                ("unreadable", r"unreadable|can.?not (read|open)|blocked"))
NOT_TAKEN = "GradHarbour did not take the finished CV"        # and why: the words of GradHarbour itself
# What our program could not do for a role, and not what a person has to do at the employer: a CV that the checks or GradHarbour refused, facts that are too thin, an
# advert it could not read. A newer program tries such a role once more, and GradHarbour itself forgets the first two when the customer's facts or settings change.
OUR_LIMIT = (("fact", re.compile(re.escape(truth.THIN))), ("cv", re.compile("The CV failed our checks|" + NOT_TAKEN)), ("form", re.compile(r"unreadable")))
COMPANY_WORDS = re.compile(r"\b(the|ltd|limited|plc|inc|incorporated|llc|llp|gmbh|corp|corporation|company|co|group|ireland|irl|dac|uc)\b")
EMPTY = (None, "", [], {})
WITH_TEAM = batch.READY + ": with GradHarbour's team now"       # so no worker opens the form, and tools/batch.py counts the job as ready
WITHDRAWN = "Application Support is stopped for this customer at GradHarbour: stop all work for them"
PAUSED = "the team has paused the daily work for this customer at GradHarbour"
# Refusals that are about the person or the moment, not about one record: then the record waits. Every other refusal of this kind (409)
# is final, so the record is kept as ignored and never sent again.
ABOUT_THEM = re.compile(r"\bfor them\b|lease for this person first|not switched on|not on\.|has not approved", re.I)
# why a job was left out, by the words of the reason, for the numbers of a run; every other reason is the fit
LEFT_OUT = (("right-to-work", r"right to work|work permi|\bvisa\b|sponsor|citizenship|asks for stamp"), ("language", rf"\blanguage|fluent|native speaker|\basks for (?:{'|'.join(world.LANGS)})\b"), ("closed", r"\bclosed\b|no longer (open|listed)|\bfilled\b"),
            ("duplicate", r"duplicate|already (applied|tracked)|the same job"), ("job-board", r"job.?board|\bagency\b"), ("ats", r"\bats\b"))
DELIVER = {"cv": "tailored CVs", "linkedin": "LinkedIn", "cover-letter": "cover letters", "interview": "interview preparation"}
KEY = re.compile(r"gha_[A-Za-z0-9_-]{43}")
AGENT = re.compile(r"[a-z][a-z0-9-]{1,39}")
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


class LinkError(Exception):
    """A setting or a call that did not work, in plain words. status: the HTTP status, None when there was no answer."""

    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class Gone(LinkError):
    """The person asked for deletion, or GradHarbour does not know them any more."""


class Waits(Exception):
    """This piece of work can't go now; the message says why. Everything else goes on."""


class Stopped(Exception):
    """Ctrl+C."""


# ------------------------------------------------------------------ the door ------
def settings(agent=None):
    """(address, key, where they came from). The rules of the older toolkit's link.py: the environment first, then the key file."""
    env = os.environ
    url, key = env.get("GRADHARBOUR_URL"), env.get("GRADHARBOUR_AGENT_KEY")
    if url and key:
        return url, key, "the environment"
    agent = agent or env.get("GRADHARBOUR_AGENT")
    if agent and not AGENT.fullmatch(agent):
        raise LinkError("An agent name has 2 to 40 small letters, digits or hyphens and starts with a letter.")
    path = pathlib.Path(env.get("USERPROFILE") or os.path.expanduser("~"), ".gradharbour", *(["agents", f"{agent}.env"] if agent else ["agent.env"]))
    if not path.is_file():
        raise LinkError(f"There is no agent key on this computer yet. The owner makes one at GradHarbour (Operations > Team > Keys for ApplyJet and Scrape Studio) "
                        f"and saves it themselves in {path}. See ../docs/APPLYJET.md.")
    if path.resolve().is_relative_to(pathlib.Path(ws.CODE).resolve()):
        raise LinkError(f"{path} is inside this repo. Keep the key outside every repo.")
    saved = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        name, eq, value = line.strip().partition("=")
        if eq and not name.startswith("#"):
            saved[name.strip()] = value.strip().strip("\"'")
    return url or saved.get("GRADHARBOUR_URL"), key or saved.get("GRADHARBOUR_AGENT_KEY"), str(path)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The key goes to the address in the settings and nowhere else."""

    def redirect_request(self, *args):
        return None


class Link:
    """GradHarbour's agent link."""

    def __init__(self, url, key, source=""):
        try:
            u = urllib.parse.urlsplit((url or "").strip())
            u.port  # noqa: B018  raises on a wrong port
        except ValueError:
            u = urllib.parse.urlsplit("")
        local = u.hostname in ("127.0.0.1", "localhost")
        if not u.hostname or not (u.scheme == "https" or local and u.scheme == "http") or u.username or u.password or u.query or u.fragment:
            raise LinkError("GRADHARBOUR_URL must look like https://gradharbour.com (http only for a test server on this computer).")
        if not KEY.fullmatch(key or ""):
            raise LinkError("GRADHARBOUR_AGENT_KEY is not an agent key: gha_ and 43 more characters, copied in one piece.")
        self.url, self._key, self.source = url.strip().rstrip("/"), key, source
        self._open = urllib.request.build_opener(_NoRedirect, *([urllib.request.ProxyHandler({})] if local else [])).open

    def __repr__(self):
        return f"Link({self.url!r})"

    def call(self, method, path, body=None, data=None, headers=None, waits=None, raw=False, timeout=120, heads=None):
        """One call; raw: the answer is a file; heads: a list that gets the headers of the answer. No answer and errors of the server itself are tried again after a short wait. That is
        safe: every record carries its own key, so GradHarbour knows it when it comes twice."""
        h = {"Authorization": "Bearer " + self._key, "Accept": "application/json", "User-Agent": "ApplyJet-GradHarbour/1", **(headers or {})}
        if body is not None:
            data, h["Content-Type"] = json.dumps(body, ensure_ascii=False).encode(), "application/json"
        for pause in (*(WAITS if waits is None else waits), None):
            after = 0
            try:
                with self._open(urllib.request.Request(self.url + path, data, h, method=method), timeout=timeout) as r:
                    answer = r.read()
                    if heads is not None:
                        heads.append(r.headers)
                break
            except urllib.error.HTTPError as e:
                problem, after = self._refused(e)
            except (OSError, http.client.HTTPException) as e:
                problem = LinkError(f"No answer from GradHarbour ({plain(getattr(e, 'reason', e))}). Check the internet connection. "
                                    "Nothing is lost: run the same command again.")
            if pause is None or after is None:
                raise problem from None
            if STOP.wait(max(pause, after)):
                raise Stopped from None
        try:
            return answer if raw else json.loads(answer or b"{}")
        except ValueError:
            raise LinkError(f"The answer of {self.url} does not come from the agent link. Check GRADHARBOUR_URL.") from None

    def _refused(self, e):
        """The problem in plain words, and after how many seconds another try can help (None: it can't)."""
        try:
            said = json.loads(e.read() or b"{}").get("error")
        except (ValueError, AttributeError, OSError):
            said = None
        said, code = plain(said or e.reason).replace(self._key, "(the key)"), e.code
        if code >= 500:
            return LinkError(f"GradHarbour has a problem of its own ({code}: {said}) Nothing is lost: run the same command again later.", code), 0
        if code == 429 and re.fullmatch(r"[1-5]?\d", e.headers.get("Retry-After") or ""):
            return LinkError(said, code), int(e.headers["Retry-After"])
        if code == 401:
            said += " An owner makes a new key at GradHarbour: Operations > Team > Keys for ApplyJet and Scrape Studio."
        elif code < 400:
            said = "GradHarbour sent us on to another address, and the key only goes to the one in GRADHARBOUR_URL. Check that address."
        return LinkError(said, code), None


class Person:
    """One customer of GradHarbour. Every call made here carries this id and this email, so it can't reach anybody else's file."""

    def __init__(self, link, id, email, alive=lambda: None):
        self.link, self.id, self.email, self.alive = link, id, email, alive
        self.who = {"candidateId": id, "email": email}
        self.held = {}                         # step -> until when it is ours
        self.kept = set()                      # steps that a run took at its start and gives back at its end (gradharbour/run.py)

    def read(self, part="", raw=False, heads=None):
        """What GradHarbour knows about this person. Parts of their own: /connections (their job accounts) and /cv (a file)."""
        return self.link.call("GET", f"/api/agent/people/{urllib.parse.quote(self.id, safe='')}{part}", headers={"X-Candidate-Email": self.email}, raw=raw, heads=heads)

    def lease(self, kind):
        """Make sure the step for this kind of record is ours: one agent per person and step at a time."""
        if STOP.is_set():
            raise Stopped
        self.alive()
        stage = STAGE[kind]
        if self.held.get(stage, 0) - time.monotonic() < 120:
            self.link.call("POST", "/api/agent/leases", {**self.who, "stage": stage, "seconds": LEASE})
            self.held[stage] = time.monotonic() + LEASE

    def release(self):
        for stage in [x for x in self.held if x not in self.kept]:
            with contextlib.suppress(LinkError, Stopped):      # without an answer it ends by itself after an hour
                self.link.call("POST", "/api/agent/leases/release", {**self.who, "stage": stage}, waits=(1,))
            del self.held[stage]

    def sync(self, kind, records):
        """Send records of one kind, FEW in a call; one result for each, in the same order. A record may name a kind of its own: a job that
        was applied for goes with its application, in one call. What did not fit into a call (503) goes again at once."""
        self.lease(kind)
        sent, out = [{"kind": kind, **self.who, **r} for r in records], {}
        left = sent
        while left:
            part, left = left[:FEW], left[FEW:]
            results = self.link.call("POST", "/api/agent/sync", {"schema": SCHEMA, "records": part}).get("results") or []
            if [r.get("key") for r in results] != [r["key"] for r in part]:
                raise LinkError("GradHarbour's answer does not belong to what was sent, so nothing was marked as done. Run the same command again.")
            full = [r for r, x in zip(part, results) if x["state"] == "rejected" and x.get("status") == 503]
            if len(full) == len(part):
                raise LinkError("GradHarbour has no room for these records now. Nothing is lost: run the same command again later.", 503)
            out.update({x["key"]: x for x in results})
            left = full + left
        return [out[r["key"]] for r in sent]

    def file(self, method, path, data, name, type, headers=()):
        """Send one file of a tailored CV."""
        self.lease("cv")
        return self.link.call(method, "/api/agent/cv" + path, data=data, headers={
            "X-Candidate-Id": self.id, "X-Candidate-Email": self.email, "Content-Type": type, "X-Content-SHA256": sha(data),
            "X-Filename": urllib.parse.quote(name, safe=""), **dict(headers)})


def sha(data):
    return hashlib.sha256(data if isinstance(data, bytes) else data.encode()).hexdigest()


def record_key(person_id, kind, url, extra=""):
    """The contract's key of a record. The older toolkit made the same one, so a job sent by both is known as the same job."""
    return sha(f"v2|{person_id}|{kind}|{db.link_key(url)}{extra}")[:32]


def plain(text, most=300):
    """One line without control characters, at most `most` characters the way GradHarbour (JavaScript) counts them."""
    line = " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", str(text or "")).split())
    return line.encode("utf-16-le")[:2 * most].decode("utf-16-le", "ignore").strip()


def employer(name):
    """An employer's name for comparing, by GradHarbour's rule: "Initech (Ireland) Ltd." is Initech."""
    return re.sub(r"[^a-z0-9]", "", COMPANY_WORDS.sub(" ", str(name or "").lower().replace("&", " and ")))


def full(apps, job, most):
    """True while so many other roles of the customer are open at the employer of this one that its first CV waits (gh.at_employer). Open is
    one that was applied for and is not over, or one whose CV is ready. An application without an answer holds its place for 90 days, and one
    that the team closed, or whose approval the customer took back, holds none. The same count as employerFull in GradHarbour's server."""
    at = employer(apps[job].get("company"))
    if not at or most == "none" or apps[job].get("gates_passed"):
        return False
    since = (dt.date.fromisoformat(ws.today()) - dt.timedelta(days=HOLDS_DAYS)).isoformat()

    def is_open(d):
        there, status = (d.get("external") or {}).get(CONN) or {}, d.get("status")
        if there.get("over") or status == "rejected" or status in ENDED:
            return False
        if status in SENT:
            return status != "applied" or (d.get("date") or since) >= since
        return bool(d.get("gates_passed")) and not there.get("withdrawn")

    return sum(employer(d.get("company")) == at and is_open(d) for id, d in apps.items() if id != job) >= most


def irish_day(time_text):
    return db.moment(time_text).astimezone(run_schedule.tz()).date().isoformat()


# ------------------------------------------------------------------ who ------------
def linked(store):
    """{client: {"id", "email"}} for every client who is a customer of GradHarbour."""
    out, seen = {}, {}
    for c in store.clients():
        g = (c.get("external") or {}).get(CONN) or {}
        if g.get("id") and g.get("email"):
            if g["id"] in seen:
                raise LinkError(f"{seen[g['id']]} and {c['id']} are linked to the same GradHarbour person. Take the link off one of them first.")
            seen[g["id"]], out[c["id"]] = c["id"], g
    return out


def meet(link, store, cid):
    """The client's Person and everything GradHarbour knows about them. Stops when the answer is about somebody else."""
    g = linked(store)[cid]
    person = Person(link, g["id"], g["email"])
    try:
        ctx = person.read()
    except LinkError as e:
        if e.status == 404:
            raise Gone(f"GradHarbour knows nobody with the id and email we keep for {cid}: their account is gone, or the link in our record is "
                       f"wrong. If it is gone, delete them here too: python tools/clients.py delete {cid} --yes", 404) from None
        raise
    p = ctx.get("person") or {}
    if p.get("candidateId") != g["id"] or str(p.get("email")).lower() != g["email"].lower():
        raise LinkError(f"GradHarbour answered about another person than {cid}. Nothing was read or sent.")
    if p.get("deleting"):
        raise Gone(f"{p.get('name') or cid} asked GradHarbour to delete their data. Stop all work for them and delete them here now: "
                   f"python tools/clients.py delete {cid} --yes")
    return person, ctx


def fresh(have, base, new):
    """The values of `new` that may be saved over `have`: they changed at GradHarbour since the last time (base), and nobody
    changed them here."""
    return {k: v for k, v in new.items() if v not in EMPTY and v != have.get(k) and v != base.get(k)
            and (have.get(k) in EMPTY or have.get(k) == base.get(k))}


def remember(store, cid, col, id, remote_id, base):
    store.set_remote(cid, CONN, col, id, remote_id, sha(db.dumps(base))[:32], base)


def save(store, cid, col, id, new, start=None, view=lambda doc: doc, along=lambda doc: {}):
    """Save in one document what GradHarbour says (start: its other fields when it is new; view: how a saved document is read; along: the
    fields that go with the ones that changed). Returns the names of what changed."""
    mark = store.remote(cid, CONN, col, id) or {}
    base, have = view(mark.get("base") or {}), view(store.client(cid) if col == "clients" else store.get(cid, col, id))
    if have:
        change = fresh(have, base, new)
    elif any(v not in EMPTY for v in base.values()):            # deleted here on purpose: then it stays deleted
        change = {}
    else:                                                       # the standard values are nobody's choice, so GradHarbour's may still replace them
        base = {**(start or {}), **base}
        change = {**(start or {}), **{k: v for k, v in new.items() if v not in EMPTY}}
    if change:
        full = {**change, **along({**(have or {}), **change})} if {"places", "way"} & {*new} & {*change} else change
        clients.save(store, id, **full) if col == "clients" else store.put(cid, col, {"id": id, **full}, ACTOR)
    if any(base.get(k) != v for k, v in new.items()):
        remember(store, cid, col, id, id, {**base, **new})
    return sorted(change)


def settle(store, cid):
    """The job tools work in the client's folder and this tool in the database: make both the same (tools/clients.py). While a worker
    has the client (tools/batch.py), that is its own work, at the end of its turn. Returns what a person should know."""
    if not os.path.isdir(ws.root(cid)):
        clients.add(store, cid)                                  # known in the database only: now with a folder
    worker = next((x["worker"] for x in store.leases() if x["client"] == cid and x["step"] != CONN), None)
    if worker and ws.client() != cid:                            # a run for this client alone was started by that worker
        return [f"{worker} is at work for {cid}: what is new in the folder goes with the next run, after its turn"]
    file = ws.path("data", "settings", "schedule.json", cid=cid)
    own = ws.read_json(file) or {}
    if own.get("mode") == "auto_submit":                         # their team sends, never ApplyJet, whatever somebody wrote into the file
        ws.save_json(file, {**own, "mode": "prepare"})
    return clients.sync(store, cid)["notes"]


def run_now(store, cid):
    """The run that is at work for this customer (gradharbour/run.py): {id, started, rev, orders, step, ...}, {} when there is none."""
    return (store.remote(cid, CONN, "agent_runs", "now") or {}).get("base") or {}


def set_run(store, cid, change):
    """Change the notes of the run that is at work: change(run) alters them in place. None: there is no run any more."""
    with store.batch():                                          # several programs of one run may write at the same time
        run = run_now(store, cid)
        if change is None:
            run = {}
        else:
            change(run)
        store.set_remote(cid, CONN, "agent_runs", "now", run.get("id"), "", run)
    return run


def keep_call(store, cid, path, body):
    """Put a call into the customer's outbox. It stays there until GradHarbour has it, also when the network is away for days."""
    with store.batch():
        calls = ((store.remote(cid, CONN, "agent_runs", "outbox") or {}).get("base") or {}).get("calls") or []
        store.set_remote(cid, CONN, "agent_runs", "outbox", None, "", {"calls": [*calls, {"path": path, "body": body}][-50:]})


def send_calls(link, store, cid):
    """Send what waits in the outbox, oldest first. Every call may be sent twice. Returns the refusals: those calls are dropped."""
    refused = []
    while True:
        calls = ((store.remote(cid, CONN, "agent_runs", "outbox") or {}).get("base") or {}).get("calls") or []
        if not calls:
            return refused
        try:
            link.call("POST", calls[0]["path"], calls[0]["body"], waits=(1,))
        except LinkError as e:
            if e.status not in (400, 404, 409, 413, 422):        # no answer, a bad key or a bad day over there: it waits for the next time
                raise
            refused.append(str(e))
        store.set_remote(cid, CONN, "agent_runs", "outbox", None, "", {"calls": calls[1:]})


def record_of(ctx):
    """What GradHarbour knows for the client's record. consent_on: the day they last confirmed there what may be done for them."""
    p, form = ctx["person"], ctx.get("form") or {}
    return {"name": plain(p.get("name"), 200), "phone": plain(form.get("phone"), 60), "city": plain(form.get("city"), 120),
            "permission": permission(form, ctx.get("preferences") or {}),
            "start": min((s["purchasedOn"] for s in p.get("services") or [] if s.get("purchasedOn")), default=None),
            "consent_on": form.get("jobWantedAt") and irish_day(form["jobWantedAt"])}


# ------------------------------------------------------------------ roster ---------
def save_schedule(store, cid, new, home=""):
    """When, where and how much we work for them (settings/schedule). Returns the names of what changed. The places are read as
    tools/world.py reads them, so what a person changed here stays, also when it was changed in the old fields."""
    home = home or world.home_of(cid)
    changed, most = save(store, cid, "settings", "schedule", new, profile.SCHEDULE_DEFAULT, lambda doc: world.settle(doc, home),
                         lambda doc: {**{k: doc[k] for k in ("places", "way") if k in doc}, **world.old_with(doc, home)}), new.get("daily_target")
    if most and ((store.get(cid, "settings", "schedule") or {}).get("daily_target") or 0) > most:       # GradHarbour takes no more in a day
        store.put(cid, "settings", {"id": "schedule", "daily_target": most}, ACTOR)
        changed.append("daily_target")
    if (store.get(cid, "settings", "schedule") or {}).get("mode") == "auto_submit":                     # their team sends, never ApplyJet
        store.put(cid, "settings", {"id": "schedule", "mode": "prepare"}, ACTOR)
        changed.append("mode")
    return changed


def on_roster(link):
    """GradHarbour's list: who bought job search or applications there. People with only a LinkedIn profile or a CV, for example, are
    left out: that work is not done with ApplyJet."""
    data = link.call("GET", "/api/agent/roster")
    data["people"] = [{**p, "name": plain(p.get("name"), 200)} for p in data["people"] if any(s["service"] in SERVICES["match"] for s in p["services"])]
    return data                                                  # name: "" for somebody who has not filled in their profile there yet


def roster(link, store, save_it, data=None):
    """GradHarbour's list against our clients: [{client, name, state, why}], saved when save_it. state: new, back, changed, same,
    you (the owner), paused (by the team at GradHarbour), left (no live service: paused here), delete (they asked for it), unsure (their
    email address is on a record here, but it can't be told that it is the same person: nobody is linked, a person decides)."""
    rows, here = (data or on_roster(link))["people"], linked(store)
    known = {g["id"]: cid for cid, g in here.items()}
    people, out = ws.records(), []
    for row in rows:
        cid = known.get(row["candidateId"])
        same = [] if cid else [c for c, r in people.items() if str(r.get("email")).strip().lower() in {row["email"].lower(), apply_from(row).lower()}]
        if ws.ME in same:
            out.append({"client": ws.ME, "name": row["name"] or row["email"], "state": "you", "why": "the owner is not made a client"})
        elif same and (len(same) > 1 or same[0] in here or not same_name(people[same[0]].get("name"), row["name"])):
            out.append({"client": None, "name": row["name"] or row["email"], "state": "unsure", "why": f"{row['email']} is also on the record of "
                        + " and ".join(f"{c} ({people[c].get('name')})" for c in same) + ". Nobody was linked. Correct the wrong record, then run this again"})
        else:
            try:
                out.append(on_list(link, store, cid or next(iter(same), None), row, save_it))
            except ws.WsError as e:                              # their phone number is on another record, for example: the others go on
                out.append({"client": cid, "name": row["name"] or row["email"], "state": "unsure", "why": str(e)})
    there = {row["candidateId"] for row in rows}
    return out + [off_list(link, store, cid, g, save_it) for cid, g in here.items() if cid != ws.ME and g["id"] not in there]


def apply_from(person):
    """The address on the CV and in forms: the one the customer made only for applications, else their account's. The account's address stays
    the one that names the person in every call."""
    return person.get("applicationEmail") or person["email"]


def same_name(a, b):
    """Nora Byrne is Nora Kelly Byrne and Byrne, Nora, but not Omar Haddad."""
    a, b = set(ws.plain(a).split()), set(ws.plain(b).split())
    return bool(a and b) and (a <= b or b <= a)


def on_list(link, store, cid, row, save_it):
    """A customer with a live service: a new client, or one whose dates, limits or name may have changed. While the team has paused the
    daily work for them at GradHarbour, they are paused here too."""
    old, name, on = ws.record(cid) if cid else {}, row["name"] or row["email"], bool(row.get("autopilot"))
    was, status = (old.get("external") or {}).get(CONN) or {}, old.get("status")
    limits, mark = {"daily_target": row["dailyCap"], "weekly_target": row.get("weeklyGoal")}, {**was, "id": row["candidateId"], "email": row["email"]}
    new = {"plan": plain(", ".join(f"{s['label']} until {s['expiresOn']}" for s in row["services"]), 200),
           "end": max(s["expiresOn"] for s in row["services"] if s["service"] in SERVICES["match"])}
    back = on and status == "paused" and was.get("paused") and old.get("consent_on")        # we paused them, not a person here
    if back:
        new["status"] = "active"
    if back or status not in (None, "paused"):
        mark.pop("paused", None)
        mark.pop("new", None)
    if not old:
        mark["new"] = True                                       # paused until everything is there: see wake()
    if status == "active" and not on:
        new["status"], mark["paused"] = "paused", ws.today()
    new["external"] = {**(old.get("external") or {}), CONN: mark}
    change = {k: v for k, v in new.items() if old.get(k) != v}
    if "@" in str(old.get("name") or "") and "@" not in name:
        change["name"] = name                                    # the address only stood for a name that GradHarbour did not know yet: nobody chose it
    state = "new" if not old else "paused" if not on else "back" if back else "changed" if change else "same"
    if save_it:
        if old:
            settle(store, cid)
            if (store.get(cid, "settings", "schedule") or {}).get("mode") == "auto_submit":        # first this: only their team sends for them
                store.put(cid, "settings", {"id": "schedule", "mode": "prepare"}, ACTOR)
            clients.save(store, cid, **change)
        else:
            cid = new_client(link, store, row, name, new)
        if save(store, cid, "clients", cid, {"name": name, "email": apply_from(row)}) + save_schedule(store, cid, limits) and state == "same":
            state = "changed"
        settle(store, cid)
    return {"client": cid, "name": name, "state": state,
            "why": f"{new['plan']}; at most {row['dailyCap']} a day" + (f", goal {row['weeklyGoal']} a week" if row.get("weeklyGoal") else "")
            + ("" if on else "; the daily work is paused for them at GradHarbour, so no new work")}


def new_client(link, store, row, name, new):
    """Record and folder. Paused at first: wake() starts the work once the team has confirmed their facts and nothing is missing."""
    known = {**record_of(Person(link, row["candidateId"], row["email"]).read()), "name": name, "email": apply_from(row)}
    cid = clients.new_id(store, name.partition("@")[0])          # without a name there, theirs is the email address for now
    clients.add(store, cid, **known, **new)
    remember(store, cid, "clients", cid, cid, known)
    return cid


def off_list(link, store, cid, g, save_it):
    """A client who is not on GradHarbour's list any more: paused, and never deleted by this tool."""
    c = store.client(cid)
    try:
        p = meet(link, store, cid)[1]["person"]
        state, why = "left", "no live service for job search or applications at GradHarbour" if p["mode"] == "active" else "they switched the application service off at GradHarbour"
    except Gone as e:
        state, why = "delete", str(e)
    if save_it and c["status"] == "active":
        clients.save(store, cid, status="paused", external={**c["external"], CONN: {**g, "paused": ws.today()}})
    return {"client": cid, "name": c["name"], "state": state, "why": why}


# ------------------------------------------------------------------ pull -----------
VISA = {"citizen": "Citizen or permanent resident where they want to work", "eu-eea-uk": "EU, EEA or UK citizen", "stamp-4": "Stamp 4", "stamp-1g": "Stamp 1G", "stamp-2": "Stamp 2",
        "critical-skills": "Critical Skills Employment Permit", "general-employment": "General Employment Permit"}
NOTICE = {"immediate": "None, can start at once", "1-week": "1 week", "2-weeks": "2 weeks", "1-month": "1 month", "2-months": "2 months",
          "3-months": "3 months"}
DEGREE = {"secondary": "Secondary school", "certificate": "Certificate or diploma", "bachelor": "Bachelor's degree", "master": "Master's degree",
          "phd": "PhD"}
YES = {"yes": "Yes", "no": "No", "needs": "Yes"}
DIVERSITY = {"prefer-not": "Prefer not to say", "answer-own": "Ask the customer each time, never answer for them"}
UNSURE = clients.UNSURE              # "to be confirmed": python tools/clients.py check looks for it
DRAFT = re.compile(r" \[draft ([0-9a-f]{12})\]")


def words(text):
    return [w.strip() for w in re.split(r"[,;\n]", str(text or "")) if w.strip()]


def names(fields):
    return ", ".join(fields).replace("_", " ")


def languages(form):
    return ", ".join(f"{x['language']} ({x.get('level')})" for x in form.get("languages") or [] if x.get("language"))


def land_of(form, wishes=None):
    """(country, currency) of the form: the country it names, else Ireland; the currency of their wishes, else the one of that country."""
    said = str(form.get("country") or "").strip()
    cc = said.upper() if said.upper() in world.LANDS else next((p["cc"] for p in world.place_of(said) if p["cc"]), "") or "IE"
    return cc, str((wishes or {}).get("currency") or "").strip().upper() or world.LANDS[cc].get("cur") or "EUR"


def plan_there(ctx):
    """Where and how they want to work, in the words of our plan (tools/world.py). What they did not say is left out."""
    form, wants = ctx.get("form") or {}, looking_for(ctx)
    cc, money = land_of(form, ctx.get("preferences"))
    modes, pay = " ".join(wants["work_modes"]).lower(), str(wants["minimum_pay"] or "").replace(",", "").strip()
    known = lambda p: p["cc"] or p["area"] or p["maybe"]
    places = [p["label"] for p in world.place_of(str(form.get("locations") or "")) if known(p)]
    places += [f"{p['label']}, {world.LANDS[cc]['n']}" for x in wants["locations"] for p in world.place_of(x) if not known(p)]    # a small town
    spoken = [world.language(x["language"]) for x in form.get("languages") or [] if x.get("language")
              and not re.match(r"\W*(?:basic|beginner|elementary|a1|a2)\b", str(x.get("level") or ""), re.I)]
    # also what they say in their own words and in the facts that a person confirmed: "German (B2)" on the CV and not on the form
    more = same_words.languages_in("\n".join([confirmed(ctx), *(v for v in form.values() if isinstance(v, str))])) - {"English"}
    spoken = [*(spoken or ["English"]), *sorted(more)] if more else spoken
    return {k: v for k, v in {
        "places": list(dict.fromkeys(places)),
        "way": modes and ("onsite" if "remote" not in modes else "any" if re.search(r"hybrid|on.?site|office|person", modes) else "remote"),
        "languages": list(dict.fromkeys(filter(None, spoken))),
        "min_pay": re.fullmatch(r"\d+(\.\d+)?", pay) and float(pay) and {"amount": int(float(pay)), "currency": money, "period": "year"}}.items() if v}


def answers(form):
    """[(question, answer)] for application forms, with the questions of the older toolkit's answers.md. Only what the customer filled in."""
    f, cc, money = form.get, *land_of(form)
    said = [("Phone", f("phone")), ("City or county", f("city")), (f"Right to work in {world.the(cc)}", YES.get(f("authorised"))),
            ("Needs visa sponsorship now or in the future", YES.get(f("sponsorship"))), ("Notice period", NOTICE.get(f("noticePeriod"))),
            ("Earliest start date", f("startDate")), ("Availability", f("availability")), (f"Expected salary ({money} per year)", f("expectedPay")),
            (f"Minimum salary ({money} per year)", f("minimumPay")), ("Current job title", f("currentTitle")), ("Current employer", f("currentEmployer")),
            ("Highest education", DEGREE.get(f("educationLevel"))), ("Subject", f("educationSubject")), ("College or university", f("educationSchool")),
            ("Year finished", f("educationYear")), ("Languages and level", languages(form)), ("Willing to relocate", YES.get(f("relocate"))),
            ("Acceptable commute", f("commute")), ("Full driving licence", YES.get(f("drivingLicence"))), ("LinkedIn", f("linkedin")),
            ("Portfolio or website", f("portfolio")), ("Diversity questions", DIVERSITY.get(f("diversity"))), ("Their own saved answers", f("answers"))]
    return [(q, str(a).strip()) for q, a in said if a not in EMPTY]


def permission(form, wishes):
    """Their right to work, for the client's record. Application forms ask for it; it never goes on a resume."""
    kind, until = VISA.get(form.get("visaType")), form.get("visaExpiry")
    if not kind:
        kind, until = wishes.get("permissionType"), wishes.get("permissionEnd")
    own = plain(form.get("workRight"), 300)
    return ". ".join(x for x in (f"{kind}, valid until {until}" if kind and until else kind, own and f"In their own words: {own}") if x)


def rights(form):
    """Where they may work, as "rights" in candidate.json (tools/world.py): it decides which adverts are for them. None: not said.
    only_sponsor: an advert that says no sponsor is not for them. settled: an advert for citizens only is for them too. It is not noted as
    citizenship, because the form's "citizen" also means a permanent resident: a person answers that question of an application form."""
    if form.get("authorised") not in ("yes", "no"):
        return None
    needs, settled = form.get("sponsorship") == "needs", form.get("visaType") in ("citizen", "eu-eea-uk", "stamp-4")
    return [{"cc": land_of(form)[0], "may": form["authorised"] == "yes", **({"sponsor": True, "only_sponsor": True} if needs else {}),
             **({"sponsor": False, "settled": True} if settled and not needs else {})}]


def looking_for(ctx):
    """What the customer wants, and why the team declined roles: for finding and ranking jobs (settings/gradharbour)."""
    form, wishes, reasons = ctx.get("form") or {}, ctx.get("preferences") or {}, [m.get("declineReason") for m in ctx.get("matches") or []]
    return {"joined_on": ctx["person"].get("joinedOn"), "roles": words(form.get("roles") or (ctx.get("profile") or {}).get("targetRoles")),
            "role_family": wishes.get("roleFamily"), "keywords": words(wishes.get("keywords")), "locations": words(form.get("locations")),
            "work_modes": words(form.get("workModes")), "seniority": form.get("seniority") or wishes.get("seniority"),
            "employment_types": words(form.get("employmentTypes")), "programme_types": words(form.get("programmeTypes")),
            "industries": words(form.get("industries")), "never_apply_to": words(form.get("exclusions")),
            "minimum_pay": form.get("minimumPay") or wishes.get("minimumAnnualPay"), "currency": wishes.get("currency"),
            "declined": {r: reasons.count(r) for r in sorted(filter(None, set(reasons)))}}


def own_cv(person, heads=None):
    """The lines of the CV that the customer gave GradHarbour, None when there is none for us (or their switch for automatic work is
    off). GradHarbour's rule: read it for the facts and never keep the file. heads: a list that gets the headers, X-CV-Id says which CV it is."""
    try:
        data = person.read("/cv", raw=True, heads=heads)
    except LinkError as e:
        if e.status == 404:
            return None
        raise
    try:
        from pypdf import PdfReader
        lines = [plain(x, 500) for page in PdfReader(io.BytesIO(data)).pages for x in page.extract_text().splitlines() if x.strip()]
    except BaseException:                                        # pypdf is missing or broken (see tools/pagecount.py), or the PDF is
        lines = []
    return lines or ["(No text could be read. Open the CV in GradHarbour's Operations.)"]


def profile_parts(ctx):
    """The parts of profile/candidate.json that the search for jobs goes by (tools/companies.py), as the customer said it at GradHarbour."""
    form, wants = ctx.get("form") or {}, looking_for(ctx)
    pay, places, said = wants["minimum_pay"], wants["locations"], languages(form)
    cc, money = land_of(form, ctx.get("preferences"))
    return {"targets": wants["roles"] and {"roles": wants["roles"], "avoid_employers": wants["never_apply_to"]},
            "locations": places and {"accept": places, "search_place": places[0], "country_code": cc},
            "min_salary": pay and {"currency": money, "amount": pay, "period": "year"},
            "languages": said and {"fluent": said.split(", ")}, "rights": rights(form)}


def write_profile(store, cid, ctx):
    """profile/candidate.json: a part that is still the template's gets what the customer said, or goes away when they said nothing (then the
    tools do not filter by it). A part that a person worked on stays. Returns the names of the parts that have something new."""
    path, form = ws.path("profile", "candidate.json", cid=cid), ctx.get("form") or {}
    old, template = ws.read_json(path), ws.read_json(os.path.join(ws.CODE, "profile.template", "candidate.json"))
    if not old:                                                  # python tools/clients.py check says that it is missing
        return []
    base = (store.remote(cid, CONN, "files", "candidate.json") or {}).get("base") or {}
    keep = {k: v for k, v in old.items() if k in profile.REQUIRED_KEYS or v != template.get(k) or "<" not in json.dumps(v)}
    links = {k: re.sub(r"^https?://(www\.)?|/$", "", v or "") for k, v in
             (("linkedin", form.get("linkedin") or ctx["person"].get("linkedin")), ("website", form.get("portfolio")))}
    keep["contact"] = [x for x in keep["contact"] if "<" not in str(x.get("value")) or x.get("field") not in links]
    keep["contact"] += [{"field": k, "value": v} for k, v in links.items() if v and v != base.get(k) and k not in [x.get("field") for x in keep["contact"]]]
    parts = profile_parts(ctx)
    new = {**keep, **fresh(keep, base, parts)}
    if new != old:
        ws.save_json(path, new)
    if {**parts, **links} != base:
        remember(store, cid, "files", "candidate.json", "candidate.json", {**parts, **links})
    return [k for k in ("contact", *parts) if k in new and new[k] != old.get(k)]


def facts_draft(ctx, cv=None):
    """profile/facts.md for a new customer: what they typed on GradHarbour's forms and the lines of their own CV, under the headings that the
    checks read (gradharbour/own_words.py). Nothing is added or worked out, and work permission is left out. Each part has one mark "to be
    confirmed": the person who takes it out has read the part, and until then no tool uses a line of it."""
    p, form, theirs = ctx["person"], ctx.get("form") or {}, ctx.get("profile") or {}

    def line(label, *values):
        text = ", ".join(plain(v, 1500) for v in values if v not in EMPTY)
        return [f"- {label}: {text}"] if text else []
    typed = [plain(x, 2000) for x in str(form.get("facts") or "").splitlines() if x.strip()]
    sure = {plain(x).casefold() for x in (form.get("name"), p.get("name"), form.get("phone"), p["email"], apply_from(p)) if x}
    bare = lambda text: re.sub(r"\W+", " ", text).casefold().strip()
    cv, both = own_words.whole(cv or []), lambda text, lines: f" {bare(text)} " in f" {bare(' '.join(lines))} "
    if typed and all(both(x, typed) for x in cv):                 # the form has their CV as text: nobody has to read it twice
        cv = []
    typed = [x for x in typed if not both(x, cv)]
    lines = [x for x in [*cv, *(["Profile"] if cv and typed else []), *typed] if plain(x).casefold() not in sure and p["email"].casefold() not in x.casefold()]
    theirs_now = own_words.sort_out(lines)
    jobs = any(x.startswith("### ") for x in theirs_now["experience"])
    parts = {
        "Identity and contact": line("Name", form.get("name") or p.get("name")) + line("Location", form.get("city") or theirs.get("location"))
        + line("Phone", form.get("phone")) + line("Email", apply_from(p)) + line("LinkedIn", form.get("linkedin") or p.get("linkedin"))
        + line("Website", form.get("portfolio")) + line("Languages", languages(form)),
        "Targets": line("Roles", form.get("roles") or theirs.get("targetRoles")) + line("Level", form.get("seniority"))
        + line("Location", form.get("locations")) + line("Kind of work", form.get("workModes"), form.get("employmentTypes"))
        + line("Notice", NOTICE.get(form.get("noticePeriod"))) + line("Earliest start", form.get("startDate")),
        "Experience": line("In their own words", form.get("experience")) + (["", *theirs_now["experience"]] if theirs_now["experience"] else [])
        + ([] if jobs else ["", "- Missing: one line for each job, written like this, and under it what they did there. The checks read the titles, employers and dates from it:",
                            "  ### " + " | ".join((plain(form.get("currentTitle")) or "Title", plain(form.get("currentEmployer")) or "Company, City", "Jan 2024 - Present"))]),
        "Education": line("Highest", DEGREE.get(form.get("educationLevel")) or theirs.get("educationLevel"), form.get("educationSubject"), form.get("educationSchool"),
                          form.get("educationYear")) + theirs_now["education"],
        "Projects": theirs_now["projects"],
        "Tools really used": line("Skills they named", form.get("skills") or theirs.get("skills")) + theirs_now["tools"],
        "What else they wrote": theirs_now["other"],
    }
    head = (f"# Candidate facts: {plain(form.get('name') or p.get('name'))}\n\n**DRAFT, {UNSURE}.** From the customer's form and their own CV. Nobody has checked it and "
            f"nothing was added. Read each part and correct it, then take out its \"({UNSURE})\", and this paragraph at the end. Until then no CV goes out. A job "
            "is one line: ### Title | Company, City | Jan 2024 - Present. Work permission is left out on purpose: it is never on a CV.")
    body = "".join(f"\n\n## {h} ({UNSURE})\n\n" + "\n".join(lines or ["- Nothing yet. Ask the customer."]) for h, lines in parts.items()
                   if lines or h not in ("Projects", "What else they wrote")) + "\n"
    return f"{head} [draft {sha(head + body)[:12]}]{body}"


def confirmed(ctx):
    """The facts that a named person of the team confirmed at GradHarbour, "" when nobody has. Only these may be in a CV."""
    facts = ctx.get("facts") or {}
    return facts["text"].strip() + "\n" if facts.get("state") == "confirmed" and facts.get("text") else ""


def write_facts(store, cid, person, ctx, out):
    """profile/facts.md is a copy of the confirmed facts, each job on one line as the checks read it, and GradHarbour's text always wins. Before there are any it holds our draft. A new
    draft goes up to GradHarbour when the customer's form or their own CV has changed; a person of the team reads and confirms it there."""
    form, typed, path = ctx.get("form") or {}, sha(facts_draft(ctx)), pathlib.Path(ws.path("profile", "facts.md", cid=cid))
    old, mark, theirs = path.read_text(encoding="utf-8-sig") if path.exists() else "", store.remote(cid, CONN, "files", "facts.md") or {}, own_words.titles_first(confirmed(ctx))
    path.parent.mkdir(parents=True, exist_ok=True)
    if theirs and old != theirs:
        path.write_text(theirs, encoding="utf-8", newline="\n")
        say(out, "facts", cid, "written", f"profile/facts.md: the facts that the team confirmed (version {ctx['facts'].get('version')})")
    base, rev = mark.get("base") or {}, ctx.get("settingsRev")   # rev changes with their own CV too, so the file is not read each time
    if base and mark.get("digest") == typed and base.get("rev") == rev:
        return
    heads = []
    cv = own_cv(person, heads)
    if cv is None and not any(form.get(k) for k in ("facts", "skills", "experience", "educationSchool", "currentTitle")):
        return
    new = facts_draft(ctx, cv)
    if cv and not any(path.parent.glob("base_cv.*")):            # python tools/clients.py check wants to know where their own CV is
        path.with_name("base_cv.txt").write_text(f"The CV of {plain(ctx['person'].get('name'))} is at GradHarbour (Operations > Customers). Read it there: "
                                                 "GradHarbour's rule is that the file is never saved here.\n", encoding="utf-8", newline="\n")
    template = set(pathlib.Path(ws.CODE, "profile.template", "facts.md").read_text(encoding="utf-8").splitlines())
    empty = all(x in template or re.match(r"# Candidate facts:|- (Name|Location|Phone|Email):", x) for x in old.splitlines())
    ours = DRAFT.search(old) and sha(DRAFT.sub("", old, count=1))[:12] == DRAFT.search(old)[1]
    if not theirs and (empty or ours) and old != new:
        path.write_text(new, encoding="utf-8", newline="\n")
    known = base.get("draft") or (ctx.get("facts") or {}).get("state", "none") != "none" and sha(new)
    if known != sha(new):                                        # a draft that is there and not from this computer stays: a person may be at work in it
        try:
            person.link.call("POST", f"/api/agent/people/{urllib.parse.quote(person.id, safe='')}/facts", {"text": new[:MOST_FACTS], "cvId": heads[0].get("X-CV-Id") if heads else None},
                             headers={"X-Candidate-Email": person.email})
        except LinkError as e:
            if e.status not in (403, 409):
                raise
            return wait_for(out, "facts", cid, e)                # paused, for example: the next pull sends it
        say(out, "facts", cid, "sent", "a draft of the facts: the team reads and confirms it at GradHarbour")
    store.set_remote(cid, CONN, "files", "facts.md", "facts.md", typed, {"rev": rev, "draft": sha(new)})


# ------------------------------------------------------------------ settings -------
RHYTHM = ("min_fit", "days", "slots", "max_per_run")             # the parts of our schedule that the team sets
OUR_SITES = {"sources.sites.workable.on", "sources.sites.personio.on"}      # switches that only our own search reads (gradharbour/run.py)


# The settings that our own code reads (gradharbour/), and those that only the website reads. A new one is added here with the code that uses it.
OUR_SETTINGS = {"gh." + k for k in ("job_days", "title_only", "title_never", "at_employer", "titles", "headline", "length", "order", "summary", "skills", "bullets", "audit", "letter", "note", "sections",
                                    "jobs", "jobs_most", "day_goal", "pass", "follow_days", "formats", "format_2", "format_3")} | {f"schedule.{k}" for k in RHYTHM} | OUR_SITES
# The settings of ApplyJet that GradHarbour has, or leaves out on purpose. Every other one is new (it does not send those without a value).
SEEN = re.compile(r"resume\.(template|font|size\.\w+|page|margin\.\w+|space|name_align|heading_caps|heading_line|color2?|layout|sections\.(summary|skills|experience|projects|education|certifications)\.\w+"
                  r"|contact|contact_sep|file_name|letter_name|limits\.(pages|ats|aim|keywords))|sources\.sites\.(indeed|linkedin|greenhouse|ashby|lever|boards|workday|irishjobs|jobsie|himalayas|jobicy|weworkremotely)\.on")


def only_one_side(cid):
    """The settings that only GradHarbour's list has (unknown: this tool is older), and those that only ours has (more). Neither stops anything."""
    there = engine(cid)

    def here(key):
        with contextlib.suppress(config.ConfigError):
            config.get(key)
            return True
        return False

    def names(node, at, name=""):
        if isinstance(node, list) and node and all(isinstance(x, dict) and (x.get("id") or x.get("k")) for x in node):
            node = {x.get("id") or x["k"]: {k: v for k, v in x.items() if k in ("on", "l")} for x in node}
        if isinstance(node, dict) and node:
            for k, v in node.items():
                if not (k == "l" and at.startswith("sources.")):
                    yield from names(v, f"{at}.{k}", (node.get("l") or "") if k in ("on", "l") else str(k).replace("_", " ").capitalize())
        else:
            yield at, name

    if not there:
        return None
    with ws.acting(cid):
        ours = [x for part in ("resume", "sources") for x in names(config.cfg(part), part)]
        unknown = [k for k in there if k not in OUR_SETTINGS and not (k.startswith(("resume.", "sources.")) and here(k))]
    return {"unknown": sorted(unknown)[:20], "more": [{"key": k, "name": plain(name, 60)} for k, name in ours if k not in there and not SEEN.fullmatch(k)][:20]}


def engine(cid):
    """The team's settings for this customer (Operations > Control) as GradHarbour sent them last: {key: value}."""
    return (ws.read_json(ws.path("data", "settings", "gradharbour.json", cid=cid)) or {}).get("settings") or {}


def first_day(cid, today):
    """The first day that counts as fresh for this customer (gh.job_days), as "2027-01-02"."""
    return (today - dt.timedelta(days=int(engine(cid).get("gh.job_days") or 7))).isoformat()


def title_out(cid):
    """Does the job filter of this customer leave a title out (gh.title_only, gh.title_never)? As a function. A word counts whole, also with an "s" behind it: the website has the same rule (titleLeftOut)."""
    def line(text):
        return f" {' '.join(re.findall(r'[^\W_]+|[+#&]+', plain(text, 300).lower()))} "

    only, never = ([line(w) for w in str(engine(cid).get(f"gh.title_{k}") or "").split(",") if w.strip()] for k in ("only", "never"))

    def out(title):
        says = line(title)
        has = [any(w in says or f"{w.rstrip()}s " in says for w in words) for words in (never, only)]
        return has[0] or bool(only) and not has[1]
    return out


def team_order(cid):
    """The place of each role at GradHarbour that the team put first by hand: {its id there: 0, 1, 2} (pull_jobs)."""
    return {match: n for n, match in enumerate(ws.read_json(ws.path("data", "settings", "gradharbour-order.json", cid=cid)) or [])}


def too_old(cid):
    """The roles at GradHarbour that the job filter of the team leaves out: they get no CV unless a person asks (pull_jobs)."""
    return set(ws.read_json(ws.path("data", "settings", "gradharbour-old.json", cid=cid)) or [])


def apply_settings(store, cid, new, rev, out, writer=None):
    """The team's settings become the settings of our tools. GradHarbour's list is complete and always wins: a copy is never the master.
    A key that no tool here knows is kept, and shown to the writer with the others. writer: the texts that an owner published for the writer
    (gradharbour/truth.py, lines_of). Without one our own text counts."""
    path = ws.path("data", "settings", "gradharbour.json", cid=cid)
    old = ws.read_json(path) or {}
    writer = {k: v for k, v in writer.items() if isinstance(v, dict)} if isinstance(writer, dict) else {}
    if old.get("rev") == rev and old.get("settings") == new and (old.get("writer") or {}) == writer:
        return
    if old.get("settings") != new:
        with ws.acting(cid):
            config.save("resume", None)                          # what is not in the list is the standard, or the look decides it
            look = [("resume.template", new.get("resume.template"))]     # first: it sets the font, the spacing and the headings
            only_ours = OUR_SITES - {f"sources.sites.{s['id']}.on" for s in config.sites(True)}
            rest = [(k, v) for k, v in new.items() if k.startswith(("resume.", "sources.")) and k != "resume.template" and k not in only_ours]
            for key, value in [*look, *rest, ("resume.limits.pages", 1 if new.get("gh.length") == "1" else 2)]:
                if value is not None:
                    config._memo.pop("key", None)                # read the file again: two writes within one tick of the clock look like one,
                    try:                                         # and the value before this one would be lost
                        config.put(key, value)
                    except config.ConfigError as e:              # a setting that is newer than this tool, or a value of it: the work goes on without it
                        say(out, "settings", cid, "new", f"this ApplyJet does not know {key} yet, so it is not used here: {plain(e, 160)}")
            config._memo.pop("key", None)
        plan = {k: new[f"schedule.{k}"] for k in RHYTHM if new.get(f"schedule.{k}") is not None}
        store.put(cid, "settings", {"id": "schedule", "enabled": True, "timezone": "Europe/Dublin", **plan, "mode": "prepare"}, ACTOR)
        changed = [k for k in sorted({*new, *(old.get("settings") or {})}) if new.get(k) != (old.get("settings") or {}).get(k)]
        say(out, "settings", cid, "updated", f"{len(changed)}: {', '.join(changed[:8])}{', ...' if changed[8:] else ''}")
    if (old.get("writer") or {}) != writer:
        say(out, "settings", cid, "updated", "the writer's rules: " + (", ".join(f"{k} {v.get('number')}" for k, v in sorted(writer.items())) or "our own text"))
    ws.save_json(path, {"rev": rev, "settings": new, **({"writer": writer} if writer else {})})


def letters(store, cid):
    """The team's setting for cover letters, on every job that is not ready yet. "asked": the advert or a person decides."""
    want = {"always": True, "never": False}.get(engine(cid).get("gh.letter"))
    for d in store.list(cid, "applications") if want is not None else ():
        if d["status"] in ("shortlisted", "tailored") and not d.get("letter") and d.get("letter_needed") is not want:
            store.put(cid, "applications", {"id": d["id"], "letter_needed": want}, ACTOR)


def wake(store, cid, ctx, row, out):
    """A customer whom we paused, or who is new, is active once the team started them, confirmed their facts, and nothing is missing. A
    customer whom a person paused here stays paused."""
    c = store.client(cid)
    mark = (c.get("external") or {}).get(CONN) or {}
    if c["status"] != "paused" or not (mark.get("new") or mark.get("paused")) or not row.get("autopilot"):
        return
    left = [] if confirmed(ctx) else ["nobody has confirmed the customer's facts at GradHarbour yet"]
    left = left or [why for _, why in clients.missing(cid, c, clients.schedule(cid, store))]
    if left:
        return wait_for(out, "client", cid, f"not started yet: {left[0]}")
    clients.save(store, cid, status="active", external={**c["external"], CONN: {k: v for k, v in mark.items() if k not in ("new", "paused")}})
    say(out, "client", cid, "active", "their facts are confirmed and nothing is missing")


def pull(link, store, cid, out, row):
    """What GradHarbour knows about one customer, into our database. What was changed here since the last time stays, except the settings
    and the facts: those are the team's. row: this customer on GradHarbour's list."""
    person, ctx = meet(link, store, cid)
    if ctx["person"]["mode"] == "withdrawn":
        return wait_for(out, "all", cid, WITHDRAWN)
    with store.batch():                                          # all of it, or nothing
        changed = save(store, cid, "clients", cid, record_of(ctx))
        if changed:
            say(out, "client", cid, "updated", names(changed))
        new = pull_answers(store, cid, ctx.get("form") or {})
        if new:
            say(out, "answers", cid, "updated", f"{len(new)}: {', '.join(new)}")
        wants = {k: v for k, v in looking_for(ctx).items() if v not in EMPTY}       # a plain copy: the customer changes it at GradHarbour
        if wants != {k: v for k, v in (store.get(cid, "settings", CONN) or {}).items() if k not in db.META}:
            store.put(cid, "settings", {"id": CONN, **wants}, ACTOR, replace=True)
            say(out, "wishes", cid, "updated", names(wants))
        changed = save_schedule(store, cid, {"job_families": wants.get("roles"), **plan_there(ctx)}, land_of(ctx.get("form") or {})[0])
        if changed:
            say(out, "schedule", cid, "updated", names(changed))
        pull_jobs(store, cid, ctx, out)
    apply_settings(store, cid, ctx.get("settings") or {}, ctx.get("settingsRev"), out, ctx.get("writer"))
    letters(store, cid)
    changed = write_profile(store, cid, ctx)
    if changed:
        say(out, "profile", cid, "written", f"profile/candidate.json: {names(changed)}")
    write_facts(store, cid, person, ctx, out)
    wake(store, cid, ctx, row, out)
    return ctx


def pull_answers(store, cid, form):
    """The answers for application forms, one document each. Returns the questions that changed."""
    said = {db.slug(q): {"q": q, "a": a} for q, a in answers(form)}
    new = [x["q"] for n, (id, x) in enumerate(said.items(), 1) if save(store, cid, "answers", id, x, start={"order": n})]
    for x in store.list(cid, "answers"):                         # taken back at GradHarbour, and nobody changed it here
        if x["id"] not in said and x.get("a") == ((store.remote(cid, CONN, "answers", x["id"]) or {}).get("base") or {}).get("a", UNSURE):
            store.remove(cid, "answers", x["id"], ACTOR)
            remember(store, cid, "answers", x["id"], x["id"], {})
            new.append(f"{x['q']} (taken back)")
    return new


def our_part(ctx):
    """The status of a job at GradHarbour when the rest is up to their team: the role with its CV, or only the role for a customer who
    bought no more than the search for jobs."""
    has = {s["service"] for s in ctx["person"].get("services") or []}
    return "shortlisted" if has.intersection(SERVICES["match"]) and not has.intersection(SERVICES["cv"]) else "tailored"


def pull_jobs(store, cid, ctx, out):
    part = our_part(ctx)
    ws.save_json(ws.path("data", "settings", "gradharbour-old.json", cid=cid), ctx.get("tooOld") or [])
    ws.save_json(ws.path("data", "settings", "gradharbour-order.json", cid=cid), ctx.get("order") or [])
    for d, t, mark in pairs(store, cid, jobs_there(ctx)):
        if not t:
            continue
        base = mark.get("base") or {}
        id, status = old_job(store, cid, d, t, base, out, part) if d else new_job(store, cid, t, out, part)
        keep = {**base, "there": t["status"], "says": {**(base.get("says") or {}), **t["says"]}, **({"agreed": status} if alike(status, t["status"]) else {})}
        if keep != base or mark.get("remote_id") != t["id"]:
            remember(store, cid, "applications", id, t["id"], keep)


def old_job(store, cid, d, t, base, out, part):
    """A job that is on both sides. Returns (its id, its status now)."""
    status, was = newer(d["status"], t["status"], base, t["sent"]), (d.get("external") or {}).get(CONN) or {}
    values, email, told = fresh(d, base.get("says") or {}, t["says"]), news(d, t), []
    change = {**values, **email}
    if status != d["status"]:
        change.update(status=status, activity=[*(d.get("activity") or []), event("status", d["status"], status)])
        change.update({"handoff": None} if status in SENT and d.get("handoff") else {})      # as tools/tracker.py does it
        told.append(f"{d['status']} to {status}")
    if status == t["status"] == part and not d.get("handoff"):
        change["handoff"] = WITH_TEAM
    if t["info"].get("pasted") and was.get("advert") != t["info"].get("advert") and str(d.get("handoff") or "").startswith("unreadable"):
        change["handoff"] = None                                 # a person pasted the advert that no program could read (run.py, kept_advert)
        told.append("the advert was pasted")
    if was != t["info"]:
        change["external"] = {**(d.get("external") or {}), CONN: t["info"]}
        told += [f"decision: {t['decision']}"] * (was.get("decision", "pending") != t["decision"])
    told += [f"email: {email['email_summary']}"] if email else []
    told += [names(values)] if values else []
    if change:
        store.put(cid, "applications", {"id": d["id"], **change}, ACTOR)
    if told:
        say(out, "job", d["id"], "updated", "; ".join(told))
    if not alike(status, t["status"]) and t["status"] not in ("shortlisted", "tailored") and t["status"] != base.get("there"):
        say(out, "job", d["id"], "look", f"GradHarbour says {t['status']}, here it is {status}. Ours stays: check which one is right")
    return d["id"], status


def new_job(store, cid, t, out, part):
    """A job that somebody else put on the customer's list at GradHarbour."""
    new = {**{k: v for k, v in t["says"].items() if v not in EMPTY}, **news({}, t), "status": t["status"], "source": "GradHarbour",
           "external": {CONN: t["info"]}, "activity": [event("created", None, t["status"])], **({"handoff": WITH_TEAM} if t["status"] == part else {"handoff": plain(t["waits"], 200)} if t.get("waits") and t["status"] not in ENDED else {})}       # a person has it since a run on another computer
    d, state = store.add(cid, "applications", new, ACTOR)
    if state == "duplicate":                                     # a second opening with the same company and role
        d = store.put(cid, "applications", {"id": f"{d['id'][:100]}-{t['id'][:8]}", **new}, ACTOR)[0]
    say(out, "job", d["id"], "new", t["status"])
    return d["id"], t["status"]


def event(type, old, new):
    return {"at": db.now(), "type": type, "from": old, "to": new, "note": "GradHarbour"}


# ------------------------------------------------------------------ jobs on both sides
# What we remember about a job that is on both sides (Store.remote, base): there: their status when we last looked or changed it;
# agreed: the last status that was the same on both sides; says: their other values; cv: the CV we sent; email: the last email we sent.
NO_PLACE = "Not stated"


def alike(a, b):
    return a == b or a in ENDED and b in ENDED


def our_limit(why):
    """The kind of a reason that lies with our program, None when a person has to do something at the employer."""
    return next((kind for kind, rx in OUR_LIMIT if rx.match(str(why or ""))), None)


def left_to_a_person(m):
    """Why a run left this role of GradHarbour's list to a person, None when nobody did, or when a newer program may try it once more."""
    why = m.get("waitsFor")
    return None if our_limit(why) and m.get("waitsApp") != truth.progress.version() else why


def jobs_there(ctx):
    """GradHarbour's roles and applications of one customer: one entry per job, in our words."""
    sent, out = {a["matchId"]: a for a in ctx.get("applications") or []}, []
    for m in ctx.get("matches") or []:
        a = sent.get(m["id"]) or {}
        done = bool(a or m.get("applicationRecorded"))
        status = (OURS.get(a.get("status"), "applied") if done else "closed" if m.get("closedAt")
                  else "skipped" if m.get("decision") == "declined" else "tailored" if m.get("reviewCvId") else "shortlisted")
        hound = not str(m.get("reviewCvId")).startswith("auto-")  # CVs of GradHarbour's own engine have another kind of score
        updates = sorted(a.get("updates") or [], key=lambda u: u["receivedAt"])
        left = left_to_a_person(m)
        info = {"match": m["id"], "application": a.get("id"), "decision": m.get("decision"), "declined": m.get("declineReason"), "waits": left and plain(left, 200),
                "withdrawn": m.get("withdrawnAt"),               # the customer took the approval back
                "over": m.get("queue") == "closed" or None,      # the team closed it, also after it was sent
                "cv": m.get("reviewCvFilename"), "notes": a.get("notes"), "updates": updates,
                "advert": m.get("advertAt"), "pasted": m.get("advertBy") == "team" or None}      # its text is kept there, and pasted: by a person
        out.append({
            "id": m["id"], "url": m["url"], "status": status, "sent": done, "application": a.get("id"), "decision": m.get("decision"),
            "cv": m.get("reviewCvSha256"), "cv_id": m.get("reviewCvId"), "waits": left, "news": updates, "info": {k: v for k, v in info.items() if v not in EMPTY},
            "says": {"company": m["company"], "role": m["role"], "location": m["location"] if m["location"] != NO_PLACE else None, "link": m["url"],
                     "date": a.get("submittedOn"), "follow_up": a.get("followUpOn"), "confirmation": a.get("evidenceUrl"),
                     "ats_score": (m.get("reviewCvAtsScore") if hound else None)}})
    return out


def pairs(store, cid, there):
    """[(our job or None, their job or None, what we remember)]. The same job: the match we know, else the same link, else the same
    company and role."""
    ours = [(d, store.remote(cid, CONN, "applications", d["id"]) or {}) for d in store.list(cid, "applications", order="id")]
    ways = [(lambda d, mark: mark.get("remote_id"), lambda t: t["id"]), (lambda d, mark: db.job_link(d.get("link")), lambda t: db.job_link(t["url"])),
            (lambda d, mark: db.job_key(d["company"], d["role"]), lambda t: db.job_key(t["says"]["company"], t["says"]["role"]))]
    found, free = {}, {t["id"]: t for t in there}
    for of_ours, of_theirs in ways:
        table = {}
        for t in free.values():
            table.setdefault(of_theirs(t), t)
        for d, mark in ours:
            t = table.get(of_ours(d, mark) or None) if d["id"] not in found else None      # an empty form is no match
            if t and t["id"] in free:
                found[d["id"]] = free.pop(t["id"])
    links = {db.job_link(t["url"]): id for id, t in found.items()}
    return ([(d, found.get(d["id"]), mark if d["id"] in found else {**mark, "twin": links.get(db.job_link(d.get("link")) or None)}) for d, mark in ours]
            + [(None, t, {}) for t in free.values()])


def newer(here, there, base, sent):
    """Which status is right when a job has one on both sides: the side that moved since the last time. When both moved, the one that
    is further along, and ours when that does not decide it."""
    if alike(here, there) or there == base.get("there"):
        return here
    if base.get("agreed") and alike(here, base["agreed"]):
        return there
    return there if (6 if sent and there in ENDED else clients.AHEAD[there]) > clients.AHEAD[here] else here


def news(d, t):
    """Their newest employer email, when it is newer than the one we have."""
    u = t["news"][-1] if t["news"] else None
    if not u or irish_day(u["receivedAt"]) <= (d.get("email_date") or ""):
        return {}
    label, tone = NEWS.get(u["category"], NEWS["info"])
    return {"email_summary": label + (f": {u['subject']}" if u.get("subject") else ""), "email_tone": tone, "email_date": irish_day(u["receivedAt"]),
            "email_from": u.get("sender"), "email_url": None}


# ------------------------------------------------------------------ push -----------
ITEM = re.compile(r"\s*(?:;|\n|(?:^|(?<=\s))(?:\d{1,2}[.)]|[-*])\s|(?<=[.!?])\s+(?=[A-Z]))\s*")


def read_eval(text):
    """The report of the skill job-eval (.claude/skills/job-eval), in the shape GradHarbour's team sees beside the role."""
    text = str(text or "").replace("**", "")

    def said(name, stop="|\n"):
        found = re.search(rf"^.*?\b{name}\s*:[ \t]*([^{stop}]*)", text, re.I | re.M)
        return plain(found[1], 1000) if found else ""

    def items(name, most, length):
        part = re.search(rf"^{name}\s*:(.*?)(?=^\s*(?:#|\||[A-Z][\w ]+:)|\Z)", text, re.M | re.S)
        return [x for x in (plain(x, length) for x in ITEM.split(part[1] if part else "")) if x][:most]
    weights, fits = {"critical": 5, "high": 4, "meaningful": 3, "preferred": 2, "low_signal": 1}, (("\u2705", "strong"), ("strong", "strong"), ("\u26a0", "partial"),
                                                                                                 ("partial", "partial"), ("\u274c", "missing"), ("missing", "missing"))
    rows = []
    for line in re.findall(r"^\s*\|(.+)\|\s*$", text, re.M):
        cell = [plain(x, 200) for x in line.split("|")]
        weight = weights.get(re.sub(r"\(.*|\W+$", "", cell[1].lower()).strip().replace(" ", "_")) if len(cell) >= 5 else None      # critical (stated)
        if weight:
            rows.append({"need": plain(cell[0], 120), "weight": weight, "fit": next((name for sign, name in fits if sign in cell[2].lower()), ""), "proof": cell[4]})
    return {"confidence": plain(said("Confidence"), 20), "real": plain(said("Legitimacy"), 200), "gaps": items("Top gaps", 5, 120), "lead": items("Lead with", 3, 200),
            "rows": sorted((x for x in rows if x["need"]), key=lambda x: -x["weight"])[:12]}


def gains(r):
    """The first five things that would raise a score of ATS Hound, with the points (as its report counts them). Nobody adds one that is not true."""
    h = ats_hound
    parts = (("technical", h.W_TECH, "skill"), ("abilities", 1.0, "ability"), ("other", h.W_OTHER, "word"))
    den = sum(w * r[k]["total"] for k, w, _ in parts) or 1
    out = [(h.K * w * (j - c) / den, plain(term, 80), kind) for k, w, kind in parts for term, c, j in r[k]["rows"] if c < j]
    out += [(h.W_TITLE, plain(r["title"]["detected"], 80), "title")] if r["title"]["detected"] and not r["title"]["in_cv"] else []
    out += [] if r["degree"]["ok"] else [(h.W_DEGREE, plain(r["degree"]["note"], 80), "degree")]
    return [{"what": what, "points": round(points, 1), "kind": kind} for points, what, kind in sorted(out, key=lambda x: (-x[0], x[1]))[:5]]


class Job:
    """One of our jobs on its way to GradHarbour. There is a method for each kind of record: it gives what to send, None when there is
    nothing to send, or raises Waits with the reason."""

    def __init__(self, run, d, t, mark):
        self.run, self.d, self.t, self.base, self.twin = run, d, t, dict(mark.get("base") or {}), mark.get("twin")
        self.known = mark.get("remote_id")
        self.id, self.ours, self.url = d["id"], d["status"], t["url"] if t else d.get("link") or ""
        # sent before the customer joined GradHarbour: history, which nobody there approved
        self.past = self.ours in SENT and (d.get("date") or "9") <= run.joined and not (t and (t["sent"] or t["decision"] == "approved"))
        self.applied_alone = self.ours in SENT and bool(d.get("self_applied")) and not self.past       # the customer applied by themselves

    def fit(self):
        """(score 0 to 100, the words for it, what to look at) of the role, None before it was read."""
        d = self.d
        n = d.get("fit") if d.get("fit") is not None else round(d["eval_score"] * 20) if d.get("eval_score") else None
        return None if n is None else {"score": n, "verdict": "Strong fit" if n >= 80 else "Good fit" if n >= 65 else "Fair fit" if n >= 50 else "Weak fit",
                                       "flags": [plain(d["warning"], 160)] if d.get("warning") else []}

    def record(self, kind, text, extra="", **fields):
        return {"text": text, "record": {"key": record_key(self.run.person.id, kind, self.url, extra), "url": self.url,
                                         **{k: v for k, v in fields.items() if v is not None}}}

    def match(self):
        d = self.d
        if self.t:
            return self.unread()
        if self.ours in ENDED and not (self.ours == "skipped" and self.fit() is not None and not self.past and employer(d["company"]) not in self.run.never):
            return None                                          # one that was read and left out goes too, and is closed at once: no other computer reads it again
        if self.twin:
            raise Waits(f"the same job as {self.twin}: keep one of them (python tools/db.py check)")
        if self.known:
            raise Waits("GradHarbour took this role off the customer's list")
        if self.past and self.id not in self.run.named:
            raise Waits(f"sent before the customer joined GradHarbour ({self.run.joined}). To add it as history: --job {self.id}")
        if not re.match(r"https://[^\s/]", self.url, re.I) or len(self.url) > 2048:
            raise Waits("GradHarbour needs a job link that starts with https:// and has at most 2048 characters")
        if self.ours == "shortlisted" and self.fit() is None and not d.get("handoff"):
            raise Waits("nobody has read this role yet: it goes with its score")
        done = self.past or self.applied_alone                   # history: GradHarbour takes it also while the daily work is paused
        if not done:
            self.run.allow("match", d)
        role = self.record("match", f"{d['company']}, {d['role']}", company=plain(d["company"], 160), role=plain(d["role"], 160),
                           location=plain(d.get("location"), 160) or NO_PLACE, source=plain(d.get("source"), 40) or None, fit=self.fit(), **self.needs(),
                           runId=self.run.run_id)
        if done and not self.run.on:                             # then the role goes with its application, in one call
            return {**role, "with": self.applied()}
        return role

    def needs(self):
        """Why a person of the team is needed, and the same in one sentence for them."""
        left = str(self.d.get("handoff") or "")
        if our_limit(left) in ("cv", "fact"):                    # nothing at the employer: the words in it are the ones of the advert, "account management"
            return {}
        why = next((why for why, rx in NEEDS_PERSON if re.search(rx, left, re.I)), None)
        said = plain(re.sub(r"^\w+:\s*", "", left), 300)
        return {"needsPerson": why, "needsNote": said[:1].upper() + said[1:]} if why else {}

    def unread(self):
        """A role that the team has on its list already, and its advert can't be read whole: they hear why, once."""
        t, needs = self.t, self.needs()
        if needs.get("needsPerson") != "unreadable" or t["sent"] or t["cv"] or t["decision"] != "pending" or t["status"] in ENDED or self.base.get("needs") == needs["needsNote"]:
            return None
        self.run.allow("match", self.d)
        return self.record("match", needs["needsNote"], "|needs|" + sha(needs["needsNote"])[:8], company=plain(self.d["company"], 160), role=plain(self.d["role"], 160),
                           location=plain(self.d.get("location"), 160) or NO_PLACE, **needs)

    def evaluation(self):
        """Why the role fits, for the team only. It goes when the role was scored, and again when the score changed."""
        t, d = self.t, self.d
        if not t or t["sent"] or t["decision"] != "pending" or t["status"] in ENDED or not d.get("eval_score") or self.ours not in ("shortlisted", "tailored", "skipped"):
            return None
        try:
            more = read_eval(self.file("eval_file", MOST_DOCX, (".md", ".txt")).read_text(encoding="utf-8-sig", errors="replace")) if d.get("eval_file") else {}
        except Waits:
            more = {}
        record = {"matchId": t["id"], **self.fit(), **more}
        if sha(db.dumps(record)) == self.base.get("eval"):
            return None
        self.run.allow("evaluation", d)
        return {"text": f"fit {record['score']}", "record": record}

    def file(self, field, most, kind):
        """A file of this job. It has to be in this client's own folder: a name that leads anywhere else is refused."""
        try:
            path = pathlib.Path(ws.path(self.d.get(field) or "", cid=self.run.cid))
        except ws.WsError as e:
            raise Waits(str(e)) from None
        if not self.d.get(field) or not path.is_file():
            raise Waits(f"the file is missing ({field}: {self.d.get(field) or 'not set'})")
        if path.suffix.lower() not in kind or path.stat().st_size > most:
            raise Waits(f"{path.name} must be a {' or '.join(kind)} file of at most {most // 1024} KB")
        return path

    def checked(self, path):
        """Nothing of another person may be in this paper (tools/guard.py). It is read in the look of this customer: in another one a job title counts as an employer."""
        with ws.acting(self.run.cid):
            r = guard.check(str(path), self.run.cid, records=self.run.records)
        if not r["ok"]:
            raise Waits(f"{path.name}: {r['problems'][0]}" + (f" And {len(r['problems']) - 1} more: python tools/guard.py check "
                                                              f"{ws.rel(path, self.run.cid)} --client {self.run.cid}" if r["problems"][1:] else ""))
        return path

    def cv(self):
        t, had = self.t, self.base.get("cv") or {}
        if not t or t["sent"] or t["status"] in ENDED or self.ours not in ("tailored", *SENT):
            return None
        if self.applied_alone or not self.d.get("resume") and (self.past or t["cv"]):     # sent without our CV, or a role that somebody else wrote it for
            return None
        docx = self.file("resume", MOST_DOCX, (".docx",))
        letter = self.letter()
        letter_file = self.file("letter", MOST_DOCX, (".docx",)) if letter else None
        source, pdf = sha(docx.read_bytes()), docx.with_suffix(".pdf")
        if t["cv"] and not had and pdf.is_file() and sha(pdf.read_bytes()) == t["cv"]:      # sent before, but the answer never reached us
            had = self.base["cv"] = {"sha256": t["cv"], "source": source}
        ours = t["cv"] and t["cv"] == had.get("sha256")
        new = not ours or had["source"] != source
        need = [k for k, still in (("pdf", new), ("docx", new or had.get("docx") != source), ("letter", letter and (new or had.get("letter") != sha(letter))),
                                   ("letter_files", letter and (new or had.get("letter_files") != sha(letter_file.read_bytes()))),
                                   ("words", not self.past and (new or had.get("words") != source)),
                                   ("advert", not self.past and (new or had.get("advert") == "wait"))) if still]
        if not need:
            return None
        if new and t["cv"] and t["decision"] == "approved":
            raise Waits("the team approved this role with " + ("the version before this one" if ours else "another CV") + ", and that one stays")
        if new and t["cv"] and not ours and self.id not in self.run.named:
            raise Waits(f"GradHarbour has another CV for this role already. To put yours in its place: --job {self.id}")
        self.run.allow("cv", None if self.past else self.d)
        if new and not self.past and not confirmed(self.run.ctx):
            raise Waits("the customer's facts are not confirmed yet: a person of the team reads and confirms them at GradHarbour")
        score, report = self.ats(docx) if new else (None, None)
        if new and not self.past:
            if self.d.get("gates_passed") is not True:
                raise Waits("the CV has not passed the checks: python tools/applyjet.py gates")
            lowest, own = self.run.set.get("resume.limits.ats") or ATS_LOWEST, self.run.set.get("gh.audit") or 0
            if (score or 0) < lowest:
                raise Waits(f"the CV scores {score or 'nothing yet'} on ATS Hound and needs {lowest}")
        if score is None and new:
            raise Waits("the CV has no ATS score yet: python tools/applyjet.py gates")
        self.checked(docx)
        if "letter" in need and not self.past:                   # whoever wrote it, and however it got its place
            with ws.acting(self.run.cid):
                wrong = truth.untrue(letter, self.d.get("role") or "", self.d.get("company") or "")
            if wrong:
                raise Waits(f"the cover letter: {'; '.join(wrong)[:300]}. Correct it and build it again: python tools/applyjet.py letter")
        if new and not self.past:
            mark = self.kept(source)
            if not mark:
                raise Waits("this file has not been through our own checks: python tools/applyjet.py gates")
            if mark.get("verdict") != "passed":                  # "gates_passed" of the job can be set by hand, this can not
                raise Waits("this CV has not passed our own checks: python tools/applyjet.py gates")
            if not truth.enough(mark["score"], mark["asks"], own):
                raise Waits(f"our own check of the CV gives {mark['score']} and it needs {own}: python tools/applyjet.py gates")
            if t["id"] not in self.run.ordered:                  # what the team asked for does not count
                if self.run.room <= 0:
                    raise Waits(f"the limit of {self.run.cap} CVs a day is reached. The rest goes tomorrow")
                self.run.room -= 1
        text = f"{docx.stem}, " + (f"ATS {score}" if new else "nothing new") + ("".join(f", {n}" for k, n in (("docx", "Word copy"), ("letter", "cover letter"), ("letter_files", "the letter as Word and PDF"), ("words", "its words"), ("advert", "the advert")) if k in need))
        return {"text": text, "need": need, "docx": docx, "source": source, "score": score, "report": report, "letter": letter, "letter_file": letter_file}

    def kept(self, source):
        """What our own checks found in exactly this Word file (gradharbour/truth.py), {} when they have not seen it."""
        mark = ws.read_json(ws.path("data", "checks", f"{self.id}.json", cid=self.run.cid)) or {}
        return mark if mark.get("docx") == source else {}

    def ats(self, docx):
        """(score, breakdown) of exactly this file against the job ad, as the gates do it. Without the ad: the score in the tracker."""
        try:
            ad = ats_hound.read(str(self.file("jd_file", MOST_DOCX, (".txt", ".md"))))
        except Waits:
            ad = self.d.get("jd")
        if not ad:
            return self.d.get("ats_score"), None
        r = ats_hound.score(ats_hound.read(str(docx)), ad)
        with ws.acting(self.run.cid):
            return r["overall"], self.report(docx, ad, r)

    def report(self, docx, ad, r):
        """What the team sees beside a CV: the score with its parts, what is in the CV and what is missing, our own checks, pages and wording.
        The audit is our scorecard of exactly this file. An application from before GradHarbour has none, and then it is the general one."""
        mark = self.kept(sha(docx.read_bytes()))
        words = [(term, have) for term, have, _ in sorted((row for k in ("technical", "abilities") for row in r[k]["rows"]), key=lambda row: -row[2])]
        notes = mark.get("notes") or {}
        audit = {"score": mark["score"], "verdict": mark["verdict"], "red_flags": []} if mark else resume_audit.audit(str(docx), ad, self.d.get("role") or "", ws.path("profile", "facts.md", cid=self.run.cid))
        old_rule = [x for x in audit["red_flags"] if x.startswith("None of the official job titles appear")]        # as `applyjet.py gates` counts it
        flags, own = [x for x in audit["red_flags"] if x not in old_rule], min(100, audit["score"] + 5 * bool(old_rule))
        out = {"overall": r["overall"], **{k: {x: r[k][x] for x in ("pct", "got", "total")} for k in ("technical", "abilities", "other")},
               "title": {"detected": plain(r["title"]["detected"], 120), "inCv": bool(r["title"]["in_cv"])}, "degree": {"ok": bool(r["degree"].get("ok")), "note": plain(r["degree"].get("note"), 200)}, "scorer": "ATS Hound",
               "goal": self.run.set.get("resume.limits.aim"), "rules": plain(self.run.ctx.get("settingsRev"), 64), "audit": {"score": own, "verdict": plain(audit["verdict"], 40)},
               "keywords": {"found": sum(bool(have) for _, have in words), "total": len(words)}, "missing": [plain(term, 80) for term, have in words if not have][:20],
               "matched": [plain(term, 40) for term, have in words if have][:40],
               "checks": [{"name": plain(k, 24), "ok": v == "PASS", "note": plain(notes.get(k) or (not mark and k in ("audit", "red_flags") and "; ".join(flags)) or "", 80) if v != "PASS" or k == "audit" else ""}
                          for k, v in (self.d.get("gates") or {}).items() if v != "SKIP"][:20]}
        with ws.acting(self.run.cid):
            out["writer"] = truth.written_with(self.id)          # by which texts of the writer's rules it was written, 0 is our own text
        with contextlib.suppress(Waits, OSError):
            out["humanize"] = len(humanize_check.check(self.file("resume_md", MOST_DOCX, (".md",)).read_text(encoding="utf-8-sig")))
        return {k: v for k, v in out.items() if v is not None}

    def words(self, docx):
        """What the team can do with a CV: its words line by line, the first things that would raise its score, and its weak lines."""
        out = {"source": None, "gains": [], "weak": []}
        with contextlib.suppress(Waits, OSError):
            page = self.file("resume_md", MOST_DOCX, (".md",))
            # one that was changed since belongs to the next version
            if page.stat().st_mtime <= docx.stat().st_mtime + 60 and not guard.check(str(page), self.run.cid, records=self.run.records)["others"]:
                out["source"] = ats_hound.read(str(page)).strip()
                out["weak"] = [{"line": plain(line, 400), "tip": tip} for score, line, tip in sorted(ats_hound.bullet_quality(out["source"])[1], key=lambda x: x[0]) if tip and score < 80][:12]
        with contextlib.suppress(Waits):
            out["gains"] = gains(ats_hound.score(ats_hound.read(str(docx)), ats_hound.read(str(self.file("jd_file", MOST_DOCX, (".txt", ".md"))))))
        return out

    @staticmethod
    def pack(report):
        """The report as GradHarbour takes it: at most 4,000 characters, and 8,000 in the header. The least useful goes first."""
        while True:
            text = json.dumps(report, ensure_ascii=False, separators=(",", ":"))
            code = base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")
            if len(text.encode("utf-16-le")) <= 7800 and len(code) <= 8000:
                return code
            note = next((x for x in report["checks"] if x["ok"] and x["note"]), None)
            if note:
                note["note"] = ""
            elif report["matched"]:
                report["matched"].pop()
            else:
                (report["missing"] or report["checks"]).pop()

    def letter(self):
        """The cover letter as text, from its greeting on (forms ask for the contact details themselves). None without a letter."""
        if not self.d.get("letter"):
            return None
        w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        signs = {w + "br": "\n", w + "tab": " "}
        with zipfile.ZipFile(self.checked(self.file("letter", MOST_DOCX, (".docx",)))) as z:
            page = ET.fromstring(z.read("word/document.xml"))
        paragraphs = ("".join((e.text or "") if e.tag == w + "t" else signs.get(e.tag, "") for e in p.iter()).strip() for p in page.iter(w + "p"))
        text = "\n\n".join(p for p in paragraphs if p)
        text = text[(re.search(r"^dear\b", text, re.I | re.M) or re.match("", text)).start():]
        if not text or len(text) > MOST_LETTER:
            raise Waits(f"the cover letter has {len(text)} characters, and GradHarbour takes 1 to {MOST_LETTER}")
        return text

    def advert(self):
        """The text of the advert that the CV was written for, "" when it is not in the folder any more."""
        try:
            text = self.file("jd_file", MOST_DOCX, (".txt", ".md")).read_text(encoding="utf-8-sig", errors="replace").strip()
        except Waits:
            return ""
        return text if len(text.encode("utf-16-le")) <= 2 * MOST_ADVERT else ""

    def clean(self, docx):
        """The Word file as it goes. One that somebody opened in Word says so again, and one of an older version of the tool may still say what made it: that is
        taken out of a copy, so the file here stays the one that was checked and approved. What an employer got before goes as it was."""
        if self.past:
            return docx.read_bytes()
        with ws.acting(self.run.cid), tempfile.TemporaryDirectory() as tmp:
            copy = pathlib.Path(shutil.copyfile(docx, os.path.join(tmp, docx.name)))
            if truth.details(str(copy)):
                truth.tidy(str(copy))
            return copy.read_bytes()

    def pdf(self, docx):
        """The PDF beside the Word file, made with LibreOffice when it is missing or older. Its details name nobody but the customer."""
        pdf = docx.with_suffix(".pdf")
        if not pdf.is_file() or pdf.stat().st_mtime < docx.stat().st_mtime:
            with OFFICE, few.one_by_one("office", 600), tempfile.TemporaryDirectory() as tmp:
                try:
                    subprocess.run([pagecount.soffice(), "-env:UserInstallation=" + pathlib.Path(pagecount.office_home(self.run.cid)).as_uri(),
                                    "--headless", "--convert-to", "pdf", "--outdir", tmp, str(docx)], check=True, capture_output=True, timeout=180)
                    shutil.copyfile(os.path.join(tmp, pdf.name), pdf)
                except (SystemExit, OSError, subprocess.SubprocessError) as e:
                    raise Waits(f"LibreOffice could not make the PDF of {docx.name} ({plain(e, 120)})") from None
        if not self.past:                                        # what an employer got before stays as it was
            with ws.acting(self.run.cid):
                try:
                    if truth.details(str(pdf)):
                        truth.tidy(str(pdf))
                except Exception as e:                           # pypdf has many kinds of errors for a broken file
                    raise Waits(f"{pdf.name} can't be read ({plain(e, 120)}): delete it, and it is made again") from None
        data = pdf.read_bytes()
        if not data.startswith(b"%PDF-") or len(data) > MOST_PDF:
            raise Waits(f"{pdf.name} is not a PDF of at most {MOST_PDF // 1048576} MB")
        return data

    def application(self):
        t, d, today = self.t, self.d, ws.today()
        if self.ours not in SENT or not t or t["sent"]:
            return None
        if t["status"] in ENDED:
            raise Waits(f"at GradHarbour this role is {t['status']}, and here it says {self.ours}. Settle it with the team")
        sent_on = d.get("date") or (d.get("applied_at") and irish_day(d["applied_at"]))
        if not sent_on or sent_on > today:
            raise Waits("the day it was sent is missing or in the future (date)")
        fields = {"submittedOn": sent_on, "evidenceUrl": d.get("confirmation") if re.match("https://", d.get("confirmation") or "") else None,
                  "coverLetter": True if d.get("letter") else False if d.get("letter_needed") is False else None}
        if self.applied_alone:                                   # nobody approves what the customer did by themselves
            return self.record("application", f"the customer applied on {sent_on}", appliedBy="customer", cvSha256=t["cv"],
                               submittedOn=sent_on, evidenceUrl=fields["evidenceUrl"])
        if self.past:                                            # carries its outcome too, with the day of it
            if self.ours != "applied":
                if not sent_on <= (d.get("email_date") or "") <= today:
                    raise Waits(f"the day of the answer ({self.ours}) is missing (email_date)")
                fields.update(status=THEIRS[self.ours], statusOn=d["email_date"])
            return self.record("application", f"sent on {sent_on}, as history", past=True, cvSha256=t["cv"], **fields)
        if t["decision"] != "approved":
            raise Waits("GradHarbour's team has not approved this role yet")
        if not t["cv"] or t["cv"] != (self.base.get("cv") or {}).get("sha256"):
            raise Waits("the CV the team approved is not the one we sent, so we can't say which one the employer got. Record it at GradHarbour")
        self.run.allow("application")
        after = self.run.set.get("gh.follow_days")               # the team's setting: so many days, or "never"
        ask_on = (dt.date.fromisoformat(sent_on) + dt.timedelta(days=after)).isoformat() if isinstance(after, int) else d.get("follow_up") if not after else None
        return self.record("application", f"sent on {sent_on}", matchId=t["id"], cvSha256=t["cv"], followUpOn=ask_on, **fields)

    def applied(self):
        """The application of a job that is not at GradHarbour yet, for the call that brings its role too."""
        self.t = {"id": None, "status": "shortlisted", "sent": False, "decision": "pending", "cv": None}
        try:
            return self.application()["record"]
        finally:
            self.t = None

    def status(self):
        t, want = self.t, THEIRS.get(self.ours)
        if not t or not t["sent"] or not want or t["status"] == self.ours:
            return None
        if t["status"] != self.base.get("there"):
            raise Waits(f"GradHarbour says {t['status']} now: run pull first")
        if self.base.get("tried") == want:
            raise Waits(f"GradHarbour takes each status once per job, and it had '{want}' before. Set it there by hand")
        return self.record("status", f"{t['status']} to {self.ours}", "|" + want, applicationId=t["application"], status=want)

    def email(self):
        t, d = self.t, self.d
        if not t or not t["sent"] or not d.get("email_summary") or not "2020" <= (d.get("email_date") or "") <= ws.today():
            return None
        label, _, subject = d["email_summary"].partition(": ")
        kind = next((k for k, (name, _) in NEWS.items() if name.lower() == label.strip().lower()), "info")
        if any(u["category"] == kind and irish_day(u["receivedAt"]) == d["email_date"] for u in t["news"]):
            return None                                          # GradHarbour reads the customer's job mailbox itself and has it
        send = self.record("email", f"{d['email_summary'][:80]} ({d['email_date']})", "|" + (d.get("email_id") or f"applyjet:{d['email_date']}:{kind}"),
                           applicationId=t["application"], category=kind, receivedOn=d["email_date"], subject=plain(subject or label, 200),
                           **{"from": plain(d.get("email_from"), 200) or None})
        return send if send["record"]["key"] != self.base.get("email") else None

    def close(self):
        t, d = self.t, self.d
        if not t or t["sent"] or t["status"] in ENDED or self.ours not in ENDED:
            return None
        if t["decision"] == "approved" and self.ours != "closed":
            raise Waits(f"the team approved this role, and here it says {self.ours}. Settle it with them")
        why = {"closed": ("The advert is closed", d.get("open_reason")), "skipped": ("Left out by ApplyJet", d.get("eval_reason")),
               "dropped": ("Dropped by ApplyJet", None)}[self.ours]
        reason = plain(": ".join(filter(None, why)), 200)
        return self.record("close", reason, matchId=t["id"], reason=reason)

    def done(self, kind, sent, result):
        """GradHarbour has it. Remember that at once, so it never goes twice and a later change over there is seen."""
        t = self.t
        if kind == "match":
            self.base["needs"] = sent["record"].get("needsNote")
        if kind == "match" and not t:
            t = self.t = {"id": result["id"], "url": self.url, "status": "shortlisted", "sent": False, "application": None, "decision": "pending",
                          "cv": None, "cv_id": None, "news": []}
        elif kind == "cv":
            t.update(cv=result["sha256"], cv_id=result["id"], status="tailored")
            self.base["cv"] = {"sha256": result["sha256"], "source": sent["source"], **({"advert": "wait"} if "advert" in sent.get("need", ()) else {})}
        elif kind == "application":
            t.update(sent=True, application=result["id"], status=OURS[sent["record"].get("status", "submitted")])
        elif kind == "status":
            t["status"] = self.ours
        elif kind == "email":
            self.base["email"] = sent["record"]["key"]
        elif kind == "evaluation":
            self.base["eval"] = sha(db.dumps(sent["record"]))
        else:
            t["status"] = "closed"
        if kind not in ("email", "evaluation"):                  # these change no status, so a change over there still counts as new
            self.base["there"] = t["status"]
            if alike(self.ours, t["status"]):
                self.base["agreed"] = t["status"]
        self.keep()
        if self.run.send and self.ours in ("shortlisted", "tailored") and t["status"] == self.run.part and not self.d.get("handoff"):
            self.run.store.put(self.run.cid, "applications", {"id": self.id, "handoff": WITH_TEAM}, ACTOR)

    def keep(self):
        if self.run.send:
            remember(self.run.store, self.run.cid, "applications", self.id, self.t["id"] if self.t else self.known, self.base)

    def print_of(self, what):
        """The fingerprint of what goes, without the run that brings it."""
        return sha(db.dumps({k: v for k, v in what["record"].items() if k != "runId"})) if "record" in what else what["source"]

    def ignored(self, kind, what):
        return ((self.base.get("ignored") or {}).get(kind) or {}).get("of") == self.print_of(what)

    def refused(self, kind, what, status, why):
        """GradHarbour did not take it. A refusal of this record for good is kept, so that it is not sent again; the others wait or are told."""
        if status == 409 and not ABOUT_THEM.search(why):
            self.base["ignored"] = {**(self.base.get("ignored") or {}), kind: {"of": self.print_of(what), "why": plain(why)}}
            self.keep()
            return say(self.run.out, kind, self.id, "ignored", why)
        if status not in (403, 409):
            return say(self.run.out, kind, self.id, "rejected", why)
        self.run.stop_new(why)
        wait_for(self.run.out, kind, self.id, why)


class Push:
    """Everything that goes to GradHarbour for one customer in one run. send=False: only say what would go."""

    def __init__(self, link, store, cid, out, alive, send, named, row):
        self.store, self.cid, self.out, self.send, self.named = store, cid, out, send, named
        self.person, self.ctx = meet(link, store, cid)
        self.person.alive = alive
        self.joined, self.records, self.part = self.ctx["person"].get("joinedOn") or "", ws.records(), our_part(self.ctx)
        self.on, self.cap = bool(row.get("autopilot")), row.get("dailyCap", 0)      # row: this customer on GradHarbour's list
        now = run_now(store, cid)
        self.set, self.run_id, self.ordered = self.ctx.get("settings") or {}, now.get("id"), {o.get("matchId") for o in now.get("orders") or [] if o["kind"] == "cv"}
        self.person.kept, self.halt = set(now.get("leases") or []), None
        self.never = {employer(x) for x in words((self.ctx.get("form") or {}).get("exclusions"))} - {""}
        self.room = self.cap - row.get("builtToday", 0)
        jobs = [Job(self, d, t, mark) for d, t, mark in pairs(store, cid, jobs_there(self.ctx)) if d and (not named or d["id"] in named)]
        wrong = named - {j.id for j in jobs}
        if wrong:
            raise LinkError(f"{cid} has no application {', '.join(sorted(wrong))}.")
        self.jobs = sorted(jobs, key=lambda j: ({"high": 0, "low": 2}.get(j.d.get("priority"), 1), -(j.d.get("fit") or 0), j.id))      # the best get the room

    def stop_new(self, why):
        """GradHarbour refused something because of the person: nothing new goes for them in this run any more."""
        if ABOUT_THEM.search(why) and "has not approved" not in why and "lease" not in why:
            self.halt = why

    def allow(self, kind, job=None):
        """New work needs a live service at GradHarbour, the daily work not paused there, a client who is active here, and for a new job (job)
        an employer they want. Results of older work always go."""
        p = self.ctx["person"]
        if self.halt:
            raise Waits(self.halt)
        if p["mode"] != "active":
            raise Waits("the customer's application service is switched off at GradHarbour")
        if not any(s["service"] in SERVICES[kind] for s in p["services"]):
            raise Waits("the customer has no live service for this at GradHarbour")
        if kind == "application":
            return
        if not self.on:
            raise Waits(PAUSED + ", so they get no new roles or CVs")
        why = ws.why_not(self.records[self.cid])
        if why:
            raise Waits(f"{self.cid} gets no new work now: {why}")
        if job and employer(job["company"]) in self.never:
            raise Waits(f"the customer never wants to work for {job['company']}: leave it out (python tools/applyjet.py log <id> skipped)")

    def run(self):
        if self.ctx["person"]["mode"] == "withdrawn":
            return wait_for(self.out, "all", self.cid, WITHDRAWN)
        try:
            for kind in KINDS:
                ready = []
                for job in self.jobs:
                    try:
                        what = getattr(job, kind)()
                    except Waits as e:
                        wait_for(self.out, kind, job.id, e)
                        continue
                    if what and not job.ignored(kind, what):
                        ready.append((job, what))
                if not self.send:
                    for job, what in ready:
                        say(self.out, kind, job.id, "would go", what["text"])
                        job.done(kind, what, {"id": None, "sha256": "new"})       # so that the next kinds can be worked out too
                elif ready:
                    {"cv": self.cvs, "evaluation": self.evaluations}.get(kind, lambda x: self.sync(kind, x))(ready)
        finally:
            self.person.release()

    def sync(self, kind, ready):
        """Send records of one kind, and remember each answer before the next call. A role of history has its application in the same call."""
        pairs = [x for x in ready if x[1].get("with")]
        ready = [x for x in ready if not x[1].get("with")]
        while ready or pairs:
            part, ready = (ready[:FEW], ready[FEW:]) if ready else (pairs[:1], [])
            pairs = pairs if "with" not in part[0][1] else pairs[1:]
            both = part[0][1].get("with")
            try:
                results = (self.person.sync("application", [{"kind": "match", **part[0][1]["record"]}, both]) if both else
                           self.person.sync(kind, [what["record"] for _, what in part]))
            except LinkError as e:
                if e.status not in (403, 409, 429):
                    raise
                self.stop_new(str(e))
                for job, _ in part + ready + pairs:              # the step is not ours now; the other steps may be
                    wait_for(self.out, kind, job.id, e)
                return
            there = None
            if both:
                (job, what), (role, app) = part[0], results
                if app["state"] == "rejected":
                    job.refused(kind, what, app.get("status"), str(app.get("error")))
                    continue
                job.done("match", what, role)
                job.done("application", {"record": both}, app)
                say(self.out, "application", job.id, app["state"], "with its role")
                continue
            for (job, what), r in zip(part, results):
                if r["state"] == "rejected":
                    job.refused(kind, what, r.get("status"), str(r.get("error")))
                    continue
                if r["state"] == "duplicate" and kind == "match":           # somebody else sent it, or the team took it off the list
                    there = there or {t["id"]: t for t in jobs_there(self.person.read())}
                    job.t, job.base["needs"] = there.get(r["id"]), what["record"].get("needsNote")
                    if not job.t:
                        wait_for(self.out, kind, job.id, "GradHarbour took this role off the customer's list")
                        continue
                    job.keep()
                elif r["state"] == "duplicate" and kind == "status":        # known from before, so nothing changed over there
                    job.base["tried"] = what["record"]["status"]
                    job.keep()
                else:
                    job.done(kind, what, r)
                say(self.out, kind, job.id, r["state"], what["text"])

    def evaluations(self, ready):
        """Send the scores of the roles. A role that the team decided or closed in the meantime keeps what it has: that is fine too."""
        while ready:
            part, ready = ready[:EVALS], ready[EVALS:]
            try:
                results = self.person.link.call("POST", "/api/agent/evals", {**self.person.who, "runId": self.run_id, "evals": [what["record"] for _, what in part]})["results"]
            except LinkError as e:
                if e.status not in (403, 409, 429):
                    raise
                self.stop_new(str(e))
                for job, _ in part + ready:
                    wait_for(self.out, "evaluation", job.id, e)
                return
            for (job, what), r in zip(part, results):
                if r["state"] != "rejected":
                    job.done("evaluation", what, r)
                say(self.out, "evaluation", job.id, r["state"], r.get("why") or what["text"])

    def cvs(self, ready):
        """One CV after the other: the PDF, its Word copy, its cover letter. A CV that is refused does not stop the next one."""
        for n, (job, what) in enumerate(ready):
            ours = False
            try:
                self.person.lease("cv")
                ours = True
                say(self.out, "cv", job.id, self.cv(job, what), what["text"])
            except Waits as e:
                wait_for(self.out, "cv", job.id, e)
            except LinkError as e:
                self.stop_new(str(e))
                if e.status in (403, 429) or e.status == 409 and (not ours or self.halt):       # no service, no room, paused, or another agent is at it
                    for other, _ in ready[n:]:
                        wait_for(self.out, "cv", other.id, e)
                    return
                if e.status not in (404, 409, 413, 415, 422):
                    raise
                job.refused("cv", what, e.status, str(e))

    def cv(self, job, what):
        state, person, docx = "updated", self.person, what["docx"]
        if "pdf" in what["need"]:
            data = job.pdf(docx)
            head = {"X-Record-Key": record_key(person.id, "cv", job.url, "|" + sha(data)), "X-Match-Id": job.t["id"], "X-ATS-Score": str(what["score"]),
                    "X-Job-Url": urllib.parse.quote(job.url, safe="%/:?#[]@!$&'()*+,;=~")}
            if what["report"]:
                with contextlib.suppress(OSError, ValueError):
                    what["report"]["pages"] = len(pagecount.PdfReader(str(docx.with_suffix(".pdf"))).pages)
                head["X-ATS-Report"] = job.pack(what["report"])
            head.update({"X-Run-Id": self.run_id} if self.run_id else {}, **({"X-Past-Application": "true"} if job.past else {}))
            r = person.file("PUT", "", data, docx.stem + ".pdf", "application/pdf", head)
            job.done("cv", what, {"id": r["id"], "sha256": sha(data)})
            state = r["state"]
        cv = job.base["cv"]
        no_word = None                                           # a Word copy that is not taken holds up nothing else of this CV, and is tried again
        if "docx" in what["need"]:
            try:
                person.file("POST", f"/{job.t['cv_id']}/docx", job.clean(docx), docx.name, DOCX)
                cv["docx"] = what["source"]
                job.keep()
            except LinkError as e:
                if e.status != 422:
                    raise
                no_word = e
        if "letter" in what["need"]:
            person.lease("cv")
            person.link.call("POST", f"/api/agent/cv/{job.t['cv_id']}/cover-letter", {**person.who, "text": what["letter"]})
            cv["letter"] = sha(what["letter"])
            job.keep()
        # What stands beside a CV: a refusal is not tried again, and the CV has its place already
        if "letter_files" in what["need"]:
            paper = what["letter_file"]
            with refused(self.out, job.id):
                person.file("POST", f"/{job.t['cv_id']}/letter", job.clean(paper), paper.name, DOCX)
                person.file("POST", f"/{job.t['cv_id']}/letter", job.pdf(paper), paper.stem + ".pdf", "application/pdf")
            cv["letter_files"] = sha(paper.read_bytes())
            job.keep()
        if "words" in what["need"]:
            with refused():
                person.link.call("PUT", f"/api/agent/cv/{job.t['cv_id']}/words", {**person.who, **job.words(docx)})
            cv["words"] = what["source"]
            job.keep()
        if "advert" in what["need"]:                             # once for each CV
            text = job.advert()
            with refused():
                if text:
                    person.link.call("PUT", f"/api/agent/roles/{urllib.parse.quote(job.t['id'], safe='')}/advert", data=text.encode(), headers={
                        "X-Candidate-Id": person.id, "X-Candidate-Email": person.email, "Content-Type": "text/plain"})
            cv["advert"] = "done"
            job.keep()
        if no_word:
            raise no_word
        return state


@contextlib.contextmanager
def refused(out=None, job=None):
    """GradHarbour may say no to what is sent here. No answer at all, or a problem over there, still stops the work: it goes with the next run.
    With out, a file that is refused for what is in it stands in the report with the reason, because only a person can make it anew."""
    try:
        yield
    except LinkError as e:
        if e.status not in (403, 404, 409, 413, 415, 422):
            raise
        if out and e.status == 422:
            say(out, "letter", job, "rejected", e)


# ------------------------------------------------------------------ the rest --------
def why_out(said):
    """GradHarbour's word for a reason to leave a job out."""
    return next((why for why, rx in LEFT_OUT if re.search(rx, said, re.I)), "fit")


def left_out(d):
    """Why this job was left out, in GradHarbour's words."""
    said = " ".join(str(x) for x in (d.get("eval_reason"), str(d.get("notes") or "").split(" | ")[-1], d.get("open_reason")) if x)
    return "closed" if d["status"] == "closed" else why_out(said)


def run_report(link, store, cid, errors, send, state="done"):
    """The numbers of our work for one customer since the last report, for GradHarbour's team. A worker's run that found nothing is reported
    too: their owner gets a task when GradHarbour hears of no run for six hours. It goes through the outbox, and its run id makes it safe to
    send twice."""
    person, ctx = meet(link, store, cid)
    refused = send_calls(link, store, cid) if send else []       # what an earlier run could not send
    last = (store.remote(cid, CONN, "agent_runs", "last-report") or {}).get("base") or {}
    seq, events = last.get("seq", 0), []
    while True:
        page = store.changes(seq, cid)
        if not page["items"]:
            break
        events, seq = events + page["items"], page["next"]
    # what we did ourselves, and each run that tools/batch.py began; the first report covers today only
    events = [e for e in events if e["actor"] != ACTOR and (last or irish_day(e["ts"]) == ws.today())
              and (e["collection"] == "applications" or e["collection"] == "agent_runs" and e["action"] == "created")]
    begun = events[0]["ts"] if events else None
    events = [e for e in events if e["collection"] == "applications"]
    jobs = {d["id"]: d for d in store.list(cid, "applications")}
    touched = {field: {e["id"] for e in events if field in e["fields"] and e["id"] in jobs} for field in ("gated_at", "open_checked")}
    built = [jobs[x] for x in touched["gated_at"] if jobs[x].get("gates_passed") is True]
    ends = {e["id"]: e["values"]["status"][1] for e in events if "status" in e.get("values", {})}
    scores = [d["ats_score"] for d in built if d.get("ats_score")]
    matches = {m["id"] for m in ctx.get("matches") or []}
    opened = {x: (store.remote(cid, CONN, "applications", x) or {}).get("remote_id") for x in sorted(touched["open_checked"]) if jobs[x].get("open_check") == "open"}
    links = [jobs[x].get("link") or "" for x, m in opened.items() if m not in matches]
    now, run, dropped = db.now(), run_now(store, cid), {}
    for why in [left_out(jobs[x]) for x, status in ends.items() if status in ENDED and x in jobs]:
        dropped[why] = dropped.get(why, 0) + 1
    for why, n in (run.get("dropped") or {}).items():            # left out by the search, before they were on the list
        dropped[why] = dropped.get(why, 0) + n
    report = {"startedAt": min(filter(None, (begun, run.get("started"), now))), "finishedAt": now, "found": len({e["id"] for e in events if e["action"] == "created"}),
              "built": len(built), "dropped": dropped,
              "avgAts": round(sum(scores) / len(scores)) if scores else None, "errors": [plain(e, 200) for e in errors][:20],
              "checkedOpen": [m for m in opened.values() if m in matches][:100],
              "checkedOpenUrls": [x for x in links if re.match(r"https://[^\s/]", x, re.I) and len(x) <= 2048][:100],
              "runId": run.get("id") or f"aj-{uuid.uuid4().hex[:16]}", "orderId": next((o["id"] for o in run.get("orders") or [] if o["kind"] in ("run", "find")), None),
              "settingsRev": run.get("rev") or ctx.get("settingsRev"), "state": state}
    new = bool(begun or errors or run)
    if send and new:
        with store.batch():
            keep_call(store, cid, "/api/agent/runs", {**person.who, **{k: v for k, v in report.items() if v is not None}})
            store.set_remote(cid, CONN, "agent_runs", "last-report", None, "", {"seq": seq})
        refused += send_calls(link, store, cid)
    return {**report, "sent": send and new and not refused, "nothing_new": not new, "refused": refused}


def deliver(link, store, cid, record, send):
    """How far one paid service is, with its score before and after: for the customer's page of that service."""
    person = meet(link, store, cid)[0]
    record = {k: v for k, v in record.items() if v is not None}
    content = sha(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    record["key"] = sha(f"v2|{person.id}|deliverable|{record['service']}|{content}")[:32]
    if not send:
        return {"state": "would go", "text": DELIVER[record["service"]]}
    try:
        r, = person.sync("deliverable", [record])
    finally:
        person.release()
    if r["state"] == "rejected":
        raise LinkError(r.get("error"), r.get("status"))
    return {"state": r["state"], "text": DELIVER[record["service"]]}


def check(link, store):
    """What works, in plain words. Reads GradHarbour's list and nothing else."""
    data, here = on_roster(link), linked(store)
    known = {g["id"]: cid for cid, g in here.items()}
    names = {p["candidateId"]: p["name"] or p["email"] for p in data["people"]}
    try:
        office = bool(pagecount.soffice())
    except SystemExit:
        office = False
    return {"address": link.url, "key": f"works (from {link.source})", "customers": len(names),
            "clients_here": sorted(known[x] for x in names if x in known), "not_here_yet": sorted(n for x, n in names.items() if x not in known),
            "autopilot_off": sorted(names[p["candidateId"]] for p in data["people"] if not p.get("autopilot")), "libreoffice": office,
            "busy": [f"{x['agent']} has the {x['stage']} step of {names.get(x['candidateId'], 'somebody')} until {x['expiresAt'][11:16]} UTC"
                     for x in data.get("leases") or []]}


# ------------------------------------------------------------------ many customers ---
def say(out, kind, job, state, text=""):
    out["did"].append({"kind": kind, "job": job, "state": state, "text": str(text or "")})


def wait_for(out, kind, job, why):
    out["waits"].append({"kind": kind, "job": job, "why": str(why)})


@contextlib.contextmanager
def claimed(store, cid):
    """Our own claim on this client (for the list: on the owner), so that no second run does the same on this computer. Gives a function
    that takes it again when less than five minutes are left."""
    me, until = f"gradharbour-{os.getpid()}", 0

    def alive():
        nonlocal until
        if until - time.monotonic() < 300:
            store.claim(cid, CONN, me, CLAIM)
            until = time.monotonic() + CLAIM
    alive()
    try:
        yield alive
    finally:
        store.release(cid, CONN, me)


def each(store, cids, work, parallel):
    """work(client, out, alive) for several customers at the same time. A problem with one customer never stops the others."""
    def one(cid):
        out = {"client": cid, "name": store.client(cid)["name"], "ok": False, "did": [], "waits": [], "error": None}
        try:
            if STOP.is_set():
                raise Stopped
            with claimed(store, cid) as alive:
                for note in settle(store, cid):
                    wait_for(out, "folder", cid, note)
                work(cid, out, alive)
                settle(store, cid)
            out["ok"] = not any(x["state"] == "rejected" for x in out["did"])
        except Stopped:
            out["error"] = "Stopped. What is done stays done: run the same command again for the rest."
        except (LinkError, db.DbError, SystemExit) as e:         # SystemExit: ws.WsError
            out["error"] = str(e)
            if getattr(e, "status", None) == 401:                # the key is refused, for everybody
                STOP.set()
        except Exception as e:                                   # a mistake in this tool: say where, and go on with the others
            at = traceback.extract_tb(e.__traceback__)[-1]
            out["error"] = f"{type(e).__name__}: {e} ({os.path.basename(at.filename)}, line {at.lineno})"
        return out

    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name) and threading.current_thread() is threading.main_thread():
            signal.signal(getattr(signal, name), lambda *_: STOP.set())
    with ThreadPoolExecutor(max(1, parallel)) as pool:
        jobs = [pool.submit(one, cid) for cid in cids]
        while wait(jobs, timeout=0.3).not_done:                  # short waits, or Windows does not hear Ctrl+C
            pass
    return [j.result() for j in jobs]


def chosen(a, store):
    """The clients a command is for. A run that was started for one client (APPLYJET_CLIENT, --client) works for that one only."""
    mine, everybody, all_of_them = ws.client(), [cid for cid in linked(store) if cid != ws.ME], getattr(a, "all", False)
    if mine != ws.ME and (all_of_them or a.name not in (None, mine)):
        raise LinkError(f"This run works for {mine} only.")
    if all_of_them:
        return everybody
    name = a.name or mine
    if name not in everybody:
        raise LinkError(("Name a client" + (", or --all for everybody." if hasattr(a, "all") else ".") if name == ws.ME else f"{name} is not a GradHarbour customer here.")
                        + f" There are: {', '.join(everybody) or 'none yet (python tools/gradharbour.py roster --save)'}.")
    return [name]


def show(rows):
    if not rows:
        print("There are no GradHarbour customers here yet: python tools/gradharbour.py roster --save")
    for r in rows:
        print(f"\n{r['name']} ({r['client']})" + ("" if r["did"] or r["waits"] or r["error"] else ": nothing new"))
        for x in r["did"]:
            print(f"  {x['kind']:<12}{x['state']:<11}" + (x["job"] if x["job"] != r["client"] else "") + (": " if x["text"] and x["job"] != r["client"] else "") + x["text"])
        why = {}
        for x in r["waits"]:
            why.setdefault(x["why"], []).append(x["job"])
        for reason, jobs in why.items():
            print(f"  waits       {len(jobs)}: {reason} ({', '.join(jobs[:5])}{', ...' if jobs[5:] else ''})")
        if r["error"]:
            print(f"  PROBLEM     {r['error']}")


def main(argv=None):
    ap = argparse.ArgumentParser(description="ApplyJet works for GradHarbour's customers. In plain words: docs/gradharbour.md")
    every = argparse.ArgumentParser(add_help=False)
    every.add_argument("--json", action="store_true")
    every.add_argument("--agent", metavar="NAME", help="use the key in .gradharbour/agents/NAME.env")
    ws.add_arg(every)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, text in (("check", "does the link work (only reads)"), ("roster", "customers become clients"), ("pull", "GradHarbour to ApplyJet"),
                       ("push", "ApplyJet to GradHarbour"), ("run-report", "the numbers since the last report"), ("deliver", "how far a paid service is"),
                       ("connections", "a customer's job accounts")):
        p = sub.add_parser(name, help=text, parents=[every])
        if name not in ("check", "roster"):
            p.add_argument("name", nargs="?", metavar="client")
        if name in ("pull", "push"):
            p.add_argument("--all", action="store_true", help="every customer of GradHarbour")
        if name == "deliver":
            p.add_argument("service", choices=DELIVER)
            p.add_argument("--status", required=True, choices=("not_started", "in_progress", "delivered"))
            p.add_argument("--score", type=int, metavar="0-100", help="the score now")
            p.add_argument("--before", type=int, metavar="0-100", help="the score before our work")
            p.add_argument("--note", help="one short text for the team")
            p.add_argument("--file-url", metavar="LINK")
            p.add_argument("--profile-url", metavar="LINK", help="the customer's LinkedIn profile")
            p.add_argument("--detail", metavar="FILE", help="a JSON file: {\"parts\": [{\"id\", \"label\", \"max\", \"before\", \"after\"}]}")
        if name in ("push", "run-report", "deliver"):
            p.add_argument("--send", action="store_true", help="really send it")
        if name == "roster":
            p.add_argument("--save", action="store_true", help="really save it")
        if name == "push":
            p.add_argument("--job", action="append", default=[], metavar="ID", help="only this application (also one from before they joined)")
        if name == "run-report":
            p.add_argument("--error", action="append", default=[], metavar="TEXT", help="something that went wrong in this run")
    a = ap.parse_args(argv)
    try:
        return command(a)
    except (LinkError, db.DbError, SystemExit) as e:
        problem = str(e)
    except KeyboardInterrupt:
        problem = "Stopped. What is done stays done."
    print(json.dumps({"ok": False, "error": problem}, ensure_ascii=False) if a.json else problem, file=sys.stdout if a.json else sys.stderr)
    return 1


def command(a):
    link = Link(*settings(a.agent))
    store = db.Store()
    if a.cmd == "check":
        out = check(link, store)
        lines = [f"GradHarbour at {out['address']}: the key {out['key']}.",
                 f"{out['customers']} customers with a live service for job work, {len(out['clients_here'])} of them are clients here.",
                 out["not_here_yet"] and f"Not here yet: {', '.join(out['not_here_yet'])}. The next `python gradharbour/run.py start` brings them.",
                 out["autopilot_off"] and f"Not started, or paused by the team, so they get no new work: {', '.join(out['autopilot_off'])}. The button Start is in Operations > Control.",
                 *(f"{x}." for x in out["busy"]), "LibreOffice is here." if out["libreoffice"] else "PROBLEM: LibreOffice was not found. Without it no CV gets its PDF, and none reaches the team."]
        print(json.dumps({"ok": True, **out}, ensure_ascii=False, indent=1) if a.json else "\n".join(filter(None, lines)))
        return 0
    if a.cmd == "roster":
        if ws.client() != ws.ME:
            raise LinkError(f"This run works for {ws.client()} only, and the roster is about everybody.")
        with claimed(store, ws.ME) if a.save else contextlib.nullcontext():
            rows = roster(link, store, a.save)
        if a.json:
            print(json.dumps({"ok": True, "saved": a.save, "people": rows}, ensure_ascii=False, indent=1))
        else:
            for r in rows:
                print(f"{'DELETE NOW' if r['state'] == 'delete' else r['state']:<11}{r['client'] or ('-' if r['state'] == 'unsure' else '(new)'):<24}{r['name']}: {r['why']}")
            new = [r["client"] for r in rows if r["state"] == "new" and a.save]
            print(f"\n{len(rows)} people. " + ("Saved." if a.save else "Nothing was saved. To save it: roster --save"))
            if new:
                print(f"New clients are paused at first. python tools/gradharbour.py pull {new[0]} reads their wishes and answers and sends a draft of their\n"
                      "facts to GradHarbour. Once a person of the team has confirmed the facts there, the next pull starts the work for them.")
        return 0
    cids = chosen(a, store)
    if a.cmd == "deliver":
        detail = ws.read_json(ws.find(a.detail)) if a.detail else None
        r = deliver(link, store, cids[0], {"service": a.service, "status": a.status, "score": a.score, "scoreBefore": a.before, "note": a.note, "fileUrl": a.file_url,
                                           "profileUrl": a.profile_url, "detail": detail}, a.send)
        print(json.dumps({"ok": True, "client": cids[0], **r}, ensure_ascii=False, indent=1) if a.json else f"{r['text']}: {r['state']}"
              + ("" if a.send else ". Nothing was sent. To send it: --send"))
        return 0
    if a.cmd == "connections":
        rows = meet(link, store, cids[0])[0].read("/connections")["connections"]
        print(json.dumps({"ok": True, "client": cids[0], "connections": rows}, ensure_ascii=False, indent=1) if a.json else "\n".join(
            f"{x['label']}: {x['status'].replace('-', ' ')}" + (f" ({x['attentionReason']})" if x.get("attentionReason") else "") for x in rows)
            or "No job accounts yet.")
        return 0
    if a.cmd == "run-report":
        with claimed(store, cids[0]):
            settle(store, cids[0])
            r = run_report(link, store, cids[0], a.error, a.send)
        drop = ", ".join(f"{n} {k}" for k, n in r["dropped"].items()) or "none"
        print(json.dumps({"ok": True, "client": cids[0], **r}, ensure_ascii=False, indent=1) if a.json else "Nothing new since the last report." if r["nothing_new"]
              else f"Found {r['found']}, built {r['built']}" + (f" (average ATS {r['avgAts']})" if r["avgAts"] else "") + f", left out: {drop}, still open: "
              f"{len(r['checkedOpen']) + len(r['checkedOpenUrls'])}, problems: {len(r['errors'])}. "
              + (f"GradHarbour refused it: {r['refused'][0]}" if r["refused"] else "Sent." if r["sent"] else "Nothing was sent. To send it: --send"))
        return 1 if r["refused"] else 0
    most, send = ws.limit("parallel"), getattr(a, "send", False)
    data, ids = on_roster(link), linked(store)
    on_it = {p["candidateId"]: p for p in data["people"]}
    if a.cmd == "pull":
        rows = each(store, cids, lambda cid, out, alive: pull(link, store, cid, out, on_it.get(ids[cid]["id"], {})), most)
    else:
        rows = each(store, cids, lambda cid, out, alive: Push(link, store, cid, out, alive, send, set(a.job), on_it.get(ids[cid]["id"], {})).run(),
                    min(most, data.get("parallel") or most))
    ok = all(r["ok"] for r in rows)
    if a.json:
        print(json.dumps({"ok": ok, **({"sent": send} if a.cmd == "push" else {}), "clients": rows}, ensure_ascii=False, indent=1))
    else:
        show(rows)
        if a.cmd == "push" and not send:
            print("\nNothing was sent. To send it: the same command with --send")
    return 0 if ok else 1


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
