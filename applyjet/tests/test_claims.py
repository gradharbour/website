"""tools/claims.py: a resume may not promise more than the facts of that one job. Alex Morgan is made up (profile.example).
  python tests/test_claims.py
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fakes import C, Case, ROOT, at  # noqa: E402  private folders, before a tool is loaded
import claims, md2docx_v7  # noqa: E402,E401

FACTS = os.path.join(ROOT, "profile.example", "facts.md")
MD = """# Alex Morgan
Dublin, Ireland | +353 1 555 0100 | alex@example.com

Headline: Software Sales

## Professional Summary
{summary}

## Professional Experience
**Account Executive**
Brightwater Software | Dublin, Ireland | Mar 2023 – Present
{one}

**Sales Development Representative**
Larkfield Systems | Dublin, Ireland | Sep 2020 – Feb 2023
{two}

## Education
BSc in Business Studies | Eastwall University | Sep 2016 – Jun 2020
"""
TRUE = dict(summary="Account executive with 5+ years in software sales. Closed 64 new customers and reached 118% of quota.",
            one="- Raised the win rate from 21% to 29% with a discovery checklist that a team of 9 now uses.\n- Closed 64 new customers and €1.1M of new yearly revenue in two years.",
            two="- Booked 14 meetings a month against a target of 10.\n- Lifted the reply rate from 6% to 11% by testing call openings and subject lines.")


def facts():
    with open(FACTS, encoding="utf-8") as f:
        return f.read()


def found(**change):
    return [(k, w) for k, w, _, _ in claims.check(MD.format(**{**TRUE, **change}), facts())]


class Claims(Case):
    def test_true_lines_pass(self):
        self.assertEqual(found(), [])
        for line in ("Ran the whole sale, from the first call to the signature.", "Kept pipeline and forecast in HubSpot.", "Built outreach lists in LinkedIn Sales Navigator.",
                     "Won new business with hotels and gyms.", "Drove new business in Ireland and the UK."):
            self.assertEqual(found(one="- " + line), [], line)

    def test_a_result_nobody_confirmed(self):
        for line in ("Improved customer satisfaction with clear answers.", "Ran product demos, lifting customer engagement.", "Kept clean records, resulting in higher productivity.",
                     "Reduced costs with a new checklist.", "Improved sales messages with the notes of each call."):
            self.assertEqual(found(one="- " + line), [("RESULT", "Brightwater Software")], line)

    def test_work_is_not_a_result(self):
        """The facts say that something was worked on: that does not make it go up."""
        text = facts().replace("- Keeps pipeline", "- Shared notes of calls for the messaging of the website (confirmed by Alex, 3 Dec 2026).\n- Keeps pipeline")
        for line, want in (("Improved the messaging of the website.", ["RESULT"]), ("Shared notes of calls for the messaging of the website.", [])):
            self.assertEqual([x[0] for x in claims.check(MD.format(**{**TRUE, "one": "- " + line}), text)], want, line)

    def test_a_number_of_another_job(self):
        self.assertEqual(found(two="- Closed 64 new customers by phone."), [("NUMBER", "Larkfield Systems")])
        self.assertEqual(found(one="- Made 50 cold calls a day."), [("NUMBER", "Brightwater Software")])
        self.assertEqual(found(one="- Closed 77 new customers."), [], "a number that is nowhere in the facts belongs to resume_audit.py")

    def test_led_needs_a_fact(self):
        self.assertEqual(found(two="- Led the outreach of the company."), [("SCOPE", "Larkfield Systems")])
        self.assertEqual(found(one="- Led the whole sale from discovery to signature."), [], "the facts say: runs the whole sale")

    def test_summary(self):
        self.assertEqual(found(summary="Account executive who increases customer satisfaction."), [("SUMMARY", "summary")])
        self.assertEqual(found(summary="Account executive who raised the win rate from 21% to 29%."), [])

    def test_an_unknown_employer_is_not_judged(self):
        md = MD.format(**TRUE).replace("Larkfield Systems", "Elsewhere Ltd").replace("Lifted the reply rate", "Improved customer satisfaction and the reply rate")
        self.assertEqual(claims.check(md, facts()), [])

    def test_the_word_file_in_both_layouts(self):
        """The same answer from the .md and from the .docx, with the title first and with the company first."""
        md = MD.format(**{**TRUE, "one": "- Improved customer satisfaction with clear answers.", "two": "- Closed 64 new customers by phone."})
        want = [("RESULT", "Brightwater Software"), ("NUMBER", "Larkfield Systems")]
        self.assertEqual([x[:2] for x in claims.check(md, facts())], want)
        for d in ("resumes", "resumes_md"):
            os.makedirs(at(d), exist_ok=True)
        with open(at("resumes_md", "Acme_v8.md"), "w", encoding="utf-8") as f:
            f.write(md)
        with mock.patch.object(C, "home", lambda *p: at(*p)):
            for name in ("classic", "recruiter"):
                C.put("resume.template", name)
                path = md2docx_v7.build("Acme_v8", "AE")[0]
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = claims.main([path, "--facts", FACTS, "--json"])
                self.assertEqual((code, [(x["kind"], x["where"]) for x in json.loads(out.getvalue())]), (1, want), name)

    def test_exit_codes(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "a.md")
            with open(path, "w", encoding="utf-8") as f:
                f.write(MD.format(**TRUE))
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(claims.main([path, "--facts", FACTS]), 0)
                self.assertEqual(claims.main([path, "--facts", os.path.join(d, "none.md")]), 1)
            self.assertIn("CLAIMS: clean", out.getvalue())


if __name__ == "__main__":
    unittest.main()
