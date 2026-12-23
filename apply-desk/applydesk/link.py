"""GradHarbour agent link: a small urllib client for /api/agent/* (contract: docs/AGENT-LINK.md at the repo root;
set-up and routine: push/AGENT-LINK.md).

Config. The environment variables GRADHARBOUR_URL and GRADHARBOUR_AGENT_KEY win. Otherwise the values come from
%USERPROFILE%\\.gradharbour\\agent.env (KEY=VALUE lines), or, when an agent name is given (--agent NAME or env
GRADHARBOUR_AGENT), from %USERPROFILE%\\.gradharbour\\agents\\NAME.env, so several agents on one computer each use
their own key. A key is never read from a file inside this repo, must look like gha_ + 43 characters and is never
printed. The server must be https (http only for a test server on 127.0.0.1 or localhost).
"""
import base64
import hashlib
import http.client
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

from . import core

SCHEMA = "gradharbour.applydesk.push.v2"
# Records per sync call. The platform accepts 1 to 50, but it may make only 50 database calls per request and a record can need
# up to 9, so it answers 503 for the records it has no room for (server/agents.mjs, AGENT_SYNC_CALLS). 6 normally fit
# (server/check-free-plan-limits.mjs reads this number and measures a full call); sync() sends a 503 again.
SYNC_LIMIT = 6
MAX_CV_BYTES = 5 * 1024 * 1024   # the platform's CV size limit
MAX_DOCX_BYTES = 2 * 1024 * 1024  # the platform's limit for the Word copy of a CV
DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
REPORT_LIMIT = 8000              # X-ATS-Report: base64url characters the platform takes
STAGES = ("find", "tailor", "apply", "track")
KEY = re.compile(r"gha_[A-Za-z0-9_-]{43}")
AGENT_NAME = re.compile(r"[a-z][a-z0-9-]{1,39}")
LOCAL_HOSTS = ("127.0.0.1", "localhost")


class LinkError(Exception):
    """A link call or setting failed. status: HTTP status (None when no answer); error: the server's own text."""

    def __init__(self, message, status=None, error=None):
        super().__init__(message)
        self.status, self.error = status, error or message


class NotConfigured(LinkError):
    """No URL and no key anywhere: the link is not set up on this computer."""


def _env_file(path):
    out = {}
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            name, eq, value = line.strip().partition("=")
            if eq and not name.startswith("#"):
                out[name.strip()] = value.strip().strip("\"'")
    return out


def config(agent=None, env=None, home=None, repo=core.ROOT):
    """(url, key, agent name, where the values came from), following the precedence in the module docstring."""
    env = os.environ if env is None else env
    agent = agent or env.get("GRADHARBOUR_AGENT") or None
    if agent is not None and not AGENT_NAME.fullmatch(agent):
        raise LinkError("Agent name: 2 to 40 lowercase letters, digits or dashes, starting with a letter.")
    home = home or env.get("USERPROFILE") or os.path.expanduser("~")
    path = os.path.join(home, ".gradharbour", *(("agents", agent + ".env") if agent else ("agent.env",)))
    values = {}
    if os.path.isfile(path):
        if core.inside(path, repo):
            raise LinkError(f"{path} is inside the Apply Desk repo: keep agent keys outside every repo.")
        values = _env_file(path)
    url = env.get("GRADHARBOUR_URL") or values.get("GRADHARBOUR_URL")
    key = env.get("GRADHARBOUR_AGENT_KEY") or values.get("GRADHARBOUR_AGENT_KEY")
    if not url and not key:
        raise NotConfigured(f"The agent link is not set up: create {path} (push/AGENT-LINK.md).")
    source = "environment" if env.get("GRADHARBOUR_AGENT_KEY") else path
    return url, key, agent, source


def load(agent=None, env=None, home=None):
    """The configured Link. Raises NotConfigured when nothing is set up, LinkError when a setting is wrong."""
    url, key, agent, source = config(agent, env, home)
    return Link(url, key, agent, source)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: the key must only go to the configured server."""

    def redirect_request(self, *args):
        return None


def _ascii(value):
    """Header-safe text: spaces, controls and non-ASCII percent-encoded (what a URL parser does anyway)."""
    return re.sub(r"[^\x21-\x7e]", lambda m: urllib.parse.quote(m.group(), safe=""), value)


WS = rb"[\x00\t\n\f\r ]"


def pdf_complete(data):
    """The platform's own test (server/cvs.mjs hasPdfStructure): a %PDF- header in the first 1 KB and a final
    startxref that points at a cross-reference table or stream."""
    head = re.search(rb"%PDF-\d\.\d(?=" + WS + rb")", data[:1032])
    if not head or head.start() >= 1024:
        return False
    end = len(data.rstrip(b"\x00\t\n\f\r "))
    tail = max(0, end - 4096)
    trailer = re.search(rb"(?:^|[\r\n])startxref" + WS + rb"+(\d+)" + WS + rb"+%%EOF\Z", data[tail:end])
    if not trailer:
        return False
    stop, xref = tail + trailer.start(), int(trailer.group(1))
    if not 1 <= xref < stop:
        return False
    for offset in dict.fromkeys((xref, xref + head.start())):
        if offset >= stop:
            continue
        part = data[offset:stop]
        if re.match(WS + rb"*xref" + WS + rb"+\d+" + WS + rb"+\d+" + WS + rb"+\d{10}" + WS + rb"+\d{5}" + WS + rb"+[nf]\b", part) \
                and re.search(rb"\btrailer" + WS + rb"*<<", part):
            return True
        obj = re.match(WS + rb"*\d+" + WS + rb"+\d+" + WS + rb"+obj" + WS + rb"*<<", part)
        stream = obj and re.search(rb">>" + WS + rb"*stream(?:\r\n|\n|\r)", part)
        if stream and re.search(rb"/Type" + WS + rb"*/XRef\b", part[obj.end():stream.start()]) \
                and re.search(rb"\bendstream" + WS + rb"+endobj\b", part[stream.start():]):
            return True
    return False


def pdf_problem(path, data=None):
    """Why the platform would refuse this file as a CV ('' when it looks fine): it takes complete PDFs up to 5 MB."""
    if not path.lower().endswith(".pdf"):
        return "the CV is not a PDF (the platform takes PDF only: install LibreOffice and rebuild)"
    if os.path.getsize(path) > MAX_CV_BYTES:
        return f"the PDF is over 5 MB ({os.path.getsize(path)} bytes)"
    if data is None:
        with open(path, "rb") as f:
            data = f.read()
    return "" if pdf_complete(data) else "the PDF is not complete"


def docx_complete(data):
    """The platform's own test (server/cvs.mjs hasDocxStructure): a zip (local file header first) whose central
    directory lists word/document.xml. Nothing is unzipped."""
    if len(data) < 22 or data[:4] != b"PK\x03\x04":
        return False
    end = data.rfind(b"PK\x05\x06", max(0, len(data) - 22 - 65535), len(data) - 18)
    if end < 0:
        return False
    count, size, at = int.from_bytes(data[end + 10:end + 12], "little"), int.from_bytes(data[end + 12:end + 16], "little"), \
        int.from_bytes(data[end + 16:end + 20], "little")
    if at + size > end:
        return False
    for _ in range(count):
        if at + 46 > end or data[at:at + 4] != b"PK\x01\x02":
            return False
        n = int.from_bytes(data[at + 28:at + 30], "little")
        nxt = at + 46 + n + int.from_bytes(data[at + 30:at + 32], "little") + int.from_bytes(data[at + 32:at + 34], "little")
        if nxt > end:
            return False
        if data[at + 46:at + 46 + n] == b"word/document.xml":
            return True
        at = nxt
    return False


def docx_problem(path, data=None):
    """Why the platform would refuse this file as the Word copy of a CV ('' when it looks fine): a complete .docx up to 2 MB."""
    if not path.lower().endswith(".docx"):
        return "the Word CV is not a .docx file"
    if os.path.getsize(path) > MAX_DOCX_BYTES:
        return f"the Word CV is over 2 MB ({os.path.getsize(path)} bytes)"
    if data is None:
        with open(path, "rb") as f:
            data = f.read()
    return "" if docx_complete(data) else "the Word CV is not a complete .docx"


def encode_report(report):
    """The X-ATS-Report header: the report as compact UTF-8 JSON in base64url without padding. ValueError when the
    platform would refuse its length."""
    raw = json.dumps(report, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    text = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    if len(text) > REPORT_LIMIT:
        raise ValueError(f"the ATS report is over {REPORT_LIMIT} characters once encoded")
    return text


class Link:
    """One agent's connection. Every call names one person by candidate id and email."""

    def __init__(self, url, key, agent=None, source=""):
        try:
            p = urllib.parse.urlsplit((url or "").strip())
            p.port  # noqa: B018 - raises on a bad port
        except ValueError:
            p = None
        local = bool(p) and p.hostname in LOCAL_HOSTS
        if not p or not p.hostname or not (p.scheme == "https" or (p.scheme == "http" and local)) \
                or p.username or p.password or p.query or p.fragment:
            raise LinkError("GRADHARBOUR_URL must be https://<site> (http only for 127.0.0.1 or localhost).")
        if not KEY.fullmatch(key or ""):
            raise LinkError("GRADHARBOUR_AGENT_KEY is not an agent key (gha_ followed by 43 characters).")
        self.url, self._key, self.agent, self.source, self.local = url.strip().rstrip("/"), key, agent, source, local
        handlers = [_NoRedirect()] + ([urllib.request.ProxyHandler({})] if local else [])
        self._open = urllib.request.build_opener(*handlers).open

    def __repr__(self):
        return f"Link({self.url!r}, agent={self.agent!r})"

    def _call(self, method, path, body=None, data=None, headers=None, timeout=60, raw=False):
        h = {"Authorization": "Bearer " + self._key, "Accept": "application/json", "User-Agent": "GradHarbour-ApplyDesk/2"}
        if body is not None:
            data, h["Content-Type"] = json.dumps(body).encode("utf-8"), "application/json"
        h.update(headers or {})
        req = urllib.request.Request(self.url + path, data=data, headers=h, method=method)
        try:
            with self._open(req, timeout=timeout) as resp:
                answer = resp.read(MAX_CV_BYTES + 1) if raw else resp.read()
        except urllib.error.HTTPError as e:
            try:
                text = json.loads(e.read() or b"{}").get("error") or e.reason
            except (ValueError, AttributeError, OSError):
                text = e.reason
            if 300 <= e.code < 400:
                text = "the server answered with a redirect: check GRADHARBOUR_URL"
            raise LinkError(f"{method} {path}: {e.code} {text}", e.code, str(text)) from None
        except (urllib.error.URLError, OSError, ValueError, http.client.HTTPException) as e:
            raise LinkError(f"{method} {path}: server not reached ({getattr(e, 'reason', e)})") from None
        if raw:
            if len(answer) > MAX_CV_BYTES:
                raise LinkError(f"{method} {path}: the answer is over 5 MB")
            return answer
        try:
            return json.loads(answer or b"{}")
        except ValueError:
            raise LinkError(f"{method} {path}: the answer is not JSON") from None

    def roster(self):
        """{weekStart, people:[{candidateId,email,name,weeklyGoal,appliedThisWeek}], leases:[{candidateId,stage,agent,expiresAt}]}"""
        return self._call("GET", "/api/agent/roster")

    def person(self, candidate_id, email):
        """{person:{candidateId,email,name,mode,deleting}, profile, preferences, matches, applications}"""
        return self._call("GET", "/api/agent/people/" + urllib.parse.quote(candidate_id, safe=""),
                          headers={"X-Candidate-Email": email})

    def take_lease(self, candidate_id, email, stage, seconds=None):
        """Take or renew this person's lease for one stage. 409 (LinkError) when another agent holds it."""
        body = {"candidateId": candidate_id, "email": email, "stage": stage}
        if seconds:
            body["seconds"] = seconds
        return self._call("POST", "/api/agent/leases", body)["lease"]

    def release_lease(self, candidate_id, email, stage):
        return self._call("POST", "/api/agent/leases/release", {"candidateId": candidate_id, "email": email, "stage": stage})

    def sync(self, records):
        """Send match / application / status / close / deliverable records, at most SYNC_LIMIT per call. One result per
        record, in order. A record the call had no room for (rejected with 503) is sent again at once, as long as each
        call takes some. On a failed call the LinkError carries .partial: the results of the calls that went through."""
        results = []
        for i in range(0, len(records), SYNC_LIMIT):
            part = records[i:i + SYNC_LIMIT]
            answers = []                                     # one per record of part, once the first call went through
            left = list(range(len(part)))
            try:
                while left:
                    got = self._call("POST", "/api/agent/sync",
                                     {"schema": SCHEMA, "records": [part[n] for n in left]}).get("results") or []
                    if [r.get("key") for r in got] != [part[n]["key"] for n in left]:
                        raise LinkError("POST /api/agent/sync: the answer does not match the records sent")
                    answers = answers or [None] * len(part)
                    for n, answer in zip(left, got):
                        answers[n] = answer
                    waiting = [n for n in left if answers[n].get("state") == "rejected" and answers[n].get("status") == 503]
                    left = waiting if len(waiting) < len(left) else []
            except LinkError as e:
                e.partial = results + answers
                raise
            results += answers
        return results

    def put_cv(self, path, key, candidate_id, email, job_url, sha256, ats_score, report=None, past=False):
        """Upload one tailored CV (the exact PDF the client will see) with its ATS Hound score and, when given, its
        report (sync.ats_report: the breakdown and the advert keywords the CV lacks). ValueError, and no call, when the
        file is not one the platform takes, no longer has this SHA-256, or the report is not for this score."""
        with open(path, "rb") as f:
            data = f.read()
        problem = pdf_problem(path, data)
        if problem:
            raise ValueError(problem)
        if hashlib.sha256(data).hexdigest() != sha256:
            raise ValueError("the CV file changed after it was scored (SHA-256 differs)")
        if not isinstance(ats_score, int) or not 0 <= ats_score <= 100:
            raise ValueError("the ATS Hound score must be a whole number from 0 to 100")
        headers = {"Content-Type": "application/pdf", "X-Record-Key": key, "X-Candidate-Id": candidate_id,
                   "X-Candidate-Email": email, "X-Job-Url": _ascii(job_url), "X-Content-SHA256": sha256,
                   "X-ATS-Score": str(ats_score), "X-Filename": urllib.parse.quote(os.path.basename(path), safe="")}
        if report is not None:
            if report.get("overall") != ats_score:
                raise ValueError("the ATS report's overall score is not the CV's ATS Hound score")
            headers["X-ATS-Report"] = encode_report(report)
        if past:  # the CV really sent for a past application: the server skips the 85 floor and the daily cap for it
            headers["X-Past-Application"] = "true"
        return self._call("PUT", "/api/agent/cv", data=data, headers=headers, timeout=120)

    def put_cv_docx(self, cv_id, path, candidate_id, email, sha256):
        """Attach the Word copy (tailor.py's .docx, same stem as the PDF) to the CV version `cv_id` this agent uploaded.
        The cloud apply sends it to forms in place of the PDF. ValueError, and no call, when the file is not one the
        platform takes or no longer has this SHA-256. The same file again answers "duplicate"."""
        with open(path, "rb") as f:
            data = f.read()
        problem = docx_problem(path, data)
        if problem:
            raise ValueError(problem)
        if hashlib.sha256(data).hexdigest() != sha256:
            raise ValueError("the Word CV changed after it was checked (SHA-256 differs)")
        headers = {"Content-Type": DOCX_TYPE, "X-Candidate-Id": candidate_id, "X-Candidate-Email": email,
                   "X-Content-SHA256": sha256, "X-Filename": urllib.parse.quote(os.path.basename(path), safe="")}
        return self._call("POST", "/api/agent/cv/" + urllib.parse.quote(cv_id, safe="") + "/docx", data=data,
                          headers=headers, timeout=120)

    def put_cover_letter(self, cv_id, text, candidate_id, email):
        """Attach the cover letter's text to the CV version `cv_id` this agent uploaded (POST /api/agent/cv/:id/cover-letter),
        so the apply step can put it in the form. The same text again answers "duplicate"."""
        return self._call("POST", "/api/agent/cv/" + urllib.parse.quote(cv_id, safe="") + "/cover-letter",
                          {"candidateId": candidate_id, "email": email, "text": text})


def context(lk, candidate_id, email):
    """This person's platform context, after checking the platform answered for the same person (id and email)
    and the person has not asked for deletion. Raises LinkError otherwise."""
    if not candidate_id or not email:
        raise LinkError("profile.md needs platform_candidate_id and email")
    ctx = lk.person(candidate_id, email)
    p = ctx.get("person") or {}
    if p.get("candidateId") != candidate_id or (p.get("email") or "").lower() != email.strip().lower():
        raise LinkError(f"the platform answered for another person ({p.get('candidateId')}): stop and check profile.md")
    if p.get("deleting"):
        raise LinkError("this person asked for their data to be deleted: stop all work for them")
    return ctx


def cv(lk, candidate_id, email):
    """The base CV the customer uploaded, as bytes (GET /api/agent/people/:id/cv). Only for a person on the roster with
    autopilot on; anything else is LinkError 404 'No CV on file.'. Build facts from it in memory or a temp folder; never keep the file."""
    return lk._call("GET", "/api/agent/people/" + urllib.parse.quote(candidate_id, safe="") + "/cv",
                    headers={"X-Candidate-Email": email, "Accept": "application/pdf"}, raw=True)


def report_run(lk, summary):
    """Post one run's summary for one customer (POST /api/agent/runs). Returns the run id. Counts and short reasons only."""
    return str(lk._call("POST", "/api/agent/runs", summary).get("id") or "")


def record_self_applied(lk, candidate_id, email, url, submitted_on, notes=None, cv_sha256=None, evidence_url=None):
    """Record that the person applied to this job on their own (QA G14, appliedBy: "customer"): no team approval and no
    tailored CV needed, and the website shows it as "Applied by you" / "Applied by the customer". The job must already be a
    match. submitted_on is the Irish date they sent it (YYYY-MM-DD). cv_sha256 only when they used the CV uploaded for this
    job. Takes and gives back the apply lease. Returns the server's result ({state, id}); LinkError when it is refused."""
    if not url or not core.url_key(url).startswith("https://"):
        raise LinkError("the job link must be an https link")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", submitted_on or ""):
        raise LinkError("submitted_on must be a date (YYYY-MM-DD)")
    key = hashlib.sha256(f"v2|{candidate_id}|application|{core.url_key(url)}".encode("utf-8")).hexdigest()[:32]
    record = {"key": key, "kind": "application", "candidateId": candidate_id, "email": email, "url": url,
              "appliedBy": "customer", "submittedOn": submitted_on}
    if notes:
        record["notes"] = str(notes)[:900]
    if cv_sha256:
        record["cvSha256"] = cv_sha256.lower()
    if evidence_url:
        record["evidenceUrl"] = evidence_url
    lk.take_lease(candidate_id, email, "apply")
    try:
        result = (lk.sync([record]) or [{}])[0]
    finally:
        try:
            lk.release_lease(candidate_id, email, "apply")
        except LinkError:
            pass  # the lease runs out by itself
    if result.get("state") not in ("created", "duplicate", "updated"):
        raise LinkError("the website refused it: " + str(result.get("error") or result.get("state")), result.get("status"), result.get("error"))
    return result


def allowed_stages(mode):
    """Stages the platform takes in this service mode: all when active, none when withdrawn, outcomes otherwise."""
    return set(STAGES) if mode == "active" else set() if mode == "withdrawn" else {"track"}
