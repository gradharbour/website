#!/usr/bin/env python3
"""docstyle.py: how resumes and letters look, for both Word builders (md2docx_v7.py and letter2docx.py).

The choices are settings: tools/config.py, part "resume"; in the dashboard Customize > Resume format. This file turns them
into measures, sections and file names.

  python tools/docstyle.py          the look, the sections and the file names in use now

In Python:
  spec("resume")                    every measure of a resume ("letter": of a letter); page = the paper for this job
  contact_line(relocate)            the line under the name, with "Open to relocation" when this job allows it
  arrange([(title, lines), ...])    the sections in the person's order, without those that are off, with own names
  dress(sections, "title")          the same sections as short rows, for the layouts "company" (template "recruiter") and "role" ("gradharbour")
  file_name("resume", "MH", company="MintHaven", role="Sales Rep")      -> "Nora-Byrne-MH.docx"
  template("modern")                the values a template stands for
"""
import argparse, copy, json, os, re, sys, unicodedata
from types import SimpleNamespace

TOOLS = os.path.dirname(os.path.abspath(__file__))
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)
import config as C  # noqa: E402

PAPER = {"A4": (21.0, 29.7), "Letter": (21.59, 27.94)}                       # width and height in cm
SPACE = {"tight": (1.0, .75), "normal": (1.15, 1.0), "airy": (1.3, 1.4)}     # line spacing, factor for the gaps
GAP = {"name": (0, 1), "contact": (0, 3), "h": (8, 3), "job": (5, 0), "co": (0, 2), "li": (0, 1), "p": (0, 2), "lp": (0, 8)}
#     points before and after a line. h = heading, job = job title, co = company line, li = bullet, lp = letter paragraph
# The layout "company": the company stands first with the dates, then the job title with the place. A headline under the name,
# a line with the strongest skills, and projects, degrees and certificates as short rows (dress()).
COMPANY = {"gap": {"name": (0, 1), "head": (1, 5), "contact": (0, 0), "h": (9, 4), "co": (7, 0), "job": (1, 2), "li": (0, 1.5),
                   "proj": (5, 1), "row": (0, 2), "p": (0, 2), "lp": (0, 8)},
           "line": .94,             # the lines stand a little closer than in the layout "title"
           "head": .5,              # the headline is half a point bigger than the headings
           "track": .8,             # points between the letters of the headings and the headline
           "bullet": (.55, .4),     # cm: where the text of a bullet starts, and how far the bullet stands before it
           "ink": "2B2B2B", "dark": "1A1A2E", "grey": "666666", "rule": "D9D9D9"}
# The layout "role": the job title first with the dates, then the company with the place. The rest as in the layout "company", in calmer colours.
ROLE = {"gap": {"name": (0, 0), "head": (0, 1), "contact": (1, 0), "h": (8, 3), "job": (5, 0), "co": (0, 1), "li": (0, 1),
                "proj": (3, 0), "row": (0, 1), "p": (0, 1), "lp": (0, 8)},
        "line": .88, "head": .5, "track": .5, "bullet": (.5, .38), "ink": "1F2328", "dark": "14181F", "grey": "50565E", "rule": "AEB8C6"}
LETTER = {"size": .5, "margin": .7}  # a letter has text half a point bigger and margins 0.7 cm wider than the resume
RELOCATE = "Open to relocation"      # at the end of the contact line; the place in it never changes

# A template is a set of values. Picking one saves all of them, so the builders never look at its name.
# "classic" is what config/applyjet.json says.
_MORE = {
    "gradharbour": {"font": "Calibri", "size": {"name": 22, "contact": 9.5, "heading": 11.5, "job": 11, "company": 10.5, "body": 10.5},
                    "margin": {"top": 1.4, "side": 1.6}, "space": "normal", "name_align": "left", "heading_caps": True,
                    "heading_line": True, "color": "1F3864", "layout": "role", "color2": "1F3864"},
    "modern": {"font": "Arial", "size": {"name": 20, "contact": 9, "heading": 12, "job": 10.5, "company": 9.5, "body": 9.5},
               "margin": {"top": 1.5, "side": 1.8}, "space": "normal", "name_align": "left", "heading_caps": False,
               "heading_line": True, "color": "000000", "layout": "title", "color2": "000000"},
    "compact": {"font": "Calibri", "size": {"name": 16, "contact": 9, "heading": 11, "job": 10.5, "company": 9.5, "body": 10},
                "margin": {"top": 1.2, "side": 1.4}, "space": "tight", "name_align": "center", "heading_caps": True,
                "heading_line": True, "color": "000000", "layout": "title", "color2": "000000"},
    "recruiter": {"font": "Arial", "size": {"name": 21, "contact": 9, "heading": 10.5, "job": 10, "company": 10.5, "body": 9.5},
                  "margin": {"top": 1.4, "side": 1.6}, "space": "normal", "name_align": "left", "heading_caps": True,
                  "heading_line": True, "color": "157C8E", "layout": "company", "color2": "6B21C0"},
}
TEMPLATES = (*list(_MORE)[:1], "classic", *list(_MORE)[1:])

# Which section a heading belongs to, by its words. "Education & Certifications" belongs to two.
WORDS = {"summary": r"summary|profile|objective|about me", "skills": r"skill|competenc|expertise",
         "experience": r"experience|employment|(?:work|career) history", "projects": r"project",
         "education": r"educat|qualification|academic", "certifications": r"certif|licen[cs]e|training|course"}
STOP = re.compile(r"key optimi[sz]ations?\b", re.I)  # this heading and all after it stay in the .md
# "Acme (via Payroll Ltd)": who pays the wage. In the layouts with short rows it stands small and grey beside the company, never highlighted
VIA = re.compile(r"(.+?)( \(via (?:[^()]|\([^()]*\))+\))", re.I)


def template(name):
    if name not in TEMPLATES:
        raise C.ConfigError(f"There is no template '{name}'. Templates: {', '.join(TEMPLATES)}.")
    std = _standard()
    return copy.deepcopy(_MORE[name]) if name in _MORE else {k: copy.deepcopy(std[k]) for k in _MORE["modern"]}


def _standard():
    return C.defaults()["parts"]["resume"]


def _num(v, default):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else default


def spec(kind="resume", page=None):
    """Every measure of a document. Sizes and gaps in points, paper and margins in cm. A value that makes no sense counts
    as not given. page = the paper for this one document: world.paper(job, me) says which. The setting "auto" (by the country
    of the job) is A4 as long as no job is named."""
    r, std, letter = C.cfg("resume"), _standard(), kind == "letter"
    first = "title" if letter else r.get("layout")
    rows = {"company": COMPANY, "role": ROLE}.get(first)  # the measures of a layout with short rows, None for the plain one
    size, margin = ({k: _num((r.get(part) or {}).get(k), v) for k, v in std[part].items()} for part in ("size", "margin"))
    line, gap = SPACE.get(r.get("space"), SPACE["normal"])
    width, height = PAPER.get(page or r.get("page"), PAPER["A4"])
    if letter:
        margin = {k: round(v + LETTER["margin"], 2) for k, v in margin.items()}
    gaps = rows["gap"] if rows else GAP
    if rows:
        line = round(line * rows["line"], 2)
    color = lambda k: str(r.get(k) or "").upper() if re.fullmatch(r"[0-9A-Fa-f]{6}", str(r.get(k) or "")) else "000000"
    return SimpleNamespace(
        font=r.get("font") or std["font"], width=width, height=height, top=margin["top"], side=margin["side"],
        line=None if line == SPACE["normal"][0] else line,  # None = the line spacing of the empty Word file, also 1.15
        size={"name": size["name"], "contact": size["contact"], "h": size["heading"], "job": size["job"], "co": size["company"],
              "li": size["body"], "p": size["body"], "lp": size["body"] + LETTER["size"],
              "head": size["heading"] + (rows or COMPANY)["head"], "proj": size["job"], "row": size["body"]},
        gap={k: (a * gap, b * gap) for k, (a, b) in gaps.items()},
        left=r.get("name_align") == "left", caps=r.get("heading_caps") is not False, rule=r.get("heading_line") is not False,
        color=color("color"), rows=rows, company=first == "company", color2=color("color2"))


def contact_line(relocate=False):
    """The line under the name. relocate: world.relocates(job, me), never the wish of whoever writes the resume."""
    line = C.contact_line()
    own = any(C.is_changed(p) for p in ("profile.contact", "resume.contact", "resume.contact_sep"))
    sep = C.cfg("resume").get("contact_sep") if own else C.module("profile").load().get("contact_separator")
    return (sep or "  |  ").join(x for x in (line, RELOCATE) if x) if relocate else line


# --------------------------------------------------------------- sections --
def keys_of(title):
    """["education", "certifications"] for "Education & Certifications": sections by their place in the title."""
    hits = [(m.start(), n, k) for n, (k, rx) in enumerate(WORDS.items()) for m in [re.search(rx, title, re.I)] if m]
    return [k for *_, k in sorted(hits)]


def arrange(sections):
    """[(title, lines)] as the person wants it. A heading ApplyJet does not know stays, after the ones it knows."""
    mine = [s for s in C.cfg("resume").get("sections") or [] if isinstance(s, dict)]
    std = {s["k"]: s["l"] for s in _standard()["sections"]}
    place, row = {}, {}
    for n, s in enumerate(mine):
        place.setdefault(s.get("k"), n)
        row.setdefault(s.get("k"), s)
    on = lambda k: k not in row or row[k].get("on") is not False
    rows = [(keys_of(t), t, x) for t, x in sections]
    rows = [r for r in rows if not r[0] or any(on(k) for k in r[0])]
    if [s.get("k") for s in mine] != list(std):
        rows.sort(key=lambda r: place.get(r[0][0], 99) if r[0] else 99)

    def name(keys, title):
        own = str(row.get(keys[0], {}).get("l") or "").strip() if len(keys) == 1 else ""
        return own if own and own != std.get(keys[0]) else title
    return [(name(k, t), x) for k, t, x in rows]


HEADLINE = re.compile(r"\s*\**headline\s*:\**\s*(.+?)\**\s*", re.I)
_PROJECT = re.compile(r"\*\*(.+?)(?:\s*\(([^()]+)\))?\s*:?\s*\*\*\s*:?\s*(.*)")


def headline(lines):
    """The line "Headline: ..." above the first section of a .md. Only the layouts "company" and "role" print it."""
    for ln in lines:
        if ln.startswith("## "):
            break
        m = HEADLINE.fullmatch(ln.rstrip("\r\n"))
        if m:
            return m[1]
    return ""


def dress(sections, first="company"):
    """The lines of the layouts "company" and "role" (first: "title"): [(title, [(kind, left, middle, right)])]. The text of the .md stays
    the same for every layout. KEEP IN STEP with dress() in web/src/js/36_md_docx.js and dressed() in dist/staff-cv-draw.js of the website.
      co   company, "", dates          job   job title, place          proj  project, what it was
      first "title":                   job   job title, "", dates      co    company, place
      row  degree, school, dates       comp  the strongest skills      p, li as they are; a group of skills has no bullet here"""
    out = []
    for title, lines in sections:
        key, new, skip = (keys_of(title) or [""])[0], [], -1
        for n, (kind, text) in enumerate(lines):
            if n == skip:
                continue
            if kind == "job" and n + 1 < len(lines) and lines[n + 1][0] == "co":
                skip = n + 1
                who, _, dates = lines[skip][1].partition("\t")
                name, _, place = who.partition("  |  ")
                new += [("job", text, "", dates), ("co", name, place, "")] if first == "title" else [("co", name, "", dates), ("job", text, place, "")]
                continue
            cells = [x.strip() for x in text.split("|")]
            project = _PROJECT.fullmatch(text) if kind == "li" and key == "projects" else None
            if project and project[3]:
                new += [("proj", project[1], project[2] or "", ""), ("p", project[3], "", "")]
            elif kind == "li" and key in ("education", "certifications") and len(cells) > 1:
                last = cells.pop() if len(cells) > 2 or re.search(r"\d{4}", cells[-1]) else ""
                new.append(("row", cells[0], "  |  ".join(cells[1:]), last))
            elif kind == "li" and key == "skills":
                new.append(("p", text, "", ""))
            elif kind == "p" and key == "skills" and len(cells) > 2:
                new.append(("comp", "  |  ".join(cells), "", ""))
            else:
                new.append((kind, text, "", ""))
        out.append((title, new))
    return out


# ------------------------------------------------------------- file names --
_LETTERS = str.maketrans({"ß": "ss", "ø": "o", "Ø": "O", "æ": "ae", "Æ": "Ae", "œ": "oe", "ł": "l", "Ł": "L", "đ": "d", "ð": "d",
                          "þ": "th", "&": "-and-"})


def plain(s):
    """Only letters, digits and hyphens: every system and job portal takes that."""
    s = unicodedata.normalize("NFKD", str(s or "").translate(_LETTERS))
    return re.sub(r"[^A-Za-z0-9]+", "-", re.sub(r"[\u0300-\u036f'’]", "", s)).strip("-")


def _short(s, n=40):
    s = plain(s)
    cut = s[:n + 1].rfind("-")
    return s if len(s) <= n else s[:cut if cut > 8 else n]


def clean_code(code):
    return re.sub(r"[\s_]+", "-", str(code or "").strip()).strip("-")


def _today():
    import run_schedule
    return run_schedule.today().isoformat()


def file_name(kind, code, company="", role=""):
    """The name of a Word file, from the settings file_name and letter_name. code = short company code (MH, MH-SDR)."""
    key, code, prefix = "letter_name" if kind == "letter" else "file_name", clean_code(code), C.file_prefix()
    pattern, std = str(C.cfg("resume").get(key) or ""), _standard()[key]
    if not pattern.strip() or pattern == std:
        return std.replace("{name}", prefix).replace("{code}", code) + ".docx"
    if "{code}" not in pattern and "{company}" not in pattern:
        pattern += "-{code}"  # else the file for one company would overwrite the file for another
    short, _, tag = code.partition("-")  # MH-SDR: a second role at the same company
    if "{role}" in pattern and role:
        code, tag = short, ""  # the name has the whole role
    val = {"name": plain(prefix), "code": code, "company": _short(company or code) + (f"-{tag}" if tag and "{code}" not in pattern else ""),
           "role": _short(role), "date": _today()}
    name = plain(re.sub(r"\{(\w+)\}", lambda m: val.get(m.group(1), ""), pattern))[:100].rstrip("-")
    return (name or std.replace("{name}", prefix).replace("{code}", code)) + ".docx"


def company_of(md_path):
    """The company from the name of the .md file: resumes_md/OliveFarm_v8.md -> OliveFarm."""
    return os.path.basename(str(md_path)).split("_")[0].split(".")[0]


# ---------------------------------------------------------------- command --
def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = C.add_client(argparse.ArgumentParser(description="How resumes and letters look now (python tools/config.py set resume...)."))
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    r = C.cfg("resume")
    out = {"template": r.get("template"), "resume": vars(spec("resume")), "letter": vars(spec("letter")),
           "sections": [{"k": s.get("k"), "name": s.get("l"), "on": s.get("on") is not False} for s in r.get("sections") or []],
           "contact": C.contact_line(), "files": {k: file_name(k, "ACM", "Acme", "Sales Rep") for k in ("resume", "letter")}}
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    for kind in ("resume", "letter"):
        s = spec(kind)
        paper = next(k for k, v in PAPER.items() if v == (s.width, s.height))
        print(f"{kind.capitalize():8} {s.font} {s.size['lp' if kind == 'letter' else 'p']:g} pt, {paper}, margins {s.top:g} and {s.side:g} cm, "
              f"lines {s.line or SPACE['normal'][0]:g}")
    if r.get("page") not in PAPER:
        print("Paper    by the country of the job: Letter in the US and Canada, A4 everywhere else")
    s = spec()
    print(f"Name     {s.size['name']:g} pt, {'left' if s.left else 'centre'}; contact line {s.size['contact']:g} pt: {out['contact']}")
    print(f"Headings {s.size['h']:g} pt{', capitals' if s.caps else ''}{', with a line' if s.rule else ''}, colour {s.color}")
    if s.rows:
        order = "the company first, in colour {0}, then the job title" if s.company else "the job title first with the dates, then the company in colour {0}"
        print(f"Jobs     {order.format(s.color2)}. A line 'Headline: ...' above the first section prints under the name")
    print("Sections " + ", ".join(x["name"] + ("" if x["on"] else " (off)") for x in out["sections"]))
    print(f"Files    {out['files']['resume']}, {out['files']['letter']} (example: company Acme, code ACM)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
