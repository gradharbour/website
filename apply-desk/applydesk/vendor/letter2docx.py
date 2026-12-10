"""Vendored from job-hunt-cloud/tools/letter2docx.py. Change: output path and author are parameters.
Builds a cover letter .docx from Markdown (plain paragraphs, **bold** allowed)."""
import re
import docx
from docx.shared import Pt, Cm, RGBColor

from . import docmeta


def build(md_path, out_path, author):
    text = open(md_path, encoding="utf-8").read().strip()
    d = docx.Document()
    for s in d.sections:
        s.top_margin = s.bottom_margin = Cm(2.2); s.left_margin = s.right_margin = Cm(2.4)
    st = d.styles["Normal"]; st.font.name = "Calibri"; st.font.size = Pt(11); st.paragraph_format.space_after = Pt(8)
    for bi, block in enumerate(re.split(r"\n\s*\n", text)):
        p = d.add_paragraph()
        lines = [l.strip().lstrip("# ") for l in block.splitlines() if l.strip()]
        # Header (first block) and sign-off keep their line breaks; body paragraphs are joined into one line
        keep = bi == 0 or lines[0].lower().startswith(("best", "kind regards", "regards", "thank", "sincerely", "yours"))
        for n, line in enumerate(lines if keep else [" ".join(lines)]):
            if n:
                p.add_run().add_break()
            for i, part in enumerate(re.split(r"\*\*(.+?)\*\*", line)):
                if part:
                    r = p.add_run(part); r.bold = i % 2 == 1; r.font.color.rgb = RGBColor(0, 0, 0)
    d.save(out_path)
    docmeta.clean(out_path, author, "Cover letter")
    return out_path
