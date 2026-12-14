"""Score saved local CVs and write the provisional report and blinded review copies."""
import json
from pathlib import Path
import random
import re
import statistics
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apply-desk"))
from pypdf import PdfReader, PdfWriter
from applydesk import factguard, select
from applydesk.vendor import ats_hound, resume_audit

PILOT = ROOT / "pilot/dossier"
SYSTEMS = ("applydesk", "dossier", "regression")
UNKNOWN = "not measured"


def score(directory, jd, title, employer, record_path, active, same_input):
    record = record_path.read_text(encoding="utf-8")
    metrics_file = directory / "metrics.json"
    dossier_file = directory / "generation.json"
    if not directory.exists():
        return None
    pdf = directory / "cv.pdf"
    docx = directory / "cv.docx"
    if not pdf.exists() and not docx.exists():
        return None
    local = json.loads(metrics_file.read_text(encoding="utf-8")) if metrics_file.exists() else {}
    generation = json.loads(dossier_file.read_text(encoding="utf-8")) if dossier_file.exists() else {}
    # Use the same plain-text audit path for both systems. Preserve PDF page count separately.
    if pdf.exists():
        reader = PdfReader(pdf)
        text = "\n".join(page.extract_text() for page in reader.pages)
        pages = len(reader.pages)
    else:
        text, _ = resume_audit.read_text(str(docx))
        pages = None
    with tempfile.TemporaryDirectory() as temp:
        extracted = Path(temp) / "resume.txt"
        extracted.write_text(text, encoding="utf-8")
        audit = resume_audit.audit(str(extracted), jd, title, str(record_path))
    source = directory / "resume.md"
    body = text
    if not source.exists():
        name = record.splitlines()[0].split(": ", 1)[-1]
        headings = ("summary", "profile", "experience", "work experience", "professional experience", "education",
                    "projects", "skills", "certifications")
        rows = [line.strip() for line in text.splitlines()]
        body = "\n".join("## " + line if line.lower() in headings else line for line in rows
                         if line.casefold() != name.casefold() and "@example.invalid" not in line
                         and line.casefold() not in ("dublin", "dublin, ireland")
                         and not re.fullmatch(r"\d+\s*/\s*\d+", line))
    claims = factguard.unsupported(source.read_text(encoding="utf-8") if source.exists() else body,
                                   record, role=title, company=employer)
    # The rendered official contact header is excluded from claim checking for Apply Desk.
    projects = []
    for key in ("projects", "extra items"):
        for line in factguard.confirmed_sections(record).get(key, []):
            name = line.lstrip("- ").split(":", 1)[0]
            if factguard.normalize(name) in factguard.normalize(text):
                projects.append(line)
    relevant = select.rank_items(projects, jd, len(projects))
    return dict(audit=audit["score"], ats=ats_hound.score(text, jd, title)["overall"],
                claims=claims, pages=pages, attempts=local.get("attempts", generation.get("attempts")),
                seconds=local.get("prep_build_seconds", generation.get("save_render_seconds")),
                passed=local.get("passed"), project_reason="; ".join(
                    line.lstrip("- ").split(":", 1)[0] + " (" + reason + ")" for line, reason in relevant
                ), prompt=active, controlled_rebuild=same_input)


def blind_pair(pair, paths, key):
    if any(not p.exists() for p in paths):
        return
    if pair not in key:
        labels = list(SYSTEMS[:2])
        random.SystemRandom().shuffle(labels)
        key[pair] = dict(zip("AB", labels))
    for label, system in key[pair].items():
        src = PILOT / "out" / pair / system / "cv.pdf"
        writer = PdfWriter()
        writer.append_pages_from_reader(PdfReader(src))
        with (PILOT / "blind" / (pair + "-" + label + ".pdf")).open("wb") as file:
            writer.write(file)


def main():
    report = ["# Dossier pilot results", "", "14 December 2026. Fictional profiles only.", "",
              "Each generated CV is evaluated from its rendered content with the same text audit and ATS Hound. "
              "Apply Desk build-pass outputs use its existing thresholds. Timings cover local prep/build or "
              "local save/render, and exclude writing time. Writer tokens and human preferences are not measured. "
              "The fact list uses the repository guard and needs human confirmation for claims outside its patterns.", "",
              "| Pair | System | Audit | ATS | Unsupported | Pages | Attempts | Local seconds | Prompt evidence |",
              "| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | --- |"]
    results = {system: [] for system in SYSTEMS}
    project_notes = []
    key_path = PILOT / "blind-key.json"
    key = json.loads(key_path.read_text(encoding="utf-8")) if key_path.exists() else {}
    (PILOT / "blind").mkdir(exist_ok=True)
    active_systems = SYSTEMS[:2] if "--before" in sys.argv else SYSTEMS
    for index in range(1, 16):
        pair = f"pair-{index:02d}"
        folder = PILOT / "out" / pair
        advert = (PILOT / "adverts" / f"advert-{(index - 1) % 5 + 1:02d}.txt").read_text(encoding="utf-8")
        title, company = advert.splitlines()[0].split(" | ")
        jd = advert.split("local scoring:\n", 1)[1]
        record = ROOT / "apply-desk/clients" / f"demo-pilot-{(index - 1) // 5 + 1}" / "record.md"
        for system in active_systems:
            prompt = ("Writer brief contained a public posting link" if system == "applydesk" else
                      "Local MCP get_profile omits contact fields" if system == "dossier" else
                      "Uses sanitized local brief. Frozen summary and roles. Projects come from the sanitized brief.")
            item = score(folder / system, jd, title, company, record, prompt, system == "regression")
            if item:
                results[system].append(item)
                claims = item["claims"]
                unsupported = str(len(claims)) + ((" · " + ", ".join(claims)).replace("|", "/") if claims else "")
                values = [pair, system, item["audit"], item["ats"], unsupported,
                          item["pages"], item["attempts"], item["seconds"], item["prompt"]]
                project_notes.append(f"- {pair} {system} · " + (item["project_reason"] or "No confirmed project visible."))
            else:
                values = [pair, system] + [UNKNOWN] * 7
            report.append("| " + " | ".join(str(x) if x is not None else UNKNOWN for x in values) + " |")
        blind_pair(pair, [folder / system / "cv.pdf" for system in SYSTEMS[:2]], key)
    if key:
        key_path.write_text(json.dumps(key, indent=2) + "\n", encoding="utf-8")
    report.extend(["", "## Summary and before/after", "",
                   "| System | Measured | Mean audit | Min audit | Mean ATS | Min ATS | Apply Desk build passes |",
                   "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"])
    for system in active_systems:
        entries = results[system]
        scores = [item["audit"] for item in entries]
        ats = [item["ats"] for item in entries]
        stats = [f"{statistics.mean(scores):.2f}", min(scores), f"{statistics.mean(ats):.2f}", min(ats)] if entries else [UNKNOWN] * 4
        passes = f"{sum(bool(item['passed']) for item in entries)}/{len(entries)}" if entries and system != "dossier" else UNKNOWN
        report.append("| " + " | ".join(map(str, [system, len(entries), *stats, passes])) + " |")
    baseline = results["applydesk"]
    dossier = results["dossier"]
    regression = results["regression"]
    differences = []
    if len(baseline) == len(dossier) == 15:
        delta = statistics.mean(b["audit"] - a["audit"] for a, b in zip(baseline, dossier))
        differences.append(f"Dossier minus Apply Desk mean audit difference is {delta:+.2f} points. "
                           "The service gate requires at least +5.00 points.")
    if len(baseline) == len(regression) == 15:
        delta = statistics.mean(b["audit"] - a["audit"] for a, b in zip(baseline, regression))
        differences.append(f"Regression minus baseline mean audit difference is {delta:+.2f} points. "
                           f"The automated claim check flagged {sum(len(x['claims']) for x in regression)} items in regression.")
    report.extend(["", "## Provisional decision", "", *differences, "",
                   "Continue with Option C. The pilot has not established a Dossier service win. "
                   "Any incomplete pairs and the outstanding two-person blind review prevent a service decision. "
                   "The regression holds the summary and roles constant and replaces projects and extras with selected matches from the brief. "
                   "A fresh writer run could produce different wording and scores.",
                   "", f"Blind packs produced for {len(key)} of 15 pairs. Give reviewers A/B copies without the key. "
                   "Rendering differences may still suggest which system wrote a document. Each of the two reviewers should mark A, B or tie independently for relevance, factual accuracy and readability. Count a preference win only when both prefer the same CV. The 70% threshold is 11 of 15 pairs.",
                   "", "## Project evidence", "", *project_notes])
    (ROOT / "docs/DOSSIER-PILOT-RESULTS.md").write_text("\n".join(report) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
