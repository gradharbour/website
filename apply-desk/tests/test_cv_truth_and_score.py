"""CV truth checks, the keyword score, cover letters and the CV file (company audit 16 Dec 2026, items 59-67 and 70).
Fictional people and companies only."""
import json
import os
import re
import sys
import zipfile

import docx
import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import apply  # noqa: E402
import autopilot  # noqa: E402
import tailor  # noqa: E402
from applydesk import core, factguard, prompt_data  # noqa: E402
from applydesk.vendor import ats_hound, md2docx  # noqa: E402
from test_applydesk import make_client, row  # noqa: E402

# The customer's own uploaded CV, as autopilot.py prepare puts it in record.md (under "### Uploaded CV text").
CV_TEXT = """Aoife Example
Dublin | aoife@example.com
Experience
Customer Success Associate, Example Software Ltd, January 2022 - March 2024
Answered 60 customer tickets a day in Zendesk and kept account notes in Salesforce.
Built weekly churn reports in Excel for the account team.
Sales Assistant, Corner Shop Example, June 2019 - December 2021
Served customers and cashed up the till.
Education
BEng Electronic Engineering, Example Institute of Technology, 2021 (Level 8 honours degree)
"""
FORM = {"currentTitle": "Customer Success Associate", "currentEmployer": "Example Software Ltd", "educationLevel": "bachelor",
        "educationSubject": "Electronic Engineering", "educationSchool": "Example Institute of Technology", "educationYear": 2021,
        "skills": "Zendesk, Salesforce, Excel"}
PERSON = {"candidateId": "cand-1", "name": "Aoife Example", "email": "aoife@example.com"}


def record():
    return autopilot._record_md(PERSON, FORM, {}, ["English"], CV_TEXT)


TRUE_CV = """# CV
## Summary
Customer Success Associate who answers 60 customer tickets a day.
## Key Skills
- Tools: Zendesk, Salesforce, Excel
## Experience
Customer Success Associate | Example Software Ltd | Jan 2022 - Mar 2024
- Answered 60 customer tickets a day in Zendesk and kept account notes in Salesforce.
- Built weekly churn reports in Excel for the account team.
Sales Assistant | Corner Shop Example | Jun 2019 - Dec 2021
- Served customers and cashed up the till.
## Education
BEng Electronic Engineering | Example Institute of Technology | 2021
"""


# ---- item 59: the fact guard reads the customer's own CV in record.md, so true dates, employers and degrees pass
def test_true_cv_built_from_the_uploaded_cv_passes_the_fact_guard():
    assert factguard.unsupported(TRUE_CV, record(), role="Account Manager", company="Brightwater Example") == []


def test_invented_employer_date_and_degree_still_fail():
    cv = TRUE_CV.replace("Jun 2019", "Feb 2018").replace("BEng", "MSc").replace("Corner Shop Example", "Acme Retail Group")
    found = factguard.unsupported(cv, record())
    assert {"Feb 2018", "MSc", "Acme Retail Group"} <= set(found)


def test_not_confirmed_lines_are_still_not_proof():
    rec = record().replace("- (nothing yet)", "- Kubernetes certification (the customer said maybe)")
    assert "Kubernetes" in factguard.unsupported(TRUE_CV + "- Ran Kubernetes clusters.\n", rec)


# ---- item 61: any tool the record does not show is flagged, including one-word and lower-case ones
@pytest.mark.parametrize("tool", ["Kubernetes", "Go", "Terraform", "Docker", "Power BI", "Azure", "HubSpot", "Tableau", "Python",
                                  "AWS", "Jira", "Snowflake", "Looker", "GA4", "Marketo"])
def test_invented_tools_are_flagged(tool):
    cv = TRUE_CV.replace("- Tools: Zendesk, Salesforce, Excel", "- Tools: Zendesk, Salesforce, Excel, " + tool)
    assert tool in factguard.unsupported(cv, record())


def test_tools_in_the_record_pass_and_ordinary_words_are_not_tools():
    cv = TRUE_CV + "- Took a go-to-market plan to the team and helped to go live with excel-lent notes.\n"
    assert factguard.unsupported(cv, record()) == []
    rec = record().replace("- Skills: Zendesk; Salesforce; Excel", "- Skills: Zendesk; Salesforce; Excel; Power BI; Go")
    assert rec != record()
    assert factguard.unsupported(TRUE_CV.replace("Excel", "Excel, Power BI, Go"), rec) == []


def test_a_sentence_opening_verb_before_a_tool_is_not_a_claim():
    cv = TRUE_CV + "- Built Excel churn reports for the account team.\n"
    assert factguard.unsupported(cv, record()) == []
    assert "Snowflake" in factguard.unsupported(TRUE_CV + "- Built Snowflake churn reports.\n", record())


# ---- items 62 and 63: the keyword score
JD = """Account Manager at Brightwater Example.
You will manage customer accounts, answer customer tickets in Zendesk, keep account notes in Salesforce and build churn
reports in Excel. Customer accounts, customer tickets, churn reports and account notes are the core of the job.
A bachelor's degree is required.

Benefits
- Free Python and Tableau courses
- Health insurance, pension and a bike to work scheme

Equal opportunities
Brightwater Example is an equal opportunity employer. We welcome applicants regardless of race, religion or gender.
Our privacy notice explains how we use your data under GDPR.
"""


@pytest.mark.parametrize("degree", ["BEng", "BComm", "BSc", "MSc", "BBS", "Level 8 honours degree", "Bachelor of Arts", "Bachelor's degree"])
def test_irish_degree_names_count_for_the_degree_check(degree):
    ok, _ = ats_hound.degree_ok(ats_hound.norm("Education: %s in Business, Example College" % degree), ats_hound.norm(JD))
    assert ok == 1.0


def test_benefits_and_legal_text_are_not_advert_keywords():
    clean = ats_hound.clean_advert(JD)
    assert "Python" not in clean and "Tableau" not in clean and "equal opportunity" not in clean.lower() and "GDPR" not in clean
    assert "Salesforce" in clean and "bachelor's degree" in clean
    terms = {t.lower() for t, _, _ in ats_hound.score(TRUE_CV, JD)["technical"]["rows"]}
    assert "python" not in terms and "tableau" not in terms and "salesforce" in terms


def test_a_truthful_cv_reaches_the_floor_and_the_pasted_advert_does_not_beat_truth_checks():
    assert ats_hound.score(TRUE_CV, JD, "Account Manager")["overall"] >= core.ATS_FLOOR
    # The advert pasted in as a CV still scores high: the score is advice, the truth checks are the gate.
    assert factguard.unsupported("## Experience\n" + JD, record())


def test_the_advert_keeps_lines_that_mention_phone_or_email_as_work():
    advert = "Make 60 outbound phone calls a day.\nRun email campaigns in HubSpot.\nApply to jobs@example.com or call 01 234 5678.\nVisa sponsorship is not available."
    clean = prompt_data.clean_advert(advert)
    assert "Make 60 outbound phone calls a day." in clean and "Run email campaigns in HubSpot." in clean
    assert "jobs@example.com" not in clean and "234 5678" not in clean and "sponsorship" not in clean


def test_degree_problems_cover_every_degree_name():
    rec = "## Proof I can use\n- Education: BEng Electronic Engineering | Example IT | 2021\n"
    assert tailor.degree_problems("BEng Electronic Engineering", rec) == []
    assert tailor.degree_problems("BSc Electronic Engineering", rec)
    assert tailor.degree_problems("MSc Data Analytics", rec)
    assert tailor.degree_problems("BEng, Level 8", rec)  # Level 8 is a claim too


# ---- item 60: the floor is one a true CV can reach, and coverage of proven advert skills is checked
def test_the_floor_is_reachable_and_documented():
    assert core.ATS_FLOOR <= 70
    text = open(os.path.join(ROOT, "tailor.py"), encoding="utf-8").read()
    assert "ATS_FLOOR" in text and "85+ (core.ATS_FLOOR)" not in text


def test_missing_proven_advert_skills_are_listed():
    cv = TRUE_CV.replace(" and kept account notes in Salesforce", "").replace(", Salesforce", "")
    assert tailor.missing_proven(cv, JD, record()) == ["Salesforce"]
    assert tailor.missing_proven(TRUE_CV, JD, record()) == []


# ---- item 64: the writing prompt never asks for new or crafted bullets or a keyword percentage
@pytest.mark.parametrize("path", ["prompts/resume_prompt_v5.md", "method/resume_rules.md", "CLAUDE.md"])
def test_prompts_never_ask_to_invent(path):
    text = open(os.path.join(ROOT, path), encoding="utf-8").read()
    for bad in (r"craft (?:entirely )?new bullets", r"generate (?:completely|entirely) new", r"Embed ≥\s*85%", r"95-100%",
                r"Craft experiences", r"create fresh content"):
        assert not re.search(bad, text, re.I), (path, bad)


# ---- item 65: cover letters
LETTER = """Dear Hiring Team,

I am applying for the Account Manager role at Brightwater Example. From January 2022 to March 2024 at Example Software Ltd I answered 60
customer tickets a day in Zendesk and kept account notes in Salesforce, so I know how much a quick, clear reply matters to
a customer who is waiting. I also built weekly churn reports in Excel for the account team, which showed us which
accounts needed a call before they cancelled.

Before that I worked as a Sales Assistant at Corner Shop Example, where I served customers and cashed up the till at the
end of each day. That job taught me to stay calm with a queue at the counter and to check my numbers twice.

Your advert asks for someone who can manage customer accounts and keep clean notes. That is the work I have done every
day, and I would like to bring the same care to your customers. I hold a BEng in Electronic Engineering, which gave me a
habit of breaking a problem into small steps and testing each one.

I would welcome the chance to talk about the role. Thank you for reading my letter, and for considering my application
for this position in your team. I am available for an interview at a time that suits you, in person or online, and I
can start once my notice period ends.

Kind regards,
Aoife Example
"""


def cover_setup(tmp_path, text):
    base = str(tmp_path)
    r = row(url="https://ex.test/jobs/c", status="tailored", company="Brightwater Example", role="Account Manager")
    make_client(base, rows=[r])
    open(os.path.join(base, "t1", "record.md"), "w", encoding="utf-8").write(record())
    jdir = os.path.join(base, "t1", "jobs", r["job_id"])
    os.makedirs(jdir, exist_ok=True)
    open(os.path.join(jdir, "cover.md"), "w", encoding="utf-8").write(text)
    return base, r


def test_cover_letter_checks_pass_a_true_letter_written_with_i(tmp_path, monkeypatch):
    monkeypatch.setattr(tailor, "to_pdf", lambda path: (None, None))
    words = len(re.findall(r"[\w'’-]+", LETTER))
    assert 220 <= words <= 300, words
    assert tailor.cover_problems(LETTER, record(), "Account Manager", "Brightwater Example") == []
    base, r = cover_setup(tmp_path, LETTER)
    assert tailor.cover("t1", r["job_id"], base) is True
    assert core.read_status("t1", base)[0]["cover_file"].endswith(".docx")


def test_short_or_untrue_cover_letters_fail(tmp_path, monkeypatch):
    monkeypatch.setattr(tailor, "to_pdf", lambda path: (None, None))
    short = "Dear Hiring Team,\n\nI am applying for the role. I like customers.\n\nKind regards,\nAoife Example\n"
    assert any("words" in p for p in tailor.cover_problems(short, record(), "Account Manager", "Brightwater Example"))
    invented = LETTER.replace("in Zendesk", "in Kubernetes")
    assert any("Kubernetes" in p for p in tailor.cover_problems(invented, record(), "Account Manager", "Brightwater Example"))
    base, r = cover_setup(tmp_path, short)
    assert tailor.cover("t1", r["job_id"], base) is False
    assert core.read_status("t1", base)[0]["cover_file"] == ""


# ---- items 67 and 70: the built file reads back, bullets are real text, layouts and order by fit
def build(tmp_path, md_text, **kw):
    md = tmp_path / "resume.md"
    md.write_text(md_text, encoding="utf-8")
    out = str(tmp_path / "Aoife-Example-CV-Brightwater.docx")
    md2docx.build(str(md), out, "Aoife Example", "Dublin  |  aoife@example.com", **kw)
    return out


def test_bullets_are_a_real_text_bullet_not_a_symbol_font(tmp_path):
    out = build(tmp_path, TRUE_CV)
    numbering = zipfile.ZipFile(out).read("word/numbering.xml").decode("utf-8")
    assert "" not in numbering and 'w:ascii="Symbol"' not in numbering
    assert 'w:lvlText w:val="•"' in numbering


def test_parse_test_reads_the_final_file_back(tmp_path):
    out = build(tmp_path, TRUE_CV)
    assert tailor.parse_problems(out, {"name": "Aoife Example", "email": "aoife@example.com"}, TRUE_CV) == []
    broken = docx.Document(out)
    for p in broken.paragraphs:
        if "aoife@example.com" in p.text:
            for r in p.runs:
                r.text = r.text.replace("aoife@example.com", "")
    broken.save(out)
    assert any("email" in p for p in tailor.parse_problems(out, {"name": "Aoife Example", "email": "aoife@example.com"}, TRUE_CV))


@pytest.mark.parametrize("template,order", [
    ("standard", ["SUMMARY", "KEY SKILLS", "EXPERIENCE", "EDUCATION"]),
    ("graduate", ["SUMMARY", "EDUCATION", "KEY SKILLS", "EXPERIENCE"]),
    ("senior", ["SUMMARY", "EXPERIENCE", "KEY SKILLS", "EDUCATION"]),
    ("tech", ["SUMMARY", "TECHNICAL SKILLS", "EXPERIENCE", "EDUCATION"])])
def test_layouts(tmp_path, template, order):
    out = build(tmp_path, TRUE_CV, template=template, headline="Customer Success Associate")
    paras = [p.text for p in docx.Document(out).paragraphs]
    assert paras[:3] == ["AOIFE EXAMPLE", "Customer Success Associate", "Dublin  |  aoife@example.com"]
    assert [p for p in paras if p in ("SUMMARY", "KEY SKILLS", "TECHNICAL SKILLS", "EXPERIENCE", "EDUCATION")] == order
    # Every line of the CV is still there, once.
    assert sorted(paras[3:]) == sorted(build_lines(tmp_path, template))


def build_lines(tmp_path, template):
    out = build(tmp_path, TRUE_CV)
    paras = [p.text for p in docx.Document(out).paragraphs][2:]
    return [("TECHNICAL SKILLS" if p == "KEY SKILLS" and template == "tech" else p) for p in paras]


def test_bullets_are_ordered_by_fit_within_each_role(tmp_path):
    out = build(tmp_path, TRUE_CV, keywords=["churn reports", "excel"])
    paras = [p.text for p in docx.Document(out).paragraphs]
    i = paras.index("Customer Success Associate | Example Software Ltd | Jan 2022 - Mar 2024")
    assert paras[i + 1].startswith("Built weekly churn reports") and paras[i + 2].startswith("Answered 60")
    assert paras[i + 3] == "Sales Assistant | Corner Shop Example | Jun 2019 - Dec 2021"


def test_template_for_picks_by_job_and_record():
    assert tailor.template_for("Senior Account Manager", {}) == "senior"
    assert tailor.template_for("Graduate Analyst", {}) == "graduate"
    assert tailor.template_for("Software Engineer", {}) == "tech"
    assert tailor.template_for("Account Manager", {}) == "standard"


def test_file_name_is_firstname_lastname_cv_company():
    assert tailor.file_stem({"name": "Łukasz Nguyễn"}, "Brightwater Analytics Ltd") == "Łukasz-Nguyễn-CV-Brightwater-Analytics-Ltd"


# ---- item 66: forms get the Word file
def test_apply_list_names_the_word_file_for_forms():
    text = open(os.path.join(ROOT, "apply.py"), encoding="utf-8").read()
    assert "form_file" in text and ".docx" in text
    assert apply.form_file("jobs/x/Aoife-Example-CV-Brightwater.pdf") == "jobs/x/Aoife-Example-CV-Brightwater.docx"
