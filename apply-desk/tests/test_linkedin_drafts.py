"""LinkedIn drafts and the CV-vs-LinkedIn agreement check (audit item 69). Fictional people and companies only."""
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from applydesk import core, sync  # noqa: E402
from applydesk.vendor import humanize_check  # noqa: E402
import linkedin  # noqa: E402

PROFILE = """client_id: li1
platform_candidate_id: cand-li1
name: Orla Sample
email: orla.sample@example.com
phone: +353 1 555 0199
city: Dublin, Ireland
targets: recruiting coordinator; people operations coordinator
locations: Dublin; Ireland
seniority: entry
languages: English
skills: interview scheduling; Excel
permission_type: Stamp 1G
permission_end: 2027-06-30
needs_sponsorship: yes
boards: default
"""
RECORD = """# Official record: Orla Sample
FICTIONAL TEST CLIENT.

## Proof I can use
Titles: Recruiting Coordinator (Harbour Sample Ltd), HR Assistant (Sample Careers Team)
- Recruiting Coordinator | Harbour Sample Ltd | Dublin | Jan 2024 - Mar 2026: coordinated interview schedules with candidates and hiring managers; scheduled about 40 interviews a week across 12 open roles.
- HR Assistant | Sample Careers Team | Dublin | Jun 2023 - Dec 2023: prepared onboarding checklists for 25 new starters.
- Cut time-to-hire by 30% (not confirmed yet)
- Education: MSc Human Resource Management | Sample College | 2023
- Skills: interview scheduling, candidate communications, applicant tracking system records, onboarding checklists, Excel reporting

## NOT confirmed (do not use until the client confirms)
- Managed a team of 9 recruiters at Invented Corp
- Kubernetes

## Source log
- 2026-12-16: fictional facts for tests.
"""
BASE_RESUME = """# Base resume: Orla Sample (FICTIONAL)

## Summary
Recruiting coordinator who schedules interviews and keeps records accurate.

## Experience
Recruiting Coordinator | Harbour Sample Ltd | Dublin | Jan 2024 - Mar 2026
- Coordinated interview schedules with candidates and hiring managers.

HR Assistant | Sample Careers Team | Dublin | Jun 2023 - Dec 2023
- Prepared onboarding checklists.

## Education
MSc Human Resource Management | Sample College | 2023
"""
FACTS = ("date: 2026-12-10\nbanner_custom: no\nbanner_positioning: no\nbanner_contact: no\nphoto: yes\nphoto_recent: yes\n"
         "photo_face: yes\nfeatured: 0\ntop_skills: Excel\ntop_skills_endorsed: 0\nrecommendations: 0\nlast_activity: none\n"
         "custom_url: no\ncontact_link: no\nsame_handle: no\n")
CURRENT = "Recruiting Coordinator | Harbour Sample Ltd | Jan 2024 - Mar 2026"
EARLIER = "### HR Assistant | Sample Careers Team | Jun 2023 - Dec 2023"


def client(base, record=RECORD, resume=BASE_RESUME):
    d = os.path.join(base, "li1")
    os.makedirs(os.path.join(d, "linkedin"), exist_ok=True)
    open(os.path.join(d, "profile.md"), "w", encoding="utf-8").write(PROFILE)
    open(os.path.join(d, "record.md"), "w", encoding="utf-8").write(record)
    if resume is not None:
        open(os.path.join(d, "base_resume.md"), "w", encoding="utf-8").write(resume)
    return d


def snapshot(d, which="before", current=CURRENT, earlier=EARLIER, headline="Recruiting Coordinator"):
    text = (f"# LinkedIn profile: Orla Sample ({which})\n" + FACTS + f"\n## Headline\n{headline}\n\n## About\n\n"
            f"## Current role\n{current}\n- Booked interviews.\n\n## Experience\n{earlier}\n- Onboarding checklists.\n")
    path = os.path.join(d, "linkedin", which + ".md")
    open(path, "w", encoding="utf-8").write(text)
    return path


def section(text, name):
    part = text.split("## " + name + "\n", 1)[1]
    return part.split("\n## ", 1)[0].strip()


# ---- draft: headline, About, top skills, banner, from record.md only

def test_draft_writes_a_review_draft_from_record_facts_only(tmp_path, capsys):
    base = str(tmp_path)
    d = client(base)
    assert linkedin.main(["draft", "li1", "--base", base]) == 0
    text = open(os.path.join(d, "linkedin", "draft.md"), encoding="utf-8").read()
    # A draft for review: never posted, never signed in, no deliverable written
    assert "DRAFT" in text and "never posts" in text and "never signs in" in text
    assert not os.path.exists(sync.deliverable_path(d, "linkedin"))
    headline, about = section(text, "Headline"), section(text, "About")
    skills, banner = section(text, "Top skills"), section(text, "Banner text")
    assert 0 < len(headline) <= linkedin.HEADLINE_MAX and "Recruiting Coordinator" in headline
    assert "40 interviews a week" in headline  # one proven fact
    assert len([p for p in about.split("\n\n") if p.strip()]) == 3 and len(about) <= linkedin.ABOUT_MAX
    assert "I " in about  # first person is right on LinkedIn
    assert [x for x in humanize_check.check(about) if x != 'uses "I"'] == []
    skill_lines = [x[2:] for x in skills.splitlines() if x.startswith("- ")]
    assert len(skill_lines) == 3
    record_skills = ["interview scheduling", "candidate communications", "applicant tracking system records",
                     "onboarding checklists", "Excel reporting"]
    assert all(s in record_skills for s in skill_lines)
    assert banner and "\n" not in banner and len(banner) <= 100
    everything = headline + about + banner + skills
    # Nothing NOT confirmed and no invented numbers: every number is in "Proof I can use"
    for bad in ("30%", "Invented Corp", "9 recruiters", "Kubernetes"):
        assert bad not in everything
    facts = linkedin.resume_audit.load_facts(os.path.join(d, "record.md"))
    assert linkedin.numbers(everything) <= facts["verified"]
    # No permission, visa or contact details
    for private in ("Stamp", "visa", "sponsor", "+353", "@example.com", "2027"):
        assert private not in everything
    assert "PASS" in capsys.readouterr().out


def test_draft_never_uses_an_unconfirmed_number(tmp_path):
    base = str(tmp_path)
    record = RECORD.replace("scheduled about 40 interviews a week across 12 open roles.",
                            "scheduled about 40 interviews a week across 12 open roles (55 a week not confirmed).")
    d = client(base, record=record)
    linkedin.main(["draft", "li1", "--base", base])
    text = open(os.path.join(d, "linkedin", "draft.md"), encoding="utf-8").read()
    assert "55" not in text and "30%" not in text and "40 interviews" not in text  # the whole unconfirmed line is left out
    assert "Sample Careers Team" in text  # the confirmed role is still used


def test_draft_refuses_without_a_record(tmp_path):
    base = str(tmp_path)
    d = client(base)
    os.remove(os.path.join(d, "record.md"))
    with pytest.raises(SystemExit, match="record.md"):
        linkedin.main(["draft", "li1", "--base", base])
    assert not os.path.exists(os.path.join(d, "linkedin", "draft.md"))


# ---- agree: the CV and LinkedIn say the same titles, employers and dates

def test_agree_passes_when_cv_and_linkedin_match(tmp_path, capsys):
    base = str(tmp_path)
    d = client(base)
    snapshot(d)
    assert linkedin.main(["agree", "li1", "--base", base]) == 0
    assert "agree" in capsys.readouterr().out.lower()


def test_agree_reports_every_mismatch(tmp_path, capsys):
    base = str(tmp_path)
    d = client(base)
    snapshot(d, current="Senior Recruiter | Harbour Sample Ltd | Jan 2024 - present", earlier="### HR Assistant | Other Place | 2023 - 2023")
    assert linkedin.main(["agree", "li1", "--base", base]) == 1
    out = capsys.readouterr().out
    assert "title differs at Harbour Sample Ltd" in out and "Senior Recruiter" in out
    assert "end date differs" in out  # CV: Mar 2026, LinkedIn: present
    assert "Sample Careers Team" in out and "not on LinkedIn" in out


def test_agree_prefers_after_and_falls_back_to_record(tmp_path, capsys):
    base = str(tmp_path)
    d = client(base, resume=None)  # no base_resume.md: record.md roles are the CV side
    snapshot(d, "before", current="Recruiting Coordinator | Harbour Sample Ltd | Feb 2024 - Mar 2026")
    assert linkedin.agreement("li1", base)[0].startswith("start date differs at Harbour Sample Ltd")
    snapshot(d, "after")  # after.md wins when it exists
    assert linkedin.agreement("li1", base) == []


def test_deliver_refuses_when_cv_and_linkedin_disagree(tmp_path, capsys):
    base = str(tmp_path)
    d = client(base)
    snapshot(d, "before")
    good = ("Recruiting Coordinator for hiring teams | Scheduled about 40 interviews a week across 12 open roles, with "
            "reminders and reschedules handled for every panel")
    path = snapshot(d, "after", earlier="### HR Assistant | Sample Careers Team | Jun 2022 - Dec 2023", headline=good)
    before, after = linkedin.read_snapshot(os.path.join(d, "linkedin", "before.md")), linkedin.read_snapshot(path)
    why = linkedin.problems("li1", before, after, base)
    assert any(x.startswith("CV and LinkedIn disagree: start date differs at Sample Careers Team") for x in why)


# ---- headline rubric: a job seeker naming their target role is "who it helps"

def test_headline_naming_a_target_role_gets_the_audience_points(tmp_path):
    base = str(tmp_path)
    d = client(base)
    path = snapshot(d, headline="People Operations Coordinator | Interview scheduling and onboarding | 40 interviews a week")
    profile = linkedin._profile("li1", base)
    points, miss = linkedin.score(linkedin.read_snapshot(path), profile)["headline"]
    assert "does not say who it helps or what changes for them" not in miss
    assert points == 10  # 2 (60+ characters) + 4 (a number) + 4 (names a target role)
    path = snapshot(d, headline="Hard worker | Interview scheduling and onboarding | 40 interviews a week, every week")
    assert "does not say who it helps or what changes for them" in linkedin.score(linkedin.read_snapshot(path), profile)["headline"][1]
