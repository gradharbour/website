"""Task 10: the per-customer agents (.claude/agents), the ported working method (method/), the routine prompt
(AUTOPILOT.md) and the vendored tools. The tests read the committed files only; no network, no real person."""
import os
import re
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(ROOT)
sys.path.insert(0, ROOT)

AGENTS = ["coordinator", "scout", "screener", "resume-writer", "resume-qa", "ats-hound", "cover-letter-writer", "tracker",
          "inbox-monitor", "apply-assistant"]
METHOD = ["dashboard_workflow.md", "workflow.md", "resume_rules.md", "sources.md", "portal_playbook.md", "ats_hound.md",
          "prompts/jd_analysis.md", "prompts/humanise.md", "prompts/cover_letter.md"]
VENDORED = ["jd_fetch.py", "keyword_score.py", "firecrawl.py", "linkedin_scan.py"]
NOT_VENDORED = ["gmail_scan.py", "dash_queue.py", "hq_promote.py", "tts_server.py", "insights.py", "agent_log.py", "selfcheck.py",
                "check_agents.py", "tracker.py"]
NOT_PORTED = ["candidate_profile.md", "outreach.md", "cold_email.md", "referral.md", "mission_control_reel_spec.md", "agents.md"]
REASONS = ["captcha", "sign-in", "account", "code", "unreadable"]

# The deny-list of the founder's own details (names, employers, phone digits, postcode, email and profile fragments) that
# must never appear in a committed agent, method, vendored or prompt file. The terms are NOT in this repo, not even as
# digests (short terms can be brute-forced): they sit in a plaintext file outside it, one term per line, named by the
# environment variable APPLYDESK_DENYLIST_FILE. Blank lines and lines starting with `#` are ignored. A line
# `prompt-ok: TERM` is a term the routine prompt (AUTOPILOT.md) may carry (decision attributions) but no other file may.
# Terms are compared after normalising (lower case, letters and digits only), so spacing and punctuation inside a term do
# not hide it. Without the variable the deny-list test is skipped with a message; the generic checks below always run.
DENYLIST_ENV = "APPLYDESK_DENYLIST_FILE"


def load_denylist():
    """(terms, prompt_ok) from the file named by APPLYDESK_DENYLIST_FILE; pytest.skip when it is not set or not a file."""
    path = os.environ.get(DENYLIST_ENV, "")
    if not path:
        pytest.skip("founder-facts deny-list not checked: set %s to a plaintext file outside the repo (one term per line)" % DENYLIST_ENV)
    if not os.path.isfile(path):
        pytest.skip("%s names no file (%s): the founder-facts deny-list was not checked" % (DENYLIST_ENV, DENYLIST_ENV))
    if os.path.realpath(path).startswith(os.path.realpath(REPO) + os.sep):
        pytest.fail("%s points inside the repo: keep the deny-list file outside every repo" % DENYLIST_ENV)
    terms, ok = set(), set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            target = ok if line.lower().startswith("prompt-ok:") else terms
            term = normalise(line.split(":", 1)[1] if target is ok else line)
            if term:
                target.add(term)
    return terms | ok, ok


def normalise(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


def agent_path(name):
    return os.path.join(ROOT, ".claude", "agents", name + ".md")


def method_path(name):
    return os.path.join(ROOT, "method", name)


def hits(text, allow=frozenset()):
    """The deny-listed terms found in the text (not counting `allow`); an empty list means clean."""
    terms, _ = load_denylist()
    flat = normalise(text)
    return [t for t in sorted(terms) if t in flat and t not in allow]


def committed_files():
    """Every file the deny-list covers: (label, text)."""
    for name in AGENTS:
        yield "agent " + name, read(".claude", "agents", name + ".md")
    for rel in METHOD:
        yield "method " + rel, read("method", rel)
    for f in VENDORED:
        yield "vendored " + f, open(os.path.join(ROOT, "applydesk", "vendor", f), encoding="utf-8").read()


def test_the_denylist_holds_none_of_the_founders_facts_in_any_committed_file():
    _, prompt_ok = load_denylist()
    for label, text in committed_files():
        assert hits(text) == [], label + " holds a deny-listed term"   # the terms are never printed
    assert hits(read("AUTOPILOT.md"), prompt_ok) == [], "AUTOPILOT.md holds a deny-listed term"


def test_no_real_terms_or_digests_are_kept_in_this_test_file():
    text = open(os.path.abspath(__file__), encoding="utf-8").read()
    assert not re.search(r"[0-9a-f]{64}", text.replace(" ", "")), "a SHA-256 digest is in the test file"


def test_every_listed_agent_file_exists_with_front_matter():
    for name in AGENTS:
        assert os.path.isfile(agent_path(name)), name
        text = read(".claude", "agents", name + ".md")
        m = re.match(r"---\nname: (.+)\ndescription: \"(.+)\"\ntools: (.+)\n---\n", text)
        assert m, name + " front matter"
        assert m.group(1) == name


def test_no_agent_file_contains_the_founders_facts():
    for name in AGENTS:
        text = read(".claude", "agents", name + ".md")
        assert not re.search(r"\+?353[ -]?\d", text), name


def test_every_agent_names_the_customer_folder_as_its_only_fact_source():
    for name in AGENTS:
        low = read(".claude", "agents", name + ".md").lower()
        assert "customer folder" in low, name
        assert "record.md" in low, name
        assert "only fact source" in low, name
        assert "method/dashboard_workflow.md" in low, name
        # nothing points at the founder's own repo layout
        for gone in ("docs/candidate_profile.md", "resumes_md/", "data/applications.json", "tools/agent_log.py", "dash_queue",
                     "artifactdata", "~/.claude", "documents\\"):
            assert gone not in low, name + ": " + gone


def test_agents_write_only_inside_the_customer_folder_and_never_hold_secrets_or_gmail():
    for name in AGENTS:
        text = read(".claude", "agents", name + ".md")
        tools = re.search(r"^tools: (.+)$", text, re.M).group(1)
        assert "Gmail" not in tools, name
        assert "gmail_scan" not in text, name
        assert "writes only inside" in text.lower(), name


def test_apply_assistant_mentions_each_needs_person_reason_id():
    text = read(".claude", "agents", "apply-assistant.md")
    for rid in REASONS + ["job-board"]:
        assert "`%s`" % rid in text, rid
    low = text.lower()
    assert "never" in low and "submit" in low
    assert "team member" in low
    assert "needs a person" in low


def test_agents_never_automate_one_click_apply_or_codes_or_captchas():
    for name in AGENTS:
        low = read(".claude", "agents", name + ".md").lower()
        for term in ("easy apply", "indeed apply"):
            if term in low:
                # only ever mentioned to forbid it
                assert re.search(r"never[^.\n]*(easy apply|indeed apply|one-click)", low), name
    for name in ("apply-assistant", "coordinator"):
        low = read(".claude", "agents", name + ".md").lower()
        assert "captcha" in low and "password" in low and "code" in low


def test_coordinator_runs_the_autopilot_commands_in_order():
    text = read(".claude", "agents", "coordinator.md")
    order = ["autopilot.py roster", "autopilot.py workers", "autopilot.py prepare", "scout", "screener", "autopilot.py route",
             "resume-writer", "resume-qa", "ats-hound", "cover-letter-writer", "tracker", "autopilot.py report", "autopilot.py cleanup"]
    pos = -1
    for item in order:
        nxt = text.find(item, pos + 1)
        assert nxt > pos, item
        pos = nxt
    assert "--parallel" in text and "lease" in text.lower() and "3 tries" in text.lower()


def test_tracker_syncs_through_the_website_and_guards_first():
    text = read(".claude", "agents", "tracker.md")
    assert "push/sync.py" in text
    assert text.index("autopilot.py guard") < text.index("push/sync.py")
    assert "tracker.py" not in text


def test_inbox_monitor_reads_only_the_customers_connected_mailbox_through_the_website():
    low = read(".claude", "agents", "inbox-monitor.md").lower()
    assert "connected" in low and "mailbox" in low and "website" in low
    assert "never" in low and "send" in low
    assert "one-time code" in low


def test_method_files_exist_and_hold_none_of_the_founders_facts():
    for rel in METHOD:
        assert os.path.isfile(method_path(rel)), rel
        text = read("method", rel)
        assert not re.search(r"\+?353[ -]?\d", text), rel
    for gone in NOT_PORTED:
        assert not os.path.exists(method_path(gone)), gone


def test_dashboard_workflow_is_the_step_order_and_wins():
    low = read("method", "dashboard_workflow.md").lower()
    assert "this wins" in low
    for step in ("search", "read the job description", "build the tailored resume", "humanise", "score", "decide", "apply", "log", "monitor"):
        assert step in low, step
    assert "outreach" in low and "not part" in low


def test_method_keeps_the_numbers_of_the_working_method():
    ats = read("method", "ats_hound.md")
    assert "60" in ats and "core.ATS_FLOOR" in ats  # the floor a true CV can reach (company audit item 60)
    rules = read("method", "resume_rules.md").lower()
    assert "2 pages" in rules and "25" in rules and "x-y-z" in rules and "95-100%" not in rules
    wf = read("method", "workflow.md")
    assert "3 tries" in wf.lower() or "three tries" in wf.lower()
    cover = read("method", "prompts", "cover_letter.md")
    assert "220-300" in cover


def test_vendored_tools_exist_with_source_header_and_unlisted_ones_are_absent():
    for f in VENDORED:
        p = os.path.join(ROOT, "applydesk", "vendor", f)
        assert os.path.isfile(p), f
        head = open(p, encoding="utf-8").read(900)
        assert "job-hunt-cloud/tools/" + f in head, f + " header names its source"
    for f in NOT_VENDORED:
        assert not os.path.exists(os.path.join(ROOT, "applydesk", "vendor", f)), f
    # page_fill needs Microsoft Word: only pagecount (LibreOffice) is used
    assert not os.path.exists(os.path.join(ROOT, "applydesk", "vendor", "page_fill.py"))
    assert os.path.isfile(os.path.join(ROOT, "applydesk", "vendor", "pagecount.py"))


def test_vendored_files_hold_none_of_the_founders_facts():
    for f in VENDORED:
        text = open(os.path.join(ROOT, "applydesk", "vendor", f), encoding="utf-8").read()
        assert not re.search(r"\+?353[ -]?\d", text), f


ADVERT = """Sales Development Representative, Dublin. We are hiring an SDR to run outbound prospecting and cold calling into
B2B SaaS accounts. You will use Salesforce and HubSpot CRM daily, qualify leads, book meetings and manage the pipeline.
Strong communication skills and stakeholder management are needed. Experience with lead generation, account management,
Google Analytics, reporting and data-driven decisions is a plus. You will report on KPIs, forecasting and quota to the
sales team. Customer success and onboarding knowledge helps. We value automation, AI tools, presentations, negotiation
and relationship building. Our customers use campaign tools, advertising platforms and analytics every day. The SDR works
with marketing on campaign follow up, retention and renewals, and with partnerships on go-to-market plans. Cold calling,
outbound email and social selling drive the pipeline, and prospecting targets come from the CRM. Reporting, forecasting
and quota tracking happen weekly in Salesforce, HubSpot and Excel with SQL. Python skills help with automation."""


def test_vendored_keyword_score_extracts_25_keywords_from_a_sample_advert():
    from applydesk.vendor import keyword_score
    kws = keyword_score.extract(ADVERT, 25)
    assert len(kws) == 25
    assert len(set(kws)) == 25
    assert "salesforce" in kws and "crm" in kws
    sc, missing = keyword_score.score("Salesforce and HubSpot CRM pipeline prospecting", ["salesforce", "crm", "kpis"])
    assert sc == 67 and missing == ["kpis"]


def test_vendored_linkedin_scan_imports_with_the_vendored_companies_module():
    import importlib
    mod = importlib.import_module("applydesk.vendor.linkedin_scan")
    assert callable(mod.main)


def test_vendored_modules_import_without_a_network():
    from applydesk.vendor import firecrawl, jd_fetch
    assert callable(firecrawl.search) and callable(jd_fetch.fetch)


def global_constraints():
    """The plan's Global Constraints bullets, whitespace-normalised."""
    plan = os.path.join(REPO, "docs", "superpowers", "plans", "2026-12-13-apply-desk-autopilot.md")
    if not os.path.isfile(plan):
        pytest.skip("plan not in this checkout")
    with open(plan, encoding="utf-8") as f:
        text = f.read()
    body = text.split("## Global Constraints", 1)[1].split("\n## ", 1)[0]
    return [re.sub(r"\s+", " ", b).strip() for b in re.split(r"\n(?=- )", body.strip()) if b.strip().startswith("- ")]


def test_autopilot_prompt_repeats_the_global_constraints_verbatim_and_runs_the_coordinator():
    text = read("AUTOPILOT.md")
    flat = re.sub(r"\s+", " ", text)
    bullets = global_constraints()
    assert len(bullets) >= 15
    for b in bullets:
        assert b in flat, b[:70]
    low = text.lower()
    assert "coordinator" in low and ".claude/agents/coordinator.md" in low
    assert "autopilot.py roster" in text
    assert not re.search(r"\+?353[ -]?\d", text)


def test_autopilot_prompt_has_the_stop_rules():
    low = read("AUTOPILOT.md").lower()
    for rule in ("never approve", "captcha", "one-time code", "cleanup", "release", "own folder"):
        assert rule in low, rule
