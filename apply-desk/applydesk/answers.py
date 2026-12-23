"""answers.md: what job portals ask besides the CV (phone, visa, notice, pay, education ...), written for the apply-assistant.

The profile is the customer's saved service profile (application_permissions.profile_json). This file is separate from the
CV and cover-letter paths on purpose: visa or permission data is for portal questions only and must never reach a CV or
a cover letter (nothing in tailor.py or core.py reads it).
"""
import os

NOT_GIVEN = "(not given)"
VISA_LABELS = {
    "eu-eea-uk": "EU, EEA or UK citizen", "stamp-4": "Stamp 4", "stamp-1g": "Stamp 1G", "stamp-2": "Stamp 2",
    "critical-skills": "Critical Skills Employment Permit", "general-employment": "General Employment Permit",
    "citizen": "Citizen or permanent resident where I want to work", "other": "Other",
}
NOTICE_LABELS = {
    "immediate": "immediate", "1-week": "1 week", "2-weeks": "2 weeks", "1-month": "1 month", "2-months": "2 months", "3-months": "3 months",
}
EDUCATION_LABELS = {
    "secondary": "Secondary school", "certificate": "Certificate or diploma", "bachelor": "Bachelor's degree", "master": "Master's degree",
    "phd": "PhD", "other": "Other",
}
YES_NO = {"yes": "Yes", "no": "No"}
SPONSORSHIP = {"needs": "Yes", "no": "No"}
HEARD = ("The job advert. Name where the role was found (the employer's careers page or the job board in the job link); "
         "if the form has no such option, choose \"Company website\" or \"Online job board\".")


def _text(value):
    text = "" if value is None else str(value).strip()
    return text or NOT_GIVEN


def _languages(value):
    if not isinstance(value, list):
        return NOT_GIVEN
    parts = ["%s (%s)" % (item.get("language", "").strip(), item.get("level", "").strip())
             for item in value if isinstance(item, dict) and str(item.get("language", "")).strip()]
    return ", ".join(parts) or NOT_GIVEN


def _diversity(value):
    if value == "answer-own":
        return "Answer on their own: ask the customer each time, never answer for them."
    return "Prefer not to say. Choose the prefer-not-to-say option on every diversity question."


def write_answers(profile, folder):
    """Writes folder/answers.md from the profile dict and returns its path."""
    p = profile or {}
    lines = [
        "# Application answers",
        "",
        "Use these for portal questions only. Never guess an answer that is not here; mark the role as needing a person instead.",
        "Visa and permission details stay in portal forms: never write them on a CV or a cover letter.",
        "",
        "**Phone:** " + _text(p.get("phone")),
        "**City or county:** " + _text(p.get("city")),
        "**Visa or residence status:** " + (VISA_LABELS.get(p.get("visaType")) or _text(p.get("visaType"))),
        "**Permission valid until:** " + _text(p.get("visaExpiry")),
        "**Right to work in Ireland:** " + (YES_NO.get(p.get("authorised")) or NOT_GIVEN),
        "**Needs visa sponsorship now or in the future:** " + (SPONSORSHIP.get(p.get("sponsorship")) or NOT_GIVEN),
        "**Notice period:** " + (NOTICE_LABELS.get(p.get("noticePeriod")) or _text(p.get("noticePeriod"))),
        "**Earliest start date:** " + _text(p.get("startDate")),
        "**Expected salary (EUR per year):** " + _text(p.get("expectedPay")),
        "**Minimum salary (EUR per year):** " + _text(p.get("minimumPay")),
        "**Current job title:** " + _text(p.get("currentTitle")),
        "**Current employer:** " + _text(p.get("currentEmployer")),
        "**Highest education:** " + (EDUCATION_LABELS.get(p.get("educationLevel")) or _text(p.get("educationLevel"))),
        "**Subject:** " + _text(p.get("educationSubject")),
        "**College or university:** " + _text(p.get("educationSchool")),
        "**Year finished:** " + _text(p.get("educationYear")),
        "**Languages and level:** " + _languages(p.get("languages")),
        "**Willing to relocate:** " + (YES_NO.get(p.get("relocate")) or NOT_GIVEN),
        "**Full driving licence:** " + (YES_NO.get(p.get("drivingLicence")) or NOT_GIVEN),
        "**Portfolio or website:** " + _text(p.get("portfolio")),
        "**Diversity questions:** " + _diversity(p.get("diversity")),
        "**How did you hear about this job:** " + HEARD,
        "",
        "## The customer's own saved answers",
        "In their own words, from their form. Use them as they are, or ask the team when a question needs more.",
        "",
        _text(p.get("answers")),
        "",
    ]
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "answers.md")
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("\n".join(lines))
    return path
