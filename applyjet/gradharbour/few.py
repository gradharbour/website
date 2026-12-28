"""few.py: for a computer of the team (pc.py). It reads only the customers it is going to work for, and nothing of a customer stays on it.

  python gradharbour/few.py put <client> <role>     writes the parts of an answer ({"EVALUATION", "CV", "LETTER"} on stdin) into the files of this role
  python gradharbour/few.py old <client> <role>     prints the CV of this role that is there already
  python gradharbour/few.py give <client> <role> <part>   a person takes this role, because no answer could be used. A letter alone is left out
  python gradharbour/few.py clear                   deletes every customer whose papers have arrived, and everybody after 24 hours

run.py start asks picked() and looked(). The names of the files come from one_role.py, never from an answer.
"""
import argparse
import contextlib
import json
import os
import sys
import time

if __name__ == "__main__":
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
    sys.path.insert(1, os.path.dirname(os.path.abspath(__file__)))
import progress

AGAIN = 1.5 * 3600             # seconds after which somebody is searched for again, whichever computer looked last
DAY = 24 * 3600                # how long papers that could not be sent may wait here


def ago(text):
    """Seconds since a time of GradHarbour, a lot when there is none."""
    try:
        return time.time() - progress.dt.datetime.fromisoformat(str(text).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 1e12


def most():
    """GRADHARBOUR_FEW: how many customers this computer may read of those who are due (0: only orders of the team). None: everybody, as on a computer of our own."""
    said = os.environ.get("GRADHARBOUR_FEW")
    return int(said) if said and said.isdigit() else None


def late():
    """GRADHARBOUR_LATE: the customers whose work broke off here a short while ago. They wait for a better hour, an order of the team aside."""
    return set(os.environ.get("GRADHARBOUR_LATE", "").split(","))


def picked(gh, store, data, orders):
    """The people of the list that this computer reads: who is here already, who was asked for, and the few who wait longest.
    elsewhere: the team keeps them for another computer, and that one is on."""
    here, asked = {g["id"] for g in gh.linked(store).values()}, {o["candidateId"] for o in orders}
    busy = {x["candidateId"] for x in data.get("leases") or [] if x.get("stage") in ("find", "tailor") and x.get("agent") != os.environ.get("GRADHARBOUR_AGENT")}
    due = [p for p in data["people"] if p["candidateId"] not in here | asked | busy and p.get("autopilot") and not p.get("elsewhere") and p.get("builtToday", 0) < p.get("dailyCap", 0)
           and (ago(p.get("lookedAt")) > AGAIN or str(p.get("jobsRev") or "") > str(p.get("lookedAt") or ""))]
    due.sort(key=lambda p: p.get("lookedAt") or "")
    want = here | asked | {p["candidateId"] for p in due[:most()]}
    return [p for p in data["people"] if p["candidateId"] in want]


def looked(rows, here):
    """Nobody is searched for again because this computer is fresh: another one looked a short while ago. Only for a computer of the team: one of our own keeps its files
    and knows itself when it looked, and a run by hand or in the cloud does what it is asked."""
    if "GRADHARBOUR_FEW" not in os.environ:
        return
    for cid, x in rows.items():
        if (x.get("for") or {}).get("find") and ago(here[cid].get("lookedAt")) < AGAIN:
            del x["for"]["find"]
            x["why"] = x["why"] or ("" if x["for"] else "another computer looked for them less than two hours ago")


def clear(a):
    import clients
    import db
    import gradharbour as gh
    left = []
    with contextlib.closing(db.Store()) as store:
        for cid in gh.linked(store):
            run, held = gh.run_now(store, cid), (store.remote(cid, gh.CONN, "agent_runs", "held") or {}).get("base") or {}
            waits = run.get("last") if run.get("id") else held.get("at") if held.get("jobs") else None
            if waits and time.time() - waits < DAY:
                left.append(cid)
                continue
            for x in store.leases():                             # nobody works here now: pc.py calls this between two customers
                if x["client"] == cid:
                    store.release(cid, x["step"], x["worker"])
            clients.cmd_delete(argparse.Namespace(id=cid, yes=True))
        if progress.kept(gh, store).get("ends"):
            with contextlib.suppress(gh.LinkError):
                progress.beat(gh.Link(*gh.settings()), store, take=0, force=True)
        ends = len(progress.kept(gh, store).get("ends") or [])
    return {"ok": True, "left": len(left), "ends": ends}


def give(a):
    import run
    code, said = run.tool(a.name, "applyjet.py", "set", a.role, "letter_needed=false" if a.part == "LETTER" else
                          "handoff=unreadable: Claude gave no answer about this advert that could be used. Read it and decide")
    return {"ok": not code}


def files(a):
    import clients
    import db
    import one_role
    import ws
    with contextlib.closing(db.Store()) as store:
        d = clients.rows(a.name, store)[a.role]
    with ws.acting(a.name):
        names = one_role.names(d)
        if a.cmd == "old":
            return {"ok": True, "cv": one_role.read(names["cv"])}
        for part, text in json.load(sys.stdin).items():
            path = ws.path(names[{"EVALUATION": "eval", "CV": "cv", "LETTER": "letter"}[part]])
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(one_role.UNSEEN.sub("", text).strip() + "\n")
    return {"ok": True}


def main(argv=None):
    ap = argparse.ArgumentParser(description="For a computer of the team. See COMPUTERS.md in the docs of the website")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("put", "old", "give"):
        p = sub.add_parser(name)
        p.add_argument("name")
        p.add_argument("role")
        if name == "give":
            p.add_argument("part")
    sub.add_parser("clear")
    a = ap.parse_args(argv)
    with contextlib.redirect_stdout(sys.stderr):                 # only our own answer goes out
        said = {"clear": clear, "give": give}.get(a.cmd, files)(a)
    print(json.dumps(said, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
