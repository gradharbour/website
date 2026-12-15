# Prompt: tailored cover letter

Ported from job-hunt-cloud/prompts/cover_letter.md. Only for a form that has a cover letter field or upload.

---
Write a cover letter from the customer (name from `profile.md`) for the {{role}} role at {{company}}.

- 220-300 words, 3-4 short paragraphs, plain words, no em dashes, no cliches ("I am writing to express", "passionate",
  "thrilled", "dynamic").
- Paragraph 1: the role and one specific reason this employer (from the advert or its site), in one or two sentences.
- Paragraph 2: two real results that match the advert's top needs, from `record.md` only, with their numbers.
- Paragraph 3: one more relevant strength or project from `record.md`, tied to what the team does.
- Close: availability as `answers.md` states it, and a simple ask for a conversation.
- Header: the customer's name, city, phone, email and LinkedIn link exactly as `profile.md` has them (skip any that is
  missing); date; "Dear Hiring Team," unless a name is shown in the advert.
- Never mention a visa, a permission, nationality or date of birth. Never invent a fact. Address the named recruiter if
  the advert shows one.

Return Markdown: header lines, blank line, paragraphs, "Best regards,", the customer's name. Save it as
`jobs/<job_id>/cover.md`; `python tailor.py cover <customer folder> <job_id>` builds the file.
