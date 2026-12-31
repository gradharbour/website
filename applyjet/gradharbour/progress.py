"""progress.py: GradHarbour's team sees how far the work is, and we hear at once when they stop it, ask for something or change something.

Nobody has to think of it: tools/applyjet.py calls around() for every command. For a customer of GradHarbour with a run
(gradharbour/run.py) it notes the step and the role, and sends the beat (POST /api/agent/beat), at most once in 60 seconds for all the
customers on this computer together. A beat that fails never stops the work and is not tried again before the next minute.

What comes back counts at once: when the team paused a customer, ended the service or stopped the run, the next command for them
refuses to work. Orders of the team and changed customers are told in one line. Who has no run and nobody of GradHarbour pays nothing:
no database is opened and nothing is sent.
"""
import contextlib
import datetime as dt
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, "tools")
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)
import ws  # noqa: E402

EVERY = 60                     # seconds between two beats
WORK_TIME = 3600               # seconds a customer is ours here and at GradHarbour without a sign of life
LEASE_AGAIN = 2400             # seconds after which the steps at GradHarbour are taken again
STEPS = {"find": "find", "shortlist": "shortlist", "open-check": "open-check", "jd": "read", "projects": "write", "build": "build", "gates": "check", "letter": "letter"}
RUN = "python gradharbour/run.py"
OF_RUN = ("run", "find")        # orders that a whole run is for. The others are about one role: end_order() says how each one went
ASKED = "The team asked for this CV"
WHY = {"deleting": "they asked GradHarbour to delete their data", "stopped": "Application Support is stopped for them", "off": "their application service is not on",
       "paused": "the team paused the daily work for them", "ended": "their service is over", "unknown": "GradHarbour does not know them any more",
       "busy": "another run works for them", "over": "this run was closed at GradHarbour"}


def setting(key):
    """A setting of the team for the customer whose data is open, None when there is none (tools/gradharbour.py, apply_settings)."""
    return ((ws.read_json(ws.path("data", "settings", "gradharbour.json")) or {}).get("settings") or {}).get(key)


def rules():
    """gradharbour/truth.py, the checks and the rules of GradHarbour, when the data of one of its customers is open. None for everybody else: then
    the tools do what ApplyJet does."""
    if ws.client() == ws.ME or not os.path.isfile(ws.path("data", "settings", "gradharbour.json")):
        return None
    import truth
    return truth


def worth(d, score):
    """Is a role with this score (1 to 5) worth a CV for the customer whose data is open: True, False, or None when the team set nothing.
    A CV that the team asked for is written whatever the score is."""
    least = setting("schedule.min_fit")
    return True if str(d.get("eval_reason")).startswith(ASKED) else None if not least else round(score * 20) >= least


def version():
    with contextlib.suppress(OSError), open(os.path.join(ROOT, "VERSION"), encoding="utf-8") as f:       # packed for the team's computers
        return f.read().strip()
    up = ws.read_json(os.path.join(ROOT, "gradharbour", "upstream", "UPSTREAM.json")) or {}
    return f"{str(up.get('date'))[:10].replace('-', '.')}+{str(up.get('commit'))[:7]}"


def clock(seconds=0):
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=seconds)).isoformat(timespec="seconds").replace("+00:00", "Z")


# ------------------------------------------------------------------ the hook -------
def step_of(a):
    """(does this command change something, its step at GradHarbour or None)."""
    if a.cmd == "log":
        return True, "evaluate" if a.status == "evaluated" else "open-check" if a.status in ("open", "unknown", "closed") else None
    if a.cmd == "set":
        return True, "write" if any(x.startswith(("keywords=", "resume_md=")) for x in a.pairs) else None
    return a.cmd in STEPS, STEPS.get(a.cmd)


def around(a, work):
    """Run one command of tools/applyjet.py (a: its arguments, work: does it). Returns its exit code."""
    changes, step = step_of(a)
    if not changes or ws.client() == ws.ME or not os.path.isfile(ws.path("data", "settings", "gradharbour.json")):
        return work()
    import db
    import gradharbour as gh
    cid, stop = ws.client(), ""
    with contextlib.suppress(db.DbError), contextlib.closing(db.Store()) as store:
        stop = halted(gh, store, cid)
    if stop:
        print(f"STOP: {stop}. Nothing was done. Do nothing more for {cid}. Next: {RUN} finish {cid}", file=sys.stderr)
        return 1
    code = work()
    with contextlib.suppress(Exception, SystemExit), contextlib.closing(db.Store()) as store:      # nothing here may ever stop the work
        if gh.run_now(store, cid).get("id"):
            note(gh, store, cid, step, getattr(a, "id", None), a.cmd == "gates" and code == 0 or a.cmd == "log" and a.status in gh.ENDED)
            for line in beat(gh.Link(*gh.settings()), store)[1]:
                print(line, file=sys.stderr)
    return code


def halted(gh, store, cid):
    """Why nobody may work for this customer now, "" when somebody may."""
    c = store.client(cid) or {}
    if ((c.get("external") or {}).get(gh.CONN) or {}).get("paused") and c.get("status") != "active":
        return gh.run_now(store, cid).get("stop") or gh.PAUSED
    return gh.run_now(store, cid).get("stop") or ""


def note(gh, store, cid, step=None, job=None, ready=False, count=1):
    """Write into the run what was done just now: the step, the role, and whether this role needs nothing more."""
    d = (ws.read_json(ws.path("data", "applications.json", cid=cid)) or {}).get(job) or {}

    def change(run):
        now = time.time()
        spent, run["last"] = max(0, round(now - run.get("last", now))), now
        if step:
            steps = run.setdefault("steps", [])
            if not steps or steps[-1]["step"] != step:
                steps.append({"step": step, "at": clock(-spent), "seconds": 0, "count": 0})
            steps[-1]["seconds"] += spent
            steps[-1]["count"] += count
            run["step"], run["steps"] = step, steps[-40:]
        if d:
            run["note"] = gh.plain(f"{d.get('company')}, {d.get('role')}", 200)
        if ready and job and job not in run.setdefault("ready", []):
            run["ready"].append(job)
    return gh.set_run(store, cid, change)


# ------------------------------------------------------------------ the beat -------
def kept(gh, store):
    """What we remember of the last beat: {at, since, orders, ends, next}."""
    return dict((store.remote(ws.ME, gh.CONN, "agent_runs", "beat") or {}).get("base") or {})


def keep(gh, store, **change):
    with store.batch():
        store.set_remote(ws.ME, gh.CONN, "agent_runs", "beat", None, "", {**kept(gh, store), **change})


def end_order(gh, store, id, state, message, run_id=None):
    """An order is finished. GradHarbour hears of it with the next beat that arrives."""
    with store.batch():
        ends = [x for x in kept(gh, store).get("ends") or [] if x["id"] != id]
        keep(gh, store, ends=[*ends, {"id": id, "state": state, "message": gh.plain(message), **({"runId": run_id} if run_id else {})}][-50:])


def waits_of(gh, store, cid, run):
    """What can't go on without a person: [{kind, matchId, text, app}]. GradHarbour takes twenty: first what this run found, then what it knows already.
    app: the version of the program that gave up. A newer one tries the role once more (gradharbour.py, OUR_LIMIT)."""
    new, known = list(run.get("waits") or []), []
    for id, d in (ws.read_json(ws.path("data", "applications.json", cid=cid)) or {}).items():       # the folder: the work in progress is there
        why = str(d.get("handoff") or "")
        if why and d.get("status") in ("shortlisted", "tailored") and not why.startswith(gh.batch.READY):
            person, text = next((name for name, rx in gh.NEEDS_PERSON if re.search(rx, why, re.I)), ""), gh.plain(why, 200)
            (known if text == ((d.get("external") or {}).get(gh.CONN) or {}).get("waits") else new).append(
                {"kind": gh.our_limit(why) or ("login" if person in ("sign-in", "account", "code", "captcha") else "form"), "text": text, "app": version(),
                 "matchId": (store.remote(cid, gh.CONN, "applications", id) or {}).get("remote_id") or ""})
    return [*new, *known][:20]


def beat(link, store, take=5, force=False):
    """Tell GradHarbour about every run on this computer and hear what is new. Returns (the answer, lines to tell the agent), (None, []) when
    the last beat was less than a minute ago. force: at the start and the end of a run, whenever that is."""
    import gradharbour as gh
    with store.batch():                                          # several programs of several customers: one of them sends
        mark = kept(gh, store)
        if not force and 0 <= time.time() - mark.get("at", 0) < EVERY:
            return None, []
        keep(gh, store, at=time.time())
    people, runs = gh.linked(store), []
    time_left = lambda run: round(WORK_TIME - (time.time() - run.get("last", 0)))       # this beat is no sign of the agent: a run whose computer was switched off ends
    for cid, who in people.items():
        run = gh.run_now(store, cid)
        if run.get("id") and not run.get("ended"):
            runs.append((cid, who, run))
            if time_left(run) > 0:
                with contextlib.suppress(gh.db.DbError):         # still at work: the customer stays ours here
                    store.renew(cid, gh.batch.WORK, run["id"], time_left(run))
    ends = mark.get("ends") or []
    known = {o["id"] for o in mark.get("orders") or []}
    news = next(filter(None, map(gh.only_one_side, people)), None) if force else None     # a run begins or ends: often enough
    answer = link.call("POST", "/api/agent/beat", {
        **({"settings": news} if news else {}),
        "schema": "gradharbour.applyjet.beat.v1", "app": version(), "nextRunAt": mark.get("next"), "since": mark.get("since"), "orders": ends,
        "take": 0 if os.environ.get("GRADHARBOUR_ONLY") else take,      # in a line of pc.py: that program takes the orders, for all its lines
        "runs": [{"runId": run["id"], "candidateId": who["id"], "email": who["email"], "orderId": next((o["id"] for o in run.get("orders") or [] if o["kind"] in OF_RUN), None),
                  "settingsRev": run.get("rev"), "startedAt": run.get("started"), "step": run.get("step"), "done": len(run.get("ready") or []), "total": run.get("total"),
                  "note": run.get("note"), "steps": run.get("steps") or [], "waits": waits_of(gh, store, cid, run)} for cid, who, run in runs[:8]]}, waits=(), timeout=20)
    keep(gh, store, since=answer.get("since"), orders=answer.get("orders") or [], ends=[x for x in kept(gh, store).get("ends") or [] if x not in ends])
    lines = obey(gh, store, answer, {who["id"]: cid for cid, who in people.items()}, known)
    for cid, who, run in runs:                                   # a long run keeps its steps at GradHarbour
        if run.get("leases") and time_left(run) > 0 and time.time() - run.get("leased", 0) > LEASE_AGAIN and not gh.run_now(store, cid).get("stop"):
            for stage in run["leases"]:
                link.call("POST", "/api/agent/leases", {"candidateId": who["id"], "email": who["email"], "stage": stage, "seconds": WORK_TIME}, waits=(), timeout=20)
            gh.set_run(store, cid, lambda r: r.update(leased=time.time()))
    return answer, lines


def pause(gh, store, cid):
    """The team stopped the work for this customer: they are paused here in the same moment, until GradHarbour's list has them on again."""
    c = store.client(cid)
    mark = (c.get("external") or {}).get(gh.CONN) or {}
    if c.get("status") == "active":
        gh.clients.save(store, cid, status="paused", external={**c["external"], gh.CONN: {**mark, "paused": ws.today()}})


def obey(gh, store, answer, here, known=()):
    """What GradHarbour said, put into place. Returns one line for each thing the agent has to know. known: the orders it heard of before."""
    lines, held = [], {o["id"] for o in answer.get("orders") or []}
    for x in answer.get("stop") or []:
        cid = here.get(x["candidateId"])
        if not cid:
            continue
        if x["why"] not in ("busy", "over"):
            pause(gh, store, cid)
        why = WHY.get(x["why"], x["why"])
        if gh.run_now(store, cid).get("id"):
            gh.set_run(store, cid, lambda run: run.update(stop=why))
            lines.append(f"STOP: {why}. Do nothing more for {cid}. Next: {RUN} finish {cid}")
    changed, busy = {here.get(x) for x in answer.get("changed") or []}, set()
    for cid in here.values():
        run = gh.run_now(store, cid)
        if not run.get("id") or run.get("ended"):
            continue
        busy |= {o["id"] for o in run.get("orders") or []}
        gone = [o for o in run.get("orders") or [] if o["id"] not in held]
        if gone and not run.get("stop"):
            stop = "the team took the order back" if len(gone) == len(run["orders"]) and run.get("only_orders") else None
            gh.set_run(store, cid, lambda r: r.update(orders=[o for o in r["orders"] if o["id"] in held], **({"stop": stop} if stop else {})))
            lines.append(f"STOP: {stop}. Do nothing more for {cid}. Next: {RUN} finish {cid}" if stop else
                         f"The team took an order for {cid} back: leave out {', '.join(o.get('job') or o['kind'] for o in gone)}")
        if cid in changed and not run.get("stop"):
            gh.set_run(store, cid, lambda r: r.update(changed=True))         # run.py reads it before the next page
            lines.append(f"The team changed something for {cid}: the next page has it.")
    new = [o for o in answer.get("orders") or [] if o["id"] not in busy and o["id"] not in known and here.get(o["candidateId"])]
    if new:
        lines.append(f"The team asks for something for {', '.join(sorted({here[o['candidateId']] for o in new}))}. After the customer you are at: {RUN} start")
    return lines
