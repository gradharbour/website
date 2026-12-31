"""Page count + PDF export for a resume .docx, without Microsoft Word.
Uses LibreOffice (soffice) to convert to PDF, then counts pages with pypdf.
Usage: python tools/pagecount.py resumes/<prefix>-<Code>.docx [--keep-pdf] [--client <id>]
Exit code 1 if the resume is longer than 2 pages."""
import hashlib, os, pathlib, shutil, subprocess, sys, tempfile
import ws
try:
    from pypdf import PdfReader
except BaseException:  # broken cryptography backend: count pages from the PDF directly
    import re
    class PdfReader:
        def __init__(self, path):
            data = open(path, "rb").read()
            self.pages = re.findall(rb"/Type\s*/Page[^s]", data)

OFFICE = ("soffice", "libreoffice", r"C:\Program Files\LibreOffice\program\soffice.exe", "/Applications/LibreOffice.app/Contents/MacOS/soffice")

def office():
    """The program LibreOffice on Windows, Mac or Linux, None when it is not there."""
    return next((c for c in OFFICE if shutil.which(c) or os.path.exists(c)), None)

def soffice():
    return office() or sys.exit("LibreOffice was not found. Install it from libreoffice.org (Linux: bash setup.sh).")

def office_home(cid):
    """LibreOffice's own settings folder for one client: two conversions at the same time need two of them. Its name is short, because
    LibreOffice writes 132 characters below it and a path in Windows ends at 260."""
    return os.path.join(tempfile.gettempdir(), "lo", hashlib.sha256(cid.encode()).hexdigest()[:8])

def to_pdf(docx_path, out_dir):
    ready, out = os.path.splitext(docx_path)[0] + ".pdf", os.path.join(out_dir, os.path.splitext(os.path.basename(docx_path))[0] + ".pdf")
    if os.path.isfile(ready) and ready != out and os.path.getmtime(ready) >= os.path.getmtime(docx_path):
        return shutil.copyfile(ready, out)
    own = [] if ws.client() == ws.ME else [f"-env:UserInstallation={pathlib.Path(office_home(ws.client())).as_uri()}"]
    for again in (True, False) if own else (False,):  # a settings folder that an interrupted run left behind stops it every time: once more, with a new one
        try:
            subprocess.run([soffice(), *own, "--headless", "--convert-to", "pdf", "--outdir", out_dir, docx_path],
                           check=True, capture_output=True, timeout=180)
            if os.path.isfile(out) or not again:
                break
        except subprocess.SubprocessError:
            if not again:
                raise
        shutil.rmtree(office_home(ws.client()), ignore_errors=True)
    return out

if __name__ == "__main__":
    args = ws.args()
    if not args or args[0] in ("-h", "--help"):
        print(__doc__); sys.exit(0 if args else 1)
    src = ws.find(args[0])
    if not os.path.isfile(src):
        sys.exit(f"There is no file {args[0]}.")
    keep = "--keep-pdf" in args
    out_dir = os.path.dirname(os.path.abspath(src)) if keep else tempfile.mkdtemp()
    try:
        pdf = to_pdf(os.path.abspath(src), out_dir)
        if not os.path.exists(pdf):
            raise OSError("it wrote no PDF")
    except (subprocess.SubprocessError, OSError) as e:
        why = f"code {e.returncode}" if isinstance(e, subprocess.CalledProcessError) else str(e)[:80]
        sys.exit(f"the pages could not be counted: LibreOffice did not start or did not finish ({why}). Repair LibreOffice, not the resume")
    pages = len(PdfReader(pdf).pages)
    print(f"{os.path.basename(src)}: {pages} page(s)" + (f"  pdf: {pdf}" if keep else ""))
    sys.exit(0 if pages <= 2 else 1)
