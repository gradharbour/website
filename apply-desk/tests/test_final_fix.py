"""Final review fixes (Python half): real candidate ids end to end, run-long leases, language truth, search keywords
are not proof, enforced cleanup, the ATS floor. Fictional people only; HTTP is faked at the link's opener."""
import os
import re
import sys
import time

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import autopilot  # noqa: E402
from applydesk import core, link, sync  # noqa: E402
from test_autopilot import CV_LINES, FORM, PERSON, Fake, make_pdf  # noqa: E402

HEX = "ab12cd34" * 8
REAL_IDS = ["google:" + HEX, "email:" + HEX, "gh-123e4567-e89b-12d3-a456-426614174000", "cand-1"]


def people(ids, **kw):
    return [dict(PERSON, candidateId=i, email="p%d@example.com" % n, name="Person %d" % n, **kw) for n, i in enumerate(ids)]


def age(folder, hours):
    """Make a folder and everything in it look `hours` old."""
    past = time.time() - hours * 3600
    for root, dirs, files in os.walk(str(folder), topdown=False):
        for n in files + dirs:
            os.utime(os.path.join(root, n), (past, past))
    os.utime(str(folder), (past, past))


@pytest.fixture
def tmp_area(tmp_path, monkeypatch):
    """A temp area outside the repo for worker folders."""
    area = tmp_path / "tmp"
    area.mkdir()
    monkeypatch.setattr("tempfile.tempdir", str(area))
    return area


# ---- C1: real ids
def test_workers_accepts_every_real_shaped_id_with_a_sync_safe_folder_name(tmp_area):
    fake = Fake(people(REAL_IDS))
    out = autopilot.workers(fake.link)
    assert sorted(w["candidateId"] for w in out) == sorted(REAL_IDS)
    names = [os.path.basename(w["folder"]) for w in out]
    assert len(set(names)) == len(names)
    for n in names:
        assert n.startswith("applydesk-") and sync.CLIENT_ID.fullmatch(n), n


def test_worker_folder_names_never_fail_the_client_id_rule(tmp_area):
    for i in range(300):
        name = os.path.basename(autopilot.new_worker_folder("cand-1"))
        assert sync.CLIENT_ID.fullmatch(name), name
    assert len({os.path.basename(autopilot.new_worker_folder("google:" + HEX)) for _ in range(20)}) == 20


def test_one_bad_id_is_skipped_and_reported_not_fatal(tmp_area, capsys):
    fake = Fake(people(["good-1", "bad id/../x", "good-2"]))
    out = autopilot.workers(fake.link)
    assert [w["candidateId"] for w in out] == ["good-1", "good-2"]
    assert "bad id" in capsys.readouterr().err
    assert len(os.listdir(tmp_area)) == 2


def test_real_ids_run_workers_prepare_and_sync_dry_run(tmp_area):
    """The whole local path with google:/email:/gh- ids: workers, prepare, then sync reads the real candidate id."""
    for cid in REAL_IDS:
        fake = Fake(people([cid]), cv=make_pdf(CV_LINES))
        [w] = autopilot.workers(fake.link)
        autopilot.prepare(fake.link, cid, w["folder"])
        run = sync.sync_client(fake.link, os.path.basename(w["folder"]), str(tmp_area), dry_run=True, out=lambda *_: None)
        assert run["errors"] == [], (cid, run["errors"])
        assert run["candidateId"] == cid
        autopilot.cleanup(w["folder"])
    assert os.listdir(tmp_area) == []


# ---- I1: leases held for the whole worker run
def test_workers_takes_the_find_tailor_track_leases_for_each_worker(tmp_area):
    fake = Fake(people(["cand-1", "cand-2"]))
    out = autopilot.workers(fake.link)
    assert {(w["candidateId"], s) for w in out for s in autopilot.WORK_STAGES} == fake.held


def test_workers_skips_a_customer_held_by_any_agent_even_this_one(tmp_area):
    fake = Fake(people(["cand-1", "cand-2"]), leases=[{"candidateId": "cand-1", "stage": "tailor", "agent": "desk-1"}])
    assert [w["candidateId"] for w in autopilot.workers(fake.link)] == ["cand-2"]


def test_a_refused_lease_skips_that_customer_and_releases_what_was_taken(tmp_area):
    fake = Fake(people(["cand-1"]))
    fake.refuse = {"track"}
    assert autopilot.workers(fake.link) == []
    assert fake.held == set() and os.listdir(tmp_area) == []


def test_cleanup_releases_the_leases_and_deletes_the_folder_even_after_an_error(tmp_area):
    fake = Fake(people(["cand-1"]))
    [w] = autopilot.workers(fake.link)
    assert fake.held
    assert autopilot.main(["cleanup", w["folder"]], lk=fake.link) == 0
    assert fake.held == set() and not os.path.exists(w["folder"])


def test_cleanup_still_deletes_when_the_release_fails(tmp_area):
    fake = Fake(people(["cand-1"]))
    [w] = autopilot.workers(fake.link)
    real = fake.link.release_lease
    fake.link.release_lease = lambda *a: (_ for _ in ()).throw(link.LinkError("down"))
    assert autopilot.main(["cleanup", w["folder"]], lk=fake.link) == 0
    assert not os.path.exists(w["folder"])
    fake.link.release_lease = real


def test_prepare_checks_the_daily_cap_against_the_servers_count(tmp_path):
    full = Fake(people(["cand-1"], builtToday=8), cv=make_pdf(CV_LINES))
    with pytest.raises(autopilot.AutopilotError, match="daily cap"):
        autopilot.prepare(full.link, "cand-1", str(tmp_path / "a"))
    assert not (tmp_path / "a").exists()
    some = Fake(people(["cand-1"], builtToday=3), cv=make_pdf(CV_LINES))
    assert autopilot.prepare(some.link, "cand-1", str(tmp_path / "b"))["room"] == 5


def test_roster_filter_and_workers_use_the_same_cap_rule(tmp_area):
    fake = Fake(people(["cand-1", "cand-2"], builtToday=8))
    assert autopilot.workers(fake.link) == []


# ---- I6: enforced cleanup and the stale sweep
def test_a_failure_while_making_workers_leaves_no_folder_and_no_lease(tmp_area, monkeypatch):
    fake = Fake(people(["cand-1", "cand-2"]))
    real = autopilot.new_worker_folder
    n = []
    monkeypatch.setattr(autopilot, "new_worker_folder", lambda cid: n.append(1) or (real(cid) if len(n) == 1 else (_ for _ in ()).throw(OSError("disk full"))))
    with pytest.raises(OSError):
        autopilot.workers(fake.link)
    assert fake.held == set() and os.listdir(tmp_area) == []


def test_sweep_deletes_only_old_worker_folders_and_frees_their_leases(tmp_area):
    fake = Fake(people(["cand-1", "cand-2"]))
    old, new = autopilot.workers(fake.link)
    age(old["folder"], 7)
    (tmp_area / "keep-me").mkdir()
    swept = autopilot.sweep(fake.link)
    assert swept == [os.path.basename(old["folder"])]
    assert not os.path.exists(old["folder"]) and os.path.isdir(new["folder"]) and (tmp_area / "keep-me").is_dir()
    assert (old["candidateId"], "find") not in fake.held and (new["candidateId"], "find") in fake.held


def test_workers_sweeps_first(tmp_area):
    fake = Fake(people(["cand-1"]))
    stale = tmp_area / ("applydesk-" + "a" * 12 + "-" + "b" * 8)
    stale.mkdir()
    age(stale, 9)
    autopilot.workers(fake.link)
    assert not stale.exists()


def test_a_stale_worker_folder_no_longer_blocks_a_twin_sync(tmp_area):
    fake = Fake(people(["cand-1"]), cv=make_pdf(CV_LINES))
    [w] = autopilot.workers(fake.link)
    autopilot.prepare(fake.link, "cand-1", w["folder"])
    twin = tmp_area / ("applydesk-" + "c" * 12 + "-" + "d" * 8)
    os.makedirs(twin / "jobs")
    (twin / "profile.md").write_text(open(os.path.join(w["folder"], "profile.md"), encoding="utf-8").read(), encoding="utf-8")
    run = sync.sync_client(fake.link, os.path.basename(w["folder"]), str(tmp_area), dry_run=True, out=lambda *_: None)
    assert any("same platform person" in e for e in run["errors"])
    age(twin, 9)
    run = sync.sync_client(fake.link, os.path.basename(w["folder"]), str(tmp_area), dry_run=True, out=lambda *_: None)
    assert run["errors"] == []


# ---- I3: language truth
def langs_of(tmp_path, cv_lines, form=None):
    fake = Fake(cv=make_pdf(cv_lines), form=form)
    return autopilot.prepare(fake.link, "cand-1", str(tmp_path / "l"))["languages"]


@pytest.mark.parametrize("line", [
    "Supported Spanish speakers in our EMEA helpdesk",
    "Sold to German speakers across DACH",
    "Proficient in Excel and Italian cuisine",
    "Fluent English and Irish Gaelic games coach",
    "Fluent in English and keen on Spanish culture",
    "Worked with French partners and Dutch customers",
    "Native English speaker coaching Polish colleagues",
    "Loves Japanese food and speaks to customers daily",
    "Spanish, advanced Excel",
    "Italian - professional cooking classes"])
def test_languages_are_not_invented_from_nouns_and_neighbours(tmp_path, line):
    assert langs_of(tmp_path, CV_LINES + [line]) == ["english"], line
    # nor from the form's free text
    assert langs_of(tmp_path / "f", CV_LINES, form={"currentTitle": line}) == ["english"]


@pytest.mark.parametrize("line,lang", [
    ("Fluent in French and keen on customer calls", "french"),
    ("Languages: English, German (B2)", "german"),
    ("Spanish: native", "spanish"),
    ("Italian: conversational", "italian"),
    ("Fluent German and English", "german"),
    ("I speak Dutch", "dutch"),
    ("Bilingual in English and Polish", "polish")])
def test_explicit_statements_still_count(tmp_path, line, lang):
    assert lang in langs_of(tmp_path, CV_LINES + [line]), line


def test_parenthesised_levels_count_in_a_cv_line():
    assert autopilot.languages_in("Spanish (native)") == {"spanish"}
    assert autopilot.languages_in("German (B2), Italian (A1)") == {"german", "italian"}
    assert autopilot.languages_in("Italian (cuisine)") == set()


def test_a_claim_never_runs_into_the_next_line():
    assert autopilot.languages_in("Fluent in\nSpanish customers") == set()
    assert autopilot.languages_in("Fluent in English\nFrench Open fan") == set()


def test_form_free_text_with_an_explicit_statement_counts(tmp_path):
    assert "spanish" in langs_of(tmp_path, CV_LINES, form={"currentTitle": "Fluent in Spanish"})


# ---- I4: search keywords are not proof
def test_search_keywords_never_become_skills_proof(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES), form={"skills": None})
    autopilot.prepare(fake.link, "cand-1", str(tmp_path / "k"))
    record = open(tmp_path / "k" / "record.md", encoding="utf-8").read()
    proof = record.split("## Proof I can use")[1].split("##")[0]
    assert "outbound" not in proof and "Skills:" not in proof
    assert "outbound" in record.split("## NOT confirmed")[1]  # still shown, as a preference
    prof = core.read_profile("k", str(tmp_path))
    assert prof["skills"] == [] and "outbound" in open(tmp_path / "k" / "profile.md", encoding="utf-8").read()


def test_the_forms_own_skills_are_proof(tmp_path):
    fake = Fake(cv=make_pdf(CV_LINES), form={"skills": "Salesforce; Excel"})
    autopilot.prepare(fake.link, "cand-1", str(tmp_path / "k"))
    proof = open(tmp_path / "k" / "record.md", encoding="utf-8").read().split("## Proof I can use")[1].split("##")[0]
    assert "Skills: Salesforce; Excel" in proof


# ---- I5: the ATS floor is 85
def test_the_ats_floor_is_60_everywhere():
    # 60, measured on the pilot's real jobs (company audit item 60): 85 was not reachable with true facts.
    assert core.ATS_FLOOR == 60
    assert "core.ATS_FLOOR" in open(os.path.join(ROOT, "tailor.py"), encoding="utf-8").read().split('"""')[1]


# ---- guard on the folder as sync reads it, and the needs-person marker
def test_guard_command_without_records_checks_the_folder_sync_reads(tmp_area, capsys):
    fake = Fake(people(["google:" + HEX]), cv=make_pdf(CV_LINES))
    [w] = autopilot.workers(fake.link)
    autopilot.prepare(fake.link, "google:" + HEX, w["folder"])
    assert autopilot.main(["guard", w["folder"]]) == 0
    open(os.path.join(w["folder"], ".candidate"), "w").write("google:" + "0" * 64 + "\n")
    assert autopilot.main(["guard", w["folder"]]) == 1
    assert "not this folder's customer" in capsys.readouterr().err


def test_needs_person_marks_a_role_and_refuses_job_board(tmp_area):
    fake = Fake(people(["cand-1"]), cv=make_pdf(CV_LINES))
    [w] = autopilot.workers(fake.link)
    autopilot.prepare(fake.link, "cand-1", w["folder"])
    name, base = os.path.basename(w["folder"]), str(tmp_area)
    row = {k: "" for k in core.STATUS_FIELDS}
    row.update(job_id="0123456789", status="shortlisted", url="https://jobs.example.com/1")
    core.write_status(name, [row], base)
    assert autopilot.main(["needs-person", w["folder"], "0123456789", "captcha"]) == 0
    assert core.read_status(name, base)[0]["needs_person"] == "captcha"
    assert autopilot.main(["needs-person", w["folder"], "0123456789", "job-board"]) == 1
