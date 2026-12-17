"""The customer detail pool: one checked set of facts per customer (17 Dec 2026, modelled on the founder's own job-hunt
project pool: name, when, source, summary, use_for, link, order).

The platform keeps the pool (customer_pool_items, migration 0045). Each item has a kind, its data, where it came from
(source + evidence) and a status: confirmed, unconfirmed or rejected, with who checked it and when. Imports from the
customer's CV, their onboarding form or an old record.md always arrive unconfirmed; only the team confirms.

  load / record_file   read pool.json from a client folder; render the confirmed facts as the record every CV check reads
  pick_for_job         the deterministic picker: 2-3 projects, the skills and the bullets for one advert, each with a reason
  number_flags         numbers in a CV or letter that the confirmed pool does not hold (red flags)
  from_record          an old record.md as unconfirmed pool items (migration)
  from_cv_text         the customer's CV text as unconfirmed pool items (import)

No LLM anywhere: the same pool and advert always give the same picks.
"""
import json
import os
import re

from .core import url_key
from .factguard import DATE
from .vendor import ats_hound

KINDS = ("identity", "role", "bullet", "project", "skill", "credential", "answer", "preference")
STATUSES = ("confirmed", "unconfirmed", "rejected")
SOURCES = ("cv", "onboarding", "record", "staff")
LEVELS = ("basic", "working", "strong", "expert")
LEVEL_RANK = {level: i for i, level in enumerate(LEVELS)}
IDENTITY_FIELDS = ("name", "location", "rightToWork", "language", "link")
CREDENTIAL_TYPES = ("education", "certification", "award")
PREFERENCE_FIELDS = ("role", "place", "salaryFloor", "noGoEmployer", "minAts")
# Kinds that are forms-only: they never reach a CV, a cover letter or the record the CV checks read.
FORMS_ONLY = ("answer", "preference")
MAX_PROJECTS, MIN_PROJECTS, MAX_SKILLS, BULLETS_PER_ROLE = 3, 2, 12, 4

# Role families, in the order they are tried (the role title first, then the advert). Tags in a project's useFor use these
# names; any other tag (an industry, a word) is matched against the advert.
FAMILIES = [
    ("people", r"\b(?:hr|human resources|people (?:partner|operations|ops|team)|talent|recruit\w*)\b"),
    ("customer", r"\b(?:customer success|customer support|customer service|customer experience|client services|"
                 r"support (?:engineer|specialist|agent|representative)|cx)\b"),
    ("sales", r"\b(?:sales|account executive|business development|bdr|sdr|account manager|revenue|commercial|partnerships?)\b"),
    ("marketing", r"\b(?:marketing|growth|brand|content|seo|communications|demand gen\w*|social media|copywrit\w*)\b"),
    ("finance", r"\b(?:finance|financial analyst|accounting|accountant|payroll|controller|audit\w*|tax|treasury)\b"),
    ("data", r"\b(?:data|analytics|analyst|machine learning|scientist|bi|dashboards?)\b"),
    ("design", r"\b(?:design\w*|ux|ui)\b"),
    ("product", r"\b(?:product manager|product owner|product)\b"),
    ("engineering", r"\b(?:engineer\w*|developer|software|devops|sre|platform|architect|qa|test\w*|programmer)\b"),
    ("legal", r"\b(?:legal|counsel|compliance|solicitor|lawyer)\b"),
    ("operations", r"\b(?:operations|supply chain|logistics|project manager|programme manager|program manager|office manager)\b"),
]
INDUSTRIES = [
    ("fintech", r"\bfintech\b|\bpayments?\b|\bbanking\b|financial services"),
    ("saas", r"\bsaas\b|software as a service|b2b software"),
    ("healthcare", r"health ?care|\bhospital|\bclinical\b|\bpatients?\b|pharma\w*|medical"),
    ("retail", r"\bretail\b|e-?commerce|consumer goods|\bfmcg\b"),
    ("advertising", r"advertis\w*|ad ?tech|media buying|programmatic"),
    ("energy", r"\benergy\b|utilit(?:y|ies)|renewable"),
    ("education", r"\beducation\b|edtech|universit(?:y|ies)|\bschools?\b"),
    ("public-sector", r"public sector|government|civil service"),
    ("hospitality", r"hospitality|\bhotels?\b|restaurants?|\btravel\b"),
    ("telecoms", r"telecom\w*|mobile network"),
    ("gaming", r"\bgaming\b|video games?"),
]
STOP = set("""a an and are as at be by for from has have in into is it its of on or our that the their this to we will with you
your who what when where which while within across able also about over more most must should can may per not all any each
other such using use used work working role team teams job company years year strong ability skills skill including include new
well help join day days looking build through how make plus based required experience""".split())
WORD = re.compile(r"[a-z][a-z0-9+#]*")


def _text(value, limit):
    return isinstance(value, str) and 0 < len(value.strip()) <= limit


def _opt(value, limit):
    return value is None or (isinstance(value, str) and len(value) <= limit)


def _list(value, size, limit):
    return isinstance(value, list) and len(value) <= size and all(_text(v, limit) for v in value)


def check_item(it):
    """Problems with one pool item, as plain sentences (empty when it is fine). The platform runs the same rules."""
    if not isinstance(it, dict):
        return ["an item must be an object"]
    kind, data, out = it.get("kind"), it.get("data"), []
    if kind not in KINDS:
        return ["unknown kind: choose one of " + ", ".join(KINDS)]
    if it.get("status") not in STATUSES:
        out.append("status must be confirmed, unconfirmed or rejected")
    elif it["status"] != "unconfirmed" and not (it.get("reviewedBy") and it.get("reviewedAt")):
        out.append("a confirmed or rejected item says who reviewed it and when")
    if it.get("source") not in SOURCES:
        out.append("source must be one of " + ", ".join(SOURCES))
    if not isinstance(data, dict):
        return out + ["data must be an object"]
    if kind == "identity":
        if data.get("field") not in IDENTITY_FIELDS:
            out.append("identity field must be one of " + ", ".join(IDENTITY_FIELDS))
        if not _text(data.get("value"), 300):
            out.append("identity value is missing")
    elif kind == "role":
        if not _text(data.get("title"), 160):
            out.append("a role needs a title")
        if not _text(data.get("employer"), 160):
            out.append("a role needs an employer")
        if not all(_opt(data.get(k), 120) for k in ("location", "start", "end")):
            out.append("role location and dates are short text")
    elif kind == "bullet":
        if not it.get("parentId"):
            out.append("a bullet needs its role (parentId)")
        if not _text(data.get("text"), 400):
            out.append("a bullet needs its text")
        if not _opt(data.get("metric"), 120):
            out.append("a bullet metric is short text")
    elif kind == "project":
        if not _text(data.get("name"), 160):
            out.append("a project needs a name")
        if not all(_opt(data.get(k), n) for k, n in (("when", 40), ("role", 120), ("summary", 600), ("link", 300))):
            out.append("project when, role, summary and link are short text")
        for key, size, limit in (("skills", 20, 80), ("metrics", 10, 160), ("useFor", 12, 40)):
            if data.get(key) is not None and not _list(data.get(key), size, limit):
                out.append(f"project {key} must be a list of up to {size} short texts")
        if data.get("link") and not re.match(r"^https?://", data["link"]):
            out.append("a project link starts with https://")
    elif kind == "skill":
        if not _text(data.get("name"), 80):
            out.append("a skill needs a name")
        level = data.get("level") or ""
        if level not in LEVELS + ("",) or (it.get("status") == "confirmed" and not level):
            out.append("skill level must be one of " + ", ".join(LEVELS) + " (set before confirming)")
        if not _opt(data.get("evidenceId"), 200) or not isinstance(data.get("soft", False), bool):
            out.append("skill evidenceId is an item id and soft is true or false")
    elif kind == "credential":
        if data.get("type") not in CREDENTIAL_TYPES:
            out.append("credential type must be one of " + ", ".join(CREDENTIAL_TYPES))
        if not _text(data.get("name"), 200):
            out.append("a credential needs a name")
    elif kind == "answer":
        if not (isinstance(data.get("key"), str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", data["key"])):
            out.append("an answer key is 1-40 lower-case letters, digits or dashes")
        if not _text(data.get("answer"), 1000):
            out.append("an answer needs its text")
    elif kind == "preference":
        field, value = data.get("field"), data.get("value")
        if field not in PREFERENCE_FIELDS:
            out.append("preference field must be one of " + ", ".join(PREFERENCE_FIELDS))
        elif not _text(value, 200):
            out.append("a preference needs a value")
        elif field == "minAts" and not (value.strip().isdigit() and 60 <= int(value) <= 100):
            out.append("minAts must be a whole number from 60 to 100")
        elif field == "salaryFloor" and not value.strip().isdigit():
            out.append("salaryFloor is a whole number of euro a year")
    return out


# ---------- reading ----------
def load(cdir):
    """pool.json in a client folder (written by autopilot.py prepare or pool.py pull), or None."""
    path = os.path.join(cdir, "pool.json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, dict) and isinstance(data.get("items"), list) else None


def confirmed(pl, kind=None):
    items = [i for i in (pl or {}).get("items") or [] if isinstance(i, dict) and i.get("status") == "confirmed"]
    return sorted((i for i in items if kind is None or i.get("kind") == kind), key=lambda i: (i.get("order") or 0, _label(i)))


def usable(pl):
    """The pool replaces record.md once it holds at least one confirmed work fact. Until then the old record path runs."""
    return any(i.get("kind") in ("role", "project", "skill", "credential") for i in confirmed(pl))


def _label(it):
    d = it.get("data") or {}
    return str(d.get("name") or d.get("title") or d.get("text") or d.get("value") or d.get("key") or "")


def _name(pl):
    return next((i["data"]["value"] for i in confirmed(pl, "identity") if i["data"].get("field") == "name"), "")


def _roles(pl):
    roles = confirmed(pl, "role")
    bullets = confirmed(pl, "bullet")
    ids = {r["id"] for r in roles}
    return roles, [b for b in bullets if b.get("parentId") in ids]


# ---------- the record every CV check reads ----------
def _role_line(role, bullets):
    d = role["data"]
    dates = " - ".join(x for x in (d.get("start"), d.get("end")) if x)
    head = " | ".join(x for x in (d["title"], d["employer"], d.get("location"), dates) if x)
    facts = "; ".join(b["data"]["text"].rstrip(".") for b in bullets)
    return "- " + head + (": " + facts + "." if facts else "")


def _project_line(p):
    d = p["data"]
    meta = ", ".join(x for x in (d.get("when"), d.get("role")) if x)
    out = "- " + d["name"] + (f" ({meta})" if meta else "") + ": " + (d.get("summary") or "").rstrip(".")
    if d.get("skills"):
        out += ". Skills: " + ", ".join(d["skills"])
    if d.get("metrics"):
        out += ". Results: " + "; ".join(d["metrics"])
    return out + "."


def _unconfirmed_line(it):
    d, kind = it.get("data") or {}, it.get("kind")
    if kind == "role":
        return _role_line(it, [])
    if kind == "project":
        return _project_line(it)
    if kind == "credential":
        return "- %s: %s" % (d.get("type", "").title(), d.get("name", ""))
    if kind == "identity":
        return "- %s: %s" % (d.get("field"), d.get("value"))
    return "- %s: %s" % (kind.title(), _label(it))


def to_record(pl, name=""):
    """The pool as record.md: confirmed facts under "Proof I can use" (projects in a sub-section, so factguard and
    resume_audit both read them), unconfirmed ones under "NOT confirmed", rejected ones nowhere. Right to work, form
    answers and preferences are forms-only and never appear."""
    roles, bullets = _roles(pl)
    by_role = {r["id"]: [b for b in bullets if b["parentId"] == r["id"]] for r in roles}
    proof = ["Titles: " + ", ".join("%s (%s)" % (r["data"]["title"], r["data"]["employer"]) for r in roles)]
    proof += [_role_line(r, by_role[r["id"]]) for r in roles]
    for cred in confirmed(pl, "credential"):
        d = cred["data"]
        proof.append("- %s: %s" % (d["type"].title(), " | ".join(x for x in (d["name"], d.get("issuer"), d.get("year")) if x)))
    skills = confirmed(pl, "skill")
    if skills:
        proof.append("- Skills: " + ", ".join(s["data"]["name"] for s in skills))
    langs = [i["data"] for i in confirmed(pl, "identity") if i["data"].get("field") == "language"]
    if langs:
        proof.append("- Languages: " + ", ".join(d["value"] + (f" ({d['level']})" if d.get("level") else "") for d in langs))
    projects = confirmed(pl, "project")
    if projects:
        proof += ["", "### Projects"] + [_project_line(p) for p in projects]
    pending = [i for i in (pl or {}).get("items") or [] if i.get("status") == "unconfirmed" and i.get("kind") not in FORMS_ONLY
               and not (i.get("kind") == "identity" and (i.get("data") or {}).get("field") in ("rightToWork", "name", "location", "link"))]
    counts = (len(confirmed(pl)), len(pending))
    return "\n".join([
        "# Official record: %s" % (name or _name(pl) or "the customer"),
        "Built from the customer's detail pool: confirmed items only. Every CV and cover letter fact must be here.", "",
        "## Proof I can use", *proof, "",
        "## NOT confirmed (do not use until the team confirms)",
        *([_unconfirmed_line(i) for i in pending] or ["- (nothing waiting)"]), "",
        "## Source log", "- the platform's detail pool: %d confirmed, %d waiting for the team" % counts, ""])


def record_file(cdir, name=""):
    """The record the CV checks read: pool_record.md, rebuilt from pool.json, once the pool has confirmed work facts;
    record.md otherwise (the old path, kept until every customer's pool is checked)."""
    pl = load(cdir)
    if not usable(pl):
        return os.path.join(cdir, "record.md")
    path = os.path.join(cdir, "pool_record.md")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(to_record(pl, name))
    return path


def record_text(cdir, name=""):
    path = record_file(cdir, name)
    return open(path, encoding="utf-8").read() if os.path.exists(path) else ""


def min_ats(pl):
    """A confirmed minAts preference (60-100) raises the customer's ATS floor; 0 when there is none."""
    for it in confirmed(pl, "preference"):
        d = it["data"]
        if d.get("field") == "minAts" and str(d.get("value", "")).strip().isdigit() and 60 <= int(d["value"]) <= 100:
            return int(d["value"])
    return 0


# ---------- the picker ----------
def _norm(text):
    return ats_hound.norm(text or "")


def _words(text):
    return {w for w in WORD.findall((text or "").casefold()) if len(w) > 2 and w not in STOP}


def _has(term, text_norm):
    return bool(term) and ats_hound.count(_norm(term), text_norm) > 0


def family_of(role, jd):
    for name, pattern in FAMILIES:
        if re.search(pattern, role or "", re.I):
            return name
    counts = [(len(re.findall(pattern, jd or "", re.I)), -i, name) for i, (name, pattern) in enumerate(FAMILIES)]
    best = max(counts)
    return best[2] if best[0] else ""


def industries_of(jd):
    return [name for name, pattern in INDUSTRIES if re.search(pattern, jd or "", re.I)]


def _tag(tag):
    return re.sub(r"[\s_]+", "-", str(tag).strip().casefold())


def _project_score(p, ctx):
    d = p["data"]
    skills = [s for s in d.get("skills") or [] if _has(s, ctx["jd"]) or _norm(s) in ctx["terms"]]
    fam, ind, named = [], [], []
    for tag in d.get("useFor") or []:
        t = _tag(tag)
        if t == ctx["family"]:
            fam.append(t)
        elif t in ctx["industries"]:
            ind.append(t)
        elif _has(tag, ctx["jd"]):
            named.append(tag)
    words = sorted(_words(" ".join([d.get("name", ""), d.get("summary") or "", *(d.get("metrics") or [])])) & ctx["words"])
    score = 3 * len(skills) + 5 * len(fam) + 3 * len(ind) + 2 * len(named) + min(6, len(words))
    if score and d.get("metrics"):
        score += 1
    bits = []
    if fam:
        bits.append("fits the %s role family" % fam[0])
    if ind:
        bits.append("industry: " + ", ".join(ind))
    if skills:
        bits.append("skills in the advert: " + ", ".join(skills))
    if named:
        bits.append("named in the advert: " + ", ".join(named))
    if words:
        bits.append("advert words: " + ", ".join(words[:4]))
    if score and d.get("metrics"):
        bits.append("has a proven number")
    return score, "; ".join(bits)


def _bullet_score(b, ctx):
    text = b["data"]["text"]
    terms = sorted(t for t in ctx["terms"] if _has(t, _norm(text)))
    words = sorted(_words(text) & ctx["words"])
    metric = (b["data"].get("metric") or "").strip()
    score = 2 * len(terms) + min(5, len(words)) + (2 if metric else 0)
    bits = (["advert words: " + ", ".join(words[:4])] if words else []) + (["proven number: " + metric] if metric else [])
    return score, "; ".join(bits) or "kept for the role (no direct advert overlap)"


def pick_for_job(pl, jd, role="", job_url="", override=None):
    """Pick for one advert: 2-3 projects, the skills and each confirmed role's best bullets, every pick with a one-line
    reason. Only confirmed items. A staff choice for this job (pool['overrides'][url_key(job_url)], or `override`) wins.
    Scores: project skill named in the advert 3, project useFor = the role family 5, = an industry in the advert 3, another
    useFor tag named in the advert 2, shared advert words 1 each (up to 6), a proven number 1. Ties: pool order, then name."""
    jd_norm = _norm(jd)
    skills_all = confirmed(pl, "skill")
    terms = {_norm(t) for t in ats_hound.D["tech"] + ats_hound.D["abilities"] if ats_hound.count(t, jd_norm)}
    terms |= {_norm(s["data"]["name"]) for s in skills_all if _has(s["data"]["name"], jd_norm)}
    ctx = {"jd": jd_norm, "terms": terms, "words": _words(jd) | _words(role), "family": family_of(role, jd),
           "industries": industries_of(jd)}
    projects = confirmed(pl, "project")
    scored = sorted(((*_project_score(p, ctx), p) for p in projects),
                    key=lambda x: (-x[0], x[2].get("order") or 0, x[2]["data"]["name"].casefold()))
    picked = [{"id": p["id"], "name": p["data"]["name"], "score": s, "reason": r} for s, r, p in scored if s > 0][:MAX_PROJECTS]
    for s, r, p in scored:
        if len(picked) >= min(MIN_PROJECTS, len(projects)):
            break
        if p["id"] not in {x["id"] for x in picked}:
            picked.append({"id": p["id"], "name": p["data"]["name"], "score": s,
                           "reason": "closest by the pool order (little overlap with the advert)" + ("; " + r if r else "")})
    chosen = override or ((pl or {}).get("overrides") or {}).get(url_key(job_url)) if (override or job_url) else None
    by_id = {p["id"]: (s, r, p) for s, r, p in scored}
    use_override = False
    if isinstance(chosen, dict):
        team = [by_id[i] for i in dict.fromkeys(chosen.get("projects") or []) if i in by_id][:MAX_PROJECTS]
        if team:
            who = chosen.get("by") or "a team member"
            picked = [{"id": p["id"], "name": p["data"]["name"], "score": s,
                       "reason": "chosen by the team (%s)" % who + ("; " + r if r else "")} for s, r, p in team]
            use_override = True
    picked_ids = {p["id"] for p in picked}

    in_ad = [s for s in skills_all if _has(s["data"]["name"], jd_norm)]
    in_ad.sort(key=lambda s: (-LEVEL_RANK.get(s["data"].get("level"), -1), bool(s["data"].get("soft")), s["data"]["name"].casefold()))
    skills = [{"id": s["id"], "name": s["data"]["name"], "level": s["data"].get("level") or "",
               "reason": "named in the advert (%s)" % (s["data"].get("level") or "level not set")} for s in in_ad]
    for s in skills_all:
        d = s["data"]
        if len(skills) >= MAX_SKILLS:
            break
        if s in in_ad or d.get("soft"):
            continue  # a soft skill only when the advert asks for it
        if d.get("evidenceId") in picked_ids:
            name = next(p["name"] for p in picked if p["id"] == d["evidenceId"])
            skills.append({"id": s["id"], "name": d["name"], "level": d.get("level") or "", "reason": "used in the picked project " + name})
    skills = skills[:MAX_SKILLS]

    roles, bullets = _roles(pl)
    out_bullets = []
    for r in roles:
        mine = sorted(((*_bullet_score(b, ctx), b) for b in bullets if b["parentId"] == r["id"]),
                      key=lambda x: (-x[0], x[2].get("order") or 0))
        out_bullets += [{"id": b["id"], "roleId": r["id"], "text": b["data"]["text"], "score": s, "reason": why}
                        for s, why, b in mine[:BULLETS_PER_ROLE]]
    reasons = []
    if not confirmed(pl):
        reasons.append("the pool has no confirmed items yet: the team confirms the customer's facts first")
    reasons.append("role family: " + (ctx["family"] or "not clear from the role"))
    if ctx["industries"]:
        reasons.append("industries in the advert: " + ", ".join(ctx["industries"]))
    reasons.append("%d confirmed projects, %d picked%s" % (len(projects), len(picked), " (the team's choice)" if use_override else ""))
    return {"family": ctx["family"], "industries": ctx["industries"], "projects": picked, "skills": skills,
            "roles": [{"id": r["id"], "title": r["data"]["title"], "employer": r["data"]["employer"]} for r in roles],
            "bullets": out_bullets, "reasons": reasons, "override": use_override}


# ---------- numbers ----------
NUMBER = re.compile(r"(?<![\w.,€£$])([€£$]?)(\d[\d,]*(?:\.\d+)?)(%|bn|k|m|x)?\+?(?![\w])", re.I)
SKIP = re.compile(r"[\w.+-]+@[\w.-]+|https?://\S+|\+?\d[\d ()-]{8,}\d|\b\d+\+?\s*(?:years?|yrs?|months?|weeks?|days?|pages?)\b"
                  r"|\b(?:19|20)\d{2}\b", re.I)


def _numbers(text):
    clean = SKIP.sub(" ", DATE.sub(" ", text or ""))
    out = []
    for cur, num, unit in NUMBER.findall(clean):
        n = (cur + num.replace(",", "") + (unit or "").lower())
        if re.fullmatch(r"[1-9]", n) or re.fullmatch(r"0", n):
            continue
        out.append(n)
    return out


def _item_text(it):
    d = it.get("data") or {}
    return " ".join(str(v) if not isinstance(v, list) else " ".join(map(str, v)) for k, v in d.items() if k != "link")


def number_flags(text, pl):
    """Red flags for numbers in a CV or letter the confirmed pool does not hold (in the text's order, once each). A
    number that sits only in an unconfirmed item says so."""
    body = (text or "").split("## Key Optimizations Summary")[0]
    items = (pl or {}).get("items") or []
    proven = {n for it in confirmed(pl) if it.get("kind") not in FORMS_ONLY for n in _numbers(_item_text(it))}
    waiting = {n for it in items if it.get("status") == "unconfirmed" for n in _numbers(_item_text(it))}
    flags = []
    for n in dict.fromkeys(_numbers(body)):
        if n in proven:
            continue
        flags.append(("number marked not confirmed in the pool: " if n in waiting else "number not in the pool: ") + n)
    return flags


# ---------- imports (always unconfirmed) ----------
MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
POINT = rf"(?:{MONTH}\s+\d{{4}}|\d{{1,2}}/\d{{4}}|\d{{4}})"
RANGE = re.compile(rf"({POINT})\s*(?:-|–|—|to)\s*({POINT}|present|current|now|today)", re.I)
METRIC = re.compile(r"(?<![\w])[€£$]?\d[\d,]*(?:\.\d+)?(?:%|k|m|bn|x)?\+?(?![\w])", re.I)
CONTACT = re.compile(r"@|https?://|www\.|\+?\d[\d ()-]{8,}\d|linkedin\.com", re.I)
HEADINGS = {
    "experience": ("experience", "work experience", "professional experience", "employment", "employment history",
                   "work history", "career history", "relevant experience"),
    "projects": ("projects", "selected projects", "key projects", "personal projects", "academic projects"),
    "skills": ("skills", "key skills", "core skills", "technical skills", "skills and tools", "tools"),
    "education": ("education", "education and training", "qualifications", "academic background"),
    "certification": ("certifications", "certificates", "certification", "licences and certifications", "training"),
    "award": ("awards", "achievements", "honours", "honors", "awards and achievements"),
    "ignore": ("summary", "profile", "professional summary", "about me", "personal statement", "interests", "hobbies",
               "references", "contact", "languages"),
}
BULLET = re.compile(r"^\s*(?:[-*•–·▪]|\d+[.)])\s+")


def _heading(line):
    key = re.sub(r"[^a-z ]+", "", line.casefold()).strip()
    for name, words in HEADINGS.items():
        if key in words:
            return name
    return None


def _new(kind, data, n, source, parent=None, evidence=""):
    return {"id": "%s-%s%d" % (source, kind[0], n), "kind": kind, "status": "unconfirmed", "source": source,
            "evidence": evidence[:1000], "order": n, "parentId": parent, "data": data}


def _metric(text):
    m = METRIC.search(DATE.sub(" ", re.sub(r"\b(?:19|20)\d{2}\b", " ", text)))
    return m.group().rstrip("+") if m else ""


def _sentence(text):
    text = text.strip().rstrip(".;")
    return (text[:1].upper() + text[1:] + ".") if text else ""


def _split_list(text):
    return [x.strip(" .") for x in re.split(r"[,;|•]", text) if x.strip(" .")]


def _credential(kind, line, n, source):
    year = re.search(r"\b((?:19|20)\d{2})\b\s*$", line)
    name = line[:year.start()].strip(" ,|-") if year else line.strip()
    return _new("credential", {"type": kind, "name": name[:200], "issuer": "", "year": year.group(1) if year else ""}, n, source,
                evidence=line)


def from_cv_text(text, source="cv"):
    """The customer's CV text as unconfirmed pool items: roles (a line with a date range), their bullets with the first
    number as the metric, projects, skills, education, certifications and awards. Contact lines are skipped."""
    items, section, role, n = [], None, None, 0
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or CONTACT.search(line):
            continue
        head = _heading(line.rstrip(":"))
        if head:
            section, role = head, None
            continue
        body = BULLET.sub("", line).strip()
        n += 1
        if section == "experience":
            dates = RANGE.search(body)
            if dates and not BULLET.match(line):
                parts = [p.strip() for p in re.split(r"\s*[|,]\s*|\s+-\s+|\s+at\s+", (body[:dates.start()] + body[dates.end():]).strip(" ,|-"))
                         if p.strip()]
                if len(parts) >= 2:
                    role = _new("role", {"title": parts[0][:160], "employer": parts[1][:160],
                                         "location": (parts[2] if len(parts) > 2 else "")[:120],
                                         "start": dates.group(1).title(), "end": dates.group(2).title()}, n, source, evidence=line)
                    items.append(role)
                    continue
            if role:
                items.append(_new("bullet", {"text": _sentence(body)[:400], "metric": _metric(body)}, n, source, role["id"], line))
        elif section == "projects":
            name, _, summary = body.partition(":")
            items.append(_new("project", {"name": name.strip()[:160], "when": "", "role": "", "summary": _sentence(summary)[:600],
                                          "skills": [], "metrics": [m for m in [_metric(summary)] if m], "useFor": [], "link": ""},
                              n, source, evidence=line))
        elif section == "skills":
            label, sep, rest = body.partition(":")
            for i, name in enumerate(_split_list(rest if sep and len(label) < 40 else body)):
                items.append(_new("skill", {"name": name[:80], "level": "", "evidenceId": "", "soft": False}, n * 100 + i, source,
                                  evidence=line))
        elif section in ("education", "certification", "award"):
            items.append(_credential(section, body, n, source))
    return items


def from_record(record, source="record"):
    """An old record.md as unconfirmed pool items (the migration path). Only the "Proof I can use" lines and project
    sections are read; the uploaded CV text inside it, the NOT confirmed lines and the source log are not."""
    items, section, n = [], None, 0
    for raw in (record or "").splitlines():
        line = raw.strip()
        h = re.match(r"^(#{2,6})\s+(.+)$", line)
        if h:
            label = h.group(2).strip().casefold()
            section = "proof" if label == "proof i can use" else "projects" if label in ("projects", "selected projects") else None
            continue
        if not section or not line.startswith("- ") or re.search(r"\b(?:not confirmed|unconfirmed|unverified)\b", line, re.I):
            continue
        body, n = line[2:].strip(), n + 1
        key, _, rest = body.partition(":")
        k = key.strip().casefold()
        if section == "projects":
            items.append(_new("project", {"name": key.strip()[:160], "when": "", "role": "", "summary": _sentence(rest)[:600],
                                          "skills": [], "metrics": [m for m in [_metric(rest)] if m], "useFor": [], "link": ""},
                              n, source, evidence=line))
        elif k == "skills":
            items += [_new("skill", {"name": s[:80], "level": "", "evidenceId": "", "soft": False}, n * 100 + i, source, evidence=line)
                      for i, s in enumerate(_split_list(rest))]
        elif k == "languages":
            items += [_new("identity", {"field": "language", "value": s[:300]}, n * 100 + i, source, evidence=line)
                      for i, s in enumerate(_split_list(rest))]
        elif k in ("education", "certification", "certifications", "award", "awards"):
            parts = [p.strip() for p in rest.split("|")]
            kind = "education" if k == "education" else "award" if k.startswith("award") else "certification"
            year = next((p for p in parts[1:] if re.fullmatch(r"(?:19|20)\d{2}", p)), "")
            items.append(_new("credential", {"type": kind, "name": parts[0][:200],
                                             "issuer": next((p for p in parts[1:] if p and p != year), "")[:200], "year": year},
                              n, source, evidence=line))
        elif "|" in key or k == "current role":
            head = rest if k == "current role" else key
            facts = "" if k == "current role" else rest
            parts = [p.strip() for p in head.split("|")]
            dates = RANGE.search(head)
            if len(parts) < 2 or "(not given)" in parts[:2]:
                continue
            role = _new("role", {"title": parts[0][:160], "employer": parts[1][:160],
                                 "location": next((p for p in parts[2:] if p and not RANGE.search(p)), "")[:120],
                                 "start": dates.group(1) if dates else "", "end": dates.group(2) if dates else ""}, n, source, evidence=line)
            items.append(role)
            for i, fact in enumerate(f for f in facts.split(";") if f.strip()):
                items.append(_new("bullet", {"text": _sentence(fact)[:400], "metric": _metric(fact)}, n * 100 + i, source,
                                  role["id"], fact.strip()))
    return items


# ---------- the agent link ----------
def fetch(lk, candidate_id, email):
    """GET /api/agent/people/:id/pool -> the pool dict (items and the team's per-job overrides), or None when the
    platform has no pool route yet (404)."""
    import urllib.parse
    from .link import LinkError
    try:
        got = lk._call("GET", "/api/agent/people/" + urllib.parse.quote(candidate_id, safe="") + "/pool",
                       headers={"X-Candidate-Email": email})
    except LinkError as e:
        if e.status == 404 and "No person" not in str(e):
            return None
        raise
    return got.get("pool") if isinstance(got.get("pool"), dict) else None
