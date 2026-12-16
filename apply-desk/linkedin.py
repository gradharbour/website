"""LinkedIn profile optimisation for one client: a fixed 12-part score out of 100 for the profile before and after the
rewrite, and the LinkedIn deliverable that push/sync.py sends to GradHarbour (the client sees both scores there).

  python linkedin.py new     <client-id>                 # linkedin/before.md and after.md templates
  python linkedin.py score   <client-id> [before|after]  # the score by part and what loses points (writes nothing)
  python linkedin.py start   <client-id>                 # deliverables/linkedin.json: in progress, with the before score
  python linkedin.py deliver <client-id> [--note TEXT] [--file-url https://...]
                                                         # checks the rewrite; deliverables/linkedin.json: delivered
  python linkedin.py report  <client-id>                 # linkedin/report.md for the team
  python linkedin.py draft   <client-id>                 # linkedin/draft.md: headline, About, top skills, banner text
                                                         # from record.md, a draft for staff and customer review only
  python linkedin.py agree   <client-id>                 # do the CV and LinkedIn give the same titles, employers, dates?

before.md is the client's profile as it was when the work started. after.md is the profile once the client has made
the changes: read their public profile, never sign in to their LinkedIn. Each file has `key: value` facts the team
checks by eye, then the profile text under ## Headline, ## About, ## Current role and ## Experience.

The 12 parts and their points follow the li-profile rubric (rubric.json 1.0 of the linkedin-agent skill). Every check
here is a fixed rule, so the same file always gets the same score and a re-run sends nothing new. Deliver rule: after
80+ and above before; every number in the new text is in record.md's "Proof I can use" and every job title is a
record.md title; the humanise check is clean; no permission, visa or personal details; the text fits LinkedIn's limits;
the CV and the LinkedIn profile agree on every job's title, employer and dates (agree).

draft never posts, never signs in to LinkedIn and never writes a deliverable: it writes linkedin/draft.md, which the
team and the customer review. The customer makes any change on their own profile.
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
        # A job seeker's "who it helps" is the role they want: a target role (profile.md) or a record.md title counts.
        named = [t for t in profile.get("targets", []) + profile.get("_titles", []) if _plain(t)]
        if AUDIENCE.search(h) or any(f" {_plain(t)} " in f" {_plain(h)} " for t in named):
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
    profile = _profile(client_id, base)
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
    # The CV and LinkedIn must tell the same story. A title already reported as not a record.md title is not repeated.
    bad = next((x.split(": ", 1)[1].split(", ") for x in out if x.startswith("job titles that are not record.md titles")), [])
    for x in agreement(client_id, base, after):
        if not (x.startswith("title differs") and bad and all(t in bad for t in x.rsplit("LinkedIn ", 1)[1].split(" / "))):
            out.append("CV and LinkedIn disagree: " + x)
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
    profile = _profile(client_id, base)
    before, after = _paths(client_id, base)
    todo = [w for w in ("before", "after") if (which or w) == w and (which or os.path.isfile({"before": before, "after": after}[w]))]
    if not todo:
        sys.exit(f"no {before} or {after} yet: run python linkedin.py new {client_id}")
    for w in todo:
        print(show(w.title(), score(read_snapshot({"before": before, "after": after}[w]), profile)))
    return True


def cmd_start(client_id, base=None):
    profile = _profile(client_id, base)
    if _saved(client_id, base).get("status") == "delivered":
        sys.exit("the LinkedIn rewrite was already delivered: change after.md and run deliver again")
    b = score(read_snapshot(_paths(client_id, base)[0]), profile)
    path = sync.save_deliverable(core.client_dir(client_id, base),
                                 {"service": "linkedin", "status": "in_progress", "scoreBefore": total(b), "detail": {"parts": parts(b)}})
    print(show("Before", b))
    print(f"\n{path}: in progress, before score {total(b)}. Send it with python push/sync.py {client_id}")
    return True


def cmd_deliver(client_id, note=None, file_url=None, base=None):
    profile = _profile(client_id, base)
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
    profile = _profile(client_id, base)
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


# ---- draft (headline, About, top skills, banner) and agree (CV vs LinkedIn), from record.md only

UNCONFIRMED = re.compile(r"\b(?:not confirmed|unconfirmed|unverified)\b", re.I)
MONTHS = {m: i for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}


def _profile(client_id, base=None):
    """profile.md plus record.md's titles (as _titles), which the headline rubric also accepts as the client's role."""
    profile = core.read_profile(client_id, base)
    facts = resume_audit.load_facts(os.path.join(core.client_dir(client_id, base), "record.md"))
    profile["_titles"] = (facts or {}).get("titles", [])
    return profile


def proof_lines(record_text):
    """Lines of record.md's "Proof I can use" section, without any line marked not confirmed."""
    m = re.search(r"^##\s*Proof I can use\s*$(.*?)(?=^##\s|\Z)", record_text, re.S | re.I | re.M)
    if not m:
        return []
    return [x.strip() for x in m.group(1).splitlines() if x.strip() and not UNCONFIRMED.search(x)]


def _dates(text, year=None):
    """((start_year, start_month), (end_year, end_month)) from 'Jan 2024 - Mar 2026', '2023' or '2024 - present'.
    A month is None when not given. present/now/current becomes the year (and month) the profile was read."""
    parts = [p.strip() for p in re.split(r"\s+(?:-|–|—|to)\s+|(?<=\d)\s*[-–—]\s*(?=[A-Za-z0-9])", text.strip(), maxsplit=1)]

    def one(part):
        if re.search(r"present|now|current", part, re.I):
            return year or (None, None)
        y = re.search(r"(?:19|20)\d{2}", part)
        mo = re.search(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", part, re.I)
        return (int(y.group()) if y else None, MONTHS[mo.group(1).lower()] if mo else None)
    start = one(parts[0])
    return start, one(parts[1]) if len(parts) > 1 else start


def _role_parts(line):
    """{title, company, dates, detail} from 'Title | Company | [place |] dates[: detail]' (a CV line or a record.md
    line). None when the line is not a role."""
    line = line.strip().lstrip("-*#").strip()
    head, _, detail = line.partition(": ")
    if "|" not in head:  # a labelled line ("Education: ... | ... | 2023") is not a job
        return None
    parts = [p.strip() for p in head.split("|")]
    if len(parts) < 3 or not re.search(r"(?:19|20)\d{2}|present", parts[-1], re.I):
        return None
    return {"title": parts[0], "company": parts[1], "dates": parts[-1], "detail": detail.strip().rstrip(".")}


def record_roles(record_text):
    return [r for r in (_role_parts(x) for x in proof_lines(record_text)) if r]


def cv_roles(resume_text):
    """Roles in base_resume.md: 'Title | Company | ... | dates' lines outside Education, Projects and Certifications."""
    roles, skip = [], False
    for line in resume_text.splitlines():
        if line.startswith("#"):
            skip = bool(re.search(r"education|project|certification|training", line, re.I))
            continue
        if not skip and not line.lstrip().startswith(("- ", "* ")):
            role = _role_parts(line)
            if role:
                roles.append(role)
    return roles


def _read(path):
    return open(path, encoding="utf-8").read() if os.path.isfile(path) else ""


def agreement(client_id, base=None, snap=None):
    """Where the CV (base_resume.md, else record.md's roles) and LinkedIn (after.md, else before.md) disagree on a
    job's title, employer or dates. [] when they agree or when there is nothing to compare."""
    cdir = core.client_dir(client_id, base)
    cv = cv_roles(_read(os.path.join(cdir, "base_resume.md"))) or record_roles(_read(os.path.join(cdir, "record.md")))
    if snap is None:
        before, after = _paths(client_id, base)
        path = after if os.path.isfile(after) else before
        if not cv or not os.path.isfile(path):
            return []
        snap = read_snapshot(path)
    read_on = (snap["facts"]["date"].year, snap["facts"]["date"].month)
    li = ([snap["current"]] if snap["current"] else []) + snap["roles"]
    out = []
    for role in cv:
        where = [r for r in li if _plain(r["company"]) == _plain(role["company"])]
        if not where:
            out.append(f"{role['title']} at {role['company']} ({role['dates']}) is on the CV but not on LinkedIn")
            continue
        same = [r for r in where if _plain(r["title"]) == _plain(role["title"])]
        if not same:
            out.append(f"title differs at {role['company']}: CV {role['title']}, LinkedIn " + " / ".join(r["title"] for r in where))
        other = (same or where)[0]
        a, b = _dates(role["dates"], read_on), _dates(other["dates"], read_on)
        for n, label in ((0, "start"), (1, "end")):
            (ya, ma), (yb, mb) = a[n], b[n]
            if ya != yb or (ma and mb and ma != mb):
                out.append(f"{label} date differs at {role['company']}: CV {role['dates']}, LinkedIn {other['dates']}")
                break
    return out


def _clauses(detail):
    return [c.strip().rstrip(".") for c in re.split(r";\s*", detail) if c.strip()]


def _lower_first(text):
    return text[:1].lower() + text[1:] if text[:1].isupper() and not text[1:2].isupper() else text


def _upper_first(text):
    return text[:1].upper() + text[1:]


def _a(word):
    """The article for a role: "an" before a vowel sound (HR is said "aitch-ar")."""
    return "an" if re.match(r"[AEIOU]|HR\b|MSc\b|MBA\b|MA\b", word, re.I if word[:1].islower() else 0) else "a"


def _join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def draft(client_id, base=None):
    """{headline, about, skills, banner} written only from record.md's confirmed "Proof I can use" lines and the
    client's target roles. Nothing is posted and no deliverable is written."""
    cdir = core.client_dir(client_id, base)
    record = _read(os.path.join(cdir, "record.md"))
    if not record:
        sys.exit(f"{os.path.join(cdir, 'record.md')} is missing: the draft is written from the client's official record only")
    profile = core.read_profile(client_id, base)
    lines = proof_lines(record)
    roles = record_roles(record)
    if not roles:
        sys.exit("record.md's Proof I can use has no confirmed `Title | Company | dates` role to write from")
    skills = []
    for x in lines:
        m = re.match(r"^-?\s*Skills?:\s*(.+)$", x, re.I)
        if m:
            skills += [s.strip().rstrip(".") for s in re.split(r"[,;]", m.group(1)) if s.strip()]
    education = next((re.sub(r"^-?\s*Education:\s*", "", x, flags=re.I) for x in lines if re.match(r"^-?\s*Education:", x, re.I)), "")
    targets = profile.get("targets") or [roles[0]["title"]]
    target = " ".join(w[:1].upper() + w[1:] for w in targets[0].split())
    want = set(_plain(" ".join(targets)).split())
    did = _plain(" ".join(r["detail"] for r in roles))
    # Top skills: the record's own skills, ranked by overlap with the target roles, then by how much the record's roles
    # show them; the record's order breaks ties.
    rank = sorted(range(len(skills)), key=lambda i: (-len(set(_plain(skills[i]).split()) & want),
                                                      -sum(w in did.split() for w in _plain(skills[i]).split()), i))
    top = [skills[i] for i in rank[:3]]
    proof = next((c for r in roles for c in _clauses(r["detail"]) if re.search(r"\d", c)), "")
    head_skills = [_upper_first(s) for s in top]
    headline = ""
    for n in (3, 2, 1, 0):
        parts = [target] + ([_join(head_skills[:n])] if n and head_skills else []) + ([_upper_first(proof)] if proof else [])
        headline = " | ".join(parts)
        if len(headline) <= HEADLINE_MAX:
            break
    if len(headline) > HEADLINE_MAX:
        headline = target[:HEADLINE_MAX]
    now = roles[0]
    first = f"I am {_a(now['title'])} {now['title']} looking for my next {target} role."
    if top:
        first += f" My strengths are {_join([s[:1].lower() + s[1:] for s in top])}."
    work = []
    for i, r in enumerate(roles[:2]):
        found = _clauses(r["detail"])  # up to three things they did, keeping any with a number (the proof)
        keep = sorted(sorted(range(len(found)), key=lambda k: (not re.search(r"\d", found[k]), k))[:3])
        done = [_lower_first(found[k]) for k in keep]
        lead = f"At {r['company']}, as {r['title']}, I" if i == 0 else f"Before that, as {r['title']} at {r['company']}, I"
        work.append(lead + (" " + _join(done) + "." if done else " worked from " + r["dates"] + "."))
    last = []
    if education:
        bits = [b.strip() for b in education.split("|") if b.strip()]
        last.append("I hold " + _a(bits[0]) + " " + bits[0]
                    + (f" from {bits[1]}" if len(bits) > 1 else "") + (f" ({bits[2]})" if len(bits) > 2 else "") + ".")
    last.append(f"If your team is hiring {_a(target)} {target}, message me here.")
    about = "\n\n".join([first, " ".join(work), " ".join(last)])
    banner = target + (" | " + " | ".join(head_skills) if head_skills else "")
    return {"headline": headline, "about": about[:ABOUT_MAX], "skills": top, "banner": banner}


def draft_problems(client_id, d, base=None):
    """The same truth and style rules as deliver, run on the draft."""
    cdir = core.client_dir(client_id, base)
    facts = resume_audit.load_facts(os.path.join(cdir, "record.md")) or {"verified": set(), "unconfirmed": set()}
    text = "\n\n".join([d["headline"], d["about"], d["banner"], "\n".join(d["skills"])])
    nums = numbers(text)
    out = []
    if nums & facts["unconfirmed"]:
        out.append("marked NOT confirmed in record.md: " + ", ".join(sorted(nums & facts["unconfirmed"])))
    if nums - facts["verified"] - facts["unconfirmed"]:
        out.append("numbers not in record.md's Proof I can use: " + ", ".join(sorted(nums - facts["verified"] - facts["unconfirmed"])))
    low = text.lower()
    out += [f"remove {what}" for pat, what in PERSONAL if re.search(pat, low)]
    out += [f"humanise: {x}" for x in humanize_check.check(text) if x != 'uses "I"']
    if len(d["headline"]) > HEADLINE_MAX:
        out.append(f"headline is {len(d['headline'])} characters (LinkedIn takes {HEADLINE_MAX})")
    return out


def cmd_draft(client_id, base=None):
    d = draft(client_id, base)
    why = draft_problems(client_id, d, base)
    md = [f"# LinkedIn draft: {core.read_profile(client_id, base).get('name', client_id)}",
          "DRAFT for staff and customer review. linkedin.py never posts, never signs in to LinkedIn and never writes a "
          "deliverable. Every fact comes from record.md's Proof I can use. The customer makes any change on their own "
          "profile, then the team fills after.md and runs deliver.", "",
          "## Headline", d["headline"], "", "## About", d["about"], "", "## Top skills", *[f"- {s}" for s in d["skills"]], "",
          "## Banner text", d["banner"], "", "## Checks", *([f"- FIX: {x}" for x in why] or ["- PASS: true facts only, humanise check clean, within LinkedIn's limits"])]
    path = os.path.join(folder(client_id, base), "draft.md")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(md) + "\n")
    print(path + "\n" + ("FIX: " + "\n     ".join(why) if why else "PASS: a draft for review, nothing was posted"))
    return not why


def cmd_agree(client_id, base=None):
    cdir = core.client_dir(client_id, base)
    if not (cv_roles(_read(os.path.join(cdir, "base_resume.md"))) or record_roles(_read(os.path.join(cdir, "record.md")))):
        print("no roles in base_resume.md or record.md to compare")
        return False
    if not any(os.path.isfile(p) for p in _paths(client_id, base)):
        print(f"no linkedin/before.md or after.md yet: run python linkedin.py new {client_id}")
        return False
    out = agreement(client_id, base)
    print("The CV and LinkedIn agree on every title, employer and date." if not out else "Mismatches:\n  " + "\n  ".join(out))
    return not out


def parser():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["new", "score", "start", "deliver", "report", "draft", "agree"])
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
           "deliver": lambda: cmd_deliver(a.client_id, a.note, a.file_url, a.base),
           "draft": lambda: cmd_draft(a.client_id, a.base), "agree": lambda: cmd_agree(a.client_id, a.base)}[a.step]
    return 0 if run() else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
