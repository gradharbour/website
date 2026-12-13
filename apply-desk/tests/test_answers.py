"""Task 16: application answers for the portal forms (answers.md) and the rule that visa data never reaches a CV."""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from applydesk import answers  # noqa: E402

PROFILE = {
    "name": "Riya Test", "phone": "+353 85 000 0000", "city": "Dublin", "visaType": "stamp-1g", "visaExpiry": "2027-06-30",
    "noticePeriod": "2-weeks", "startDate": "2027-01-15", "expectedPay": 42000, "minimumPay": 35000,
    "currentTitle": "Data Assistant", "currentEmployer": "Acme Ltd", "educationLevel": "master", "educationSubject": "Data Analytics",
    "educationSchool": "University College Dublin", "educationYear": 2026,
    "languages": [{"language": "English", "level": "native"}, {"language": "French", "level": "B2"}],
    "relocate": "no", "drivingLicence": "yes", "portfolio": "https://example.com/riya", "diversity": "prefer-not",
    "sponsorship": "no", "authorised": "yes", "workRight": "Stamp 1G until 2027",
}

LABELS = ["Phone", "City or county", "Visa or residence status", "Permission valid until", "Notice period", "Earliest start date",
          "Expected salary (EUR per year)", "Current job title", "Current employer", "Highest education", "Subject",
          "College or university", "Year finished", "Languages and level", "Willing to relocate", "Full driving licence",
          "Portfolio or website", "Diversity questions"]


def test_answers_md_has_every_field_under_its_label(tmp_path):
    path = answers.write_answers(PROFILE, str(tmp_path))
    assert os.path.basename(path) == "answers.md"
    text = open(path, encoding="utf-8").read()
    for label in LABELS:
        assert "**" + label + ":**" in text, label
    for value in ["+353 85 000 0000", "Dublin", "Stamp 1G", "2027-06-30", "2 weeks", "2027-01-15", "42000", "Data Assistant", "Acme Ltd", "Master",
                  "Data Analytics", "University College Dublin", "2026", "English (native)", "French (B2)", "https://example.com/riya"]:
        assert value in text, value
    assert "prefer not to say" in text.lower()


def test_blank_answers_are_marked_not_given(tmp_path):
    text = open(answers.write_answers({"name": "X"}, str(tmp_path)), encoding="utf-8").read()
    assert "**Phone:** (not given)" in text
    assert "Never guess" in text


def test_answer_own_diversity_tells_the_team_to_ask(tmp_path):
    text = open(answers.write_answers({**PROFILE, "diversity": "answer-own"}, str(tmp_path)), encoding="utf-8").read()
    assert "ask the customer" in text.lower()


def test_creates_the_folder_and_overwrites(tmp_path):
    folder = tmp_path / "deep" / "client"
    first = answers.write_answers(PROFILE, str(folder))
    second = answers.write_answers({**PROFILE, "phone": "+353 1 555 0000"}, str(folder))
    assert first == second
    assert "+353 1 555 0000" in open(second, encoding="utf-8").read()
    assert "+353 85 000 0000" not in open(second, encoding="utf-8").read()


def test_visa_never_in_cv_writing_paths():
    # Visa or permission data go to portal answers only: no CV or cover-letter path reads the visa keys or the answers file.
    for name in ["tailor.py", os.path.join("applydesk", "core.py")]:
        source = open(os.path.join(ROOT, name), encoding="utf-8").read()
        assert not re.search(r"visaType|visaExpiry", source), name
        assert "answers" not in source.replace("reusable_answers", ""), name + " must not read answers.md"


def test_answers_are_a_separate_file_not_the_cv_record(tmp_path):
    path = answers.write_answers(PROFILE, str(tmp_path))
    assert os.path.basename(path) not in ("record.md", "base_resume.md")
    assert sorted(os.listdir(tmp_path)) == ["answers.md"]
