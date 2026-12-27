# Changes to what customers are told

Some customer facts live in code: the area, how long website messages are kept, the services, and the starting values for intro calls and support hours (`factsManifest()` in `server/facts.mjs`). `/api/version` shows a short hash of them as `facts`.

When a release changes one, `server/check-knowledge-drift.mjs` fails until this table has a new last line. Copy the hash from its message. List the library entries an owner should read again. After the deploy, an owner reviews them in Operations, Workflow, Knowledge library, and selects **I reviewed them**.

Never change or remove an older line.

| Facts | Date | Pull request | Entries to review |
|---|---|---|---|
| `51d3b8c6d16c9fe2` | 2026-12-15 | #95 | First record. Review every entry before it is published, first `approve-each`, `refunds`, `data-use` and `application-support`: the team now decides the roles, and there is an interview guarantee. |
| `c30e5179baec2682` | 2026-12-16 | #101 | `job-accounts`, `application-support`, `job-search` and any entry naming a service: the services are now called Application Support and Job Search Support, and the terms say the software fills in a form but sends it only after a named team member approves it. |
| `5bb4f1add9702ba8` | 2026-12-23 | #124 | `countries` and `area`: we work with job seekers in any country, not only in Ireland. An older starter library has "Ireland only." in `countries`: change it to "Any country. Tell us where you want to work and our team searches there." and publish it. Read `who-decides`, `apply-for-me`, `pause-withdraw`, `approve-each`, `application-support`, `data-use` and `refunds` again too: the customer approves no role and no CV, gives no permission step, and is never asked for a log-in code. |
| `42082ba02cb49924` | 2026-12-27 | #162 | `one-service`, `application-support`, `linkedin`, `job-logins`, and the new `linkedin-posts` and `hr-outreach`: four services are on offer, and a CV tailored to every job is part of Application Support. Archive `job-search`, `interview-prep`, `cv-rewrite` and `career-launch`, and publish the new `one-service`, `linkedin-posts` and `hr-outreach` answers. Customers who have one of the four old services keep it. |
