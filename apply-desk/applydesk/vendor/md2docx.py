"""Vendored from job-hunt-cloud/tools/md2docx.py (v5 resume renderer). Changes: input/output paths, name and contact
header are parameters (per client) instead of fixed constants. Layout, styles and keyword score are unchanged.
The 'Key Optimizations Summary' section stays in the .md only (notes, not resume content)."""
import re
import docx
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH

from . import docmeta

BLACK = RGBColor(0, 0, 0)
SKIP = {"key optimizations summary"}


def add_runs(p, text, size=10.5):
    # **bold** segments become bold runs
    for i, part in enumerate(re.split(r'\*\*(.+?)\*\*', text)):
        if part:
            r = p.add_run(part)
            r.bold = i % 2 == 1
            r.font.size = Pt(size)
            r.font.color.rgb = BLACK


def build(md_path, out_path, name, header):
    lines = open(md_path, encoding='utf-8').read().splitlines()
    d = docx.Document()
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
