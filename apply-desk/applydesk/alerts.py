"""Job-alert emails as a job source (ported from the li-job-sniper agent's check_job_alerts step).

Job boards (LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie) email new roles minutes after they are posted. The inbox
monitor saves those alert emails, as they are, in the customer's folder under `alerts/` (`.eml`, `.html` or `.txt`).
`read_folder` turns every job link in them into a role in the same shape as the other sources, with the email's date as
the posted date, so a fresh role reaches "New in the last hour" first. Nothing is guessed: a link without a job title
and an employer next to it is skipped. Roles on LinkedIn, Indeed and Glassdoor stay on the job-board route (a team
member applies by hand in the customer's own account; software never applies there). Read emails move to
`alerts/read/`. Emails are never answered, labelled, archived or deleted.
"""
import email
import email.policy
import email.utils
import html
import os
import re

# Board job links -> (source name, the job's canonical link). Tracking links and query strings are dropped.
LINKS = [
    (re.compile(r"https?://(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com/(?:comm/)?jobs/view/(?:[^\s\"'<>/?]*?-)?(\d{6,})", re.I),
     "LinkedIn", lambda m: f"https://www.linkedin.com/jobs/view/{m.group(1)}"),
    (re.compile(r"https?://[^\s\"'<>]*linkedin\.com/[^\s\"'<>]*currentJobId=(\d{6,})", re.I),
     "LinkedIn", lambda m: f"https://www.linkedin.com/jobs/view/{m.group(1)}"),
    (re.compile(r"https?://(?:[a-z]{2}\.)?indeed\.com/(?:viewjob|rc/clk|pagead/clk)\?[^\s\"'<>]*?\bjk=([0-9a-f]{8,})", re.I),
     "Indeed", lambda m: f"https://ie.indeed.com/viewjob?jk={m.group(1)}"),
    (re.compile(r"https?://(?:www\.)?glassdoor\.(?:ie|com|co\.uk)/job-listing/[^\s\"'<>?]*?jl=?(\d{6,})[^\s\"'<>]*", re.I),
     "Glassdoor", lambda m: f"https://www.glassdoor.ie/job-listing/?jl={m.group(1)}"),
    (re.compile(r"https?://(?:www\.)?irishjobs\.ie/[^\s\"'<>?]*?(\d{6,})[^\s\"'<>?]*", re.I),
     "IrishJobs", lambda m: m.group(0).split("?")[0]),
    (re.compile(r"https?://(?:www\.)?jobs\.ie/[^\s\"'<>?]*?(\d{5,})[^\s\"'<>?]*", re.I),
     "Jobs.ie", lambda m: m.group(0).split("?")[0]),
]
NOISE = re.compile(r"^(?:view job|apply|easy apply|see (?:all|more) jobs?|new|promoted|actively recruiting|\d+ (?:connections?|applicants?)"
                   r"|be an early applicant|.*\bago|unsubscribe|manage (?:alerts|settings)|search for more.*|job alert.*)$", re.I)
EXTS = (".eml", ".html", ".htm", ".txt")


def _message(raw):
    """(body text or html, posted YYYY-MM-DD or "") from a saved email or page."""
    if raw.lstrip().lower().startswith(("<!doctype", "<html")) or not re.search(r"^(?:From|Subject|Date):", raw[:2000], re.M):
        return raw, ""
    msg = email.message_from_string(raw, policy=email.policy.default)
    posted = ""
    if msg["date"]:
        try:
            posted = email.utils.parsedate_to_datetime(str(msg["date"])).date().isoformat()
        except (TypeError, ValueError):
            posted = ""
    part = msg.get_body(preferencelist=("html", "plain"))
    return (part.get_content() if part else ""), posted


def _lines(fragment):
    text = re.sub(r"<(?:br|/p|/div|/tr|/td|/li|/h\d|/a)[^>]*>", "\n", fragment, flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    out = []
    for line in text.splitlines():
        line = re.sub(r"\s+", " ", line).strip(" ·|-·")
        if line and not NOISE.match(line) and not re.match(r"https?://", line):
            out.append(line)
    return out


def parse(raw, board_hint=""):
    """Every board job in one alert email: [dict(company, title, location, url, source, posted, via='alert', text='')]."""
    body, posted = _message(raw)
    hits = []
    for pattern, source, canon in LINKS:
        for m in pattern.finditer(body):
            hits.append((m.start(), m.end(), source, canon(m)))
    hits.sort()
    jobs, seen = [], set()
    for i, (start, end, source, url) in enumerate(hits):
        if url in seen:
            continue
        nxt = next((h[0] for h in hits[i + 1:] if h[3] != url), len(body))
        # HTML: the anchor's own text is the title; the employer and place follow it. Plain text: the title, employer and
        # place are the lines just above the link (or, when there are none, just below it).
        anchor = re.match(r"[^>]*>(.*?)</a>", body[end:end + 600], re.S | re.I)
        if anchor:
            title = (_lines(anchor.group(1)) or [""])[0]
            rest = [x for x in _lines(body[end + anchor.end():nxt]) if x != title]
            if not title:
                continue  # an image link: the title link for the same job comes next
        else:
            prev = max([h[1] for h in hits[:i]] + [0])
            block = _lines(body[max(prev, start - 400):start])[-3:] or _lines(body[end:nxt])[:3]
            title, rest = (block[0], block[1:]) if block else ("", [])
        if not title or not rest:
            continue  # nothing guessed: no title or no employer next to the link
        rest = [re.split(r"\s*·\s*", x) for x in rest]
        rest = [p.strip() for x in rest for p in x if p.strip()]
        seen.add(url)
        company = rest[0]
        location = rest[1] if len(rest) > 1 and len(rest[1]) <= 80 else ""
        jobs.append(dict(company=company[:120], title=title[:160], location=location, url=url, source=source or board_hint,
                         posted=posted, via="alert", text=""))
    return jobs


def read_folder(cdir, dry_run=False):
    """Roles from every alert email saved in <customer>/alerts/. Read files move to alerts/read/ (not on a dry run)."""
    folder = os.path.join(cdir, "alerts")
    if not os.path.isdir(folder):
        return [], 0
    jobs, read = [], 0
    for name in sorted(os.listdir(folder)):
        path = os.path.join(folder, name)
        if not (os.path.isfile(path) and name.lower().endswith(EXTS)):
            continue
        with open(path, encoding="utf-8", errors="replace") as f:
            jobs += parse(f.read())
        read += 1
        if not dry_run:
            os.makedirs(os.path.join(folder, "read"), exist_ok=True)
            os.replace(path, os.path.join(folder, "read", name))
    return jobs, read
