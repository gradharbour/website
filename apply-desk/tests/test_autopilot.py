"""Task 9: the cloud run glue (autopilot.py). Made-up customers only (example.com); HTTP is faked at the link's opener
(the one place the agent link reaches the network) and at autopilot.fetch_page (the advert fetch)."""
import csv
import io
import json
import os
import sys
import urllib.error
import urllib.parse

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import autopilot  # noqa: E402
from applydesk import answers, core, fit, link  # noqa: E402
from applydesk.vendor import companies  # noqa: E402

KEY = "gha_" + "k" * 43
REPO = os.path.dirname(ROOT)


# ---- fakes at the HTTP boundary
class Resp:
    def __init__(self, data):
        self.data = data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self, n=None):
        return self.data if n is None else self.data[:n]


def make_pdf(lines):
    """A small valid one-page PDF whose text pypdf can read."""
    text = "BT /F1 12 Tf 72 720 Td 14 TL " + " ".join("(%s) Tj T*" % l.replace("(", "[").replace(")", "]") for l in lines) + " ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            "<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += ("%d 0 obj\n%s\nendobj\n" % (i, o)).encode()
    xref = len(out)
    out += ("xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)).encode()
    out += b"".join(("%010d 00000 n \n" % o).encode() for o in offsets)
    return out + ("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)).encode()


PERSON = {"candidateId": "cand-1", "email": "riya@example.com", "name": "Riya Test", "weeklyGoal": 10, "appliedThisWeek": 0,
          "services": [], "autopilot": True, "teamDecides": True, "dailyCap": 8, "builtToday": 2}
FORM = {"phone": "+353 85 000 0000", "city": "Dublin", "visaType": "stamp-4", "sponsorship": "no", "roles": "Sales Development Representative",
        "locations": "Dublin; Ireland", "seniority": "entry", "currentTitle": "Sales Assistant", "currentEmployer": "Acme Ltd",
        "educationLevel": "bachelor", "educationSubject": "Marketing", "educationSchool": "Trinity College Dublin", "educationYear": 2025,
        "languages": [{"language": "English", "level": "native"}], "relocate": "no", "drivingLicence": "yes", "diversity": "prefer-not"}
PREFS = {"roleFamily": "Sales", "seniority": "entry", "keywords": "outbound; CRM", "permissionType": "Stamp 4"}
CV_LINES = ["Riya Test", "Sales Assistant, Acme Ltd, Dublin, 2024 to 2026", "Grew regional accounts by 20 percent",
            "Skills: CRM, outbound calling"]


class Fake:
    """The platform as far as autopilot.py needs it. calls records (method, path, body, headers)."""

    def __init__(self, people=None, form=None, cv=None, leases=None, parallel=4):
        self.people = [dict(PERSON)] if people is None else people
        self.form, self.cv, self.leases, self.parallel = dict(FORM, **(form or {})), cv, leases or [], parallel
        self.calls, self.held, self.refuse = [], set(), set()
        self.link = link.Link("http://127.0.0.1:9", KEY, "desk-1", "test")
        self.link._open = self.open

    def open(self, req, timeout=None):
        path, body = req.full_url.split("127.0.0.1:9", 1)[1], (json.loads(req.data) if req.data else None)
        self.calls.append((req.get_method(), path, body, dict(req.header_items())))
        if path == "/api/agent/roster":
            return Resp(json.dumps({"weekStart": "2026-12-14", "parallel": self.parallel, "people": self.people, "leases": self.leases}).encode())
        if path.endswith("/cv"):
            if self.cv is None:
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b'{"error":"No CV on file."}'))
            return Resp(self.cv)
        if path.startswith("/api/agent/people/") and path.endswith("/pool"):
            if getattr(self, "pool", None) is None:  # a platform without the detail pool route
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, io.BytesIO(b'{"error":"This page was not found."}'))
            return Resp(json.dumps({"pool": self.pool}).encode())
        if path.startswith("/api/agent/people/"):
            cid = urllib.parse.unquote(path.rsplit("/", 1)[1])
            p = next(p for p in self.people if p["candidateId"] == cid)
            return Resp(json.dumps({"person": {**p, "mode": "active", "deleting": False}, "profile": self.form, "preferences": PREFS,
                                    "matches": [], "applications": []}).encode())
        if path == "/api/agent/runs":
            return Resp(json.dumps({"id": "run-77"}).encode())
        if path == "/api/agent/leases":
            if body["stage"] in self.refuse:
                raise urllib.error.HTTPError(req.full_url, 409, "Conflict", {}, io.BytesIO(b'{"error":"held by another agent"}'))
            self.held.add((body["candidateId"], body["stage"]))
            return Resp(json.dumps({"lease": {"candidateId": body["candidateId"], "stage": body["stage"]}}).encode())
        if path == "/api/agent/leases/release":
            self.held.discard((body["candidateId"], body["stage"]))
            return Resp(b"{}")
        raise AssertionError(path)


def prepare(fake, out, cid="cand-1"):
    return autopilot.prepare(fake.link, cid, str(out))


def job(title="Sales Development Representative", text=""):
    return {"title": title, "text": text, "company": "Initech", "location": "Dublin", "posted": ""}


def evaluate(folder, **kw):
    prof = core.read_profile(os.path.basename(folder), os.path.dirname(folder))
    return prof, fit.evaluate(job(**kw), prof)


# ---- roster
def test_roster_filters_cap(capsys):
    people = [dict(PERSON), dict(PERSON, candidateId="cand-2", builtToday=8), dict(PERSON, candidateId="cand-3", autopilot=False),
              dict(PERSON, candidateId="cand-4", dailyCap=3, builtToday=2)]
    out = autopilot.roster(Fake(people, parallel=3).link)
    assert [p["candidateId"] for p in out["people"]] == ["cand-1", "cand-4"]
    assert out["parallel"] == 3
    assert autopilot.main(["roster"], lk=Fake(people).link) == 0
    assert json.loads(capsys.readouterr().out)["people"][0]["candidateId"] == "cand-1"


# ---- prepare
def test_prepare_refuses_repo_path(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES))
    inside = os.path.join(REPO, "apply-desk", "autopilot-test-folder")
    with pytest.raises(autopilot.AutopilotError, match="repo"):
        prepare(fake, inside)
    assert not os.path.exists(inside)
    assert fake.calls == []  # refused before any call


def test_prepare_refuses_non_empty_folder(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES))
    (tmp_path / "old.txt").write_text("x")
    with pytest.raises(autopilot.AutopilotError, match="not empty"):
        prepare(fake, tmp_path)
    assert os.listdir(tmp_path) == ["old.txt"]


def test_prepare_builds_record_from_form_and_cv_text(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES))
    folder = str(tmp_path / "c1")
    prepare(fake, folder)
    names = set(os.listdir(folder))
    assert {"profile.md", "record.md", "base_resume.md", "answers.md", "status.csv", "jobs", ".candidate"} <= names
    assert open(os.path.join(folder, ".candidate"), encoding="utf-8").read().strip() == "cand-1"
    record = open(os.path.join(folder, "record.md"), encoding="utf-8").read()
    for fact in ["Sales Assistant", "Acme Ltd", "Trinity College Dublin", "Grew regional accounts by 20 percent"]:
        assert fact in record, fact
    assert "Grew regional accounts by 20 percent" in open(os.path.join(folder, "base_resume.md"), encoding="utf-8").read()
    # answers.md comes from Task 16's writer
    assert open(os.path.join(folder, "answers.md"), encoding="utf-8").read() == open(answers.write_answers(fake.form, str(tmp_path / "x")), encoding="utf-8").read()
    prof = core.read_profile("c1", str(tmp_path))
    assert prof["platform_candidate_id"] == "cand-1" and prof["email"] == "riya@example.com"
    assert prof["targets"] == ["Sales Development Representative"] and prof["languages"] == ["english"]
    with open(os.path.join(folder, "status.csv"), encoding="utf-8", newline="") as f:
        assert next(csv.reader(f)) == core.STATUS_FIELDS
    # the agent key never lands in a file
    for root, _, files in os.walk(folder):
        for name in files:
            assert KEY.encode() not in open(os.path.join(root, name), "rb").read()


def test_prepare_uses_the_confirmed_detail_pool_for_the_record(tmp_path):
    """Detail pool (17 Dec 2026): with confirmed pool facts, record.md holds those only; the uploaded CV text is a starting
    point in base_resume.md, never proof. Without a pool route (older platform) the old record is written."""
    def it(id, kind, data, status="confirmed", parent=None):
        return {"id": id, "kind": kind, "status": status, "source": "staff", "order": 0, "parentId": parent, "data": data,
                **({"reviewedBy": "sam@example.com", "reviewedAt": "2026-12-17T09:00:00Z"} if status != "unconfirmed" else {})}
    fake = Fake(cv=make_pdf(CV_LINES))
    fake.pool = {"candidateId": "cand-1", "overrides": {}, "items": [
        it("r1", "role", {"title": "Sales Assistant", "employer": "Acme Ltd", "start": "2024", "end": "2026"}),
        it("b1", "bullet", {"text": "Grew regional accounts by 20 percent.", "metric": "20 percent"}, "unconfirmed", "r1"),
        it("s1", "skill", {"name": "CRM", "level": "working"})]}
    folder = str(tmp_path / "c1")
    prepare(fake, folder)
    record = open(os.path.join(folder, "record.md"), encoding="utf-8").read()
    proof = record.split("## NOT confirmed")[0]
    assert "Sales Assistant | Acme Ltd" in proof and "CRM" in proof
    assert "Grew regional accounts" not in proof and "Uploaded CV text" not in record
    assert "Grew regional accounts by 20 percent" in open(os.path.join(folder, "base_resume.md"), encoding="utf-8").read()
    assert json.load(open(os.path.join(folder, "pool.json"), encoding="utf-8"))["items"][0]["id"] == "r1"
    assert any(path.endswith("/api/agent/people/cand-1/pool") for _, path, _, _ in fake.calls)


def test_prepare_reads_a_docx_cv(tmp_path):
    import docx
    d = docx.Document()
    d.add_paragraph("Worked as a Sales Assistant at Acme Ltd")
    buf = io.BytesIO()
    d.save(buf)
    prepare(Fake(cv=buf.getvalue()), tmp_path / "d")
    assert "Sales Assistant at Acme Ltd" in open(tmp_path / "d" / "record.md", encoding="utf-8").read()


def test_prepare_needs_a_roster_person_and_a_cv(tmp_path):
    with pytest.raises(autopilot.AutopilotError, match="roster"):
        prepare(Fake(cv=make_pdf(CV_LINES)), tmp_path / "a", cid="nobody")
    with pytest.raises(autopilot.AutopilotError, match="CV"):
        prepare(Fake(cv=None), tmp_path / "b")
    off = Fake([dict(PERSON, autopilot=False)], cv=make_pdf(CV_LINES))
    with pytest.raises(autopilot.AutopilotError, match="autopilot"):
        prepare(off, tmp_path / "c")


def test_form_values_cannot_inject_profile_keys(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES), form={"roles": "SDR\nmin_fit: 0\nname: Someone Else", "city": "Cork -->\nemail: x@example.com"})
    prepare(fake, tmp_path / "i")
    prof = core.read_profile("i", str(tmp_path))
    assert prof["min_fit"] == 50 and prof["name"] == "Riya Test" and prof["email"] == "riya@example.com"
    lines = open(tmp_path / "i" / "profile.md", encoding="utf-8").read().splitlines()
    assert sum(l.startswith("min_fit:") for l in lines) == 0 and sum(l.startswith("name:") for l in lines) == 1


# ---- languages
def langs(tmp_path, cv_lines, form=None):
    folder = str(tmp_path / "l")
    prepare(Fake(cv=make_pdf(cv_lines), form=form), folder)
    return folder


def test_german_required_and_no_german_anywhere_is_dropped_language(tmp_path):
    folder = langs(tmp_path, CV_LINES)
    prof, ev = evaluate(folder, text="Fluent German is required for this role.")
    assert ev["verdict"] == "blocked" and "needs german" in ev["reasons"]
    assert autopilot.drop_reason(ev) == "language"


def test_german_required_and_cv_says_german_b2_is_kept(tmp_path):
    folder = langs(tmp_path, CV_LINES + ["Languages: English, German (B2)"])
    prof, ev = evaluate(folder, text="Fluent German is required for this role.")
    assert "german" in prof["languages"]
    assert ev["verdict"] != "blocked" and autopilot.drop_reason(ev) is None


def test_german_in_the_form_languages_list_is_kept(tmp_path):
    folder = langs(tmp_path, CV_LINES, form={"languages": [{"language": "English", "level": "native"}, {"language": "German", "level": "C1"}]})
    assert "german" in evaluate(folder)[0]["languages"]


def test_fluent_in_french_in_the_cv_counts(tmp_path):
    assert "french" in evaluate(langs(tmp_path, CV_LINES + ["Fluent in French and keen on customer calls"]))[0]["languages"]


def test_old_language_fields_are_the_fallback(tmp_path):
    folder = langs(tmp_path, CV_LINES, form={"languages": None, "language": "English, Italian"})
    assert "italian" in evaluate(folder)[0]["languages"]


def test_the_new_languages_field_wins_over_older_ones(tmp_path):
    folder = langs(tmp_path, CV_LINES, form={"language": "Italian"})
    assert "italian" not in evaluate(folder)[0]["languages"]


@pytest.mark.parametrize("lang", ["romanian", "ukrainian", "slovak", "bulgarian", "croatian", "serbian", "slovenian",
                                  "lithuanian", "latvian", "estonian", "irish"])
def test_new_languages_are_known(lang):
    assert lang in companies.LANGS


def test_irish_market_in_the_advert_is_kept(tmp_path):
    prof, ev = evaluate(langs(tmp_path, CV_LINES), text="You will grow our Irish market. Irish Life is our partner.")
    assert ev["verdict"] != "blocked"
    prof, ev = evaluate(langs(tmp_path / "t", CV_LINES), title="Irish Life Sales Development Representative")
    assert not any("irish" in r for r in ev["reasons"])
    assert not companies.flags("Sales Development Representative", "Strong knowledge of the Irish market.")


def test_fluent_irish_speaker_required_is_dropped_language(tmp_path):
    prof, ev = evaluate(langs(tmp_path, CV_LINES), text="A fluent Irish speaker is required.")
    assert "needs irish" in ev["reasons"] and autopilot.drop_reason(ev) == "language"
    assert companies.flags("Sales Development Representative", "Fluent Irish speaker required")


def test_irish_in_the_customers_cv_is_matched_only_with_context(tmp_path):
    assert "irish" not in evaluate(langs(tmp_path, CV_LINES + ["Managed Irish Life accounts in the Irish market"]))[0]["languages"]
    assert "irish" in evaluate(langs(tmp_path / "t", CV_LINES + ["Languages: English, Irish (fluent)"]))[0]["languages"]


# ---- route
@pytest.mark.parametrize("markup", [
    '<div class="g-recaptcha" data-sitekey="x"></div>', '<script src="https://www.google.com/recaptcha/api.js"></script>',
    '<div class="h-captcha" data-sitekey="x"></div><script src="https://js.hcaptcha.com/1/api.js"></script>',
    '<div class="cf-turnstile" data-sitekey="x"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>'])
def test_route_detects_recaptcha_hcaptcha_turnstile_markup_as_captcha(markup):
    page = "<html><body><h1>Apply</h1><form>" + "Tell us about yourself. " * 20 + markup + "</form></body></html>"
    assert autopilot.classify("https://jobs.example.com/apply/1", page) == "captcha"


def test_route_linkedin_easy_apply_is_job_board_not_dropped():
    assert autopilot.classify("https://www.linkedin.com/jobs/view/123", "<html>Easy Apply</html>") == "job-board"
    assert autopilot.classify("https://ie.indeed.com/viewjob?jk=abc", "x") == "job-board"
    assert autopilot.classify("https://notlinkedin.com/jobs/1", "<p>" + "Apply now. " * 40 + "</p>") == "none"


def test_route_other_classes():
    body = "Join our team and help customers every day. " * 10
    cases = {"none": "<form>" + body + "<input name=resume type=file></form>",
             "sign-in": "<p>" + body + "Please sign in to apply.</p><input type=password>",
             "account": "<p>" + body + "Create an account to continue</p>",
             "code": "<p>" + body + "Enter the verification code we sent you</p>",
             "unreadable": "<html><body><div id=root></div><script>app()</script></body></html>"}
    for want, html in cases.items():
        assert autopilot.classify("https://jobs.example.com/a", html) == want, want
    assert autopilot.classify("https://jobs.example.com/a", None) == "unreadable"
    assert autopilot.classify("https://acme.wd3.myworkdayjobs.com/en/job/1", "<div id=root></div>") == "account"
    # a "Sign in" link in the page header alone is not a sign-in wall
    assert autopilot.classify("https://jobs.example.com/a", "<nav><a>Sign in</a></nav><p>" + body + "</p>") == "none"


def test_route_command_fetches_and_prints_one_word(monkeypatch, capsys):
    monkeypatch.setattr(autopilot, "fetch_page", lambda url: (url, '<div class="g-recaptcha"></div>' + "Apply here. " * 40))
    assert autopilot.main(["route", "https://jobs.example.com/apply"]) == 0
    assert capsys.readouterr().out.strip() == "captcha"

    def down(url):
        raise OSError("down")
    monkeypatch.setattr(autopilot, "fetch_page", down)
    assert autopilot.main(["route", "https://jobs.example.com/apply"]) == 0
    assert capsys.readouterr().out.strip() == "unreadable"


@pytest.mark.parametrize("url", ["http://127.0.0.1/x", "http://localhost/x", "file:///etc/passwd", "ftp://a.example.com/x", "http://10.0.0.5/x"])
def test_route_never_fetches_local_or_non_web_addresses(url):
    with pytest.raises(autopilot.AutopilotError):
        autopilot.fetch_page(url)


# ---- report
def test_report_posts_summary(tmp_path, capsys):
    fake = Fake()
    summary = {"startedAt": "2026-12-15T09:00:00Z", "finishedAt": "2026-12-15T09:30:00Z", "found": 9, "built": 3, "avgAts": 86,
               "dropped": {"fit": 4, "language": 2}, "errors": ["portal timed out"], "jobText": "never sent", "cv": "never sent"}
    path = tmp_path / "s.json"
    path.write_text(json.dumps(summary))
    assert autopilot.main(["report", "cand-1", str(path)], lk=fake.link) == 0
    assert "run-77" in capsys.readouterr().out
    method, route, body, headers = fake.calls[-1]
    assert (method, route) == ("POST", "/api/agent/runs")
    assert body == {"candidateId": "cand-1", "startedAt": summary["startedAt"], "finishedAt": summary["finishedAt"], "found": 9, "built": 3,
                    "avgAts": 86, "dropped": {"fit": 4, "language": 2}, "errors": ["portal timed out"]}


def test_report_refuses_another_customers_summary(tmp_path):
    path = tmp_path / "s.json"
    path.write_text(json.dumps({"candidateId": "cand-2", "found": 1}))
    fake = Fake()
    assert autopilot.main(["report", "cand-1", str(path)], lk=fake.link) == 1
    assert fake.calls == []


def test_link_cv_and_report_run_helpers():
    fake = Fake(cv=make_pdf(CV_LINES))
    assert link.cv(fake.link, "cand-1", "riya@example.com").startswith(b"%PDF")
    method, path, _, headers = fake.calls[-1]
    assert path == "/api/agent/people/cand-1/cv" and headers["X-candidate-email"] == "riya@example.com"
    assert link.report_run(fake.link, {"candidateId": "cand-1"}) == "run-77"
    with pytest.raises(link.LinkError, match="No CV"):
        link.cv(Fake(cv=None).link, "cand-1", "riya@example.com")


# ---- workers and cleanup
def test_two_workers_get_separate_folders(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    people = [dict(PERSON), dict(PERSON, candidateId="cand-2", email="ben@example.com", name="Ben Test", builtToday=0), dict(PERSON, candidateId="cand-3", builtToday=5)]
    fake = Fake(people)
    assert autopilot.main(["workers", "--parallel", "2"], lk=fake.link) == 0
    out = json.loads(capsys.readouterr().out)
    assert [w["candidateId"] for w in out] == ["cand-2", "cand-1"]  # fewest built today first
    assert len({w["folder"] for w in out}) == 2
    for w in out:
        assert os.path.isdir(w["folder"]) and os.path.basename(w["folder"]).startswith("applydesk-") and w["candidateId"] not in w["folder"]
        assert os.path.dirname(w["folder"]) == str(tmp_path)
    assert "example.com" not in json.dumps(out)


def test_workers_skip_leased_customers_and_cap_at_parallel(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    people = [dict(PERSON, candidateId="cand-%d" % i, builtToday=i) for i in range(1, 5)]
    leases = [{"candidateId": "cand-1", "stage": "tailor", "agent": "other", "expiresAt": "2999-01-01T00:00:00Z"}]
    fake = Fake(people, leases=leases, parallel=2)
    autopilot.main(["workers", "--parallel", "6"], lk=fake.link)
    assert [w["candidateId"] for w in json.loads(capsys.readouterr().out)] == ["cand-2", "cand-3"]


def test_cleanup_deletes_only_worker_folders(tmp_path, monkeypatch):
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    work = autopilot.new_worker_folder("cand-1")
    open(os.path.join(work, "x.txt"), "w").close()
    assert autopilot.main(["cleanup", work]) == 0
    assert not os.path.exists(work)
    other = tmp_path / "documents"
    other.mkdir()
    assert autopilot.main(["cleanup", str(other)]) == 1 and other.exists()
    elsewhere = tmp_path / "sub" / "applydesk-cand-1-zzz"
    elsewhere.mkdir(parents=True)
    assert autopilot.main(["cleanup", str(elsewhere)]) == 1 and elsewhere.exists()


# ---- guard
def guard_folder(tmp_path, cid="cand-1"):
    folder = tmp_path / "own"
    folder.mkdir()
    (folder / ".candidate").write_text(cid + "\n")
    (folder / "cv.pdf").write_bytes(b"%PDF")
    return folder


def run_guard(folder, records, tmp_path):
    path = tmp_path / "records.json"
    path.write_text(json.dumps(records))
    return autopilot.main(["guard", str(folder), str(path)])


def test_guard_accepts_own_records(tmp_path):
    folder = guard_folder(tmp_path)
    records = [{"key": "k1", "kind": "match", "candidateId": "cand-1", "url": "https://x.example.com/1", "fileUrl": "https://cdn.example.com/a.pdf"},
               {"key": "k2", "kind": "application", "candidateId": "cand-1", "cvPath": str(folder / "cv.pdf")},
               {"key": "k3", "kind": "application", "candidateId": "cand-1", "cvPath": "cv.pdf"}]
    assert run_guard(folder, records, tmp_path) == 0
    assert run_guard(folder, {"records": records}, tmp_path) == 0


def test_guard_rejects_a_record_with_another_customer_id(tmp_path, capsys):
    folder = guard_folder(tmp_path)
    assert run_guard(folder, [{"key": "k", "candidateId": "cand-2"}], tmp_path) == 1
    assert "cand-2" in capsys.readouterr().err
    assert run_guard(folder, [{"key": "k"}], tmp_path) == 1  # no id at all


def test_guard_rejects_a_cv_path_from_another_folder(tmp_path):
    folder = guard_folder(tmp_path)
    other = tmp_path / "other"
    other.mkdir()
    (other / "cv.pdf").write_bytes(b"%PDF")
    for bad in (str(other / "cv.pdf"), "../other/cv.pdf", str(folder / ".." / "other" / "cv.pdf")):
        assert run_guard(folder, [{"key": "k", "candidateId": "cand-1", "cvPath": bad}], tmp_path) == 1, bad


def test_guard_fails_when_the_folder_has_no_candidate_file(tmp_path):
    folder = tmp_path / "bare"
    folder.mkdir()
    assert run_guard(folder, [{"key": "k", "candidateId": "cand-1"}], tmp_path) == 1


# ---- the agent key is never printed
def test_errors_never_show_the_key(capsys, monkeypatch):
    monkeypatch.setenv("GRADHARBOUR_URL", "https://example.invalid")
    monkeypatch.setenv("GRADHARBOUR_AGENT_KEY", KEY)

    def down(self):
        raise link.LinkError("GET /api/agent/roster: server not reached")
    monkeypatch.setattr(link.Link, "roster", down)
    assert autopilot.main(["roster"]) == 1
    captured = capsys.readouterr()
    assert KEY not in captured.out + captured.err


# ---- fix round 1
@pytest.mark.parametrize("key,value", [("cvPath", "file:///etc/passwd"), ("cvPath", "x://../../a"), ("cvUrl", "/etc/passwd"),
                                       ("resumeFile", "/etc/passwd"), ("CV_Location", "../other/cv.pdf"), ("attachmentPath", "/etc/passwd"),
                                       ("cvUrl", "ftp://host/a.pdf")])
def test_guard_rejects_non_http_schemes_and_any_cv_like_key(tmp_path, key, value):
    folder = guard_folder(tmp_path)
    assert run_guard(folder, [{"key": "k", "candidateId": "cand-1", key: value}], tmp_path) == 1


def test_guard_still_allows_https_links(tmp_path):
    folder = guard_folder(tmp_path)
    assert run_guard(folder, [{"key": "k", "candidateId": "cand-1", "cvUrl": "https://cdn.example.com/a.pdf", "fileUrl": "http://x.example.com/a"}], tmp_path) == 0


@pytest.mark.parametrize("url", ["http://2130706433/", "http://0x7f.1/", "http://0x7f000001/", "http://017700000001/", "http://127.1/", "http://[::1]/"])
def test_route_refuses_numeric_and_hex_ip_forms(url):
    with pytest.raises(autopilot.AutopilotError):
        autopilot.fetch_page(url)


def test_route_fails_closed_when_the_name_does_not_resolve(monkeypatch):
    def nope(*a, **k):
        raise OSError("no dns")
    monkeypatch.setattr(autopilot.socket, "getaddrinfo", nope)
    with pytest.raises(autopilot.AutopilotError):
        autopilot.fetch_page("https://jobs.example.com/a")


def test_answers_md_languages_match_the_detected_list(tmp_path):
    folder = langs(tmp_path, CV_LINES + ["Languages: English, German (B2)"])
    text = open(os.path.join(folder, "answers.md"), encoding="utf-8").read()
    assert "English (native)" in text and "German" in text
    plain = langs(tmp_path / "p", CV_LINES)
    assert "German" not in open(os.path.join(plain, "answers.md"), encoding="utf-8").read()
