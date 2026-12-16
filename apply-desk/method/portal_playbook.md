# Applying on portals

Ported from the job-hunt method (job-hunt-cloud/docs/portal_playbook.md). The apply-assistant helps a TEAM MEMBER fill a
form in Chrome, from one customer's folder. It never signs in, creates an account, types a password or a code, solves a
CAPTCHA, sends an email or presses the final Submit. Where a step is a person's, the item is marked Needs a person with
the reason id (`captcha`, `sign-in`, `account`, `code`, `unreadable`) and a team member does it.

## Before applying
1. The role is Ready to apply: a named team member's approval
   is on record for the role and that exact CV.
2. The CV is built, humanised, scored (keyword match 60 or more) and 2 pages or fewer.
   Attach the Word (.docx) CV to forms; the PDF only where the portal refuses Word.
3. `status.csv` shows no earlier application at the same employer for a similar role (some employers limit repeat
   applications).
4. The upload carries the CV file from the customer's folder, with no role code or "final" in its name.

## Answers
Use `answers.md` in the customer folder. Always fill Education from `record.md`. Tick only required consent boxes; leave
marketing, SMS and job-alert opt-ins unticked. Never guess gender or other demographic answers; leave them blank or
choose "prefer not to say" as `answers.md` says. Visa, permission and sponsorship questions are answered from
`answers.md` only; they never go on a CV or cover letter.

## Workday and similar (one account per employer)
- A person signs in or creates the account with the customer's own application email. The assistant waits.
- "Use My Last Application" pre-fills earlier answers; check every page.
- My Information: how did you hear (the source named in `answers.md`, otherwise the job board where it was found),
  previous employee answer, name, address and phone with the country code, all from `answers.md`.
- My Experience: every job in `record.md` with its plain real title; delete the old resume and upload the new one;
  Education: every degree in `record.md`.
- Dropdown tip: open it, then click the option (typing letters can select the wrong item).
- Application questions: answer from `answers.md`; for anything it does not answer, stop and ask the team member.

## Greenhouse, Ashby, Lever
Single-page forms: resume upload, LinkedIn URL if `profile.md` has one, work authorisation and sponsorship from
`answers.md`, optional cover letter (write one when there is any letter field), demographic survey left blank unless
`answers.md` says otherwise.

## iCIMS, Taleo, SuccessFactors
Account first (a person's step). DOCX upload. Fill the structured Education and Experience fields from `record.md`
rather than relying on the parser.

## LinkedIn Easy Apply, Indeed Apply and Glassdoor
Never by software. These roles get route `job-board`. A team member signs in by hand to the customer's own account,
with the password from the audited vault reveal (Connections in Operations), and does every click. Software never
types a password or a code. At most 5 job-board applications a day per customer, inside the daily cap.

## After applying
Screenshot the confirmation page into the customer folder, then the team member marks the item applied on the website
(follow-up +7 days is set automatically) and closes the tab.
