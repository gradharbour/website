"""Find unsupported CV claims using only the confirmed sections of the record."""
import re
import unicodedata

HEADING = re.compile(r"^(#{2,6})\s+(.+)$")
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
# Tools and technologies (audit item 61): a CV may name one only when record.md does. One-word names that are also
# everyday English words (Go, Excel, Spark...) count only when written with the capital, and not as a sentence's first word.
TOOLS = (
    "Kubernetes", "K8s", "Docker", "Terraform", "Ansible", "Jenkins", "GitHub Actions", "GitLab", "CircleCI", "Helm", "AWS",
    "Amazon Web Services", "Azure", "GCP", "Google Cloud", "Snowflake", "Databricks", "BigQuery", "Redshift", "Spark", "Hadoop",
    "Kafka", "Airflow", "dbt", "Tableau", "Power BI", "PowerBI", "Looker", "Qlik", "Excel", "VBA", "Google Sheets", "SQL", "MySQL",
    "PostgreSQL", "Postgres", "MongoDB", "Redis", "Oracle", "SQL Server", "SAP", "NetSuite", "QuickBooks", "Xero", "Sage", "Workday",
    "BambooHR", "Greenhouse", "Lever", "Salesforce", "HubSpot", "Zoho", "Pipedrive", "Outreach", "Salesloft", "Gong", "ZoomInfo",
    "Apollo", "Sales Navigator", "Marketo", "Mailchimp", "Google Analytics", "GA4", "Google Ads", "Meta Ads", "SEMrush", "Ahrefs",
    "Hootsuite", "Canva", "Figma", "Adobe XD", "Photoshop", "Illustrator", "InDesign", "Premiere Pro", "After Effects", "Jira",
    "Confluence", "Asana", "Trello", "Monday.com", "Notion", "Slack", "Zendesk", "Intercom", "Freshdesk", "ServiceNow", "Python",
    "Java", "JavaScript", "TypeScript", "C#", "C++", "Go", "Golang", "Rust", "Ruby", "PHP", "Swift", "Kotlin", "Scala", "R", "MATLAB",
    "React", "Angular", "Vue", "Node.js", "Django", "Flask", "Spring", ".NET", "Next.js", "GraphQL", "Playwright", "Selenium",
    "Cypress", "Jest", "PyTorch", "TensorFlow", "scikit-learn", "Pandas", "NumPy", "Linux", "Git", "Shopify", "WordPress", "Zapier",
    "n8n", "Xamarin", "Unity", "Unreal", "SolidWorks", "AutoCAD", "Revit", "SPSS", "Stata", "SAS", "Alteryx", "UiPath",
)
# Names that are also everyday words: matched with their capital, never as a sentence's first word.
WORDLIKE = {"Go", "R", "Lever", "Outreach", "Apollo", "Greenhouse", "Sage", "Spring", "Swift", "Rust", "Notion", "Slack", "Gong",
            "Spark", "Excel", "Ruby", "Jest", "Flask", "Helm", "React", "Angular", "Looker", "Snowflake", "Unity", "Workday", "Oracle",
            "Git", "Canva", "Pandas", "Vue", "Monday.com", "Scala", "Kotlin"}
# The same tool by another name: either name in record.md proves both.
ALIASES = {"k8s": "kubernetes", "golang": "go", "postgres": "postgresql", "powerbi": "power bi", "amazon web services": "aws",
           "google cloud": "gcp", "ga4": "google analytics", "sales navigator": "linkedin sales navigator"}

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
    """Return sections under the confirmed heading, plus explicitly named project sections. A deeper heading inside one
    (autopilot.py's "### Uploaded CV text": the customer's own CV, audit item 59) stays part of it; the next heading of the
    same level or higher ends it."""
    sections = {}
    section, level = None, 0
    for line in record.splitlines():
        heading = HEADING.match(line)
        if heading:
            if section and len(heading[1]) > level:
                continue
            label = normalize(heading[2])
            section = label if label in {"proof i can use", "projects", "extra items", "additional items"} else None
            level = len(heading[1])
            if section:
                sections.setdefault(section, [])
        elif section and line.strip() and not re.search(r"\b(?:not confirmed|unverified|unconfirmed)\b", line, re.I):
            sections[section].append(line.strip())
    return sections


def _contains(phrase, text):
    return bool(re.search(r"(?<!\w)" + re.escape(normalize(phrase)) + r"(?!\w)", text))


def _tool_pattern(tool):
    edge = r"(?<![\w.+#-])" if tool[0].isalnum() else r"(?<![\w])"
    return edge + re.escape(tool) + r"(?![\w+#]|-(?=\w)|\.\w)"


def _tools(line, raw_evidence, evidence):
    """Tools named in the line that the evidence does not name (in either spelling)."""
    found = []
    for tool in TOOLS:
        wordlike = tool in WORDLIKE
        for match in re.finditer(_tool_pattern(tool), line, 0 if wordlike else re.I):
            before = line[:match.start()].rstrip()
            if wordlike and (not before or before.endswith((".", "!", "?", ":", "-")) and not before.endswith("e.g.")
                             or before.lstrip("-*• ").strip() == ""):
                continue  # a sentence's first word ("Go live", "Excel at"), not a tool
            names = {tool.casefold(), ALIASES.get(tool.casefold(), tool.casefold())}
            names |= {k for k, v in ALIASES.items() if v in names}
            proven = any(re.search(_tool_pattern(n), raw_evidence if wordlike else evidence, 0 if wordlike else re.I)
                         for n in ({tool} | ({n for n in names if n != tool.casefold()} if not wordlike else set())))
            if wordlike and not proven:
                proven = any(re.search(_tool_pattern(n), evidence, re.I) for n in names - {tool.casefold()})
            if not proven and tool not in found:
                found.append(tool)
            break
    return found


def unsupported(cv, record, *, role="", company=""):
    """Detect structured claims and recognizable candidate facts, independent of the advert."""
    sections = confirmed_sections(record)
    raw_evidence = unicodedata.normalize("NFKC", "\n".join(line for lines in sections.values() for line in lines))
    evidence = normalize(raw_evidence)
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
        claims.extend(_tools(line.lstrip("-*• "), raw_evidence, evidence))
        # Preserve evidence boundaries even when consecutive capitalized words are found in a bullet.
        name_text = DATE.sub(" ", line)
        for match in CAPS.finditer(name_text):
            claim = match.group().rstrip(".")
            # A sentence's first word is capitalised by grammar ("Built SQL reports"): only the rest is a name.
            start = name_text[:match.start()].rstrip()
            if " " in claim and (not start.lstrip("-*• ") or start.endswith((".", "!", "?", ":"))):
                claim = claim.split(" ", 1)[1]
                if " " not in claim and not re.fullmatch(r"[A-Z]{2,}[A-Za-z0-9+#]*", claim):
                    continue
            claims.append(claim)
        claims.extend(NAMED_CONTEXT.findall(name_text))
        for claim in claims:
            # Allow the plural of a confirmed technical acronym (API / APIs).
            acronym = re.fullmatch(r"([A-Z]{2,})s", claim)
            if acronym and _contains(acronym[1], evidence):
                continue
            if claim and not _contains(claim, evidence) and claim not in failures:
                failures.append(claim)
    return failures
