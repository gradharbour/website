# Prompt: humanise pass

Ported from job-hunt-cloud/prompts/humanise.md. Run after drafting a resume (and after
`applydesk/vendor/humanize_check.py` flags anything).

---
Rewrite only the flagged lines of this resume so they read like the customer describing their own work to a friend:
- Keep every fact, number, title, date and advert keyword exactly. Add nothing that `record.md` does not show.
- Plain verbs (ran, built, grew, sold, booked, cut, won, managed, set up, wrote, led). No: spearheaded, leveraged,
  utilised, synergy, seamless, robust, dynamic, results-driven, passionate, orchestrated, fostered, impactful, pivotal,
  cutting-edge, delve, empower, elevate, streamline, unlock, holistic, meticulous (unless the advert itself uses the word).
- No em dashes. Vary how bullets start and how long they are. No bullet that is just a comma list.
- Prefer numbers to adjectives. No flattery, no cliches.
Return the full corrected Markdown.

Flagged lines:
<<<PASTE humanize_check output>>>

Resume:
<<<PASTE jobs/<job_id>/resume.md>>>
