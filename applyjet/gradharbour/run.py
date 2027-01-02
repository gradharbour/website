"""run.py: the hour of work for all customers of GradHarbour in one command. The agent only does what the plan says.

  python gradharbour/run.py start [--customers 4]     what the team asked for, then who is due: get ready and print the plan
  python gradharbour/run.py next [<client>]           reads the next advert and prints everything about it on one page. No client: whoever has work left
  python gradharbour/run.py fit <client> <role>       takes the judgement of the model about it, and prints what to write
  python gradharbour/run.py check <client> <role>     builds the CV (and the letter), runs every check and prints only what is wrong, else the next page
  python gradharbour/run.py send <client>             sends what is ready already. The run goes on (the program of a team computer does this after every role)
  python gradharbour/run.py finish <client>|--all [--failed "what went wrong"] [--cloud]
                                                      send the roles, scores and CVs, report the run and give the customer back
  python gradharbour/run.py watch --run "command"     on a computer that stays on: `start` every hour and for every order of the team, and the
                                                      command (the agent) only when start leaves work for a model

start, without a model: GradHarbour's list, stops and orders, runs that broke off, what waited for the network, changed customers, one
search of the open job boards for everybody (no word about any customer goes into the question), then each customer's own rules. When
nothing is left for a model the run is reported and over: nobody is held at GradHarbour, and no model is needed. Exit code 3 says that.
finish --cloud also deletes the customer's folder and data here, once GradHarbour has everything. For a computer that is thrown away.

Fixed, whatever a setting says: a person of the team sends every application. Nothing here submits, signs in, reads a mailbox or writes
to anybody. A customer whom the team paused gets no work: the next command for them refuses (progress.py). In plain words: docs/gradharbour.md.
"""
import argparse
import collections
import contextlib
import itertools
import json
import os
import re
import signal
import subprocess
import sys
import time
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "gradharbour")]
import alone  # noqa: E402
import batch  # noqa: E402
import clients  # noqa: E402
import companies  # noqa: E402
import db  # noqa: E402
import few  # noqa: E402
import gradharbour as gh  # noqa: E402  tools/gradharbour.py
import guard  # noqa: E402
import one_role  # noqa: E402
import open_list  # noqa: E402
import own_words  # noqa: E402
import progress  # noqa: E402
import run_schedule  # noqa: E402
import same_words  # noqa: E402
import sources_ie  # noqa: E402
import tracker  # noqa: E402
import world  # noqa: E402
import ws  # noqa: E402

HOUR = 3600
POOL_TIME, POOL_DAYS = 110 * 60, 30                      # the jobs of all boards are read again with every second hourly run
batch.FIND_AGAIN = 1.5                                   # hours after a run until we search again for this customer: with the next reading of the boards
MOST_ROLES = 15                                          # roles for one customer in one plan
MOST_THIN = 6                                            # adverts that the facts can't reach: so many are judged in one run, to say which words a person may confirm
OTHERS = ("followup", "apply", "ready_to_submit", "close", "skip")    # steps of tools/tracker.py that no agent does here: the team does them, or clean_up()
CV_STEPS = ("keywords", "write", "build", "gates", "fix-resume")
NOW = {"evaluate": "evaluate", "letter": "letter"}        # what the team sees while the model works at a page. Everything else is the CV
NO_MODEL = ("open-check", "open-check-manual", "jd")      # steps that need no model: go_on() does them
UNREADABLE = "unreadable: a program can't read the page of this advert. Open it in a browser"      # a role with this word at the start waits for a person
LEAST = 60                                               # words: a page with fewer has no advert on it
CUT = re.compile(r"(?:\.{3}|\u2026)\s*(?:\W{0,3}(?:read|show|see|view) (?:more|full|the full)\b|$)", re.I)      # half an advert says so itself
NOTHING = 3                                              # exit code of start: no model is needed
SITES = {"greenhouse": r"greenhouse\.io", "ashby": r"ashbyhq\.com", "lever": r"lever\.co", "linkedin": r"linkedin\.com", "indeed": r"indeed\.",
         "workday": r"myworkday(jobs|site)\.com", "irishjobs": r"irishjobs\.ie", "jobsie": r"(//|\.)jobs\.ie",
         "workable": r"workable\.com", "personio": r"personio\.(de|com)",
         "boards": r"amazon\.jobs|google\.com/about/careers|lifeattiktok\.com|careers\.hibob\.com|recruitee\.com|teamtailor\.com|bamboohr\.com|breezy\.hr|hirehive\.com"}
OPEN_BOARDS = ("greenhouse", "ashby", "lever")           # one short answer each, so everything is read


def tool(cid, *words, timeout=300):
    """One of our tools for this customer, in a process of its own. Returns (exit code, what it printed)."""
    hidden = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    try:
        p = subprocess.run([sys.executable, "-X", "utf8", os.path.join(ROOT, "tools", words[0]), *words[1:]], stdin=subprocess.DEVNULL, capture_output=True,
                           text=True, encoding="utf-8", errors="replace", timeout=timeout, env=ws.env(cid), cwd=ROOT, **hidden)
    except subprocess.TimeoutExpired:
        return None, f"stopped after {timeout} seconds"
    return p.returncode, p.stdout if p.returncode == 0 or p.stdout.strip() else p.stderr


# ------------------------------------------------------------------ one search for everybody --
def boards():
    """The jobs of the open boards. The question is the same for everybody: the board's own list."""
    import ats_boards
    yield from ats_boards.scan(POOL_DAYS, all_roles=True, me=world.person({"places": ["Ireland"]}), only=OPEN_BOARDS)


def needs(store):
    """What the pool has to hold for our customers: the sites that the team left on for one of them, and their countries ("in IE"). It names nobody. Without
    a word from GradHarbour, Workday is off and the others are on, as in its list of settings."""
    import board_readers
    team = {cid: gh.engine(cid) for cid in gh.linked(store)}
    sites = {s for s in {*sources_ie.LISTS, "workday", "boards"} if any(x.get(f"sources.sites.{s}.on", s != "workday") for x in team.values())}
    return sites | {f"in {cc}" for cid in team for cc in board_readers.Near(world.me(cid)).lands}


def employers(need):
    """The jobs in Ireland that employers list themselves (sources_ie.py). A site that no customer has switched on is not read. need: needs()."""
    yield from sources_ie.scan(POOL_DAYS, [s for s in sources_ie.LISTS if s in need])


def large_employers(need):
    """The jobs of the big employers that list them on Workday or on a career page of their own (tools/board_readers.py). Their lists are long, so only
    adverts in Ireland and in the countries of our customers are opened: the question names countries, never a customer. Off and on as in employers()."""
    import ats_boards
    import board_readers
    systems = [s for s in board_readers.READERS if s not in sources_ie.LISTS] if "boards" in need else []
    systems += ["workday"] if "workday" in need else []
    if not systems:
        return
    places = sorted({"Ireland", *(world.label_of(world.place_of(world.LANDS[cc]["n"])[0]) for cc in (x[3:] for x in need if x.startswith("in ")) if cc in world.LANDS)})
    yield from ats_boards.scan(POOL_DAYS, all_roles=True, me=world.person({"places": places}), only=systems)


def not_for(store, cid):
    """(the sites that the team switched off for this customer, the employers where they never want to work)"""
    team = gh.engine(cid)
    never = (store.get(cid, "settings", gh.CONN) or {}).get("never_apply_to") or []
    return {site for site in SITES if team.get(f"sources.sites.{site}.on") is False}, {gh.employer(x) for x in never} - {""}


def looks_for():
    """The titles that the customer we work for looks for."""
    return [*(companies.client_says("targets", "roles") or []), *(companies.keywords() or [])]


def every_employer(store):
    """The jobs for our customers at employers that are on none of our lists (open_list.py): who has one now, whoever it is, then what the employer's
    own board says. What is asked goes by titles and places. No customer is named, and none can be told from what is kept."""
    asks = []
    for cid in gh.linked(store):
        with ws.acting(cid):
            asks.append(open_list.Ask(world.me(cid), looks_for(), *not_for(store, cid), gh.employer))
    yield from open_list.scan(asks)


def whole(text):
    """The text that a board gives with a job, "" when it is more than one advert can be: then the page itself is read. Never a part of it."""
    text = str(text or "")
    return text if len(text) <= one_role.MOST else ""


def once(jobs):
    """These jobs, each one once and with what the search needs. An address that could be a page of many jobs ("/o/accounts-assistant" has no number)
    counts together with the employer and the title."""
    rows, seen = [], set()
    for j in jobs:
        key = db.job_link(j.get("url")) or (db.link_key(j.get("url")), db.job_key(j.get("company"), j.get("title")))
        if j.get("company") and j.get("title") and j.get("url") and key not in seen:
            seen.add(key)
            rows.append({**{k: j.get(k) or "" for k in ("company", "title", "location", "url", "posted", "source")}, "text": whole(j.get("text"))})
    return rows


def pool(store):
    """Every job of the boards on our lists, read once in about two hours for everybody, and the jobs of every other employer (open_list.py keeps those
    itself, so that a new customer has theirs in the same hour). The files are beside the database and hold nothing about a customer. The lines of a computer of the
    team share them (few.py): one line reads at a time, and for whoever was here in the last day, so the next one finds theirs.
    What Scrape Studio found is not read here: GradHarbour compares it with each customer and puts it on their list itself (server/job-fits.mjs)."""
    path, need = open_list._path("gradharbour-jobs.json"), needs(store)
    with few.one_by_one("boards", 1200):
        kept = ws.read_json(path) or {}
        there = kept.get("for") or {}
        rows = kept.get("jobs") if 0 <= time.time() - kept.get("at", 0) < POOL_TIME and need <= set(there) else None
        if rows is None:
            there = open_list.still(there, need, 24 * HOUR)
            rows = once(itertools.chain(boards(), employers(set(there)), large_employers(set(there))))
            if rows:
                ws.save_json(path, {"at": time.time(), "for": there, "jobs": rows})
        return once(itertools.chain(rows, every_employer(store)))


def level_off(store, cid):
    """How many steps the level of a title is away from what this customer looks for, as a function (same_words.steps_off)."""
    says = store.get(cid, "settings", gh.CONN) or {}
    return lambda title: same_words.steps_off(title, says.get("seniority"), says.get("roles") or [])


def wanted(store, cid, rows):
    """The jobs of the pool from the sites that the team switched on for this customer, with a title in the field of their search, not at an employer
    where they never want to work, and not two steps above or below their level: a graduate is no head of finance. The website has the same rule."""
    off, never = not_for(store, cid)
    off, steps, title_out = [SITES[site] for site in off], level_off(store, cid), gh.title_out(cid)
    with ws.acting(cid):
        words = looks_for()
        since = gh.first_day(cid, run_schedule.today())          # an older advert is for nobody here; one without a day may be new
        return [j for j in rows if not 0 < day_of(j.get("posted")) < day_of(since) and not any(re.search(rx, j["url"], re.I) for rx in off) and gh.employer(j["company"]) not in never and not title_out(j["title"])
                and companies.wanted(j["title"], None, None) and not same_words.for_animals(j["title"], words) and steps(j["title"]) <= 1]


def day_of(text):
    """The first day in a text as a number, 20261225. 0: it names none."""
    day = re.search(r"\d{4}-\d\d-\d\d", text or "")
    return int(day.group().replace("-", "")) if day else 0


def search(store, cid, rows, most):
    """Find the customer's jobs in the pool and put the best on their list. Returns {why: how many were left out}."""
    path = ws.path("jobs", "found.json", cid=cid)
    wanted_here = wanted(store, cid, rows)
    ws.save_json(path, wanted_here)
    code, said = tool(cid, "find_jobs.py", "--import", path, "--offline", "--json", "--max", "1000")
    if code != 0:
        raise ws.WsError(f"The search did not work: {said.strip()[-200:]}")
    left = {}
    for j in json.loads(said)["jobs"]:
        flags = [f for f in j["flags"] if not f.startswith("tracked as")]
        if flags:
            why = gh.why_out(" ".join(flags))
            left[why] = left.get(why, 0) + 1
    found, steps = ws.path("jobs", "candidates.json", cid=cid), level_off(store, cid)
    texts, jobs = {db.job_link(j["url"]): j["text"] for j in wanted_here}, ws.read_json(found) or []
    # First the adverts that a true CV can reach (truth.thin). Then the best: how well title, town and day fit (companies.rank, the way of career-ops), a level
    # that is one step off counts less. Then the newest.
    poor = {j["url"]: bool(not j["flags"] and too_thin(cid, j["title"], texts.get(db.job_link(j["url"])))) for j in jobs}
    ws.save_json(found, sorted(jobs, key=lambda j: (bool(j["flags"]), not j["clear"], poor[j["url"]], steps(j["title"]) - j.get("points", 0), not j["top_tier"], -day_of(j.get("posted")))))
    progress.note(gh, store, cid, "find", count=len(wanted_here))
    code, said = tool(cid, "applyjet.py", "shortlist", "--top", str(most), "--json")
    if code != 0:
        raise ws.WsError(f"The list was not made: {said.strip()[-200:]}")
    return left


# ------------------------------------------------------------------ what is there to do --
def steps(store, cid, run):
    """The roles that need an agent, in the order of the work: [{id, match, company, role, link, step, do, asked, note}]. What the team asked for is first."""
    asked, apps, own = {o["job"]: o for o in run.get("orders") or [] if o.get("job")}, clients.rows(cid, store), clients.schedule(cid, store) or {}
    out = []
    with ws.acting(cid):
        me = world.me(plan=own)
        for r in tracker.actionable(apps):
            d, order = apps[r["id"]], asked.get(r["id"])
            if r["step"] not in OTHERS and (order or r["id"] not in (run.get("leave") or []) and run_schedule.job_ok(d, own, me)[0]):
                out.append({"id": r["id"], "company": d.get("company"), "role": d.get("role"), "link": d.get("link"), "step": r["step"],
                            "do": tracker.for_client(r["hint"]), "asked": order["kind"] if order else None, "note": order.get("note") if order else None,
                            "rank": (tracker.STEP_RANK.get(r["step"], 99), tracker.PRI_RANK.get(r["priority"] or "med", 1), -(r["fit"] or 0))})
    made = sum(bool((apps.get(x) or {}).get("gates_passed")) for x in run.get("ready") or [] if x not in asked)
    if made >= run.get("cvs", 0):
        out = [x for x in out if x["asked"] or x["step"] not in CV_STEPS]
    most = gh.engine(cid).get("gh.at_employer", 2)               # GradHarbour counts too, so another computer can't go round it
    out = [x for x in out if x["asked"] or x["step"] not in CV_STEPS or not gh.full(apps, x["id"], most)]
    no = {x["id"] for x in out if one_role.declined(apps[x["id"]], apps.values())}      # like a role that the team declined: last
    late = run.get("late") or []                                 # the facts are too thin for these adverts: whatever can end in a CV comes first
    out = [x for x in out if x["asked"] or x["step"] != "evaluate" or x["id"] not in late or x["id"] in late[:MOST_THIN] and made < run.get("cvs", 0)]
    says = lambda d: str(d.get("notes") if str(d.get("notes")).startswith("posted ") else d.get("created") or "")   # the day of the advert, else the day it came on the list
    # A role that the job filter leaves out gets no CV by itself: too old, a low fit, or the words of its title. What the team asked for always does.
    old, since = gh.too_old(cid), day_of(gh.first_day(cid, run_schedule.today()))
    there = lambda x: (store.remote(cid, gh.CONN, "applications", x) or {}).get("remote_id")
    out = [x for x in out if x["asked"] or apps[x["id"]].get("gates_passed") or apps[x["id"]].get("resume") or not (there(x["id"]) in old or 0 < day_of(says(apps[x["id"]])) < since)]
    off, first = level_off(store, cid), gh.team_order(cid)       # what the team put first by hand goes before what we think is best

    def suits(d):                                                # as in search(): between roles that nobody has judged yet, the one whose title, town and day fit best
        return companies.rank({"title": d.get("role"), "company": d.get("company"), "location": d.get("location"), "posted": says(d).removeprefix("posted ")}, me)[0] - off(d.get("role"))
    for x in out:
        x["rank"] = (not x["asked"], first.get(there(x["id"]), len(first)), x["id"] in no, x["id"] in late, apps[x["id"]].get("eval_verdict") != "build", *x["rank"])      # judged as worth a CV, by a run that ended before it was made
    with ws.acting(cid):
        out.sort(key=lambda x: (*x["rank"], -suits(apps[x["id"]]), -day_of(says(apps[x["id"]]))))
    # Of equal rank, what waits on the customer's list and what was found today take turns. A new one has a day and a point for it, so the list would wait for ever.
    turn = collections.Counter()
    for x in out:
        new = not (apps[x["id"]].get("external") or {}).get(gh.CONN)
        turn[x["rank"], new] += 1
        x["rank"] = (*x["rank"], turn[x["rank"], new], new)
    out = sorted(out, key=lambda x: x.pop("rank"))[:MOST_ROLES]
    return [{**x, "match": (store.remote(cid, gh.CONN, "applications", x["id"]) or {}).get("remote_id")} for x in out]     # None: GradHarbour does not have it yet


def plan_of(store, cid):
    """What the agent needs for one customer: the plan, in one record."""
    run, c = gh.run_now(store, cid), store.client(cid)
    team = gh.engine(cid)
    return {"client": cid, "name": c["name"], "run": run["id"], "folder": ws.root(cid), "stop": progress.halted(gh, store, cid), "cvs": run.get("cvs", 0),
            "ready": len(run.get("ready") or []), "roles": steps(store, cid, run), "settings": {k[3:]: v for k, v in sorted(team.items()) if k.startswith("gh.") and v not in gh.EMPTY},
            "finish": f"{progress.RUN} finish {cid}"}


def tell(p):
    """The plan of one customer in words."""
    head = f"\n{p['name']} ({p['client']}), folder {p['folder']}"
    if p["stop"]:
        return f"{head}\n  STOP: {p['stop']}. Do nothing more. Then: {p['finish']}"
    lines = [head, f"  At most {db.count(p['cvs'], 'new CV')} in this run. Every command below is for {p['client']} only.",
             *([f"  Note of the team: {p['settings']['note']}"] if p["settings"].get("note") else [])]
    for n, r in enumerate(p["roles"], 1):
        lines.append(f"  {n}. {r['company']}, {r['role']} ({r['id']}): {r['step']}" + (f". THE TEAM ASKED FOR THIS: {r['asked']}" + (f", \"{r['note']}\"" if r["note"] else "") if r["asked"] else ""))
    return "\n".join([*lines, f"  Begin: {progress.RUN} next {p['client']}"])


# ------------------------------------------------------------------ orders of the team --
def sent_cv(store, cid, job):
    return ((store.remote(cid, gh.CONN, "applications", job) or {}).get("base") or {}).get("cv") or {}


def on_list(store, cid, order):
    """The role on the customer's list that an order is about, or None."""
    return next((d for d in store.list(cid, "applications") if (store.remote(cid, gh.CONN, "applications", d["id"]) or {}).get("remote_id") == order["matchId"]), None)


def role_of(store, cid, order):
    """The same for work on it. Waits when there is none, or when it is over."""
    job = on_list(store, cid, order)
    if not job:
        raise gh.Waits("This role is not on the customer's list here.")
    if job["status"] in gh.SENT or job["status"] in gh.ENDED:
        raise gh.Waits(f"This role is {job['status']} already.")
    return job


def advert_of(store, cid, order):
    """The advert of a role as it is on this computer, "" when it is not. An employer often takes it down before the interview."""
    with ws.acting(cid):
        return one_role.read((on_list(store, cid, order) or {}).get("jd_file") or "")


def take_order(store, cid, order):
    """Put an order of the team into the customer's list. Returns the order as the run keeps it. An order that can't be done raises Waits."""
    out = {k: order.get(k) for k in ("id", "kind", "matchId", "note")}
    if not order.get("matchId"):
        return out
    job = role_of(store, cid, order)
    note, had = gh.plain(order.get("note")), sent_cv(store, cid, job["id"])
    change = {}
    if order["kind"] == "cv":                                    # a CV that is there already is written again
        change = {"eval_reason": progress.ASKED + (f": {note}" if note else ""), "eval_verdict": "build", "priority": "high", "handoff": None,
                  **({"resume_md": None, "gates_passed": False} if job.get("resume") else {})}
    elif order["kind"] == "letter":
        change = {"letter_needed": True, "letter": None, "handoff": None, "priority": "high"}
    if change:
        store.put(cid, "applications", {"id": job["id"], **change}, gh.ACTOR)
    return {**out, "job": job["id"], "had": had.get("letter" if order["kind"] == "letter" else "sha256")}


def end_orders(store, cid, run, rows):
    """Tell GradHarbour for each order that is not about the whole run how it went. rows: what the push said."""
    for o in run.get("orders") or []:
        if o["kind"] in progress.OF_RUN:
            continue
        if not o.get("job"):                                     # look at all adverts again
            seen = [d for d in store.list(cid, "applications") if d.get("open_checked") == ws.today(cid)]
            closed = sum(d.get("open_check") == "closed" for d in seen)
            progress.end_order(gh, store, o["id"], "done", f"{db.count(len(seen), 'advert')} looked at, {closed} closed.", run["id"])
            continue
        d, now = store.get(cid, "applications", o["job"]) or {}, sent_cv(store, cid, o["job"])
        new = now.get("letter" if o["kind"] == "letter" else "sha256")
        said = [x["why"] for x in rows["waits"] if x["job"] == o["job"]] + [x["text"] for x in rows["did"] if x["job"] == o["job"] and x["state"] in ("rejected", "ignored")]
        good = o["kind"] == "open-check" or bool(new) and new != o.get("had")
        what = {"cv": "The new CV", "letter": "The new letter"}.get(o["kind"])
        refused = next((x["text"] for x in rows["did"] if x["job"] == o["job"] and x["state"] == "rejected"), None) if what and o["job"] in (run.get("ready") or []) else None
        progress.end_order(gh, store, o["id"], "done" if good else "failed", (f"{what} is with the role." if what else f"The advert: {d.get('open_check')}.") if good else
                           f"{what} was written, and GradHarbour did not take it: {refused.rstrip('.')}." if refused else
                           f"{what} is ready and goes out with a later run: {(run.get('stop') or said[0]).rstrip('.')}." if what and (run.get("stop") or said) and o["job"] in (run.get("ready") or []) else
                           f"{what} was not made: " + (run.get("stop") or run.get("failed") or next(iter(said), None) or d.get("handoff") or "no version passed our checks"), run["id"])


# ------------------------------------------------------------------ words that the team changed --
def edited(link, store, cid, row, who, order):
    """Somebody of the team changed words of a CV: the file is made from exactly these words, without a model, and every check runs again. What does
    not pass is not kept: the version before stays, here and at GradHarbour, and the answer says which line does not stand in the facts."""
    ask = alone.asked(link, who, order)
    if ask["order"].get("made"):                                 # it arrived, and only our answer was lost
        return {}
    x = next(iter(batch.plan(store, cid)), {})
    if x.get("hard"):
        raise gh.Waits(f"No work for this customer now: {x['why']}.")
    id, me = role_of(store, cid, order)["id"], new_id()
    store.claim(cid, batch.WORK, me, 1800)
    try:
        clients.sync(store, cid)
        path = ws.path("data", "applications.json", cid=cid)
        with ws.acting(cid):
            d = tracker.load(path)[id]
            files = one_role.names(d)
            stem = os.path.splitext(d.get("resume") or "")[0]
            kept = {ws.path(p): None for p in (files["cv"], d.get("resume_md"), stem and f"{stem}.docx", stem and f"{stem}.pdf", f"data/checks/{id}.json") if p}
            for p in kept:
                with contextlib.suppress(OSError), open(p, "rb") as f:
                    kept[p] = f.read()
            papers = lambda: {os.path.join(ws.path(part), x) for part in ("resumes", "resumes_md") if os.path.isdir(ws.path(part)) for x in os.listdir(ws.path(part))}
            there = papers()

        def back():
            """The version before is the one that counts again."""
            with ws.acting(cid):
                for p in (papers() - there) | {p for p, data in kept.items() if data is None and os.path.isfile(p)}:
                    os.remove(p)
                for p, data in kept.items():
                    if data is not None:
                        with open(p, "wb") as f:
                            f.write(data)
                apps = tracker.load(path)
                apps[id] = d
                tracker.save(apps, path)
            clients.sync(store, cid)
        try:
            built(store, cid, id, d, files, ask["ask"]["text"])
            clients.sync(store, cid)
            store.release(cid, batch.WORK, me)                   # push() takes them itself
            rows = push(link, store, cid, row, id, order["matchId"])
            if rows["error"]:                                    # GradHarbour has it or not: the next start asks again
                raise gh.LinkError(rows["error"])
            if not any(x["kind"] == "cv" and x["job"] == id and x["state"] in ("created", "updated", "duplicate") for x in rows["did"]):
                why = [x["why"] for x in rows["waits"] if x["job"] in (id, cid)] + [x["text"] for x in rows["did"] if x["state"] in ("rejected", "ignored")]
                raise gh.Waits(f"The new version passed every check and could not be stored: {(why or ['GradHarbour did not take it'])[0].rstrip('.')}.")
        except BaseException as e:
            if not isinstance(e, gh.LinkError):
                back()
            raise
        return {}
    finally:
        store.release(cid, batch.WORK, me)


def built(store, cid, id, d, files, text):
    """Make the CV of a role from these words and check it. Waits when it did not pass. Nothing is sent."""
    with ws.acting(cid):
        path, had = ws.path(files["cv"]), one_role.read(d.get("resume_md") or files["cv"])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            notes = re.search(r"^## key optimi[sz]ations.*", had, re.I | re.M | re.S)
            f.write(text.strip() + "\n" + (f"\n{notes.group()}" if notes else ""))
        code = d.get("resume_code") or one_role.code(d, [x for k, x in clients.rows(cid, store).items() if k != id])
        advert = one_role.read(d.get("jd_file") or "")
    if not advert:                                               # written on another computer: the advert is read again
        read_advert(cid, {**d, "step": "jd"}, id, *kept_advert(store, cid, d))
        now = clients.rows(cid, store)[id]
        with ws.acting(cid):
            advert = one_role.read(now.get("jd_file") or "")
        if not advert:
            raise gh.Waits("The advert can't be read any more, so the score can't be checked again. Ask for a new CV instead.")
        d = now
    if d.get("handoff"):                                         # it was about the version before
        tool(cid, "applyjet.py", "set", id, "handoff=")
    if not d.get("keywords"):
        tool(cid, "applyjet.py", "set", id, f"keywords={','.join(list(one_role.truth.terms(advert))[:25])}")
    out, words = tool(cid, "applyjet.py", "build", os.path.basename(files["cv"]), code, "--id", id)
    if out:
        raise gh.Waits(f"The file could not be made: {gh.plain(words.strip()[-200:]).rstrip('.')}.")
    now = clients.rows(cid, store)[id]
    out, words = tool(cid, "applyjet.py", "gates", files["cv"], d["jd_file"], now["resume"], "--id", id, "--json", timeout=600)
    try:
        got = json.loads(words)
    except ValueError:
        raise gh.Waits("The checks did not run on this computer.") from None
    if not got["ok"]:
        bad = [r for r in got["gates"] if r["status"] == "FAIL" and r["required"] or r["status"] == "SKIP" and r["required"]]
        with ws.acting(cid):
            lines = one_role.not_in_facts({**now, "resume_md": files["cv"]})
        rest = [{"name": r["gate"], "note": gh.plain(r["detail"], 200)} for r in bad if r["gate"] != "facts" or not lines]
        raise alone.Not(f"{db.count(len(lines), 'line')} {'does' if len(lines) == 1 else 'do'} not stand in the facts." if lines else f"The changed CV did not pass {db.count(len(rest), 'check')}.", {"lines": lines, "checks": rest[:8]})


# ------------------------------------------------------------------ start ----------
def new_id():
    return time.strftime("r-%Y%m%d%H%M-", time.gmtime()) + uuid.uuid4().hex[:6]


def start(a):
    if ws.client() != ws.ME:
        raise gh.LinkError(f"This run works for {ws.client()} only, and start is about everybody.")
    link, store, problems, left = gh.Link(*gh.settings(a.agent)), db.Store(), [], []
    with contextlib.closing(store), gh.claimed(store, ws.ME) as alive:
        data = gh.on_roster(link)
        if few.only():                                           # a line of a computer of the team: it reads only its own customer
            data["people"] = [p for p in data["people"] if p["candidateId"] == few.only()]
        for r in gh.roster(link, store, True, data):
            if r["state"] in ("delete", "unsure"):
                problems.append(f"{r['client'] or r['name']}: {r['why']}")
        progress.keep(gh, store, next=progress.clock(HOUR))
        answer, _ = progress.beat(link, store, force=True)
        people = {p["candidateId"]: p for p in data["people"]}
        here = {cid: people[g["id"]] for cid, g in gh.linked(store).items() if g["id"] in people}
        for cid in here:                                         # what broke off, and what waited for the network
            run = gh.run_now(store, cid)
            if run.get("id") and (run.get("ended") or not at_work(store, cid, run)):
                problems += finish_one(link, store, cid, None if run.get("ended") else "The agent stopped without a word.")["problems"]
            else:
                with contextlib.suppress(gh.LinkError):
                    gh.send_calls(link, store, cid)
        unsent = {cid for cid in here if gh.run_now(store, cid).get("ended")}       # GradHarbour could not be reached: nothing new before that has arrived
        problems += pull_changed(link, store, {cid: p for cid, p in here.items() if cid not in unsent})
        problems += send_held(link, store, {cid: p for cid, p in here.items() if cid not in unsent})
        orders = {}
        for o in answer.get("orders") or []:
            cid = next((c for c, p in here.items() if p["candidateId"] == o["candidateId"]), None)
            if cid:
                orders.setdefault(cid, []).append(o)
            elif few.only() in (None, o["candidateId"]):         # another line has the others
                progress.end_order(gh, store, o["id"], "failed", "This customer is not on the list of the tool.")
        for cid, mine in list(orders.items()):                   # what the program answers by itself: nobody has to be free for it
            for o in [o for o in mine if o["kind"] in alone.KINDS]:
                if o["kind"] == "edit" and gh.run_now(store, cid).get("id"):       # an agent is at their files now: with a later start
                    continue
                alive()
                mine.remove(o)
                work = {"edit": lambda *x, cid=cid: edited(x[0], store, cid, here[cid], *x[2:]), "prepare": lambda *x, cid=cid: alone.prepare(*x, advert_of(store, cid, x[3]))}.get(o["kind"], alone.score)
                problems += filter(None, [alone.do(link, cid, {"candidateId": o["candidateId"], "email": here[cid]["email"]}, o, work)])
            if not mine:
                del orders[cid]
        rows = {x["client"]: x for x in batch.plan(store) if x["client"] in here}
        for cid, x in rows.items():
            if x["why"] == "paused":
                x["why"] = not_started(store, cid) if here[cid].get("autopilot") else "the team has not started them, or paused them: Operations > Control, Start"
            if x["why"] == "the last search brought nothing more":
                x["why"] = "we looked for them less than two hours ago"
            if cid in unsent:
                x["why"] = "their last run is not at GradHarbour yet: the next start sends it"
            if not x["hard"] and (why := no_job(cid)):
                x.update(hard=True, why=why)
        few.looked(rows, here)
        for cid in [c for c in rows if a.gpt and here[c].get("gpt") is not True]:
            rows[cid].update(hard=True, why="Claude can't work on this computer now, and ChatGPT is not switched on for them")
        busy = [cid for cid, x in rows.items() if x["worker"]]
        for cid in [c for c in orders if rows[c]["hard"] and c not in busy and c not in unsent]:
            for o in orders.pop(cid):
                progress.end_order(gh, store, o["id"], "failed", f"No work for this customer now: {rows[cid]['why']}")
        due = [c for c in rows if c not in busy and c not in unsent and not rows[c]["hard"] and (c in orders or answer.get("works", "auto") == "auto" and {"find", "tailor"} & set(rows[c]["for"]))]
        due = [] if answer.get("works") == "paused" else due       # the team paused this computer (Operations > Team > Computers)
        due.sort(key=lambda c: c not in orders)                  # what the team asked for comes first, else the order of tools/batch.py
        free = min(batch.places(list(rows.values()), a.customers), data.get("parallel") or 8)
        ready = []
        for cid in due:
            alive()
            if len(ready) >= free:
                left.append({"client": cid, "why": f"the next run: {free} customers at the same time"})
                continue
            try:
                got = begin(link, store, cid, rows[cid], orders.get(cid) or [], here[cid], problems)
            except (gh.LinkError, db.DbError, SystemExit, OSError, ValueError) as e:       # a problem with one customer never stops the others
                problems.append(f"{cid}: {e}")
                if gh.run_now(store, cid).get("id"):
                    problems += finish_one(link, store, cid, str(e))["problems"]
                continue
            ready += [cid] if got else []
            if not got and not any(x.startswith(f"{cid}:") for x in problems):
                left.append({"client": cid, "why": "looked, and nothing new for a model"})
        if ready or progress.kept(gh, store).get("ends"):
            progress.beat(link, store, take=0, force=True)       # the team sees at once who is at work, and we hear a stop before any work
        for cid in [c for c in ready if progress.halted(gh, store, c)]:
            ready.remove(cid)
            left.append({"client": cid, "why": progress.halted(gh, store, cid)})
            problems += finish_one(link, store, cid)["problems"]
        left += [{"client": cid, "why": x["why"] or "nothing to do now"} for cid, x in rows.items() if cid not in due and cid not in busy]
        plan = [{**plan_of(store, cid), "gpt": here[cid].get("gpt") is True} for cid in ready]
        out = {"ok": True, "plan": plan, "at_work": busy, "not_now": left, "problems": problems, "runs_left_today": answer.get("runsLeftToday")}
    if a.json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
    else:
        print("\n".join([f"{db.count(len(ready), 'customer')} to work for, one after the other in this order." if ready else "Nothing to do for a model now.",
                         *(tell(p) for p in out["plan"]), "",
                         *(f"At work already: {c}: {progress.RUN} next {c}" for c in busy), *(f"Not now: {x['client']}: {x['why']}" for x in left), *(f"PROBLEM: {x}" for x in problems)]).rstrip())
    return 0 if ready else NOTHING


def not_started(store, cid):
    """Why somebody whom the team started gets no work yet, in words that say what a person must do."""
    left = [why for _, why in clients.missing(cid, store.client(cid), clients.schedule(cid, store))]
    if any("to be confirmed" in x for x in left):
        return "their facts wait for a person of the team: Operations > Control > Facts to check"
    return left[0] if left else "paused on this computer, by a person here"


def no_job(cid):
    """Why no CV of somebody can pass: their facts speak of jobs, and no check can read one in them (guard.py: "facts.md names no employer"). "" when all is well. The website
    writes every job in the one form that is read, and confirms no facts without it (server/fact-jobs.mjs), so this is for what it could not read either. No AI is asked then."""
    with contextlib.suppress(OSError):
        with open(ws.path("profile", "facts.md", cid=cid), encoding="utf-8-sig") as f:
            text = f.read()
        part, said = "experience", []                            # the lines about their work, and those above the first heading
        for line in text.splitlines():
            if line.startswith("## ") or own_words.head_of(line):
                part = own_words.head_of(line)
            elif line.startswith("# "):
                part = "experience"
            elif part == "experience":
                said.append(line)
        if not guard._employers(guard._Text(text)) and guard.ranges("\n".join(said)):
            return "no job can be read in their facts, so every CV would be refused. Each job is one line: ### Data Analyst | Example Ltd, Cork | Jan 2023 - Present. Change the facts at GradHarbour"
    return ""


def at_work(store, cid, run):
    return any(x["client"] == cid and x["step"] == batch.WORK and x["worker"] == run["id"] for x in store.leases())


def pull_changed(link, store, here):
    """Read again whom GradHarbour changed since we read them last. Returns the problems."""
    revs = {cid: {"settings": p.get("settingsRev"), "jobs": p.get("jobsRev")} for cid, p in here.items()}
    seen = lambda cid: (store.remote(cid, gh.CONN, "agent_runs", "seen") or {}).get("base")
    rows = gh.each(store, [cid for cid in here if revs[cid] != seen(cid)], lambda cid, out, alive: gh.pull(link, store, cid, out, here[cid]), ws.limit("parallel"))
    for r in rows:
        if r["ok"]:
            store.set_remote(r["client"], gh.CONN, "agent_runs", "seen", None, "", revs[r["client"]])
    return [f"{r['client']}: {r['error']}" for r in rows if r["error"]]


def push(link, store, cid, row, job=None, match=None):
    """Everything of a customer goes to GradHarbour. job: of this role only, because the team asked for it (match: its name there)."""
    def work(_, said, alive):
        p = gh.Push(link, store, cid, said, alive, True, {job} if job else set(), row)
        p.ordered |= {match} - {None}
        p.run()
    rows, = gh.each(store, [cid], work, 1)
    return rows


def stuck(rows, jobs):
    """{job: why}: the finished CVs that are not at GradHarbour yet. One that came too late, after another CV or an approval, is thrown away."""
    return {x["job"]: x["why"] for x in rows["waits"] if x["kind"] == "cv" and x["job"] in jobs and not re.match(gh.NEWER, x["why"])}


def not_taken(store, cid, rows):
    """A finished CV that GradHarbour refused for what is in it. Its team reads why beside the role (progress.waits_of), and no later run writes the same CV again, until
    somebody asks for it or a newer program tries it (gradharbour.py, left_to_a_person)."""
    there = lambda job: (store.remote(cid, gh.CONN, "applications", job) or {}).get("remote_id")
    new = [{"kind": "cv", "text": gh.plain(f"{gh.NOT_TAKEN}: {x['text']}", 200), "app": progress.version(), "matchId": there(x["job"])}
           for x in rows["did"] if x["kind"] == "cv" and x["state"] == "rejected" and there(x["job"]) and not sent_cv(store, cid, x["job"]).get("sha256")]
    if new:
        gh.set_run(store, cid, lambda run: run.update(waits=[*new, *(run.get("waits") or [])]))


def send_held(link, store, here):
    """CVs that were ready and could not go, because the team paused somebody for example, go out as soon as they can, also when there is no other work. One that
    still can't go stays here for a day (few.py clear). Returns the problems."""
    out = []
    for cid, person in here.items():
        held = (store.remote(cid, gh.CONN, "agent_runs", "held") or {}).get("base") or {}
        if person.get("autopilot") and not gh.run_now(store, cid).get("id") and held:
            rows = push(link, store, cid, person)
            if rows["error"]:
                out.append(f"{cid}: {rows['error']}")
            else:
                left = stuck(rows, held.get("jobs") or [])
                store.set_remote(cid, gh.CONN, "agent_runs", "held", None, "", {**held, "jobs": list(left)} if left else {})
    return out


def begin(link, store, cid, row, orders, person, problems):
    """Everything for one customer that needs no model. True when there is work for a model: then the customer is ours, here and at GradHarbour.
    Else the run is reported and over already."""
    kinds, id, began = {o["kind"] for o in orders}, new_id(), time.time()
    batch.claim(store, id, cid, seconds=progress.WORK_TIME, any_time=True)
    kept = []
    for o in orders:
        try:
            kept.append(take_order(store, cid, o))
        except gh.Waits as e:
            progress.end_order(gh, store, o["id"], "failed", str(e))
    most = clients.schedule(cid, store).get("max_per_run") or batch.MANY
    room = max(0, person.get("dailyCap", 0) - person.get("builtToday", 0))
    new = kinds & {"run"} or {"find", "tailor"} & set(row["for"])  # an order about one role brings no other CV with it
    gh.set_run(store, cid, lambda run: run.update(
        id=id, started=progress.clock(), last=began, rev=person.get("settingsRev"), orders=kept, leave=[x["id"] for x in row["left_out"]], leases=[], total=0,
        cvs=min(most, room, row["need"] or (most if "run" in kinds else 0)) if new else 0, only_orders=bool(kept) and not new))
    clients.sync(store, cid)
    if kinds & {"run", "find"} or row["for"].get("find"):
        dropped = search(store, cid, wanted_pool(store), max(5, min(MOST_ROLES, 3 * (row["need"] or most))))
        gh.set_run(store, cid, lambda run: run.update(dropped=dropped))
    for o in [o for o in kept if o["kind"] == "open-check"]:
        for k, d in clients.rows(cid, store).items():
            if d.get("link") and d.get("status") in ("shortlisted", "tailored") and o.get("job") in (None, k):
                tool(cid, "applyjet.py", "open-check", d["link"], "--id", k)
                progress.note(gh, store, cid, "open-check", k)
    clean_up(store, cid)
    clients.sync(store, cid)
    todo = steps(store, cid, gh.run_now(store, cid))
    if not todo:
        problems += finish_one(link, store, cid)["problems"]
        return False
    known = {d["id"] for d in store.list(cid, "applications") if (store.remote(cid, gh.CONN, "applications", d["id"]) or {}).get("remote_id")}
    who = {"candidateId": person["candidateId"], "email": person["email"]}
    try:
        for stage in (["find"] if any(x["id"] not in known for x in todo) else []) + ["tailor"]:
            link.call("POST", "/api/agent/leases", {**who, "stage": stage, "seconds": gh.LEASE})
            gh.set_run(store, cid, lambda run: run["leases"].append(stage))
    except gh.LinkError as e:
        if e.status not in (403, 409, 429):
            raise
        problems.append(f"{cid}: {e}")                           # another agent has them, or no more runs today: the order waits for the next hour
        give_back(link, store, cid, who)
        gh.set_run(store, cid, None)
        batch.finish(store, id, cid, None, "given back")
        return False
    gh.set_run(store, cid, lambda run: run.update(total=len(todo), leased=time.time(), last=time.time()))
    return True


POOL = []                                                # the pool of this process, read when the first customer needs it


def wanted_pool(store):
    if not POOL:
        POOL.append(pool(store))
    return POOL[0]


def clean_up(store, cid):
    """Roles that are closed, or whose fit is under the team's lowest: that needs no model."""
    apps = clients.rows(cid, store)
    with ws.acting(cid):
        rows = [r for r in tracker.actionable(apps) if r["step"] in ("close", "skip")]
    for r in rows:
        tool(cid, "applyjet.py", "log", r["id"], *(["closed"] if r["step"] == "close" else ["skipped", "--note", f"fit {apps[r['id']].get('fit')}"]))


# ------------------------------------------------------------------ finish ---------
def give_back(link, store, cid, who):
    for stage in gh.run_now(store, cid).get("leases") or []:
        with contextlib.suppress(gh.LinkError):                  # without an answer it ends by itself after an hour
            link.call("POST", "/api/agent/leases/release", {**who, "stage": stage}, waits=(1,))


def finish_one(link, store, cid, failed=None, cloud=False):
    """The end of a run: send everything, say how each order went, report the numbers, give the customer back. When GradHarbour can't be
    reached the run stays noted as ended, and the next start does the rest. Returns {client, sent, waits, report, problems}."""
    run = gh.run_now(store, cid)
    out = {"client": cid, "sent": [], "waits": [], "report": None, "problems": []}
    if not run.get("id"):
        out["problems"] = [f"{cid}: no run is at work for them."]
        return out
    who = gh.linked(store)[cid]
    who = {"candidateId": who["id"], "email": who["email"]}
    failed = failed or run.get("failed")
    if not run.get("ended"):
        if not progress.halted(gh, store, cid):
            clean_up(store, cid)
        gh.set_run(store, cid, lambda r: r.update(ended=True, failed=failed))
        try:
            batch.finish(store, run["id"], cid, "failed" if failed else "done", failed or f"{len(run.get('ready') or [])} roles finished", len(run.get("ready") or []))
        except SystemExit as e:                                  # a file that can't be read, for example: the rest is still sent
            out["problems"].append(f"{cid}: {e}")
    if run.get("stop") == progress.WHY["busy"] and not run.get("ready"):      # another computer has them, with our key: its steps and its report stay
        end_orders(store, cid, run, {"did": [], "waits": []})
        gh.set_run(store, cid, None)
        return out
    row = next((p for p in gh.on_roster(link)["people"] if p["candidateId"] == who["candidateId"]), {})
    rows = push(link, store, cid, row)
    out["sent"], out["waits"] = rows["did"], rows["waits"]
    if rows["error"]:
        out["problems"].append(f"{cid}: {rows['error']}")
        return out
    not_taken(store, cid, rows)
    try:
        progress.note(gh, store, cid, "push", count=len(rows["did"]))
        end_orders(store, cid, gh.run_now(store, cid), rows)
        if not run.get("stop"):
            gh.set_run(store, cid, lambda r: r.pop("ended", None))
            progress.beat(link, store, take=0, force=True)       # the last look at the steps, and how the orders went
            gh.set_run(store, cid, lambda r: r.update(ended=True))
        held = stuck(rows, run.get("ready") or [])
        errors = ([failed] if failed else []) + [f"{x['job']}: {x['text']}" for x in rows["did"] if x["state"] == "rejected"] + [f"The CV is ready and waits here, {job}: {why}" for job, why in held.items()]
        with gh.claimed(store, cid):
            out["report"] = gh.run_report(link, store, cid, errors, True, "failed" if failed else "done")
        out["problems"] += [f"{cid}: {x}" for x in out["report"]["refused"]]
        give_back(link, store, cid, who)
    except (gh.LinkError, db.DbError) as e:
        out["problems"].append(f"{cid}: {e}")
        return out
    gh.set_run(store, cid, None)
    if held:
        store.set_remote(cid, gh.CONN, "agent_runs", "held", None, "", {"jobs": list(held), "at": time.time()})
    papers = [x for x in out["waits"] if x["kind"] != "match" and not re.match(gh.NEWER, x["why"])]     # a role that nobody has read is found again, and
                                                                 # a CV that came too late, after another one or an approval, is thrown away
    if cloud and papers:
        out["problems"].append(f"{cid}: not deleted, because GradHarbour does not have everything yet ({papers[0]['job']}: {papers[0]['why']}). Settle that, then: "
                               f"python tools/gradharbour.py push {cid} --send, and python tools/clients.py delete {cid} --yes")
    if cloud and not out["problems"]:
        if progress.kept(gh, store).get("ends"):
            progress.beat(link, store, take=0, force=True)
        clients.cmd_delete(argparse.Namespace(id=cid, yes=True))
        out["deleted"] = True
    return out


def send(a):
    """What is ready of a run that goes on: each CV goes as soon as it passed, so its form can begin while the next CV is written. Nothing is over by that: finish sends the
    rest, and whatever did not go now, and reports."""
    link = gh.Link(*gh.settings(a.agent))
    with contextlib.closing(db.Store()) as store:
        cid, run = a.name, gh.run_now(store, a.name)
        if not run.get("id") or run.get("ended") or progress.halted(gh, store, cid):
            rows = {"did": [], "waits": [], "error": None}
        else:
            row = next((p for p in gh.on_roster(link)["people"] if p["candidateId"] == gh.linked(store)[cid]["id"]), {})
            store.release(cid, batch.WORK, run["id"])            # push() takes them itself
            try:
                rows = push(link, store, cid, row)
            finally:
                batch.claim(store, run["id"], cid, seconds=progress.WORK_TIME, any_time=True)
    if a.json:
        print(json.dumps({"ok": not rows["error"], "sent": len(rows["did"]), "error": rows["error"]}, ensure_ascii=False))
    else:
        print(f"{cid}: {rows['error'] or db.count(len(rows['did']), 'thing') + ' sent. The run goes on.'}")
    return 1 if rows["error"] else 0


def finish(a):
    link = gh.Link(*gh.settings(a.agent))
    with contextlib.closing(db.Store()) as store:
        mine = [cid for cid in gh.linked(store) if gh.run_now(store, cid).get("id")]
        if not a.all and a.name not in mine:
            raise gh.LinkError(f"No run is at work for {a.name or 'nobody'}. At work: {', '.join(mine) or 'nobody'}.")
        rows = [finish_one(link, store, cid, a.failed, a.cloud) for cid in (mine if a.all else [a.name])]
    ok = not any(r["problems"] for r in rows)
    if a.json:
        print(json.dumps({"ok": ok, "clients": rows}, ensure_ascii=False, indent=1))
        return 0 if ok else 1
    for r in rows:
        n = r["report"] or {}
        print(f"{r['client']}: " + (f"found {n['found']}, built {n['built']}. The customer is given back." if n else "not finished yet.") + (" Everything about them is deleted here." if r.get("deleted") else ""))
        print("\n".join([*(f"  {x['kind']:<12}{x['state']:<10}{x['job']}" for x in r["sent"]), *(f"  waits       {x['job']}: {x['why']}" for x in r["waits"]),
                         *(f"  PROBLEM     {x}" for x in r["problems"])]))
    return 0 if ok else 1


# ------------------------------------------------------------------ next, watch ----
def kept_advert(store, cid, d):
    """(the text of this advert as GradHarbour keeps it, True when a person of the team pasted it). ("", False) when nothing is kept."""
    there = (d.get("external") or {}).get(gh.CONN) or {}
    if not there.get("advert") or not there.get("match"):
        return "", False
    who = gh.linked(store)[cid]
    try:
        got = gh.Link(*gh.settings()).call("GET", f"/api/agent/roles/{gh.urllib.parse.quote(there['match'], safe='')}/advert?candidateId={gh.urllib.parse.quote(who['id'], safe='')}",
                                           headers={"X-Candidate-Email": who["email"]})
    except gh.LinkError as e:
        if e.status not in (403, 404):
            raise
        return "", False
    return str(got.get("text") or ""), bool(there.get("pasted"))


def read_advert(cid, d, id, text, pasted=False):
    """What no model is needed for: is the advert open, its text into our folder, and does it fit what the customer said on the form. text: the
    advert as the list had it where we found it, at most two hours ago, or as GradHarbour keeps it. It is used when no program can read the page,
    and before the page when a person of the team pasted it: they saw the whole advert."""
    link, hand = d.get("link") or "", lambda why: tool(cid, "applyjet.py", "set", id, f"handoff={why}")
    if d["step"] != "jd":
        said = tool(cid, "applyjet.py", "open-check", link, "--id", id)[1]
        if said.startswith("STOP") or re.match(r"closed\b", said, re.I):
            return
        if not re.match(r"open\b", said, re.I) and text:
            tool(cid, "applyjet.py", "log", id, "open")
        elif not re.match(r"open\b", said, re.I):
            return hand(UNREADABLE)
    save = ("applyjet.py", "jd", link, "--id", id, "--json")
    code, said = (1, "{}") if pasted else tool(cid, *save)
    first = said
    if code and text:
        path = ws.path("tmp", f"{id}.txt", cid=cid)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(f"{d.get('role')}\n\n{text}")
        code, said = tool(cid, *save, "--from-file", path, "--whole")      # it comes from the employer's own list, so it is whole however short it is
        os.remove(path)
    if said.startswith("STOP"):
        return
    why = not_whole(cid, d, said, first)
    if why:                                                  # and no CV is written from it, also not by an order: the file is forgotten
        return tool(cid, "applyjet.py", "set", id, "jd_file=", f"handoff={why}")
    code, said = tool(cid, "world.py", "check", "--id", id)
    why = re.match(r"LEFT OUT:?\s*(.+)", said)
    if code == 1 and why:
        tool(cid, "applyjet.py", "log", id, "skipped", "--note", gh.plain(why[1], 200))


def not_whole(cid, d, said, first):
    """Why the text that was read is not the whole advert of this role, for a person of the team. None: it is. said: what the tool answered, first:
    what it answered when it read the page itself."""
    try:
        got, page = json.loads(said), json.loads(first)
    except ValueError:
        return UNREADABLE
    if not got.get("ok"):
        wall = gh.plain(page.get("wall"), 120)
        return f'unreadable: the page is not the advert, it says "{wall}". Open it in a browser' if wall else UNREADABLE
    with ws.acting(cid):
        text = one_role.read(got.get("file") or "")
    if len(text) > one_role.MOST:
        return f"unreadable: the page has {len(text):,} characters, so it is more than this one advert. Open it in a browser"
    if any(x.startswith("NOT SURE") for x in got.get("left_out") or []):
        return f"unreadable: the page does not name \"{gh.plain(d.get('role'), 80)}\", so it can be the advert of another job. Open it in a browser"
    if got.get("words", 0) < LEAST:
        return f"unreadable: the page has only {db.count(got.get('words', 0), 'word')}, so the advert is not all there. Open it in a browser"
    if CUT.search(text.strip()):
        return "unreadable: the page shows only the first part of the advert. Open it in a browser"


def renew(store, cid):
    """The team changed something for this customer while we work: their new settings and facts count from the next step on."""
    if gh.run_now(store, cid).get("changed"):
        code, said = tool(cid, "gradharbour.py", "pull", cid)
        gh.set_run(store, cid, lambda run: [run.pop(k, None) for k in ("changed", "facts", "told")])       # and the facts and the rules are shown again
        return [] if code == 0 else [f"The change of the team was not read: {said.strip()[-200:]}"]
    return []


def too_thin(cid, role, advert=None, file=None):
    """Why the confirmed facts can't reach the lowest score for this advert (truth.thin), "" when they can, or when there is no text yet."""
    with ws.acting(cid):
        text = one_role.read(file) if file else advert or ""
        return one_role.truth.thin(text, role=role or "") if len(text.split()) >= LEAST else ""


def go_on(store, cid):
    """The next page for the model: (its text, the plan). Everything on the way there that needs no model is done here."""
    lists = {db.job_link(j["url"]): j.get("text") or "" for j in ws.read_json(ws.path("jobs", "found.json", cid=cid)) or []}
    seen, notes = set(), renew(store, cid)
    while True:
        clean_up(store, cid)
        p = plan_of(store, cid)
        r = p["roles"][0] if p["roles"] else None
        if p["stop"] or not r:
            return "\n".join([*notes, tell(p) if p["stop"] else f"No role is left for {p['name']}. Then, for whoever has work left: {progress.RUN} next"]), p
        d = clients.rows(cid, store)[r["id"]]
        if r["step"] in NO_MODEL:
            if (r["id"], r["step"]) in seen:                     # it would go round for ever
                tool(cid, "applyjet.py", "set", r["id"], f"handoff={UNREADABLE}")
            seen.add((r["id"], r["step"]))
            kept, pasted = kept_advert(store, cid, d)
            read_advert(cid, {**d, "step": r["step"]}, r["id"], pasted and kept or lists.get(db.job_link(d.get("link"))) or kept, pasted)
            continue
        team, run = gh.engine(cid), gh.run_now(store, cid)
        if r["step"] == "evaluate" and not r["asked"] and r["id"] not in (run.get("late") or []) and too_thin(cid, d.get("role"), file=d.get("jd_file")):
            gh.set_run(store, cid, lambda run: run.update(late=[*(run.get("late") or []), r["id"]]))
            continue
        had, new = bool(run.get("facts")), r["id"] not in (run.get("read") or [])       # what was shown in this run is not shown again
        now = {"step": NOW.get(r["step"], "write"), "note": gh.plain(f"{r['company']}, {r['role']}", 200)}
        with ws.acting(cid):
            if r["step"] == "evaluate":
                page = one_role.to_read(r["id"], d, team.get("schedule.min_fit"), cid, had, one_role.declined(d, clients.rows(cid, store).values()))
            elif r["step"] == "letter":
                page = one_role.to_write_letter(r["id"], d, cid, r["note"], new, had)
            else:
                poor = too_thin(cid, d.get("role"), file=d.get("jd_file"))
                if poor:                                         # every version for nothing, and a person hears only then what is missing
                    tool(cid, "applyjet.py", "set", r["id"], f"handoff={poor}")
                    continue
                page, now["told"] = one_role.to_write(r["id"], d, cid, r["note"], r["asked"], new, had, bool(run.get("told"))), True
        gh.set_run(store, cid, lambda run: run.update(now, facts=True, read=[*(run.get("read") or []), r["id"]][-50:]))
        with contextlib.suppress(gh.LinkError, db.DbError):      # the team sees what is being done now, not what was done last. A stop is heard with the next command
            progress.beat(gh.Link(*gh.settings()), store, take=0, force=any(run.get(k) != v for k, v in now.items()))
        return "\n".join([*notes, page]), p


def ours(store, a):
    """The role that a command is about. A run has to be at work for this customer, and nobody may have stopped it."""
    if a.name not in gh.linked(store) or not gh.run_now(store, a.name).get("id"):
        raise gh.LinkError(f"No run is at work for {a.name}. Begin with: {progress.RUN} start")
    stop = progress.halted(gh, store, a.name)
    if stop:
        raise gh.LinkError(f"STOP: {stop}. Do nothing more for {a.name}. Then: {progress.RUN} finish {a.name}")
    d = clients.rows(a.name, store).get(getattr(a, "role", None))
    if hasattr(a, "role") and not d:
        raise gh.LinkError(f"{a.name} has no role {a.role}. See: {progress.RUN} next {a.name}")
    return d


def tell_next(store, a, said=()):
    page, p = go_on(store, a.name)
    print(json.dumps({"ok": True, **p, "said": list(said), "page": page}, ensure_ascii=False, indent=1) if a.json else "\n".join([*said, *([""] if said else []), page]))
    return 1 if p["stop"] else 0


def after(a):
    with contextlib.closing(db.Store()) as store:
        if not a.name:
            here = [cid for cid in gh.linked(store) if gh.run_now(store, cid).get("id")]
            a.name = next((cid for cid in here if not progress.halted(gh, store, cid) and plan_of(store, cid)["roles"]), None)
            if not a.name:
                print(json.dumps({"ok": True, "roles": [], "page": ""}) if a.json else f"Nothing is left for a model. Then: {progress.RUN} finish --all" if here else f"No run is at work. Begin with: {progress.RUN} start")
                return 0 if here else 1
        try:
            ours(store, a)
        except gh.LinkError as e:
            if not str(e).startswith("STOP"):
                raise
        gh.set_run(store, a.name, lambda run: [run.pop(k, None) for k in ("facts", "told", "read")])      # whoever asks has nothing before them: the whole page
        return tell_next(store, a)


def fit(a):
    """The model has read an advert: its judgement goes on the list, and to the team with the role."""
    with contextlib.closing(db.Store()) as store:
        d = ours(store, a)
        with ws.acting(a.name):
            path = one_role.names(d)["eval"]
            got, wrong = one_role.judged(one_role.read(path))
        if wrong:
            raise gh.LinkError(f"{path}: " + "; ".join(wrong) + ". Correct it, then the same command again.")
        letter = {"always": True, "never": False}.get(gh.engine(a.name).get("gh.letter"), got["letter"])
        asked = str(d.get("eval_reason") or "").startswith(progress.ASKED)
        pairs = [f"eval_file={path}", f"letter_needed={str(letter).lower()}", f"keywords={got['words']}", *([] if asked else [f"eval_reason={got['why']}"])]
        for words in (("log", a.role, "evaluated", "--score", str(got["score"])), ("set", a.role, *pairs), *([("set", a.role, "eval_verdict=skip")] if got["verdict"] == "skip" and not asked else [])):
            code, said = tool(a.name, "applyjet.py", *words)
            if code:
                raise gh.LinkError(said.strip()[-300:])
        points, least = round(got["score"] * 20), gh.engine(a.name).get("schedule.min_fit")
        low = got["verdict"] != "skip" and not asked and least and points < least
        return tell_next(store, a, [f"{d['company']}, {d['role']}: fit {points}" + (". Left out" if got["verdict"] == "skip" and not asked else f", under the {least} of the team. Left out" if low else ". Noted") + "."])


def check(a):
    """The model has written: build the Word file and the PDF, run every check, and say only what is wrong."""
    with contextlib.closing(db.Store()) as store:
        d, cid = ours(store, a), a.name
        with ws.acting(cid):
            files = one_role.names(d)
            code = d.get("resume_code") or one_role.code(d, [x for k, x in clients.rows(cid, store).items() if k != a.role])
            there = {k: os.path.isfile(ws.path(files[k])) for k in ("cv", "letter")}
        said = []
        letter_only = bool(d.get("gates_passed") and d.get("letter_needed") and not d.get("letter"))
        if not there["letter" if letter_only else "cv"]:
            raise gh.LinkError(f"There is no {files['letter' if letter_only else 'cv']} in the folder of {cid} yet. Write it first.")
        if not letter_only:
            with ws.acting(cid):
                one_role.name_skills(d)
            out, words = tool(cid, "applyjet.py", "build", os.path.basename(files["cv"]), code, "--id", a.role)
            if out:
                raise gh.LinkError(words.strip()[-400:])
            d = clients.rows(cid, store)[a.role]
            out, words = tool(cid, "applyjet.py", "gates", files["cv"], d["jd_file"], d["resume"], "--id", a.role, "--json", timeout=600)
            try:
                got = json.loads(words)
            except ValueError:
                raise gh.LinkError(f"The checks did not run: {words.strip()[-300:]}") from None
            now = clients.rows(cid, store)[a.role]
            if not got["ok"]:
                with ws.acting(cid):
                    tries = len(one_role.truth.kept(a.role).get("tries") or [])
                    page = one_role.to_fix(a.role, d, cid, got["gates"], tries)
                if now.get("handoff"):
                    return tell_next(store, a, [f"{d['company']}, {d['role']}: a person of the team takes this CV now. {now['handoff']}"])
                only_office = [r for r in got["gates"] if r["status"] == "SKIP" and r["required"]]
                print(json.dumps({"ok": False, "gates": got["gates"], "page": page}, ensure_ascii=False, indent=1) if a.json else
                      "\n".join([page, *(f"NOT ABOUT THE TEXT: {r['gate']}: {r['detail']}" for r in only_office)]))
                return 1
            own = next((re.match(r"\d+", r["detail"]) for r in got["gates"] if r["gate"] == "audit"), None)
            said.append(f"{d['company']}, {d['role']}: every check passed. ATS {got['ats_score']}, our own check {own[0] if own else '-'}.")
            d = now
        if d.get("letter_needed") and not d.get("letter") and there["letter"]:
            with ws.acting(cid):
                text = one_role.with_head(one_role.read(files["letter"]))
                with open(ws.path(files["letter"]), "w", encoding="utf-8", newline="\n") as f:
                    f.write(text)
            out, words = tool(cid, "applyjet.py", "letter", files["letter"], code, "--id", a.role)
            if out:
                print(json.dumps({"ok": False, "error": words.strip()}, ensure_ascii=False) if a.json else
                      "\n".join([*said, f"THE LETTER IS NOT READY YET. Correct {files['letter']}:", words.strip()[-600:], f"Then: {progress.RUN} check {cid} {a.role}"]))
                return 1
            said.append("The letter is ready.")
        return tell_next(store, a, said)


def own(a):
    """How the programs that watch starts are started: no window, and the same key."""
    return {"cwd": ROOT, "stdin": subprocess.DEVNULL, "env": {**os.environ, **({"GRADHARBOUR_AGENT": a.agent} if a.agent else {})},
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True})}


def kill(child):
    """End a program that watch started, with everything that it started itself."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGKILL)
    child.wait()


def here(a, *words):
    """One of the commands of this file, in a process of its own. Returns its exit code."""
    return subprocess.run([sys.executable, "-X", "utf8", os.path.abspath(__file__), *words], **own(a)).returncode


def watch(a):
    """Until Ctrl+C: `start` every hour and for an order of the team, once for each order within an hour. The command, which starts the agent,
    only when start leaves something for a model. An agent that ended without finish, or called no command for an hour: what it made is sent, and
    its customers are given back."""
    link, command, child, given, told, due, sign = gh.Link(*gh.settings(a.agent)), a.run or os.environ.get("APPLYJET_RUN"), None, {}, None, 0, 0
    print(f"Listening to {link.url}. " + (f"The agent: {command}" if command else "Orders wait for the next start: there is no command (--run or APPLYJET_RUN)."), flush=True)
    wait = 0
    while not gh.STOP.wait(wait):
        busy, wait = child is not None and child.poll() is None, 120
        if child is not None:
            with contextlib.closing(db.Store()) as store:
                left = [r for r in (gh.run_now(store, cid) for cid in gh.linked(store)) if r.get("id")]
            sign, why = max([sign, *(r.get("last") or 0 for r in left)]), None
            if busy and time.time() - sign > HOUR:
                kill(child)
                busy, why = False, "The agent gave no sign for an hour"
                print(f"{why}, so it was stopped.", flush=True)
            if not busy:
                if left:
                    here(a, "finish", "--all", "--failed", why or f"The agent ended without finish (code {child.returncode})")
                child = None
        try:
            with contextlib.closing(db.Store()) as store:
                answer, lines = progress.beat(link, store, take=5 if command and not busy else 0, force=True)
        except (gh.LinkError, db.DbError) as e:
            if str(e) != told:
                print(e, file=sys.stderr, flush=True)
            told = str(e)
            if getattr(e, "status", None) == 401:
                return 1
            continue
        told, wait = None, answer.get("everySeconds") or 60
        for line in lines:
            print(line, flush=True)
        new = [o["id"] for o in answer.get("orders") or [] if time.time() - given.get(o["id"], 0) > HOUR]
        if command and not busy and (new or a.every and time.time() >= due):
            given.update(dict.fromkeys(new, time.time()))
            due = time.time() + a.every * 60
            print(f"\n{time.strftime('%H:%M')} " + (f"{db.count(len(new), 'order')} of the team." if new else "The hour."), flush=True)
            if here(a, "start") == 0:
                child, sign = subprocess.Popen(command, shell=True, **own(a)), time.time()       # the owner of this computer wrote this command
                print("The agent is started.", flush=True)
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="The hour of work for GradHarbour's customers. In plain words: docs/gradharbour.md")
    every = argparse.ArgumentParser(add_help=False)
    every.add_argument("--json", action="store_true")
    every.add_argument("--agent", metavar="NAME", help="use the key in .gradharbour/agents/NAME.env")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("start", parents=[every], help="get everything ready and print the plan")
    p.add_argument("--customers", type=int, metavar="N", help="at most so many customers in this run")
    p.add_argument("--gpt", action="store_true", help="only ChatGPT works on this computer now: only customers whom an owner switched it on for")
    p = sub.add_parser("next", parents=[every], help="the next page for this customer, or for whoever has work left")
    p.add_argument("name", nargs="?", metavar="client")
    for name, what in (("fit", "take the judgement about a role, then the next page"), ("check", "build and check what was written, then the next page")):
        p = sub.add_parser(name, parents=[every], help=what)
        p.add_argument("name", metavar="client")
        p.add_argument("role", help="the id of the role, as the page says it")
    p = sub.add_parser("send", parents=[every], help="send what is ready already. The run goes on")
    p.add_argument("name", metavar="client")
    p = sub.add_parser("finish", parents=[every], help="send, report and give the customer back")
    p.add_argument("name", nargs="?", metavar="client")
    p.add_argument("--all", action="store_true", help="every customer with a run on this computer")
    p.add_argument("--failed", metavar="TEXT", help="the run did not work: what went wrong")
    p.add_argument("--cloud", action="store_true", help="delete the customer's folder and data here afterwards")
    p = sub.add_parser("watch", parents=[every], help="on a computer that stays on: every hour, and for every order of the team")
    p.add_argument("--run", metavar="COMMAND", help="starts the agent when there is work for a model (default: APPLYJET_RUN)")
    p.add_argument("--every", type=int, default=60, metavar="MINUTES", help="how often without an order (default 60, 0: only for orders)")
    a = ap.parse_args(argv)
    POOL.clear()
    try:
        return {"start": start, "next": after, "fit": fit, "check": check, "send": send, "finish": finish, "watch": watch}[a.cmd](a)
    except (gh.LinkError, db.DbError, SystemExit) as e:
        problem = str(e)
    except KeyboardInterrupt:
        problem = "Stopped. What is done stays done."
    print(json.dumps({"ok": False, "error": problem}, ensure_ascii=False) if a.json else problem, file=sys.stdout if a.json else sys.stderr)
    return 1


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
