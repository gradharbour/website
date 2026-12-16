"""Limit the data that the tailoring workflow hands to the writer."""
import re

EMAIL = re.compile(r"\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b", re.I)
LINK = re.compile(r"(?:[\w-]+://|www\.)[^\s<>]+|\b(?:[\w-]+\.)+[a-z]{2,}/[^\s<>]+", re.I)
PHONE = re.compile(r"(?<!\w)(?:\+\d[\d ().-]{7,}\d|(?:\(?0\d{1,3}\)?[ .-]?)\d[\d .-]{6,}\d)(?!\w)")
SENSITIVE = re.compile(
    r"\b(?:e-?mail|phone|mobile|address|date of birth|born|DOB|visa|nationality|citizenship|"
    r"work permit|right to work|immigration|sponsorship|eircode|postcode|passport)\b",
    re.I,
)
POSTCODE = re.compile(r"\b(?:[AC-FHKNPRTV-Y]\d{2}|D6W)\s?[0-9AC-FHKNPRTV-Y]{4}\b", re.I)
CONTACT_FIELD = re.compile(r"^\W*(?:address|street|phone|mobile|contact|email|website|date of birth)\b", re.I)


STREET = re.compile(r"\b\d{1,5}[A-Z]?\s+(?:[\w'-]+\s+){1,5}(?:street|road|avenue|lane|drive|court|terrace|close|place)\b", re.I)


def clean(text, profile=None):
    """Keep content lines, strip known private values and drop sensitive lines."""
    private = profile or {}
    fields = ("name", "email", "phone", "address", "linkedin", "website", "date_of_birth",
              "dob", "nationality", "permission_type", "permission_end", "address_line_1", "address_line_2")
    values = sorted({str(private[key]).strip() for key in fields if private.get(key)}, key=len, reverse=True)
    lines = []
    for line in text.splitlines():
        if SENSITIVE.search(line) or CONTACT_FIELD.search(line) or POSTCODE.search(line):
            continue
        for value in values:
            line = re.sub(r"(?<!\w)" + re.escape(value) + r"(?!\w)", "", line, flags=re.I)
        lines.append(STREET.sub("", PHONE.sub("", LINK.sub("", EMAIL.sub("", line)))))
    return "\n".join(lines)


ADVERT_SENSITIVE = re.compile(
    r"\b(?:date of birth|DOB|visa|nationality|citizenship|work permit|right to work|immigration|sponsorship|passport)\b", re.I)


def clean_advert(text, profile=None):
    """The job advert for the writer: work lines stay even when they mention phone calls or email campaigns (audit item 63).
    Contact values (emails, phone numbers, links) are removed, and so are visa/right-to-work lines and the advert's
    benefits, equal-opportunity and privacy text."""
    from applydesk.vendor import ats_hound
    private = profile or {}
    values = sorted({str(private[key]).strip() for key in ("name", "email", "phone", "linkedin", "website") if private.get(key)},
                    key=len, reverse=True)
    lines = []
    for line in ats_hound.clean_advert(text).splitlines():
        line = " ".join(part for part in ats_hound.SENTENCE.split(line) if not ADVERT_SENSITIVE.search(part))
        for value in values:
            line = re.sub(r"(?<!\w)" + re.escape(value) + r"(?!\w)", "", line, flags=re.I)
        lines.append(PHONE.sub("", LINK.sub("", EMAIL.sub("", line))))
    return "\n".join(lines)
