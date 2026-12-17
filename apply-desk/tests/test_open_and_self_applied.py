"""QA 17 Dec 2026, G13 and G14. G13: the run notes each posting it read as open (route --folder --job-id) and the run summary
sends those job links as checkedOpenUrls (report --folder), so the team may take the role. G14: a role the person applied to
on their own is recorded with appliedBy "customer" (link.record_self_applied, autopilot.py self-applied). Made-up customers
only (example.com); HTTP is faked at the link's opener and at autopilot.fetch_page."""
import datetime as dt
import io
import json
import os
import sys
import urllib.error

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autopilot  # noqa: E402
from applydesk import core, link  # noqa: E402
from test_autopilot import Fake, Resp  # noqa: E402

OPEN_PAGE = "<main><h1>Sales Development Representative</h1><p>" + "Join our Dublin team and help customers grow. " * 10 + "</p><a>Apply now</a></main>"
CLOSED_PAGE = "<main><h1>Sales Development Representative</h1><p>" + "Join our Dublin team. " * 10 + "This job is no longer accepting applications.</p></main>"


class SyncFake(Fake):
    """Fake plus /api/agent/sync: answers each record with `answer` (a dict, or a function of the record)."""

    def __init__(self, answer=None, **kw):
        super().__init__(**kw)
        self.answer = answer or {"state": "created", "id": "app-1"}

    def open(self, req, timeout=None):
        if req.full_url.endswith("/api/agent/sync"):
            body = json.loads(req.data)
            self.calls.append((req.get_method(), "/api/agent/sync", body, dict(req.header_items())))
            out = [dict({"key": r["key"], "kind": r["kind"]}, **(self.answer(r) if callable(self.answer) else self.answer)) for r in body["records"]]
            return Resp(json.dumps({"results": out}).encode())
        return super().open(req, timeout)


def folder_with(tmp_path, rows):
    base = tmp_path / "work"
    os.makedirs(base / "cust", exist_ok=True)
    full = []
    for r in rows:
        row = {k: "" for k in core.STATUS_FIELDS}
        row.update(r)
        full.append(row)
    core.write_status("cust", full, str(base))
    return str(base / "cust")


def status(folder):
    return {r["job_id"]: r for r in core.read_status(os.path.basename(folder), os.path.dirname(folder))}


# ---- G13: posting seen open
def test_posting_open_reads_the_page():
    assert autopilot.posting_open(OPEN_PAGE)
    assert not autopilot.posting_open(CLOSED_PAGE)
    assert not autopilot.posting_open(None)
    assert not autopilot.posting_open("<p>Apply</p>")  # too little text to say anything


def test_route_with_folder_notes_an_open_posting_only(tmp_path, monkeypatch, capsys):
    folder = folder_with(tmp_path, [{"job_id": "j1", "url": "https://jobs.example.com/a", "status": "shortlisted"},
                                    {"job_id": "j2", "url": "https://jobs.example.com/b", "status": "shortlisted"},
                                    {"job_id": "j3", "url": "https://jobs.example.com/c", "status": "shortlisted"}])
    monkeypatch.setattr(autopilot, "fetch_page", lambda url: (url, OPEN_PAGE))
    assert autopilot.main(["route", "https://jobs.example.com/a", "--folder", folder, "--job-id", "j1"]) == 0
    assert capsys.readouterr().out.strip() == "none"  # the one-word answer is unchanged
    monkeypatch.setattr(autopilot, "fetch_page", lambda url: (url, CLOSED_PAGE))
    assert autopilot.main(["route", "https://jobs.example.com/b", "--folder", folder, "--job-id", "j2"]) == 0

    def down(url):
        raise OSError("down")
    monkeypatch.setattr(autopilot, "fetch_page", down)
    assert autopilot.main(["route", "https://jobs.example.com/c", "--folder", folder, "--job-id", "j3"]) == 0
    capsys.readouterr()
    rows = status(folder)
    assert rows["j1"]["open_checked_at"].endswith("Z")
    assert rows["j2"]["open_checked_at"] == "" and rows["j3"]["open_checked_at"] == ""
    # --folder without --job-id is refused; a job board is never fetched or noted
    assert autopilot.main(["route", "https://jobs.example.com/a", "--folder", folder]) == 1
    assert autopilot.main(["route", "https://www.linkedin.com/jobs/view/1", "--folder", folder, "--job-id", "j3"]) == 0
    assert status(folder)["j3"]["open_checked_at"] == ""


def test_open_links_keeps_recent_roles_still_to_apply(tmp_path):
    now = dt.datetime(2026, 12, 17, 12, 0, tzinfo=dt.timezone.utc)
    recent, old = "2026-12-17T09:00:00Z", "2026-12-16T09:00:00Z"
    folder = folder_with(tmp_path, [
        {"job_id": "a", "url": "https://jobs.example.com/a", "status": "tailored", "open_checked_at": recent},
        {"job_id": "b", "url": "https://jobs.example.com/b", "status": "shortlisted", "open_checked_at": old},
        {"job_id": "c", "url": "https://jobs.example.com/c", "status": "applied", "open_checked_at": recent},
        {"job_id": "d", "url": "https://jobs.example.com/d", "status": "closed", "open_checked_at": recent},
        {"job_id": "e", "url": "http://jobs.example.com/e", "status": "tailored", "open_checked_at": recent},
        {"job_id": "f", "url": "https://jobs.example.com/f", "status": "needs_human", "open_checked_at": "not a date"},
        {"job_id": "g", "url": "https://jobs.example.com/g", "status": "needs_human", "open_checked_at": recent}])
    assert autopilot.open_links(folder, now) == ["https://jobs.example.com/a", "https://jobs.example.com/g"]


def test_report_with_folder_sends_checked_open_urls(tmp_path, capsys):
    seen = core.now_iso()
    folder = folder_with(tmp_path, [{"job_id": "a", "url": "https://jobs.example.com/a", "status": "tailored", "open_checked_at": seen},
                                    {"job_id": "b", "url": "https://jobs.example.com/b", "status": "tailored"}])
    path = tmp_path / "s.json"
    path.write_text(json.dumps({"found": 2, "built": 1, "checkedOpen": ["m-1", "", 7], "checkedOpenUrls": ["https://jobs.example.com/x", "http://no"]}))
    fake = Fake()
    assert autopilot.main(["report", "cand-1", str(path), "--folder", folder], lk=fake.link) == 0
    assert "run-77" in capsys.readouterr().out
    body = fake.calls[-1][2]
    assert body["checkedOpen"] == ["m-1"]
    assert body["checkedOpenUrls"] == ["https://jobs.example.com/x", "https://jobs.example.com/a"]
    # without --folder and with nothing seen open, the summary has neither field (as before)
    path.write_text(json.dumps({"found": 1}))
    assert autopilot.main(["report", "cand-1", str(path)], lk=fake.link) == 0
    assert "checkedOpen" not in fake.calls[-1][2] and "checkedOpenUrls" not in fake.calls[-1][2]


# ---- G14: the person applied on their own
def test_record_self_applied_sends_applied_by_customer_under_the_apply_lease():
    fake = SyncFake()
    result = link.record_self_applied(fake.link, "cand-1", "riya@example.com", "https://jobs.example.com/accenture-1?utm_source=x",
                                      "2026-12-15", notes="Sent on the careers page.")
    assert result["state"] == "created"
    paths = [(m, p) for m, p, _, _ in fake.calls]
    assert paths == [("POST", "/api/agent/leases"), ("POST", "/api/agent/sync"), ("POST", "/api/agent/leases/release")]
    assert fake.calls[0][2]["stage"] == "apply" and fake.held == set()
    record = fake.calls[1][2]["records"][0]
    assert {k: record[k] for k in ("kind", "candidateId", "email", "appliedBy", "submittedOn", "notes")} == {
        "kind": "application", "candidateId": "cand-1", "email": "riya@example.com", "appliedBy": "customer",
        "submittedOn": "2026-12-15", "notes": "Sent on the careers page."}
    assert "cvSha256" not in record and "past" not in record
    # the same key sync.py uses for this job's application, so a later sync sees it as sent
    from applydesk import sync
    assert record["key"] == sync.record_key("cand-1", "application", "https://jobs.example.com/accenture-1")


def test_record_self_applied_refusals():
    fake = SyncFake(answer={"state": "rejected", "status": 409, "error": "This job was closed. Nothing can be applied to it."})
    with pytest.raises(link.LinkError, match="was closed") as e:
        link.record_self_applied(fake.link, "cand-1", "riya@example.com", "https://jobs.example.com/a", "2026-12-15")
    assert e.value.status == 409 and fake.held == set()  # the lease is given back after a refusal too
    for url, day in [("http://jobs.example.com/a", "2026-12-15"), ("https://jobs.example.com/a", "15/12/2026")]:
        with pytest.raises(link.LinkError):
            link.record_self_applied(SyncFake().link, "cand-1", "riya@example.com", url, day)


def test_self_applied_command(capsys):
    fake = SyncFake()
    assert autopilot.main(["self-applied", "cand-1", "riya@example.com", "https://jobs.example.com/a", "--on", "2026-12-15",
                           "--cv-sha256", "A" * 64], lk=fake.link) == 0
    assert capsys.readouterr().out.strip() == "created app-1"
    assert fake.calls[1][2]["records"][0]["cvSha256"] == "a" * 64
    refused = SyncFake(answer={"state": "rejected", "status": 422, "error": "Send submittedOn from 2020-01-01 to today."})
    assert autopilot.main(["self-applied", "cand-1", "riya@example.com", "https://jobs.example.com/a", "--on", "2030-01-01"], lk=refused.link) == 1
    assert "to today" in capsys.readouterr().err
    assert autopilot.main(["self-applied", "../x", "riya@example.com", "https://jobs.example.com/a", "--on", "2026-12-15"], lk=SyncFake().link) == 1
