from applydesk import factguard, prompt_data, select


def test_fact_guard_uses_confirmed_context_only():
    record = """## Proof I can use
- QA Engineer | Example Studio | Jan 2024 - Jan 2025
- Used Playwright for 5 test suites.
- Education: BSc Computing | Example College | 2023
## Projects
- Browser Checks: exercised login locally.
## NOT confirmed
- Acme Labs, 5 years Python, 31%, MSc Computing.
"""
    valid = """## Summary
QA Engineer with Playwright experience.
## Experience
QA Engineer | Example Studio | Jan 2024 - Jan 2025
- Used Playwright for 5 test suites.
## Projects
- Browser Checks: exercised login locally.
"""
    assert not factguard.unsupported(valid, record)
    invalid = """## Summary
QA Engineer at Acme Labs with 5 years Python.
## Experience
QA Engineer | Acme Labs | Feb 2024 - Jan 2025
- Raised coverage by 31%.
## Education
MSc Computing | Example College | 2023
## Projects
- Secret Portal: built regression tests.
"""
    found = factguard.unsupported(invalid, record, role="QA Engineer", company="Acme Labs")
    assert {"5 years", "31%", "MSc", "Acme Labs", "Feb 2024", "Secret Portal"} <= set(found)


def test_selection_ranks_and_caps_projects_and_extras_without_dropping_roles():
    record = """## Proof I can use
- QA Engineer | Example Studio
- Intern | Fictional Office
## Projects
- Garden Journal: plants.
- Browser Checks: Playwright API testing.
- Mobile Tests: Playwright.
- Test Tracker: Jira.
## Extra items
- Art
- Music
- Travel
- Reading
- Writing
- API Testing Notes: Playwright.
## NOT confirmed
- Invented project: Playwright.
"""
    result = select.select(record, "Playwright API testing and Jira")
    assert len(result["Confirmed facts and roles"]) == 2
    assert len(result["Selected projects"]) == 3
    assert result["Selected projects"][0][0].startswith("- Browser Checks")
    assert len(result["Selected extra items"]) == 5
    assert result["Selected extra items"][0][0].startswith("- API Testing Notes")
    assert "Invented" not in repr(result)


def test_prompt_data_redacts_contacts_and_sensitive_lines():
    text = """Avery Example built reports using Python.
Reply to pilot@example.invalid or +353 00 000 0000.
See https://example.invalid/cv and cv.example.invalid/test
Street address: 1 Example Road
Date of birth: 1990-01-01
Nationality: Test
Visa category: Example
Project Timeline: Jan 2023 - Mar 2025.
Built dashboards with Power BI.
"""
    cleaned = prompt_data.clean(text, {"name": "Avery Example", "address": "1 Example Road"})
    for forbidden in ("Avery Example", "@", "353", "example.invalid", "Example Road", "1990", "Nationality", "Visa"):
        assert forbidden not in cleaned
    assert "Jan 2023 - Mar 2025" in cleaned
    assert "Power BI" in cleaned
