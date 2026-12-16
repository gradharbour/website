"""Vendored 2026-12-05 from job-hunt-cloud/tools/ats_hound.py (the founder's own job-hunt toolkit)
(original sha256 62d0b97a323ab3323b1d0dfe2bc5cf883d4a794f5f11cc2b6130eb10f55aa937) with its dictionary
job-hunt-cloud/data/ats_hound_dict.json, copied unchanged as ats_hound_dict.json next to
this file (original sha256 c1a4faa2897c638eb60350f7ea23d47e54be7f026d35678887c3e156d3284546).
Changes: the dictionary path (next to this file, not ROOT/data/), this header, CRLF line endings to LF.
Changed 16 Dec 2026 (company audit items 62 and 63), so the score no longer matches CVWolf on these two points:
  - Degree: Irish and other degree names count (BEng, BComm, BBS, MSc, Level 8, "Bachelor of ...", "Bachelor's degree").
  - The advert's benefits, equal-opportunity, privacy and visa text is removed before keywords are counted (clean_advert),
    so "Free Python courses" in the benefits list is not a skill the CV is expected to show.
tailor.py uses score(cv_text, jd_text, title)["overall"] as the CV's ATS score (floor: core.ATS_FLOOR).

ATS Hound: offline ATS keyword scorer that reproduces the cvwolf.com CV-vs-JD score (reverse-engineered Oct 2026).

  python applydesk/vendor/ats_hound.py <resume.md|.docx|.txt> <jd.txt> [--json]

How CVWolf scores (measured on 50+ live runs, see docs/ats_hound.md):
  Technical Skills  = sum(min(cv_count, jd_count)) / sum(jd_count) over dictionary skill terms found in the JD
  Abilities         = same, over the soft-skill dictionary (weighted lower)
  Other Keywords    = same, over every other word appearing 3+ times in the JD
  Title             = the job title detected in the JD appears in the CV
  Degree            = if the JD asks for a bachelor's: CV must name a degree (CVWolf itself only knows "BSc"/"BA"; we accept DEGREES below)
  Overall           = 24.7 + 64.0 * pooled + 2.0*Title + 10.2*Degree, where
                      pooled = (1.278*tech_hits + ability_hits + 0.083*other_hits) / (same weights x JD totals)
                      (fitted on 50 live runs across 2 JDs; max error 1 point)
  Case-insensitive. Contact details, word count and metrics do NOT change the score.
Counts are whole-word, case-insensitive, and phrases overlap ("inside sales" also counts "sales").
Repeating a word in the CV more often than the JD earns nothing.

The dictionaries in ats_hound_dict.json are partial; terms CVWolf knows but we have not harvested are
treated as Other Keywords when frequent, so expect +-3 points versus the live site. Calibrate with the live site when a browser is available.
"""
import json, math, os, re, sys

D = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ats_hound_dict.json"), encoding="utf-8"))

BASE, K, W_TECH, W_OTHER, W_TITLE, W_DEGREE = 24.73, 64.02, 1.278, 0.083, 2.01, 10.2
STOP = set(D["stopwords"])  # CVWolf's list is short: it keeps words like work, make, best, their, required
WORD = re.compile(r"[a-z0-9][a-z0-9+#-]*[a-z0-9+#]|[a-z0-9]")  # dots split words ("twilio.com" counts as twilio)


def norm(s):
    s = s.lower().replace("’", "'").replace("–", "-").replace("—", "-")
    return re.sub(r"\s+", " ", s)


def count(term, text):
    t = re.escape(term.lower()).replace(r"\ ", r"\s+")
    return len(re.findall(r"(?<![a-z0-9])" + t + r"(?![a-z0-9])", text))


def read(path):
    if path.endswith(".docx"):
        import docx
        # Keep bullets visible as "- " so bullet_quality and completeness see them in .docx files too
        return "\n".join(("- " if "List" in p.style.name else "") + p.text for p in docx.Document(path).paragraphs)
    txt = open(path, encoding="utf-8").read()
    return txt.split("## Key Optimizations Summary")[0] if path.endswith(".md") else txt


def category(terms, cv, jd):
    rows = []
    for term in terms:
        j = count(term, jd)
        if j:
            c = count(term, cv)
            rows.append((term, c, j))
    got, tot = sum(min(c, j) for _, c, j in rows), sum(j for _, _, j in rows)
    return rows, got, tot


def other_keywords(cv, jd):
    dict_words = {t.lower() for t in D["tech"] + D["abilities"] if " " not in t}
    freq = {}
    for w in WORD.findall(jd):
        w = w.strip(".")
        if len(w) < 3 or w in STOP or w.isdigit() or w in dict_words:
            continue
        freq[w] = freq.get(w, 0) + 1
    rows = [(w, count(w, cv), n) for w, n in sorted(freq.items(), key=lambda kv: -kv[1]) if n >= 3]
    return rows, sum(min(c, j) for _, c, j in rows), sum(j for _, _, j in rows)


# Degree names a CV may use (lower case). CVWolf only knows BSc/BA; Irish CVs use these too (audit item 62).
DEGREES = sorted(set(D["degree_tokens_bachelor"]) | {
    "bsc", "ba", "beng", "bcomm", "bcom", "bbs", "bba", "bed", "bmus", "llb", "btech", "b.tech", "b.e", "bachelor's", "bachelors",
    "bachelor of", "honours degree", "hons degree", "level 8", "level 9", "level 10", "msc", "ma", "meng", "mba", "mcomm", "llm",
    "master's", "masters", "master of", "phd", "doctorate"}, key=len, reverse=True)

# Advert text that is about the employer, not the job: benefits, equal opportunities, privacy, visas (audit item 63).
EXTRA_HEADING = re.compile(r"^\W*(?:benefits?|perks|what we offer|what's in it for you|why (?:join|work)\b.*|our benefits|"
                           r"equal opportunit(?:y|ies).*|diversity.*|inclusion.*|privacy.*|data protection.*|gdpr.*|"
                           r"reasonable (?:adjustments|accommodations?).*|accessibility.*|legal.*|eeo.*|disclaimer.*)\W*$", re.I)
EXTRA_LINE = re.compile(r"equal opportunit|regardless of|\beeo\b|\bgdpr\b|privacy (?:notice|policy|statement)|"
                        r"data protection|reasonable (?:adjustment|accommodation)|\bsponsor|\bvisa\b|right to work|work permit|"
                        r"health insurance|pension|annual leave|bike to work|\bperks?\b|employee assistance|"
                        r"we (?:welcome|encourage) (?:applications|applicants)", re.I)


SENTENCE = re.compile(r"(?<=[.!?])\s+")
CLAUSE = re.compile(r"\s*(?:[;•·|]|,|\s-\s|:)\s*")


def _heading(line):
    text = line.strip().rstrip(":")
    return bool(text) and not text.startswith(("-", "*", "•")) and len(text.split()) <= 6 and not text.endswith((".", ","))


def clean_advert(jd_text):
    """The advert without its benefits, equal-opportunity, privacy and visa text (sections and single lines)."""
    keep, skipping = [], False
    for line in jd_text.splitlines():
        if _heading(line):
            skipping = bool(EXTRA_HEADING.match(line.strip().rstrip(":")))
            if skipping:
                continue
        if skipping:
            continue
        # Scraped adverts are often one long line: drop only the sentences about benefits, equality, privacy or visas.
        # A very long "sentence" is usually a scraped list run together: drop only its matching clause.
        sentences = [part if len(part.split()) <= 40 else " ".join(c for c in CLAUSE.split(part) if not EXTRA_LINE.search(c))
                     for part in SENTENCE.split(line) if len(part.split()) > 40 or not EXTRA_LINE.search(part)]
        if sentences or not line.strip():
            keep.append(" ".join(sentences))
    return "\n".join(keep)


def degree_ok(cv, jd):
    needs = re.search(r"bachelor|undergraduate degree|\bdegree\b[^.]{0,40}\brequired|\bba\b|\bbsc\b", jd)
    if not needs:
        return 1.0, "no degree requirement found"
    if any(re.search(r"(?<![a-z.])" + re.escape(t) + r"(?![a-z])", cv) for t in DEGREES):
        return 1.0, "degree found"
    return 0.0, "the advert asks for a degree and the CV names none (BSc, BA, BEng, BComm, Level 8, ...)"


def job_title(jd, given=None):
    if given:
        return given
    for t in D["titles"]:
        if count(t, jd) or count(t + "s", jd):
            return t
    return None


def score(cv_text, jd_text, title=None):
    cv, jd = norm(cv_text), norm(clean_advert(jd_text))
    t_rows, t_got, t_tot = category(D["tech"], cv, jd)
    a_rows, a_got, a_tot = category(D["abilities"], cv, jd)
    o_rows, o_got, o_tot = other_keywords(cv, jd)
    T = t_got / t_tot if t_tot else 1.0
    A = a_got / a_tot if a_tot else 1.0
    O = o_got / o_tot if o_tot else 1.0
    jt = job_title(jd, title)
    title_hit = 1.0 if (jt and count(jt, cv)) else 0.0
    deg, deg_msg = degree_ok(cv, jd)
    # Pooled keyword score: every matched keyword counts, weighted by category (fitted on 50 live runs, max error 1 point)
    num = W_TECH * t_got + a_got + W_OTHER * o_got
    den = W_TECH * t_tot + a_tot + W_OTHER * o_tot
    pooled = num / den if den else 1.0
    overall = BASE + K * pooled + W_TITLE * title_hit + W_DEGREE * deg
    return {
        "overall": max(0, min(100, round(overall))),
        "technical": {"pct": math.floor(100 * T), "got": t_got, "total": t_tot, "rows": t_rows},
        "abilities": {"pct": math.floor(100 * A), "got": a_got, "total": a_tot, "rows": a_rows},
        "other": {"pct": math.floor(100 * O), "got": o_got, "total": o_tot, "rows": o_rows},
        "title": {"detected": jt, "in_cv": bool(title_hit)},
        "degree": {"ok": bool(deg), "note": deg_msg},
    }


def completeness(cv_text):
    """Resume health checks (like resume.io's 'completeness' score). Independent of the JD."""
    t = cv_text; lo = t.lower(); checks = []
    def c(name, ok, tip): checks.append((name, bool(ok), tip))
    c("Email", re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", t), "Add an email address")
    c("Phone", re.search(r"\+?\d[\d ()-]{7,}", t), "Add a phone number")
    c("LinkedIn", "linkedin.com/" in lo, "Add your LinkedIn URL")
    c("Location", re.search(r"dublin|ireland", lo), "Add your city")
    for sec in ("summary", "skills", "experience", "education"):
        c(f"{sec.title()} section", sec in lo, f"Add a {sec.title()} section")
    dates = re.findall(r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}", lo)
    c("Dates on every role", len(dates) >= 6, "Add month + year to each role")
    nums = re.findall(r"\d[\d,.]*\s*(%|k\b|m\b|\+)|€\s?\d|\$\s?\d", t, re.I)
    c("5+ measurable results", len(nums) >= 5, "Add numbers to more bullets (%, EUR, counts)")
    words = len(re.findall(r"\w+", t))
    c("Length 450-950 words", 450 <= words <= 950, f"Now {words} words: aim for 450-950 (2 pages)")
    # Skill-group lines ("- **Tools:** a, b, c") are lists, not bullets
    bullets = [l for l in t.splitlines() if l.strip().startswith(("-", "•")) and not re.match(r"\s*[-•]\s*(\*\*)?[A-Z][^:.]{2,45}:(\*\*)?\s", l)]
    longb = [b for b in bullets if len(b.split()) > 38]
    c("Bullets under 38 words", not longb, f"{len(longb)} bullet(s) too long")
    c("No first person", not re.search(r"\b(i|my|me)\b", lo.split("experience")[0] if "experience" in lo else lo), "Remove I/my/me from the summary")
    c("No visa mention", not re.search(r"stamp\s*1g|visa|work permit", lo), "Remove visa/stamp from the resume")
    ok = sum(1 for _, o, _ in checks if o)
    return round(100 * ok / len(checks)), checks


DUTY = re.compile(r"^(responsible for|assisted (in|with)|helped( to)?|worked on|participated in|involved in|tasked with)\b", re.I)
NOT_METRIC = re.compile(r"(?:python|java|node|v)\s*\d+(?:\.\d+)+|\b(?:iso\s*\d{4,5}|soc\s*[123])\b|\b(?:19|20)\d{2}\b", re.I)
METRIC = re.compile(r"\d[\d,.]*\s*(?:%|x\b|k\b|m\b|\+)|[€$£]\s?\d|\b\d{2,}\b|\b(?:doubled|tripled|halved|first-ever|from scratch|top \w+ (?:rep|seller))\b", re.I)
METHOD = re.compile(r"\b(by|using|through|via|with|across)\b", re.I)


def bullet_quality(cv_text):
    """X-Y-Z bullet score (0-100): 0.25*action/scope + 0.45*measured result + 0.30*method, minus penalties.
    Penalties: duty phrasing -40, over 35 words -25, same opening verb in 3 bullets in a row -15."""
    # Only the Experience section counts (Markdown "## Professional Experience" or the plain heading in a .docx)
    parts = re.split(r"(?im)^\s*#*\s*(?:professional |work )?experience\s*$", cv_text, maxsplit=1)
    exp = parts[1] if len(parts) > 1 else cv_text
    exp = re.split(r"(?im)^\s*#*\s*(?:projects|education|certifications|key optimizations)\b.*$", exp)[0]
    # Skip label lines such as "- **Tools:** a, b" or "- Tools: a, b" (skill groups, not bullets)
    bullets = [re.sub(r"^\s*[-•]\s*", "", l).replace("**", "").strip() for l in exp.splitlines()
               if re.match(r"\s*[-•]\s", l) and not re.match(r"\s*[-•]\s*(\*\*)?[A-Z][^:.]{2,45}:(\*\*)?\s", l)]
    rows, verbs = [], []
    for b in bullets:
        words = b.split(); verb = words[0].lower() if words else ""
        x = 0 if DUTY.match(b) else 100
        y = 100 if METRIC.search(NOT_METRIC.sub("", b)) else 0
        z = 100 if METHOD.search(b) else 40
        pen = (40 if DUTY.match(b) else 0) + (25 if len(words) > 35 else 0)
        verbs.append(verb)
        if len(verbs) >= 3 and len(set(verbs[-3:])) == 1:
            pen += 15
        s = max(0, round(0.25 * x + 0.45 * y + 0.30 * z - pen))
        tip = "; ".join(t for t, bad in (("add a measured result", not y), ("say how (by/using...)", z < 100),
                                         ("drop duty phrasing", not x), ("cut to 35 words", len(words) > 35)) if bad)
        rows.append((s, b, tip))
    avg = round(sum(s for s, _, _ in rows) / len(rows)) if rows else 0
    return avg, rows


def report(r):
    out = [f"ATS Hound score: {r['overall']}% (CVWolf-compatible)",
           f"  Technical Skills {r['technical']['pct']}% ({r['technical']['got']}/{r['technical']['total']})",
           f"  Abilities        {r['abilities']['pct']}% ({r['abilities']['got']}/{r['abilities']['total']})",
           f"  Other Keywords   {r['other']['pct']}% ({r['other']['got']}/{r['other']['total']})",
           f"  Title '{r['title']['detected']}' in CV: {r['title']['in_cv']}   Degree: {r['degree']['note']}", "",
           "Biggest gains (JD count minus CV count, true facts only):"]
    gaps = []
    den = W_TECH * r["technical"]["total"] + r["abilities"]["total"] + W_OTHER * r["other"]["total"] or 1
    for cat, w in (("technical", W_TECH), ("abilities", 1.0), ("other", W_OTHER)):
        for term, c, j in r[cat]["rows"]:
            if c < j:
                gaps.append((K * w * (j - c) / den, cat, term, c, j))
    for gain, cat, term, c, j in sorted(gaps, reverse=True)[:25]:
        out.append(f"  +{gain:4.1f}  {term:28} CV {c} / JD {j}  ({cat})")
    return "\n".join(out)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    try:
        cvt, jdt = read(sys.argv[1]), read(sys.argv[2])
    except FileNotFoundError as e:
        raise SystemExit(f"File not found: {e.filename}")
    if len(WORD.findall(jdt.lower())) < 20:
        raise SystemExit(f"The job description in {sys.argv[2]} is empty or too short to score. Save the full JD text first.")
    r = score(cvt, jdt)
    if sys.argv[1].endswith(".md") and "@" not in cvt:  # md2docx adds the contact header when it builds the .docx
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        try:
            from md2docx import HEADER; cvt = HEADER + "\n" + cvt
        except Exception:
            pass
    bq, brows = bullet_quality(cvt); r["bullets"] = {"avg": bq, "rows": [{"score": s, "bullet": b, "tip": t} for s, b, t in brows]}
    cp, checks = completeness(cvt); r["completeness"] = {"pct": cp, "checks": [{"check": n, "ok": o, "tip": tp} for n, o, tp in checks]}
    if "--json" in sys.argv:
        print(json.dumps(r, indent=1))
    else:
        print(report(r)); print(f"\nCompleteness: {cp}%")
        for n, o, tp in checks:
            if not o: print(f"  - {n}: {tp}")
        print(f"\nBullet quality (X-Y-Z): {bq}/100 over {len(brows)} bullets")
        for s, b, t in sorted(brows)[:5]:
            if s < 80: print(f"  {s:3}  {b[:70]}...  -> {t}")
