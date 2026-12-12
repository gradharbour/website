"""LinkedIn profile optimisation for one client: a fixed 12-part score out of 100 for the profile before and after the
rewrite, and the LinkedIn deliverable that push/sync.py sends to GradHarbour (the client sees both scores there).

  python linkedin.py new     <client-id>                 # linkedin/before.md and after.md templates
  python linkedin.py score   <client-id> [before|after]  # the score by part and what loses points (writes nothing)
  python linkedin.py start   <client-id>                 # deliverables/linkedin.json: in progress, with the before score
  python linkedin.py deliver <client-id> [--note TEXT] [--file-url https://...]
                                                         # checks the rewrite; deliverables/linkedin.json: delivered
  python linkedin.py report  <client-id>                 # linkedin/report.md for the team

before.md is the client's profile as it was when the work started. after.md is the profile once the client has made
the changes: read their public profile, never sign in to their LinkedIn. Each file has `key: value` facts the team
checks by eye, then the profile text under ## Headline, ## About, ## Current role and ## Experience.

The 12 parts and their points follow the li-profile rubric (rubric.json 1.0 of the linkedin-agent skill). Every check
here is a fixed rule, so the same file always gets the same score and a re-run sends nothing new. Deliver rule: after
80+ and above before; every number in the new text is in record.md's "Proof I can use" and every job title is a
record.md title; the humanise check is clean; no permission, visa or personal details; the text fits LinkedIn's limits.
"""
import argparse
import datetime as dt
import json
import os
import re
import sys

from applydesk import core, sync
from applydesk.vendor import humanize_check, resume_audit

PASS = 80                      # after score the deliverable needs
HEADLINE_MAX, ABOUT_MAX = 220, 2600  # LinkedIn's own limits
PARTS = (("headline", "Headline", 12), ("about_open", "About: first lines", 10), ("about_body", "About: body", 10),
         ("featured", "Featured", 8), ("banner", "Banner", 6), ("photo", "Photo", 6), ("current_role", "Current role", 10),
         ("experience_depth", "Experience depth", 8), ("skills", "Skills", 6), ("recommendations", "Recommendations", 8),
         ("activity", "Activity", 10), ("contact", "Contact", 6))
YES_NO = ("banner_custom", "banner_positioning", "banner_contact", "photo", "photo_recent", "photo_face", "custom_url",
          "contact_link", "same_handle")
COUNTS = {"featured": 50, "recommendations": 500, "top_skills_endorsed": 3}
FACTS = ("date",) + YES_NO + tuple(COUNTS) + ("top_skills", "last_activity")
SECTIONS = ("headline", "about", "current role", "experience")
OPENING = 200  # characters of About shown before "see more"
CLICHES = ("passionate", "results-driven", "results driven", "dynamic", "seasoned", "self-starter", "hard-working",
           "hardworking", "motivated", "enthusiastic", "detail-oriented", "team player", "go-getter")
YOU = re.compile(r"\b(?:you|your|you're|you'll|you've)\b", re.I)
AUDIENCE = re.compile(r"\b(?:help|helps|helping|for|so)\b", re.I)
NEXT_STEP = re.compile(r"\b(?:message me|email|get in touch|contact|book|reach me|reach out|send me|connect)\b", re.I)
DUTIES = re.compile(r"\b(responsible for|duties include|duties included|tasked with|in charge of|worked on)\b", re.I)
ROLE = re.compile(r"^(.+?)\s*\|\s*(.+?)\s*\|\s*(.+?)$")
PERSONAL = [(p, what) for p, what in resume_audit.PERSONAL if what != "photo"]


def folder(client_id, base=None):
    return os.path.join(core.client_dir(client_id, base), "linkedin")


def _role(line, year):
    """{title, company, dates, end_year, lines} from 'Title | Company | dates'. None when the line is not that."""
    m = ROLE.match(line.strip().lstrip("#").strip())
    if not m:
        return None
    dates = m.group(3)
    years = re.findall(r"(?:19|20)\d{2}", dates)
    end = year if re.search(r"present|now|current", dates, re.I) else int(years[-1]) if years else None
    return {"title": m.group(1), "company": m.group(2), "dates": dates, "end_year": end, "lines": [], "scope": [], "bullets": []}


def read_snapshot(path):
    """{facts, text: {section: text}, current, roles} from before.md or after.md. SystemExit naming every problem."""
    if not os.path.isfile(path):
        sys.exit(f"{path} is missing: run python linkedin.py new <client-id> and fill it in")
    raw = re.sub(r"<!--.*?-->", "", open(path, encoding="utf-8").read(), flags=re.S)
    values, text, section, problems = {}, {s: [] for s in SECTIONS}, None, []
    for line in raw.splitlines():
        head = re.match(r"^##\s+(.+?)\s*$", line)
        if head:
            section = head.group(1).lower()
            if section not in text:
                problems.append(f"unknown section ## {head.group(1)} (the sections are ## Headline, ## About, ## Current role, ## Experience)")
                section = "?"
            continue
        if section == "?":
            continue
        if section:
            text[section].append(line.rstrip())
            continue
        m = re.match(r"^([a-z_]+):\s*(.*?)\s*$", line)
        if m:
            values[m.group(1)] = m.group(2)
        elif line.strip() and not line.startswith("# "):
            problems.append(f"not a `key: value` fact: {line.strip()[:60]}")
    facts = {}
    for key in sorted(set(values) - set(FACTS)):
        problems.append(f"unknown fact {key}")
    try:
        facts["date"] = dt.date.fromisoformat(values.get("date", ""))
    except ValueError:
        problems.append("date: the day the profile was read, as YYYY-MM-DD")
    for key in YES_NO:
        v = values.get(key, "").lower()
        if v not in ("yes", "no"):
            problems.append(f"{key}: write yes or no")
        facts[key] = v == "yes"
    for key, top in COUNTS.items():
        v = values.get(key, "")
        if not v.isdigit() or int(v) > top:
            problems.append(f"{key}: a whole number from 0 to {top}")
        facts[key] = int(v) if v.isdigit() else 0
    facts["top_skills"] = core.split_list(values.get("top_skills", ""))
    if len(facts["top_skills"]) > 3:
        problems.append("top_skills: list only the first three skills shown")
    if facts["top_skills_endorsed"] > len(facts["top_skills"]):
        problems.append("top_skills_endorsed: more endorsed skills than top skills listed")
    last = values.get("last_activity", "")
    facts["last_activity"] = None
    if last.lower() != "none":
        try:
            facts["last_activity"] = dt.date.fromisoformat(last)
            if facts.get("date") and facts["last_activity"] > facts["date"]:
                problems.append("last_activity: after the date the profile was read")
        except ValueError:
            problems.append("last_activity: the date of the last post or comment (YYYY-MM-DD), or none")
    if problems:
        sys.exit(f"{path}:\n  " + "\n  ".join(problems))
    snap = {"path": path, "facts": facts, "text": {k: "\n".join(v).strip() for k, v in text.items()}, "current": None, "roles": []}
    year = facts["date"].year
    lines = [x for x in snap["text"]["current role"].splitlines() if x.strip()]
    if lines:
        snap["current"] = _role(lines[0], year)
        if not snap["current"]:
            sys.exit(f"{path}: the first line of ## Current role must be `Title | Company | dates`")
        for x in lines[1:]:
            (snap["current"]["bullets"] if x.lstrip().startswith("- ") else snap["current"]["scope"]).append(x.strip())
    for x in (x for x in snap["text"]["experience"].splitlines() if x.strip()):
        if x.startswith("### "):
            role = _role(x, year)
            if not role:
                sys.exit(f"{path}: each earlier role in ## Experience starts `### Title | Company | dates`")
            snap["roles"].append(role)
        elif not snap["roles"]:
            sys.exit(f"{path}: text under ## Experience before its first `### Title | Company | dates` role")
        else:
            snap["roles"][-1]["lines"].append(x.strip())
    return snap


def _plain(text):
    return " ".join(re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).split())


def _flags(facts, items):
    pts, miss = 0, []
    for key, points, why, needs in items:
        if facts[key] and (not needs or facts[needs]):
            pts += points
        else:
            miss.append(why)
    return pts, miss


def score(snap, profile):
    """{part id: (points, [what loses points])} for the 12 parts."""
    f, t, cur, roles = snap["facts"], snap["text"], snap["current"], snap["roles"]
    out = {}
    # headline (12): who it helps, a number as proof, the space LinkedIn gives (220 characters), not the job title alone
    h = " ".join(t["headline"].split())
    if not h:
        out["headline"] = (0, ["no headline"])
    elif cur and _plain(h) == _plain(cur["title"]):
        out["headline"] = (0, ["the headline is only the job title"])
    else:
        pts, miss = 0, []
        if len(h) > HEADLINE_MAX:
            miss.append(f"{len(h)} characters: over LinkedIn's {HEADLINE_MAX}")
        elif len(h) >= 120:
            pts += 4
        else:
            pts += 2 if len(h) >= 60 else 0
            miss.append(f"uses {len(h)} of {HEADLINE_MAX} characters (120+ for full points)")
        if re.search(r"\d", h):
            pts += 4
        else:
            miss.append("no number as proof")
        if AUDIENCE.search(h):
            pts += 4
        else:
            miss.append("does not say who it helps or what changes for them")
        out["headline"] = (pts, miss)
    # about (10 + 10): the first lines name the reader's problem; the body talks to one reader, with proof and a next step
    about = t["about"]
    flat = " ".join(about.split())
    if not flat:
        out["about_open"] = out["about_body"] = (0, ["no About section"])
    else:
        opening, pts, miss = flat[:OPENING], 0, []
        first = (profile.get("name") or "").split()[:1]
        if first and re.search(rf"\b{re.escape(first[0])}\b", opening, re.I):
            miss.append("opens with the client's own name or a bio about them")
        else:
            pts += 4
        found = [c for c in CLICHES if c in opening.lower()]
        if found:
            miss.append("cliché in the first lines: " + ", ".join(found))
        else:
            pts += 3
        if YOU.search(opening):
            pts += 3
        else:
            miss.append("the first lines do not speak to the reader (no 'you')")
        out["about_open"] = (pts, miss)
        pts, miss, yous = 0, [], len(YOU.findall(flat))
        if yous >= 3:
            pts += 3
        else:
            pts += 1 if yous else 0
            miss.append(f"'you' {yous} time(s): write to one reader (3+ for full points)")
        if re.search(r"\d", flat):
            pts += 3
        else:
            miss.append("no number as proof")
        if 300 <= len(about) <= 1400:
            pts += 2
        else:
            miss.append(f"{len(about)} characters (300 to 1,400 for full points)")
        if NEXT_STEP.search(flat[-200:]):
            pts += 2
        else:
            miss.append("does not end with what to do next (message, email or book)")
        out["about_body"] = (pts, miss)
    n = f["featured"]
    out["featured"] = (8 if n >= 3 else 5 if n == 2 else 3 if n == 1 else 0, [] if n >= 3 else [f"{n} of 3 featured items"])
    out["banner"] = _flags(f, [("banner_custom", 2, "LinkedIn's default or a stock banner", None),
                               ("banner_positioning", 2, "no positioning line on the banner", "banner_custom"),
                               ("banner_contact", 2, "no way to reach the client on the banner", "banner_custom")])
    out["photo"] = _flags(f, [("photo", 2, "no photo", None), ("photo_recent", 2, "photo older than two years", "photo"),
                              ("photo_face", 2, "face does not fill the frame, or the background distracts", "photo")])
    # current role (10): one line of scope, two or three outcome bullets with numbers, no duties
    if not cur:
        out["current_role"] = (0, ["no current or latest role"])
    else:
        pts, miss = 0, []
        if cur["scope"]:
            pts += 2
        else:
            miss.append("no one-line scope under the title")
        outcomes = [b for b in cur["bullets"] if re.search(r"\d", b)]
        if len(outcomes) >= 2:
            pts += 6
        else:
            pts += 3 if outcomes else 0
            miss.append(f"{len(outcomes)} outcome bullet(s) with a number (2 to 3 for full points)")
        duties = sorted({m.group(1).lower() for x in cur["scope"] + cur["bullets"] for m in DUTIES.finditer(x)})
        if duties:
            miss.append("duties, not outcomes: " + ", ".join(duties))
        else:
            pts += 2
        out["current_role"] = (pts, miss)
    # experience depth (8): the role before the current one has detail; roles that ended over ten years ago take one line
    pts, miss = 0, []
    if not roles:
        miss.append("no earlier role under Experience")
    elif len(roles[0]["lines"]) >= 2:
        pts += 4
    else:
        pts += 2 if roles[0]["lines"] else 0
        miss.append(f"the role before the current one has {len(roles[0]['lines'])} line(s) of detail (2+ for full points)")
    old = [r["title"] for r in roles if r["end_year"] and r["end_year"] <= f["date"].year - 10 and len(r["lines"]) > 1]
    if old:
        miss.append("roles that ended over ten years ago take one line each: " + ", ".join(old))
    else:
        pts += 4
    out["experience_depth"] = (pts, miss)
    # skills (6): three top skills, the ones the client wants to be hired for (profile.md skills), endorsed
    top, wanted = f["top_skills"], {x.lower() for x in profile.get("skills") or []}
    pts, miss = 0, []
    if len(top) == 3:
        pts += 2
    else:
        miss.append(f"{len(top)} of 3 top skills")
    other = [x for x in top if x.lower() not in wanted]
    hits = len(top) - len(other)
    if not wanted:
        miss.append("profile.md lists no skills to compare the top skills with")
    elif hits == 3:
        pts += 2
    else:
        pts += 1 if hits == 2 else 0
        miss.append("top skills that are not the client's target skills: " + (", ".join(other) or "too few listed"))
    e = f["top_skills_endorsed"]
    if e == 3:
        pts += 2
    else:
        pts += 1 if e else 0
        miss.append(f"{e} of 3 top skills endorsed")
    out["skills"] = (pts, miss)
    n = f["recommendations"]
    out["recommendations"] = (8 if n >= 3 else 5 if n == 2 else 3 if n == 1 else 0,
                              [] if n >= 3 else [f"{n} of 3 recent recommendations"])
    last = f["last_activity"]
    if last is None:
        out["activity"] = (0, ["no posts or comments"])
    else:
        days = (f["date"] - last).days
        out["activity"] = (10, []) if days <= 7 else (
            5 if days <= 30 else 0, [f"last post or comment {days} days before {f['date']} (7 or fewer for full points)"])
    out["contact"] = _flags(f, [("custom_url", 2, "no custom profile URL", None),
                                ("contact_link", 2, "no email or booking link in Contact info", None),
                                ("same_handle", 2, "not the same handle as the client's other profiles", None)])
    return out


def total(scores):
    return sum(points for points, _ in scores.values())


def numbers(text):
    """Numbers in profile text that need proof, found the way resume_audit.py finds them in a CV (contact details,
    dates, years and durations left out)."""
    clean = re.sub(r"\+?\d[\d\s()-]{7,}\d|[\w.+-]+@[\w.-]+|https?://\S+|\b\w+\.(?:com|ie|io|net)\S*", " ", text)
    clean = re.sub(r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{4}", " ", clean, flags=re.I)
    clean = re.sub(r"\b\d+\+?\s*(?:years?|yrs?|months?|pages?|weeks?)\b|\bq[1-4]\b|\b(?:19|20)\d{2}\b", " ", clean, flags=re.I)
    found = {resume_audit.norm_num(x) for x in resume_audit.NUM.findall(clean) if re.search(r"\d", x)}
    return {x for x in found if not re.fullmatch(r"\+?\d{6,}|[1-9]", x)}


def profile_text(snap):
    """The written parts of the profile as Markdown (headline, about, current role, experience)."""
    return "\n\n".join(f"## {name.title()}\n{snap['text'][name]}" for name in SECTIONS if snap["text"][name])


def problems(client_id, before, after, base=None):
    """Why the rewrite cannot be delivered yet ([] when it can)."""
    profile = core.read_profile(client_id, base)
    b, a = total(score(before, profile)), total(score(after, profile))
    out = []
    if a < PASS:
        out.append(f"after score {a} is below {PASS}")
    if a <= b:
        out.append(f"after score {a} is not above the before score {b}")
    if after["facts"]["date"] < before["facts"]["date"]:
        out.append("after.md was read before before.md")
    headline, about = " ".join(after["text"]["headline"].split()), after["text"]["about"]
    if len(headline) > HEADLINE_MAX:
        out.append(f"headline is {len(headline)} characters (LinkedIn takes {HEADLINE_MAX})")
    if len(about) > ABOUT_MAX:
        out.append(f"About is {len(about)} characters (LinkedIn takes {ABOUT_MAX})")
    text = profile_text(after)
    facts = resume_audit.load_facts(os.path.join(core.client_dir(client_id, base), "record.md"))
    if not facts:
        out.append("record.md is missing: the truth check needs the client's official record")
    else:
        nums = numbers(text)
        bad = sorted(nums & facts["unconfirmed"])
        unknown = sorted(nums - facts["verified"] - facts["unconfirmed"])
        if bad:
            out.append("marked NOT confirmed in record.md: " + ", ".join(bad))
        if unknown:
            out.append("numbers not in record.md's Proof I can use: " + ", ".join(unknown))
        known = {_plain(x) for x in facts["titles"]}
        titles = [r["title"] for r in ([after["current"]] if after["current"] else []) + after["roles"]]
        wrong = [x for x in titles if _plain(x) not in known]
        if wrong:
            out.append("job titles that are not record.md titles: " + ", ".join(wrong))
    low = text.lower()
    out += [f"remove {what} from the profile text (the client adds it themselves if they want it)"
            for pat, what in PERSONAL if re.search(pat, low)]
    out += [f"humanise: {x}" for x in humanize_check.check(text) if x != 'uses "I"']  # LinkedIn is written as "I"
    return out


def parts(before_scores, after_scores=None):
    return [{"id": pid, "label": label, "max": top, "before": before_scores[pid][0],
             "after": after_scores[pid][0] if after_scores else None} for pid, label, top in PARTS]


def _paths(client_id, base):
    d = folder(client_id, base)
    return os.path.join(d, "before.md"), os.path.join(d, "after.md")


def _saved(client_id, base):
    path = sync.deliverable_path(core.client_dir(client_id, base), "linkedin")
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def show(title, scores):
    lines = [f"{title}: {total(scores)} / 100"]
    for pid, label, top in PARTS:
        points, miss = scores[pid]
        lines.append(f"  {label:<20} {points:>2}/{top:<2}" + (f"  {'; '.join(miss)}" if miss else ""))
    return "\n".join(lines)


def cmd_score(client_id, which=None, base=None):
    profile = core.read_profile(client_id, base)
    before, after = _paths(client_id, base)
    todo = [w for w in ("before", "after") if (which or w) == w and (which or os.path.isfile({"before": before, "after": after}[w]))]
    if not todo:
        sys.exit(f"no {before} or {after} yet: run python linkedin.py new {client_id}")
    for w in todo:
        print(show(w.title(), score(read_snapshot({"before": before, "after": after}[w]), profile)))
    return True


def cmd_start(client_id, base=None):
    profile = core.read_profile(client_id, base)
    if _saved(client_id, base).get("status") == "delivered":
        sys.exit("the LinkedIn rewrite was already delivered: change after.md and run deliver again")
    b = score(read_snapshot(_paths(client_id, base)[0]), profile)
    path = sync.save_deliverable(core.client_dir(client_id, base),
                                 {"service": "linkedin", "status": "in_progress", "scoreBefore": total(b), "detail": {"parts": parts(b)}})
    print(show("Before", b))
    print(f"\n{path}: in progress, before score {total(b)}. Send it with python push/sync.py {client_id}")
    return True


def cmd_deliver(client_id, note=None, file_url=None, base=None):
    profile = core.read_profile(client_id, base)
    before, after = (read_snapshot(p) for p in _paths(client_id, base))
    b, a = score(before, profile), score(after, profile)
    print(show("Before", b) + "\n\n" + show("After", a))
    why = problems(client_id, before, after, base)
    if why:
        print("\nFIX: " + "\n     ".join(why))
        return False
    rec = {"service": "linkedin", "status": "delivered", "score": total(a), "scoreBefore": total(b),
           "detail": {"parts": parts(b, a)}}
    if note is not None:
        rec["note"] = note.strip()
    if file_url is not None:
        rec["fileUrl"] = file_url.strip()
    try:
        path = sync.save_deliverable(core.client_dir(client_id, base), rec)
    except ValueError as e:
        sys.exit(f"not saved: {e}")
    print(f"\nPASS: {path}: delivered, {total(b)} before, {total(a)} now. Send it with python push/sync.py {client_id}")
    return True


def cmd_report(client_id, base=None):
    profile = core.read_profile(client_id, base)
    before_path, after_path = _paths(client_id, base)
    before = read_snapshot(before_path)
    after = read_snapshot(after_path) if os.path.isfile(after_path) else None
    b = score(before, profile)
    a = score(after, profile) if after else None
    md = [f"# LinkedIn profile score: {profile.get('name', client_id)}", "",
          f"Before ({before['facts']['date']}): {total(b)} / 100." + (f" After ({after['facts']['date']}): {total(a)} / 100." if a else ""),
          "", "| Part | Points | Before | After | What still loses points |", "|---|---|---|---|---|"]
    for pid, label, top in PARTS:
        miss = (a or b)[pid][1]
        md.append(f"| {label} | {top} | {b[pid][0]} | {a[pid][0] if a else '-'} | {'; '.join(miss) or '-'} |")
    if after:
        why = problems(client_id, before, after, base)
        md += ["", "## Ready to deliver", "Yes: run python linkedin.py deliver." if not why else "Not yet:"] + [f"- {x}" for x in why]
    md += ["", "Fixed rules, 12 parts (linkedin.py). A guide to the profile's strength, not a promise of views or offers."]
    path = os.path.join(folder(client_id, base), "report.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(md) + "\n")
    print(path)
    return True


TEMPLATE = """# LinkedIn profile: {name} ({which})
<!-- {help}
Facts: check each one on the client's public LinkedIn profile, by eye. Never sign in to their LinkedIn.
date: the day you read the profile (YYYY-MM-DD); activity is counted back from it.
yes or no: banner_custom (not LinkedIn's default or a stock photo), banner_positioning (one line saying what they do),
banner_contact (a way to reach them on the banner), photo, photo_recent (taken in the last two years), photo_face (face
fills most of the frame, eyes visible, plain background), custom_url (linkedin.com/in/<their name>), contact_link (a
working email or booking link in Contact info), same_handle (the same handle as their other public profiles).
Whole numbers: featured (items in Featured), recommendations (received in the last two years, naming an outcome),
top_skills_endorsed (how many of the top three skills are endorsed).
top_skills: the first three skills shown, separated by ;. last_activity: the date of their last post or comment, or none.
Text: Current role starts with `Title | Company | dates`, then one line of scope, then "- " bullets. Experience lists
each earlier role, latest first, as `### Title | Company | dates` with its lines under it. -->
date:
banner_custom:
banner_positioning:
banner_contact:
photo:
photo_recent:
photo_face:
featured:
top_skills:
top_skills_endorsed:
recommendations:
last_activity:
custom_url:
contact_link:
same_handle:

## Headline

## About

## Current role

## Experience
"""
HELP = {"before": "The profile as it was when the work started. Copy the text exactly as it was.",
        "after": "The live profile once the client has made the changes. Copy the text as it now reads."}


def cmd_new(client_id, base=None):
    profile = core.read_profile(client_id, base)
    d = folder(client_id, base)
    os.makedirs(d, exist_ok=True)
    for which, path in zip(("before", "after"), _paths(client_id, base)):
        if os.path.exists(path):
            print(f"kept {path}")
            continue
        with open(path, "w", encoding="utf-8") as f:
            f.write(TEMPLATE.format(name=profile.get("name", client_id), which=which, help=HELP[which]))
        print(f"wrote {path}")
    return True


def parser():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["new", "score", "start", "deliver", "report"])
    ap.add_argument("client_id")
    ap.add_argument("which", nargs="?", choices=["before", "after"], help="score only: one file")
    ap.add_argument("--note", help="deliver only: a note the client reads on GradHarbour (up to 1000 characters)")
    ap.add_argument("--file-url", help="deliver only: an https link to the rewrite document")
    ap.add_argument("--base", help=argparse.SUPPRESS)
    return ap


def main(argv=None):
    a = parser().parse_args(argv)
    if a.which and a.step != "score":
        sys.exit("before or after goes with score only")
    if (a.note is not None or a.file_url is not None) and a.step != "deliver":
        sys.exit("--note and --file-url go with deliver only")
    if not sync.CLIENT_ID.fullmatch(a.client_id) or not os.path.isfile(os.path.join(core.client_dir(a.client_id, a.base), "profile.md")):
        sys.exit(f"no client folder {a.client_id}")
    run = {"new": lambda: cmd_new(a.client_id, a.base), "score": lambda: cmd_score(a.client_id, a.which, a.base),
           "start": lambda: cmd_start(a.client_id, a.base), "report": lambda: cmd_report(a.client_id, a.base),
           "deliver": lambda: cmd_deliver(a.client_id, a.note, a.file_url, a.base)}[a.step]
    return 0 if run() else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
