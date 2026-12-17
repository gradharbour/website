"""Job engine fixes (audit 16 Dec 2026, section 4: items 38-40, 46, 48, 50-54). Made-up customers only (example.com).
The platform is faked at the agent link's opener, shaped like the real /api/agent/people/:id answer: `profile` is the
customer's account profile (candidate_profiles) and `form` is their application form (application_permissions)."""
import csv
import json
import os
import sys
import urllib.parse

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autopilot  # noqa: E402
import find_jobs  # noqa: E402
from applydesk import answers, core, fit, sources, sync  # noqa: E402
from test_autopilot import CV_LINES, FORM, PREFS, Fake, Resp, make_pdf  # noqa: E402

# What candidate_profiles holds (server/candidates.mjs PROFILE_COLUMNS): no city, phone, visa or sponsorship.
ACCOUNT_PROFILE = {"name": "Riya Test", "location": "", "educationLevel": "", "targetRoles": "Sales Development Representative",
                   "skills": "", "employmentPreferences": "", "updatedAt": "2026-12-01T10:00:00Z"}


class RealShape(Fake):
    """The platform as it really answers: the form under `form`, the account profile under `profile`, plus matches and
    applications from earlier runs."""

    def __init__(self, form=None, matches=None, applications=None, prefs=None, **kw):
        super().__init__(form=form, **kw)
        self.matches, self.applications, self.prefs = matches or [], applications or [], prefs or PREFS

    def open(self, req, timeout=None):
        path = req.full_url.split("127.0.0.1:9", 1)[1]
        if path.startswith("/api/agent/people/") and not path.endswith(("/cv", "/pool")):
            self.calls.append((req.get_method(), path, None, dict(req.header_items())))
            cid = urllib.parse.unquote(path.rsplit("/", 1)[1])
            p = next(p for p in self.people if p["candidateId"] == cid)
            return Resp(json.dumps({"person": {**p, "mode": "active", "deleting": False, "joinedOn": "2026-11-01"},
                                    "profile": ACCOUNT_PROFILE, "form": self.form, "preferences": self.prefs,
                                    "matches": self.matches, "applications": self.applications}).encode())
        return super().open(req, timeout)


def prepared(tmp_path, **kw):
    fake = RealShape(cv=make_pdf(CV_LINES), **kw)
    folder = str(tmp_path / "c1")
    out = autopilot.prepare(fake.link, "cand-1", folder)
    return fake, folder, out, core.read_profile("c1", str(tmp_path))


def job(title="Sales Development Representative", text="", company="Initech", location="Dublin", url=None, posted=""):
    return {"title": title, "text": text, "company": company, "location": location, "posted": posted,
            "url": url or "https://boards.example.com/%s/%s" % (company.lower(), abs(hash(title)) % 10000), "source": "Greenhouse"}


# ---- 38: the form answers come from the application form, not the account profile
def test_prepare_reads_city_phone_visa_and_notice_from_the_application_form(tmp_path):
    _, folder, _, prof = prepared(tmp_path, form={"noticePeriod": "1-month", "expectedPay": 42000})
    assert prof["city"] == "Dublin" and prof["phone"] == "+353 85 000 0000"
    assert prof["permission_type"] == "Stamp 4"
    assert "Dublin" in prof["locations"]
    text = open(os.path.join(folder, "answers.md"), encoding="utf-8").read()
    assert "**Notice period:** 1 month" in text and "42000" in text and "**City or county:** Dublin" in text


def test_a_dublin_job_is_not_blocked_as_off_location(tmp_path):
    _, _, _, prof = prepared(tmp_path)
    assert fit.evaluate(job(location="Dublin, Ireland"), prof)["verdict"] != "blocked"
    assert fit.evaluate(job(location="Dublin 2"), prof)["verdict"] != "blocked"


def test_a_customer_who_wants_ireland_matches_irish_cities(tmp_path):
    _, _, _, prof = prepared(tmp_path, form={"locations": "Ireland", "city": "Cork"})
    for place in ("Dublin", "Cork", "Galway, County Galway", "Limerick"):
        assert fit.location_ok(place, prof), place
    assert not fit.location_ok("London, UK", prof)


# ---- 39: "needs" is the form's word for needing sponsorship
def test_needs_sponsorship_from_the_forms_needs_answer(tmp_path):
    _, _, _, prof = prepared(tmp_path, form={"sponsorship": "needs", "visaType": "stamp-1g", "visaExpiry": "2027-06-30"})
    assert prof["needs_sponsorship"] is True
    _, _, _, prof2 = prepared(tmp_path / "b", form={"sponsorship": "no"})
    assert prof2["needs_sponsorship"] is False


# ---- 46: the no-sponsorship wording employers use
@pytest.mark.parametrize("text", [
    "We cannot offer visa sponsorship for this role.", "We can't offer sponsorship.", "The company will not sponsor visas.",
    "We are unable to sponsor work permits.", "We do not provide visa sponsorship.", "This role does not offer sponsorship.",
    "We are not in a position to offer sponsorship.", "Sponsorship is not available for this position.",
    "No visa sponsorship.", "Candidates must have the right to work in Ireland without sponsorship.",
    "We won't be able to sponsor a visa.", "Unfortunately we are not able to provide employment permit sponsorship.",
    "Visa sponsorship is not offered.", "We cannot sponsor.", "We don't sponsor work visas."])
def test_no_sponsorship_wording_blocks_a_customer_who_needs_it(text):
    assert fit.NO_SPONSOR.search(text), text
    blocks, _ = fit.permission_fit(text, {"needs_sponsorship": True, "permission_type": "Stamp 1G"})
    assert blocks


@pytest.mark.parametrize("text", ["We offer visa sponsorship.", "Sponsorship is available for the right candidate.",
                                  "We can sponsor a Critical Skills permit.", "We are happy to sponsor visas."])
def test_sponsorship_offered_is_not_a_block(text):
    assert not fit.NO_SPONSOR.search(text), text


# ---- 48: common job-title short forms and synonyms
@pytest.mark.parametrize("target,title", [
    ("SDR", "Sales Development Representative"), ("Sales Development Representative", "SDR - EMEA"),
    ("Sales Development Representative", "Business Development Representative"), ("BDR", "Sales Development Rep, Dublin"),
    ("Account Executive", "AE, Mid-Market"), ("Customer Success Manager", "CSM (French speaking)"),
    ("Software Engineer", "Software Developer"), ("Software Developer", "Backend Engineer, Software"),
    ("Data Analyst", "Analyst, Data & Insights"), ("Marketing Executive", "Digital Marketing Exec")])
def test_title_synonyms_match(target, title):
    assert fit.title_match(title, [target]) >= 0.66, (target, title)


@pytest.mark.parametrize("target,title", [("SDR", "Business Development Manager"), ("Account Executive", "Accounts Payable Clerk"),
                                          ("Data Analyst", "Sales Development Representative")])
def test_title_synonyms_do_not_match_other_jobs(target, title):
    assert fit.title_match(title, [target]) < 0.66, (target, title)


# ---- 50: a Log in link in the page header is not a sign-in wall
def test_route_a_log_in_link_in_the_header_is_not_a_sign_in_wall():
    page = ("<html><body><header><a href='/login'>Log in</a> <a href='/login'>Log in to your account</a> <a>Sign in</a></header>"
            "<main><h1>Sales Development Representative</h1><p>" + "Help us grow our pipeline in Dublin. " * 20
            + "</p><form><input name='first_name'><input name='email'><button>Submit application</button></form></main></body></html>")
    assert autopilot.classify("https://jobs.example.com/acme/123", page) == "none"


def test_route_a_real_sign_in_wall_still_needs_a_person():
    for text in ("Please sign in to apply for this job.", "You must log in to continue your application.",
                 "Sign in to apply", "Log in required"):
        page = "<html><body><main><p>%s</p><p>%s</p></main></body></html>" % (text, "Our careers site. " * 20)
        assert autopilot.classify("https://jobs.example.com/acme/123", page) == "sign-in", text


# ---- 51: Greenhouse's date is "updated", not "posted"
def test_greenhouse_uses_the_first_published_date_not_the_update_date(monkeypatch):
    class R:
        def raise_for_status(self):
            pass

        def json(self):
            return {"jobs": [{"title": "SDR", "absolute_url": "https://boards.greenhouse.io/acme/jobs/1", "content": "x",
                              "location": {"name": "Dublin"}, "updated_at": "2026-12-15T10:00:00Z", "first_published": "2026-09-01T10:00:00Z"},
                             {"title": "BDR", "absolute_url": "https://boards.greenhouse.io/acme/jobs/2", "content": "x",
                              "location": {"name": "Dublin"}, "updated_at": "2026-12-15T10:00:00Z"}]}
    monkeypatch.setattr(sources.requests, "get", lambda *a, **k: R())
    got = list(sources.greenhouse("acme", "Acme"))
    assert got[0]["posted"] == "2026-09-01"
    assert got[1]["posted"] == ""  # unknown: never the update date


# ---- 52: excluded employers, minimum pay and employment permits reach the filter
def test_excluded_employers_and_minimum_pay_reach_the_filter(tmp_path):
    _, _, _, prof = prepared(tmp_path, form={"exclusions": "Initech; Globex Ltd", "minimumPay": 40000})
    assert fit.evaluate(job(company="Initech"), prof)["verdict"] == "blocked"
    assert fit.evaluate(job(company="Globex Ltd"), prof)["verdict"] == "blocked"
    low = fit.evaluate(job(company="Hooli", text="Salary: €28,000 - €32,000 per year plus bonus."), prof)
    assert low["verdict"] == "blocked" and any("pay" in r for r in low["reasons"])
    ok = fit.evaluate(job(company="Hooli", text="Salary: €38,000 - €45,000 per year."), prof)
    assert not any("pay" in r for r in ok["reasons"])
    hourly = fit.evaluate(job(company="Hooli", text="€14.50 per hour, 39 hours a week."), prof)
    assert not any("pay" in r for r in hourly["reasons"])  # an hourly rate is not read as a year's pay


def test_minimum_pay_from_search_preferences_in_euro(tmp_path):
    _, _, _, prof = prepared(tmp_path, prefs=dict(PREFS, minimumAnnualPay=50000, currency="EUR"))
    assert prof["min_pay"] == 50000
    _, _, _, other = prepared(tmp_path / "usd", prefs=dict(PREFS, minimumAnnualPay=50000, currency="USD"))
    assert other["min_pay"] == 0  # another currency is not compared with euro adverts


@pytest.mark.parametrize("visa,label", [("critical-skills", "Critical Skills Employment Permit"),
                                        ("general-employment", "General Employment Permit")])
def test_employment_permits_are_recognised(tmp_path, visa, label):
    _, _, _, prof = prepared(tmp_path, form={"visaType": visa, "visaExpiry": "2027-06-30", "sponsorship": "needs"})
    assert prof["permission_type"] == label
    blocks, _ = fit.permission_fit("EU citizens only.", prof)
    assert blocks


# ---- 53: the answer bank
def test_answers_have_right_to_work_sponsorship_and_how_you_heard(tmp_path):
    text = open(answers.write_answers(dict(FORM, authorised="yes", sponsorship="needs", answers="Why us: I love B2B sales."),
                                      str(tmp_path)), encoding="utf-8").read()
    assert "**Right to work in Ireland:** Yes" in text
    assert "**Needs visa sponsorship now or in the future:** Yes" in text
    assert "**How did you hear about this job:**" in text
    assert "Why us: I love B2B sales." in text  # the customer's own saved answers
    no = open(answers.write_answers(dict(FORM, authorised="no", sponsorship="no"), str(tmp_path / "b")), encoding="utf-8").read()
    assert "**Right to work in Ireland:** No" in no and "**Needs visa sponsorship now or in the future:** No" in no


# ---- 40 and 54: keep state across runs
MATCHES = [
    {"id": "m-appr", "url": "https://boards.example.com/acme/1", "company": "Acme", "role": "SDR", "location": "Dublin",
     "decision": "approved", "reviewCvId": "v1", "reviewCvSha256": "a" * 64, "applicationRecorded": 0, "closedAt": None,
     "createdAt": "2026-12-10T09:00:00Z"},
    {"id": "m-pend", "url": "https://boards.example.com/acme/2", "company": "Acme", "role": "BDR", "location": "Dublin",
     "decision": "pending", "reviewCvId": "v2", "reviewCvSha256": "b" * 64, "applicationRecorded": 0, "closedAt": None,
     "createdAt": "2026-12-14T09:00:00Z"},
    {"id": "m-app", "url": "https://boards.example.com/globex/3", "company": "Globex", "role": "Sales Development Representative",
     "location": "Dublin", "decision": "approved", "reviewCvId": "v3", "reviewCvSha256": "c" * 64, "applicationRecorded": 1,
     "closedAt": None, "createdAt": "2026-12-01T09:00:00Z"},
    {"id": "m-decl", "url": "https://boards.example.com/hooli/4", "company": "Hooli", "role": "SDR", "location": "Dublin",
     "decision": "declined", "reviewCvId": None, "reviewCvSha256": None, "applicationRecorded": 0, "closedAt": None,
     "createdAt": "2026-12-02T09:00:00Z"},
    {"id": "m-new", "url": "https://boards.example.com/umbrella/5", "company": "Umbrella", "role": "SDR", "location": "Dublin",
     "decision": "pending", "reviewCvId": None, "reviewCvSha256": None, "applicationRecorded": 0, "closedAt": None,
     "createdAt": "2026-12-15T09:00:00Z"},
]
APPLICATIONS = [{"id": "a-3", "matchId": "m-app", "status": "interview", "url": "https://boards.example.com/globex/3",
                 "company": "Globex", "role": "Sales Development Representative", "submittedOn": "2026-12-03"}]


def test_prepare_keeps_earlier_runs_jobs_in_status_csv(tmp_path):
    _, folder, out, _ = prepared(tmp_path, matches=MATCHES, applications=APPLICATIONS)
    rows = {r["url"]: r for r in core.read_status("c1", str(tmp_path))}
    assert rows["https://boards.example.com/acme/1"]["status"] == "tailored"  # decided by the team: never re-tailored
    assert rows["https://boards.example.com/acme/2"]["status"] == "tailored"  # waiting for the team with its CV
    assert rows["https://boards.example.com/globex/3"]["status"] == "interview"
    assert rows["https://boards.example.com/hooli/4"]["status"] == "skipped"
    assert rows["https://boards.example.com/umbrella/5"]["status"] == "shortlisted"
    assert out["known"] == 5


def test_a_second_run_finds_no_job_twice_and_sync_sends_nothing_again(tmp_path):
    fake, folder, _, prof = prepared(tmp_path, matches=MATCHES, applications=APPLICATIONS)
    fetched = [job(title=m["role"], company=m["company"], url=m["url"]) for m in MATCHES]
    fetched.append(job(title="SDR", company="Acme", url="https://boards.example.com/acme/1?gh_src=abc"))  # same job, tracking link
    fetched.append(job(title="Sales Development Representative", company="Initrode", url="https://boards.example.com/initrode/9"))
    res = find_jobs.run("c1", fetched=fetched, base=str(tmp_path))
    assert res["shortlisted"] == 1 and [r["company"] for r in res["rows"]] == ["Initrode"]
    rows = core.read_status("c1", str(tmp_path))
    ctx = {"person": {"joinedOn": "2026-11-01"}, "matches": MATCHES}
    items, skips = sync.plan("c1", prof, [r for r in rows if r["company"] != "Initrode"], ctx, base=str(tmp_path))
    assert items == [] and skips == []


def test_same_employer_and_same_title_is_a_duplicate_before_tailoring(tmp_path):
    prepared(tmp_path, matches=MATCHES, applications=APPLICATIONS)
    fetched = [job(title="Sales Development Representative", company="Globex", url="https://careers.example.com/globex/77"),
               job(title="Account Executive", company="Globex", url="https://careers.example.com/globex/78")]
    res = find_jobs.run("c1", fetched=fetched, base=str(tmp_path), boards=None)
    roles = [r["role"] for r in res["rows"]]
    assert "Sales Development Representative" not in roles  # applied there for this title already


def test_prepare_without_earlier_jobs_still_writes_an_empty_status_csv(tmp_path):
    _, folder, out, _ = prepared(tmp_path)
    with open(os.path.join(folder, "status.csv"), encoding="utf-8", newline="") as f:
        assert list(csv.reader(f)) == [core.STATUS_FIELDS]
    assert out["known"] == 0


def test_a_folder_with_earlier_jobs_passes_the_guard(tmp_path):
    from applydesk import guard
    _, folder, _, _ = prepared(tmp_path, matches=MATCHES, applications=APPLICATIONS)
    assert guard.folder_problems(folder) == []
