"""Copied from job-hunt-cloud/tools/companies.py (personal KEYWORDS list removed; targets now come from each client profile).
Shared lists: top-tier employers, public ATS board slugs and filters."""
import re


TOP_TIER = [
    "google", "meta", "microsoft", "amazon", "aws", "apple", "salesforce", "linkedin", "tiktok", "bytedance",
    "hubspot", "stripe", "intercom", "fin", "workday", "oracle", "ibm", "intel", "dell", "hp ", "hewlett", "cisco",
    "sap", "accenture", "deloitte", "pwc", "ey", "kpmg", "indeed", "mastercard", "visa", "paypal", "fiserv",
    "global payments", "revolut", "wayflyer", "fenergo", "ryanair", "aer lingus", "crh", "kerry", "glanbia",
    "diageo", "smurfit", "aib", "bank of ireland", "ptsb", "vodafone", "three", "eir", "virgin media", "sky",
    "bord gáis", "electric ireland", "esb", "sse airtricity", "flutter", "paddy power", "pfizer",
    "johnson & johnson", "medtronic", "abbott", "boston scientific", "abbvie", "stryker", "musgrave", "dunnes",
    "tesco", "lidl", "aldi", "primark", "coca-cola", "pepsico", "unilever", "procter", "zendesk", "dropbox",
    "airbnb", "ebay", "doordash", "uber", "workhuman", "qualtrics", "datadog", "mongodb", "okta", "servicenow",
    "adobe", "pinterest", "snap", "etsy", "shopify", "squarespace", "toast", "fidelity", "state street", "citi",
    "j.p. morgan", "jpmorgan", "bny", "northern trust", "fexco", "zurich", "aviva", "allianz", "irish life",
    "siemens", "analog devices", "autodesk", "twilio", "expedia", "booking.com", "verizon", "bt ", "ericsson",
    "yahoo", "x corp", "zoom", "docusign", "gitlab", "vanta", "rippling", "deel", "gong", "notion", "reddit",
    "spotify", "canva", "atlassian", "bentley", "keeper", "cartrawler", "flipdish", "tines", "version 1", "sage",
    "gartner", "dow jones", "bloomberg", "marketstar",
]

# Public ATS boards with Dublin roles (slug -> display name). Unknown/renamed slugs are skipped quietly.
GREENHOUSE = {
    "stripe": "Stripe", "intercom": "Intercom", "datadog": "Datadog", "okta": "Okta", "twilio": "Twilio",
    "cloudflare": "Cloudflare", "mongodb": "MongoDB", "dropbox": "Dropbox", "gitlab": "GitLab", "airbnb": "Airbnb",
    "pinterest": "Pinterest", "toast": "Toast", "samsara": "Samsara", "squarespace": "Squarespace",
    "elastic": "Elastic", "asana": "Asana", "databricks": "Databricks",
    "fivetran": "Fivetran", "pagerduty": "PagerDuty", "zscaler": "Zscaler", "coinbase": "Coinbase",
}
ASHBY = {
    "vanta": "Vanta", "harvey": "Harvey", "notion": "Notion", "ramp": "Ramp", "wayflyer": "Wayflyer",
    "linear": "Linear", "deel": "Deel", "openai": "OpenAI", "cohere": "Cohere",
}
LEVER = {"palantir": "Palantir", "spotify": "Spotify", "mistral": "Mistral AI"}
# Employers' own public careers feeds, checked 16 Dec 2026 to list roles in Ireland (sources.py: robots.txt is checked
# before every read). Workday: "<tenant>.<wdN>/<site>" from the careers address <tenant>.<wdN>.myworkdayjobs.com/<site>.
WORKDAY = {
    "workday.wd5/Workday": "Workday", "mastercard.wd1/CorporateCareers": "Mastercard",
    "salesforce.wd12/External_Career_Site": "Salesforce", "pfizer.wd1/PfizerCareers": "Pfizer",
    "intel.wd1/External": "Intel", "analogdevices.wd1/External": "Analog Devices", "statestreet.wd1/Global": "State Street",
    "accenture.wd103/AccentureCareers": "Accenture", "abbott.wd5/abbottcareers": "Abbott",
    "adobe.wd5/external_experienced": "Adobe", "stryker.wd1/StrykerCareers": "Stryker", "regeneron.wd1/Careers": "Regeneron",
}
WORKABLE = {
    "davy": "Davy", "al-goodbody": "A&L Goodbody", "culligan-water-ireland": "Culligan Ireland", "cpm-ireland": "CPM Ireland",
    "sky-handling-partner": "Sky Handling Partner", "winthrop-technologies": "Winthrop Technologies", "interpath-advisory": "Interpath Advisory",
    "cel-critical-power": "CEL Critical Power", "john-paul-4": "John Paul Construction", "calor-careers": "Calor", "solance": "Solance",
    "civic": "Civic", "treatwell": "Treatwell", "nucleo-consulting": "Nucleo Consulting",
}
PERSONIO = {
    "fmi": "FMI", "output-sports": "Output Sports", "elgin-energy": "Elgin Energy", "screen-ireland": "Screen Ireland",
    "medmark": "MedMark", "orchard-care-group": "Orchard Care Group", "spectrum-life": "Spectrum.Life",
}

IRELAND = re.compile(r"\b(dublin|ireland|irl|cork|galway|limerick|remote\s*[-(,]?\s*(ie|ireland|emea|uk ?& ?i|uki))\b", re.I)
LANGS = ("german", "french", "spanish", "italian", "dutch", "portuguese", "nordic", "swedish", "danish",
         "norwegian", "finnish", "polish", "japanese", "korean", "mandarin", "arabic", "hebrew", "turkish",
         "russian", "czech", "hungarian", "greek", "romanian", "ukrainian", "slovak", "bulgarian", "croatian", "serbian",
         "slovenian", "lithuanian", "latvian", "estonian", "irish")
# Irish is a language a role may need, and a word in "Irish market" or "Irish Life". It counts only with a fluency or
# speaking context, never from a title or company name alone.
IRISH_NEEDED = re.compile(
    r"\b(?:fluent|native|fluency|proficien\w*|business[- ]level|conversational)\s+(?:in\s+)?(?:(?:the\s+)?(?:spoken|written)\s+)?"
    r"(?:\w+\s+(?:and|or|&)\s+)?(?:irish|gaeilge)\b(?!\s+(?:market|life|compan\w+|business\w*|customers?|clients?))"
    r"|\birish[- ]speak(?:ing|ers?)\b(?!\s+(?:market|markets|compan\w+|business\w*))"
    r"|\bspeak(?:s|ing|er)?\s+(?:fluent\s+)?irish\b(?!\s+(?:market|life|compan\w+|business\w*|customers?|clients?))"
    r"|\b(?:irish|gaeilge)\s+(?:language\s+)?(?:fluency|proficiency)\b", re.I)
TOO_SENIOR = re.compile(r"\b(senior|sr\.?|lead|head|director|vp|vice president|principal|staff|chief|manager of|enterprise)\b|^manager\b|\bmanager,", re.I)
REGION = re.compile(r"\b(dach|iberia|benelux|nordics?|cee|central eastern europe|france|french market|germany|german market|italy|spain|portugal|netherlands|poland|turkey|mena|middle east|latam|japan|korea|china|apac|africa)\b", re.I)
WORK_PERMIT = re.compile(r"stamp\s*4|eu citizen|eea citizen|must hold (an )?eu|right to work without sponsorship|security clearance", re.I)


def needs_language(lang: str, title: str, text: str = "") -> bool:
    """True when the role needs this language: it is in the title, or the advert asks for it (fluent, native, speaker,
    required). Irish only with a fluency or speaking context (see IRISH_NEEDED)."""
    t, body = (title or "").lower(), (text or "").lower()
    if lang == "irish":
        return bool(IRISH_NEEDED.search(t) or IRISH_NEEDED.search(body))
    return lang in t or bool(re.search(
        rf"\b(fluent|native|proficien\w*|business[- ]level)\b[^.]{{0,40}}\b{lang}\b|\b{lang}\b[^.]{{0,25}}\b(speaking|speaker|fluent|required)\b", body))


def is_top(company: str) -> bool:
    c = (company or "").lower() + " "
    return any(re.search(r"(^|[^a-z])" + re.escape(t.strip()) + r"([^a-z]|$)", c) for t in TOP_TIER)


def flags(title: str, text: str = "") -> list:
    """Reasons a job may not fit. Empty list = looks fine."""
    t, body, out = title or "", (text or "").lower(), []
    for lang in LANGS:
        if needs_language(lang, t, body):
            out.append(f"needs {lang}")
            break
    if not out and REGION.search(t):
        out.append("region role: check language")
    if TOO_SENIOR.search(t):
        out.append("senior title")
    if WORK_PERMIT.search(body):
        out.append("work-permit rule")
    m = re.search(r"(\d+)\+?\s*(?:-\s*\d+\s*)?years", body)
    if m and int(m.group(1)) >= 5:
        out.append(f"{m.group(1)}+ years")
    return out
