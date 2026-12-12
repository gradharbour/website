"""Vendored from job-hunt-cloud/tools/pagecount.py (to_pdf reused by tailor.py). Change: the usage example names a
client's CV instead of the founder's own resume.
Page count + PDF export for a resume .docx, without Microsoft Word.
Uses LibreOffice (soffice) to convert to PDF, then counts pages with pypdf.
Usage: python applydesk/vendor/pagecount.py clients/<client-id>/jobs/<job_id>/<CV>.docx [--keep-pdf]
Exit code 1 if the resume is longer than 2 pages."""
import os, shutil, subprocess, sys, tempfile
from pypdf import PdfReader

def soffice():
    for c in ("soffice", "libreoffice", r"C:\Program Files\LibreOffice\program\soffice.exe"):
        if shutil.which(c) or os.path.exists(c):
            return c
    sys.exit("LibreOffice not found: run setup.sh (apt-get install -y libreoffice-writer)")

def to_pdf(docx_path, out_dir):
    subprocess.run([soffice(), "--headless", "--convert-to", "pdf", "--outdir", out_dir, docx_path],
                   check=True, capture_output=True, timeout=180)
    return os.path.join(out_dir, os.path.splitext(os.path.basename(docx_path))[0] + ".pdf")

if __name__ == "__main__":
    src = sys.argv[1]; keep = "--keep-pdf" in sys.argv
    out_dir = os.path.dirname(os.path.abspath(src)) if keep else tempfile.mkdtemp()
    pdf = to_pdf(os.path.abspath(src), out_dir)
    pages = len(PdfReader(pdf).pages)
    print(f"{os.path.basename(src)}: {pages} page(s)" + (f"  pdf: {pdf}" if keep else ""))
    sys.exit(0 if pages <= 2 else 1)
