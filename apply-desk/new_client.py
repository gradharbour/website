"""Scaffold a client folder.

  python new_client.py <client-id> --name "First Last" [--candidate-id <GradHarbour candidate id>]

Creates clients/<client-id>/ with profile.md, record.md, base_resume.md, answers.md, status.csv and jobs/.
Fill every file from the client's own confirmed information before running find_jobs.py.
For LinkedIn Profile Optimisation clients, run `python linkedin.py new <client-id>` next (CLAUDE.md, "LinkedIn
optimisation").
"""
import argparse
import os
import re
import sys

from applydesk.core import CLIENTS, PERMISSION_TYPES, STATUS_FIELDS

PROFILE = """# Client profile: {name}
Keep one `key: value` per line. Lists use `;`. Permission details are self-declared by the client:
we copy them, we never judge them.

client_id: {cid}
platform_candidate_id: {candidate}
name: {name}
email:
phone:
city: Dublin, Ireland
linkedin:
targets: recruiting coordinator; talent acquisition coordinator
locations: Dublin; Ireland
remote_ok: yes
seniority: entry
max_years: 3
languages: English
skills: interview scheduling; candidate communications; Excel
permission_type: {ptype}
permission_end:
needs_sponsorship: no
boards: greenhouse:intercom; greenhouse:stripe; ashby:wayflyer
exclude_companies:
min_fit: 50
daily_cap: 5

<!-- platform_candidate_id + email: the client's GradHarbour candidate id and sign-in email (push/sync.py checks both).
seniority: entry | mid | senior. permission_type: one of {types}.
boards: kind:slug pairs (greenhouse, ashby, lever) or `default` for the shared list in applydesk/vendor/companies.py.
min_ats (optional): a keyword-match floor above the customer minimum of 60, e.g. `min_ats: 85` for the founder's own CV. -->
"""

RECORD = """# Official record: {name}
The truth source for every resume. Only facts the client confirmed in writing (email, call notes, uploaded CV,
LinkedIn). resume_audit.py reads the "Proof I can use" section: numbers and titles found here are verified;
anything on a line that says NOT confirmed is a red flag if it reaches a resume.

## Proof I can use
Titles: <Real Title (Company)>, <Real Title (Company)>
- <Real Title> | <Company> | <City> | <Mon YYYY> - <Mon YYYY>: <what they did, with confirmed numbers>
- Education: <Degree> | <Institution> | <YYYY>
- Skills: <tools and skills the client confirmed>

## NOT confirmed (do not use until the client confirms)
- <claims or numbers still waiting for proof>

## Source log
- <date>: <where each fact came from>
"""

BASE = """# Base resume: {name}
The client's current CV converted to Markdown (same section names md2docx expects). Tailored resumes start here
and may only use facts that are also in record.md.

## Summary
<two or three lines>

## Key Skills
- <group>: <skills>

## Experience
<Real Title> | <Company> | <City> | <Mon YYYY> - <Mon YYYY>
- <bullet>

## Education
<Degree> | <Institution> | <YYYY>
"""

ANSWERS = """# Standard application answers: {name}
Confirmed by the client on <date>. Use these words exactly in employer portals. Anything not listed here:
stop and ask the client (never guess, never agree to a declaration for them).

- Full name: {name}
- Email: <the client's job-search email>
- Phone:
- Address / city:
- LinkedIn:
- Right to work in Ireland (client's own words):
- Will you now or in future need sponsorship:
- Notice period / start date:
- Salary expectation:
- Willing to relocate:
- Pronouns (optional):
- Diversity questions: <client's choice, often "prefer not to say">
- Criminal convictions:
- How did you hear about us: Company careers site
"""


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("client_id")
    ap.add_argument("--name", required=True)
    ap.add_argument("--candidate-id", default="")
    ap.add_argument("--permission-type", default="", choices=PERMISSION_TYPES)
    ap.add_argument("--base", default=CLIENTS, help=argparse.SUPPRESS)
    a = ap.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,40}", a.client_id):
        sys.exit("client id: lowercase letters, digits and dashes")
    d = os.path.join(a.base, a.client_id)
    if os.path.exists(d):
        sys.exit(f"{d} already exists")
    os.makedirs(os.path.join(d, "jobs"))
    v = dict(name=a.name, cid=a.client_id, candidate=a.candidate_id, ptype=a.permission_type,
             types=", ".join(t for t in PERMISSION_TYPES if t))
    for fname, tpl in (("profile.md", PROFILE), ("record.md", RECORD), ("base_resume.md", BASE), ("answers.md", ANSWERS)):
        with open(os.path.join(d, fname), "w", encoding="utf-8") as f:
            f.write(tpl.format(**v))
    with open(os.path.join(d, "status.csv"), "w", encoding="utf-8", newline="") as f:
        f.write(",".join(STATUS_FIELDS) + "\n")
    print(f"created {d}\nnext: fill profile.md, record.md, base_resume.md, answers.md from the client's confirmed facts")


if __name__ == "__main__":
    main()
