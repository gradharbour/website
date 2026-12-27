"""Jobs from the public job boards of employers (no API key needed), at the chosen places and with the chosen way of working: Greenhouse, Ashby and
Lever here, Workday, Workable, Personio, Amazon, Google and the others in tools/board_readers.py.

  python tools/ats_boards.py --days 7 [--all] [--only workday] [--client <id>]   # --all keeps non-sales roles

For a client the roles and keywords in their own profile decide instead of the sales filter (tools/companies.py).
Prints JSON lines {company, title, location, url, posted, source, text, way, remote_in, marks, why}. Boards are listed in tools/companies.py;
the ones under OFF there are not asked. A board that says how the work is done has it in the location: "Hybrid, Berlin, Germany".
Many boards are asked at the same time, but each site only gently: AT_ONCE. A board that is not done after LONGEST seconds is left out and named.
Direct API access is blocked in some cloud sandboxes; use Firecrawl search there (docs/sources.md).
"""
import argparse, concurrent.futures, datetime as dt, html, json, re, sys, time
import board_readers
import run_schedule
import ws
import world
from companies import OFF, boards, left_text, sieve, wanted

SALES = re.compile(r"sales|account|business development|partner|customer", re.I)  # a general example
NOT_SALES = re.compile(r"engineer|developer|scientist|designer|counsel|accountant|recruiter|security analyst|architect", re.I)
H = {"User-Agent": "Mozilla/5.0 ApplyJet"}
AT_ONCE = {"greenhouse": 4, "ashby": 3, "lever": 2, "workable": 1, "workday": 4}     # boards of one system that are asked at the same time; the others: 6, each at its own address
LONGEST = 240                                                          # seconds for all of them together


def _plain(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def _where(way, places, cc=""):
    """The location text: every place with the way of working that the board states ("On-site, Berlin; On-site, Munich"). cc: the country
    code that belongs to the first place."""
    way = {"onsite": "On-site", "hybrid": "Hybrid", "remote": "Remote"}.get(re.sub(r"\W", "", str(way or "")).lower(), "")
    places = [p for p in dict.fromkeys(str(x or "").strip() for x in places) if p]
    got = world.place_of(places[0]) if places else []
    if cc in world.LANDS and not any(p["cc"] or p["area"] for p in got):
        meant = next((m["label"] for p in got for m in p["maybe"] if m["cc"] == cc), "")  # Georgia, Newcastle
        land = world.label_of({"cc": cc, "st": "", "city": "", "area": ""})
        places[:1] = [meant or (f"{places[0]}, {land}" if places else land)]
    if not way:
        return "; ".join(places)
    return "; ".join(p if way.lower() in p.lower() else f"{way}, {p}" for p in places) or way


def _greenhouse_places(j):
    """Some employers write only "Hybrid" where the place belongs and keep the place itself in a field of their own, or in the offices of the job."""
    said = (j.get("location") or {}).get("name") or ""
    if any(p["cc"] or p["area"] or p["maybe"] for p in world.place_of(said)):
        return "", [said]
    own = []
    for m in j.get("metadata") or []:
        if re.search(r"\b(?:locations?|offices?|city|cities|country|countries)\b", str(m.get("name") or ""), re.I):
            own += m["value"] if isinstance(m.get("value"), list) else [m.get("value")]
    for named in (own, [o.get("location") or o.get("name") for o in j.get("offices") or [] if isinstance(o, dict)]):
        real = [x for x in named if isinstance(x, str) and any(p["cc"] or p["area"] for p in world.place_of(x))]
        if real:
            return next((w for w in ("hybrid", "remote") if w in said.lower()), ""), real[:12]
    return "", [said]


def greenhouse(slug, name, near=None):
    r = board_readers.web().get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", params={"content": "true"}, headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json().get("jobs", []):
        if near and not near.fits(j.get("title"), (j.get("first_published") or "")[:10]):      # before the work: a board can have 800 adverts
            continue
        # updated_at changes with every edit of an advert, so an old job would look new
        yield dict(company=name, title=j.get("title", ""), location=_where(*_greenhouse_places(j)),
                   url=j.get("absolute_url", ""), posted=(j.get("first_published") or "")[:10], source="Greenhouse",
                   text=_plain(html.unescape(j.get("content", ""))))


def ashby(slug, name, near=None):
    r = board_readers.web().get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}", headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json().get("jobs", []):
        if near and not near.fits(j.get("title"), (j.get("publishedAt") or "")[:10]):
            continue
        places = [j.get("location"), *((x or {}).get("location") for x in j.get("secondaryLocations") or [])]
        # isRemote is true on many hybrid jobs, so only workplaceType counts
        yield dict(company=name, title=j.get("title", ""), location=_where(j.get("workplaceType"), places), url=j.get("jobUrl", ""),
                   posted=(j.get("publishedAt") or "")[:10], source="Ashby", text=j.get("descriptionPlain", "") or "")


def lever(slug, name, near=None):
    eu, slug = ("eu.", slug[3:]) if slug.startswith("eu/") else ("", slug)
    r = board_readers.web().get(f"https://api.{eu}lever.co/v0/postings/{slug}", params={"mode": "json"}, headers=H, timeout=30)
    r.raise_for_status()
    for j in r.json():
        ts = j.get("createdAt")
        posted = dt.datetime.fromtimestamp(ts / 1000, dt.timezone.utc).strftime("%Y-%m-%d") if ts else ""
        if near and not near.fits(j.get("text"), posted):
            continue
        c = j.get("categories") or {}
        yield dict(company=name, title=j.get("text", ""), location=_where(j.get("workplaceType"), [c.get("location"), *(c.get("allLocations") or [])], j.get("country")),
                   url=j.get("hostedUrl", ""), posted=posted, source="Lever", text="\n\n".join(filter(None, [       # what the job asks for stands beside the description
                       j.get("descriptionPlain"), *(f"{x.get('text') or ''}\n{_plain(x.get('content'))}" for x in j.get("lists") or []), j.get("additionalPlain")])))


def switched_on():
    """The systems that are on in Customize, Job sites. "Company boards" stands for all of tools/board_readers.py."""
    import config as C
    return {s for s in ("greenhouse", "ashby", "lever") if C.site_on(s)} | (set(board_readers.READERS) if C.site_on("boards") else set())


def scan(days=7, all_roles=False, me=None, only=None):
    """The jobs of all boards in the field of the search, at every place: companies.sieve() keeps the chosen ones. me: whose places decide which adverts
    of a long list are opened, only: the systems that are asked (all when not given)."""
    since = (run_schedule.today() - dt.timedelta(days=days)).isoformat()
    take = (lambda title: True) if all_roles else (lambda title: wanted(title, SALES, NOT_SALES))
    near, end, silent = board_readers.Near(me or world.me(), since, take), time.monotonic() + LONGEST, []

    def read(system, slug, name):
        rows = ({"greenhouse": greenhouse, "ashby": ashby, "lever": lever}.get(system) or board_readers.READERS[system])(slug, name, near)
        return [j for j in rows if take(j["title"]) and not (j["posted"] and j["posted"] < since)]
    lists = [(system, slug, name) for system, found in boards().items() if only is None or system in only for slug, name in found.items() if f"{system}:{slug}" not in OFF]
    pools = {s: concurrent.futures.ThreadPoolExecutor(AT_ONCE.get(s, 6)) for s in {x[0] for x in lists}}
    board_readers.stop.clear()
    try:
        asked = [(x, pools[x[0]].submit(read, *x)) for x in lists]
        for (system, slug, _), answer in asked:
            try:
                yield from answer.result(max(0.0, end - time.monotonic()))
            except concurrent.futures.TimeoutError:
                silent.append((f"{system}:{slug}", "no time left"))
            except Exception as e:  # board renamed, blocked or down
                silent.append((f"{system}:{slug}", " ".join(str(e).split())[:80]))
    finally:                        # also when nobody wants the rest
        board_readers.stop.set()
        for p in pools.values():
            p.shutdown(wait=False, cancel_futures=True)
    if silent:  # one line, also when there is no network at all
        names = "none answered" if len(silent) == len(lists) else ", ".join(n for n, _ in silent[:8]) + (f" and {len(silent) - 8} more" if len(silent) > 8 else "")
        print(f"skip {len(silent)} of {len(lists)} job boards: {names} ({silent[0][1]})", file=sys.stderr)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--only", action="append", choices=["greenhouse", "ashby", "lever", *board_readers.READERS], help="only this system; may be repeated")
    ws.add_arg(ap)
    a = ap.parse_args()
    left = {}
    for j in sieve(scan(a.days, a.all, only=a.only or switched_on()), world.me(), left):
        print(json.dumps(j, ensure_ascii=False))
    if left:
        print(left_text(left), file=sys.stderr)
