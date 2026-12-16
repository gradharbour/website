# Changes to what customers are told

Some customer facts live in code: the area, how long website messages are kept, the services, and the starting values for intro calls and support hours (`factsManifest()` in `server/facts.mjs`). `/api/version` shows a short hash of them as `facts`.

When a release changes one, `server/check-knowledge-drift.mjs` fails until this table has a new last line. Copy the hash from its message. List the library entries an owner should read again. After the deploy, an owner reviews them in Operations, Workflow, Knowledge library, and selects **I reviewed them**.

Never change or remove an older line.

| Facts | Date | Pull request | Entries to review |
|---|---|---|---|
| `51d3b8c6d16c9fe2` | 2026-12-15 | Stage 1a gaps | First record. Review every entry before it is published, first `approve-each`, `refunds`, `data-use` and `application-support`: the team now decides the roles, and there is an interview guarantee. |
