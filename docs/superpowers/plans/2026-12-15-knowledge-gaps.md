# Knowledge library: the missing stage 1a pieces

Spec: [WhatsApp agent design](../specs/2026-12-10-whatsapp-agent-design.md), sections 5.2.2 to 5.2.10, 5.7.1 (`support` only) and
5.8 "Now, in stage 1a". Written against `main` at 8114a85. The library core (PR 33) and the WhatsApp tab (PR 42) are already
live, so this plan extends them. It replaces the older stage 1a plan written against 057500a.

Baseline: the build and all 33 checks pass on 8114a85. No migration is needed: `kb_meta` (0026) already allows `facts_ack`.

| # | Task | Main files | Test first |
|---|---|---|---|
| 1 | Code facts: retention days, area, default company email, `factsManifest()`, `facts` on `/api/version`. One `SERVICE_CATALOGUE`; `SERVICE_ACCESS` is built from it. | `facts.mjs` (new), `service-access.mjs`, `worker.mjs`, the five email fallbacks | `check-facts.mjs` (new), `check-site-address.mjs`, `check-security.mjs` |
| 2 | Shared copy rules, used by the two funnel checks and the publish gate. Gate: typed live values, numbers to confirm, one WhatsApp template. | `copy-rules.mjs` (new), `knowledge.mjs` | `check-facts.mjs`, `check-knowledge.mjs` |
| 3 | `support` setting, one placeholder filler, `whatsappNumber` in `/api/site-info`. The number has one home. | `crm.mjs`, `knowledge.mjs`, `whatsapp.mjs`, `staff-settings.js`, `funnel-config.js`, `book-call.js` | `check-crm.mjs`, `check-whatsapp.mjs` |
| 4 | Reply templates merged by id with published library entries. "Copy current templates into the library". | `knowledge.mjs`, `crm.mjs`, `staff-workflow.js` | `check-knowledge.mjs` |
| 5 | `GET /api/agent/knowledge`; `knowledgeVersion` on the roster and person answers. | `agents.mjs`, `knowledge.mjs` | `check-agent-link.mjs` |
| 6 | Drift check, its allowlist, the facts log and the "code facts changed" notice. | `check-knowledge-drift.mjs`, `knowledge-drift-allow.json`, `docs/KNOWLEDGE-CHANGES.md` (all new) | the check itself |
| 7 | Docs, both check lists, two full runs, pull request. | `docs/`, `checks.yml`, `scripts/run-checks.sh` | all checks |

## Choices where main has moved past the spec

- The WhatsApp number's home is the Operations setting, with `GRADHARBOUR_WHATSAPP_NUMBER` as the fallback (PR 42). Placeholders,
  the gate and `/api/site-info` all read `companyWhatsApp(env)`.
- The library stays in the Workflow tab. It gets no tab of its own.
- `support.hours` is a list with one row per open day: `{ day, start, end }`, day 0 is Sunday, as in the `booking` setting.
- Allowlist entries name a piece of the line, not a line number, so an unrelated edit higher up does not break the check. An entry
  that no longer matches anything fails, so the list cannot go stale.
- "Copy current templates" never overwrites. Ids already in the library, for example from the starter library, are reported, with a
  note when the text differs.

## Not in this plan

- Rendering facts into public pages (5.2.7, stage 1b). Today's typed facts there are allowlisted with the reason "1b".
- The bot handing off on topics whose code facts changed (5.2.10). The live assistant would stop answering straight after a
  release until an owner acknowledges, so that belongs with the bot work.
- Removing the old Templates editor (5.2.9). It stays until every template is published or archived.
