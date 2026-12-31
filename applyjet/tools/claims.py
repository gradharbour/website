#!/usr/bin/env python3
"""claims.py: does a resume promise more than the facts say? Reads each bullet next to the facts of that one job.

  python tools/claims.py resumes_md/Acme_v8.md            (or the built .docx)
  python tools/claims.py <file> --facts <facts.md> --json

resume_audit.py finds numbers that are nowhere in the record. This finds what it lets through:
  RESULT   a result nobody confirmed: "improved client retention" while the facts of that job never speak of retention,
           also at the end of a line (", increasing sales", "resulting in higher conversion")
  NUMBER   a true number of one job in a bullet of another job
  SCOPE    "led", "managed", "owned" for a job whose facts name nothing that was led, managed or owned
  SUMMARY  a result in the summary or headline that no job has
RESULT, NUMBER and SUMMARY must be fixed: write what the facts say, or ask the person and add the fact to facts.md first.
SCOPE is to look at. The facts of a job: its part under "## Experience" in facts.md, and every other line there that names the company.
The idea (every claim needs a source, a gap is never written over) is from career-ops, see THIRD_PARTY.md. Exit 1 = something must be fixed.
"""
import argparse, json, os, re, sys

TOOLS = os.path.dirname(os.path.abspath(__file__))
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)
import resume_audit as RA, ws  # noqa: E402

_UP = r"gr[eo]w|increas|improv|lift|rais|boost|expand|strengthen|accelerat|enhanc|maximi[sz]|optimi[sz]|driv|drove|doubl|tripl|elevat|deepen|build|built|higher|better|more|stronger|faster|won|win"
_DOWN = r"reduc|cut|lower|decreas|minimi[sz]|shorten|sav(?:e|ed|es|ing)\b|eliminat|halv|prevent|fewer|less"
VERB = re.compile(rf"\b(?:(?P<up>{_UP})|(?P<down>{_DOWN}))\w*", re.I)
# what a business counts, in families: a fact about renewals carries a claim about retention
OUTCOME = {
    "retention": r"retention|renewals?|renewed|churn|loyalty|repeat (?:business|orders?|customers?)|kept \d+|stay(?:ed)? with",
    "revenue": r"revenue|sales|turnover|income|bookings|new business|spend|quota|upsell\w*|cross-sell\w*|deals?|orders?",
    "satisfaction": r"satisfaction|csat|nps|customer experience|client experience|happier",
    "conversion": r"conversions?|win rate|close rate|closing rate|reply rate|response rate|activations?|adoption|sign-?ups?",
    "efficiency": r"efficien\w+|productivity|turnaround|response times?|cycle times?|manual work|hours?|speed|time to \w+",
    "cost": r"costs?|cpa|cac|roi|roas|budget waste|savings?|return on \w+",
    "engagement": r"engagement|open rates?|click-?through\w*|ctr|followers|reach|awareness|visibility|traffic",
    "pipeline": r"pipeline|leads?|meetings?|opportunit\w+",
    "quality": r"quality|accuracy|errors?|complaints?|compliance",
    "share": r"market share|growth|market presence|profit\w*|margins?",
    "messaging": r"messages?|messaging|copy|positioning",
    "process": r"process(?:es)?|workflows?",
}
FAMILY = {k: re.compile(rf"\b(?:{v})\b", re.I) for k, v in OUTCOME.items()}
# strong enough to stand alone as a result: "improved" + one of these is a promise. "built a pipeline", "won new business" are work
WORK = re.compile(r"\b(?:builds?|built|building|won|win|wins|winning|driv\w+|drove|more|better|less|fewer|faster|higher|stronger|expand\w*|sav\w+)\b", re.I)
LEAD = re.compile(r"^(?:led|managed|owned|headed|directed|oversaw|supervised)\b", re.I)
LEAD_FACT = re.compile(r"\b(?:led|lead(?:s|ing)?|manag\w+|own(?:s|ed|er)?|head(?:ed|s)?|direct(?:s|ed)|over(?:saw|sees)|supervis\w+|r[au]ns?|responsible|charge|coordinat\w+)\b", re.I)
SMALL = re.compile(r"\+?\d{6,}|[1-9]|(?:19|20)\d\d")  # phone, counting, years


def facts_by_job(text):
    """[(company, facts)] from facts.md, and the whole text."""
    out, name, part, on = [], None, [], False
    for line in text.splitlines():
        if line.startswith("## "):
            on = re.match(r"##\s*experience\b", line, re.I) is not None
        if line.startswith("### ") or line.startswith("## "):
            if name:
                out.append((name, "\n".join(part)))
            cells = [x.strip() for x in line.lstrip("# ").split("|")]
            name, part = (cells[1] if on and line.startswith("### ") and len(cells) > 1 else None), [cells[0]]
        elif name:
            part.append(line)
    if name:
        out.append((name, "\n".join(part)))
    rows, first = [], [c.split()[0] for c, _ in out if c.split()]
    for company, facts in out:
        short = re.split(r"\s*[,(]", company)[0].strip()
        one = (short.split() or [""])[0]  # "Acme 50+ accounts" speaks of Acme Digital Marketing
        names = [short] + ([one] if len(one) > 3 and first.count(one) == 1 else [])
        more = [x for x in text.splitlines() if short and any(re.search(rf"\b{re.escape(n)}\b", x) for n in names) and not x.startswith(("#", "|")) and x not in facts]
        rows.append((short, facts + "\n" + "\n".join(more)))
    return rows


def jobs_of(text):
    """[(title, company, [bullets])] and the summary with the headline, of a .md or the text of a .docx."""
    lines = [x.strip() for x in text.splitlines() if x.strip()]
    heads = RA.job_headings(lines)
    rows, summary, sec, cur = [], [], "", None
    for i, line in enumerate(lines):
        plain = line.strip("*").strip()
        head = RA.SECTION.fullmatch(line.strip("*"))
        if line.startswith("## ") or head:
            sec, cur = line.lstrip("# ").lower(), None
            continue
        left = plain.split("\t")[0].strip()  # the title, or in the layout "company" of a .docx the company; an old one-line heading has both
        hit = next((h for h in heads if h[0] == plain or left in (h[0], h[1].split("|")[0].strip()) or (h[2] and [x.strip() for x in plain.split("|")][:2] == [h[0], h[1].split("|")[0].strip()])), None)
        if hit:
            if cur is None or cur[3] != hit:
                cur = [hit[0], hit[1].split("|")[0].strip(), [], hit]
                rows.append(cur)
        elif re.match(r"[-•*]\s", line):
            if cur:
                cur[2].append(re.sub(r"^[-•*]\s+", "", line).replace("**", ""))
        elif cur and RA.DATES_RX.search(line) and ("|" in line or line.startswith("**")) and line != cur[3][1].strip():
            cur = None  # a job in a form that is not known: better silent than about the wrong job
        elif re.match(r"headline\s*:", plain, re.I) or re.search(r"summary|profile|about", sec):
            summary.append(re.sub(r"(?i)^headline\s*:", "", plain).replace("**", ""))
    return [r[:3] for r in rows], " ".join(summary)


def results(text):
    """[(words, direction, family)]: every "verb of change + something a business counts" in a line."""
    out = []
    for m in VERB.finditer(text):
        way = "up" if m["up"] else "down"
        rest = re.split(r"[;:.](?:\s|$)|\b(?:by|through|using|while|after|when|where|so that|for|with|from)\b", text[m.end():])[0]
        near = " ".join(rest.split()[:3 if WORK.fullmatch(m[0]) else 7])
        hits = sorted((f.start(), f.end(), k) for k, rx in FAMILY.items() for f in rx.finditer(near))
        if hits:  # "sales messages" are messages: the last word of the thing counts, up to the next "and" or comma
            _, end, k = [h for h in hits if not re.search(r",|\band\b|&", near[hits[0][1]:h[0]])][-1]
            if not (WORK.fullmatch(m[0]) and k in ("pipeline", "revenue", "share", "messaging", "process")):
                out.append((f"{m[0]} {near[:end]}".strip(), way, k))
    for m in re.finditer(r"\b(?:resulting in|leading to|which led to|contributing to|enabling|ensuring)\b([^.;]{3,70})", text, re.I):
        k = next((k for k, rx in FAMILY.items() if rx.search(m[1])), "")
        if k and not any(k == x[2] for x in out):
            out.append((m[0].strip(), "", k))
    return out


def known(family, facts):
    """"" = the facts have it as a result (with a number, or with a word of change), else why the claim does not stand."""
    lines = [x for x in facts.splitlines() if FAMILY[family].search(x)]
    if not lines:
        return f"do not speak of {family}"
    for x in lines:
        x = re.sub(r"\([^()]*(?:confirmed|19|20)\d*[^()]*\)", " ", x)  # "(confirmed by Nora, 22 Oct 2026)" is no number of the job
        if re.search(r"(?<![A-Za-z])\d", x) or any(not WORK.fullmatch(m[0]) for m in VERB.finditer(x)):
            return ""
    return f"speak of {family} as work, not as a result that went up or down"


def numbers(text):
    text = re.sub(r"\b\d+\+?\s*(?:years?|yrs?|months?|weeks?|days?|times)\b", " ", text, flags=re.I)
    return {re.sub(r"[€$£+]|eur", "", RA.norm_num(x)) for x in RA.NUM.findall(text)} - {""}


def check(text, facts_text):
    """[(kind, where, line, why)]"""
    out, jobs = [], facts_by_job(facts_text)
    rows, summary = jobs_of(text)
    every = numbers(facts_text)
    for title, company, bullets in rows:
        low = company.lower()
        facts = "\n".join(f for c, f in jobs if c and (c.lower() in low or low.split(" (")[0] in c.lower()))
        if not facts:
            continue  # the audit and the guard speak about an unknown employer
        mine = numbers(facts)
        for b in bullets:
            for words, way, fam in results(b):
                if known(fam, facts):
                    out.append(("RESULT", company, b, f'"{words}": the facts of this job {known(fam, facts)}'))
            for n in sorted(numbers(b)):
                if n not in mine and n in every and not SMALL.fullmatch(n):
                    out.append(("NUMBER", company, b, f'{n} is in the facts, but not for this job'))
            if LEAD.match(b) and not LEAD_FACT.search(facts):
                out.append(("SCOPE", company, b, f'"{b.split()[0]}": the facts of this job name nothing that was led or managed'))
    all_facts = "\n".join(f for _, f in jobs)
    for words, way, fam in results(summary) if jobs else []:
        if known(fam, all_facts):
            out.append(("SUMMARY", "summary", summary, f'"{words}": the facts of all jobs {known(fam, all_facts)}'))
    return out


MUST = ("RESULT", "NUMBER", "SUMMARY")


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("resume")
    ap.add_argument("--facts", default="")
    ap.add_argument("--json", action="store_true")
    ws.add_arg(ap)
    a = ap.parse_args(argv)
    path = a.facts or ws.path("profile", "facts.md")
    if not os.path.exists(path):
        print(f"CLAIMS: there is no {path}, so nothing can be checked")
        return 1
    with open(path, encoding="utf-8", errors="replace") as f:
        facts = f.read()
    text = RA.read_text(ws.find(a.resume))[0]
    text = re.split(r"(?im)^##\s*key optimi[sz]ations?\b", text)[0]
    found = check(text, facts)
    must = [x for x in found if x[0] in MUST]
    if a.json:
        print(json.dumps([dict(zip(("kind", "where", "line", "why"), x)) for x in found], ensure_ascii=False, indent=1))
    else:
        for kind, where, line, why in found:
            print(f"{kind:8}{where}: {why}\n        {line[:160]}")
        print(f"CLAIMS: {len(must)} to fix, {len(found) - len(must)} to look at" if found else "CLAIMS: clean")
    return 1 if must else 0


if __name__ == "__main__":
    sys.exit(main())
