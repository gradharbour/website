"""Vendored from job-hunt-cloud/tools/keyword_score.py. Change: only the usage paths (the customer folder's jobs/).
Keyword tools.

  python applydesk/vendor/keyword_score.py extract <customer folder>/jobs/<job_id>/jd.txt [--n 25]    # suggest the JD's top keywords
  python applydesk/vendor/keyword_score.py score <customer folder>/jobs/<job_id>/resume.md "kw1,kw2,..."   # % of keywords present + missing

Extraction is a starting point: edit the list so it holds the JD's real skills and phrases (method/prompts/jd_analysis.md).
Scoring matches applydesk/vendor/md2docx.py (case-insensitive, hyphens = spaces, word-start match).
"""
import re, sys
from collections import Counter

STOP = set("""a an and are as at be by for from has have in into is it its of on or our that the their this to we will with you your
who what when where which while within across able also about over more most must should can may per not all any each other such
using use work working role team teams job company candidate experience years year strong ability skills skill including include
new well based help join day days etc e.g i.e within ireland dublin looking build through how make hiring best oriented
required make great like want need part every world one two three first time make sure take get way people global
who how why than then them they there these those what were been being very much many just also only both own""".split())

PHRASES = [
    "account management", "account executive", "business development", "lead generation", "pipeline", "prospecting",
    "cold calling", "outbound", "inbound", "qualification", "bant", "meddic", "quota", "forecasting", "salesforce",
    "hubspot", "crm", "saas", "b2b", "b2c", "smb", "mid-market", "enterprise", "customer success", "customer experience",
    "customer journeys", "customer journey mapping", "lifecycle", "segmentation", "personalisation", "personalization",
    "marketing automation", "digital marketing", "performance marketing", "paid media", "google ads", "meta ads",
    "amazon ads", "a/b testing", "analytics", "google analytics", "tableau", "excel", "sql", "python", "kpis",
    "stakeholder management", "stakeholders", "requirements gathering", "workshops", "process mapping", "gap analysis",
    "user stories", "presentations", "negotiation", "closing", "upsell", "cross-sell", "retention", "renewals",
    "onboarding", "communication skills", "relationship building", "consultative selling", "solution selling",
    "go-to-market", "gtm", "partnerships", "advertising", "media sales", "campaign", "roi", "data-driven",
    "ai", "generative ai", "automation", "integrations", "apis", "data flows", "consent", "gdpr",
]


def norm(s):
    return s.lower().replace("-", " ")


def extract(text, n=25):
    t = norm(text)
    found = [(p, len(re.findall(r"\b" + re.escape(norm(p)) + r"\b", t))) for p in PHRASES]
    found = [(p, c) for p, c in found if c]
    words = Counter(w for w in re.findall(r"[a-z][a-z+/#.]{2,}", t) if w not in STOP)
    ranked = sorted(found, key=lambda x: -x[1]) + [(w, c) for w, c in words.most_common(80) if c >= 3]
    out, seen = [], set()
    for k, _ in ranked:
        if k not in seen and not any(k in s for s in seen):
            out.append(k); seen.add(k)
        if len(out) == n:
            break
    return out


def score(text, keywords):
    t = norm(text)
    hit = [k for k in keywords if re.search(r"\b" + re.escape(norm(k)), t)]
    return round(100 * len(hit) / max(1, len(keywords))), [k for k in keywords if k not in hit]


def resume_text(md):
    return md.split("## Key Optimizations Summary")[0]


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "extract":
        n = int(sys.argv[sys.argv.index("--n") + 1]) if "--n" in sys.argv else 25
        print(",".join(extract(open(sys.argv[2], encoding="utf-8").read(), n)))
    elif cmd == "score":
        sc, miss = score(resume_text(open(sys.argv[2], encoding="utf-8").read()), [k.strip() for k in sys.argv[3].split(",") if k.strip()])
        print(f"score {sc}%" + (f"  missing: {miss}" if miss else ""))
    else:
        print(__doc__)
