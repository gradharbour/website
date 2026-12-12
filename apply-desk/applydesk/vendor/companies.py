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

IRELAND = re.compile(r"\b(dublin|ireland|irl|cork|galway|limerick|remote\s*[-(,]?\s*(ie|ireland|emea|uk ?& ?i|uki))\b", re.I)
LANGS = ("german", "french", "spanish", "italian", "dutch", "portuguese", "nordic", "swedish", "danish",
         "norwegian", "finnish", "polish", "japanese", "korean", "mandarin", "arabic", "hebrew", "turkish",
         "russian", "czech", "hungarian", "greek")
TOO_SENIOR = re.compile(r"\b(senior|sr\.?|lead|head|director|vp|vice president|principal|staff|chief|manager of|enterprise)\b|^manager\b|\bmanager,", re.I)
REGION = re.compile(r"\b(dach|iberia|benelux|nordics?|cee|central eastern europe|france|french market|germany|german market|italy|spain|portugal|netherlands|poland|turkey|mena|middle east|latam|japan|korea|china|apac|africa)\b", re.I)
WORK_PERMIT = re.compile(r"stamp\s*4|eu citizen|eea citizen|must hold (an )?eu|right to work without sponsorship|security clearance", re.I)


def is_top(company: str) -> bool:
    c = (company or "").lower() + " "
    return any(re.search(r"(^|[^a-z])" + re.escape(t.strip()) + r"([^a-z]|$)", c) for t in TOP_TIER)


def flags(title: str, text: str = "") -> list:
    """Reasons a job may not fit. Empty list = looks fine."""
    t, body, out = title or "", (text or "").lower(), []
    for lang in LANGS:
        if lang in t.lower() or re.search(rf"\b(fluent|native|proficien\w*|business[- ]level)\b[^.]{{0,40}}\b{lang}\b|\b{lang}\b[^.]{{0,25}}\b(speaking|speaker|fluent|required)\b", body):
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
