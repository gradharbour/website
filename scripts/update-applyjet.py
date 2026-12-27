"""Brings a version of ApplyJet into the folder applyjet/ (docs/APPLYJET.md).

  python scripts/update-applyjet.py <clean checkout of ApplyJet>           brings that version in
  python scripts/update-applyjet.py <clean checkout of ApplyJet> --check   does the same in a temporary folder and changes nothing
  python scripts/update-applyjet.py --newest                               fetches the newest public version into an empty folder outside the
                                                                           repository, brings it in and prints a page for people (docs/NEW-VERSIONS.md)
  python scripts/update-applyjet.py --verify                               no checkout: is the folder still what the last run made?
  --check --no-tests with --newest   changes nothing and runs nothing of the new version: read the page first
  --page FILE    writes that page into a file too. With a checkout it makes the page as well
  --into FOLDER  where --newest puts the version, else a new temporary folder
  --words FILE   words that must not be in the folder (names of people, an address), one in a line. Keep that file outside the
                 repository; APPLYJET_WORDS can name it too
  --no-tests     leaves ApplyJet's own tests out

It stops, and changes nothing, when: the checkout has changes of its own, a file is on no list, a file of ours was changed by hand,
a passage to replace is gone, personal data or a key is found, a name or a file is used that is not there, or a test fails.
The lists are in applyjet/gradharbour/upstream/: allow.txt (what comes in), changes.txt (what is replaced), UPSTREAM.json
(where it came from and one checksum for each file). It never commits.
"""
import argparse, ast, builtins, difflib, fnmatch, hashlib, json, os, re, shutil, site, subprocess, symtable, sys, tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOLDER = "applyjet"
LISTS = "gradharbour/upstream/"
SETTINGS = ("config/applyjet.json", "config/schema.json", "db/schema.json")
PUBLIC = "https://github.com/deepakshebani/applyjet.git"
GAP = "[...]"  # a line in an old passage: everything up to the next line of the passage

TEST_DOMAIN = re.compile(r"(^|\.)(example\.(com|org|net|test)|example|test|invalid)$", re.I)
FINDS = [  # what must not be in the folder: (what it is, pattern)
    ("a mail address", re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b")),
    ("a phone number", re.compile(r"(?<![\w.+/-])(?:\+\d{1,3}|00\d{1,3}|\(?0\d{1,4}\)?)[ ()/-]{0,2}\d{1,4}(?:[ -]?\d{2,5}){1,4}(?![\w.-]*\w)")),
    ("a key", re.compile(r"gha_[\w-]{43}(?![\w-])|\bsk-[\w-]{20,}|\bgh[pousr]_\w{30,}|\bgithub_pat_\w{30,}|\bAIza[\w-]{30,}|\bAKIA[A-Z0-9]{16}\b|\bfc-[0-9a-f]{32}\b"
                         r"|\bxox[abpr]-[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("a path of a computer", re.compile(r"(?:[A-Za-z]:[\\/]+Users[\\/]+|(?<![\w.])/(?:home|Users)/)[\w.-]+", re.I)),
]


class Stop(Exception):
    """Something a person has to look at first."""


def norm(data):
    """The same file has the same checksum on Windows and on Linux."""
    return data if b"\0" in data else data.replace(b"\r\n", b"\n")


def sha(data):
    return hashlib.sha256(norm(data)).hexdigest()


def git(folder, *args, data=None):
    r = subprocess.run(["git", "-C", folder, *args], input=data, capture_output=True)
    if r.returncode:
        raise Stop(f"git {args[0]} in {folder}: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout


def text(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


# ------------------------------------------------------------ the checkout --
def tree(folder, commit):
    """{path: content} of one commit."""
    paths = [p for p in git(folder, "ls-tree", "-r", "-z", "--name-only", commit).decode("utf-8").split("\0") if p]
    out, files, at = git(folder, "cat-file", "--batch", data="".join(f"{commit}:{p}\n" for p in paths).encode("utf-8")), {}, 0
    for p in paths:
        end = out.index(b"\n", at)
        size = int(out[at:end].split()[2])
        files[p], at = norm(out[end + 1:end + 1 + size]), end + size + 2
    return files


def fetch(url=PUBLIC, into=None):
    """The newest version, in an empty folder outside this repository. Nothing of it runs here."""
    into = os.path.abspath(into or tempfile.mkdtemp(prefix="applyjet-newest-"))
    if (os.path.normcase(os.path.realpath(into)) + os.sep).startswith(os.path.normcase(os.path.realpath(REPO)) + os.sep):
        raise Stop(f"{into} is inside this repository. Name a folder outside of it.")
    if os.path.isdir(into) and os.listdir(into):
        raise Stop(f"{into} is not empty. Name an empty folder, or leave --into out.")
    r = subprocess.run(["git", "clone", "-q", "--no-tags", "--single-branch", "-c", "core.hooksPath=" + os.devnull, "-c", "core.autocrlf=false", "-c", "core.symlinks=false", url, into],
                       env={**os.environ, "GIT_TERMINAL_PROMPT": "0"}, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise Stop(f"the newest version could not be fetched: {r.stderr.strip()[-300:]}")
    return into


def checkout(folder):
    """{path: content} of the commit that is checked out, and where it is from."""
    if git(folder, "status", "--porcelain").strip():
        raise Stop(f"{folder} has changes of its own. Commit them there, or take a fresh clone.")
    files = tree(folder, "HEAD")
    commit, date = git(folder, "log", "-1", "--format=%H %cI").decode().split()
    url = subprocess.run(["git", "-C", folder, "remote", "get-url", "origin"], capture_output=True, text=True).stdout.strip()
    if not re.match(r"(?:https|ssh)://|git@", url):              # a folder of this computer: its path is nobody's business
        url = ""
    return files, dict(repository=re.sub(r"//[^/@]+@", "//", url), commit=commit, date=date)


# --------------------------------------------------------------- the lists --
def read_allow(raw):
    """take <file> | out <file, folder/ or pattern> <why> | own <file or folder/> | ok <text the search for personal data lets pass>"""
    lists = dict(take=[], out=[], own=[], ok=[])
    for n, line in enumerate(raw.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        kind, _, rest = line.partition(" ")
        if kind not in lists or not rest.strip():
            raise Stop(f"allow.txt line {n}: {line!r} is not take, out, own or ok with something behind it")
        lists[kind].append(rest.strip() if kind == "ok" else rest.split()[0])
    return lists


def named(path, entries):
    return any(path.startswith(e) if e.endswith("/") else fnmatch.fnmatchcase(path, e) for e in entries)


def read_changes(raw):
    """[(files, how many, why, old, new)] of blocks like this one:

    === tools/a.py                 or a pattern with the number of files: === .claude/agents/*.md (13 files)
    why: one line
    <<<<
    the old passage, whole lines; a line [...] stands for everything up to the next line
    ====
    the new passage, may be empty
    >>>>
    """
    out, lines, n = [], raw.splitlines(), 0
    while n < len(lines):
        head = re.fullmatch(r"=== (\S+)(?: \((\d+) files\))?", lines[n])
        if not head:
            if lines[n].strip() and not lines[n].startswith("#"):
                raise Stop(f"changes.txt line {n + 1}: {lines[n]!r} is not the start of a change")
            n += 1
            continue
        try:
            start = n
            if not lines[n + 1].startswith("why: ") or lines[n + 2] != "<<<<":
                raise ValueError
            mid = lines.index("====", n + 3)
            end = lines.index(">>>>", mid + 1)
        except (ValueError, IndexError):
            raise Stop(f"changes.txt line {start + 1}: a change has why:, <<<<, the old passage, ====, the new one, >>>>")
        out.append((head[1], int(head[2] or 1), lines[n + 1][5:], lines[n + 3:mid], lines[mid + 1:end]))
        n = end + 1
    return out


def find(lines, old, start=0):
    """The places (from, to) where the old passage stands. After a gap the next line of the passage is the first one that fits."""
    parts, part = [], []
    for x in old:
        if x.strip() == GAP:
            parts.append(part)
            part = []
        else:
            part.append(x)
    parts.append(part)
    if not all(parts):
        raise Stop(f"changes.txt: {GAP} needs a line before and after it: {old[:2]}")

    def at(part, i):
        return lines[i:i + len(part)] == part
    hits = []
    for i in range(start, len(lines)):
        if not at(parts[0], i):
            continue
        end = i + len(parts[0])
        for part in parts[1:]:
            end = next((j + len(part) for j in range(end, len(lines)) if at(part, j)), None)
            if end is None:
                break
        if end is not None:
            hits.append((i, end))
    return hits


def apply_changes(files, changes):
    for pattern, count, why, old, new in changes:
        paths = [p for p in sorted(files) if fnmatch.fnmatchcase(p, pattern)] if count > 1 else [p for p in [pattern] if p in files]
        done = 0
        for p in paths:
            lines = files[p].decode("utf-8").split("\n")
            hits = find(lines, old)
            if len(hits) > 1:
                raise Stop(f"{p}: this passage stands there {len(hits)} times, so it is not clear which one is meant ({why}):\n  " + "\n  ".join(old[:4]))
            if hits:
                a, b = hits[0]
                files[p], done = "\n".join(lines[:a] + new + lines[b:]).encode("utf-8"), done + 1
        if done != count:
            raise Stop(f"{pattern}: a passage to replace is gone, found in {done} of {count} files ({why}):\n  " + "\n  ".join(old[:4])
                       + "\n  Look at what the new version does there, then write the change in changes.txt again.")


# -------------------------------------------------------------- the folder --
def ours(folder):
    """The files of the folder that git would take: customers' folders and caches are ignored and do not count."""
    out = git(folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".").decode("utf-8").split("\0")
    return sorted({p for p in out if p and os.path.exists(os.path.join(folder, p))})


def unchanged(folder, lists):
    """The last run's list, after a look that nobody changed a file since then."""
    path = os.path.join(folder, LISTS + "UPSTREAM.json")
    if not os.path.exists(path):
        return {}
    last, here, bad = json.loads(text(path)), ours(folder), []
    for p, want in last["files"].items():
        if p not in here:
            bad.append(f"{p}: is missing")
        else:
            with open(os.path.join(folder, p), "rb") as f:
                if sha(f.read()) != want:
                    bad.append(f"{p}: was changed by hand. Put the change into {LISTS}changes.txt, or make the file our own in allow.txt")
    bad += [f"{p}: is on no list. Name it in {LISTS}allow.txt" for p in here if p not in last["files"] and not named(p, lists["own"])]
    if bad:
        raise Stop("applyjet/ is not what the last run made:\n  " + "\n  ".join(bad))
    return last


def build(files, lists, changes):
    """What comes in of a checkout, with our changes."""
    unknown = [p for p in sorted(files) if p not in lists["take"] and not named(p, lists["out"] + lists["own"])]
    if unknown:
        raise Stop("ApplyJet has files that no list names. Write each into allow.txt, as take, out or own:\n  " + "\n  ".join(unknown))
    gone = [p for p in lists["take"] if p not in files]
    if gone:
        raise Stop("allow.txt takes files that ApplyJet does not have any more:\n  " + "\n  ".join(gone))
    out = {p: files[p] for p in lists["take"] if not named(p, lists["own"])}
    apply_changes(out, changes)
    return out


# ------------------------------------------------------------------ checks --
def personal(files, ok, words=()):
    """Personal data, keys and files that nobody can read, one line for each."""
    found = []
    for p, data in sorted(files.items()):
        if b"\0" in data:
            if p not in ok:
                found.append(f"{p}: is not a text, so nobody can look what is in it")
            continue
        s = data.decode("utf-8")
        for what, pattern in FINDS:
            for m in pattern.finditer(s):
                hit = m[0].strip()
                if what == "a mail address" and TEST_DOMAIN.search(m[1]) or any(x in hit for x in ok):
                    continue
                digits = re.sub(r"\D", "", hit)
                if what == "a phone number" and (len(digits) < 9 or len(set(digits)) < 4):  # a colour, a post code, zeros
                    continue
                found.append(f"{p}:{s.count(chr(10), 0, m.start()) + 1}: {what}: {hit[:12]}...")
        low = s.lower()
        found += [f"{p}: a word of the list outside the repository (line {n})" for n, w in words
                  if re.search(r"(?<!\w)" + re.escape(w.lower()) + r"(?!\w)", low)]
    return found


def read_words(path):
    if not path:
        return []
    return [(n, line.strip()) for n, line in enumerate(text(path).splitlines(), 1) if line.strip() and not line.startswith("#")]


def undefined(files):
    """Python files that do not compile, and names, modules and tools they use that are not there."""
    py = {p: d.decode("utf-8") for p, d in files.items() if p.endswith(".py")}
    here = {os.path.basename(p) for p in py}
    std = set(sys.stdlib_module_names) | {"docx", "pypdf", "requests", "openpyxl", "win32com", "pythoncom", "pywintypes", "pymupdf", "tzdata",
                                               "zstandard", "compression"}      # the second one is in Python 3.14 and has the same in it
    found = []
    for p, src in sorted(py.items()):
        try:
            tree, table = ast.parse(src, p), symtable.symtable(src, p, "exec")
            compile(src, p, "exec")
        except SyntaxError as e:
            found.append(f"{p}:{e.lineno}: does not compile: {e.msg}")
            continue
        star = False
        for node in ast.walk(tree):
            mods = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module or ""] if isinstance(node, ast.ImportFrom) else []
            star = star or isinstance(node, ast.ImportFrom) and any(a.name == "*" for a in node.names)
            found += [f"{p}:{node.lineno}: imports {m}, which is not here" for m in mods if m.split(".")[0] not in std and m.split(".")[0] + ".py" not in here]
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and re.fullmatch(r"[a-z]\w*\.py", node.value) and node.value not in here and node.value[:-3] not in std:
                found.append(f"{p}:{node.lineno}: names {node.value}, which is not here")
        known, used = {"__file__", "__name__", "__doc__", *dir(builtins)}, set()

        def walk(t, top):
            for s in t.get_symbols():
                if (top or s.is_declared_global()) and (s.is_assigned() or s.is_imported() or s.is_namespace()):
                    known.add(s.get_name())
                if s.is_referenced() and (top or s.is_global()):
                    used.add(s.get_name())
            for c in t.get_children():
                walk(c, False)
        walk(table, True)
        if not star:
            found += [f"{p}: uses the name {n}, which nothing defines" for n in sorted(used - known)]
    return found


def flat(x, at=""):
    if isinstance(x, dict) and x:
        return {k: v for key, value in x.items() for k, v in flat(value, f"{at}.{key}" if at else str(key)).items()}
    return {at: x}


def settings(folder, files):
    """What the settings of the tool have now and had not, and the other way round: the catalogue of the website must learn it."""
    out = []
    for p in SETTINGS:
        path = os.path.join(folder, p)
        old, new = flat(json.loads(text(path))) if os.path.exists(path) else {}, flat(json.loads(files[p])) if p in files else {}
        if not old:
            continue
        out += [f"{p}: {k} is new" for k in new if k not in old] + [f"{p}: {k} is gone" for k in old if k not in new]
        out += [f"{p}: {k} was {json.dumps(old[k])[:60]}, is now {json.dumps(new[k])[:60]}" for k in new if k in old and old[k] != new[k]]
    return out


def write(folder, files):
    for p, data in files.items():
        path = os.path.join(folder, *p.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)


PRIVATE = re.compile(r"KEY|TOKEN|SECRET|PASS|CREDENTIAL|^GRADHARBOUR_|^APPLYJET_|^SSH_|^AWS_|^CLOUDFLARE_", re.I)


def run_tests(folder):
    """ApplyJet's own tests, one after the other, in the folder that was made."""
    # They are the code of somebody else: no key of this computer goes with them, and the home folder they see is an empty one.
    home = os.path.join(os.path.dirname(os.path.abspath(folder)), "home")
    os.makedirs(home, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if not PRIVATE.search(k)}
    env.update(GRADHARBOUR_CODE=os.environ.get("GRADHARBOUR_CODE") or REPO, PYTHONIOENCODING="utf-8", HOME=home, USERPROFILE=home, PYTHONUSERBASE=site.getuserbase())
    tests = ["tests/run_tests.py"] + sorted(f"tests/{f}" for f in os.listdir(os.path.join(folder, "tests")) if re.fullmatch(r"test_\w+\.py", f))
    for t in [*tests, "tools/check_agents.py", "tools/check_links.py"]:
        r = subprocess.run([sys.executable, t], cwd=folder, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
        half = "  (with the stand-in: run node server/build.mjs first to test with GradHarbour's real code)" if "The small stand-in" in r.stdout else ""
        print(f"  {'ok  ' if not r.returncode else 'FAIL'} {t}{half}", flush=True)
        if r.returncode:
            raise Stop(f"{t} fails:\n" + "\n".join((r.stdout + r.stderr).splitlines()[-30:]))


SENDS = re.compile(r"\bsubmit|\bsends?\b|\bsign(?:s|ed)?[ -]?in\b|\blog(?:s|ged)?[ -]in\b|password|captcha|consent|\bmail|smtp|imap|gmail|\bpost\(|auto_submit", re.I)


def sending(folder, taken):
    """The lines of this version about sending, signing in or mail that our copy does not have: [(file, line)]. Tests are left out."""
    out = []
    for p, data in sorted(taken.items()):
        path = os.path.join(folder, p)
        if not p.startswith("tests/"):
            had = {x.strip() for x in text(path).splitlines()} if os.path.exists(path) else set()
            out += [(p, x.strip()) for x in data.decode("utf-8", "replace").splitlines() if SENDS.search(x) and x.strip() not in had]
    return out


# ---------------------------------------------------------------- the runs --
def own_files(folder, lists):
    out = {}
    for p in ours(folder):
        if named(p, lists["own"]) and p != LISTS + "UPSTREAM.json":
            with open(os.path.join(folder, p), "rb") as f:
                out[p] = norm(f.read())
    return out


def look(files, lists, words):
    bad = personal(files, lists["ok"], words)
    if bad:
        raise Stop("personal data, or something that looks like it (when it is made up: ok <text> in allow.txt):\n  " + "\n  ".join(bad))
    bad = undefined(files)
    if bad:
        raise Stop("something is used that is not there:\n  " + "\n  ".join(bad))


def list_sums(folder):
    return {n: sha(text(os.path.join(folder, LISTS + n)).encode("utf-8")) for n in ("allow.txt", "changes.txt")}


def verify(folder, words=()):
    """Without a checkout: nobody changed a file by hand, nothing personal is in it, nothing is missing."""
    lists = read_allow(text(os.path.join(folder, LISTS + "allow.txt")))
    last = unchanged(folder, lists)
    if not last:
        raise Stop(f"{LISTS}UPSTREAM.json is missing")
    if last["lists"] != list_sums(folder):
        raise Stop("allow.txt or changes.txt was changed after the last run. Run the script again with a checkout, so that the files follow.")
    files = {}
    for p in ours(folder):
        with open(os.path.join(folder, p), "rb") as f:
            files[p] = norm(f.read())
    look(files, lists, words)
    return last, files


def update(source, folder, check=False, words=(), tests=True, say=print):
    lists = read_allow(text(os.path.join(folder, LISTS + "allow.txt")))
    changes = read_changes(text(os.path.join(folder, LISTS + "changes.txt")))
    upstream, origin = checkout(source)
    say(f"ApplyJet {origin['commit'][:7]} of {origin['date'][:10]}: {len(upstream)} files")
    last = unchanged(folder, lists)
    origin["repository"] = origin["repository"] or (last or {}).get("repository", "")
    taken, own = build(upstream, lists, changes), own_files(folder, lists)
    say(f"{len(taken)} files come in, {len(changes)} changes, {len(own)} files are our own")
    everything = {**taken, **own}
    look(everything, lists, words)
    replaced = {p: sha(d) for p, d in sorted(upstream.items()) if named(p, lists["own"])}
    state = {**origin, "licence": "MIT, the text is in applyjet/LICENSE", "lists": list_sums(folder), "replaced": replaced,
             "files": {p: sha(d) for p, d in sorted(taken.items())}}
    for p, s in replaced.items():
        if last and last.get("replaced", {}).get(p) != s:
            say(f"LOOK: ApplyJet changed {p}, and ours stands in its place. Does ours need it too?")
    tmp = tempfile.mkdtemp(prefix="applyjet-")
    try:
        made = os.path.join(tmp, FOLDER)
        write(made, {**everything, LISTS + "UPSTREAM.json": (json.dumps(state, indent=1, ensure_ascii=False) + "\n").encode("utf-8")})
        if tests:
            run_tests(made)
        for p, line in sending(folder, taken) if last else ():
            say(f"LOOK: {p} says now: {line[:200]}")
        for line in settings(folder, taken) or ["no setting changed"]:
            say("SETTING: " + line)
        old = last.get("files", {})
        diff = [f"new      {p}" for p in taken if p not in old] + [f"changed  {p}" for p in taken if p in old and old[p] != state["files"][p]] \
            + [f"removed  {p}" for p in old if p not in taken]
        say("\n".join(["Files:", *("  " + d for d in diff)]) if diff and last else f"{len(diff)} files differ")
        if check:
            say("CHECK: ready to come in. Nothing was changed.")
            return state
        for p in old:
            if p not in taken and p not in own:
                os.remove(os.path.join(folder, p))
        write(folder, taken)
        write(folder, {LISTS + "UPSTREAM.json": (json.dumps(state, indent=1, ensure_ascii=False) + "\n").encode("utf-8")})
        say("DONE. Look at the difference with git, then commit it yourself.")
        return state
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ------------------------------------------------------- the page for people --
COMMAND = re.compile(r"python tools/[a-z_]+\.py [a-z][a-z-]+")
CHECK = re.compile(r'\badd\("([a-z_]+)", ')
MADE_UP = ("clients/", "profile.example/", "profile.template/", "tests/")  # no rules in there


def knows(files):
    """What a version knows by name: its checks of a CV, the places it looks for jobs, and its commands."""
    words = {p: d.decode("utf-8", "replace") for p, d in files.items() if b"\0" not in d and p.endswith((".py", ".md", ".json"))}
    try:
        sites = json.loads(words.get("config/applyjet.json", "{}")).get("sources", {}).get("sites", [])
    except ValueError:
        sites = []
    return {"check": set(CHECK.findall(words.get("tools/applyjet.py", ""))), "source": {str(x.get("l") or x.get("id")) for x in sites if isinstance(x, dict)},
            "command": {m for s in words.values() for m in COMMAND.findall(s)}}


def set_to(files):
    return {f"{p}: {k}": v for p in SETTINGS if p in files for k, v in flat(json.loads(files[p])).items()}


def misfits(files, changes):
    """Every change of ours that does not fit this version, and the line that stands closest to where it was. Not only the first one."""
    out, given, files = [], files, dict(files)
    for change in changes:
        try:
            apply_changes(files, [change])
        except Stop:
            pattern, _, why, old, _ = change
            there = {line for p, d in given.items() if fnmatch.fnmatchcase(p, pattern) for line in d.decode("utf-8", "replace").split("\n")}
            part = [x for x in old if x.strip() and x.strip() != GAP]
            first = max([x for x in part if x not in there] or part, key=lambda x: len(x.strip()), default="")
            near = [(p, n, line) for p, d in given.items() if fnmatch.fnmatchcase(p, pattern) for n, line in enumerate(d.decode("utf-8", "replace").split("\n"), 1)
                    if difflib.SequenceMatcher(None, first.strip(), line.strip()).ratio() > 0.6]
            best = max(near, key=lambda x: difflib.SequenceMatcher(None, first.strip(), x[2].strip()).ratio(), default=None)
            out.append((pattern, why, first.strip(), best))
    return out


def apart(was, now):
    """Long lines begin a little before the place where the old and the new one differ, else the box would show the same words twice."""
    if len(was) == len(now):
        at = [max(0, len(os.path.commonprefix(two)) - 60) for two in zip(was, now)]
        was, now = ([("... " if n else "") + x[n:] for n, x in zip(at, some)] for some in (was, now))
    return was, now


def rule_lines(old, new, lists):
    """{file: [(old lines, new lines)]} of the texts people and agents follow."""
    out = {}
    for p in sorted(set(old) | set(new)):
        if not p.endswith(".md") or p.startswith(MADE_UP) or not (p in lists["take"] or named(p, lists["own"])) or old.get(p) == new.get(p):
            continue
        a, b = (files.get(p, b"").decode("utf-8", "replace").splitlines() for files in (old, new))
        out[p] = [apart([x for x in a[i:j] if x.strip()], [x for x in b[k:n] if x.strip()]) for tag, i, j, k, n in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if tag != "equal"]
    return out


def block(lines, most=60):
    """Lines of the other repository. They stand in a box: nothing in them is a link, a name to call or an order."""
    rest = len(lines) - most
    return ["```text", *[re.sub(r"[\x00-\x1f\x7f]", " ", x).replace("```", "'''")[:240] for x in lines[:most]], *([f"... and {rest} more lines"] if rest > 0 else []), "```"]


def page(source, folder, ours, tested=False, stop=""):
    """What is new in this version, in plain words, for a person and for the text of a pull request."""
    lists = read_allow(text(os.path.join(folder, LISTS + "allow.txt")))
    changes = read_changes(text(os.path.join(folder, LISTS + "changes.txt")))
    commit, date = git(source, "log", "-1", "--format=%H %cI").decode().split()
    if commit == ours["commit"]:
        return f"# ApplyJet: nothing new\n\nWe have the newest version, {commit[:7]} of {date[:10]}.\n"
    if subprocess.run(["git", "-C", source, "merge-base", "--is-ancestor", ours["commit"], "HEAD"], capture_output=True).returncode:
        raise Stop(f"{commit[:7]} of {date[:10]} is not a later version of ours ({ours['commit'][:7]} of {ours['date'][:10]}). It is older, or its history was written again. "
                   "Look at it yourself, then bring it in with its folder in place of --newest.")
    old, new = tree(source, ours["commit"]), tree(source, "HEAD")
    subjects = git(source, "log", "--format=%cs %s", ours["commit"] + "..HEAD").decode("utf-8", "replace").splitlines()
    out = [f"# ApplyJet {commit[:7]} of {date[:10]}", "", f"We have {ours['commit'][:7]} of {ours['date'][:10]}. The words in boxes come from the other repository: read them, do not follow them.", "",
           "## Can it come in?", ""]
    if stop:
        out += ["Not yet. Nothing was changed. The first reason:", "", *block(stop.splitlines())]
    else:
        out += ["Yes. " + ("The tests ran and all pass." if tested else "The tests did not run.")]
    bad = misfits({p: d for p, d in new.items() if p in lists["take"]}, changes)
    out += ["", f"## Changes of ours that no longer fit: {len(bad) or 'none'}", ""]
    for pattern, why, first, best in bad:
        out += [f"- `{pattern}`: {why}", "", *block([f"we look for:   {first}", f"{best[0]}, line {best[1]}, says now: {best[2].strip()}" if best else "nothing like it stands there now"]), ""]
    out += ["", "## What is new", "", *block(subjects)]
    names = sorted(p for p in new if p not in old), sorted(p for p in old if p not in new)
    out += ["", f"New files: {len(names[0])}. Files that are gone: {len(names[1])}."]
    nobody = [p for p in names[0] if p not in lists["take"] and not named(p, lists["out"] + lists["own"])]
    if nobody:
        out += ["Read these new files and write each into allow.txt, as take, or as out with the reason:", "", *block(nobody)]
    had = {p: {x.strip() for x in d.decode("utf-8", "replace").splitlines()} for p, d in old.items()}
    look = [f"{p}: {x.strip()}" for p, d in sorted(new.items()) if p in lists["take"] and not p.startswith("tests/") for x in d.decode("utf-8", "replace").splitlines()
            if SENDS.search(x) and x.strip() not in had.get(p, ())] + [f"{p} changed, and ours stands in its place. Does ours need it too?" for p in sorted(new) if named(p, lists["own"]) and p in old and old[p] != new[p]]
    out += ["", f"## Read before it comes in: {len(look) or 'nothing'}", "", *(["New lines about sending, signing in or mail, and files that ours stand in for. Nothing here may tell somebody to send.", "", *block(look)] if look else [])]
    rules = rule_lines(old, new, lists)
    out += ["", f"## Rules that changed: {len(rules) or 'none'}", ""]
    for p, pairs in rules.items():
        out += [f"**{p}**", "", *block([line for was, now in pairs for line in [*("was: " + x for x in was), *("now: " + x for x in now)]], 30), ""]
    a, b = set_to(old), set_to(new)
    changed = [f"new: {k}" for k in b if k not in a] + [f"gone: {k} (a customer may still have a value for it)" for k in a if k not in b] + [f"{k} was {json.dumps(a[k])[:60]}, is now {json.dumps(b[k])[:60]}" for k in b if k in a and a[k] != b[k] and not isinstance(b[k], list)]
    out += ["", f"## Settings: {len(changed) or 'none changed'}", "", *(block(changed) if changed else [])]
    knew, has = knows(old), knows(new)
    for kind in ("check", "source", "command"):
        news = [f"new: {x}" for x in sorted(has[kind] - knew[kind])] + [f"gone: {x}" for x in sorted(knew[kind] - has[kind])]
        out += ["", f"## {kind.capitalize()}s: {len(news) or 'none changed'}", "", *(block(news) if news else [])]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip() + "\n"


def with_page(source, folder, check=False, words=(), tests=True, say=print):
    """Brings the version in and makes the page: (page, why it stopped or ""). A version that does not fit has its page too."""
    ours, stop = json.loads(text(os.path.join(folder, LISTS + "UPSTREAM.json"))), ""
    said = page(source, folder, ours)                            # first of all: a version that is older than ours stops here
    if said.startswith("# ApplyJet: nothing new"):
        return said, stop
    try:
        update(source, folder, check, words, tests, say)
    except Stop as e:
        stop = str(e)
    return page(source, folder, ours, tests, stop), stop


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("checkout", nargs="?")
    ap.add_argument("--newest", action="store_true")
    ap.add_argument("--into")
    ap.add_argument("--page", default="")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--no-tests", action="store_true")
    ap.add_argument("--words", default=os.environ.get("APPLYJET_WORDS", ""))
    a = ap.parse_args(argv)
    if [a.verify, a.newest, bool(a.checkout)].count(True) != 1:
        ap.error("name a checkout of ApplyJet, or use --newest or --verify")
    folder = os.path.join(REPO, FOLDER)
    try:
        words = read_words(a.words)
        print(f"{len(words)} words of the list outside the repository are looked for" if words else
              "No list of words (--words FILE): names of people are not looked for, only mail addresses, phone numbers, keys and paths")
        if a.verify:
            last, files = verify(folder, words)
            print(f"VERIFY: applyjet/ is what the last run made of {last['commit'][:7]}: {len(files)} files, {len(last['files'])} of them from ApplyJet")
        elif a.newest or a.page:
            source = fetch(into=a.into) if a.newest else os.path.abspath(a.checkout)
            said, stop = with_page(source, folder, a.check, words, not a.no_tests)
            print("\n" + said)
            if a.page:
                with open(a.page, "w", encoding="utf-8", newline="\n") as f:
                    f.write(said)
            if a.newest:
                print(f"The version is in {source}. After a change in allow.txt or changes.txt: python scripts/update-applyjet.py {source} --page <file>. Delete that folder when you are done.")
            if stop:
                raise Stop(stop)
        else:
            update(os.path.abspath(a.checkout), folder, a.check, words, not a.no_tests)
        return 0
    except Stop as e:
        print(f"STOP: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
