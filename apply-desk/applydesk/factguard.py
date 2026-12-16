"""Find unsupported CV claims using only the confirmed sections of the record."""
import re
import unicodedata

HEADING = re.compile(r"^#{2,6}\s+(.+)$")
QUANTITY = re.compile(
    r"(?<!\w)(?:[€£$]\s*)?\d+(?:[.,]\d+)*(?:\s*%|\+|\s+(?:years?|months?|weeks?|days?))?(?!\w)",
    re.I,
)
DATE = re.compile(
    r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}\b"
    r"|\b\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?\b",
    re.I,
)
CREDENTIAL = re.compile(
    r"\b(?:BSc|BA|BEng|MSc|MA|MEng|MBA|PhD|ISTQB|PMP|CPA|CFA|ACCA|AWS Certified)\b"
    r"|\b(?:Bachelor|Master|Doctorate)(?: of| in) [A-Za-z][A-Za-z &-]+"
)
CAPS = re.compile(r"\b[A-Z][A-Za-z0-9+#.]+(?:\s+[A-Z][A-Za-z0-9+#.]+)+\b|\b[A-Z]{2,}[A-Za-z0-9+#]*\b")
NAMED_CONTEXT = re.compile(r"\b(?:at|for|with|from|by)\s+([A-Z][\w+#-]*(?:\s+[A-Z][\w+#-]*)*)")
NUMBER_WORDS = re.compile(r"\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:"
                          r"percent|years?|months?|weeks?|days?)\b", re.I)
SECTIONS = {"summary", "key skills", "skills", "experience", "professional experience", "education",
            "projects", "selected projects", "extra items", "additional items", "certifications"}


def normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold().replace("–", "-").replace("—", "-")
    months = {"january": "jan", "february": "feb", "march": "mar", "april": "apr",
              "june": "jun", "july": "jul", "august": "aug", "september": "sep", "sept": "sep",
              "october": "oct", "november": "nov", "december": "dec"}
    text = re.sub(r"\b(" + "|".join(months) + r")(?=\s+\d{4}\b)", lambda match: months[match[0]], text)
    return " ".join(text.split())


def confirmed_sections(record):
    """Return sections under the confirmed heading, plus explicitly named project sections."""
    sections = {}
    section = None
    for line in record.splitlines():
        heading = HEADING.match(line)
        if heading:
            label = normalize(heading[1])
            section = label if label in {"proof i can use", "projects", "extra items", "additional items"} else None
            if section:
                sections.setdefault(section, [])
        elif section and line.strip() and not re.search(r"\b(?:not confirmed|unverified|unconfirmed)\b", line, re.I):
            sections[section].append(line.strip())
    return sections


def _contains(phrase, text):
    return bool(re.search(r"(?<!\w)" + re.escape(normalize(phrase)) + r"(?!\w)", text))


def unsupported(cv, record, *, role="", company=""):
    """Detect structured claims and recognizable candidate facts, independent of the advert."""
    sections = confirmed_sections(record)
    evidence = normalize("\n".join(line for lines in sections.values() for line in lines))
    if not evidence:
        return ["record.md contains no confirmed facts"]
    failures = []
    section = ""
    for line in cv.splitlines():
        line = line.strip().replace("**", "")
        if line.startswith("# "):
            continue
        if line.startswith("## "):
            section = normalize(line[3:])
            if section == "key optimizations summary":
                break
            if section in SECTIONS:
                continue
        claims = [*DATE.findall(line), *CREDENTIAL.findall(line), *NUMBER_WORDS.findall(line)]
        claims.extend(match.group() for match in QUANTITY.finditer(DATE.sub("", line)))
        if section == "summary":
            # The target can appear as a label. It cannot validate an employer or title elsewhere.
            if company and re.search(r"\b(?:worked|employed|served|interned)\b[^.\n]*\b"
                                     + re.escape(company) + r"\b", line, re.I):
                if not _contains(company, evidence) and company not in failures:
                    failures.append(company)
            for target in sorted((role, company), key=len, reverse=True):
                if target:
                    line = re.sub(r"(?<!\w)" + re.escape(target) + r"(?!\w)", "", line, flags=re.I)
            claims = [claim for claim in claims if _contains(claim, normalize(line))]
        title_line = line.lstrip("- ")
        if "|" in line:
            claims.extend(part.strip() for part in title_line.split("|")[:2] if part.strip())
        elif section in {"projects", "selected projects", "extra items", "additional items"}:
            claims.append(title_line.split(":", 1)[0].strip())
        # Preserve evidence boundaries even when consecutive capitalized words are found in a bullet.
        name_text = DATE.sub(" ", line)
        claims.extend(match.group().rstrip(".") for match in CAPS.finditer(name_text))
        claims.extend(NAMED_CONTEXT.findall(name_text))
        for claim in claims:
            # Allow the plural of a confirmed technical acronym (API / APIs).
            acronym = re.fullmatch(r"([A-Z]{2,})s", claim)
            if acronym and _contains(acronym[1], evidence):
                continue
            if claim and not _contains(claim, evidence) and claim not in failures:
                failures.append(claim)
    return failures
