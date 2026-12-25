"""linkedin_profile.py: the LinkedIn profile of a customer who bought it: 12 fixed parts, 100 points, before our work and after it.

  python gradharbour/linkedin_profile.py new     --client <id>                  the two files to fill in: linkedin/before.md and after.md
  python gradharbour/linkedin_profile.py score   [before|after] --client <id>   the points of each part and what loses points
  python gradharbour/linkedin_profile.py start   --client <id> [--send]         GradHarbour hears: in progress, with the score before
  python gradharbour/linkedin_profile.py draft   --client <id>                  linkedin/draft.md: headline, About, skills, words for the banner
  python gradharbour/linkedin_profile.py agree   --client <id>                  the same titles, employers and dates as in the confirmed facts?
  python gradharbour/linkedin_profile.py report  --client <id>                  linkedin/report.md for the team
  python gradharbour/linkedin_profile.py deliver --client <id> [--note TEXT] [--file-url https://...] [--send]
                                                                                 checks the new profile, then GradHarbour hears: delivered

before.md is the profile as it was when the work began, after.md as it is once the customer has changed it. Both are filled in from the public
page, by eye. Nobody signs in to a customer's LinkedIn, and nothing here posts or writes there: the customer changes their own profile.

Every check is a fixed rule, so the same file always gets the same points. Delivered means: 80 or more and more than before, nothing that the
confirmed facts do not say, the official titles, the employers and dates of the facts, no wording that reads like a machine, no visa and no
personal details, and LinkedIn's own limits. The score says how strong the profile is. It promises no views and no offers.
"""
import argparse
import contextlib
import datetime as dt
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "gradharbour")]
import db  # noqa: E402
import gradharbour as gh  # noqa: E402  tools/gradharbour.py
import guard  # noqa: E402
import humanize_check  # noqa: E402
import progress  # noqa: E402
import resume_audit  # noqa: E402
import truth  # noqa: E402
import ws  # noqa: E402

PASS = 80                                # the score that a delivered profile needs
HEADLINE, ABOUT, OPENING = 220, 2600, 200                # LinkedIn's limits, and what shows of About before "see more"
PARTS = (("headline", "Headline", 12), ("about_open", "About: first lines", 10), ("about_body", "About: body", 10), ("featured", "Featured", 8),
         ("banner", "Banner", 6), ("photo", "Photo", 6), ("current_role", "Current role", 10), ("experience_depth", "Experience depth", 8),
         ("skills", "Skills", 6), ("recommendations", "Recommendations", 8), ("activity", "Activity", 10), ("contact", "Contact", 6))
YES_NO = ("banner_custom", "banner_positioning", "banner_contact", "photo", "photo_recent", "photo_face", "custom_url", "contact_link", "same_handle")
COUNTS = {"featured": 50, "recommendations": 500, "top_skills_endorsed": 3}
SEEN = ("date", *YES_NO, *COUNTS, "top_skills", "last_activity")
SECTIONS = ("headline", "about", "current role", "experience")
WORN = ("passionate", "results-driven", "results driven", "dynamic", "seasoned", "self-starter", "hard-working", "hardworking", "motivated", "enthusiastic",
        "detail-oriented", "team player", "go-getter")
YOU = re.compile(r"\b(?:you|your|you're|you'll|you've)\b", re.I)
AUDIENCE = re.compile(r"\b(?:help|helps|helping|for|so)\b", re.I)
NEXT_STEP = re.compile(r"\b(?:message me|email|get in touch|contact|book|reach me|reach out|send me|connect)\b", re.I)
DUTIES = re.compile(r"\b(responsible for|duties include|duties included|tasked with|in charge of|worked on)\b", re.I)
ROLE = re.compile(r"^(.+?)\s*\|\s*(.+?)\s*\|\s*(.+?)$")
PRIVATE = [(rx, what) for rx, what in resume_audit.PERSONAL if what != "photo"]


class Wrong(SystemExit):
    """Something in a file that a person has to put right."""


def file(name):
    return ws.path("linkedin", name)


def read_text(path):
    with contextlib.suppress(OSError), open(path, encoding="utf-8-sig") as f:
        return f.read()
    return ""


def write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(path)


# ------------------------------------------------------------------ the profile, as a person wrote it down ---
def role_of(line, year):
    m = ROLE.match(line.strip().lstrip("#").strip())
    if not m:
        return None
    years = re.findall(r"(?:19|20)\d{2}", m[3])
    end = year if re.search("present|now|current", m[3], re.I) else int(years[-1]) if years else None
    return {"title": m[1], "company": m[2], "dates": m[3], "end_year": end, "scope": [], "bullets": []}


def read(path):
    """{facts, text: {section: text}, current, roles} of before.md or after.md. Names everything that is wrong with the file."""
    raw = read_text(path)
    if not raw:
        raise Wrong(f"{path} is not there yet: python gradharbour/linkedin_profile.py new --client {ws.client()}, then fill it in")
    values, text, section, bad = {}, {s: [] for s in SECTIONS}, None, []
    for line in re.sub(r"<!--.*?-->", "", raw, flags=re.S).splitlines():
        head = re.match(r"^##\s+(.+?)\s*$", line)
        if head:
            section = head[1].lower()
            if section not in text:
                bad.append(f"unknown section ## {head[1]} (the sections are ## Headline, ## About, ## Current role and ## Experience)")
                section = "?"
        elif section in text:
            text[section].append(line.rstrip())
        elif not section and (m := re.match(r"^([a-z_]+):\s*(.*?)\s*$", line)):
            values[m[1]] = m[2]
        elif not section and line.strip() and not line.startswith("# "):
            bad.append(f"not written as \"name: value\": {line.strip()[:60]}")
    f = {}
    bad += [f"unknown name {k}" for k in sorted(set(values) - set(SEEN))]

    def day(k, text):
        try:
            return dt.date.fromisoformat(values.get(k, ""))
        except ValueError:
            bad.append(f"{k}: {text}")
    f["date"] = day("date", "the day the profile was read, as YYYY-MM-DD")
    for k in YES_NO:
        v = values.get(k, "").lower()
        if v not in ("yes", "no"):
            bad.append(f"{k}: write yes or no")
        f[k] = v == "yes"
    for k, most in COUNTS.items():
        v = values.get(k, "")
        ok = re.fullmatch(r"\d{1,4}", v, re.A) and int(v) <= most
        if not ok:
            bad.append(f"{k}: a whole number from 0 to {most}")
        f[k] = int(v) if ok else 0
    f["top_skills"] = [x.strip() for x in values.get("top_skills", "").split(";") if x.strip()]
    if len(f["top_skills"]) > 3:
        bad.append("top_skills: only the first three that show")
    if f["top_skills_endorsed"] > len(f["top_skills"]):
        bad.append("top_skills_endorsed: more than the skills in top_skills")
    f["last_activity"] = None
    if values.get("last_activity", "").lower() != "none":
        f["last_activity"] = day("last_activity", "the day of the last post or comment as YYYY-MM-DD, or none")
        if f["last_activity"] and f["date"] and f["last_activity"] > f["date"]:
            bad.append("last_activity: after the day the profile was read")
    if bad:
        raise Wrong(f"{path}:\n  " + "\n  ".join(bad))
    text = {k: "\n".join(v).strip() for k, v in text.items()}
    current, roles = None, []
    lines = [x.strip() for x in text["current role"].splitlines() if x.strip()]
    if lines:
        current = role_of(lines[0], f["date"].year)
        if not current:
            raise Wrong(f"{path}: the first line of ## Current role is \"Title | Company | dates\"")
        for x in lines[1:]:
            current["bullets" if x.startswith("- ") else "scope"].append(x)
    for x in filter(str.strip, text["experience"].splitlines()):
        if x.startswith("### "):
            roles.append(role_of(x, f["date"].year))
            if not roles[-1]:
                raise Wrong(f"{path}: every role in ## Experience begins with \"### Title | Company | dates\"")
        elif not roles:
            raise Wrong(f"{path}: there is text in ## Experience before the first \"### Title | Company | dates\"")
        else:
            roles[-1]["bullets"].append(x.strip())
    return {"facts": f, "text": text, "current": current, "roles": roles}


# ------------------------------------------------------------------ the 12 parts ---
def about_them():
    """What the points need to know of the customer: first name, the roles they look for and their titles, and what the facts prove."""
    c = ws.read_json(ws.path("profile", "candidate.json")) or {}
    rec = truth.record()
    return {"name": c.get("name") or "", "targets": [t for t in (c.get("targets") or {}).get("roles") or [] if t and "<" not in t], "rec": rec}


def score(snap, who):
    """{part: (points, [what loses points])}"""
    f, t, now, roles, out = snap["facts"], snap["text"], snap["current"], snap["roles"], {}

    def yes(*items):
        """Points for each thing that is there. needs: a thing without which this one counts for nothing."""
        lost = [why for k, _, why, needs in items if not (f[k] and (not needs or f[needs]))]
        return sum(p for _, p, why, _ in items if why not in lost), lost

    def steps(n, what):
        return {0: 0, 1: 3, 2: 5}.get(n, 8), [] if n > 2 else [f"{n} of 3 {what}"]
    # Headline: who it helps, a number as proof, and the room that LinkedIn gives. The title alone says nothing.
    head = " ".join(t["headline"].split())
    if not head or now and truth.normal(head) == truth.normal(now["title"]):
        out["headline"] = 0, ["the headline is only the job title" if head else "no headline"]
    else:
        n, points, lost = len(head), 0, []
        if n > HEADLINE:
            lost.append(f"{n} characters: LinkedIn takes {HEADLINE}")
        else:
            points += 4 if n >= 120 else 2 if n >= 60 else 0
            lost += [f"uses {n} of {HEADLINE} characters (120 or more for all points)"] if n < 120 else []
        for ok, why in ((re.search(r"\d", head), "no number as proof"),
                        # for somebody who looks for a job, the role they want or have says whom it is for
                        (AUDIENCE.search(head) or any(truth.has(x, truth.normal(head)) for x in who["targets"] + [j["title"] for j in who["rec"].jobs]), "does not say who it helps or which role it is about")):
            points, lost = points + 4 * bool(ok), lost + ([] if ok else [why])
        out["headline"] = points, lost
    # About: the first lines are about the reader, the rest has proof and ends with what to do next
    about = " ".join(t["about"].split())
    if not about:
        out["about_open"] = out["about_body"] = 0, ["no About"]
    else:
        opening, first = about[:OPENING], who["name"].split()[:1]
        worn = [w for w in WORN if w in opening.lower()]
        checks = ((4, not (first and re.search(rf"\b{re.escape(first[0])}\b", opening, re.I)), "begins with the customer's own name or life story"),
                  (3, not worn, "worn words in the first lines: " + ", ".join(worn)),
                  (3, YOU.search(opening), "the first lines do not speak to the reader (no \"you\")"))
        out["about_open"] = sum(p for p, ok, _ in checks if ok), [why for _, ok, why in checks if not ok]
        you, long = len(YOU.findall(about)), len(t["about"])
        checks = ((3, you >= 3, f"\"you\" {you} times: write to one reader (3 or more for all points)"), (3, re.search(r"\d", about), "no number as proof"),
                  (2, 300 <= long <= 1400, f"{long} characters (300 to 1,400 for all points)"),
                  (2, NEXT_STEP.search(about[-200:]), "does not end with what to do next (a message, an email)"))
        out["about_body"] = sum(p for p, ok, _ in checks if ok) + (0 < you < 3), [why for _, ok, why in checks if not ok]
    out["featured"] = steps(f["featured"], "things in Featured")
    out["banner"] = yes(("banner_custom", 2, "LinkedIn's own banner, or a stock photo", None), ("banner_positioning", 2, "no line on the banner that says what they do", "banner_custom"),
                        ("banner_contact", 2, "no way to reach them on the banner", "banner_custom"))
    out["photo"] = yes(("photo", 2, "no photo", None), ("photo_recent", 2, "the photo is older than two years", "photo"),
                       ("photo_face", 2, "the face does not fill the photo, or the background is busy", "photo"))
    # Current role: one line that says how big it is, then two or three results with numbers
    if not now:
        out["current_role"] = 0, ["no current or last role"]
    else:
        results, duties = [b for b in now["bullets"] if re.search(r"\d", b)], sorted({m[1].lower() for x in now["scope"] + now["bullets"] for m in DUTIES.finditer(x)})
        checks = ((2, now["scope"], "no line under the title that says how big the role is"),
                  (6, len(results) > 1, f"results with a number: {len(results)} (2 or 3 for all points)"), (2, not duties, "duties, not results: " + ", ".join(duties)))
        out["current_role"] = sum(p for p, ok, _ in checks if ok) + 3 * (len(results) == 1), [why for _, ok, why in checks if not ok]
    # Experience: the role before has some lines, and a role that ended ten years ago has one
    lines = len(roles[0]["bullets"]) if roles else 0
    old = [r["title"] for r in roles if r["end_year"] and r["end_year"] <= f["date"].year - 10 and len(r["bullets"]) > 1]
    out["experience_depth"] = ((min(lines, 2) * 2 + 4 * (not old)), ([] if lines > 1 else [f"the role before the current one has {lines} lines (2 or more for all points)"])
                               + (["a role that ended over ten years ago has one line: " + ", ".join(old)] if old else [])) if roles else (0, ["no earlier role"])
    # Skills: three on top, their own, and other people agree
    top, ended = f["top_skills"], f["top_skills_endorsed"]
    other = [x for x in top if not truth.has(x, who["rec"].text)]
    good = len(top) - len(other)
    out["skills"] = 2 * (len(top) == 3) + max(0, good - 1) + (2 if ended == 3 else bool(ended)), [why for ok, why in (
        (len(top) == 3, f"{len(top)} of 3 top skills"), (good == 3, "top skills that the confirmed facts do not name: " + (", ".join(other) or "too few there")),
        (ended == 3, f"{ended} of 3 top skills have an endorsement")) if not ok]
    out["recommendations"] = steps(f["recommendations"], "recommendations of the last two years")
    if f["last_activity"] is None:
        out["activity"] = 0, ["no posts or comments"]
    else:
        days = (f["date"] - f["last_activity"]).days
        out["activity"] = 10 if days <= 7 else 5 if days <= 30 else 0, [] if days <= 7 else [f"the last post or comment is {days} days old (7 or fewer for all points)"]
    out["contact"] = yes(("custom_url", 2, "the address of the profile is not their own name", None), ("contact_link", 2, "no email or link in Contact info", None),
                         ("same_handle", 2, "another name than on their other profiles", None))
    return out


def total(points):
    return sum(p for p, _ in points.values())


def parts(before, after=None):
    return [{"id": k, "label": label, "max": most, "before": before[k][0], "after": after[k][0] if after else None} for k, label, most in PARTS]


def shown(title, points):
    return "\n".join([f"{title}: {total(points)} of 100", *(f"  {label:<20} {points[k][0]:>2}/{most:<2}  {'; '.join(points[k][1])}".rstrip() for k, label, most in PARTS)])


# ------------------------------------------------------------------ is it true, and does it read well ---
def agreement(jobs, snap):
    """Where LinkedIn says something else than the confirmed facts about a title, an employer or a date. Every CV already says what the facts say."""
    def when(dates):
        year = re.findall(r"(?:19|20)\d{2}", dates)
        return next(iter(guard.ranges(dates)), ((int(year[0]), None), (int(year[-1]), None)) if year else (None, None))
    there, out = [r for r in (snap["current"], *snap["roles"]) if r], []
    for j in jobs:
        same = [r for r in there if guard._names(r["company"]) & guard._names(j["company"])]
        if not same:
            out.append(f"{j['title']} at {j['company']} is in the facts and not on LinkedIn")
            continue
        named = [r for r in same if truth.normal(r["title"]) == truth.normal(j["title"])]
        if not named:
            out.append(f"title at {j['company']}: {j['title']} in the facts, {' / '.join(r['title'] for r in same)} on LinkedIn")
        r = (named or same)[0]
        for label, a, b in zip(("start", "end"), (j["start"], j["end"]), when(r["dates"])):
            if a and not (b and guard._same_day(a, b)):
                out.append(f"{label} date at {j['company']}: not the one in the facts ({r['dates']} on LinkedIn)")
                break
    return out


def untrue(lines, who):
    """What these lines of the profile say and the confirmed facts do not. The roles they look for may be named."""
    text = "\n\n".join(p for x in lines for p in re.split(r"\s*\|\s*", x))              # "a | b" is a line of LinkedIn, not a job of a CV
    for x in sorted(who["targets"], key=len, reverse=True):
        text = re.sub(r"(?<!\w)" + re.escape(x) + r"(?!\w)", "", text, flags=re.I)
    return truth.unsupported("## Professional Summary\n\n" + text, who["rec"], letter=True)      # a profile speaks to its reader, as a letter does


def problems_of(headline, about, more, who):
    """Of a profile or a draft: [what has to be put right]."""
    lines = [x.lstrip("- ") for x in (headline, *about.splitlines(), *more) if x.strip("- ")]
    text, out = "\n".join(lines), []
    out += [f"{what} is {n} characters, LinkedIn takes {most}" for what, n, most in (("the headline", len(headline), HEADLINE), ("About", len(about), ABOUT)) if n > most]
    claims = untrue(lines, who)
    out += ["not in the confirmed facts: " + ", ".join(claims)] if claims else []
    out += [f"take out {what}: the customer adds it themselves if they want it" for rx, what in PRIVATE if re.search(rx, text, re.I)]
    # on LinkedIn a person writes "I"; the lines are the paragraphs, so how they begin says nothing
    out += [f"wording: {x}" for x in dict.fromkeys(humanize_check.check(text) + truth.wording(lines)) if x != 'uses "I"' and not x.startswith("two bullets one after")]
    return out


def problems(before, after, who):
    """Why the new profile is not delivered yet."""
    b, a = total(score(before, who)), total(score(after, who))
    out = [f"the score is {a}, and {PASS} is the lowest"] if a < PASS else []
    out += [f"the score is {a} and was {b} before"] if a <= b else []
    out += ["after.md was read before before.md"] if after["facts"]["date"] < before["facts"]["date"] else []
    roles = [r for r in (after["current"], *after["roles"]) if r]
    out += problems_of(" ".join(after["text"]["headline"].split()), after["text"]["about"], [x for r in roles for x in r["scope"] + r["bullets"]], who)
    known = {truth.normal(j["title"]) for j in who["rec"].jobs}
    strange = [r["title"] for r in roles if truth.normal(r["title"]) not in known]
    out += ["not an official title: " + ", ".join(strange)] if strange else []
    return out + ["LinkedIn and the facts disagree: " + x for x in agreement(who["rec"].jobs, after) if not (strange and x.startswith("title at"))]


# ------------------------------------------------------------------ a draft from the facts ---
def draft(who):
    """{headline, about, skills, banner}: the customer's own facts, word for word, in the places where LinkedIn wants them."""
    rec = who["rec"]
    if not rec.jobs:
        raise Wrong("The confirmed facts have no job with a title, an employer and dates. Without them there is nothing to write from.")
    did, job, skills, closed = {}, None, [], True
    for line in rec.raw.splitlines():
        if line.startswith("### "):
            job = truth.jobs_of([line]) or None
            job = job and truth.normal(job[0]["title"] + " " + job[0]["company"])
        elif line.startswith("#"):
            job, closed = None, not re.search("tools|skills", line, re.I)
        elif job and line.startswith("- "):
            did.setdefault(job, []).append(line[2:].strip())
        elif not closed and not job:
            skills += [x.strip(" .*-") for x in re.split(r"[,;]", re.sub(r"\([^)]*\)", "", line)) if x.strip(" .*-") and ":" not in x]
    job, target = rec.jobs[0], (who["targets"] or [rec.jobs[0]["title"]])[0]
    count = {s: sum(truth.has(s, truth.normal(x)) for lines in did.values() for x in lines) for s in dict.fromkeys(skills)}
    top = sorted(count, key=lambda s: (not truth.has(s, truth.normal(target)), -count[s]))[:3]
    proof = [(key, x) for key, lines in did.items() for x in lines if re.search(r"\d", x)]
    head = target
    for more in (", ".join(top), *(x.rstrip(".") for _, x in proof[:1])):
        if more and len(f"{head} | {more}") <= HEADLINE:
            head += f" | {more}"
    about = [f"You need a {target} who has done the work." if target[:1].lower() not in "aeiou" else f"You need an {target} who has done the work.",
             *([f"I work with {', '.join(top[:-1])} and {top[-1]}."] if len(top) > 1 else [])]
    for j in rec.jobs[:2]:
        lines = [x for key, x in proof if key == truth.normal(j["title"] + " " + j["company"])][:3]
        about += [f"{j['title']} at {j['company'].split(',')[0]}:\n" + "\n".join("- " + x for x in lines)] if lines else []
    about.append(f"If your team looks for a {target}, message me here." if target[:1].lower() not in "aeiou" else f"If your team looks for an {target}, message me here.")
    return {"headline": head, "about": "\n\n".join(about), "skills": top, "banner": " | ".join([target, *top])}


# ------------------------------------------------------------------ the commands ---
TEMPLATE = """# LinkedIn profile: {name} ({which})
<!-- {help}
Look at the customer's public page, by eye. Nobody signs in to their LinkedIn.
date: the day you read it (YYYY-MM-DD). How fresh the activity is, is counted from it.
yes or no: banner_custom (not LinkedIn's own and not a stock photo), banner_positioning (one line that says what they do), banner_contact (a way to
reach them on the banner), photo, photo_recent (from the last two years), photo_face (the face fills most of it, eyes visible, plain background),
custom_url (linkedin.com/in/<their name>), contact_link (an email or a link that works in Contact info), same_handle (the same name as on their other
public profiles).
Whole numbers: featured (things in Featured), recommendations (from the last two years, with a result), top_skills_endorsed (how many of the first
three skills have an endorsement).
top_skills: the first three skills, with ; between them. last_activity: the day of the last post or comment, or none.
Current role: "Title | Company | dates", then one line that says how big the role is, then lines that begin with "- ".
Experience: each earlier role, the latest first, as "### Title | Company | dates" with its lines below. -->
""" + "".join(f"{k}:\n" for k in SEEN) + "".join(f"\n## {s.capitalize()}\n" for s in SECTIONS)
HELP = {"before": "The profile as it was when the work began. Copy the words exactly.", "after": "The public profile after the customer changed it. Copy the words as they are now."}


def tell(status, who, before, after=None, a=None):
    """Hand the result to GradHarbour through tools/gradharbour.py. Without --send it only says what would go."""
    path, b = file("parts.json"), score(before, who)
    done = score(after, who) if after else None
    os.makedirs(os.path.dirname(path), exist_ok=True)
    ws.save_json(path, {"parts": parts(b, done)})
    words = ["deliver", ws.client(), "linkedin", "--status", status, "--before", str(total(b)), "--detail", ws.rel(path)]
    words += ["--score", str(total(done))] if done else []
    for option, value in (("--note", getattr(a, "note", None)), ("--file-url", getattr(a, "file_url", None))):
        words += [option, value.strip()] if value else []
    code = gh.main(words + (["--send"] if a.send else []))
    if code == 0 and a.send:
        ws.save_json(file("sent.json"), {"status": status, "before": total(b), "after": total(done) if done else None})
    return code


def new(a, who):
    for which in HELP:
        path = file(which + ".md")
        if os.path.exists(path):
            print(f"{path} is there already")
        else:
            write_text(path, TEMPLATE.format(name=who["name"], which=which, help=HELP[which]))
    return 0


def points(a, who):
    names = [a.which] if a.which else [w for w in HELP if os.path.isfile(file(w + ".md"))] or ["before"]
    print("\n\n".join(shown(w.capitalize(), score(read(file(w + ".md")), who)) for w in names))
    return 0


def start(a, who):
    if (ws.read_json(file("sent.json")) or {}).get("status") == "delivered":
        raise Wrong("This profile was delivered already. Change after.md and use deliver again.")
    before = read(file("before.md"))
    print(shown("Before", score(before, who)))
    return tell("in_progress", who, before, a=a)


def deliver(a, who):
    before, after = read(file("before.md")), read(file("after.md"))
    print(shown("Before", score(before, who)) + "\n\n" + shown("After", score(after, who)))
    wrong = problems(before, after, who)
    if wrong:
        print("\nNot delivered. Put right:\n  " + "\n  ".join(wrong))
        return 1
    return tell("delivered", who, before, after, a)


def write_draft(a, who):
    d = draft(who)
    wrong = problems_of(d["headline"], d["about"], [d["banner"], *d["skills"]], who)
    write_text(file("draft.md"), "\n".join([
        f"# LinkedIn, a first text: {who['name']}", "For the team, to finish. Every line comes from the confirmed facts. Nothing was posted, and nobody signed in. The customer changes "
        "their own profile. Then fill in after.md and use deliver.", "", "## Headline", d["headline"], "", "## About", d["about"], "", "## Top skills", *(f"- {s}" for s in d["skills"]),
        "", "## Words for the banner", d["banner"], "", "## Checks", *([f"- Put right: {x}" for x in wrong] or ["- True, reads well, within LinkedIn's limits"])]) + "\n")
    print("\n".join(["Put right:", *("  " + x for x in wrong)]) if wrong else "A text for the team to finish. Nothing was posted.")
    return 1 if wrong else 0


def agree(a, who):
    path = file("after.md") if os.path.isfile(file("after.md")) else file("before.md")
    wrong = agreement(who["rec"].jobs, read(path))
    print("LinkedIn and the facts say the same about every title, employer and date." if not wrong else "\n".join(wrong))
    return 1 if wrong else 0


def report(a, who):
    before, after = read(file("before.md")), read(file("after.md")) if os.path.isfile(file("after.md")) else None
    b, n = score(before, who), score(after, who) if after else None
    wrong = problems(before, after, who) if after else ["after.md is not there yet"]
    write_text(file("report.md"), "\n".join([
        f"# LinkedIn profile: {who['name']}", "", f"Before ({before['facts']['date']}): {total(b)} of 100." + (f" After ({after['facts']['date']}): {total(n)} of 100." if n else ""), "",
        "| Part | Most | Before | After | What still loses points |", "|---|---|---|---|---|",
        *(f"| {label} | {most} | {b[k][0]} | {n[k][0] if n else '-'} | {'; '.join((n or b)[k][1]) or '-'} |" for k, label, most in PARTS), "",
        "## Ready to deliver", *(["Yes."] if not wrong else ["Not yet:", *(f"- {x}" for x in wrong)]), "",
        "Fixed rules, 12 parts. The score says how strong the profile is. It promises no views and no offers."]) + "\n")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    todo = {"new": new, "score": points, "start": start, "draft": write_draft, "agree": agree, "report": report, "deliver": deliver}
    ap.add_argument("step", choices=list(todo))
    ap.add_argument("which", nargs="?", choices=list(HELP), help="with score: only this one")
    ap.add_argument("--note", help="with deliver: a short text that the customer reads")
    ap.add_argument("--file-url", metavar="LINK", help="with deliver: where the written text is")
    ap.add_argument("--send", action="store_true", help="with start and deliver: really send it")
    ws.add_arg(ap)
    a = ap.parse_args(argv)
    if a.which and a.step != "score" or (a.note or a.file_url) and a.step != "deliver" or a.send and a.step not in ("start", "deliver"):
        ap.error("before and after go with score, --note and --file-url with deliver, --send with start and deliver")
    if not progress.rules():
        raise Wrong("This is for customers of GradHarbour: add --client <id>")
    with contextlib.closing(db.Store()) as store:
        stop = progress.halted(gh, store, ws.client())
    if stop and a.step not in ("score", "agree", "report"):
        print(f"STOP: {stop}. Nothing was done.", file=sys.stderr)
        return 1
    return todo[a.step](a, about_them())


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
