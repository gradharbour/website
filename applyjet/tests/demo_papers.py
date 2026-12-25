"""The made-up client demo-nora with her Word files, for the tests. Word files are not kept in git, so they are built here:
her resumes and her letter from resumes_md/ with ApplyJet's own builders, and the CV she came with (profile/base_cv.docx).

  import demo_papers;  DEMO = demo_papers.folder()     a copy in a temporary folder, removed when the program ends

It needs python-docx, like the builders. No LibreOffice, no Word.
"""
import atexit, functools, os, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ID = "demo-nora"
BUILD = [("md2docx_v7.py", "FernwaySoftware_v8", "FS"), ("md2docx_v7.py", "TidewellAnalytics_v8", "TA"),
         ("letter2docx.py", "resumes_md/FernwaySoftware_DigitalMarketing_CoverLetter.md", "FS")]
CV = [("Title", "Nora Byrne"), ("Normal", "Cork, Ireland  |  +353 20 915 0147  |  nora.byrne@example.com  |  linkedin.com/in/nora-byrne-example"),
      ("Normal", "Digital marketing executive with three years of experience in email, social media and paid search."),
      ("Heading 1", "Experience"), ("Normal", "Digital Marketing Executive | Harbourline Foods, Cork | Mar 2024 - Present"),
      ("List Bullet", "Monthly and weekly newsletters in Mailchimp to 9,500 people"), ("List Bullet", "The company website in WordPress"),
      ("Normal", "Marketing Assistant | Quillstone Media, Cork | Sep 2022 - Feb 2024"),
      ("List Bullet", "More than 120 blog posts and web pages for clients"), ("Heading 1", "Education"),
      ("Normal", "BSc in Marketing | Lee Valley University, Cork | Sep 2018 - Jun 2022"), ("Heading 1", "Projects"),
      ("List Bullet", "Cork Coffee Map (2025): a map of 60 cafes with 1,200 visits a month"), ("Heading 1", "Skills"),
      ("List Bullet", "Mailchimp, Google Analytics, Google Ads, WordPress, Canva")]


def base_cv(path):
    import docx
    d = docx.Document()
    for style, words in CV:
        d.add_paragraph(words, style=style)
    d.core_properties.author = d.core_properties.last_modified_by = "Nora Byrne"
    d.core_properties.comments = ""
    d.save(path)


@functools.lru_cache(None)
def folder():
    top = os.path.realpath(tempfile.mkdtemp(prefix="applyjet-demo-"))
    atexit.register(shutil.rmtree, top, True)
    home = os.path.join(top, "clients", ID)
    shutil.copytree(os.path.join(ROOT, "clients", ID), home)
    os.makedirs(os.path.join(home, "resumes"), exist_ok=True)
    base_cv(os.path.join(home, "profile", "base_cv.docx"))
    env = {**{k: v for k, v in os.environ.items() if not k.startswith("APPLYJET_")}, "APPLYJET_CLIENTS": os.path.dirname(home),
           "APPLYJET_DB": os.path.join(top, "applyjet.db"), "APPLYJET_TODAY": "2026-12-21", "PYTHONUTF8": "1"}
    for tool, *words in BUILD:
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", tool), *words, "--client", ID], cwd=ROOT, env=env,
                           capture_output=True, text=True, encoding="utf-8")
        if r.returncode:
            raise RuntimeError(f"{tool} could not build the papers of {ID}:\n{r.stdout}{r.stderr}")
    return home


if __name__ == "__main__":
    for base, _, files in os.walk(folder()):
        for f in files:
            print(os.path.relpath(os.path.join(base, f), folder()).replace("\\", "/"))
