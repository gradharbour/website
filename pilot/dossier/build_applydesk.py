"""Build the 15 local Apply Desk pairs without changing the frozen inputs."""
import argparse
import contextlib
import io
import importlib.util
import json
from pathlib import Path
import shutil
import os
import re
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apply-desk"))
from applydesk import core
from pypdf import PdfReader
import tailor


def render_pdf(path):
    if os.environ.get("PILOT_SKIP_PDF") == "1":
        return None, None
    if os.environ.get("PILOT_DOCKER_LIBREOFFICE") == "1":
        docx = Path(path)
        subprocess.run(["docker", "run", "--rm", "--network", "none", "-v",
                        f"{docx.parent}:/docs", "gradharbour-pilot-lo", "--headless",
                        "--convert-to", "pdf", "--outdir", "/docs", "/docs/" + docx.name],
                       check=True, capture_output=True, timeout=180)
        pdf = docx.with_suffix(".pdf")
        return str(pdf), len(PdfReader(pdf).pages)
    try:
        return native_pdf(path)
    except (OSError, subprocess.SubprocessError):
        return None, None


native_pdf = tailor.to_pdf


def use_selected_items(path):
    brief = (path / "brief.md").read_text(encoding="utf-8")
    chosen = []
    for section in ("Selected projects", "Selected extra items"):
        if "## " + section not in brief:
            continue
        block = brief.split("## " + section, 1)[1].split("\n## ", 1)[0]
        for line in block.splitlines():
            if line.startswith("- "):
                chosen.append(line.split(" (selection reason:", 1)[0])
    draft = path / "resume.md"
    content = draft.read_text(encoding="utf-8")
    content = re.sub(r"(?ms)^## Projects\n.*?(?=^## |\Z)", "", content).rstrip()
    if chosen:
        content += "\n\n## Projects\n" + "\n".join(chosen)
    draft.write_text(content + "\n", encoding="utf-8")


def run(label):
    global tailor, native_pdf
    if label == "baseline" and os.environ.get("PILOT_BASELINE_TAILOR"):
        spec = importlib.util.spec_from_file_location("pilot_original_tailor", os.environ["PILOT_BASELINE_TAILOR"])
        tailor = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tailor)
        native_pdf = tailor.to_pdf
    tailor.to_pdf = render_pdf
    pilot = ROOT / "pilot/dossier"
    customers = ROOT / "apply-desk/clients"
    with tempfile.TemporaryDirectory(prefix="grad-pilot-") as directory:
        sandbox = Path(directory)
        for i in range(1, 4):
            customer = f"demo-pilot-{i}"
            shutil.copytree(customers / customer, sandbox / customer)
            for j in range(1, 6):
                pair = f"pair-{(i - 1) * 5 + j:02d}"
                original = pilot / "out" / pair / "applydesk"
                output = original if label == "baseline" else original.parent / label
                advert = (pilot / "adverts" / f"advert-{j:02d}.txt").read_text(encoding="utf-8")
                role, employer = advert.splitlines()[0].split(" | ")
                path = sandbox / customer / "jobs" / pair
                path.mkdir(parents=True)
                (path / "jd.txt").write_text(advert.split("local scoring:\n", 1)[1], encoding="utf-8")
                rows = core.read_status(customer, directory)
                row = dict.fromkeys(core.STATUS_FIELDS, "")
                row.update(job_id=pair, company=employer, role=role, location="Ireland",
                           url=advert.splitlines()[1].removeprefix("Source: "), status="shortlisted", attempts="0")
                core.write_status(customer, rows + [row], directory)
                shutil.copyfile(original / "resume.md", path / "resume.md")
                output.mkdir(exist_ok=True)
                log = io.StringIO()
                start = time.perf_counter()
                with contextlib.redirect_stdout(log):
                    tailor.prep(customer, pair, directory)
                    if label != "baseline":
                        use_selected_items(path)
                        shutil.copyfile(path / "resume.md", output / "resume.md")
                    passed = tailor.build(customer, pair, directory)
                duration = time.perf_counter() - start
                audit = json.loads((path / "audit.json").read_text(encoding="utf-8"))
                cv = sandbox / customer / audit["cv_file"]
                shutil.copyfile(cv, output / ("cv" + cv.suffix))
                (output / "metrics.json").write_text(json.dumps({
                    "audit": audit["score"], "ats": audit["ats_hound"]["overall"],
                    "pages": audit["pages"], "passed": passed, "attempts": 1,
                    "prep_build_seconds": round(duration, 2),
                    "unsupported": audit.get("fact_guard"),
                    "notes": log.getvalue().splitlines()[-1].split(": ", 1)[-1] if not passed else "",
                }, indent=2) + "\n", encoding="utf-8")
                print(pair, passed, audit["score"], audit["ats_hound"]["overall"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("label", choices=["baseline", "regression"])
    run(parser.parse_args().label)
