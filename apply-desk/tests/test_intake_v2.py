"""Job engine v2 intake (P2): the DSM jobs feed, Google-style queries, polite requests, the still-open check, cross-source
dedupe, the 1 to 5 score with its reason, per-company caps, the Firecrawl credit cap, and the score in the sync record.
Everything is served from tests/fixtures (feed/, queries/) or made-up pages. No test reads a live site."""
import datetime as dt
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import find_jobs  # noqa: E402
from applydesk import core, feed, polite, queries, score, search, sources, stillopen, sync  # noqa: E402
from test_applydesk import make_client, row  # noqa: E402

FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
NOW = dt.datetime(2026, 12, 17, 12, 0, tzinfo=dt.timezone.utc)
OPEN_ROBOTS = "User-agent: *\nAllow: /\n"


def read(*parts):
    with open(os.path.join(FIX, *parts), "rb") as f:
        return f.read()


class Page:
    def __init__(self, status=200, body=b"", url=""):
        self.status_code = status
        self.content = body if isinstance(body, bytes) else body.encode()
        self.text = self.content.decode("utf-8")
        self.url = url

    def json(self):
        return json.loads(self.content)


class Net:
    """Stands in for requests.request (polite) and requests.get (robots.txt). pages: {url: answer or [answers in turn]}."""

    def __init__(self, pages):
        self.pages, self.calls = pages, []

    def request(self, method, url, **kw):
        self.calls.append((method, url))
        got = self.pages.get(url, (404, b""))
        if isinstance(got, list):
            got = got.pop(0) if len(got) > 1 else got[0]
        if isinstance(got, Exception):
            raise got
        if isinstance(got, Page):
            got.url = got.url or url
            return got
        status, body = got
        return Page(status, body, url)

    def get(self, url, **kw):
        return self.request("GET", url, **kw)


@pytest.fixture
def net(monkeypatch):
    clock = {"t": 1000.0, "slept": []}

    def sleep(s):
        clock["slept"].append(s)
        clock["t"] += s
    monkeypatch.setattr(polite.time, "sleep", sleep)
    monkeypatch.setattr(polite.time, "monotonic", lambda: clock["t"])
    monkeypatch.setattr(polite, "_last", {})
    monkeypatch.setattr(sources, "_robots", {})

    def use(pages):
        fake = Net(pages)
        monkeypatch.setattr(polite.requests, "request", fake.request)
        monkeypatch.setattr(sources.requests, "get", fake.get)
        fake.clock = clock
        return fake
    return use


# ---------- polite requests
def test_polite_reads_robots_first_and_waits_a_second_per_host(net):
    fake = net({"https://a.example/robots.txt": (200, OPEN_ROBOTS), "https://a.example/1": (200, "one"), "https://a.example/2": (200, "two"),
                "https://b.example/robots.txt": (404, ""), "https://b.example/1": (200, "b")})
    assert polite.get("https://a.example/1").text == "one"
    assert polite.get("https://a.example/2").text == "two"
    assert polite.get("https://b.example/1").text == "b"
    assert fake.calls[0] == ("GET", "https://a.example/robots.txt")
    assert fake.clock["slept"] == [1.0]  # the second request to a.example waited; b.example did not


def test_polite_retries_after_1_4_15_seconds_then_gives_up(net):
    fake = net({"https://a.example/robots.txt": (200, OPEN_ROBOTS), "https://a.example/busy": (429, "")})
    r = polite.get("https://a.example/busy")
    assert r.status_code == 429
    assert [s for s in fake.clock["slept"] if s in (1, 4, 15)] == [1, 4, 15]
    assert sum(1 for c in fake.calls if c[1].endswith("/busy")) == 4


def test_polite_recovers_after_a_server_error(net):
    net({"https://a.example/robots.txt": (200, OPEN_ROBOTS), "https://a.example/x": [(503, ""), (200, "ok")]})
    assert polite.get("https://a.example/x").text == "ok"


def test_polite_obeys_robots_and_refuses_odd_addresses(net):
    fake = net({"https://a.example/robots.txt": (200, "User-agent: *\nDisallow: /jobs\n")})
    with pytest.raises(PermissionError):
        polite.get("https://a.example/jobs/1")
    assert ("GET", "https://a.example/jobs/1") not in fake.calls
    with pytest.raises(ValueError):
        polite.get("file:///etc/passwd")


def test_polite_raises_the_network_error_after_the_retries(net):
    import requests
    net({"https://a.example/robots.txt": (200, OPEN_ROBOTS), "https://a.example/x": requests.ConnectionError("down")})
    with pytest.raises(requests.ConnectionError):
        polite.get("https://a.example/x")


# ---------- query library (Contract 2)
def test_queries_match_the_shared_fixture_exactly():
    for case in json.loads(read("queries", "expected.json")):
        assert queries.build_queries(case["role"], case["city"], case["hours"]) == case["queries"]


def test_queries_stay_under_32_words_and_keep_boards_out():
    for role in ("Account Executive", "Senior Sales Development Representative EMEA Inbound", "Data Analyst"):
        for q in queries.build_queries(role, "Dublin", 24):
            assert queries.words(q["q"]) <= 32 and q["tbs"] == "qdr:d"
            if q["group"] != "linkedin-posts":
                assert '-site:linkedin.com -site:indeed.com -site:glassdoor.com -"easy apply"' in q["q"]
    groups = [q["group"] for q in queries.build_queries("Account Executive", "Dublin", 1)]
    assert groups[:2] == ["ats-1", "ats-2"] and groups[-2:] == ["careers", "linkedin-posts"]
    every = " ".join(q["q"] for q in queries.build_queries("AE", "Dublin", 1))
    assert all("site:" + h in every for h in queries.ATS_HOSTS)


def test_query_inputs_are_checked():
    assert [queries.tbs_for(h) for h in (1, 2, 24, 25, 500)] == ["qdr:h", "qdr:d", "qdr:d", "qdr:w", "qdr:w"]
    for bad in (0, -1, 1.5, "1"):
        with pytest.raises(ValueError):
            queries.tbs_for(bad)
    with pytest.raises(ValueError):
        queries.build_queries('  ""  ', "Dublin", 1)
    with pytest.raises(ValueError):
        queries.build_queries(" ".join(["word"] * 20), "Dublin", 1)
    assert queries.build_queries('Sales "Rep" (EMEA)', "", 1)[0]["q"].startswith('"Sales Rep EMEA" Ireland ')


# ---------- the DSM feed (Contract 1)
def feed_pages(feed_body=None, status_body=None, feed_status=200):
    return {"https://dublinstartupmap.ie/robots.txt": (200, OPEN_ROBOTS),
            feed.FEED_URL: (feed_status, read("feed", "jobs-feed.json") if feed_body is None else feed_body),
            feed.STATUS_URL: (200, read("feed", "status.json") if status_body is None else status_body)}


def test_feed_keeps_only_open_unique_irish_roles(net):
    net(feed_pages())
    jobs, why = feed.load(now=NOW, days=120)
    assert why == "" and [j["feed_id"] for j in jobs] == ["role1", "role5", "role6", "role7"]
    first = jobs[0]
    assert first["source"] == "Greenhouse" and first["company_domain"] == "exampleco.ie" and first["via"] == "feed"
    assert first["location"] == "Dublin, Ireland" and first["posted"] == "2026-12-16" and first["text"] == ""
    assert jobs[1]["agency"] and jobs[2]["ghost"] and jobs[2]["posted"] == "2026-10-01"  # flags travel, never hide
    recent, _ = feed.load(now=NOW, days=14)
    assert "role6" not in [j["feed_id"] for j in recent]


def test_feed_stale_missing_or_other_schema_falls_back(net):
    net(feed_pages(status_body=json.dumps({"jobs_feed_generated": "2026-12-17T02:00:00Z"})))
    assert feed.load(now=NOW) == (None, "the feed is 10 hours old (stale after 9)")
    net(feed_pages(feed_status=404, feed_body=b"Not found"))
    assert feed.load(now=NOW)[0] is None
    net(feed_pages(feed_body=json.dumps({"schema": 2, "roles": []})))
    assert feed.load(now=NOW) == (None, "the jobs feed is not schema 3")
    net(feed_pages(feed_body=b"<html>not json</html>"))
    assert feed.load(now=NOW)[0] is None
    net(feed_pages(status_body=b"{}", feed_body=json.dumps({"schema": 3, "roles": []})))
    assert feed.load(now=NOW) == (None, "the feed has no generated time")
    # status.json without the stamp: the feed's own generated time decides.
    net(feed_pages(status_body=b"{}"))
    assert feed.load(now=NOW, days=120)[0] is not None


def test_feed_unreachable_falls_back(net):
    import requests
    net({"https://dublinstartupmap.ie/robots.txt": (200, OPEN_ROBOTS), feed.FEED_URL: requests.ConnectionError("down"),
         feed.STATUS_URL: requests.ConnectionError("down")})
    assert feed.load(now=NOW)[0] is None


# ---------- still-open check and dedupe
def test_still_open_cases():
    url = "https://careers.example.com/jobs/123-sdr"
    assert stillopen.check(url, Page(200, "<h1>SDR</h1>", url)) == (True, "")
    assert stillopen.check(url, Page(404, "", url)) == (False, "gone")
    assert stillopen.check(url, Page(410, "", url)) == (False, "gone")
    assert stillopen.check(url, Page(200, "Welcome", "https://careers.example.com/")) == (False, "redirected")
    assert stillopen.check(url, Page(200, "All jobs", "https://careers.example.com/careers/")) == (False, "redirected")
    assert stillopen.check(url, Page(200, "<p>This position has been filled.</p>", url)) == (False, "closed_text")
    assert stillopen.check(url, Page(200, "Sorry, we are no longer accepting applications", url)) == (False, "closed_text")
    ld = '<script type="application/ld+json">{"@type": "JobPosting", "validThrough": "2026-12-01T00:00"}</script>'
    assert stillopen.check(url, Page(200, ld, url), on="2026-12-17") == (False, "valid_through")
    assert stillopen.check(url, Page(200, ld, url), on="2026-11-30") == (True, "")
    assert stillopen.check(url, None) == (False, "error")
    assert stillopen.check(url, Page(500, "", url)) == (False, "error")
    # a move to another job page is not a redirect home
    assert stillopen.check(url, Page(200, "SDR", "https://careers.example.com/jobs/123-sdr-dublin")) == (True, "")


def test_dedupe_by_domain_or_name_title_and_city():
    seen = stillopen.Seen()
    feed_role = dict(company="Exampleco Ltd", company_domain="exampleco.ie", title="Sales Development Representative", location="Dublin, Ireland")
    seen.add(feed_role)
    assert seen.has(dict(company="Exampleco", title="Sales Development Representative", location=""))  # search hit, city unknown
    assert seen.has(dict(company="Other name", company_domain="www.exampleco.ie", title="sales development representative", location="Dublin"))
    assert not seen.has(dict(company="Exampleco", title="Sales Development Representative", location="Cork, Ireland"))
    assert not seen.has(dict(company="Exampleco", title="Account Executive", location="Dublin"))


# ---------- score and reason
JD = """About us
We sell software.
Requirements
- Experience with Salesforce and HubSpot
- Cold calling in a SaaS business
- Comfortable with CRM hygiene
Benefits
- Python lunch club
"""


def test_score_counts_must_haves_from_the_record_only():
    assert score.must_haves(JD) == ["Salesforce", "SaaS", "CRM"]
    assert score.score({"text": JD}, "Booked meetings in Salesforce and a CRM at a SaaS start-up.") == (5, "Matches 3 of 3 must-haves")
    assert score.score({"text": JD}, "SaaS sales with a CRM.") == (4, "Matches 2 of 3 must-haves; no Salesforce")
    assert score.score({"text": JD}, "") == (1, "Matches 0 of 3 must-haves; no Salesforce or SaaS")


def test_agency_and_ghost_lower_the_score_never_below_one():
    full = "Salesforce, SaaS and CRM"
    assert score.score({"text": JD, "agency": True}, full) == (4, "Matches 3 of 3 must-haves; posted by a recruitment agency")
    assert score.score({"text": JD, "agency": True, "ghost": True}, full)[0] == 3
    assert score.score({"text": JD, "agency": True, "ghost": True}, "")[0] == 1
    assert score.score({"text": ""}, full) == (3, "Title matches your targets; the full advert is not read yet")
    assert len(score.score({"text": JD + "x" * 50, "agency": True, "ghost": True}, "")[1]) <= 200


# ---------- Firecrawl search and the credit cap
def ledger(tmp_path, used=0):
    path = str(tmp_path / "credits.json")
    with open(path, "w") as f:
        json.dump({"month": "2026-12", "used": used, "runs": []}, f)
    return search.Ledger(path, today="2026-12-17")


def firecrawl_answer(*hits):
    return (200, json.dumps({"success": True, "data": {"web": list(hits)}, "creditsUsed": 2}))


def test_search_is_skipped_cleanly_without_a_key(tmp_path, net, monkeypatch):
    fake = net({})
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    out = search.search_roles(["Account Executive"], "Dublin", 1, ledger(tmp_path))
    assert out["jobs"] == [] and out["searches"] == 0 and "no FIRECRAWL_API_KEY" in out["stopped"] and fake.calls == []


def test_search_stops_at_the_monthly_cap(tmp_path, net):
    fake = net({search.API: firecrawl_answer()})
    book = ledger(tmp_path, used=search.CAP - 3)
    out = search.search_roles(["Account Executive"], "Dublin", 1, book, key="k")
    assert out["searches"] == 1 and "monthly cap" in out["stopped"] and book.used == search.CAP - 1
    book.save(out["searches"])
    again = search.Ledger(book.path, today="2026-12-20")
    assert again.used == search.CAP - 1 and again.runs[-1]["credits"] == 2 and again.runs[-1]["searches"] == 1
    assert search.Ledger(book.path, today="2027-01-02").used == 0  # a new month starts again
    assert sum(1 for c in fake.calls if c[1] == search.API) == 1


def test_search_hits_are_checked_open_and_parsed(tmp_path, net):
    gh = "https://job-boards.greenhouse.io/brightwork/jobs/4001"
    gone = "https://jobs.lever.co/closedco/9b1e2c3d-0000-4000-8000-000000000009"
    own = "https://careers.sidecar.example/jobs/ae-dublin"
    fake = net({
        search.API: firecrawl_answer(
            {"url": gh, "title": "Job Application for Account Executive at Brightwork", "description": "Dublin"},
            {"url": gone, "title": "Account Executive - Closedco", "description": ""},
            {"url": own, "title": "Account Executive | Sidecar Careers", "description": ""},
            {"url": "https://ie.linkedin.com/jobs/view/123", "title": "AE", "description": ""},
            {"url": "https://job-boards.greenhouse.io/brightwork", "title": "Jobs at Brightwork", "description": ""},
            {"url": gh, "title": "duplicate hit", "description": ""}),
        "https://job-boards.greenhouse.io/robots.txt": (200, OPEN_ROBOTS), gh: (200, "<h1>Account Executive</h1>"),
        "https://jobs.lever.co/robots.txt": (200, OPEN_ROBOTS), gone: (404, ""),
        "https://careers.sidecar.example/robots.txt": (404, ""), own: (200, "Apply now"),
    })
    book = ledger(tmp_path)
    out = search.search_roles(["Account Executive"], "Dublin", 1, book, key="k", max_queries=1)
    assert [(j["company"], j["title"], j["source"]) for j in out["jobs"]] == [
        ("Brightwork", "Account Executive", "Greenhouse"), ("Sidecar", "Account Executive", "Career page")]
    assert out["jobs"][1]["company_domain"] == "sidecar.example" and out["closed"] == 1 and out["searches"] == 1
    assert not any("linkedin.com/jobs" in c[1] for c in fake.calls)  # a board hit is never opened
    sent = [c for c in fake.calls if c[1] == search.API]
    assert sent == [("POST", search.API)]


def test_linkedin_posts_only_name_employers(tmp_path, net):
    net({search.API: firecrawl_answer({"url": "https://www.linkedin.com/posts/acme_hiring-123", "title": "Acme Analytics on LinkedIn: We're hiring an AE"})})
    out = search.search_roles(["AE"], "Dublin", 1, ledger(tmp_path), key="k")
    assert out["jobs"] == [] and out["employers"][0]["company"] == "Acme Analytics"


def test_search_failure_stops_without_spending(tmp_path, net):
    net({search.API: (402, json.dumps({"error": "payment required"}))})
    book = ledger(tmp_path)
    out = search.search_roles(["AE"], "Dublin", 1, book, key="k")
    assert out["searches"] == 0 and "failed" in out["stopped"] and book.used == 0


# ---------- find_jobs: feed first, filters, full text only for passing roles, caps, score
PROFILE = """client_id: c2
platform_candidate_id: cand-2
name: Test Person
email: c2@example.test
targets: sales development representative; account executive
locations: Dublin; Ireland
seniority: entry
languages: English
permission_type: Stamp 4
boards: default
min_fit: 40
"""


def client(tmp_path, rows=(), cap=None, record="Booked meetings in Salesforce for a SaaS company. Kept the CRM clean."):
    d = tmp_path / "c2"
    (d / "jobs").mkdir(parents=True)
    (d / "profile.md").write_text(PROFILE + (f"company_cap: {cap}\n" if cap else ""), encoding="utf-8")
    (d / "record.md").write_text(record, encoding="utf-8")
    core.write_status("c2", [dict(r) for r in rows], str(tmp_path))
    return str(tmp_path)


ADVERT = "<html><body><h1>SDR</h1>" + JD.replace("\n", "<br>") + "</body></html>"


def intake_pages(**extra):
    pages = feed_pages()
    pages.update({"https://job-boards.greenhouse.io/robots.txt": (200, OPEN_ROBOTS), "https://jobs.lever.co/robots.txt": (200, OPEN_ROBOTS),
                  "https://job-boards.greenhouse.io/exampleco/jobs/1001": (200, ADVERT),
                  "https://jobs.lever.co/brightwork/5b1e2c3d-0000-4000-8000-000000000005": (200, "<p>SDR. Requirements: CRM</p>")})
    pages.update(extra)
    return pages


@pytest.fixture
def at_noon(monkeypatch):
    real = feed.load
    monkeypatch.setattr(feed, "load", lambda days=14, now=None: real(now=NOW, days=days))
    monkeypatch.setattr(core, "today", lambda: "2026-12-17")


def test_find_jobs_reads_the_feed_first_and_scores(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    base = client(tmp_path)
    fake = net(intake_pages())
    boards = []
    monkeypatch.setattr(find_jobs.sources, "scan_boards", lambda b, d: boards.append(b) or [])
    res = find_jobs.run("c2", base=base)
    assert boards == [] and res["notes"]["feed"] == "3 open roles" and "skipped" in res["notes"]["search"]
    rows = {r["company"]: r for r in res["rows"]}
    assert set(rows) == {"Exampleco", "Brightwork"}  # Oldlist is older than 14 days (left out by the feed reader); Sidecar's office manager is off target
    ex = rows["Exampleco"]
    assert ex["verdict"] == "shortlist" and ex["score"] == 5 and ex["score_reason"] == "Matches 3 of 3 must-haves"
    bw = rows["Brightwork"]
    assert bw["score"] == 4 and "recruitment agency" in bw["score_reason"] and "posted by a recruitment agency" in bw["flags"]
    # The full advert was read only for roles that passed the filters.
    opened = [c[1] for c in fake.calls if "workable" in c[1]]
    assert opened == []
    status = core.read_status("c2", base)
    assert [(r["company"], r["score"]) for r in status] == [("Exampleco", "5"), ("Brightwork", "4")]
    assert open(os.path.join(base, "c2", "jobs", status[0]["job_id"], "jd.txt"), encoding="utf-8").read().count("Salesforce") >= 1


def test_find_jobs_falls_back_to_the_readers_when_the_feed_is_stale(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    base = client(tmp_path)
    net(feed_pages(status_body=json.dumps({"jobs_feed_generated": "2026-12-16T00:00:00Z"})))
    read_boards = []
    reader_job = dict(company="Readerco", title="Account Executive", location="Dublin", url="https://job-boards.greenhouse.io/readerco/jobs/1",
                      posted="2026-12-16", source="Greenhouse", text="Account executive. Salesforce.")
    monkeypatch.setattr(find_jobs.sources, "scan_boards", lambda b, d: read_boards.append(b) or [reader_job])
    res = find_jobs.run("c2", base=base)
    assert read_boards and "stale" in res["notes"]["feed"] and [r["company"] for r in res["rows"]] == ["Readerco"]


def test_feed_404_falls_back_too(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    base = client(tmp_path)
    net(feed_pages(feed_status=404, feed_body=b"Not found"))
    monkeypatch.setattr(find_jobs.sources, "scan_boards", lambda b, d: [])
    assert "not published" in find_jobs.run("c2", base=base)["notes"]["feed"]


def test_a_role_whose_advert_shows_closed_is_dropped(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    base = client(tmp_path)
    net(intake_pages(**{"https://job-boards.greenhouse.io/exampleco/jobs/1001": (200, "This job is no longer available")}))
    res = find_jobs.run("c2", base=base)
    assert res["closed"] == 1 and "Exampleco" not in [r["company"] for r in res["rows"]]


def test_company_cap_and_interview_pause(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    rows = [row(company="Exampleco", role="Account Executive", url="https://ex.test/1", status="applied"),
            row(company="Exampleco Ltd", role="Customer Support Specialist", url="https://ex.test/2", status="tailored"),
            row(company="Brightwork", role="Recruiter", url="https://ex.test/3", status="interview")]
    base = client(tmp_path, rows=rows)
    net(intake_pages())
    res = find_jobs.run("c2", base=base)
    why = {r["company"]: r["reasons"] for r in res["rows"]}
    assert why["Exampleco"] == "company cap: 2 open applications at this employer"
    assert why["Brightwork"] == "paused: the client has an interview with this employer"
    assert res["shortlisted"] == 0
    # A cap of 3 lets the Exampleco role in; rejected roles do not count as open.
    base3 = client(tmp_path / "three", rows=rows, cap=3)
    assert find_jobs.run("c2", base=base3)["shortlisted"] == 1
    gone = [dict(r, status="rejected") for r in rows[:2]] + [dict(rows[2], status="rejected")]
    base_r = client(tmp_path / "rejected", rows=gone)
    assert find_jobs.run("c2", base=base_r)["shortlisted"] == 2  # no open role and no interview left: both come in


def test_search_only_roles_stay_and_their_employers_go_to_review(tmp_path, net, at_noon, monkeypatch):
    base = client(tmp_path)
    net(intake_pages())
    hit = dict(company="Newco", title="Account Executive", location="", url="https://careers.newco.example/jobs/ae", posted="", source="Career page",
               text="", via="google", company_domain="newco.example")
    same = dict(company="Exampleco", title="Sales Development Representative", location="", url="https://exampleco.ie/careers/sdr",
                posted="", source="Career page", text="", via="google", company_domain="")
    monkeypatch.setattr(find_jobs.search, "search_roles", lambda *a, **k: dict(jobs=[hit, same], employers=[{"company": "Postco", "url": "https://www.linkedin.com/posts/x"}],
                                                                           closed=0, searches=2, stopped=""))
    monkeypatch.setattr(find_jobs.search.Ledger, "save", lambda self, n: None)
    net(dict(intake_pages(), **{"https://careers.newco.example/robots.txt": (404, ""), "https://careers.newco.example/jobs/ae": (200, "AE in Dublin. CRM.")}))
    res = find_jobs.run("c2", base=base)
    companies = [r["company"] for r in res["rows"]]
    assert companies.count("Exampleco") == 1  # the feed's role wins over the same role from search
    assert "Newco" in companies
    with open(os.path.join(base, "c2", "employer_review.csv"), encoding="utf-8") as f:
        review = f.read()
    assert "Newco" in review and "Postco" in review and "Exampleco" not in review
    find_jobs.run("c2", base=base)  # a second run adds no employer twice
    with open(os.path.join(base, "c2", "employer_review.csv"), encoding="utf-8") as f:
        assert f.read().count("Postco") == 1


def test_sync_sends_score_and_reason_with_the_match(tmp_path):
    base = str(tmp_path)
    prof = make_client(base, sponsor="no")
    rows = [row(url="https://ex.test/jobs/7", status="shortlisted", score="4", score_reason="Matches 3 of 4 must-haves; no Salesforce"),
            row(url="https://ex.test/jobs/8", status="shortlisted", score="", score_reason=""),
            row(url="https://ex.test/jobs/9", status="shortlisted", score="9", score_reason="not a score")]
    items, _ = sync.plan("t1", prof, rows, {"person": {"joinedOn": "2026-11-01"}, "matches": []}, base=base)
    recs = {i["record"]["url"]: i["record"] for i in items if i["kind"] == "match"}
    assert recs["https://ex.test/jobs/7"]["score"] == 4
    assert recs["https://ex.test/jobs/7"]["reason"] == "Matches 3 of 4 must-haves; no Salesforce"
    assert "score" not in recs["https://ex.test/jobs/8"] and "reason" not in recs["https://ex.test/jobs/8"]
    assert "score" not in recs["https://ex.test/jobs/9"]


# ---------- job-alert emails (ported from li-job-sniper check_job_alerts)
from applydesk import alerts  # noqa: E402


def test_alert_emails_give_board_roles_and_guess_nothing():
    li = alerts.parse(open(os.path.join(FIX, "alerts", "linkedin.eml"), encoding="utf-8").read())
    assert [(j["company"], j["title"], j["url"], j["posted"]) for j in li] == [
        ("Alertco", "Sales Development Representative", "https://www.linkedin.com/jobs/view/4100000001", "2026-12-17"),
        ("Sidecar Systems", "Account Executive", "https://www.linkedin.com/jobs/view/4100000002", "2026-12-17")]
    # The office manager link has no employer next to it, and "See all jobs" is not a job: neither is guessed.
    assert all(j["via"] == "alert" and j["source"] == "LinkedIn" and "trackingId" not in j["url"] for j in li)
    ind = alerts.parse(open(os.path.join(FIX, "alerts", "indeed.txt"), encoding="utf-8").read())
    assert [(j["company"], j["title"], j["location"], j["url"]) for j in ind] == [
        ("Brightline Ltd", "Business Development Representative", "Dublin", "https://ie.indeed.com/viewjob?jk=0a1b2c3d4e5f6a7b")]
    assert alerts.parse("no links here") == [] and alerts.parse("") == []


def test_alert_folder_is_read_once(tmp_path):
    assert alerts.read_folder(str(tmp_path)) == ([], 0)  # no alerts folder: nothing
    (tmp_path / "alerts").mkdir()
    for name in ("linkedin.eml", "indeed.txt"):
        (tmp_path / "alerts" / name).write_text(open(os.path.join(FIX, "alerts", name), encoding="utf-8").read(), encoding="utf-8")
    (tmp_path / "alerts" / "notes.pdf").write_bytes(b"%PDF")
    jobs, read = alerts.read_folder(str(tmp_path), dry_run=True)
    assert (len(jobs), read) == (3, 2) and (tmp_path / "alerts" / "indeed.txt").exists()  # a dry run moves nothing
    jobs, read = alerts.read_folder(str(tmp_path))
    assert (len(jobs), read) == (3, 2) and (tmp_path / "alerts" / "read" / "indeed.txt").exists()
    assert alerts.read_folder(str(tmp_path)) == ([], 0)  # read emails are not read twice
    assert (tmp_path / "alerts" / "notes.pdf").exists()


def test_find_jobs_takes_alert_roles_on_the_job_board_route(tmp_path, net, at_noon, monkeypatch):
    monkeypatch.delenv("FIRECRAWL_API_KEY", raising=False)
    base = client(tmp_path)
    net(intake_pages())
    monkeypatch.setattr(find_jobs.sources, "scan_boards", lambda b, d: [])
    alert_dir = os.path.join(base, "c2", "alerts")
    os.makedirs(alert_dir)
    with open(os.path.join(alert_dir, "linkedin.eml"), "w", encoding="utf-8") as f:
        f.write(open(os.path.join(FIX, "alerts", "linkedin.eml"), encoding="utf-8").read())
    res = find_jobs.run("c2", base=base)
    assert res["notes"]["alerts"] == "1 alert emails, 2 roles"
    rows = {r["company"]: r for r in res["rows"]}
    assert rows["Alertco"]["verdict"] == "shortlist" and rows["Alertco"]["source"] == "LinkedIn"
    # A board role is never opened by software: no advert read, and sync sends it on the job-board route.
    status = {r["company"]: r for r in core.read_status("c2", base)}
    assert "Alertco" in status and status["Alertco"]["url"] == "https://www.linkedin.com/jobs/view/4100000001"
    assert not os.path.exists(os.path.join(alert_dir, "linkedin.eml"))
