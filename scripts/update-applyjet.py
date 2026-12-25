"""Brings a version of ApplyJet into the folder applyjet/ (docs/APPLYJET.md).

  python scripts/update-applyjet.py <clean checkout of ApplyJet>           brings that version in
  python scripts/update-applyjet.py <clean checkout of ApplyJet> --check   does the same in a temporary folder and changes nothing
  python scripts/update-applyjet.py --verify                               no checkout: is the folder still what the last run made?
  --words FILE   words that must not be in the folder (names of people, an address), one in a line. Keep that file outside the
                 repository; APPLYJET_WORDS can name it too
  --no-tests     leaves ApplyJet's own tests out

It stops, and changes nothing, when: the checkout has changes of its own, a file is on no list, a file of ours was changed by hand,
a passage to replace is gone, personal data or a key is found, a name or a file is used that is not there, or a test fails.
The lists are in applyjet/gradharbour/upstream/: allow.txt (what comes in), changes.txt (what is replaced), UPSTREAM.json
(where it came from and one checksum for each file). It never commits.
"""
import argparse, ast, builtins, fnmatch, hashlib, json, os, re, shutil, subprocess, symtable, sys, tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOLDER = "applyjet"
LISTS = "gradharbour/upstream/"
SETTINGS = ("config/applyjet.json", "config/schema.json", "db/schema.json")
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
def checkout(folder):
    """{path: content} of the commit that is checked out, and where it is from."""
    if git(folder, "status", "--porcelain").strip():
        raise Stop(f"{folder} has changes of its own. Commit them there, or take a fresh clone.")
    paths = [p for p in git(folder, "ls-tree", "-r", "-z", "--name-only", "HEAD").decode("utf-8").split("\0") if p]
    out, files, at = git(folder, "cat-file", "--batch", data="".join(f"HEAD:{p}\n" for p in paths).encode("utf-8")), {}, 0
    for p in paths:
        end = out.index(b"\n", at)
        size = int(out[at:end].split()[2])
        files[p], at = norm(out[end + 1:end + 1 + size]), end + size + 2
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
    std = set(sys.stdlib_module_names) | {"docx", "pypdf", "requests", "openpyxl", "win32com", "pythoncom", "pywintypes", "pymupdf", "tzdata"}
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


def run_tests(folder):
    """ApplyJet's own tests, one after the other, in the folder that was made."""
    env = {**os.environ, "GRADHARBOUR_CODE": os.environ.get("GRADHARBOUR_CODE") or REPO, "PYTHONIOENCODING": "utf-8"}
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


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("checkout", nargs="?")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--no-tests", action="store_true")
    ap.add_argument("--words", default=os.environ.get("APPLYJET_WORDS", ""))
    a = ap.parse_args(argv)
    if a.verify == bool(a.checkout):
        ap.error("name a checkout of ApplyJet, or use --verify")
    folder = os.path.join(REPO, FOLDER)
    try:
        words = read_words(a.words)
        print(f"{len(words)} words of the list outside the repository are looked for" if words else
              "No list of words (--words FILE): names of people are not looked for, only mail addresses, phone numbers, keys and paths")
        if a.verify:
            last, files = verify(folder, words)
            print(f"VERIFY: applyjet/ is what the last run made of {last['commit'][:7]}: {len(files)} files, {len(last['files'])} of them from ApplyJet")
        else:
            update(os.path.abspath(a.checkout), folder, a.check, words, not a.no_tests)
        return 0
    except Stop as e:
        print(f"STOP: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
