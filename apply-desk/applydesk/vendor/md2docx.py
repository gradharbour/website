"""Vendored from job-hunt-cloud/tools/md2docx.py (v5 resume renderer). Changes: input/output paths, name and contact
header are parameters (per client) instead of fixed constants. Layout, styles and keyword score are unchanged.
The 'Key Optimizations Summary' section stays in the .md only (notes, not resume content).
Changed 16 Dec 2026 (company audit items 67 and 70): bullets are a plain text "•" in Calibri, not the Symbol-font
private character (ATS parsers read that as a box or "?"); an optional headline line under the name; an optional
template that orders the sections (graduate, senior, tech, standard); optional keywords that put each role's bullets
in order of fit with the job (the bullets themselves never change)."""
import re
import docx
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH

from . import docmeta

BLACK = RGBColor(0, 0, 0)
SKIP = {"key optimizations summary"}
# Section order per template. A section is known by its heading; others keep their place after the section before them.
ORDER = {"standard": ["summary", "skills", "experience", "projects", "education"],
         "graduate": ["summary", "education", "skills", "projects", "experience"],
         "senior": ["summary", "experience", "skills", "projects", "education"],
         "tech": ["summary", "skills", "experience", "projects", "education"]}


def kind(title):
    t = title.lower()
    for k, words in (("summary", ("summary", "profile", "about")), ("skills", ("skill",)), ("projects", ("project",)),
                     ("experience", ("experience", "employment", "work history", "career")), ("education", ("education", "qualification"))):
        if any(w in t for w in words):
            return k
    return None


def hits(text, keywords):
    t = text.lower()
    return sum(1 for k in keywords if re.search(r"(?<![a-z0-9])" + re.escape(k.lower()) + r"(?![a-z0-9])", t))


def arrange(lines, template=None, keywords=()):
    """The md lines with sections in the template's order and each role's bullets ordered by fit (stable)."""
    head, sections = [], []
    for ln in lines:
        if ln.startswith("## "):
            sections.append([ln])
        elif sections:
            sections[-1].append(ln)
        else:
            head.append(ln)
    notes = [s for s in sections if s[0][3:].strip().lower() in SKIP]
    sections = [s for s in sections if s[0][3:].strip().lower() not in SKIP]
    if template in ORDER:
        rank, last = [], -1.0
        for i, s in enumerate(sections):
            k = kind(s[0][3:])
            last = ORDER[template].index(k) if k in ORDER[template] else last + 0.001
            rank.append((last, i))
        sections = [sections[i] for _, i in sorted(rank)]
        if template == "tech":
            sections = [["## Technical Skills"] + s[1:] if s[0][3:].strip().lower() in ("key skills", "skills") else s for s in sections]
    if keywords:
        for s in sections:
            if kind(s[0][3:]) not in ("experience", "projects"):
                continue
            out, run = [s[0]], []
            for ln in s[1:] + [None]:
                if ln is not None and ln.startswith("- "):
                    run.append(ln)
                    continue
                out += sorted(run, key=lambda b: -hits(b, keywords))
                run = []
                if ln is not None:
                    out.append(ln)
            s[:] = out
    return head + [ln for s in sections + notes for ln in s]


def plain_bullets(d):
    """Word's built-in bullet uses the Symbol font's private character U+F0B7: make every bullet a real "•" in Calibri."""
    numbering = d.part.numbering_part.element
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    for lvl in numbering.iter(w + "lvlText"):
        if any(0xE000 <= ord(c) <= 0xF8FF for c in lvl.get(w + "val", "")):
            lvl.set(w + "val", "•")
    for fonts in numbering.iter(w + "rFonts"):
        for attr in ("ascii", "hAnsi", "cs", "eastAsia"):
            if fonts.get(w + attr) in ("Symbol", "Wingdings"):
                fonts.set(w + attr, "Calibri")


def add_runs(p, text, size=10.5):
    # **bold** segments become bold runs
    for i, part in enumerate(re.split(r'\*\*(.+?)\*\*', text)):
        if part:
            r = p.add_run(part)
            r.bold = i % 2 == 1
            r.font.size = Pt(size)
            r.font.color.rgb = BLACK


def build(md_path, out_path, name, header, template=None, headline="", keywords=()):
    lines = arrange(open(md_path, encoding='utf-8').read().splitlines(), template, keywords)
    d = docx.Document()
    plain_bullets(d)
    for s in d.sections:
        s.top_margin = s.bottom_margin = Cm(1.5)
        s.left_margin = s.right_margin = Cm(1.8)
        s.page_width, s.page_height = Cm(21.0), Cm(29.7)  # A4 (Irish standard)
    st = d.styles['Normal']
    st.font.name = 'Calibri'
    st.font.size = Pt(10.5)
    st.paragraph_format.space_after = Pt(2)

    p = d.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    add_runs(p, f"**{name.upper()}**", 16)
    if headline:
        p = d.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        add_runs(p, headline, 11)
    p = d.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    add_runs(p, header, 9.5)

    for ln in lines:
        ln = ln.rstrip()
        if not ln or ln.startswith('# '):  # the md's own title line is not resume content
            continue
        if ln.startswith('## '):
            title = ln[3:].strip()
            if title.lower() in SKIP:
                break  # notes start here: everything after is md-only (fit table, keyword map, gaps)
            p = d.add_paragraph()
            p.paragraph_format.space_before = Pt(8)
            p.paragraph_format.space_after = Pt(3)
            add_runs(p, f"**{title.upper()}**", 11.5)
            p.paragraph_format.keep_with_next = True
            pPr = p._p.get_or_add_pPr()  # thin rule under the heading
            bdr = docx.oxml.OxmlElement('w:pBdr'); b = docx.oxml.OxmlElement('w:bottom')
            for k, v in (('w:val', 'single'), ('w:sz', '6'), ('w:space', '1'), ('w:color', '000000')):
                b.set(docx.oxml.ns.qn(k), v)
            bdr.append(b); pPr.append(bdr)
        elif ln.startswith('- '):
            p = d.add_paragraph(style='List Bullet')
            p.paragraph_format.keep_together = True
            add_runs(p, ln[2:])
        else:
            p = d.add_paragraph()  # job title / project group line: never left alone at the bottom of a page
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.keep_with_next = True
            add_runs(p, ln)
    paras = d.paragraphs
    for i, par in enumerate(paras[:-1]):
        if par.style.name == 'List Bullet' and paras[i + 1].style.name == 'List Bullet':
            par.paragraph_format.keep_with_next = True
    d.save(out_path)
    docmeta.clean(out_path, name)  # no generator traces in metadata
    return out_path, '\n'.join(par.text for par in d.paragraphs)


def score(text, keywords):
    t = text.lower().replace('-', ' ')
    hit = [k for k in keywords if re.search(r'\b' + re.escape(k.lower().replace('-', ' ')), t)]
    return round(100 * len(hit) / len(keywords)), [k for k in keywords if k not in hit]
