"""The customer detail pool (17 Dec 2026): one checked set of facts per customer, the job picker that chooses the 2-3 best
projects, the skills and the bullets for each advert, and the CV rules that only let confirmed pool facts through.
Fictional people and companies only."""
import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import pool as pool_cli  # noqa: E402
import tailor  # noqa: E402
from applydesk import core, factguard, pool  # noqa: E402
from test_applydesk import make_client, row  # noqa: E402

AT = "2026-12-17T09:00:00Z"


def item(id, kind, data, status="confirmed", order=0, parent=None, source="staff"):
    out = {"id": id, "kind": kind, "status": status, "source": source, "evidence": "", "order": order, "parentId": parent,
           "data": data}
    if status != "unconfirmed":
        out.update(reviewedBy="sam@gradharbour.example", reviewedAt=AT)
    return out


def ciara_pool(**overrides):
    """A fictional customer: a sales and customer-success person with four projects."""
    items = [
        item("id-name", "identity", {"field": "name", "value": "Ciara Example"}),
        item("id-rtw", "identity", {"field": "rightToWork", "value": "Stamp 1G, valid to 2027"}),
        item("id-lang", "identity", {"field": "language", "value": "Polish", "level": "fluent"}),
        item("r1", "role", {"employer": "Brightwater Example Ltd", "title": "Account Executive", "location": "Dublin",
                            "start": "Jan 2024", "end": "Present"}, order=0),
        item("b1", "bullet", {"text": "Closed 112% of quota across 40 SME accounts in Salesforce.", "metric": "112% of quota"},
             parent="r1", order=0),
        item("b2", "bullet", {"text": "Booked 25 demos a month from outbound prospecting.", "metric": "25 demos a month"},
             parent="r1", order=1),
        item("b3", "bullet", {"text": "Ran the team's weekly pipeline review.", "metric": ""}, parent="r1", order=2),
        item("b4", "bullet", {"text": "Cut onboarding time 30% with a new checklist.", "metric": "30%"}, status="unconfirmed",
             parent="r1", order=3),
        item("r2", "role", {"employer": "Harbour Support Example", "title": "Customer Success Associate", "location": "Cork",
                            "start": "Jun 2021", "end": "Dec 2023"}, order=1),
        item("b5", "bullet", {"text": "Answered 60 tickets a day in Zendesk with a 95% satisfaction score.",
                              "metric": "60 tickets a day"}, parent="r2", order=0),
        item("p1", "project", {"name": "Fintech pricing study", "when": "2025", "role": "Team lead",
                               "summary": "Compared payments pricing for 12 Irish fintech firms.", "skills": ["Excel", "market research"],
                               "metrics": ["12 firms compared"], "useFor": ["sales", "fintech"], "link": ""}, order=1),
        item("p2", "project", {"name": "Salesforce lead routing flow", "when": "2024", "role": "Builder",
                               "summary": "Built a Salesforce flow that routes inbound leads to reps.", "skills": ["Salesforce", "CRM"],
                               "metrics": ["routing time cut from 2 days to 1 hour"], "useFor": ["sales", "saas"],
                               "link": "https://example.test/flow"}, order=2),
        item("p3", "project", {"name": "Hospital rota dashboard", "when": "2023", "role": "Analyst",
                               "summary": "Tableau dashboard of nurse rotas for a hospital.", "skills": ["Tableau"],
                               "metrics": [], "useFor": ["data", "healthcare"], "link": ""}, order=3),
        item("p4", "project", {"name": "Churn interview series", "when": "2022", "role": "Interviewer",
                               "summary": "Interviewed 30 lost customers and wrote up the reasons.", "skills": ["customer research"],
                               "metrics": ["30 interviews"], "useFor": ["customer"], "link": ""}, order=4),
        item("p5", "project", {"name": "Crypto trading bot", "when": "2025", "role": "Builder", "summary": "Bot for fintech sales leads.",
                               "skills": ["Salesforce", "Excel"], "metrics": ["€2m volume"], "useFor": ["sales", "fintech"], "link": ""},
             status="unconfirmed", order=0),
        item("p6", "project", {"name": "Old sales deck", "when": "2020", "role": "", "summary": "A sales deck.", "skills": ["Salesforce"],
                               "metrics": [], "useFor": ["sales"], "link": ""}, status="rejected", order=0),
        item("s1", "skill", {"name": "Salesforce", "level": "strong", "evidenceId": "r1", "soft": False}),
        item("s2", "skill", {"name": "Excel", "level": "working", "evidenceId": "p1", "soft": False}),
        item("s3", "skill", {"name": "Negotiation", "level": "working", "evidenceId": "r1", "soft": True}),
        item("s4", "skill", {"name": "Leadership", "level": "basic", "evidenceId": "p1", "soft": True}),
        item("s5", "skill", {"name": "Tableau", "level": "basic", "evidenceId": "p3", "soft": False}),
        item("s6", "skill", {"name": "Python", "level": "basic", "evidenceId": "", "soft": False}, status="unconfirmed"),
        item("c1", "credential", {"type": "education", "name": "BA Business Studies", "issuer": "Example University", "year": "2021"}),
        item("c2", "credential", {"type": "certification", "name": "Salesforce Administrator", "issuer": "Salesforce", "year": "2024"}),
        item("a1", "answer", {"key": "notice-period", "question": "Notice period", "answer": "1 month"}),
        item("pr1", "preference", {"field": "minAts", "value": "85"}),
        item("pr2", "preference", {"field": "salaryFloor", "value": "42000"}),
    ]
    out = {"candidateId": "cand-1", "items": items, "overrides": {}}
    out.update(overrides)
    return out


SALES_JD = """Account Executive, Fintech payments
Brightpay Example is a fintech payments company in Dublin. We sell to SME merchants.
You will own a quota, run outbound prospecting, book demos and keep Salesforce up to date.
You negotiate pricing with merchants. Excel skills and strong negotiation are a plus.
Experience in payments or financial services sales is required."""

DATA_JD = """Data Analyst, Healthcare
Join a hospital group. Build Tableau dashboards on patient flow and staff rotas. Leadership of small projects.
You will work with clinical teams and present findings."""


# ---------- item checks ----------
def test_good_items_pass_the_check():
    for it in ciara_pool()["items"]:
        assert pool.check_item(it) == [], it["id"]


@pytest.mark.parametrize("bad, problem", [
    ({"kind": "hobby"}, "kind"),
    ({"status": "maybe"}, "status"),
    ({"kind": "role", "data": {"employer": "X"}}, "title"),
    ({"kind": "bullet", "parentId": None, "data": {"text": "Did things.", "metric": ""}}, "role"),
    ({"kind": "project", "data": {"name": "P", "useFor": "sales"}}, "useFor"),
    ({"kind": "skill", "data": {"name": "Excel", "level": "guru"}}, "level"),
    ({"kind": "credential", "data": {"type": "badge", "name": "X"}}, "type"),
    ({"kind": "preference", "data": {"field": "minAts", "value": "101"}}, "minAts"),
    ({"status": "confirmed", "reviewedBy": None}, "reviewed"),
])
def test_bad_items_are_refused(bad, problem):
    it = dict(item("x", "skill", {"name": "Excel", "level": "working"}), **bad)
    assert any(problem in p for p in pool.check_item(it)), pool.check_item(it)


# ---------- the picker ----------
def test_picker_picks_two_or_three_best_projects_with_a_reason_each():
    got = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive")
    ids = [p["id"] for p in got["projects"]]
    assert 2 <= len(ids) <= 3
    assert ids[:2] == ["p1", "p2"], got["projects"]
    assert "p3" not in ids, "a healthcare data project does not fit a fintech sales role"
    for p in got["projects"]:
        assert p["reason"] and "\n" not in p["reason"]
    assert "fintech" in got["projects"][0]["reason"] and "sales" in got["projects"][0]["reason"]
    assert got["family"] == "sales" and "fintech" in got["industries"]


def test_picker_never_uses_unconfirmed_or_rejected_items():
    got = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive")
    picked = {p["id"] for p in got["projects"]} | {s["id"] for s in got["skills"]} | {b["id"] for b in got["bullets"]}
    assert not picked & {"p5", "p6", "s6", "b4"}


def test_picker_is_deterministic_and_order_breaks_ties():
    a = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive")
    b = pool.pick_for_job(json.loads(json.dumps(ciara_pool())), SALES_JD, role="Account Executive")
    assert a == b
    flat = ciara_pool()
    for it in flat["items"]:
        if it["kind"] == "project":
            it["data"].update(skills=[], metrics=[], useFor=[], summary="Plain work.", name="Item " + it["id"])
    got = pool.pick_for_job(flat, "Barista wanted for a cafe.", role="Barista")
    assert [p["id"] for p in got["projects"]] == ["p1", "p2"], "no fit at all: the two first by the pool order, at least 2"
    assert all("pool order" in p["reason"] for p in got["projects"])


def test_picker_follows_the_role_family_and_industry():
    got = pool.pick_for_job(ciara_pool(), DATA_JD, role="Data Analyst")
    assert got["projects"][0]["id"] == "p3"
    assert got["family"] == "data" and "healthcare" in got["industries"]


def test_staff_override_wins_and_bad_ids_are_ignored():
    pl = ciara_pool(overrides={core.url_key("https://jobs.example.test/ae"): {"projects": ["p4", "p5", "nope", "p3"],
                                                                                "by": "sam@gradharbour.example"}})
    got = pool.pick_for_job(pl, SALES_JD, role="Account Executive", job_url="https://jobs.example.test/ae/")
    assert [p["id"] for p in got["projects"]] == ["p4", "p3"], "the team's choice, without unconfirmed or unknown ids"
    assert all(p["reason"].startswith("chosen by the team (sam@gradharbour.example)") for p in got["projects"])
    assert got["override"] is True


def test_picker_skills_are_in_the_advert_and_soft_skills_only_when_asked_for():
    got = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive")
    names = [s["name"] for s in got["skills"]]
    assert names[:3] == ["Salesforce", "Excel", "Negotiation"], names
    assert "Leadership" not in names, "a soft skill the advert does not ask for stays out"
    assert all(s["reason"] for s in got["skills"])
    data = pool.pick_for_job(ciara_pool(), DATA_JD, role="Data Analyst")
    assert "Leadership" in [s["name"] for s in data["skills"]] and "Tableau" in [s["name"] for s in data["skills"]]


def test_picker_bullets_come_from_confirmed_roles_with_numbers_first():
    got = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive")
    r1 = [b for b in got["bullets"] if b["roleId"] == "r1"]
    assert [b["id"] for b in r1][:2] == ["b1", "b2"]
    assert all(b["reason"] for b in got["bullets"])
    assert [r["id"] for r in got["roles"]] == ["r1", "r2"]
    assert any("112% of quota" in b["reason"] for b in r1)


def test_picker_with_an_empty_pool_says_so():
    got = pool.pick_for_job({"items": []}, SALES_JD)
    assert got["projects"] == [] and got["skills"] == [] and got["bullets"] == []
    assert any("no confirmed" in r for r in got["reasons"])


# ---------- the record the CV checks read ----------
def test_record_holds_confirmed_facts_only():
    rec = pool.to_record(ciara_pool(), "Ciara Example")
    proof = rec.split("## NOT confirmed")[0]
    assert "Titles: Account Executive (Brightwater Example Ltd), Customer Success Associate (Harbour Support Example)" in proof
    assert "112% of quota" in proof and "Fintech pricing study" in proof and "Salesforce Administrator" in proof
    assert "30%" not in proof and "Crypto trading bot" not in proof and "Python" not in proof
    assert "Old sales deck" not in rec, "a rejected item is left out entirely"
    assert "Stamp 1G" not in rec and "1 month" not in rec and "42000" not in rec, "forms-only facts never reach the CV record"
    assert "Crypto trading bot" in rec.split("## NOT confirmed")[1]


CV = """# CV
## Summary
Account Executive who closed 112% of quota.
## Key Skills
- Sales: Salesforce, negotiation, Excel
## Experience
Account Executive | Brightwater Example Ltd | Jan 2024 - Present
- Closed 112% of quota across 40 SME accounts in Salesforce.
- Booked 25 demos a month from outbound prospecting.
## Projects
- Fintech pricing study: compared payments pricing for 12 Irish fintech firms.
## Education
BA Business Studies | Example University | 2021
"""


def test_factguard_passes_confirmed_pool_facts_and_flags_unconfirmed_ones():
    rec = pool.to_record(ciara_pool(), "Ciara Example")
    assert factguard.unsupported(CV, rec, role="Account Executive", company="Brightpay Example") == []
    bad = CV.replace("## Education", "- Crypto trading bot: built a bot for sales leads.\n## Education") \
        + "- Cut onboarding time 30% with a new checklist.\n"
    found = factguard.unsupported(bad, rec)
    assert "30%" in found and "Crypto trading bot" in found


def test_numbers_not_in_the_pool_are_red_flags():
    assert pool.number_flags(CV, ciara_pool()) == []
    flags = pool.number_flags(CV + "- Grew revenue 45% in 2025.\n- Cut onboarding time 30%.\n- Ran 3 projects.\n", ciara_pool())
    assert flags == ["number not in the pool: 45%", "number marked not confirmed in the pool: 30%"], flags


def test_min_ats_comes_from_a_confirmed_preference_only():
    assert pool.min_ats(ciara_pool()) == 85
    pl = ciara_pool()
    next(i for i in pl["items"] if i["id"] == "pr1")["status"] = "unconfirmed"
    assert pool.min_ats(pl) == 0
    assert tailor.ats_floor_for({"min_ats": "70"}, ciara_pool()) == 85
    assert tailor.ats_floor_for({}, None) == core.ATS_FLOOR
    assert tailor.ats_floor_for({"min_ats": "90"}, ciara_pool()) == 90


# ---------- filling the pool ----------
def test_old_record_becomes_unconfirmed_pool_items():
    rec = open(os.path.join(ROOT, "clients", "demo-nora", "record.md"), encoding="utf-8").read()
    items = pool.from_record(rec)
    assert items and all(i["status"] == "unconfirmed" and i["source"] == "record" for i in items)
    roles = [i for i in items if i["kind"] == "role"]
    assert [(r["data"]["title"], r["data"]["employer"], r["data"]["start"], r["data"]["end"]) for r in roles] == [
        ("Recruiting Coordinator", "Harbour Example Ltd", "Jan 2024", "Mar 2026"), ("HR Assistant", "Example Careers Team", "Jun 2023", "Dec 2023")]
    bullets = [i for i in items if i["kind"] == "bullet"]
    assert any(b["data"]["metric"] == "about 40 interviews a week" or "40" in b["data"]["metric"] for b in bullets)
    assert all(b["parentId"] in {r["id"] for r in roles} for b in bullets)
    assert {"Excel reporting", "interview scheduling"} <= {i["data"]["name"] for i in items if i["kind"] == "skill"}
    assert any(i["kind"] == "credential" and "MSc Human Resource Management" in i["data"]["name"] for i in items)
    assert not any("30%" in json.dumps(i) for i in items), "a NOT confirmed line is not imported as a fact"
    for it in items:
        assert pool.check_item(it) == [], it


FICTIONAL_CV = """Dara Example
Galway | dara@example.test
PROFESSIONAL EXPERIENCE
Marketing Executive | Seaview Example Ltd | Mar 2022 - Present
• Grew newsletter sign-ups 40% in one year with weekly A/B tests.
• Ran paid social campaigns on a €5,000 monthly budget.
Junior Copywriter, Example Agency, Galway, Sep 2020 - Feb 2022
- Wrote 20 product pages a month.
PROJECTS
Café loyalty app launch: planned the launch emails for a local café chain.
SKILLS
Mailchimp, Google Analytics, copywriting; Canva
EDUCATION
BA Marketing, Example University, 2020
CERTIFICATIONS
Google Ads Search Certification, 2023
"""


def test_cv_text_becomes_unconfirmed_pool_items():
    items = pool.from_cv_text(FICTIONAL_CV)
    assert all(i["status"] == "unconfirmed" and i["source"] == "cv" for i in items)
    roles = [i["data"] for i in items if i["kind"] == "role"]
    assert [(r["title"], r["employer"], r["start"], r["end"]) for r in roles] == [
        ("Marketing Executive", "Seaview Example Ltd", "Mar 2022", "Present"), ("Junior Copywriter", "Example Agency", "Sep 2020", "Feb 2022")]
    bullets = [i for i in items if i["kind"] == "bullet"]
    assert [b["data"]["metric"] for b in bullets] == ["40%", "€5,000", "20"]
    assert [i["data"]["name"] for i in items if i["kind"] == "skill"] == ["Mailchimp", "Google Analytics", "copywriting", "Canva"]
    assert [i["data"]["name"] for i in items if i["kind"] == "project"] == ["Café loyalty app launch"]
    creds = [(i["data"]["type"], i["data"]["name"]) for i in items if i["kind"] == "credential"]
    assert creds == [("education", "BA Marketing, Example University"), ("certification", "Google Ads Search Certification")]
    assert not any("dara@example.test" in json.dumps(i) for i in items), "contact details are not pool facts"
    for it in items:
        assert pool.check_item(it) == [], it


# ---------- the client folder: old path kept until the pool has confirmed facts ----------
def test_record_file_uses_the_pool_only_when_it_has_confirmed_facts(tmp_path):
    cdir = tmp_path / "c"
    cdir.mkdir()
    (cdir / "record.md").write_text("# Official record\n## Proof I can use\n- old fact\n", encoding="utf-8")
    assert pool.record_file(str(cdir), "Ciara Example") == str(cdir / "record.md")
    (cdir / "pool.json").write_text(json.dumps({"items": [item("s9", "skill", {"name": "Excel", "level": "basic"}, status="unconfirmed")]}))
    assert pool.record_file(str(cdir), "Ciara Example") == str(cdir / "record.md"), "nothing confirmed yet: the old record"
    (cdir / "pool.json").write_text(json.dumps(ciara_pool()))
    path = pool.record_file(str(cdir), "Ciara Example")
    assert path == str(cdir / "pool_record.md")
    assert "112% of quota" in open(path, encoding="utf-8").read()


def test_tailor_prep_puts_the_picks_and_reasons_in_the_brief(tmp_path):
    base = str(tmp_path)
    url = "https://jobs.example.test/ae"
    make_client(base, rows=[row(url=url, role="Account Executive", company="Brightpay Example", status="shortlisted")])
    cdir = os.path.join(base, "t1")
    open(os.path.join(cdir, "record.md"), "w", encoding="utf-8").write(pool.to_record(ciara_pool(), "Test Person"))
    open(os.path.join(cdir, "base_resume.md"), "w", encoding="utf-8").write(CV)
    json.dump(ciara_pool(), open(os.path.join(cdir, "pool.json"), "w"))
    jdir = os.path.join(cdir, "jobs", core.job_id(url))
    os.makedirs(jdir, exist_ok=True)
    open(os.path.join(jdir, "jd.txt"), "w", encoding="utf-8").write(SALES_JD)
    tailor.prep("t1", core.job_id(url), base)
    brief = open(os.path.join(jdir, "brief.md"), encoding="utf-8").read()
    assert "## Picked from the detail pool" in brief
    assert "Fintech pricing study (pick reason:" in brief
    assert "Crypto trading bot" not in brief and "Stamp 1G" not in brief
    picks = json.load(open(os.path.join(jdir, "picks.json"), encoding="utf-8"))
    assert picks["jobUrl"] == url and [p["id"] for p in picks["projects"]][:2] == ["p1", "p2"]


def test_push_picks_sends_every_job_once(tmp_path):
    base = str(tmp_path)
    url = "https://jobs.example.test/ae"
    make_client(base, rows=[row(url=url, role="Account Executive", company="Brightpay Example", status="shortlisted")])
    jdir = os.path.join(base, "t1", "jobs", core.job_id(url))
    os.makedirs(jdir, exist_ok=True)
    got = pool.pick_for_job(ciara_pool(), SALES_JD, role="Account Executive", job_url=url)
    json.dump(dict(got, jobUrl=url, role="Account Executive", company="Brightpay Example"), open(os.path.join(jdir, "picks.json"), "w"))

    class FakeLink:
        sent = []

        def _call(self, method, path, body=None, headers=None, **kw):
            self.sent.append((method, path, body, headers))
            return {"saved": len(body["picks"])}

    lk = FakeLink()
    assert pool_cli.push_picks(lk, "t1", base) == 1
    method, path, body, headers = lk.sent[0]
    assert (method, path) == ("POST", "/api/agent/people/cand-1/pool/picks")
    assert headers == {"X-Candidate-Email": "t1@example.test"}
    sent = body["picks"][0]
    assert sent["jobUrl"] == url and [p["id"] for p in sent["projects"]][:2] == ["p1", "p2"]
    assert set(sent) == {"jobUrl", "role", "company", "family", "industries", "projects", "skills", "bullets", "reasons", "override"}
