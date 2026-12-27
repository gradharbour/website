"""Finds the job board of an employer, so that `applyjet find` can read it by itself from then on.

  python tools/find_board.py "Acme"                                  # looks the name up and tries the usual addresses
  python tools/find_board.py "Acme" --site https://acme.example      # first the links on the employer's own careers page: the surest way
  python tools/find_board.py https://jobs.ashbyhq.com/acme           # an address of a board: which one is it?
  python tools/find_board.py "Acme" --add                            # and write the best one into targets.boards of profile/candidate.json
  --client <id> for a client, --no-lookup without the public register, --json for a program

Every board that is found is read once: how many jobs it has, and how many of them are at a wanted place. A board that was only guessed from
the name can belong to another company with the same name: it says "guessed", and --add does not take it (--take-guessed does, after you looked).
Exit code 0 = found, 1 = nothing found.

The register: the list of employers and their boards that the people of career-ops keep and give away (CC BY 4.0,
https://github.com/career-ops-hq/career-ops, folder employers). Only the first letter of the name goes out. The order of the steps, the
addresses that are tried and the rule that a guess is only a guess come from their discover-ats.mjs (MIT). THIRD_PARTY.md has both.
"""
import argparse, concurrent.futures, json, re, sys, urllib.parse

import requests
import ats_boards, board_readers as R, companies, config as C, profile as P, world, ws

REGISTER = "https://raw.githubusercontent.com/career-ops-hq/career-ops/main/employers/boards/{system}/{letter}.ndjson"
SYSTEMS = ("greenhouse", "ashby", "lever", "workday", "workable", "personio", "recruitee", "teamtailor", "bamboohr", "breezy")   # those of the register that we read
TRIED = ("greenhouse", "ashby", "lever", "workable", "recruitee", "personio", "teamtailor", "bamboohr", "breezy", "hirehive", "hibob")
PAGES = ("", "/careers", "/jobs", "/careers/", "/about/careers", "/company/careers")
S = r"([a-z0-9][a-z0-9_.-]{0,80})"
HOSTS = [("greenhouse", rf"(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io/(?:embed/job_(?:board|app)[^\s\"']*?[?&](?:amp;)?for=)?(?!embed){S}"), ("greenhouse", rf"boards-api\.greenhouse\.io/v1/boards/{S}"),
         ("ashby", r"jobs\.ashbyhq\.com/([A-Za-z0-9][\w.%-]{0,80})"), ("ashby", r"api\.ashbyhq\.com/posting-api/job-board/([A-Za-z0-9][\w.%-]{0,80})"), ("lever", rf"(?:jobs|api)\.lever\.co/(?:v0/postings/)?{S}"),
         ("workable", rf"apply\.workable\.com/(?!api/|j/){S}"), ("personio", r"([a-z0-9-]+)\.jobs\.personio\.(?:de|com)"), ("recruitee", r"([a-z0-9-]+)\.recruitee\.com"),
         ("teamtailor", r"([a-z0-9-]+)\.teamtailor\.com"), ("bamboohr", r"([a-z0-9-]+)\.bamboohr\.com"), ("breezy", r"([a-z0-9-]+)\.breezy\.hr"), ("hirehive", r"([a-z0-9-]+)\.hirehive\.com"),
         ("hibob", r"([a-z0-9-]+)\.careers\.hibob\.com")]
WORKDAY = re.compile(r"([a-z0-9_-]+(?:\.wd\d{1,3})?)\.myworkdayjobs\.com/(?:wday/cxs/[\w-]+/)?(?:[a-z]{2}-[A-Z]{2}/)?([\w-]+)", re.I)
NO_NAME = {"www", "app", "api", "help", "support", "career", "careers", "jobs", "cdn", "static", "assets", "docs", "status", "blog", "go", "info", "embed", "v1", "wday", "job", "resources", "images", "scripts"}


def boards_in(text):
    """[(system, slug)] of every board that an address or a page names, the one that is named most first."""
    text, seen = str(text or "").replace("\\/", "/"), {}
    for m in WORKDAY.finditer(text):
        if m[2].lower() not in ("wday", "job", "jobs", "login"):
            seen[("workday", f"{m[1].lower()}/{m[2]}")] = seen.get(("workday", f"{m[1].lower()}/{m[2]}"), 0) + 1
    for system, rx in HOSTS:
        for m in re.finditer(r"(?<![\w.-])" + rx, text, re.I):
            slug = urllib.parse.unquote(m[1]).strip(".")
            if slug.lower() not in NO_NAME:
                k = (system, slug if system == "ashby" else slug.lower())
                seen[k] = seen.get(k, 0) + 1
    return sorted(seen, key=lambda k: -seen[k])


def key(name):
    """acme for "Acme Ltd", "ACME, Inc." and "Acme (Ireland)"."""
    name = re.sub(r"\b(?:ltd|limited|inc|incorporated|plc|dac|llc|corp|corporation|gmbh|ag|se|sa|bv|group|holdings?|the)\b\.?", " ", world.fold(re.sub(r"\(.*?\)", " ", str(name or ""))))
    return re.sub(r"[^a-z0-9]", "", name)


def on_site(site):
    """The boards that the employer's own pages link to."""
    site = site if "//" in site else "https://" + site
    got = boards_in(site)
    for path in PAGES if not got else []:
        try:
            page = requests.get(urllib.parse.urljoin(site, path) if path else site, headers=R.H, timeout=15) if R.allowed(urllib.parse.urljoin(site, path)) else None
        except (requests.RequestException, ValueError):
            continue
        text = f"{page.url} {page.text}" if page is not None and page.status_code == 200 else ""
        # none is named, but there is a careers address of its own: many of those are Teamtailor under another name
        got = boards_in(text) or [("teamtailor", h) for h in list(dict.fromkeys(re.findall(r"https://((?:careers?|jobs|join)\.[a-z0-9.-]+\.[a-z]{2,})", text.lower())))[:2]]
        if got:
            break
    return got


def in_register(name):
    """The boards that the register has under this name: [(system, slug)]."""
    want = key(name)

    def look(system):
        r = requests.get(REGISTER.format(system=system, letter=want[0]), headers=R.H, timeout=20)
        out = []
        for line in r.text.splitlines() if r.status_code == 200 else []:
            x = json.loads(line) if line.strip() else {}
            if x and not x.get("retired") and want in (key(x.get("name")), key(str(x.get("board")).split("/")[0])):
                out += boards_in(x.get("careers_url"))[:1]
        return out
    if len(want) < 3:
        return []
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        found = [pool.submit(look, s) for s in SYSTEMS]
    return list(dict.fromkeys(b for f in found if not f.exception() for b in f.result()))


def guesses(name):
    words = re.findall(r"[a-z0-9]+", re.sub(r"\b(?:ltd|limited|inc|plc|dac|llc|gmbh)\b\.?", " ", world.fold(name)))
    return [(s, g) for g in dict.fromkeys(["".join(words), "-".join(words)]) for s in TRIED] if words and len("".join(words)) > 2 else []


def look_at(board, me):
    """(jobs, jobs at a wanted place) of a board, or None when there is none."""
    system, slug = board
    near = R.Near(me)
    try:
        if system in R.READERS:
            rows = list(R.READERS[system](slug, slug, near))
        else:
            rows = list(getattr(ats_boards, system)(slug, slug))
    except Exception:  # there is no such board, or it does not want to be read
        return None
    return (len(rows), sum(near.place(j["location"]) for j in rows)) if rows else None


def find(name, site="", me=None, lookup=True, guess=True):
    """[{board, how, jobs, near}], the best one first. how: on their site, in the register, guessed."""
    me, out, seen = me or world.me(), [], set()
    steps = [("on their site", lambda: on_site(site or name) if site or "//" in name or re.fullmatch(r"[\w-]+(?:\.[\w-]+)+(?:/\S*)?", name) else []),
             ("in the register", lambda: in_register(name) if lookup and "//" not in name else []), ("guessed", lambda: guesses(name) if guess and "//" not in name else [])]
    was, R.ADVERTS = R.ADVERTS, 5                     # a few adverts are enough to see that a board is alive
    R.stop.clear()
    try:
        for how, step in steps:
            new = [b for b in step() if (b[0], b[1].lower()) not in seen and not seen.add((b[0], b[1].lower()))]
            with concurrent.futures.ThreadPoolExecutor(6) as pool:
                for b, got in zip(new, pool.map(lambda b: look_at(b, me), new)):
                    if got:
                        out.append({"board": f"{b[0]}:{b[1]}", "how": how, "jobs": got[0], "near": got[1]})
            if out:
                break
    finally:
        R.ADVERTS = was
    return sorted(out, key=lambda x: (-x["near"], -x["jobs"]))


def add(board, name):
    """Write a board into the profile of the person we work for. False when it is there already."""
    path = P.path("candidate.json")
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    mine = d.setdefault("targets", {}).setdefault("boards", [])
    system, _, slug = board.partition(":")
    if slug in companies.boards().get(system, {}):
        return False
    mine.append(f"{board}={name}")
    C.write_json(path, d)
    P._cache.clear()
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("name", help="the employer, or the address of a board")
    ap.add_argument("--site", default="", help="the employer's own website")
    ap.add_argument("--add", action="store_true"); ap.add_argument("--take-guessed", action="store_true")
    ap.add_argument("--no-lookup", action="store_true"); ap.add_argument("--json", action="store_true")
    ws.add_arg(ap)
    a = ap.parse_args()
    rows = find(a.name, a.site, lookup=not a.no_lookup)
    sure = [r for r in rows if r["how"] != "guessed" or a.take_guessed]
    said = ""
    if a.add and sure:
        name = a.name if "//" not in a.name else sure[0]["board"].partition(":")[2]
        said = f"added to targets.boards: {sure[0]['board']}={name}" if add(sure[0]["board"], name) else f"{sure[0]['board']} is asked already"
    elif a.add and rows:
        said = "not added: it is only guessed from the name. Look at it, then run it again with --take-guessed"
    if a.json:
        print(json.dumps({"found": rows, "added": said}, ensure_ascii=False, indent=1))
    else:
        for r in rows:
            print(f"{r['board']}  {r['jobs']} job{'s' if r['jobs'] != 1 else ''}, {r['near']} at a wanted place ({r['how']})")
        print(said or ("" if rows else f"No board found for {a.name}. Try --site with the address of its website. Some systems cannot be read (docs/sources.md)."))
    return 0 if rows else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    sys.exit(main())
