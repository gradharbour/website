"""open_list.py: which employers have a job for our customers right now? The hourly search reads the job boards of those employers too.

  python gradharbour/open_list.py "Staff Nurse" "Healthcare Assistant" --place Ireland [--read]      # who has one now. --read: and what their own boards say

The lists in tools/companies.py and sources_ie.py name about 100 employers, most of them in tech. A nurse, a chef or an accountant finds nothing there.
So this asks the way career-ops does (https://github.com/career-ops-hq/career-ops, MIT, THIRD_PARTY.md): first who is hiring, whoever it is, then the
employer's own board, then the title and the place. No model is needed for any of it.

Who is hiring stands in open data: the job list of Stapply (stapply.ai/terms, public domain, CC0 1.0), about 800,000 jobs on the boards of many thousand
employers, new once a day. How it is used, always:
  - it only says where to look. A job counts when the employer's own board shows it, with the employer's own link. One that is closed never gets in.
  - whole files are fetched, the same for everybody: seven columns, about 30 MB, twice a day at most. No word about a customer goes out.
  - only the systems in SYSTEMS. The files of Workday, SuccessFactors, SmartRecruiters and Breezy stay out: that project gets them in ways we do not go.
  - each board is read by the readers of ApplyJet (robots.txt, one question at a time, a pause) and once a day at most.
  - when the list is not to be had, the last copy does for three weeks. After that the search works on without it.

Two files beside the database, and nothing about a customer in them: gradharbour-open-list.json.gz (the jobs of the list in the countries of our
customers) and gradharbour-boards.json (what the boards said).
"""
import argparse
import concurrent.futures
import csv
import datetime as dt
import functools
import gzip
import hashlib
import io
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "gradharbour")]
import ats_boards  # noqa: E402
import board_readers as R  # noqa: E402
import companies  # noqa: E402
import find_board  # noqa: E402
import parquet  # noqa: E402
import run_schedule  # noqa: E402
import same_words  # noqa: E402
import sources_ie  # noqa: E402
import world  # noqa: E402
import ws  # noqa: E402

HOME = "https://storage.stapply.ai/jobs/v1/manifest.json"
FILES = "https://storage.stapply.ai/"
SYSTEMS = ("greenhouse", "ashby", "lever", "workable", "personio", "recruitee", "teamtailor", "bamboohr")
COLUMNS = ("url", "title", "company", "location", "country_iso", "posted_at", "is_remote")
HOUR = 3600
LIST_TIME, LIST_OLD = 12 * HOUR, 21 * 24 * HOUR           # so long nobody asks for a newer list; an older copy is no help any more
BOARD_TIME = 20 * HOUR                                    # so long what a board said is good enough. Every advert is looked at again before a CV is written
DAYS = 30                                                 # an older advert is no use to anybody
MOST, SECONDS = 150, 180                                  # boards that are read in one search, and the time for all of them. The rest comes with the next search
SITE = {s: s if s in ("greenhouse", "ashby", "lever", "workable", "personio") else "boards" for s in SYSTEMS}      # the switch of the team for each system


def _path(name):
    """Beside the database, also when there is none yet. The lines of a computer of the team have a database each, and one folder for this (few.py)."""
    return os.path.join(os.environ.get("GRADHARBOUR_SHARED") or os.path.dirname(os.path.abspath(os.environ.get("APPLYJET_DB") or os.path.join(ws.CODE, "data", "applyjet.db"))), name)


def still(before, asked, keep):
    """{what: when somebody asked for it last}: what is asked for now, and what others asked for in the last seconds (keep). A file that is made for one customer alone
    is made again for the next one."""
    now = time.time()
    return {**{x: at for x, at in before.items() if now - at < keep}, **dict.fromkeys(asked, now)}


def _flat(name):
    return " ".join(str(name or "").lower().split())


# ------------------------------------------------------------------ the open list --
def _part(url):
    """Pieces of one of its files, as gradharbour/parquet.py asks for them. A server that gives no pieces is an error: the whole file is 400 MB."""
    if not url.startswith(FILES):
        raise OSError("the open list has moved")

    def get(start, stop):
        r = R.web().get(url, headers={**R.H, "Range": f"bytes={start}-{stop - 1}", "Accept-Encoding": "identity"}, timeout=60, allow_redirects=False)
        if r.status_code != 206 or len(r.content) != stop - start:
            raise OSError(f"the open list gives no pieces (HTTP {r.status_code})")
        return r.content
    return get


def _table(file):
    return parquet.Table(_part(file["parquet"]), int(file["parquet_size_bytes"]))


def _names(man):
    """{(system, employer): board} for the jobs whose address does not name the board, where only one board has that name."""
    by = {}
    table = _table(man["tenant_status"])
    for g in range(len(table.groups)):
        got = table.read(g, ("ats", "slug", "name", "url"))
        for system, slug, name, url in zip(*(got[k] for k in ("ats", "slug", "name", "url"))):
            if system in SYSTEMS and name:
                by.setdefault((system, _flat(name)), set()).add(_board(system, url or "") or f"{system}:{slug}")
    r = R.web().get(man["by_ats_companies"]["workable"]["csv"], headers=R.H, timeout=60, allow_redirects=False)       # Workable's stand in a list of their own
    r.raise_for_status()
    for row in csv.DictReader(io.StringIO(r.content.decode("utf-8", "replace"))):
        by.setdefault(("workable", _flat(row.get("name"))), set()).add(f"workable:{row.get('slug')}")
    return {k: next(iter(v)) for k, v in by.items() if len(v) == 1}


def _board(system, url):
    """The board that an address names, "system:slug", or "". Lever has a server in Europe with boards of its own ("eu/acme", tools/ats_boards.py), and
    Teamtailor is read at an employer's own address as well."""
    eu = re.match(r"https://jobs\.eu\.lever\.co/([\w.-]+)", url)
    found = f"eu/{eu[1].lower()}" if eu else next((slug for s, slug in find_board.boards_in(url) if s == system), "")
    if not found and system == "teamtailor":
        found = url.partition("//")[2].partition("/")[0].lower()
    return f"{system}:{found}" if found else ""


@functools.lru_cache(maxsize=None)
def _lands(place):
    """The countries that this text names. Of "Keswick, Cumbria" and of "Remote" alone we know none."""
    return frozenset(cc for p in world.place_of(place or "") for cc in (world._lands(p) if p["area"] else [p["cc"]]) if cc)


def _whole(place, cc, remote):
    """A place of the list as we write it: with the country that the list gives, when the text itself names none, or only for one of its towns."""
    place = place or ""
    if cc in world.LANDS and not _lands(place):
        place = ", ".join(x for x in (place, world.LANDS[cc]["n"]) if x)
    elif cc in world.LANDS and _lands(place) == {cc} and any(not p["cc"] for p in world.place_of(place)):     # "Grimsby / Brigg, Lincolnshire, United Kingdom"
        place = "; ".join(p["label"] if p["cc"] else f"{p['label']}, {world.LANDS[cc]['n']}" for p in world.place_of(place))
    return f"Remote, {place}" if remote and place and "remote" not in place.lower() else place


def _fetch(lands):
    """[[board or "", employer, title, place, day, address]] of the jobs in these countries, from the newest files."""
    if not R.allowed(HOME):
        raise R.NotAllowed(R.no(HOME))
    r = R.web().get(HOME, headers=R.H, timeout=30, allow_redirects=False)
    r.raise_for_status()
    man, since = r.json(), (run_schedule.today() - dt.timedelta(days=DAYS)).isoformat()

    def one(system):
        table, out = _table(man["by_ats"][system]), []
        for g in range(len(table.groups)):
            got = table.read(g, COLUMNS)
            for url, title, company, place, cc, posted, remote in zip(*(got[c] for c in COLUMNS)):
                day = (posted or "")[:10]
                if url and title and company and (not day or day >= since) and (cc in lands if cc else _lands(place) & lands):
                    out.append([_board(system, url), _flat(company) and " ".join(company.split()), " ".join(title.split()), _whole(place, cc, remote), day, url, system])
        return out
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows = [x for part in pool.map(one, [s for s in SYSTEMS if s in man["by_ats"]]) for x in part]
    names = _names(man) if any(not x[0] for x in rows) else {}
    return [[x[0] or names.get((x[6], _flat(x[1])), "") or (f"{x[6]}:?{x[5]}" if x[6] == "workable" else ""), *x[1:6]] for x in rows]


def jobs(lands):
    """The jobs of the open list in these countries (their codes). [] when it can't be had: then the search goes on without it."""
    path, lands, have = _path("gradharbour-open-list.json.gz"), set(lands), {}
    if not lands:
        return []
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            have = json.load(f)
    except (OSError, ValueError, EOFError):
        pass
    before = have.get("lands") or {}
    before = before if isinstance(before, dict) else dict.fromkeys(before, have["at"])       # an older copy has only their codes
    age, enough = time.time() - have.get("at", 0), lands <= set(before)
    if enough and 0 <= age < LIST_TIME:
        return have["jobs"]
    before = still(before, lands, 4 * LIST_TIME)
    try:
        rows = _fetch(set(before))
    except Exception as e:                                # a new form of the files, no network, a package that is missing: never the end of a run
        print(f"skip the open list of employers: {' '.join(str(e).split())[:120] or type(e).__name__}", file=sys.stderr)
        return have["jobs"] if enough and 0 <= age < LIST_OLD else []
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with gzip.open(path + ".tmp", "wt", encoding="utf-8", compresslevel=5) as f:
        json.dump({"at": time.time(), "lands": before, "jobs": rows}, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(path + ".tmp", path)
    return rows


# ------------------------------------------------------------------ who is asked --
class Ask:
    """What one customer looks for, without the customer: words of titles, places, and what the team switched off."""

    def __init__(self, me, words, off=(), never=(), name=_flat):
        self.near, self.words, self.off, self.never, self.name, self._title, self._place = R.Near(me), list(words), set(off), set(never), name, {}, {}
        self.key = hashlib.sha256(json.dumps([sorted(map(_flat, self.words)), sorted(map(_flat, me["places"])), me.get("way"), sorted(self.off)]).encode()).hexdigest()[:12]

    def title(self, title):
        if title not in self._title:
            self._title[title] = run_schedule.family_ok(title, self.words) and not same_words.for_animals(title, self.words)
        return self._title[title]

    def place(self, place):
        if place not in self._place:
            self._place[place] = self.near.place(place)
        return self._place[place]

    def fits(self, board, employer, title, place):
        return SITE[board.partition(":")[0]] not in self.off and self.title(title) and self.place(place) and self.name(employer) not in self.never


def ask_first(asks, rows, skip=()):
    """{board: (employer, the keys of who has a job there)}, the first ones first: everybody in turn, and for each the board with the newest job."""
    turns, out = [], {}
    for a in asks:
        mine = {}
        for board, employer, title, place, day, _ in rows:
            if board and board.lower() not in skip and a.fits(board, employer, title, place):
                mine[board] = max(mine.get(board, ("", "")), (day, employer))
        turns.append([(b, employer, a.key) for b, (_, employer) in sorted(mine.items(), key=lambda x: x[1][0], reverse=True)])
    for n in range(max(map(len, turns), default=0)):
        for board, employer, key in (t[n] for t in turns if n < len(t)):
            out.setdefault(board, (employer, set()))[1].add(key)
    return out


def read_already():
    """The boards of the fixed lists: they are read anyway."""
    fixed = {f"{s}:{slug}".lower() for s, found in companies.boards().items() for slug in found}
    return fixed | {f"{s}:{slug}".lower() for s, found in sources_ie.LISTS.items() for slug in found}


# ------------------------------------------------------------------ the employers' own boards --
def _of_job(url):
    """The board of a job at Workable whose employer the list does not say: its address leads on to it."""
    if not R.allowed(url):
        raise R.NotAllowed(R.no(url))
    time.sleep(R.PAUSE["apply.workable.com"])
    r = R.web().get(url, headers=R.H, timeout=20, allow_redirects=False)
    return next((slug for s, slug in find_board.boards_in(r.headers.get("Location")) if s == "workable"), "")


def read(boards, near, seconds=SECONDS):
    """{board: [its jobs that are looked for]} of these boards {board: employer}. One that does not answer has none. One that there was no time for is
    not in it, so the next search asks it."""
    end, out, silent = time.monotonic() + seconds, {}, []

    def one(board, employer):
        system, _, slug = board.partition(":")
        if R.stop.is_set():
            raise TimeoutError("no time left")
        slug = _of_job(slug[1:]) if slug.startswith("?") else slug
        rows = (getattr(ats_boards, system) if system in ("greenhouse", "ashby", "lever") else R.READERS[system])(slug, employer, near) if slug else []
        return [j for j in rows if near.fits(j["title"], j["posted"], j["location"])]
    pools = {s: concurrent.futures.ThreadPoolExecutor(ats_boards.AT_ONCE.get(s, 6)) for s in {b.partition(":")[0] for b in boards}}
    R.stop.clear()
    try:
        for board, answer in [(b, pools[b.partition(":")[0]].submit(one, b, name)) for b, name in boards.items()]:
            try:
                out[board] = answer.result(max(0.0, end - time.monotonic()))
            except (concurrent.futures.TimeoutError, TimeoutError):
                continue
            except Exception:                             # renamed, closed or down
                out[board] = []
                silent.append(board)
    finally:
        R.stop.set()
        for p in pools.values():
            p.shutdown(wait=False, cancel_futures=True)
    if silent or len(out) < len(boards):
        print(f"{len(boards)} boards of the open list: {len(silent)} did not answer, for {len(boards) - len(out)} there was no time", file=sys.stderr)
    return out


def _placed(jobs, rows):
    """These jobs of the boards, each with its country. Some boards write "Keswick, Cumbria" and no country, and then a job in England looks as if it
    could be in Ireland. The list says where it is. A town that we don't know and that the list has not yet waits until the list has it."""
    there = {address: place for _, _, _, place, _, address in rows if _lands(place)}
    for j in jobs:
        if not _lands(j["location"]):
            if j["url"] in there:
                j = {**j, "location": there[j["url"]]}
            elif any(p["city"] for p in world.place_of(j["location"])):
                continue
        yield j


def scan(asks, most=MOST, seconds=SECONDS):
    """The jobs for these customers at employers of the whole open list, as the employers' own boards show them."""
    asks = [a for a in {a.key: a for a in asks if a.words}.values()]
    lands = {cc for a in asks for cc in a.near.lands}
    rows = jobs(lands)
    who = ask_first(asks, rows, read_already())
    path, now = _path("gradharbour-boards.json"), time.time()
    kept = {b: x for b, x in (ws.read_json(path) or {}).items() if 0 <= now - x["at"] < BOARD_TIME}      # what was read for somebody else too
    todo = [b for b, (_, keys) in who.items() if b not in kept or not keys <= set(kept[b]["for"])][:most]
    if todo:
        me = world.person({"places": sorted(world.label_of(world.place_of(world.LANDS[cc]["n"])[0]) for cc in lands if cc in world.LANDS)})
        near = R.Near(me, (run_schedule.today() - dt.timedelta(days=DAYS)).isoformat(), lambda title: any(a.title(title) for a in asks))
        keys = sorted(a.key for a in asks)
        for b, found in read({b: who[b][0] for b in todo}, near, seconds).items():
            had, there = kept.get(b, {"at": now, "for": [], "jobs": []}), {j["url"] for j in found}
            kept[b] = {"at": had["at"], "for": sorted({*had["for"], *keys}), "jobs": [*found, *(j for j in had["jobs"] if j["url"] not in there)]}
        ws.save_json(path, kept)
    yield from _placed((j for b in who for j in kept.get(b, {}).get("jobs", [])), rows)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("role", nargs="+")
    ap.add_argument("--place", action="append", required=True, help='such as "Dublin, Ireland"; may be repeated')
    ap.add_argument("--read", action="store_true", help="read the employers' own boards")
    a = ap.parse_args()
    ask = Ask(world.person({"places": a.place}), a.role)
    if a.read:
        for j in scan([ask]):
            print(json.dumps({k: j[k] for k in ("company", "title", "location", "posted", "url")}, ensure_ascii=False))
        return
    rows = jobs(ask.near.lands)
    who = ask_first([ask], rows)
    print(f"{len(rows)} jobs there on the open list. {len(who)} employers have one of these:")
    for board, (employer, _) in who.items():
        print(f"  {employer}  ({board})")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")              # Windows consoles default to cp1252
    main()
