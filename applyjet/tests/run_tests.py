"""ApplyJet self-test. No pytest needed, no network needed, never touches the real tracker or jobs/ folder.

  python tests/run_tests.py            # exit 0 = all pass
  python tests/run_tests.py -v         # also print each passing check
  python tests/run_tests.py --skip-slow  # skip the ATS Hound regression run

Covers: open_check decisions on saved pages (tests/fixtures/open_check), the tracker (transitions, applied
follow-up +7, email fields, validation), the `applyjet next` state machine end to end, find_jobs --import, pick_projects on
two made-up JDs, the letter word counter, jd_fetch tidy, the run schedule (slots, pause, targets, filters, prepare mode), the
gate rules (keywords with --id, audit red flags, scores.csv), the CRM export, profile identity and codes, several programs that
save at the same time and tools/ats_hound_test.py.
"""
import contextlib, datetime as dt, io, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FIX = os.path.join(HERE, "fixtures")
TMP = tempfile.mkdtemp(prefix="applyjet_test_")
DATA = os.path.join(TMP, "applications.json")
TODAY = "2026-12-20"
# Point every tool at temp data BEFORE importing them.
SCHEDULE = os.path.join(TMP, "settings", "schedule.json")
os.environ.update(APPLYJET_DATA=DATA, APPLYJET_TODAY=TODAY, APPLYJET_JOBS=os.path.join(TMP, "jobs"),
                  APPLYJET_CONFIRM_DIR=os.path.join(TMP, "confirmations"), APPLYJET_SCHEDULE=SCHEDULE,
                  APPLYJET_SCORES=os.path.join(TMP, "scores.csv"), APPLYJET_REPORTS=os.path.join(TMP, "reports"))
os.environ.pop("APPLYJET_NOW", None)
PERSON = os.path.join(ROOT, "profile.example")  # Alex Morgan is made up; the tests never need a real profile
os.environ["APPLYJET_PROFILE"] = PERSON
os.makedirs(os.path.dirname(SCHEDULE), exist_ok=True)
# the state machine tests submit: run them in auto_submit mode (the profile default is prepare)
json.dump({"mode": "auto_submit"}, open(SCHEDULE, "w", encoding="utf-8"))
sys.path.insert(0, os.path.join(ROOT, "tools"))

import tracker  # noqa: E402
import open_check as OC  # noqa: E402
import applyjet  # noqa: E402
import jd_fetch  # noqa: E402
import pick_projects as PP  # noqa: E402
import world  # noqa: E402

VERBOSE = "-v" in sys.argv
RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond), detail))
    if VERBOSE or not cond:
        print(f"{'PASS' if cond else 'FAIL'}  {name}" + (f"  ({detail})" if detail and not cond else ""))


def posting(name):
    return open(os.path.join(PERSON, "papers", f"jd_{name}.txt"), encoding="utf-8").read()


def fx(*p):
    return open(os.path.join(FIX, *p), encoding="utf-8").read()


def run_aj(*argv):
    """applyjet.main in-process with --json; -> (exit code, parsed JSON or raw text)."""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = applyjet.main(list(argv) + ["--json"])
    txt = buf.getvalue()
    try:
        return code, json.loads(txt)
    except ValueError:
        return code, txt


def gated(doc_id, **fields):
    """Write what a run of the gates writes: their result, for exactly the address and files that the job has now."""
    d = tracker.load()
    d[doc_id].update(fields, approved=tracker.fingerprint(d[doc_id]))
    tracker.save(d)


def write(name, text="x"):
    p = os.path.join(TMP, name)
    with open(p, "w", encoding="utf-8") as f:
        f.write(text)
    return p


# ------------------------------------------------------------- open_check --
def test_open_check():
    st, _ = OC.decide_linkedin(200, fx("open_check", "linkedin_closed.html"))
    check("open_check: LinkedIn 'No longer accepting applications' = closed", st == "closed", st)
    st, _ = OC.decide_linkedin(200, fx("open_check", "linkedin_open.html"))
    check("open_check: LinkedIn live posting = open", st == "open", st)
    st, _ = OC.decide_linkedin(429, "")
    check("open_check: LinkedIn rate limit = unknown", st == "unknown", st)
    st, _ = OC.decide_linkedin(404, "")
    check("open_check: LinkedIn 404 = closed", st == "closed", st)
    u = "https://ie.indeed.com/viewjob?jk=0123456789abcdef"
    st, _ = OC.decide_page(u, 200, u, fx("open_check", "indeed_expired.html"))
    check("open_check: Indeed 'This job has expired' = closed", st == "closed", st)
    st, _ = OC.decide_page(u, 200, "https://ie.indeed.com/jobs?q=sales&l=Dublin", "<html>search results</html>")
    check("open_check: Indeed redirect to search = closed", st == "closed", st)
    st, _ = OC.decide_page(u, 403, u, "")
    check("open_check: bot wall 403 = unknown", st == "unknown", st)
    g = "https://careers.example.com/jobs/123456"
    st, why = OC.decide_page(g, 200, g, fx("open_check", "generic_open.html"))
    check("open_check: closed phrases inside <script> ignored, Apply now = open", st == "open", why)
    st, _ = OC.decide_page(g, 200, g, fx("open_check", "generic_filled.html"))
    check("open_check: 'position has been filled' = closed", st == "closed", st)
    st, _ = OC.decide_page(g, 200, g, fx("open_check", "generic_unclear.html"))
    check("open_check: no signal = unknown", st == "unknown", st)
    st, _ = OC.decide_page(g, 410, g, "")
    check("open_check: 410 = closed", st == "closed", st)
    st, _ = OC.decide_api(200)
    check("open_check: Greenhouse/Lever API 200 = open", st == "open", st)
    st, _ = OC.decide_api(404)
    check("open_check: Greenhouse/Lever API 404 = closed", st == "closed", st)
    board = json.loads(fx("open_check", "ashby_board.json"))
    check("open_check: Ashby id on board = open", OC.decide_ashby(200, board, "33333333-3333-4333-8333-333333333333")[0] == "open")
    check("open_check: Ashby id missing = closed", OC.decide_ashby(200, board, "00000000-3333-4333-8333-333333333333")[0] == "closed")
    check("open_check: Workday posting = open", OC.decide_workday(200, json.loads(fx("open_check", "workday_open.json")))[0] == "open")
    check("open_check: Workday canApply false = closed", OC.decide_workday(200, json.loads(fx("open_check", "workday_noapply.json")))[0] == "closed")
    check("open_check: Workday 404 = closed", OC.decide_workday(404, None)[0] == "closed")
    r = OC.check("not a url")
    check("open_check: bad input = unknown, no crash", r["status"] == "unknown")
    real_get = OC._get
    OC._get = lambda *a, **k: (None, "offline", None)  # simulate no network at all
    try:
        r = OC.check("https://job-boards.greenhouse.io/example/jobs/123", 2)
        check("open_check: offline Greenhouse = unknown", r["status"] == "unknown", r["reason"])
        r = OC.check("https://www.linkedin.com/jobs/view/4000000001", 2)
        check("open_check: offline LinkedIn = unknown", r["status"] == "unknown", r["reason"])
    finally:
        OC._get = real_get


# ---------------------------------------------------------------- tracker --
def test_tracker():
    d = {"a": {"company": "ExampleSaaS", "role": "Sales Development Representative", "status": "tailored"},
         "b": {"company": "OtherCo", "role": "Account Executive", "status": "applied", "date": "2026-12-01"}}
    check("tracker: find_dup on similar role", tracker.find_dup(d, "ExampleSaaS", "SDR Sales Development Representative") is not None)
    check("tracker: find_dup ignores other company", tracker.find_dup(d, "Nobody", "Account Executive") is None)
    ok, msg = tracker.transition(d, "a", "applied")
    check("tracker: applied refused without passed gates", not ok, msg)
    ok, msg = tracker.transition(d, "a", "applied", self_applied=True)
    check("tracker: applied allowed with --self", ok, msg)
    check("tracker: applied sets date today", d["a"]["date"] == TODAY, d["a"].get("date"))
    check("tracker: applied sets follow_up +7 days", d["a"]["follow_up"] == "2026-12-27", d["a"].get("follow_up"))
    ok, _ = tracker.transition(d, "a", "shortlisted")
    check("tracker: applied -> shortlisted refused", not ok)
    ok, _ = tracker.transition(d, "a", "interview")
    check("tracker: applied -> interview allowed", ok and d["a"]["status"] == "interview")
    ok, _ = tracker.transition(d, "b", "bogus")
    check("tracker: unknown status refused", not ok)
    ok, msg = tracker.set_email(d, "b", summary="Rejection: update", tone="negative", date="2026-12-10", status="rejected")
    check("tracker: email sets tone/date/status", ok and d["b"]["email_tone"] == "negative" and d["b"]["status"] == "rejected", msg)
    ok, msg = tracker.set_email(d, "b", summary="old", tone="positive", date="2026-12-01")
    check("tracker: older email does not overwrite newer", ok and d["b"]["email_summary"] == "Rejection: update", msg)
    ok, _ = tracker.set_email(d, "b", tone="happy")
    check("tracker: bad tone refused", not ok)
    ok, msg = tracker.set_email(d, "a", summary="Offer: yes", tone="positive", date="2026-12-21", status="offer")
    check("tracker: interview -> offer via email", ok and d["a"]["status"] == "offer", msg)
    errs, warns = tracker.validate({"x": {"company": "C", "role": "R", "status": "maybe", "date": "20/12/2026",
                                          "priority": "medium", "email_tone": ""}})
    check("tracker: validate flags bad status and date", len(errs) == 2, errs)
    check("tracker: validate warns on priority 'medium', allows empty strings", len(warns) == 1 and len(errs) == 2, warns)
    for p in ("data/applications.json", "clients/demo-nora/data/applications.json"):
        if os.path.exists(os.path.join(ROOT, p)):  # a fresh copy has no list of its own yet
            errs, _ = tracker.validate(json.load(open(os.path.join(ROOT, p), encoding="utf-8")))
            check(f"tracker: {p} passes validation", not errs, errs[:3])


    asked, real = [], tracker.C.follow_days
    tracker.C.follow_days = lambda: asked.append(1) or 7
    try:
        due = tracker.actionable({f"s{n}": {"company": "C", "role": "R", "status": "applied", "date": "2026-12-10"} for n in range(50)})
    finally:
        tracker.C.follow_days = real
    check("tracker: a long list reads the settings once, not for every job", len(due) == 50 and len(asked) == 1, (len(due), len(asked)))


# ---------------------------------------------------- applyjet next machine --
def test_state_machine():
    jd = write("jd_Example.txt", posting("Lanternworks"))
    md = write("Example_v8.md", "## Professional Summary\nx\n")
    docx = write("Example.docx", "docx")
    letter = write("Letter.docx", "docx")
    tracker.save({"ex": {"company": "ExampleSaaS", "role": "Account Executive", "status": "shortlisted", "priority": "med", "location": "Dublin, Ireland",
                         "link": "https://jobs.lever.co/examplesaas/11111111-2222-3333-4444-555555555555", "fit": 70}})

    def step():
        code, out = run_aj("next")
        return (out.get("next") or {}).get("step") if isinstance(out, dict) else out

    check("next: new job starts with open-check", step() == "open-check")
    run_aj("log", "ex", "unknown")
    check("next: unknown open-check today asks for a manual check", step() == "open-check-manual")
    run_aj("log", "ex", "open")
    check("next: open -> fetch the JD", step() == "jd")
    run_aj("set", "ex", f"jd_file={jd}")
    check("next: JD saved -> evaluate", step() == "evaluate")
    code, out = run_aj("log", "ex", "evaluated")
    check("next: evaluated without --score is refused", code == 1)
    run_aj("log", "ex", "evaluated", "--score", "3.7")
    check("next: eval 3.7 with no reason -> skip", step() == "skip")
    run_aj("set", "ex", "eval_reason=candidate asked", "eval_verdict=build")
    check("next: eval 3.7 with the candidate's reason -> keywords first", step() == "keywords")
    run_aj("set", "ex", "keywords=account executive,salesforce,pipeline")
    check("next: keywords recorded -> write", step() == "write")
    code, out = run_aj("next")
    check("next: write hint names the md file from the company", "resumes_md/ExampleSaaS_v8.md" in out["next"]["hint"], out["next"]["hint"])
    old_md = write("ExampleOld.md", "## Professional Summary\nx\n")
    run_aj("set", "ex", f"resume_md={old_md}")
    check("next: a pre-v8 resume_md is never built -> write", step() == "write")
    run_aj("set", "ex", "eval_score=4.3", f"resume_md={md}")
    check("next: resume md written -> build", step() == "build")
    code, out = run_aj("next")
    check("next: build hint has the md name and company code", "build Example_v8 ESS" in out["next"]["hint"], out["next"]["hint"])
    future = dt.datetime.now() + dt.timedelta(minutes=5)
    os.utime(docx, (future.timestamp(), future.timestamp()))
    run_aj("set", "ex", f"resume={docx}")
    check("next: docx built -> gates", step() == "gates")
    later = (future + dt.timedelta(minutes=1)).replace(microsecond=0).isoformat()
    gated("ex", gates={"humanise": "PASS", "ats_hound": "FAIL"}, gates_passed=False, gated_at=later)
    check("next: a failed gate -> fix-resume", step() == "fix-resume")
    code, _ = run_aj("log", "ex", "applied")
    check("log: applied refused while gates fail", code == 1)
    code, _ = run_aj("log", "ex", "gated")
    check("log: gated refused while gates fail", code == 1)
    gated("ex", gates={"humanise": "PASS", "ats_hound": "PASS", "audit": "FAIL", "page_fill": "FAIL"})
    check("next: only optional gates failed (old record) -> re-run gates, not fix-resume", step() == "gates")
    gated("ex", gates={"humanise": "PASS", "ats_hound": "PASS", "audit": "WARN", "page_fill": "WARN"}, gates_passed=True)
    check("next: optional WARN gates never block -> apply", step() == "apply")
    # only a person may send it: the place says too little, so next gives it to the person, once
    keep = tracker.load()
    for place, why in (("Ireland", "says only Ireland, not the town"), ("", "place not stated")):
        d = tracker.load(); d["ex"]["location"] = place; tracker.save(d)
        code, out = run_aj("next")
        x = tracker.load()["ex"]
        check(f"next: ready, but {why} -> goes to the person", out.get("next") is None and x["handoff"] == f"READY_TO_SUBMIT: {why}"
              and [h["id"] for h in out["handoffs"]] == ["ex"], (out, x.get("handoff")))
        d = tracker.load(); d["ex"] = dict(keep["ex"]); d["ex"].pop("handoff", None); tracker.save(d)
    for place in ("London, UK", "Remote, US only"):
        d = tracker.load(); d["ex"]["location"] = place; tracker.save(d)
        for words in (("next",), ("next", "--ignore-schedule")):
            code, out = run_aj(*words)
            check(f"{' '.join(words)}: a job in another place is left out and stays untouched ({place})", out.get("next") is None and [f["id"] for f in out["filtered"]] == ["ex"]
                  and not tracker.load()["ex"].get("handoff"), out)
    d = tracker.load(); d["ex"].update(gates={"humanise": "PASS", "where": "FAIL"}, gates_passed=False, location="Dublin"); tracker.save(d)
    check("next: the gate where had failed and the place is corrected -> gates again, not fix-resume", step() == "gates")
    d = tracker.load(); d["ex"] = dict(keep["ex"]); tracker.save(d)
    code, out = run_aj("log", "ex", "gated")
    check("log: gated allowed with optional WARN gates", code == 0, out)
    gated("ex", gates={"humanise": "PASS", "ats_hound": "PASS", "audit": "SKIP"}, gates_passed=True)
    check("next: gates passed -> apply", step() == "apply")
    run_aj("set", "ex", "letter_needed=true")
    check("next: form has a letter field -> letter", step() == "letter")
    run_aj("set", "ex", f"letter={letter}")
    check("next: another letter than the one the gates have seen -> gates", step() == "gates")
    gated("ex", gates_passed=True, gated_at=later)
    check("next: letter built -> apply", step() == "apply")
    for field, value in (("link", "https://jobs.lever.co/another/11111111-2222-3333-4444-555555555555"), ("resume", old_md)):
        keep = dict(tracker.load()["ex"])
        run_aj("set", "ex", f"{field}={value}")
        check(f"next: another {field} -> the gates again", step() == "gates" and not tracker.load()["ex"].get("gates_passed"))
        d = tracker.load(); d["ex"] = keep; tracker.save(d)
    write("Example.docx", "another text")
    os.utime(docx, (future.timestamp(),) * 2)  # so only its content tells it apart
    check("next: the resume was changed after the gates -> gates", step() == "gates")
    write("Example.docx", "docx")
    os.utime(docx, (future.timestamp(),) * 2)
    for field in ("gates_passed=true", "gated_at=2026-12-20", "ats_score=99", "open_check=open", "open_checked=2026-12-20", "approved={}", 'sending={"at": "x"}'):
        code, out = run_aj("set", "ex", field)
        check(f"set: {field.split('=')[0]} is refused, a check that did not run must not look as if it had", code == 1, out)
    os.utime(md, ((future + dt.timedelta(minutes=10)).timestamp(),) * 2)
    check("next: resume md edited after the gate run -> build again", step() == "build")
    os.utime(md, (future.timestamp(),) * 2)
    d = tracker.load(); d["ex"]["open_checked"] = "2026-12-10"; tracker.save(d)
    check("next: open-check older than 3 days is redone before applying", step() == "open-check")
    run_aj("log", "ex", "open")
    code, out = run_aj("log", "ex", "applied")
    check("log: applied after gates", code == 0 and tracker.load()["ex"]["status"] == "applied", out)
    check("log: applied follow_up = today + 7", tracker.load()["ex"]["follow_up"] == "2026-12-27")
    code, out = run_aj("next")
    check("next: nothing to do right after applying", out.get("next") is None, out)
    os.environ["APPLYJET_TODAY"] = "2026-12-28"
    check("next: follow-up due after 7 days", step() == "followup")
    run_aj("log", "ex", "followup")
    check("next: follow-up recorded -> nothing to do", step() is None)
    d = tracker.load(); d["ex"].pop("followed_up"); tracker.save(d)
    os.environ["APPLYJET_TODAY"] = "2027-01-20"
    check("next: follow-up more than 14 days late is left alone", step() is None)
    os.environ["APPLYJET_TODAY"] = TODAY
    # ranking: a job ready to apply comes before a new one
    d = tracker.load()
    d["new"] = {"company": "Zed", "role": "SDR", "status": "shortlisted", "priority": "high"}
    d["ready"] = dict(d["ex"], status="tailored", company="Ready", role="AE"); d["ready"].pop("followed_up", None)
    d["ready"]["open_checked"] = TODAY
    d["closed"] = {"company": "Gone", "role": "AE", "status": "closed"}
    tracker.save(d)
    code, out = run_aj("next", "--all")
    order = [j["id"] for j in out["jobs"]]
    check("next --all: apply step ranks before open-check", order[:2] == ["ready", "new"], order)
    check("next --all: closed jobs are not listed", "closed" not in order, order)
    check("next --all: stage counts present", out["counts"].get("done") == 1, out["counts"])
    # handoff: a model with no browser marks a ready job for the human; next moves on and lists it
    code, out = run_aj("set", "ready", "handoff=READY_TO_SUBMIT: no browser in this session")
    code, out = run_aj("next", "--all")
    order = [j["id"] for j in out["jobs"]]
    check("handoff: next skips a job handed to the human", "ready" not in order and order[:1] == ["new"], order)
    check("handoff: next lists it under handoffs", [h["id"] for h in out.get("handoffs") or []] == ["ready"], out.get("handoffs"))
    code, out = run_aj("log", "ready", "applied")
    check("handoff: logging applied clears it", code == 0 and "handoff" not in tracker.load()["ready"], out)
    code, out = run_aj("next", "--all")
    check("handoff: none left after applying", not out.get("handoffs"), out.get("handoffs"))


# -------------------------------------------------------------- find_jobs --
def test_find_import():
    tracker.save({"t": {"company": "ExampleSaaS", "role": "Sales Development Representative", "status": "applied"}})
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "find_jobs.py"), "--offline", "--import",
                        os.path.join(FIX, "import_rows.json"), "--json"], capture_output=True, text=True, encoding="utf-8", env=env, cwd=ROOT)
    try:
        out = json.loads(r.stdout)
    except ValueError:
        check("find --import: JSON output", False, (r.stdout + r.stderr)[-300:]); return
    jobs = {j["company"]: j for j in out["jobs"]}
    check("find --import: non-Ireland job dropped", "FarAway Inc" not in jobs, list(jobs))
    check("find --import: row without URL skipped", "No Url Ltd" not in jobs, list(jobs))
    check("find --import: senior title flagged", "senior title" in jobs.get("BigCo", {}).get("flags", []), jobs.get("BigCo"))
    check("find --import: tracked job flagged", any(f.startswith("tracked as") for f in jobs.get("ExampleSaaS", {}).get("flags", [])), jobs.get("ExampleSaaS"))
    check("find --import: candidates.json written to APPLYJET_JOBS", os.path.exists(os.path.join(TMP, "jobs", "candidates.json")))


# ---------------------------------------------------------- pick_projects --
def test_projects():
    for name in ("jd_Lanternworks.txt", "jd_Pinefield.txt"):
        a = PP.analyse(os.path.join(PERSON, "papers", name))
        chosen = [c["id"] for c in a["chosen"]]
        tiers = {r["id"]: r["tier"] for r in a["ranked"]}
        check(f"pick_projects {name}: 1-3 projects chosen", 1 <= len(chosen) <= 3, chosen)
        check(f"pick_projects {name}: no Irrelevant project chosen", all(tiers[c] != "Irrelevant" for c in chosen), tiers)
        check(f"pick_projects {name}: sales family", a["family"] == "S", a["family"])
    a = PP.analyse(os.path.join(PERSON, "papers", "jd_Lanternworks.txt"))
    check("pick_projects Lanternworks: the HubSpot project (P1) is Direct", {r["id"]: r["tier"] for r in a["ranked"]}["P1"] == "Direct")
    good = write("good.md", "## Selected Projects\n\n- **CRM Follow-up Reminders (personal build, 2025):** x\n"
                            "- **Call Dashboard (personal build, 2023):** y\n\n## Education\n")
    bad = write("bad.md", "## Selected Projects\n\n- **Dublin Event Finder (personal build, 2024):** x\n\n## Education\n")
    flags, _ = PP.check_quiet(a, good)
    check("pick_projects --check: relevant projects clean", not flags, flags)
    flags, _ = PP.check_quiet(a, bad)
    check("pick_projects --check: Irrelevant project flagged", any("Irrelevant" in f for f in flags), flags)
    code, out = run_aj("projects", os.path.join(PERSON, "papers", "jd_Lanternworks.txt"))
    check("applyjet projects --json: chosen list", isinstance(out, dict) and out.get("chosen"), str(out)[:200])


# ------------------------------------------------------------- small bits --
def test_small():
    letter = ("Alex Example\nDublin | alex@example.com | +353 1 555 0100\n\nDear Hiring Team,\n\n" + "word " * 230 +
              "\n\nBest regards,\nAlex Example\n")
    check("letter: body word count skips header, greeting, sign-off", applyjet.letter_words(letter) == 230, applyjet.letter_words(letter))
    t = jd_fetch.tidy("Account Executive\nAccept all cookies\n\n\n\nWhat you'll bring\n- Salesforce", "https://x.example/job/1")
    check("jd_fetch: tidy drops cookie lines and adds the Apply URL", "cookies" not in t and "Apply: https://x.example/job/1" in t, t)
    code, out = run_aj("doctor")
    check("doctor --json: checks and model_must_supply listed", isinstance(out, dict) and out.get("checks") and out.get("model_must_supply"), str(out)[:200])
    code, out = run_aj("log", "nope", "applied")
    check("log: unknown doc id fails cleanly", code == 1)


def test_audit_and_migrate():
    import resume_audit as RA
    import importlib.util
    check("audit: title from a 'Company - Role' JD line", RA.title_from_jd("XYZ Bakery - Office Manager\nx") == "Office Manager",
          RA.title_from_jd("XYZ Bakery - Office Manager"))
    check("audit: title from 'Role at Company'", RA.title_from_jd("Account Executive at Acme\n") == "Account Executive")
    check("audit: summary rule is 35-50 words (prompt section 10)", (RA.SUMMARY_MIN_WORDS, RA.SUMMARY_MAX_WORDS) == (35, 50))
    md = os.path.join(TMP, "audit_t.md")
    summ = " ".join(["Front desk professional with 8+ years helping 30+ guests."] * 4)  # 36 words
    open(md, "w", encoding="utf-8").write("## Professional Summary\n\n" + summ + "\n\n## Key Skills\n\n- **Account Management:** renewals\n\n"
                                          "## Professional Experience\n\n**Senior Client Growth Executive**\nAcme | Dublin, Ireland | Jan 2020 – Present\n"
                                          "- Grew 50 accounts by 20% in one year through weekly reviews with each client team.\n")
    r = RA.audit(md, "Account Manager\nWe need account management and renewals.", "Account Manager")
    fx_ = " ".join(r["fixes"])
    check("audit: never asks for a headline or the title in the summary", "headline or first summary" not in fx_ and "first summary line" not in fx_, fx_[:200])
    check("audit: a 40-word summary is not flagged as too long", "Summary is" not in fx_, fx_[:200])
    spec = importlib.util.spec_from_file_location("cvf_audit", os.path.join(ROOT, ".claude", "skills", "cv-forge", "scripts", "resume_audit.py"))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    check("CV Forge audit copy is a wrapper around tools/resume_audit.py", mod.audit.__code__.co_filename.replace("\\", "/").endswith("tools/resume_audit.py"),
          mod.audit.__code__.co_filename)
    import profile as P
    check("profile: never-use employer names come from employer_naming", isinstance(P.never_names(), list))
    old_env = os.environ.get("APPLYJET_PROFILE")
    os.environ["APPLYJET_PROFILE"] = os.path.join(TMP, "no_such_profile")
    try:
        P.require(); refused = False
    except P.ProfileError:
        refused = True
    finally:
        if old_env is None:
            os.environ.pop("APPLYJET_PROFILE", None)
        else:
            os.environ["APPLYJET_PROFILE"] = old_env
    check("profile: require() refuses a missing profile (builders never fall back to built-in details)", refused)


# ------------------------------------------------------------- profile bits --
def test_profile_codes():
    import profile as P
    check("profile: company code XYZ Bakery -> XYZ", P.company_code("XYZ Bakery") == "XYZ", P.company_code("XYZ Bakery"))
    check("profile: company code XYZBakery -> XYZ, NutTV -> NTV",
          P.company_code("XYZBakery") == "XYZ" and P.company_code("NutTV") == "NTV",
          (P.company_code("XYZBakery"), P.company_code("NutTV")))
    check("profile: company code drops Ltd", P.company_code("Northgate Ltd") == "NOR", P.company_code("Northgate Ltd"))
    check("profile: company code ignores the bracket part", P.company_code("Brightwater Software (Hotel Desk)") == "BS")
    check("profile: md name from the company", P.md_name("XYZ Bakery") == "XYZBakery_v8" and P.md_name("Northgate Ltd") == "Northgate_v8"
          and P.md_name("Brightwater Software (Hotel Desk)") == "BrightwaterSoftware_v8", P.md_name("XYZ Bakery"))
    d = os.path.join(TMP, "profile_noauthor")
    os.makedirs(d, exist_ok=True)
    json.dump({"name": "Alex Example", "contact": ["Dublin"], "file_prefix": "Alex-Example", "schedule": {"mode": "bogus"}},
              open(os.path.join(d, "candidate.json"), "w", encoding="utf-8"))
    for f in ("facts.md", "projects_certs.md"):
        open(os.path.join(d, f), "w", encoding="utf-8").write("# x\n")
    old = os.environ.get("APPLYJET_PROFILE")
    os.environ["APPLYJET_PROFILE"] = d
    try:
        probs = P.check()
        appr_none = P.submit_approved()[0]
        os.environ["APPLYJET_PROFILE"] = os.path.join(ROOT, "profile.template")
        appr_tpl = P.submit_approved()[0]
        full = os.path.join(TMP, "filled")
        os.makedirs(full)
        for f in ("candidate.json", "facts.md", "projects_certs.md"):
            text = open(os.path.join(P.ROOT, "profile.template", f), encoding="utf-8").read()
            for x in P.placeholders(f, text):
                text = text.replace(x, "Alex Example")
            open(os.path.join(full, f), "w", encoding="utf-8").write(text)
        os.environ["APPLYJET_PROFILE"] = full
        filled = P.check()
    finally:
        if old is None:
            os.environ.pop("APPLYJET_PROFILE", None)
        else:
            os.environ["APPLYJET_PROFILE"] = old
    check("profile: no submit approval without a recorded one (none, or template placeholders)", not appr_none and not appr_tpl,
          (appr_none, appr_tpl))
    check("profile --check: OK for a filled template, its notes (_about ...) are not places to fill in", filled == [], filled)
    check("profile --check: a missing author is reported", any("does not set author" in p for p in probs), probs)
    check("profile --check: a bad schedule block is reported", any("schedule: mode 'bogus'" in p for p in probs), probs)
    check("profile: schedule problems for bad days and slots", P.schedule_problems({"days": ["xyz"]})
          and P.schedule_problems({"slots": [{"start": "25:00", "end": "10:00"}]}) and not P.schedule_problems(P.SCHEDULE_DEFAULT))
    check("tracker: is_v8 only for *_v8.md", tracker.is_v8("resumes_md/XYZBakery_v8.md") and not tracker.is_v8("resumes_md/Barnfield.md"))


def test_designations():
    import resume_audit as RA
    pairs = [("Account Manager", "Brightwater Software"), ("Marketing Intern", "Larkfield Systems")]
    _, flags, _ = RA.check_designations(["Senior Account Manager (Hotel Desk) | Brightwater Software, Dublin | Jan 2020 - Present"], pairs)
    txt = " ".join(flags)
    check("audit: old one-line heading flagged", "Old-format heading" in txt, flags)
    check("audit: brackets in a heading flagged", "has brackets" in txt, flags)
    check("audit: added seniority flagged (bracket part ignored)", "adds 'senior'" in txt, flags)
    m, flags, _ = RA.check_designations(["**Account Manager**", "Brightwater Software | Dublin, Ireland | Jan 2020 - Present", "- did x"], pairs)
    check("audit: a plain v8 heading is clean", m == 1 and not flags, flags)
    _, flags, _ = RA.check_designations(["Marketing Executive", "Larkfield Systems | Dublin, Ireland | Jun 2025 - Sep 2025"], pairs)
    check("audit: a dropped 'Intern' is flagged", any("drops 'Intern'" in f for f in flags), flags)
    _, flags, _ = RA.check_designations(["Senior Account Manager", "Brightwater Software | Dublin | 2020 - Present"], pairs)
    check("audit: v8 heading with added 'Senior' flagged", any("adds 'senior'" in f for f in flags), flags)


# ------------------------------------------------------------------- gates --
def test_gates_rules():
    import csv
    flags = {"v": []}

    def fake_tool(name, *a, **k):
        if name == "humanize_check.py":
            return 0, "clean", ""
        if name == "keyword_score.py":
            return 0, "score 96% (24/25)", ""
        if name == "pick_projects.py":
            return 0, "PROJECT CHECK: clean", ""
        if name == "ats_hound.py":
            return 0, json.dumps(dict(overall=88, technical=dict(pct=90, got=9, total=10), abilities=dict(pct=100, got=3, total=3),
                                      other=dict(pct=80, got=4, total=5), title=dict(in_cv=True))), ""
        if name == "pagecount.py":
            return 0, "2 page(s)", ""
        if name == "resume_audit.py":
            return 0, json.dumps(dict(red_flags=flags["v"], score=90)), ""
        return 1, "", "not faked"
    saved = (applyjet.tool, applyjet.soffice, applyjet.word_ok, applyjet.gate_clean)
    applyjet.tool, applyjet.soffice, applyjet.word_ok = fake_tool, (lambda: None), (lambda: False)
    applyjet.gate_clean = lambda dx, name: ("PASS", "clean", "PASS", "author ok")
    md = write("Gate_v8.md", "## Professional Summary\nx\n")
    jd = write("jd_Gate.txt", "Account Manager\nWe need account management.")
    dx = write("Gate.docx", "docx")
    scores = os.environ["APPLYJET_SCORES"]
    if os.path.exists(scores):
        os.remove(scores)
    tracker.save({"g1": {"company": "GateCo", "role": "Account Manager", "status": "shortlisted"}})
    try:
        flags["v"] = ["Heading 'Senior Account Manager' adds 'senior', which the official title 'Account Manager' does not have."]
        code, out = run_aj("gates", md, jd, dx, "--id", "g1")
        g = {r["gate"]: r for r in out["gates"]}
        check("gates --id: no keywords recorded is a required FAIL", g["keywords"]["status"] == "FAIL" and g["keywords"]["required"], g.get("keywords"))
        check("gates: an audit red flag is a required FAIL", g["red_flags"]["status"] == "FAIL" and g["red_flags"]["required"], g.get("red_flags"))
        check("gates: audit score row stays optional", not g["audit"]["required"], g.get("audit"))
        check("gates: overall FAIL, exit 1", code == 1 and out["ok"] is False)
        check("gates: FAIL approves nothing", tracker.load()["g1"]["status"] == "shortlisted" and "approved" not in tracker.load()["g1"])
        rows = list(csv.reader(open(scores, encoding="utf-8")))
        check("gates --id: scores.csv gets the header and one 9-column row", rows[0] == applyjet.SCORES_HEADER and len(rows) == 2
              and len(rows[1]) == 9, rows)
        check("scores.csv row: job, score, parts with counts, date, GATES result",
              rows[1][0] == "GateCo - Account Manager" and rows[1][1] == "88%" and rows[1][2] == "90% (9/10)" and rows[1][5] == "100%"
              and rows[1][6] == TODAY and rows[1][8].endswith("GATES FAIL"), rows[1])
        run_aj("set", "g1", "keywords=account management,renewals")
        flags["v"] = ["None of the official job titles appear in the resume."]
        code, out = run_aj("gates", md, jd, dx, "--id", "g1")
        g = {r["gate"]: r for r in out["gates"]}
        check("gates: keywords recorded -> keyword gate scored", g["keywords"]["status"] == "PASS", g.get("keywords"))
        check("gates: the old official-title flag is ignored (v8 designations)", g["red_flags"]["status"] == "PASS", g.get("red_flags"))
        applyjet.soffice = lambda: "soffice"  # now the pages can be counted, and every required gate passes
        code, out = run_aj("gates", md, jd, dx, "--id", "g1")
        x = tracker.load()["g1"]
        check("gates: PASS makes the job tailored and stores what was approved", code == 0 and x["status"] == "tailored" and x["gates_passed"]
              and x["approved"] == tracker.fingerprint(x) and len(x["approved"]["resume"]) == 64, (out, x))
        run_aj("log", "g1", "gated")
        check("log gated: a job that is on its way is not approved again", tracker.load()["g1"]["approved"] == x["approved"], tracker.load()["g1"])
        for place, want in (("London, UK", "FAIL"), ("Remote, US only", "FAIL"), ("Dublin, Ireland", "PASS")):
            d = tracker.load(); d["g1"].update(location=place, status="shortlisted"); tracker.save(d)
            code, out = run_aj("gates", md, jd, dx, "--id", "g1")
            g = {r["gate"]: r for r in out["gates"]}
            check(f"gates: where is {want} for {place}, and required", g["where"]["status"] == want and g["where"]["required"] and (code == 0) == (want == "PASS")
                  and bool(tracker.load()["g1"].get("gates_passed")) == (want == "PASS"), (code, g["where"]))
        applyjet.soffice = lambda: None
        code, out = run_aj("gates", md, jd, dx)
        g = {r["gate"]: r for r in out["gates"]}
        check("gates without --id: the place is not known, SKIP and not required", g["where"]["status"] == "SKIP" and not g["where"]["required"], g["where"])
        check("gates without --id and --keywords: keyword row SKIP, not required", g["keywords"]["status"] == "SKIP"
              and not g["keywords"]["required"], g.get("keywords"))
    finally:
        applyjet.tool, applyjet.soffice, applyjet.word_ok, applyjet.gate_clean = saved
    # the posting fills in a place that is not known yet, and what is noted for showing is worked out again
    ad = write("ad.txt", "Account Executive\nLocation: Hybrid, Berlin, Germany\n" + "You sell software to companies in the region and work with the team. " * 12)
    d = tracker.load(); d["g2"] = {"company": "PlaceCo", "role": "Account Executive", "status": "shortlisted"}; d["g3"] = {**d["g2"], "company": "PlaceCo B", "location": "Cork"}; tracker.save(d)
    for k, place in (("g2", "Hybrid, Berlin, Germany"), ("g3", "Cork")):
        code, out = run_aj("jd", "--from-file", ad, "--id", k)
        x = tracker.load()[k]
        check(f"jd --id: the place comes from the posting only when there is none ({k})", code == 0 and x.get("location") == place, (out, x))
    x = tracker.load()["g2"]
    check("jd --id: way of working and marks are noted", x.get("way") == "hybrid" and any("Berlin" in m for m in x.get("marks") or []), x)
    code, out = run_aj("set", "g2", "location=Dublin, Ireland")
    check("set: another place, and the marks follow", not any("Berlin" in m for m in tracker.load()["g2"].get("marks") or []), tracker.load()["g2"])


# ---------------------------------------------------------------- schedule --
def test_schedule():
    import run_schedule as RS
    import profile as P
    z = RS.tz("Europe/Dublin")
    at = lambda day, h, m=0: dt.datetime(2026, 12, day, h, m, tzinfo=z)  # noqa: E731  (21 Dec 2026 is a Monday)
    base = dict(P.SCHEDULE_DEFAULT, days=["mon", "tue", "wed", "thu", "fri"], slots=[{"start": "09:00", "end": "17:00"}],
                daily_target=2, weekly_target=None, max_per_run=3, mode="prepare")
    r = RS.decide({}, base, at(21, 10))
    check("schedule: inside a slot on a run day -> run", r["should_run_now"] and r["left_today"] == 2 and r["run_limit"] == 2, r)
    r = RS.decide({}, base, at(21, 17))
    check("schedule: slot end is exclusive -> stop, next slot tomorrow 09:00", not r["should_run_now"] and "outside the run slots" in r["reason"]
          and r["next_slot"] == "Tue 2026-12-22 09:00", r)
    r = RS.decide({}, base, at(20, 10))
    check("schedule: Sunday not a run day -> next slot Monday", not r["should_run_now"] and "not a run day" in r["reason"]
          and r["next_slot"] == "Mon 2026-12-21 09:00", r)
    r = RS.decide({}, dict(base, enabled=False), at(21, 10))
    check("schedule: disabled -> stop", not r["should_run_now"] and "disabled" in r["reason"], r)
    r = RS.decide({}, dict(base, pause_until="2026-12-21"), at(21, 10))
    plan = lambda hour, now, last, zone: RS.cloud_plan({"daily_hour_utc": hour, "last_full_run": last},  # noqa: E731
                                                       now=dt.datetime.fromisoformat(now + "+00:00").astimezone(RS.tz(zone)))["do"]
    got = [plan(9, "2026-12-24T09:00", "2026-12-23", "Europe/Dublin"), plan(9, "2026-12-24T10:00", "2026-12-24", "Europe/Dublin"),
           plan(0, "2026-12-25T00:00", "2026-12-24", "Asia/Manila"), plan(0, "2026-12-24T17:00", "2026-12-24", "Asia/Manila"),
           plan(16, "2026-12-24T16:00", "2026-12-23", "America/Los_Angeles"), plan(16, "2026-12-25T03:00", "2026-12-24", "America/Los_Angeles")]
    check("cloud plan: one daily run a day, also when the local day is another one", got == ["full", "requests"] * 3, got)
    check("schedule: paused through the end of the pause date", not r["should_run_now"] and "paused" in r["reason"]
          and r["next_slot"] == "Tue 2026-12-22 09:00", r)
    r = RS.decide({}, dict(base, pause_until="2026-12-20"), at(21, 10))
    check("schedule: a past pause date no longer blocks", r["should_run_now"], r)
    d = {f"a{i}": {"company": f"C{i}", "role": "AE", "status": "applied", "date": "2026-12-21"} for i in range(2)}
    r = RS.decide(d, base, at(21, 10))
    check("schedule: daily target reached -> stop", not r["should_run_now"] and "daily target reached" in r["reason"] and r["left_today"] == 0, r)
    r = RS.decide(d, dict(base, daily_target=5, weekly_target=2), at(21, 10))
    check("schedule: weekly target reached -> stop", not r["should_run_now"] and "weekly target" in r["reason"], r)
    RS.start_run(at(21, 9, 30))
    try:
        d1 = {"a": {"company": "C", "role": "AE", "status": "applied", "date": "2026-12-21", "applied_at": at(21, 9, 45).isoformat()}}
        r = RS.decide(d1, dict(base, daily_target=5, max_per_run=1), at(21, 10))
        check("schedule: max_per_run counts submissions since --start-run", not r["should_run_now"] and "run limit" in r["reason"], r)
        r = RS.decide(d1, dict(base, daily_target=5, max_per_run=1), at(22, 10))
        check("schedule: a run marker older than 12 hours is ignored", r["should_run_now"] and r["applied_this_run"] == 0, r)
    finally:
        os.remove(os.path.join(os.path.dirname(SCHEDULE), "run_state.json"))
    with open(os.path.join(os.path.dirname(SCHEDULE), "run_state.json"), "w", encoding="utf-8") as f:
        json.dump({"started": at(21, 9, 30).isoformat()}, f)
    r = RS.counts({"a": {"status": "applied", "date": "2026-12-21", "applied_at": "2026-12-21T09:45:00Z"}}, None, at(21, 10))
    check("schedule: a time that ends in Z counts for the run", r["applied_this_run"] == 1, r)
    os.remove(os.path.join(os.path.dirname(SCHEDULE), "run_state.json"))
    hours = [RS.daily_hour(c) for c in ({}, {"daily_hour_utc": None}, {"daily_hour_utc": -1}, {"daily_hour_utc": 9}, {"daily_hour_utc": 77})]
    check("schedule: no hour is set -> 7 as on the page, -1 -> no daily run", hours == [7, 7, None, 9, None], hours)
    check("schedule: a slot past midnight wraps", RS.in_slot(at(21, 23, 30), [{"start": "22:00", "end": "02:00"}])[0]
          and RS.in_slot(at(21, 1), [{"start": "22:00", "end": "02:00"}])[0] and not RS.in_slot(at(21, 3), [{"start": "22:00", "end": "02:00"}])[0])
    locs = ["Dublin", "Remote (Ireland)", "Hybrid"]
    cases = [("Dublin 2, Ireland", True, True), ("Remote - Ireland", True, False), ("Hybrid, Cork", False, False),
             ("Hybrid - Dublin", True, True), ("London", False, False), ("Remote", True, False), ("", True, True),
             ("Cork, Ireland", False, False), ("Remote, UK", False, False)]
    bad = [(loc, RS.location_ok(loc, locs, True), RS.location_ok(loc, locs, False)) for loc, a, b in cases
           if (RS.location_ok(loc, locs, True), RS.location_ok(loc, locs, False)) != (a, b)]
    check("schedule: location filter (Dublin, Remote (Ireland), Hybrid; remote_ok on and off)", not bad, bad)
    check("schedule: no locations = any location", RS.location_ok("London", [], True))
    fams = ["SDR / BDR", "Account Manager"]
    check("schedule: job family filter with abbreviations", RS.family_ok("Sales Development Representative", fams)
          and RS.family_ok("BDR (French speaker)", fams) and RS.family_ok("Corporate Account Manager", fams)
          and not RS.family_ok("Software Engineer", fams) and RS.family_ok("Anything", []))
    ok, why = RS.job_ok({"role": "Account Manager", "location": "Dublin", "fit": 60}, dict(base, min_fit=70))
    check("schedule: min_fit filter", not ok and "below min_fit" in why, why)

    # CLI: --from-json saves the dashboard export, next/apply/log follow it
    keep = open(SCHEDULE, encoding="utf-8").read()
    try:
        bad_doc = write("sched_bad.json", json.dumps({"mode": "bogus"}))
        code, out = run_aj("schedule", "--from-json", bad_doc)
        check("schedule --from-json: a bad doc is refused", code == 1 and "bogus" in json.dumps(out), out)
        doc = write("sched_doc.json", json.dumps({"schedule": {"enabled": True, "timezone": "Europe/Dublin", "days": ["Sun", "Mon"],
                    "slots": [{"start": "09:00", "end": "17:00"}], "daily_target": "4", "max_per_run": 2, "mode": "prepare",
                    "locations": ["Dublin", "Remote (Ireland)", "Hybrid"], "job_families": [], "remote_ok": True, "min_fit": 0,
                    "pause_until": "", "updated": "2026-12-20T09:00:00Z", "_note": "dropped"}}))
        code, out = run_aj("schedule", "--from-json", doc, "--now", "2026-12-20T10:00")
        saved = json.load(open(SCHEDULE, encoding="utf-8"))
        check("schedule --from-json: saved and normalised", code == 0 and saved["days"] == ["sun", "mon"] and saved["daily_target"] == 4
              and "_note" not in saved and saved["pause_until"] is None, saved)
        lines = write("sched_text.json", '{"collection": "settings", "count": 2}\n{"id": "schedule", "data": ' + json.dumps(json.load(open(doc, encoding="utf-8"))["schedule"])
                      + '}\n{"id": "prefs", "data": {}}\n')
        os.remove(SCHEDULE)
        code2, out2 = run_aj("schedule", "--from-json", lines, "--now", "2026-12-20T10:00")
        check("schedule --from-json: also the text that Claude's database tools save", code2 == 0 and json.load(open(SCHEDULE, encoding="utf-8"))["daily_target"] == 4, out2)
        other = write("sched_other.json", json.dumps({"app": "ApplyJet", "kind": "client", "client": {"id": "nora"}, "data": {"settings": {"schedule": {"mode": "auto_submit"}}}}))
        code2, out2 = run_aj("schedule", "--from-json", other)
        check("schedule --from-json: the schedule of a client never becomes the owner's", code2 == 1 and "nora" in json.dumps(out2)
              and json.load(open(SCHEDULE, encoding="utf-8"))["mode"] == "prepare", out2)
        check("schedule: should_run_now and left today shown", out.get("should_run_now") is True and out.get("left_today") == 4, out)
        os.environ["APPLYJET_NOW"] = "2026-12-20T20:00"
        code, out = run_aj("schedule")
        check("schedule: outside the slot -> no, with the next slot", out.get("should_run_now") is False and out.get("next_slot") == "Mon 2026-12-21 09:00", out)
        jd = write("jd_Sched.txt", posting("Lanternworks"))
        md = write("Sched_v8.md", "## Professional Summary\nx\n")
        docx = write("Sched.docx", "docx")
        later = dt.datetime.now() + dt.timedelta(minutes=5)
        os.utime(docx, (later.timestamp(),) * 2)
        ready = {"company": "ReadyCo", "role": "Account Executive", "status": "tailored", "location": "Dublin, Ireland",
                 "open_check": "open", "open_checked": TODAY, "jd_file": jd, "eval_score": 4.4, "keywords": "a,b",
                 "resume_md": md, "resume": docx, "gates": {"humanise": "PASS"}, "gates_passed": True,
                 "gated_at": (later + dt.timedelta(minutes=1)).replace(microsecond=0).isoformat(),
                 "link": "https://jobs.lever.co/x/11111111-2222-3333-4444-555555555555"}
        ready["approved"] = tracker.fingerprint(ready)
        tracker.save({"r": ready, "far": {"company": "FarCo", "role": "SDR", "status": "shortlisted", "location": "London, UK"}})
        # the prepare-mode checks below must never reach a real submit: pin the schedule file directly
        json.dump(dict(json.load(open(doc, encoding="utf-8"))["schedule"], daily_target=4, mode="prepare"),
                  open(SCHEDULE, "w", encoding="utf-8"))
        code, out = run_aj("next")
        check("next: stopped by the schedule outside the slots", code == 0 and out.get("stopped") and "outside" in out.get("reason", ""), out)
        os.environ["APPLYJET_NOW"] = "2026-12-20T10:00"
        code, out = run_aj("next", "--all")
        steps = {j["id"]: j["step"] for j in out.get("jobs") or []}
        check("next: prepare mode -> ready_to_submit, never apply", steps.get("r") == "ready_to_submit", steps)
        check("next: a job outside the schedule locations is filtered", "far" not in steps
              and [f["id"] for f in out.get("filtered") or []] == ["far"], out.get("filtered"))
        code, out = run_aj("next", "--ignore-schedule")
        check("next --ignore-schedule: still nothing is submitted in prepare mode", (out.get("next") or {}).get("step") == "ready_to_submit", out)
        code, out = run_aj("set", "r", "priority=normal")
        check("set, log: in prepare mode the next step is not apply --submit", out.get("next_step") == "ready_to_submit" and "--submit" not in out.get("hint", ""), out)
        check("set: the priority normal is kept as empty", not tracker.load()["r"].get("priority"))
        if json.load(open(SCHEDULE, encoding="utf-8")).get("mode") == "prepare":
            code, _ = run_aj("apply", "r", "--submit")
            check("apply --submit refused in prepare mode (exit 7)", code == 7)
        else:
            check("apply --submit test needs prepare mode in the test schedule", False)
        code, out = run_aj("log", "r", "applied")
        check("log applied refused in prepare mode", code == 1 and "prepare mode" in json.dumps(out), out)
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "tracker.py"), "log", "r", "applied"], capture_output=True, text=True,
                           encoding="utf-8", env=dict(os.environ, PYTHONIOENCODING="utf-8"), cwd=ROOT)
        check("tracker.py log applied is refused in prepare mode too", r.returncode == 1 and tracker.load()["r"]["status"] == "tailored", r.stdout + r.stderr)
        code, out = run_aj("log", "r", "applied", "--self")
        check("log applied --self allowed in prepare mode (the candidate submitted)", code == 0, out)
        check("log applied: applied_at recorded", bool(tracker.load()["r"].get("applied_at")))
        code, out = run_aj("next", "--ignore-schedule")
        check("next --ignore-schedule skips the schedule", code == 0 and not out.get("stopped"), out)
    finally:
        os.environ.pop("APPLYJET_NOW", None)
        open(SCHEDULE, "w", encoding="utf-8").write(keep)


# ------------------------------------------------------------------ export --
def test_export():
    import csv
    import export_crm as EX
    t = dt.date(2026, 12, 20)  # a Sunday
    D = dt.date
    exp = {"today": (t, t), "yesterday": (D(2026, 12, 19),) * 2, "this_week": (D(2026, 12, 14), t),
           "last_week": (D(2026, 12, 7), D(2026, 12, 13)), "this_month": (D(2026, 12, 1), D(2026, 12, 31)),
           "last_month": (D(2026, 11, 1), D(2026, 11, 30))}
    bad = {p: EX.period_range(p, t) for p in exp if EX.period_range(p, t) != exp[p]}
    check("export: period ranges (weeks start Monday)", not bad, bad)
    check("export: custom range", EX.period_range("custom", t, "2026-11-03", "2026-11-09") == (D(2026, 11, 3), D(2026, 11, 9)))
    try:
        EX.period_range("custom", t); refused = False
    except ValueError:
        refused = True
    check("export: custom without --from/--to refused", refused)
    check("export: --auto = daily, + weekly on Monday, + monthly on the 1st",
          EX.auto_periods(t) == ["today"] and EX.auto_periods(D(2026, 12, 21)) == ["today", "last_week"]
          and EX.auto_periods(D(2027, 2, 1)) == ["today", "last_week", "last_month"] and EX.auto_periods(D(2027, 1, 1)) == ["today", "last_month"])
    d = {"a": {"company": "Acme", "role": "AE", "status": "interview", "date": "2026-12-15", "location": "Berlin, Germany", "way": "hybrid", "email_date": "2026-12-18",
               "email_tone": "positive", "email_summary": "Interview invite", "contact_name": "Pat Example", "contact_email": "pat@example.com"},
         "b": {"company": "Beta", "role": "SDR", "status": "applied", "date": "2026-12-16", "follow_up": "2026-12-23"},
         "c": {"company": "Ceta", "role": "AM", "status": "rejected", "date": "2026-11-20"},
         "s": {"company": "Shortco", "role": "AE", "status": "shortlisted"}}
    out_dir = os.path.join(TMP, "reports_t")
    r = EX.export("this_month", "csv", None, out_dir=out_dir, d=d)
    check("export csv: one file per dataset, named ApplyJet_<dataset>_<period>_<date>.csv",
          len(r["files"]) == 6 and all(os.path.basename(p) == f"ApplyJet_{n}_this_month_{TODAY}.csv" for p, n in zip(r["files"], EX.DATASETS)),
          [os.path.basename(p) for p in r["files"]])
    first, total = ([*csv.DictReader(open(r["files"][i], encoding="utf-8-sig"))] for i in (0, -1))
    check("export: country and way of working of each job, and how many of each", {x["id"]: (x["country"], x["way_of_working"]) for x in first} == {"a": ("Germany", "Hybrid"), "b": ("", "")}
          and (total[0]["by_country"], total[0]["by_way_of_working"]) == ("Germany 1, Not stated 1", "Hybrid 1, Not stated 1"), (first, total))
    raw = open(r["files"][0], "rb").read()
    check("export csv: UTF-8 with BOM", raw.startswith(b"\xef\xbb\xbf"))
    rows = list(csv.reader(open(r["files"][0], encoding="utf-8-sig")))
    check("export csv: fixed column order", rows[0] == EX.COLUMNS["applications"], rows[0][:5])
    apps = {x[0]: dict(zip(rows[0], x)) for x in rows[1:]}
    check("export csv: applications in the period only", set(apps) == {"a", "b"}, sorted(apps))
    check("export csv: ISO and human dates", apps["a"]["applied_date"] == "2026-12-15" and apps["a"]["applied_date_human"] == "Tue 15 Dec 2026",
          apps.get("a"))
    summ = dict(zip(*list(csv.reader(open(r["files"][5], encoding="utf-8-sig")))))
    check("export summary: applied, interviews, replies", summ["applied"] == "2" and summ["interviews"] == "1" and summ["replies"] == "1", summ)
    check("export summary: response rate and days to reply", summ["response_rate_pct"] == "50.0" and summ["avg_days_to_reply"] == "3.0", summ)
    check("export summary: target hit rate fields present", summ["daily_target"] != "" and summ["days_counted"] != "", summ)
    r = EX.export("custom", "json", ["summary", "tasks"], "2026-12-01", "2026-12-31", out_dir=out_dir, d=d)
    j = json.load(open(r["files"][0], encoding="utf-8"))
    check("export json: one file with the chosen datasets", os.path.basename(r["files"][0]) == f"ApplyJet_all_custom_2026-12-01_2026-12-31_{TODAY}.json"
          and set(j["datasets"]) == {"summary", "tasks"} and j["columns"]["summary"] == EX.COLUMNS["summary"], r["files"])
    check("export tasks: follow-up due listed", any(x.get("id") == "b" for x in j["datasets"]["tasks"]), j["datasets"]["tasks"])
    try:
        import openpyxl
    except ImportError:
        openpyxl = None
    r = EX.export("last_month", "xlsx", None, out_dir=out_dir, d=d)
    if openpyxl:
        wb = openpyxl.load_workbook(r["files"][0])
        check("export xlsx: one workbook, a sheet per dataset", wb.sheetnames == EX.DATASETS, wb.sheetnames)
        check("export xlsx: last_month has the November application", wb["applications"].cell(2, 1).value == "c")
    else:
        check("export xlsx: skipped with a message when openpyxl is missing", not r["files"] and "openpyxl" in (r["skipped"] or ""), r)
    tracker.save(d)
    code, out = run_aj("export", "--period", "today", "--datasets", "summary", "--out", out_dir)
    check("applyjet export: CLI writes the summary", code == 0 and out.get("ok") and len(out["runs"][0]["files"]) == 1, out)
    code, out = run_aj("export", "--datasets", "nope", "--out", out_dir)
    check("applyjet export: unknown dataset refused", code == 1, out)
    check("export: reports/ is gitignored except .keep", "reports/*" in open(os.path.join(ROOT, ".gitignore"), encoding="utf-8").read()
          and os.path.exists(os.path.join(ROOT, "reports", ".keep")))


def test_project_pool_guard():
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    other = os.path.join(TMP, "profile_other")
    os.makedirs(other, exist_ok=True)
    json.dump({"name": "Alex Example"}, open(os.path.join(other, "candidate.json"), "w", encoding="utf-8"))
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "pick_projects.py"), os.path.join(PERSON, "papers", "jd_Lanternworks.txt")],
                       capture_output=True, text=True, encoding="utf-8", env=dict(env, APPLYJET_PROFILE=other), cwd=ROOT)
    check("pick_projects: another candidate never gets the sample pool (exit 3)", r.returncode == 3 and "NO PROJECT POOL" in r.stdout,
          (r.stdout + r.stderr)[-200:])
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "pick_projects.py"), os.path.join(PERSON, "papers", "jd_Lanternworks.txt")],
                       capture_output=True, text=True, encoding="utf-8", env=env, cwd=ROOT)
    check("pick_projects: the example profile works (exit 0)", r.returncode == 0, (r.stdout + r.stderr)[-200:])


# ---------------------------------------------------------- several programs --
SAVES = """import sys
sys.path.insert(0, sys.argv[1])
import applyjet, tracker
for n in range(15):
    assert applyjet.main(["set", f"{sys.argv[2]}{n}", "notes=done"]) == 0
"""


def test_same_time():
    """Three programs save results in one list at the same time, each its own jobs, while a fourth reads the file all the time."""
    tracker.save({f"{k}{n}": {"company": k, "role": "AE", "status": "shortlisted"} for k in "abc" for n in range(15)})
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    running = [subprocess.Popen([sys.executable, "-c", SAVES, os.path.join(ROOT, "tools"), k], env=env, cwd=ROOT,
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding="utf-8") for k in "abc"]
    while any(p.poll() is None for p in running):
        with contextlib.suppress(PermissionError), open(DATA, encoding="utf-8") as f:
            json.load(f)  # half a file would be an error here
    errors = [p.communicate()[1][-300:] for p in running]
    d = tracker.load()
    check("same time: every save arrives, none is refused", all(p.returncode == 0 for p in running)
          and len(d) == 45 and all(x.get("notes") == "done" for x in d.values()), ([k for k, x in d.items() if not x.get("notes")], errors))
    check("same time: no temporary or lock file stays", not [f for f in os.listdir(TMP) if f.startswith("applications.json.")], os.listdir(TMP))
    mine = tracker.load()
    other = tracker.load(); other["a1"]["location"] = "Cork"; other["new"] = {"company": "N", "role": "R", "status": "shortlisted"}; tracker.save(other)
    mine["b1"]["location"] = "Dublin"; tracker.save(mine)  # read before the other one has saved
    d = tracker.load()
    check("same time: save() keeps what somebody else saved since load()", d["a1"].get("location") == "Cork" and d["b1"].get("location") == "Dublin" and "new" in d, d)


def test_ats_hound():
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "ats_hound_test.py")], capture_output=True, text=True,
                       encoding="utf-8", cwd=ROOT, env=dict(os.environ, PYTHONIOENCODING="utf-8"))
    tail = (r.stdout + r.stderr).strip().splitlines()[-1:] or [""]
    check("ats_hound_test.py regression passes", r.returncode == 0, tail[0])


def test_clock():
    """The time zone of the plan: its name is checked, it is never UTC without a word, and every tool counts the same day."""
    import profile as P
    zones = {z: P.schedule_problems({"timezone": z}) for z in ("Asia/Manila", "UTC", "", None, "Auckland", "new york", "Nowhere/Foo", "GMT+8")}
    check("zone: right names are taken", not any(zones[z] for z in ("Asia/Manila", "UTC", "", None)), zones)
    check("zone: a wrong name is refused, with the right one when it can be guessed", zones["Auckland"] == [
          "timezone 'Auckland': write it like Asia/Manila (did you mean Pacific/Auckland?)"] and "America/New_York" in zones["new york"][0]
          and zones["Nowhere/Foo"] == ["timezone 'Nowhere/Foo': write it like Asia/Manila"] and "mean" not in zones["GMT+8"][0], zones)

    keep = dict(os.environ)
    import test_clients as T  # it empties the APPLYJET_ variables when it is imported
    os.environ.clear(); os.environ.update(keep)
    home, night, morning = os.path.join(TMP, "clock"), "2026-12-24T14:00:00+00:00", "2026-12-25T02:00:00+00:00"
    own, nora = os.path.join(home, "owner"), os.path.join(home, "clients", "nora")
    T.someone(own, "me", T.SAM); T.someone(nora, "nora", T.NORA)
    for d, zone in ((own, "Pacific/Auckland"), (nora, "America/Los_Angeles")):
        p = os.path.join(d, "data", "settings", "schedule.json")
        T.write(p, json.dumps({**json.loads(T.read(p)), "timezone": zone, "daily_target": 1, "weekly_target": None, "enabled": True}))
        T.write(os.path.join(d, "data", "applications.json"), json.dumps({"mockwell-ae": {"company": "Mockwell", "role": "AE", "status": "shortlisted"}}))
    env = {k: v for k, v in keep.items() if not k.startswith("APPLYJET_")}
    env.update(APPLYJET_CLIENTS=os.path.dirname(nora), APPLYJET_DB=os.path.join(home, "applyjet.db"), PYTHONUTF8="1",
               **{v: os.path.join(own, *w.split("/")) for v, w in T.ws.MOVED.items()})

    def run(*a, **more):
        r = subprocess.run([sys.executable, *a], capture_output=True, text=True, encoding="utf-8", cwd=ROOT, env={**env, **more})
        return r.stdout, r.stderr

    for who, now, day in (("me", night, "2026-12-25"), ("nora", morning, "2026-12-24")):
        run("tools/applyjet.py", "log", "mockwell-ae", "applied", "--self", "--client", who, APPLYJET_NOW=now)
        x = json.loads(T.read(os.path.join(own if who == "me" else nora, "data", "applications.json")))["mockwell-ae"]
        check(f"clock: {who} applied on the day of their plan", (x.get("date"), x.get("updated")) == (day, day), x)
    run("tools/batch.py", "run", "--step", "sync", APPLYJET_NOW=night)
    for who, now in (("me", night), ("nora", morning), ("nora", "2026-12-25T09:00:00+00:00")):
        plan = json.loads(run("tools/applyjet.py", "--json", "schedule", "--client", who, APPLYJET_NOW=now)[0])["applied_today"]
        row = {x["id"]: x["today"] for x in json.loads(run("tools/clients.py", "list", "--json", APPLYJET_NOW=now)[0])["clients"]}[who]
        numbers = json.loads(run("tools/db.py", "stats", "--json", APPLYJET_NOW=now)[0])[who]["today"]
        check(f"clock: schedule, clients.py list and db.py stats count the same today ({who}, {now[8:13]})", [plan, row, numbers] == [int(now[11:13] != "09")] * 3,
              (plan, row, numbers))

    T.write(os.path.join(home, "fake", "tzdata.py"), "raise ImportError")  # and no list of the system: Windows without the package tzdata
    none = dict(PYTHONTZPATH="", PYTHONPATH=os.path.join(home, "fake"), APPLYJET_NOW=night)
    out, err = run("tools/applyjet.py", "schedule", **none)
    check("clock: without Python's list it says that this is UTC", "14:00 UTC (NOT the time of Pacific/Auckland" in out and "pip install tzdata" in err, out + err)
    ask = "import sys; sys.path.insert(0, 'tools'); import applyjet, profile, run_schedule as RS; "
    out, err = run("-c", ask + "print(*applyjet.clock_line()); print(profile.schedule_problems({'timezone': 'Asia/Manila'}), profile.schedule_problems({'timezone': 'Auckland'}), "
                   "repr(RS.zone_lost('Europe/London')), repr(RS.zone_lost('UTC')))", **none)
    check("clock: doctor fails with the repair", out.startswith("FAIL Pacific/Auckland cannot be opened") and "python -m pip install tzdata" in out, out + err)
    check("clock: a name that cannot be checked is taken, and that is said", "[] [\"timezone 'Auckland': write it like Asia/Manila\"] '' ''" in out
          and "Asia/Manila could not be checked" in err, out + err)


def test_kinds():
    """The kind of a job by its title: in the report (insights.py)."""
    import insights
    want = {"SDR": "SDR/BDR", "Medical Sales Representative": "Sales", "Sales Manager": "Sales", "Healthcare Support Worker": "Health and care", "School Nurse": "Health and care", "Social Worker": "Health and care",
            "Customer Care Agent": "Customer service", "Partnerships Manager": "Partnerships", "Content Marketing Lead": "Marketing", "Software Developer": "Tech", "Nursery Teacher": "Teaching", "Sous Chef": "Hospitality",
            "Truck Driver": "Trades and logistics", "Client Accountant": "Finance", "Supermarket Assistant": "Shops", "Health and Safety Officer": "Office and people", "Occidental Zookeeper": "Other"}
    got = {x: insights.family(x) for x in want}
    check("kinds: the report", got == want, {x: got[x] for x in want if got[x] != want[x]})


def main():
    tests = [test_open_check, test_tracker, test_state_machine, test_find_import, test_projects,
             test_small, test_audit_and_migrate, test_profile_codes, test_designations, test_gates_rules,
             test_schedule, test_clock, test_kinds, test_export, test_project_pool_guard, test_same_time]
    if "--skip-slow" not in sys.argv:
        tests.append(test_ats_hound)
    try:
        for t in tests:
            try:
                t()
            except Exception as e:  # a crash is a failure, keep going
                import traceback
                check(f"{t.__name__} crashed", False, f"{type(e).__name__}: {e}")
                traceback.print_exc()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed" + (f", {len(failed)} FAILED" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
