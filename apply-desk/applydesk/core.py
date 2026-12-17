"""Shared helpers: client folders, profile parsing, status.csv, job links and keys, dates."""
import csv
import datetime as dt
import hashlib
import os
import re
from urllib.parse import parse_qsl, quote, quote_plus, unquote
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIENTS = os.path.join(ROOT, "clients")
DUBLIN = ZoneInfo("Europe/Dublin")
# Keyword match (ATS Hound overall) a tailored CV needs; tailor.py and sync refuse lower. 60, not 85 (company audit item 60,
# 16 Dec 2026): measured on the pilot's real jobs, truthful tailored CVs scored 60-93 (median 78) and untailored base CVs
# about 55, so 85 could only be reached by copying advert words the record does not prove. 60 still needs real tailoring;
# tailor.py also requires every advert skill the record proves to be in the CV (missing_proven).
ATS_FLOOR = 60
# Job engine v2 (17 Dec 2026): customer CVs need 60 and aim for 85 (tailor.py reports a CV under the target). A profile can
# raise its own floor with "min_ats: 85" (the founder's own CV); nobody goes below ATS_FLOOR.
ATS_TARGET = 85


def ats_floor(profile):
    try:
        own = int(str((profile or {}).get("min_ats") or 0).strip())
    except ValueError:
        own = 0
    return max(ATS_FLOOR, own)

WORKER_PREFIX = "applydesk-"  # cloud-run worker folders in the temp folder (autopilot.py workers)
STALE_SECONDS = 6 * 3600  # a worker folder older than this is a leftover of a run that died: swept, and ignored as a twin

# `synced` holds the record key of each kind the platform accepted for the row (push/sync.py). `past` is "yes" for an
# application sent before the client joined GradHarbour: sync sends it as a past application (contract data rule 9).
STATUS_FIELDS = [
    "job_id", "company", "role", "location", "url", "source", "posted", "found_on", "fit", "flags",
    "status", "status_on", "attempts", "cv_file", "cv_sha256", "audit_score", "ats_score", "tailored_on",
    "cover_file", "match_id", "cv_version_id", "approved_on", "submitted_at", "confirmation", "evidence_url",
    "follow_up_on", "past", "synced", "notes", "needs_person", "score", "score_reason",
]
# emails.csv: employer emails about the client's applications, one per row. message_id is the email's Message-ID
# header (or another id that stays the same for that email); `synced` is the record key the platform took.
EMAIL_FIELDS = ["job_id", "received_on", "category", "sender", "subject", "message_id", "synced"]
# Apply Desk statuses. "applied" is the platform's "submitted".
STATUSES = ["shortlisted", "tailored", "needs_human", "applied", "interview", "offer", "rejected", "withdrawn",
            "skipped", "closed"]
# Self-declared permission types that the platform lists (customer-services.mjs PERMISSION_TYPES), and the two
# employment permits the application form offers (application-service.mjs SERVICE_VISA_TYPES).
PERMISSION_TYPES = ["", "Stamp 2", "Stamp 1G", "Stamp 1", "Stamp 4", "Student visa (UK)", "Graduate Route",
                    "Skilled Worker", "Citizen or settled", "Not sure", "Critical Skills Employment Permit",
                    "General Employment Permit"]
UNRESTRICTED = {"Stamp 4", "Citizen or settled"}


def today():
    return dt.datetime.now(DUBLIN).date().isoformat()


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def client_dir(client_id, base=None):
    return os.path.join(base or CLIENTS, client_id)


def inside(path, folder):
    """True when path (after following links) is folder or lies inside it."""
    path, folder = os.path.realpath(path), os.path.realpath(folder)
    try:
        return os.path.commonpath([path, folder]) == folder
    except ValueError:  # another drive
        return False


# Job links, compared the way the platform compares them (server/agents.mjs agentCleanUrl / agentUrlKey).
# Tracking parameters only; parameters that can carry a job id (gh_jid, id, jobId, ref, ...) are kept.
TRACKING = re.compile(r"utm_[a-z_]+|gh_src|lever-[a-z]+|source|src|trid|trk|trkinfo|trackingid|refid|fbclid|gclid"
                      r"|msclkid|mc_cid|mc_eid|_hsenc|_hsmi", re.I | re.A)
DEFAULT_PORT = {"http": 80, "https": 443}
C0_SPACE = "".join(map(chr, range(33)))


def _pct(text, extra):
    """Percent-encode controls, space, non-ASCII and `extra` like the URL standard (existing %XX stay)."""
    return "".join(c if 32 < ord(c) < 127 and c not in extra else quote(c, safe="") for c in text)


def _form(pairs):
    """application/x-www-form-urlencoded, as URLSearchParams writes it."""
    enc = lambda s: quote_plus(s, safe="*").replace("~", "%7E")
    return "&".join(f"{enc(n)}={enc(v)}" for n, v in pairs)


def _split(href):
    """(scheme, host, port, path, query, fragment) of an http(s) link, parsed like `new URL()`; query and fragment
    are None when absent. ValueError when it is not an http(s) link."""
    s = re.sub(r"[\t\n\r]", "", (href or "").strip(C0_SPACE))
    m = re.match(r"([A-Za-z][A-Za-z0-9+.-]*):(.*)", s, re.S)
    if not m or m.group(1).lower() not in DEFAULT_PORT:
        raise ValueError("not an http(s) link")
    scheme, rest = m.group(1).lower(), m.group(2)
    rest, _, frag = rest.partition("#") if "#" in rest else (rest, "", None)
    rest, _, query = rest.partition("?") if "?" in rest else (rest, "", None)
    rest = rest.replace("\\", "/").lstrip("/")
    auth, slash, path = rest.partition("/")
    hp = re.fullmatch(r"(\[[^\]]*\]|[^:@]*)(?::(\d*))?", auth)  # host[:port]; user:password@ is refused, as the platform does
    if not hp or not hp.group(1) or (hp.group(2) and int(hp.group(2)) > 65535):
        raise ValueError("bad host or port")
    host, port = unquote(hp.group(1)).lower(), hp.group(2)
    if not host.isascii():
        host = host.encode("idna").decode("ascii")
    port = int(port) if port and int(port) != DEFAULT_PORT[scheme] else None
    out = []
    segs = path.split("/") if slash else [path]
    for i, seg in enumerate(segs):  # dot segments, as the URL standard resolves them
        last, low = i == len(segs) - 1, seg.lower()
        if low in ("..", ".%2e", "%2e.", "%2e%2e"):
            out = out[:-1] + ([""] if last else [])
        elif low in (".", "%2e"):
            out += [""] if last else []
        else:
            out.append(seg)
    path = "/" + "/".join(_pct(seg, '"<>^`{}') for seg in out)
    query = None if query is None else _pct(query, "\"<>'")
    frag = None if frag is None else _pct(frag, '"<>`')
    return scheme, host, port, path, query, frag


def _join(scheme, host, port, path, query, frag):
    return (f"{scheme}://{host}" + (f":{port}" if port else "") + path + ("" if query is None else "?" + query)
            + ("" if frag is None else "#" + frag))


def clean_url(href):
    """The link the platform stores: tracking parameters removed, a plain #anchor dropped (#/ and #! app routes stay).
    ValueError when it is not an http(s) link."""
    scheme, host, port, path, query, frag = _split(href)
    if query is not None:
        pairs = parse_qsl(query, keep_blank_values=True)
        kept = [(n, v) for n, v in pairs if not TRACKING.fullmatch(n)]
        if len(kept) != len(pairs):
            query = _form(kept) or None
    if frag is not None and not frag.startswith(("/", "!")):
        frag = None
    return _join(scheme, host, port, path, query, frag)


def url_key(href):
    """The platform's comparison key for a job link: clean_url, parameters sorted, host without www., no trailing
    slash, lowercase. '' when it is not an http(s) link."""
    try:
        scheme, host, port, path, query, frag = _split(clean_url(href))
    except ValueError:
        return ""
    if query is not None:
        query = _form(sorted(parse_qsl(query, keep_blank_values=True), key=lambda p: p[0].encode("utf-16-be"))) or None
    path = re.sub(r"/+$", "", path) or "/"
    return _join(scheme, re.sub(r"^www\.", "", host), port, path, query, frag).lower()


def norm_role(role):
    return re.sub(r"\W+", " ", (role or "").lower()).strip()


def job_id(url):
    """10-hex job folder id. A plain https link (no query or app route left in its key) keeps the id earlier
    versions gave it (sha1 of host + path); any other link hashes its whole key, so ?gh_jid=1 and ?gh_jid=2 differ."""
    key = url_key(url)
    plain = key.startswith("https://") and "?" not in key and "#" not in key
    return hashlib.sha1((key[8:] if plain else "v2|" + (key or (url or "").strip())).encode()).hexdigest()[:10]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def split_list(value):
    return [p.strip() for p in re.split(r"[;,\n]", value or "") if p.strip()]


def read_profile(client_id, base=None):
    """profile.md: 'key: value' lines. Lists use ';'. Anything else, and everything after '<!--', is ignored."""
    path = os.path.join(client_dir(client_id, base), "profile.md")
    out = {}
    text = open(path, encoding="utf-8").read().split("<!--")[0]
    for line in text.splitlines():
        m = re.match(r"^([a-z_]+):\s*(.*?)\s*$", line)
        if m:
            out[m.group(1)] = m.group(2)
    out.setdefault("client_id", client_id)
    for key in ("targets", "locations", "languages", "boards", "exclude_companies", "skills", "keywords"):
        out[key] = split_list(out.get(key, ""))
    out["needs_sponsorship"] = out.get("needs_sponsorship", "").lower() in ("yes", "true", "y")
    out["remote_ok"] = out.get("remote_ok", "yes").lower() in ("yes", "true", "y")
    out["max_years"] = int(out.get("max_years") or 99)
    out["min_fit"] = int(out.get("min_fit") or 50)
    out["min_pay"] = int(out.get("min_pay") or 0) if str(out.get("min_pay") or "0").isdigit() else 0
    out["languages"] = [x.lower() for x in out["languages"]] or ["english"]
    if out.get("permission_type", "") not in PERMISSION_TYPES:
        raise ValueError(f"permission_type must be one of {PERMISSION_TYPES[1:]}")
    return out


def status_path(client_id, base=None):
    return os.path.join(client_dir(client_id, base), "status.csv")


def read_status(client_id, base=None):
    p = status_path(client_id, base)
    if not os.path.exists(p):
        return []
    with open(p, encoding="utf-8", newline="") as f:
        return [{k: (r.get(k) or "") for k in STATUS_FIELDS} for r in csv.DictReader(f)]


def write_status(client_id, rows, base=None):
    p = status_path(client_id, base)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=STATUS_FIELDS)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in STATUS_FIELDS})
    os.replace(tmp, p)


def emails_path(client_id, base=None):
    return os.path.join(client_dir(client_id, base), "emails.csv")


def read_emails(client_id, base=None):
    p = emails_path(client_id, base)
    if not os.path.exists(p):
        return []
    with open(p, encoding="utf-8", newline="") as f:
        return [{k: (r.get(k) or "") for k in EMAIL_FIELDS} for r in csv.DictReader(f)]


def write_emails(client_id, rows, base=None):
    p = emails_path(client_id, base)
    with open(p + ".tmp", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=EMAIL_FIELDS)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in EMAIL_FIELDS})
    os.replace(p + ".tmp", p)


def find_row(rows, jid):
    for r in rows:
        if r["job_id"] == jid:
            return r
    raise SystemExit(f"job {jid} is not in status.csv")


def set_status(row, status, note=""):
    if status not in STATUSES:
        raise ValueError(f"unknown status {status}")
    row["status"] = status
    row["status_on"] = today()
    if note:
        row["notes"] = (row.get("notes", "") + " | " if row.get("notes") else "") + note


def list_clients(base=None):
    base = base or CLIENTS
    return sorted(d for d in os.listdir(base) if os.path.isfile(os.path.join(base, d, "profile.md")))
