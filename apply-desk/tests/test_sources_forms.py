"""Job sources, decline learning and results by source (audit 16 Dec 2026, section 4: items 44 and 56).
The feeds are served from tests/fixtures/sources: responses shaped like the real public feeds (fields as they were sent on
16 Dec 2026) with made-up employers. No test reads a live site."""
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autopilot  # noqa: E402
import find_jobs  # noqa: E402
from applydesk import core, fit, sources  # noqa: E402
from test_applydesk import make_client, row, run_sync, server  # noqa: E402,F401
from test_engine_fixes import MATCHES, job, prepared  # noqa: E402

FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "sources")
OPEN = "User-agent: *\nAllow: /\n"


def fixture(name):
    with open(os.path.join(FIX, name), "rb") as f:
        return f.read()


class Answer:
    def __init__(self, status=200, body=b""):
        self.status_code, self.content = status, body if isinstance(body, bytes) else body.encode()
        self.text = self.content.decode("utf-8")

    def json(self):
        return json.loads(self.content)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class Feeds:
    """Stands in for requests: answers from a {url: (status, body)} map and keeps every call."""

    def __init__(self, pages):
        self.pages, self.calls = pages, []

    def answer(self, method, url, **kw):
        self.calls.append((method, url, kw.get("json")))
        status, body = self.pages.get(url, (404, b""))
        if isinstance(status, Exception):
            raise status
        return Answer(status, body)

    def get(self, url, **kw):
        return self.answer("GET", url, **kw)

    def post(self, url, **kw):
        return self.answer("POST", url, **kw)

    def urls(self):
        return [u for _, u, _ in self.calls]


@pytest.fixture
def feeds(monkeypatch):
    def use(pages):
        fake = Feeds(pages)
        monkeypatch.setattr(sources, "requests", fake)
        return fake
    monkeypatch.setattr(sources.time, "sleep", lambda s: None)
    monkeypatch.setattr(sources, "_robots", {})
    return use


WD = "https://exampleco.wd3.myworkdayjobs.com"
WD_API = WD + "/wday/cxs/exampleco/Careers"
WD_PAGES = {
    WD + "/robots.txt": (200, OPEN),
    WD_API + "/jobs": (200, fixture("workday_jobs.json")),
    WD_API + "/job/Dublin-Ireland/Sales-Development-Representative_R-101": (200, fixture("workday_job_101.json")),
    WD_API + "/job/Austin-TX/Inside-Sales-Representative_R-102": (200, fixture("workday_job_102.json")),
}
WK = "https://apply.workable.com"
WK_PAGES = {WK + "/robots.txt": (200, OPEN), WK + "/api/v1/widget/accounts/examplewk": (200, fixture("workable_account.json"))}
PS = "https://exampleps.jobs.personio.de"
PS_PAGES = {PS + "/robots.txt": (200, "User-agent: *\nAllow: /\n"), PS + "/xml": (200, fixture("personio_feed.xml"))}


# ---- 44: new sources, Ireland only, robots.txt first
def test_workday_reads_the_public_list_then_each_irish_role(feeds):
    fake = feeds(WD_PAGES)
    jobs = list(sources.workday("exampleco.wd3/Careers", "Example Co", on="2026-12-16"))
    assert [j["title"] for j in jobs] == ["Sales Development Representative", "Inside Sales Representative"]
    first, second = jobs
    assert first["location"] == "Dublin, Ireland" and first["posted"] == "2026-12-14" and first["source"] == "Workday"
    assert first["url"].startswith(WD + "/Careers/job/") and first["text"].startswith("Book meetings for the Dublin team.")
    assert "<" not in first["text"]
    assert second["location"] == "Cork, Ireland"  # main place abroad: the Irish one it also lists
    assert second["posted"] == "2026-12-16" and second["url"] == WD + "/Careers/job/Austin-TX/Inside-Sales-Representative_R-102"
    assert not any("Berlin" in u for u in fake.urls())  # a named place outside Ireland is never opened
    post = [c for c in fake.calls if c[0] == "POST"]
    assert post == [("POST", WD_API + "/jobs", {"appliedFacets": {}, "limit": 20, "offset": 0, "searchText": ""})]
    assert fake.urls()[0] == WD + "/robots.txt"


def test_workday_slug_must_be_a_careers_site():
    for bad in ("exampleco", "exampleco.wd3", "exampleco.wd3/", "../x.wd1/Careers", "exampleco.wd3/Careers/../x"):
        with pytest.raises(ValueError):
            list(sources.workday(bad, "Example Co"))


def test_workday_posted_text_becomes_a_date():
    assert sources._workday_posted("Posted Today", "2026-12-16") == "2026-12-16"
    assert sources._workday_posted("Posted Yesterday", "2026-12-16") == "2026-12-15"
    assert sources._workday_posted("Posted 3 Days Ago", "2026-12-16") == "2026-12-13"
    assert sources._workday_posted("Posted 30+ Days Ago", "2026-12-16") == "2026-11-15"
    assert sources._workday_posted("", "2026-12-16") == ""


def test_workable_keeps_only_roles_in_ireland(feeds):
    feeds(WK_PAGES)
    jobs = list(sources.workable("examplewk", "Example Workable"))
    assert [(j["title"], j["location"]) for j in jobs] == [("Account Executive", "Galway, Ireland"),
                                                           ("Customer Success Associate", "Ireland")]
    assert jobs[0]["url"] == "https://apply.workable.com/j/AB12CD34" and jobs[0]["posted"] == "2026-12-12"
    assert jobs[0]["text"] == "Grow accounts in the west of Ireland ." and jobs[0]["source"] == "Workable"


def test_personio_reads_the_xml_feed_and_keeps_irish_offices(feeds):
    fake = feeds(PS_PAGES)
    jobs = list(sources.personio("exampleps", "Example Personio"))
    assert len(jobs) == 1
    j = jobs[0]
    assert j["title"] == "Sales Development Representative" and j["location"] == "Dublin"
    assert j["url"] == PS + "/job/9001?language=en" and j["posted"] == "2026-12-10" and j["source"] == "Personio"
    assert j["text"] == "Your role Find new customers in Ireland . About you Good on the phone"
    assert fake.urls() == [PS + "/robots.txt", PS + "/xml"]


@pytest.mark.parametrize("robots", [(200, "User-agent: *\nDisallow: /\n"), (200, "User-agent: *\nDisallow: /wday/\n"),
                                    (500, "down"), (403, "no"), (ConnectionError("reset"), b"")])
def test_a_feed_robots_txt_does_not_allow_is_skipped_unread(feeds, capsys, robots):
    fake = feeds({**WD_PAGES, WD + "/robots.txt": robots})
    assert list(sources.scan_boards([("workday", "exampleco.wd3/Careers", "Example Co")], 14)) == []
    assert fake.urls() == [WD + "/robots.txt"]  # nothing but robots.txt was read
    assert "skip workday:exampleco.wd3/Careers (robots.txt does not allow" in capsys.readouterr().err


def test_no_robots_txt_means_no_rules(feeds):
    fake = feeds({**WK_PAGES, WK + "/robots.txt": (404, "")})
    assert len(list(sources.workable("examplewk", "Example Workable"))) == 2
    assert fake.urls().count(WK + "/robots.txt") == 1


def test_robots_txt_is_read_once_per_host(feeds):
    fake = feeds({**WK_PAGES})
    list(sources.workable("examplewk", "Example Workable"))
    list(sources.workable("examplewk", "Example Workable"))
    assert fake.urls().count(WK + "/robots.txt") == 1


def test_a_feed_that_fails_is_skipped_and_the_scan_goes_on(feeds, capsys):
    feeds({**WK_PAGES, PS + "/robots.txt": (200, OPEN), PS + "/xml": (502, "bad gateway")})
    got = list(sources.scan_boards([("personio", "exampleps", "Example Personio"), ("workable", "examplewk", "Example Workable")], 3650))
    assert [j["source"] for j in got] == ["Workable", "Workable"]
    assert "skip personio:exampleps (HTTP 502)" in capsys.readouterr().err


def test_in_ireland_names_irish_places_only():
    for yes in ("Dublin 2, Ireland", "Leixlip", "Co. Kildare", "IE", "irl", "Éire", "Remote - Ireland", "Ringaskiddy, Cork"):
        assert sources.in_ireland(yes), yes
    for no in ("Irvine, CA", "London, United Kingdom", "Berlin", "", None, "Northern Territory"):
        assert not sources.in_ireland(no), no


def test_default_boards_include_the_new_sources_and_ask_robots_first():
    kinds = {k for k, _, _ in find_jobs.board_list(["default"])}
    assert kinds == {"greenhouse", "ashby", "lever", "workday", "workable", "personio"}
    assert set(sources.FETCHERS) == kinds
    assert find_jobs.board_list(["workday:exampleco.wd3/Careers", "workable:example-co", "personio:exampleps"]) == [
        ("workday", "exampleco.wd3/Careers", "Exampleco"), ("workable", "example-co", "Example Co"),
        ("personio", "exampleps", "Exampleps")]


def test_unknown_or_blocked_sources_are_not_boards(capsys):
    assert find_jobs.board_list(["smartrecruiters:example", "irishjobs:x", "jobsie:x", "publicjobs:x"]) == []
    assert capsys.readouterr().err.count("ignoring board") == 4


# ---- 56: the team's declines rank similar roles lower
def test_known_jobs_keeps_the_decline_reason_in_the_notes():
    matches = [dict(MATCHES[3], declineReason="level"), dict(MATCHES[3], id="m-x", url="https://boards.example.com/hooli/8",
                                                                   declineReason="DROP TABLE"),
               dict(MATCHES[3], id="m-y", url="https://boards.example.com/hooli/9", declineReason=None)]
    rows = autopilot.known_jobs("cand-1", {"matches": matches})
    assert [r["status"] for r in rows] == ["skipped"] * 3
    assert rows[0]["notes"] == fit.DECLINED_NOTE + "level"
    assert not rows[1]["notes"].startswith(fit.DECLINED_NOTE) and not rows[2]["notes"].startswith(fit.DECLINED_NOTE)
    assert fit.declined_from(rows) == [("Hooli", "SDR", "Dublin", "level")]


def test_withdrawn_roles_teach_nothing():
    m = dict(MATCHES[3], decision="pending", withdrawnAt="2026-12-03T09:00:00Z", declineReason="level")
    rows = autopilot.known_jobs("cand-1", {"matches": [m]})
    assert rows[0]["status"] == "skipped" and fit.declined_from(rows) == []


PROFILE = {"targets": ["Sales Development Representative"], "locations": ["Dublin"], "seniority": "entry",
           "permission_type": "Stamp 4", "languages": ["english"]}


def score(j, declined=None):
    return fit.evaluate(j, PROFILE, "2026-12-16", declined)


def test_a_declined_employer_ranks_lower_but_is_not_dropped():
    j = job(company="Hooli")
    base = score(j)
    lower = score(j, [("Hooli Ltd", "Account Executive", "Dublin", "employer")])
    assert lower["fit"] == max(0, base["fit"] - 30) and lower["verdict"] != "off_target"
    assert "the team declined a similar role (not this employer)" in lower["flags"]


def test_the_same_role_at_the_same_employer_ranks_lower():
    j = job(company="Hooli")
    assert score(j, [("Hooli", "SDR - Sales Development Representative", "Dublin", "level")])["fit"] == score(j)["fit"] - 25


def test_similar_roles_elsewhere_rank_a_little_lower_and_at_most_20():
    j = job(company="Initech")
    one = [("Globex", "Sales Development Representative", "Dublin", "pay")]
    three = one * 3
    assert score(j, one)["fit"] == score(j)["fit"] - 10
    assert score(j, three)["fit"] == score(j)["fit"] - 20
    assert "the team declined a similar role (pay too low)" in score(j, one)["flags"]


def test_declines_that_say_nothing_about_this_role_change_nothing():
    j = job(company="Initech", location="Dublin")
    base = score(j)
    for d in ([("Globex", "Sales Development Representative", "Dublin", "other")],      # no reason to learn from
              [("Globex", "Sales Development Representative", "Dublin", "employer")],   # only that employer
              [("Globex", "Sales Development Representative", "Cork", "location")],     # another place
              [("Globex", "Warehouse Operative", "Dublin", "level")],                    # another kind of role
              [], None):
        assert score(j, d) == base, d


def test_find_jobs_ranks_a_role_like_a_declined_one_lower(tmp_path):
    prepared(tmp_path, matches=[dict(MATCHES[3], declineReason="level")])  # Hooli, "SDR"
    fetched = [job(title="Graduate Sales Development Representative", company="Initech", url="https://boards.example.com/initech/1"),
               job(title="Graduate Sales Development Representative", company="Hooli", url="https://boards.example.com/hooli/2")]
    clean = find_jobs.run("c1", fetched=fetched, base=str(tmp_path), dry_run=True)
    fits = {r["company"]: int(r["fit"]) for r in clean["rows"]}
    assert fits["Hooli"] == fits["Initech"] - 15  # same employer, similar title (-25) against a similar title elsewhere (-10)
    hooli = next(r for r in clean["rows"] if r["company"] == "Hooli")
    assert "the team declined a similar role (wrong level)" in hooli["flags"]


# ---- 56: the platform learns where each match came from
def test_sync_sends_where_each_match_was_found(tmp_path, server):  # noqa: F811
    base = str(tmp_path)
    rows = [row(url="https://ex.test/jobs/w", status="shortlisted", source="Workday"),
            row(url="https://ex.test/jobs/x", status="shortlisted", source="")]
    make_client(base, rows=rows)
    run_sync(server, base)
    sent = {r["url"]: r for m, p, b in server.writes() if p == "/api/agent/sync" for r in b["records"] if r.get("kind") == "match"}
    assert sent["https://ex.test/jobs/w"]["source"] == "Workday"
    assert "source" not in sent["https://ex.test/jobs/x"]
