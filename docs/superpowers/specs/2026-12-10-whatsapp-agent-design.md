# WhatsApp AI agent and one knowledge library: design

Status: draft for Deepak's approval. Nothing here is built, deployed or sent.
Date: 10 Dec 2026. Branch: `whatsapp-agent`, from main `057500a`.
Revision: rewritten on 10 Dec 2026 after five reviews (builder, citations, compliance, reliability, drift). Revised again the same day after Deepak's answers to section 7 and a completeness review, a third time after a second completeness review (critic-r2-1 to critic-r2-9), a fourth time after a third (critic-r3-1 to critic-r3-5), a fifth time after a fourth and the fact-check of the staff relay (critic-r4-1 to critic-r4-12), a sixth time after a fifth (critic-r5-1 to critic-r5-4), a seventh time after a sixth (critic-r6-1 and critic-r6-2), and an eighth time after a seventh (critic-r7-1 and critic-r7-2). Section 10 says where each item is handled.
- "(my call)" marks a decision by the design owner, the author of this design. It is not Deepak's decision.
- "(Deepak, 10 Dec 2026)" marks Deepak's own decisions. He answered section 7 with "YES OK FOR ALL", and changed two answers: go live on the present number now (Q8), and let staff jump into chats from their own WhatsApp numbers (Q7). Section 7 records each answer.
- "Pending Deepak" marks what still waits on him. Section 7 lists it.
- "Owners" are the emails in `GRADHARBOUR_OWNER_EMAIL`. "Admin" and "Bookings" are the team roles (`server/staff.mjs:10-16`).
- When two reviewers disagreed, the safer and simpler option was chosen, and the choice is noted where it applies.

Facts about Meta, Cloudflare and Anthropic come from the merged fact-check of 10 Dec 2026, which used official pages only. Anything not confirmed there is marked **[unverified]**, and the builder confirms it before relying on it (section 8). Claude model facts come from the claude-api skill (its model table was cached on 3 Nov 2026). They are not in the fact-check, so section 3 marks them **[unverified]** too.

## 1. Why

People already message GradHarbour on WhatsApp. Today those inbound chats are answered in the WhatsApp app on the company SIM, and nothing is recorded in Operations. Separately, staff can start a chat with a website lead from the person sheet. The WhatsApp button opens `wa.me` to the phone number the lead typed into a form (`dist/staff-crm.js:316-326,351`, built by `crmWhatsApp` at `server/crm.mjs:506-511`). Staff then mark the message Replied by hand (`docs/CRM.md:33`).

Deepak wants:

- an agent that replies at once, with correct answers, when people message GradHarbour on WhatsApp;
- a team member notified and able to take over when the agent should not answer, including from their own WhatsApp number while the customer still sees the company number (Deepak, 10 Dec 2026; section 5.13);
- one knowledge library behind every answer, so that updating the library, or a feature, updates the answers everywhere: WhatsApp, the website, staff reply templates and the Apply Desk agents;
- the number as one setting. GradHarbour uses +353 89 407 2044 now and is getting a new number soon, and every workflow and automation must move to it.

Success looks like this: a customer gets a correct, honest answer in seconds, at any hour. When a person is needed, a teammate knows within minutes and replies from Operations or from their own WhatsApp. Every chat is on record. Changing an answer is one edit, and changing the number is one small PR plus a short list of steps at Meta.

## 2. Goals, non-goals and anti-goals

**Goals**
1. Reply within seconds to WhatsApp messages sent to the GradHarbour number, answering only from the published knowledge library.
2. Hand the chat to a person when needed, alert the right teammate, and let staff reply from a WhatsApp inbox in Operations that also works in a phone browser, or from their own WhatsApp through the staff relay (section 5.13).
3. Keep one knowledge library that feeds the bot, the FAQ page, the home page, the other public pages that state facts, `llms.txt`, staff reply templates and the Apply Desk agents. Booking emails are already composed by the Worker from the live `booking` setting (section 5.2.6).
4. Keep the WhatsApp number in one group of settings, with a written runbook for the move to the new number.
5. Record every message, handoff and staff action, and keep the setup inside Meta's rules, GDPR and GradHarbour's own rules.

**Non-goals for the first version**
- No outbound marketing, broadcasts or cold messages.
- The bot does not book calls itself. It sends the booking link and the live hours.
- The bot does not read CVs, images, voice notes or documents. It asks the person to type, or to upload a CV through their account.
- The bot replies in English only (my call; follow-up F2 in section 7). Section 5.5.4 says what happens with other languages.
- No automatic linking of a chat to a customer record by phone number. A chat is linked only after the person sends back a one-time code that was emailed to the account's address (section 5.4.6).
- No coexistence with the WhatsApp Business phone app. Staff reply from Operations, or from their own WhatsApp through the staff relay, so customers only ever see the company number.
- No Meta Business Agent. Conversation states are kept compatible so it can be added later.
- No candidate scoring or eligibility decisions from chats.

**Anti-goals: failures even if everything else works**
- The bot promises a job, a price, a refund or a visa outcome, or says applications are automated.
- The bot speaks after a teammate has taken over, or two replies go out for one message.
- One customer's details are shown to another person.
- The number is banned or flagged by Meta.
- A second copy of the facts grows somewhere and drifts from the library.
- A quiet failure: customers write and nobody is told that messages are not arriving or not being answered.

## 3. Constraints

**Meta / WhatsApp** (Meta Terms for WhatsApp Business Platform, modified 23 Sep 2026; the Business Messaging Policy; the developer pricing pages)
- Automation needs a "prompt, clear, and direct" way to reach a person (https://whatsappbusiness.com/policy/).
- The ban on "AI Providers" (s.4.7) covers businesses whose main product is the AI. A support assistant that serves the business's own customers is ancillary. Ireland is also on Meta's list of markets where even AI Providers may send service messages (https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers).
- s.4.1(b) bans sharing WhatsApp data with third parties except a "Solution Provider". Anthropic does not call WhatsApp for us, so a literal reading does not cover it. This is the main remaining terms risk. Meta never defines "third party", so whether the staff relay's forwards to teammates' own phones count is open too **[unverified]** (section 5.13). Section 5.9 has the mitigations, and question 3 asks for a legal view on both before the first real customer chat.
- WhatsApp data must not be used to train any model. Platform Terms 3.a.ii ban using it for eligibility decisions, including employment. WhatsApp Terms 4.1(a) ban building profiles except from message-thread content.
- The Business Messaging Policy (s.3) bans asking for or sharing card numbers, financial account numbers, personal ID numbers and other sensitive identifiers. It requires a published privacy policy. **[unverified]**: these two come from the compliance review, not the fact-check. Opt-outs must be honoured whether they come on WhatsApp or elsewhere (confirmed in the fact-check's staff-relay section).
- Free-form replies are allowed only within 24 hours of the person's last message. After that, only Meta-approved templates can be sent, and only to people who gave their number and opted in to messages from the business. Both rules apply to staff phones too (confirmed in the fact-check's staff-relay section).
- Pricing (developer pricing page, updated 2 Dec 2026):
  - Every reply, from the bot or from staff, is a "service" message. Each business number gets 1,000 free service messages a month, then pays EUR 0.0142 each to +353 numbers.
  - Utility templates cost EUR 0.0142 even inside the 24-hour window.
  - Rates follow the recipient's country code: UK EUR 0.0182, Germany EUR 0.0456, India EUR 0.0012.
  - Without a payment method, service messages stop after the free 1,000. Templates likely fail without one (partly confirmed).
  - The billing currency is fixed when the Messaging account is created.
- Webhooks. **[unverified]**: these come from Meta's webhooks overview as cited by the reviews, not from the fact-check. The builder confirms each one.
  - Check `X-Hub-Signature-256` over the raw body.
  - Echo `hub.challenge` on a GET request.
  - Any answer other than 200 is retried for up to 7 days.
  - Payloads can be up to 3 MB.
  - Messages may carry only a business-scoped user id (BSUID), with no phone number. BSUIDs are scoped to the business portfolio, so any number in it can reach them (also **[unverified]** in the fact-check).
- A number already used in WhatsApp or the WhatsApp Business app must have that account deleted before it can join the Cloud API. Its chats and backups are lost, and this cannot be undone. Chats can be exported first, but an export cannot be re-imported. Coexistence avoids this only for Business app numbers, and only through a Solution Partner or Tech Provider.
- A portfolio holds 2 numbers until the business is verified, then 20. A number cannot be deleted within 30 days of a paid message, and only in WhatsApp Manager.
- Templates belong to the Messaging account, so a new number reuses them. Quality rating is per number, so a new number likely starts fresh (partly confirmed). Whether customers see a separate chat after a move is **[unverified]**.

**Cloudflare Workers Free plan** (https://developers.cloudflare.com/workers/platform/limits/, https://developers.cloudflare.com/d1/platform/pricing/)
- 10 ms of CPU per request and per cron run. Waiting on `fetch` or D1 does not count. A cron run may last up to 15 minutes of wall time.
- At most 50 external fetches and 50 D1 queries per invocation. One `db.batch()` counts as one query. At most 6 connections may be open at once (confirmed in the fact-check). A fetch beyond that waits in a queue **[unverified]** (section 5.4.7).
- 100,000 requests a day for the whole account, shared with the website and every status webhook.
- D1: 5 million rows read and 100,000 rows written a day, shared with the whole site. Past either limit, D1 queries fail **[unverified]**, which would take sign-in and every form down too. The reset time is **[unverified]** (the reliability review says 00:00 UTC).
- D1's maximum row, string or BLOB size is 2,000,000 bytes (https://developers.cloudflare.com/d1/platform/limits). Every stored value is sized below it (section 5.3.2).
- D1 Time Travel keeps every past state of the database restorable for 7 days on the Free plan (`docs/APPLICATION-SERVICE.md:86`; **[unverified]** against the fact-check). So nothing may be written to D1 in clear that must never be kept, and a deleted row stays restorable for up to 7 days (section 5.9).
- `waitUntil` work may run for up to 30 s after the response, shared by every `waitUntil` call in that request. It is not retried. Whether its CPU counts toward the 10 ms is **[unverified]**; the design assumes it does.
- 5 cron triggers per account, not per Worker. GradHarbour's worker uses 1 (`wrangler.jsonc:46`), and `dsm-refresh-cron` uses another.
- Bot Fight Mode on the Free plan cannot be skipped for a single path, and it may challenge API traffic **[unverified]** (https://developers.cloudflare.com/bots/get-started/bot-fight-mode/, cited by the reviews). `docs/SECURITY.md:48` tells Deepak to turn it on. The `workers.dev` address stays on, and its `/api/` routes work (`wrangler.jsonc:60`).
- There is no hosted staging copy today. `wrangler.jsonc` has one Worker only, the live site (`docs/STAGING-RUN.md:5`). Deepak approved a staging Worker (Deepak, 10 Dec 2026, Q5).

**Claude** (claude-api skill; **[unverified]** against the fact-check, which covers only Anthropic's terms and retention. The builder re-checks these before coding.)
- `claude-haiku-5-5` (Claude Haiku 5.5) costs USD 0.10 per 1M input tokens and USD 0.50 per 1M output tokens, for prompts up to 100K tokens. Its default effort is `medium`.
- Structured output is requested with `output_config.format`. Assistant prefill is not accepted. Always check `stop_reason` before reading the content.
- A `refusal` stop reason has no server-side fallback on Haiku 5.5.
- The minimum prefix that prompt caching will cache depends on the model (512 to 4,096 tokens). A small library may not be cached.

**GradHarbour's own rules** (`AGENTS.md`)
- Deepak approves every PR and every release. Changes to access, owners or deleting need his written OK in the PR.
- Never delete or bulk-edit live records, and never run SQL by hand on live, without his written OK.
- Migrations only add. Export the live database before a release that adds a migration.
- Every `server/check-*.mjs` passes.
- Public copy never says applications are automated, never gives personal visa advice, and covers Ireland only. Prices stay off the site.
- The existing copy rules:
  - Public HTML may not contain `automat` or `bot(s)`. This check covers only the 8 pages listed at `server/check-funnel-growth.mjs:225`, not `faq.html` or `llms.txt`. It removes two allowed sentences first (`server/check-funnel-growth.mjs:238-240`).
  - The funnel-email rule (no `!`, currency signs, "guarantee", "we will find you", "visa check") runs over `FUNNEL_EMAILS` (`server/check-funnel.mjs:196-198`). That module is not in the worker build and is "Not wired to any sender" (`server/funnel-emails.mjs:1-3`).
- The worker is plain modules concatenated by `server/build.mjs:63`, with no npm runtime dependencies and no exports. Checks load a single module's source with `runInNewContext` (for example `server/check-funnel.mjs:50-52`). Its fetch handler has no `ctx` today (`server/worker.mjs:281`), and `scheduled()` always runs the Monday job (`server/worker.mjs:292-294`).

**Law** (not legal advice)
- EU AI Act Art. 50 has applied since 2 Aug 2026: people must be told when they are talking to an AI.
- GDPR Art. 13: the privacy notice must name the controller and its contact details, the lawful basis per purpose, the recipients (Meta, Anthropic), the retention period, the transfer safeguard for the US, the rights and the right to complain to the DPC. Anthropic's first-party API runs in the US or globally, with no EU region.
- The legal pages are still drafts awaiting a solicitor (`dist/data-privacy.html:74`, `dist/refunds.html:71`). No controller is named on the site. `siteSettings` reads `GRADHARBOUR_DATA_CONTROLLER` (`server/public.mjs:3`), which is not set in `wrangler.jsonc`, and the footer's company fields are empty (`dist/funnel-config.js:16`). Who the controller is, is question 3.

## 4. Approaches

### How the whole thing is built

1. **Our own agent inside GradHarbour.** This is the chosen approach (my recommendation; Deepak asked to continue without picking). Meta's Cloud API sends messages to the GradHarbour Worker. Claude answers from the library, and staff take over in Operations.
   - Meta cost: every reply is a service message. The first 1,000 a month per number are free, then each costs EUR 0.0142 to a +353 number. So 300 messages a month cost EUR 0, and 1,500 cost about EUR 7. Templates are never free: each staff alert template (section 5.13) or customer template costs EUR 0.0142. The default monthly budget (section 5.10) stops AI and system messages at the free 1,000; staff replies, relayed texts and STOP confirmations still go out and are counted.
   - Claude cost: about USD 0.001 to 0.002 per call with Haiku 5.5 (an estimate from the price table; the builder measures it). At the default cap of 60 calls a day, that is at most about USD 4 a month.
   - Data: Anthropic does not train on API data.
   - Number: the move to the new number is one settings PR plus Deepak's steps at Meta (section 5.8).
   - Risk: the s.4.1(b) wording above.
2. **Meta Business Agent (Meta's own AI), handing off to our inbox.** Not chosen.
   - Cost: USD 2 per 1M tokens, about USD 0.04-0.05 per bot message, with no free tier.
   - Data: Meta may use chats to improve its models, takes a perpetual licence to them, and keeps observing after handoff. That is a poor fit for job-seekers' personal data.
   - Handoff: the triggers are fixed by Meta.
   - Limits: it cannot read CVs. Availability in Ireland is unpublished.
3. **A partner inbox app with coexistence, so staff reply from the WhatsApp Business phone app.** Not chosen.
   - Cost: a monthly partner fee.
   - Library: the partner keeps its own copy of the facts, which breaks "update once".
   - Number: "Change number" in the app disconnects the API.
   - Limits: throughput is capped at 20 messages per second.

### Inside approach 1, my calls

- **Where the library lives:** D1 tables edited in Operations, rather than files in the repo. Owners can change an answer without a deploy, and every surface reads the same rows. A repo file would mean a PR, an approval and a deploy for every wording change. Section 5.2.5 keeps the CI copy rules by running them at publish time. Deepak accepted this (Deepak, 10 Dec 2026, Q1). The written exception in `AGENTS.md` still goes in the stage 1a PR for his written OK there.
- **How replies are produced after the webhook answers:** `ctx.waitUntil` for the fast path, plus a 2-minute cron sweep that retries and runs the timers. Durable Object alarms were considered. They retry better and give one writer per chat, but they add a new binding and a class export to the concatenated build, and they cannot be tested with the existing `node:sqlite` D1 shims. A conditional `UPDATE` claim in D1, sequence numbers and an outbox give the same guarantees (section 5.4). Queues were rejected: 10,000 operations a day, and a second retry system.
- **Launch path** (Deepak, 10 Dec 2026, Q8). Stages 2 and 3 are built and tested on Meta's free test number, against the staging Worker. At stage 4, the present number, +353 89 407 2044, is registered on the Cloud API and goes live. The new number comes later, through the runbook in section 5.8.
  - **Hard precondition, pending Deepak (F1 in section 7).** If +353 89 407 2044 is in use in the WhatsApp or WhatsApp Business app today, that account must be deleted before registration. Its chats and backups are lost, and this cannot be undone, so chats are exported first. Coexistence would avoid the deletion only through a Solution Partner or Tech Provider, which this design does not use.
  - The SIM must be able to receive Meta's SMS or voice code **[unverified]**. Deepak does these steps himself (section 6, step 13).

## 5. Design

### 5.1 The pieces

```
Customer's WhatsApp          Teammate's own WhatsApp (staff relay, 5.13)
   -> Meta Cloud API  <---------------'
   -> POST /api/whatsapp/webhook   type, signature and size checks, classify and mask in memory,
                                   one read batch, one write batch, answer 200 (503 if D1 fails)
        -> ctx.waitUntil: send queued messages, process at most 3 conversations, send alerts
             claim -> filter and pre-checks -> Claude (Haiku) -> post-checks
             -> commit, budget, outbox row -> send through the Cloud API, or hand off to a person
   -> cron */2: retries, queued messages, escalation ladder, window warnings, staff access,
                auto-close, health checks, alerts, daily retention purge

Operations > Messages > WhatsApp   staff inbox: take over, reply, hand back, templates, link, opt out;
                                   My WhatsApp: connect a phone for the staff relay
Operations > Knowledge             the one library: draft, check, publish, history, code-facts banner
Library readers: bot prompt, bot system messages, every public page that states a fact (tokens and blocks),
                 /llms.txt, reply templates, GET /api/agent/knowledge
```

New worker modules, each added to the list at `server/build.mjs:63`:
- `server/facts.mjs`: the code-owned facts (section 5.2.3). It goes right after `common` in the list, so later modules' top-level constants may use it.
- `server/copy-rules.mjs`: `copyProblems(text, surface)` and the fact patterns.
- `server/knowledge.mjs`: library storage, the publish gate, placeholders and page rendering.
- `server/notify.mjs`: a small Resend sender for alerts and link codes (section 5.7).
- `server/whatsapp.mjs`: the webhook, the outbox, the runner, the sweep and the inbox routes.
- `server/whatsapp-relay.mjs`: the staff relay (section 5.13).
- `server/whatsapp-agent.mjs`: the prompt, the Claude call and the checks.
- `server/knowledge-seed.mjs`: the starter library, as data.

The service catalogue stays in `server/service-access.mjs` (section 5.2.3).

### 5.2 The knowledge library

#### 5.2.1 Storage

One migration, `drizzle/0026_knowledge.sql`, adds the library tables in stage 1a. The WhatsApp tables come in a second migration in stage 2 (section 5.3.8). The last migration on main is `0025_service_access.sql`. The builder confirms the next free numbers when each PR is opened, because open PRs may add migrations.

- `kb_entries`:
  - `id`: a stable slug, `^[a-z0-9-]{2,60}$`
  - `kind`: one of `faq`, `fact`, `policy`, `service`, `template`
  - `topic`: one value from the fixed topic list the bot also uses (section 5.5.3)
  - `service_id`: for `kind: service` only. It must be a catalogue id (section 5.2.3).
  - `channel` and `subject`: for templates only. `channel` is `email` or `whatsapp`.
  - `surfaces`: a JSON list drawn from `bot`, `bot-system`, `faq`, `home`, `site`, `llms`, `templates`, `agents`
  - `bot_mode`:
    - `answer` means the bot may answer from it.
    - `handoff` means the bot must hand off when this topic comes up, for example visa questions. `match` holds the words that trigger it.
  - The editable draft: `title`, `question`, `answer`, `short` (at most 200 characters, for footers, meta tags and `llms.txt` lines), `legal_anchor` (policy entries only, for example `/data-privacy#who`), `also_on` (a JSON list of static places that repeat this entry, shown to the owner on publish), `match`
  - `published`: a JSON snapshot of the live content, or NULL until the first publish. Readers use only this snapshot.
  - `state`: `draft`, `published` or `archived`, plus `has_changes` (0 or 1) when a published entry has an unpublished draft
  - `sort`, `version`, `updated_by`, `updated_at`, `published_by`, `published_at`
- `kb_versions`: one row per publish, archive or rollback. It holds the entry id, the version, the action, a JSON snapshot, the actor, the time and a note.
- `kb_meta`: `key`, `value` (JSON), `updated_by`, `updated_at`. Two keys:
  - `library`: the library version, a counter that goes up on every publish, archive or rollback.
  - `facts_ack`: the code-facts hash and manifest an owner last acknowledged (section 5.2.10).

#### 5.2.2 Placeholders: two namespaces

Live values are never typed into entries (citations-1 and drift-9). There are two namespaces.

**Library placeholders** are filled on the server, for every surface, when an entry is read. Each value has one home:

| Placeholder | Home | How it is read |
|---|---|---|
| `{whatsapp_number}` | `GRADHARBOUR_WHATSAPP_NUMBER` | a new display field in `siteSettings` (section 5.8) |
| `{whatsapp_link}` | the same | `siteSettings(env).whatsappUrl` (`server/public.mjs:8-12`) |
| `{call_minutes}` | the `booking` setting | `crmSetting(db, 'booking').minutes`. Defaults: `INTRO_CALL_DEFAULTS` (`server/funnel.mjs:91-92`) |
| `{booking_hours}` | the `booking` setting | `introCallHours(config)` (`server/funnel.mjs:213-219`), for example "Monday to Friday, 10:00 to 18:00 Irish time" |
| `{booking_link}` | `GRADHARBOUR_ACCOUNT_ORIGIN` | `crmSite(env).origin + '/book-call'`, as `crmTemplates` does today (`server/crm.mjs:519`). Not from the `booking` setting. |
| `{fit_check_link}` | the same | `crmSite(env).origin + '/fit-check'` (`server/crm.mjs:519`) |
| `{site}` | the same | `crmSite(env).origin` (`server/crm.mjs:606-615`) |
| `{linkedin}`, `{facebook}`, `{instagram}`, `{youtube}`, `{x}` | the `channels` setting | as `crmTemplates` does (`server/crm.mjs:520`) |
| `{company_email}` | `GRADHARBOUR_PUBLIC_EMAIL`, default `COMPANY_EMAIL_DEFAULT` in `server/facts.mjs` | `crmSite(env).email` (`server/crm.mjs:614`) |
| `{reply_time}` | the new `support` setting (section 5.7.1) | default "within two working days", today's site text |
| `{support_hours}` | the new `support` setting | formatted like `introCallHours` |
| `{retention_days}` | `RETENTION_DAYS` in `server/facts.mjs` (section 5.2.3) | the same constant the purge jobs use |
| `{next_open}` | computed per message | allowed only in `bot-system` entries (section 5.7) |

The company email was `{email}` in the first draft. It is renamed `{company_email}`, because the existing templates use `{email}` for the recipient's own address (`dist/staff-crm-kit.js:180-184`).

**Person placeholders** are `{first_name}`, `{name}` and `{email}`. They are allowed only in `kind: template` entries. The browser fills them when a teammate uses a template, as today (`fill` in `dist/staff-crm-kit.js:180-184`). The server has already filled the library placeholders by then. The browser's fill pattern keeps its current key list, so nothing changes there. A check asserts that no `{...}` token outside the person list reaches the browser.

The publish gate fails on an unknown placeholder for the entry's kind. In static files, the same library names are written as `{{kb:NAME}}` tokens (section 5.2.7).

#### 5.2.3 Code facts: the service catalogue and `server/facts.mjs`

**One service catalogue** (drift-3). Today more than 10 lists disagree: 4, 6 or 7 services, with different keys (for example `cv` and `cv-rewrite`, `career-launch-package` and `career-launch`, `interview` and `interview-prep`).
- Extend the list in `server/service-access.mjs:7-14` into `SERVICE_CATALOGUE`: one row per service with `id`, `name`, `onSale` and `aliases`. `SERVICE_ACCESS` is then built from it, so its current users do not change. It stays in the same file, so checks that load modules alone are not affected.
- Form keys stay as they are, because stored rows use them. The catalogue maps them with `aliases`. The lists that use them: `CONTACT_SERVICES` (`server/public.mjs:64-72`), `FUNNEL_SERVICES` (`server/funnel.mjs:17-22`), `dist/funnel-config.js:17-26` and the agent maps (`server/agents.mjs:29-34`).
- Which ids are on sale is part of question 2, still pending Deepak. Until it is answered, `onSale` copies what `/services` shows today.
- Library `kind: service` entries carry a `service_id`.
  - `server/check-knowledge.mjs` fails when an on-sale id has no seed entry.
  - The bot lists only services that are on sale in code **and** published in the library.
  - The Knowledge view warns about "on sale, no entry" and "entry, not on sale".
- `server/check-knowledge-drift.mjs` fails when a service key in any of the lists above is neither a catalogue id nor an alias (drift-3).
  - In the agent maps (`server/agents.mjs:29-34`) the service ids are the values; the keys are kinds of work, such as `cv` or `cover-letter`.
  - `pricing` in `CONTACT_SERVICES` (`server/public.mjs:65`) is a contact topic, not a service. It is listed in the drift allowlist with that reason (section 5.2.8).

**`server/facts.mjs`** (drift-7) is a worker module, placed right after `common` in the build list. It defines:
- `RETENTION_DAYS = 90` (Deepak, 10 Dec 2026, Q4). It replaces the literal `'-90 days'` in the website-message purge (`server/public.mjs:165`) and is used by the WhatsApp purge.
- `AREA = 'Ireland'`.
- `COMPANY_EMAIL_DEFAULT = 'gradharbour@gmail.com'`, the one code home of the default company email (drift-16). It replaces the fallbacks at `server/crm.mjs:614`, `server/public.mjs:95`, `server/application-jobs.mjs:275`, `server/job-mailbox.mjs:167` and `server/security.mjs:80` (the security.txt handler gains `env` for this). `siteSettings` itself is unchanged, because `signupEnabled` depends on its empty value (`server/public.mjs:2,6`). `server/pilot-controlled.mjs:1` keeps its own literal: it names the controlled pilot inbox, an identity check, not a displayed fact. The drift allowlist says so.
- `factsManifest()`. It returns the code-owned customer facts: the area, the retention days, the catalogue rows, the booking defaults from `INTRO_CALL_DEFAULTS` (minutes, days, start, end) and the `support` defaults. It reads the other modules' constants when it is called, so the order of modules in the build does not matter.
- `/api/version` (`server/worker.mjs:61`) adds `facts`: the first 16 hex characters of the SHA-256 of `JSON.stringify(factsManifest())`.

#### 5.2.4 Editing and permissions

- **Where:** a new Operations view `#knowledge` with its own nav tab. Both carry `data-need="knowledge"` and `hidden`, like the other gated tabs (`dist/staff.html:50-57`). It is not inside Settings, because the Settings view is owner-only (`dist/staff.html:56,289`). The script is a new `dist/staff-knowledge.js`.
- **Permissions** (my call):
  - Add `knowledge` and `whatsapp` to `owner` and `admin` in `ROLE_CAN` (`server/staff.mjs:17-21`). Add `knowledge-publish` to `owner` only.
  - Add `knowledge-publish` to the "Primary owner access is required." list (`server/worker.mjs:100`).
  - Add `staffNeed` branches (`server/staff.mjs:27-45`). Today every unlisted route falls to `ops` (`server/staff.mjs:44`), so the new permissions would do nothing without these branches.
    - `/api/staff/knowledge` and `/api/staff/knowledge/<id>` (read and save drafts): `knowledge`.
    - `/api/staff/knowledge/<id>/publish`, `/archive` and `/rollback`, `/api/staff/knowledge/facts-ack`, `/api/staff/knowledge/seed` and `/api/staff/knowledge/import-templates`: `knowledge-publish`.
    - `/api/staff/whatsapp/*`: `whatsapp`, except `DELETE /api/staff/whatsapp/contacts/<id>`, which needs `delete` (owner-only today), and removing another teammate's relay phone, which needs `team` (section 5.13).
  - Update the exact-list asserts in `server/check-staff-roles.mjs:61,75,163`.
  - `bookings` gets neither permission (Deepak, 10 Dec 2026, Q6).
- **Who publishes:** only owners. This is enforced on the server. Admins create and edit drafts (Deepak, 10 Dec 2026, Q1).
- Every publish, archive or rollback writes `kb_versions` and an activity row through `auditStaff` (`server/staff.mjs:2-4`), with the entry id but not the answer text.
- Publish is one `db.batch()`:
  1. update the entry, only `WHERE id = ? AND version = ?expected`;
  2. insert the `kb_versions` row;
  3. raise the library version;
  4. write the activity row.
- Rolling back copies an older snapshot into the draft and then publishes it through the gate.
- An Export button downloads every published entry as JSON.

#### 5.2.5 The publish gate

It runs the same rules CI runs, so live edits cannot get round them.
- **Shared rules** (citations-6). Put `copyProblems(text, surface)` in `server/copy-rules.mjs`, a worker module listed at `server/build.mjs:63`. CI checks load it with `runInNewContext`, as `server/check-funnel.mjs:50-52` does for `funnel.mjs`.
  - The `page` surface carries the "no `automat` or `bot(s)`" rule. The page list from `server/check-funnel-growth.mjs:225` and the two allowed sentences from line 239 are data in the module.
  - The `email` surface carries the funnel-email rule from `server/check-funnel.mjs:196-198`.
  - The `whatsapp` surface (citations-6, my call) carries the `page` rule without its two allowed sentences, plus the `email` rule's currency signs and phrases ("guarantee", "we will find you", "visa check"). It leaves out the `email` rule's ban on `!`, which would hand off ordinary replies. The bot's post-checks and Suggest drafts use it (section 5.5.5), and the gate runs it on `bot` and `bot-system` entries.
  - `server/check-funnel-growth.mjs` and `server/check-funnel.mjs` then call `copyProblems` instead of their own patterns.
  - Before CI is switched over, the builder runs `copyProblems` once against today's `faq.html` and `llms.txt`. The results go in the PR, because those files were never checked by these rules.
- **The gate also fails on:**
  - **money patterns, always** (my call). Prices stay off the site (`AGENTS.md`), and `showPrices` exists only in the browser config (`dist/funnel-config.js:5`), so the gate does not read it. A money pattern is a currency sign, code or word next to a number. The builder writes the exact pattern with tests. The reviewers differed here: citations-9 allowed this or parsing the browser file, and drift-15 suggested moving `showPrices` to a server setting. Always blocking is the simpler and safer choice.
  - links outside the allowlist: the site origin, irishimmigration.ie, the WhatsApp link, and the hosts of the configured social pages (`server/crm.mjs:55-56`)
  - unknown placeholders for the entry's kind (section 5.2.2)
  - **literals of placeholder-owned values** (drift-6): the call length, the booking hours, the number (any spacing), the company email, the retention days, the reply time and the support hours. The message names the placeholder to use, for example "use {call_minutes}". It uses the same patterns as the drift check (section 5.2.8), built from the live values.
  - length: 1,500 characters for answers, 2,000 for templates (the editor's current cap, `server/crm.mjs:149`), 200 for `short`
  - promise words such as "guarantee" or "we will refund"
  - every digit or percentage in a `bot` entry that is not inside a placeholder is listed for the owner to confirm (the bot's digit rule in section 5.5.5 depends on entries being right)
- **Policy entries** cover price wording, refunds, "do you apply for me", visas and data.
  - Each one needs a `legal_anchor` link to the legal page that governs it (drift-4).
  - Each one publishes only when the owner ticks "I checked this against the Terms".
  - Publishing shows the `also_on` places, so the owner sees which static pages repeat the entry.

#### 5.2.6 Readers

Every reader uses only published snapshots.

- **Bot:** the system prompt holds the published `bot` entries sorted by id, with placeholders filled. Entries are cached in memory per isolate under the library version, so the prompt bytes stay stable for the prompt cache.
- **Bot system messages** (drift-10). The fixed customer-facing WhatsApp texts are library template entries with `channel: whatsapp` and the `bot-system` surface only. They are seeded and checked by the gate:
  - the AI notice, the shorter notice on return to the AI, and the acknowledgement used when the bot is off (section 5.5.6)
  - "please type"
  - the handoff messages (in hours, out of hours, the cap message and "please don't share this here")
  - the 60-minute follow-up
  - the consent question
  - the STOP confirmation
  - the non-English line
  - the link-code request and the link confirmation
  - the "we have moved" notice

  The three notices and the non-English line also hold fixed translations (section 5.5.6). Code keeps a fixed English fallback for each, used only when D1 cannot be read. The staff-facing relay texts (section 5.13) are not customer facts and stay in code.
- **Pages and `llms.txt`:** rendered by the Worker (section 5.2.7).
- **Reply templates:** the template route (`crmTemplates`, `server/crm.mjs:515-521`) merges two sources **by template id** (critic-r1-4, critic-r2-8):
  - For each id it returns the published `kind: template` entry that has the `templates` surface, if one exists. Otherwise it returns the item from `crmSetting(env.DB, 'templates')`, which also covers a missing row (`server/crm.mjs:58-70`). An archived library entry removes the item with its id. Ids that only the library has come after the setting's items, in `sort` order.
  - A library entry is mapped to the item shape: `title` as `name`, `answer` as `body`, plus `channel` and `subject`. Library placeholders are filled; person placeholders are left for the browser.
  - `bot-system` entries play no part in the merge and are never returned, so the AI notice or the STOP text can never reach the staff template picker.
  - So publishing one entry never drops the others. The person sheet's `kit.templates.find(...) || kit.templates[0]` (`dist/staff-crm.js:314-316`) and the WhatsApp button's prefill (`dist/staff-crm.js:138`) keep working during a partial publish.
  - Template ids keep their existing values (`reply`, `book-call`, `fit-check`, `whatsapp-hello`).
  - The person sheet's WhatsApp button uses the **first** template with `channel === 'whatsapp'` (`dist/staff-crm.js:138`), not a template id. So `whatsapp-hello` must stay the only WhatsApp template in the merged list until the button changes at go-live (section 5.13). Before then, the gate refuses to publish a WhatsApp-channel `templates` entry with any other id.
- **Booking emails** (citations-5, drift-14). Live booking emails already come from the Worker on the crm-bridge path. `crmRenderBookingMail` uses the stored `call.minutes` (`server/crm.mjs:818-850`, line 837). `docs/booking-mail.gs` is the older path, used only while the bridge is off (`docs/FUNNEL.md:24`). Its route returns structured fields, not text (`server/mail.mjs:30-79`).
  - `booking-mail.gs` is retired in favour of the bridge path, where the Worker composes the text (my call).
  - It is also used by the application-service pilot routes (`/api/booking-mail/pilot-claim` and `pilot-sent`, `server/worker.mjs:62`; `docs/APPLICATION-SERVICE.md:74`). So it is retired only after Deepak confirms that the bridge is on and that the pilot no longer needs it (section 6, step 14; section 7, Q10).
  - Until then, the drift check exempts `docs/booking-mail.gs`, with a note in the allowlist. Apps Script files are deployed by hand, so the repo copy is not what runs (`docs/CRM.md:126`).
- **Apply Desk and other agents** (drift-17):
  - `GET /api/agent/knowledge` returns published `agents` entries, with placeholders filled. It sits behind the existing agent-key check (`agentRoute`, `server/agents.mjs:508-520`).
  - The roster (`/api/agent/roster`) and context (`/api/agent/people/<id>`) responses gain `knowledgeVersion`: the first 16 hex characters of the SHA-256 of the library version and the facts hash. Agents refetch the library when it changes.
  - A matching PR in the Apply Desk repo (`03_ApplyDesk`, `docs/AGENT-LINK.md:3`) removes the duplicated facts and reads the route instead. Deepak approves that PR too.
  - The new route is an access change, so it needs Deepak's written OK in the PR.

#### 5.2.7 Rendering facts into served pages

The Worker already serves every page (`run_worker_first`), and it already string-replaces the enquiry pages (`server/worker.mjs:271-272`, `renderPublicEnquiryPage` at `server/public.mjs:74-79`). The library uses the same method, with a string replace and not `HTMLRewriter`, so checks run in Node.

**Where:** in the static path of `server/worker.mjs` (around lines 268-275), for non-binary HTML assets and `/llms.txt`. It runs after the enquiry render, and only when the body contains `{{kb:` or `<!--kb:`. No page contains `{{` today.

**Two forms:**
- **Tokens** `{{kb:NAME}}` for short values: the library placeholder names in section 5.2.2 (not person names and not `{next_open}`), plus `{{kb:short:ENTRY_ID}}` for an entry's published short form. Values are escaped for their context:
  - HTML text and attributes, including `<meta>` and `<title>`: HTML-escaped.
  - Inside `<script type="application/ld+json">`: JSON-string-escaped.
  - `llms.txt`: plain text.
- **Blocks** `<!--kb:NAME-->fallback<!--/kb:NAME-->` for lists and long text. A block that is JSON-LD wraps the whole `<script>` element.
- An unknown token or block name fails `check-knowledge-drift`.

**What is rendered** (all in stage 1b, my call). Stage 1a renders nothing, so the neutral fallbacks and the last-good copy below ship in the same PR as the first rendered page (critic-r1-15):

| Fact | Places | Form |
|---|---|---|
| "Apply for you" stance | footer tagline on every public page (for example `dist/faq.html:102`), home title, meta, H1 and JSON-LD (`dist/index.html:17,25,31,32,83,104,248,258`), `dist/about.html:9,19,27,75`, `dist/services.html:9,11,20,28,77,88`, `dist/dashboard.html:262`, `dist/llms.txt:3` | block (long form) and `{{kb:short:apply-stance}}` (short form) from one policy entry with a short and a long form |
| FAQ | `dist/faq.html` list and its FAQPage JSON-LD (`dist/faq.html:40`) | blocks from `faq` entries |
| Home FAQ | `dist/index.html:236-241` list, and its FAQPage JSON-LD, moved out of the `@graph` at `dist/index.html:32` into its own script | blocks from `faq` entries with the `home` surface (drift-2) |
| Booking facts | `dist/book-call.html:9,19,27` (meta), `:76,78`, `dist/about.html:118`, `dist/fit-check.html:78`, `dist/llms.txt:17` | `{{kb:call_minutes}}`, `{{kb:booking_hours}}` (drift-13) |
| Booking facts in signed-in pages | `dist/dashboard.html:369`, `dist/customer-home.js:421` | read `durationMin` and `hours` from the booking API in the browser, as `dist/book-call.js:33-39` does. The builder confirms which slots route the dashboard calls (`server/crm-booking.mjs:95` returns both). |
| Company email | the footer of every public page, the `contactPoint` in `dist/index.html:32`, `dist/llms.txt:10`, `dist/terms.html:73`, `dist/refunds.html:79`, `dist/data-privacy.html:80` | `{{kb:company_email}}` (drift-16). The mailto rewrite in `dist/public-settings.js:5,22-25` is removed, because the server now renders the address. |
| Reply time | `dist/book.html:107`, `dist/contact.html:112`; the server success messages (`server/public.mjs:124-125`) | `{{kb:reply_time}}` in pages. The server returns its message in the JSON answer, and `dist/public-settings.js:95-96` shows that message instead of its own copy (drift-8). |
| Retention | `dist/data-privacy.html:79`, `dist/privacy.html:75` | `{{kb:retention_days}}`. It comes from a code constant, not an Operations edit, so it may appear on a legal page. |
| Services | the cards and JSON-LD on `dist/services.html:11,85-129`, the home cards (`dist/index.html:135-165`), the dropdowns (`dist/book.html:96-101`, `dist/contact.html:96-101`), `dist/faq.html:87`, `dist/llms.txt:7`, the fit-check list (`dist/fit-check.js:131`) | blocks built from the catalogue and the published service entries. Option values stay the form keys. The fit-check list reads the catalogue from `/api/site-info`. |
| WhatsApp number | footer, Contact and booking links | unchanged: the browser reads `/api/site-info` |

**Legal pages** (`dist/terms.html:73,75`, `dist/privacy.html:88`) keep their own prose. Legal text should not change from an Operations edit. These lines are listed in the stance entry's `also_on`, so the owner sees them on publish. The drift check allowlists these lines until the solicitor review. Tokens for facts that no Operations edit can change (the company email, the retention days) are still used there.

**Data and caching** (drift-18):
- One `db.batch()` reads the published render entries, the `booking`, `support` and `channels` settings, and the library version.
- The result is kept in memory per isolate for 60 seconds. A publish therefore reaches every page within about a minute.
- After each successful read, the rendered values are also stored as "last good" with the Cache API, under an internal URL that is never routed. This happens at most once a minute per isolate.
- If D1 fails, the last good copy is used. Cache API behaviour on `workers.dev` and across data centres is **[unverified]**, so it is best effort.
- If there is no cache either:
  - Tokens fall back to code defaults. `crmSetting` already returns `CRM_DEFAULTS` on a read error (`server/crm.mjs:58-70`), the email comes from the env, and retention from `RETENTION_DAYS`.
  - Blocks keep their static fallback text. Every fallback is rewritten to be neutral, with no policy facts. For example the FAQ fallback says "See our services, terms and contact pages."
- `server/check-funnel-growth.mjs:342-345` asserts that the home FAQPage sits inside the `@graph` and matches the page's questions. It is changed to check the Worker-rendered home page instead.

#### 5.2.8 Drift check

`server/check-knowledge-drift.mjs` (citations-8, drift-5). It loads the patterns from `server/copy-rules.mjs` with `runInNewContext`, as the other checks load worker modules.

**One scope:**
- `dist/**/*.html`, `dist/**/*.js` and `dist/**/*.txt`, excluding `dist/server/`. That folder is the build output, which inlines every page (`server/build.mjs:77-81`), and CI builds before it checks.
- `docs/*.gs` and `operations/*.gs`.
- `server/*.mjs`, except `check-*.mjs` and `eval-*.mjs`. The whole text is scanned, comments included: a wrong fact in a comment is drift too.
- Markdown docs and this spec are not scanned.
- An explicit allowlist file, `server/knowledge-drift-allow.json`. Each entry has a file, a line range or key, a pattern and a reason. Today's known hits that are not rendered (drift-5, drift-16):

| Place | Reason |
|---|---|
| `server/check-site-address.mjs:113` and other test vectors | test data |
| `server/funnel.mjs:80-92` (the intro-call constants, their comment and `INTRO_CALL_DEFAULTS`) | the code that computes the values |
| `server/facts.mjs`, and the `support` defaults in `CRM_DEFAULTS` (`server/crm.mjs`, section 5.7.1) | the code that computes the values |
| `server/crm.mjs:120` ("0, 5, 10, 15 or 30 minutes") | the break between calls, not the call length |
| `server/pilot-controlled.mjs:1` | the controlled pilot inbox, an identity check (section 5.2.3) |
| `server/public.mjs:65`, key `pricing` | a contact topic, not a service (section 5.2.3) |
| `dist/staff-settings.js:126` ("Mon to Fri" in a comment) | describes the day-range formatter |
| `docs/booking-mail.gs` | until it is retired (section 5.2.6) |
| the legal-page lines in section 5.2.7 | until the solicitor review |

  The WhatsApp code writes its own time rules as constants, such as `STALE_MS = 30 * 60000`, and its comments avoid the fact phrases, so it adds no entries. Before the stage 1a PR, the builder runs the check on main and lists every hit in the PR. Each hit is fixed, rendered in 1b, or allowlisted with a reason.

**Patterns are built from live defaults, not a hand list:**
- From `INTRO_CALL_DEFAULTS`:
  - "N-minute", "N min", "N minutes";
  - the start and end times;
  - runs of day names in long and short form ("Monday to Friday", "Mon to Fri", "Mon-Fri").
- From `GRADHARBOUR_WHATSAPP_NUMBER`, read from `wrangler.jsonc` as `server/check-site-address.mjs:111` does: the digits, after stripping spaces, dashes, brackets, `+`, the country code and a leading 0.
- `COMPANY_EMAIL_DEFAULT`; the reply-time text; "N days" for `RETENTION_DAYS`.
- The stance phrases "apply to jobs for you", "applies to jobs" and "apply for you" (drift-1).

**It also fails when:**
- a token or block name is unknown;
- HTML outside the markers holds the text of a seed `faq` question. CI cannot see D1, so it uses the seed file.
- a static service list holds a key that is not in the catalogue (section 5.2.3);
- the facts hash changed without a new entry in `docs/KNOWLEDGE-CHANGES.md` (section 5.2.10).

**Clean-up of today's literals:**
- In stage 1a the allowlist also holds every place that stage 1b will render or change, each with the reason "1b".
- Stage 1b removes those entries.
- `server/funnel-emails.mjs:100,148-149` ("free 30-minute intro call", "It lasts 30 minutes") gets a `{{callMinutes}}` variable. The module has no sender, so only the test values in `server/check-funnel.mjs` change.
- In stage 1a, the server fallbacks for the company email use `COMPANY_EMAIL_DEFAULT` (section 5.2.3).
- In stage 1b, `docs/crm-bridge.gs:12`, `docs/login-mail.gs:5` and `operations/ireland-pilot*.gs:2` read the mailbox from a script property instead of a constant. A missing property stops the script with a clear message. Deepak redeploys them (section 6, step 14).

#### 5.2.9 Seeding and the template copy

- **Starter library.** `server/knowledge-seed.mjs` holds the starter entries as data. It is written from Deepak's answers to question 2 and includes every `bot-system` entry.
  - "Load starter library" (owner-only) inserts the ids that are missing, as drafts. It never overwrites anything (`ON CONFLICT(id) DO NOTHING`).
  - Nothing is published until an owner reviews and publishes it. No migration inserts rows.
  - Loading the starter library also records the current facts hash as acknowledged.
- **Template copy.** "Copy current templates into the library" (owner-only) reads `crmSetting(env.DB, 'templates')` (`server/crm.mjs:58-70`), not the raw row. It creates one draft per template.
  - A template that fails the gate stays a draft with its problems listed. The copy never aborts.
  - The old Templates editor in Settings is removed only after every copied template is published or archived (critic-r2-8). Until then the route merges both sources (section 5.2.6). This copy and removal need Deepak's written OK in the PR.

#### 5.2.10 When features change

- `docs/RELEASE.md` gains a line: when a release changes what customers are told, the PR lists the library entries to update. Those entries are updated in Operations straight after the deploy.
- **Code-facts manifest** (drift-7).
  - `check-knowledge-drift` fails when the `facts` hash in the built `/api/version` differs from the last hash recorded in a new log, `docs/KNOWLEDGE-CHANGES.md`. Each log line holds the hash, the date, the PR and the entries to review.
  - The Knowledge view compares the live hash with `kb_meta.facts_ack`. When they differ, it shows "Code facts changed in this release: review entries A, B" until an owner acknowledges it. The listed entries are the ones whose topic or placeholders match the changed keys.
  - Until then, the bot hands off on the affected topics (post-check in section 5.5.5).
  - If no acknowledgement exists yet, every fact topic counts as affected. That is the safe start.

### 5.3 The WhatsApp channel

#### 5.3.1 Settings

Each value has one home.

| Name | Kind | What it is |
|---|---|---|
| `GRADHARBOUR_WHATSAPP_NUMBER` | var | Display number in E.164. Already exists (`wrangler.jsonc:55`). |
| `WHATSAPP_PHONE_NUMBER_ID` | var | Meta's id for the current number: the test number on staging; on live, the present number from stage 4. The bot answers only on this number. |
| `WHATSAPP_OLD_PHONE_NUMBER_ID` | var | Empty until a number move. Then the previous number's id, for at least 30 days (section 5.8). |
| `WHATSAPP_MESSAGING_ACCOUNT_ID` | var | The Messaging account (WABA) id. |
| `WHATSAPP_TOKEN` | secret | System-user token (section 6, step 5). |
| `WHATSAPP_APP_SECRET` | secret | Key for checking webhook signatures. |
| `WHATSAPP_VERIFY_TOKEN` | secret | Token for webhook setup. |
| `ANTHROPIC_API_KEY` | secret | Claude API key. |
| `GRADHARBOUR_ALERT_FROM` | var | The `from` address of alert and link-code emails (section 5.7.2). Empty on live, which means `GradHarbour <noreply@` the host of `crmSite(env).origin` `>`. Staging must set it (section 5.12). |

The Graph API version is one constant in `server/whatsapp.mjs`. The owner-edited `whatsapp` and `support` settings are described in section 5.7.1.

#### 5.3.2 Webhook route: `/api/whatsapp/webhook`

**Placement:**
- In `api()`, before `checkOrigin` (`server/worker.mjs:58`), right after the CSP report path (`server/worker.mjs:57`). Today a POST without a matching `Origin` would get 403 from `checkOrigin` and store nothing (reliability-6).
- Add `whatsapp` to `SECURITY_SERVICE_ROUTES` (`server/security.mjs:40`), so the general per-IP limiter at `server/security.mjs:99-100` skips it. The route calls the API limiter itself, only in the cases in steps 2, 3 and 5 below. Meta is throttled only on rare large payloads, and Meta retries those.
- Add the path to `STAGE_SERVICES` (`server/stage-access.mjs:2-5`), so the staging Worker, which requires the stage code, still receives Meta's calls.
- The fetch handler takes `ctx` and passes it down (`server/worker.mjs:281` to `site.answer` to `api`). In checks, a fake `ctx` collects the promises so tests can await them.
- This is a new public, unauthenticated route that skips `checkOrigin`, the per-IP limiter and the stage gate. It is an access change, so the PR that adds it needs Deepak's written OK (`AGENTS.md`; critic-r1-12). That is the probe PR at the start of stage 2 (section 5.12).

**GET:** if `hub.mode` is `subscribe` and `hub.verify_token` matches the secret (constant-time compare), return `hub.challenge` as plain text. Otherwise return 403.

**POST** (my call on sizes and order; compliance-16, reliability-17):
1. Check `Content-Type` is `application/json`. Otherwise answer 415.
2. Check that `X-Hub-Signature-256` is present and shaped `sha256=` plus 64 hex characters. Otherwise call the API limiter (`env.RATE_LIMIT_API`, as `securityRateLimit` does) and answer 429 if limited, else 401. The body is never read, so an unsigned flood costs almost no CPU.
3. Size. Meta's maximum payload is 3 MB **[unverified]**, and a text message's payload is a few KB **[unverified]**.
   - `Content-Length` over 3 MB (3,145,728 bytes): answer 413 without reading.
   - `Content-Length` over 256 KB, or missing: call the API limiter before reading, and answer 429 if limited.
   - Otherwise read at once.
4. Read the raw bytes with `readBody(request, 3145728)` (`server/common.mjs:87`). It also stops at 3 MB while reading.
5. Compute HMAC-SHA256 over the exact bytes with `WHATSAPP_APP_SECRET`, and compare it in constant time with the header.
   - If it does not match, call the API limiter. Answer 429 if limited, otherwise 401.
   - Refused requests (401, 413, 415, 429) are counted per hour in `wa_counts`. To bound D1 writes during a flood, each isolate adds its in-memory count at most once a minute.
   - Nothing from an unverified body is stored, because that would let anyone write to D1.
6. **Classify and mask in memory** (critic-r4-4). Parse the bytes already read, and run the classification and masking in section 5.3.3 before anything is written. The raw body is never stored: it holds card numbers, IBANs, PPSNs, link codes and JOIN codes in clear, and D1 Time Travel would keep any write restorable for 7 days (section 3).
7. **One read batch**: the `whatsapp`, `support` and `booking` settings (cached per isolate for 60 s; the timers need all three, section 5.7.4); the verified staff phones that match the payload's senders, with their `booking_access` rows (section 5.4.3); for those senders, what routing needs (section 5.13): the chats their messages quote or name, whether this phone was sent an alert, warning or forward about a chat named by "#<num>" (rows with `no_route` never count, section 5.13; critic-r7-1), and the chats of the messages sent to this phone in the last 24 hours. Each of these reads also returns `deleted_num`, for staff rows about a deleted chat (section 5.9); and the outbox rows that statuses point to, with their conversations. Staff phones and roles are always read fresh, so a removed phone or role stops at once.
8. **One write batch** for every `entry[].changes[]` (sections 5.3.3 to 5.3.5 and 5.13). If it fails (reliability-6, my call):
   - Retry each change in its own batch, in the same request, within the per-invocation budget (section 5.4.7).
   - If every change then succeeds, answer 200. If any fails, answer 503, so Meta redelivers the payload. The changes that succeeded change nothing the second time: a redelivered `wamid` is a no-op (section 5.3.3), and statuses only move upward (section 5.3.5).
   - Each failed request also raises a counter for its payload: `wa_counts`, the Dublin day, name `fail:<SHA-256 of the body>`. From the fifth failure of the same payload, each change that still fails goes to `wa_events` with its field and a short reason, no text; one account alert job is inserted; and the answer is 200. So one change that can never be stored does not make Meta retry for days. If D1 is down, the counter write fails too, and the answer stays 503.
   - Stored text is capped: a message body at 4,096 characters, a profile name at 200. No row comes near the D1 limit.
9. Answer 200 for every validly signed request that was processed, including types we do not handle.
10. Then call `ctx.waitUntil`. It sends due queued messages (section 5.3.4), processes at most 3 touched conversations oldest first (section 5.4.2), and sends due alerts (section 5.7.2). All three share one fetch limiter, at most 5 open fetches (section 5.4.7). Other work waits for the next cron tick.

Alerts are never sent from inside the webhook (citations-10). The batch only inserts alert jobs and queued messages, and `waitUntil` or the cron sends them. Section 5.10 gives the webhook's D1 load.

#### 5.3.3 Inbound messages, per message type

**Before the batch**, code classifies each message without touching D1:
- whether the sender is a verified staff phone (from the read batch in section 5.3.2);
- whether the text is exactly "JOIN" plus 6 digits (section 5.13), a stop word, or a plain yes;
- the SHA-256 of every run of exactly 6 digits, as possible link or JOIN codes (step 7 and section 5.13);
- the masked body (section 5.5.4), and a second masked copy with every 6-digit run replaced by "[code removed]".

Only these results reach D1: a link or JOIN code is never written in clear, and an identifier is never written unmasked (critic-r4-4). A staff text that holds an identifier is refused, not stored (sections 5.6 and 5.13).

A message from a verified staff phone, and a JOIN message from any other sender, go down the staff path (section 5.13). Neither creates a contact, a customer conversation or an AI call. The staff path uses the same redelivery guard as below, on the inbound staff row, so a redelivered JOIN, command or text changes nothing.

For every other message the batch does the following (reliability-4, -8, -9). Each new message row gets a fresh UUID generated in this request. Every later statement for that message is gated on `EXISTS (SELECT 1 FROM wa_messages WHERE id = ?thatUuid)`. That is true only when this request inserted the row, so a redelivered `wamid` changes nothing else. This guard is used instead of `changes()` because several statements need it.

1. **Contact, matched on either id.**
   - `UPDATE OR IGNORE wa_contacts SET bsuid = COALESCE(bsuid, ?b), wa_id = COALESCE(wa_id, ?w), profile_name = COALESCE(?p, profile_name), last_inbound_at = COALESCE(?t, last_inbound_at) WHERE (?b IS NOT NULL AND bsuid = ?b) OR (?w IS NOT NULL AND wa_id = ?w)`. `?t` is the message's `meta_ts` for user content (the "opens the window" kinds in the table below) and NULL for a STOP or any other kind. So `last_inbound_at` marks the person's last real message, which the STOP rule in step 5 needs.
   - Then `INSERT ... SELECT ... WHERE NOT EXISTS` (the same match).
   - UNIQUE partial indexes on `bsuid` and on `wa_id` (each `WHERE ... IS NOT NULL`) stop duplicates.
   - If two old rows match (one by BSUID, one by `wa_id`), `OR IGNORE` keeps the batch alive. The message goes to the BSUID row, and the sweep records "possible duplicate contact" in `wa_events` for staff.
2. **Conversation.** The open conversation is found by contact **and** `phone_number_id` (from the payload's `metadata`). A UNIQUE partial index on `wa_conversations(contact_id, phone_number_id) WHERE state <> 'closed'` allows one open conversation per contact per number. If none exists, one is inserted:
   - only for a message that needs an answer (table below) or a STOP. A kind that needs no answer, with no open conversation, is dropped; a reaction still updates its target message;
   - always in state `bot`, with the next `num` (section 5.3.8). When the bot is off or paused, the runner hands it off at once (section 5.4.2, step 5). So every path to a person goes through `handoff()` (section 5.4.1; critic-r1-3);
   - for a STOP that starts a new opt-out episode (step 5), in state `closed` with `closed_at` = now. It only holds the STOP and its confirmation (compliance-7). A repeated STOP creates no row (critic-r4-2).

   The insert is guarded by `NOT EXISTS (SELECT 1 FROM wa_messages WHERE wamid = ?)`, so a redelivered message never reopens a closed chat. A closed conversation is never reused. A new message after Close creates a new row (reliability-13), so the AI notice, attempts and escalation all start fresh.
3. **Message.** `INSERT ... ON CONFLICT(wamid) DO NOTHING`. It stores:
   - the masked body (section 5.5.4). The SQL picks the "[code removed]" copy when step 7 matches a link code;
   - Meta's `timestamp` as `meta_ts` (ISO with milliseconds);
   - the kind;
   - `seq`, the conversation's next inbound sequence number.
4. **Conversation update**, gated as above:
   - Raise `inbound_seq` only for kinds that need an answer (table below).
   - Set `last_customer_at = MAX(COALESCE(last_customer_at, ''), ?meta_ts)` only for user content, so an outage or a backlog never stretches the 24-hour window.
   - In `waiting_human` or `human`, when this message moves `last_customer_at` and is not a STOP, set `window_warn_at` to the warning time for the new window (critic-r3-3). Code computes it from `?meta_ts` and the settings in the read batch (section 5.7.4). SQLite evaluates every `SET` expression with the row's values from before the update, so the comparison uses the old `last_customer_at`.
   - Set `last_preview` (masked, at most 80 characters), `last_at`, `needs_person` and `updated_at`.
5. **STOP, in any state** (reliability-9, compliance-7, critic-r2-3, critic-r4-2). If the text is a stop word, the batch:
   - sets `opted_out_at` to the STOP's `meta_ts`, and `opt_out_source = 'whatsapp:<wamid>'`, on the contact. Every stored STOP does this, so the opt-out rule's `last_customer_at > opted_out_at` stays false after it;
   - cancels **every** queued customer-audience row for the contact, of any kind, with the reason "opted out";
   - for each of the contact's open conversations, clears `next_escalation_at` and `window_warn_at`. In `bot`, it also sets `answered_seq = inbound_seq` and clears the claim (section 5.4.2), so no older message is answered and a reply already claimed cannot commit;
   - **only when the STOP starts a new opt-out episode**, that is when the contact was not opted out or has written since (`opted_out_at IS NULL OR last_inbound_at > opted_out_at`, evaluated before the update above; step 1 never moves `last_inbound_at` for a STOP):
     - for each open conversation assigned to a teammate with a verified phone, queues "#<num> opted out (STOP). Nothing more goes to this customer unless they write again." to that phone (section 5.13);
     - queues the `stop-confirm` message (section 5.3.4). The queued sender sends it with a count-only budget, so it goes even past the monthly budget (section 5.10).

   A repeated STOP in the same episode queues nothing and creates no conversation row. The contact's opt-out already records it. With no open conversation, the message itself is not stored. So repeated STOPs cannot drain the monthly budget or add rows.

   The opt-out rule (section 5.4.3) then blocks every other customer message until the person writes again. The stop words are STOP, UNSUBSCRIBE and their equivalents in common languages. The builder writes the list with tests. A STOP message does not raise `inbound_seq`.
6. **Consent YES.** If the conversation has an open consent question (section 5.4.5) and the text is a plain yes, the batch sets `consent_yes_at` and `consent_source` (the `wamid`) on **that conversation**. The question asks about "this question", so the YES covers this conversation only, never a later one (critic-r4-12). `consent_wording` already holds the wording version that was sent.
7. **Link code, in any state** (compliance-1). If the contact has a code in `wa_link_codes` that is unexpired with fewer than 5 tries, and one of the message's 6-digit hashes equals its `code_hash` (compared in SQL), the batch:
   - sets `linked_email`, `linked_at` and `linked_by` on the contact, and deletes the code;
   - stores the "[code removed]" copy of the body (step 3);
   - writes a system activity row;
   - queues the `link-done` message.

   A 6-digit run that does not match raises the code's `tries`. The code is never stored in clear, so it can never reach Claude or Suggest a reply.
8. **Tell the assigned teammate** (critic-r3-3). If the conversation is `human` and the message needs an answer (a STOP does not; step 5 tells the teammate):
   - with a verified phone, the batch queues a forward to it. If the teammate's own window is closed, it also queues the forward nudge (section 5.13);
   - without one, or when the per-chat forward cap refuses, it inserts a `forward` email job for that teammate, once per unanswered episode (section 5.13).

| Kind | Stored | Needs an answer (`inbound_seq`) | Opens the 24 h window | What happens |
|---|---|---|---|---|
| `text` | text | yes | yes | normal |
| `button`, `interactive` reply | the reply title, as text | yes | yes | normal |
| `image`, `audio`, `video`, `document` | kind only. Files are never downloaded in v1. | yes | yes | the fixed "please type" reply. To share a CV, upload it in the account. |
| `location`, `contacts` | kind only | yes | yes | the same "please type" reply |
| `sticker` | kind | no | no | ignored |
| `reaction` | stored on the target message | no | no | nothing else |
| `system` (for example a number change) | event | no | no | update the contact's ids. The payload shape is **[unverified]**. |
| `request_welcome` | event | no | no | nothing in v1 |
| `unsupported` or unknown | kind `other` | yes | yes | "please type" |

"Opens the window" here is our conservative rule. Meta may count more kinds, but we never rely on that. "Please type" goes only when no pending turn has text (section 5.4.2, step 7), so a burst gets one. The per-sender caps are reserved before it in the same step, so they bound repeats (critic-r4-2).

**Number ids** (critic-r1-7). `metadata.phone_number_id` decides the path:
- the current `WHATSAPP_PHONE_NUMBER_ID`: the normal path;
- `WHATSAPP_OLD_PHONE_NUMBER_ID`, after a number move: the normal path too, but the bot never answers there. The runner hands the chat off with the reason "old number", and the `moved-notice` goes out (sections 5.4.2 and 5.8);
- any other id (critic-r3-5): the normal path as well, so no customer text is lost while a number id is being set up. The runner hands the chat off with the reason "unknown number", which sends nothing to the customer (section 5.4.1). Every send is refused until the id becomes the current or the old id (section 5.4.3), and the inbox flags the chat "number not set up". The batch also inserts one account alert job per id per day (key `wa-account:unknown-id:<id>:<Dublin day>`, `ref_id` = the id): "Messages are arriving for a number id that is not set up."

**Other fields** are stored in `wa_events` with a short summary and no personal data:
- account and quality updates
- template status, template category and template quality
- name review
- `security`, `account_alerts`, `account_review_update` and `business_capability_update`

Bad news also inserts an account alert job (section 5.7.2): a quality drop, a rejected template, a template moved to another category (for example `staff_alert` to marketing, section 5.13), a restriction, a security change or an account review.

#### 5.3.4 Sending: one outbox for every outbound message

Every outbound message is a `wa_messages` row (reliability-2): AI replies, system messages, staff replies, relayed texts, and the alerts, forwards and replies sent to staff phones (`audience = 'staff'`, section 5.13). Statuses are `queued`, `sending`, `sent`, `delivered`, `read`, `failed`, `unknown` (Meta may or may not have it, section 5.3.6) and `cancelled`.

**Dedupe keys.** Each row has a UNIQUE `dedupe_key` (critic-r1-2):
- `reply:<conversation>:<claimed_seq>`: AI replies and the runner's fixed replies ("please type", the non-English line). The row's `seq` is the `claimed_seq` it answers;
- `sys:<conversation>:<kind>:<n>`: system messages. `n` is the `handoff_count` for handoff notices, ladder steps and the consent question; the contact's `opted_out_at` or `linked_at` for the STOP confirmation and link-done; and 0 for once-per-conversation messages. Because `handoff_count` only goes up, a second handoff after a hand-back gets its own notice;
- `staff:<uuid>` from the browser for Operations replies (a repeated click never sends twice), and `relay:<staff wamid>` for relayed texts;
- `alert:<conversation>:<handoff_count>:<step>:<email>` (the handoff alert and the owner escalation), `warn:<conversation>:<last_customer_at>:<email>` (window warnings, critic-r3-3), `fwd:<customer message id>`, `fwdnote:<conversation>:<email>:<the teammate's last_inbound_at>:<answered_seq>`, `optout:<conversation>:<opted_out_at>` and `cmd:<staff wamid>` for messages to staff phones (section 5.13).

**Direct sends**: a reply from the runner, or a staff reply from Operations. One `db.batch()` runs three statements, each only if the one before passed (critic-r1-1):
1. the commit `UPDATE` for that kind of message (section 5.4.3);
2. the budget statement (section 5.10), only if step 1 changed a row (`changes()`, as `trackActivity` gates on it at `server/common.mjs:191`);
3. the `INSERT` of the row as `sending`, with `sending_at` = now and `counted = 1`, only if steps 1 and 2 passed. When the runner reuses a queued `reply:` row (section 5.4.2, step 4), it follows the queued-send batch below instead.

The fetch runs only if step 3 changed a row. If the commit fails, nothing is stored and nothing is sent. If the budget refuses a reserve-mode message, nothing is sent and the runner hands off.

**Counting once** (critic-r3-2, critic-r4-6). Each row has a `counted` flag, set to 1 in the statement that moves it to `sending` after the budget passed. The budget statement runs only for a row with `counted = 0`. So a row that goes back to `queued` (a retryable refusal, an account-wide pause, or a reply left for the next claim, section 5.4.2) is never counted again. A counted row that later ends `cancelled` or `failed` keeps its count: a small over-count, on the safe side (my call).

**Queued sends**: every system message, every relayed text (it arrives in the webhook, which never fetches) and every message to a staff phone. Whatever decides one (the webhook batch, the runner, the sweep or a staff action) inserts a `queued` row with a `send_after` time and no commit check. The queued sender runs in `waitUntil` and in the sweep (section 5.4.8). It takes up to 5 due rows, oldest first, and reads each row's `counted`. It never takes a `reply:` row: only the runner sends those, under its claim. In `waitUntil` it starts a row only while at least 12 s remain before the 27 s deadline (section 5.4.2), so a send is never cut off mid-fetch. It takes a fetch slot before the batch below (section 5.4.7). If it still has none when 12 s remain, it stops, and the row stays `queued`, untouched.

For each row it runs one batch (critic-r4-3). D1 runs each batch as one serialized transaction, and the first statement checks the row's own state, so two senders that picked the same row never both act on it:
1. the commit for the row's kind, gated on `EXISTS (SELECT 1 FROM wa_messages WHERE id = ? AND status = 'queued' AND counted = ?read)`;
2. only for a row read with `counted = 0`: the budget statement, gated on step 1 (`changes()`);
3. `UPDATE ... SET status = 'sending', sending_at = now, counted = 1 WHERE id = ? AND status = 'queued'`, gated on the step before.

The fetch runs only if step 3 changed a row. A second sender that read the same row finds it no longer `queued` (or `counted` changed), so its batch changes nothing. Then:
- A failed commit sets the row `cancelled`, with the reason.
- A refused reserve-mode budget sets it `cancelled`, with the reason "budget". This never calls `handoff()`. A staff-audience row falls back to email (section 5.13).
- Every later update of a row names the state it expects: each cancel has `AND status = 'queued' AND counted = ?read`, and each update after the fetch has `AND status = 'sending'`. So a sender that lost a race never overwrites a row the winner moved on.
- The queued sender does not run while Meta is paused (section 5.3.6).

**The fetch.** `POST https://graph.facebook.com/<version>/<phone_number_id>/messages` with:
- the bearer token;
- `redirect: 'manual'` and `AbortSignal.timeout(10000)`, following `server/account-email.mjs:164-185`. The timeout starts only once the fetch holds a slot (section 5.4.7). 10 s keeps every fetch well inside the 60 s stuck-row limit below;
- `biz_opaque_callback_data` set to the row id. Meta echoes it in status webhooks. The field name and the echo are **[unverified]**: the builder confirms them.

`<phone_number_id>` is always the **conversation's stored** `phone_number_id`, not the env value (reliability-16). Messages to staff phones use the current id. The recipient is the contact's `wa_id`, or its BSUID when no `wa_id` is known (sending to a BSUID is **[unverified]**). For a staff row it is the phone's `wa_id` or BSUID. The staff STOP reply carries it in `to_id`, because the phone row is deleted in the same batch (section 5.13).

**After the fetch**, one batch sets the row's next state (critic-r3-2). Section 5.3.6 lists the codes.

| Outcome | The row | Then |
|---|---|---|
| HTTP 2xx with a `wamid` | `sent`; store the `wamid` and merge any early status (section 5.3.5) | nothing more |
| A Meta error body with a retryable code | back to `queued`, `tries + 1`, `send_after` = now + 1, 2, then 4 minutes; `failed` after 3 tries | for a `reply:` row, the runner releases its claim with the same backoff, and its next claim reuses the row (section 5.4.2, step 4) |
| A Meta error body with an account-wide code | back to `queued`, `send_after` = the end of the pause. Not counted as a try. | the `wa_health` pause |
| A Meta error body with any other code | `failed`, with the code | `sendFailed` (section 5.3.5) |
| A timeout, a thrown network error, or HTTP 5xx without a Meta error body | `unknown`. Meta may have accepted it, so it is never resent. | `sendFailed` |

A Meta error body is a JSON body with an `error` object holding a numeric `code`. It means Meta did not accept the message. The body's shape is **[unverified]**; the builder confirms it.

A send that never got a fetch slot is not in this table. No fetch was made, so its row is still `queued`, with no try used. It is never `unknown` (section 5.4.7; critic-r5-1).

A row still `sending` 60 seconds after its `sending_at` is never resent. Only rows that passed the commit and the budget can be in that state, so it may really have gone. The runner (section 5.4.2, step 4) or the sweep moves it to `unknown`, `WHERE status = 'sending'`, and runs `sendFailed` in the same batch. So each stuck row is acted on once, however many sweeps see it (critic-r3-1).

The notice that starts the first automated message of a conversation (section 5.5.6) is added when the row first goes to `sending`, and stays in its stored body for a retry.

Read receipts and typing go once per claim, for the newest pending `wamid`, only when the runner is about to call the model (section 5.4.2, step 9), with a 3 s timeout, only if a fetch slot is free once the Claude call holds its own (section 5.4.7), and never while a `meta` or `claude` pause is active (reliability-18, critic-r2-9). A chat that is handed off, on the old number, or answered with a fixed reply gets neither. Whether Meta's typing indicator rides on the read call is **[unverified]**. Staff actions send no read receipt in v1.

#### 5.3.5 Statuses

Meta often sends a status before the sender has stored the `wamid`, and statuses arrive out of order (reliability-5).
- Match each status on `biz_opaque_callback_data` (the row id) first, then on `wamid`. Fill in the `wamid` if the row does not have it yet.
- **Only move upward.** sent = 1, delivered = 2, read = 3. `failed` is final. A plain update could otherwise move a message backwards. An `unknown` row counts as 0, so a later `sent`, `delivered` or `read` moves it up and clears its flag.
- Write the pricing (`billable`, `category`) once per message: `COALESCE`.
- A status with no matching row goes into `wa_status_early(wamid, status, rank, error_code, pricing, at)`. It is merged when the `wamid` is stored. The sweep deletes rows older than 2 days.
- A `sent` status on an AI reply also sets `answered_seq = MAX(answered_seq, the reply's seq)`. A reply that went out from a runner that then died still counts as answered.
- **`sendFailed(row, reason)`** (critic-r3-1, critic-r3-2). One function builds the statements for a row that becomes `failed` or `unknown`, on every path: the sender, the runner, the sweep and status webhooks. It runs only when the row first enters one of those two states, so a `failed` status after `unknown` changes the status and nothing else. By the row:
  - an AI reply, a fixed reply ("please type", the non-English line), a staff reply from Operations or a relayed text: `handoff()` with the reason "not delivered (<code>)" or "delivery unknown". `handoff()` does nothing if the chat is already `waiting_human` or `closed`, and it keeps `assigned_to` (section 5.4.1). A relayed text also tells the teammate (section 5.13);
  - any other message to a customer (a handoff notice, a ladder step, the consent question, the STOP confirmation, link-done, the moved notice): recorded only, and never `handoff()` (my call: none of them answers a customer question, and most go to a chat that is already waiting or closed). The inbox flags the chat "not delivered", and `updated_at` moves so the flag shows;
  - a message to a staff phone (`audience = 'staff'`): never `handoff()`, so the customer's chat is untouched. A handoff alert, owner escalation or window warning inserts its email job for that teammate. A forward or forward nudge inserts the `forward` email job (section 5.13). Command replies, echoes and opt-out notices are recorded only.

  So a customer who blocks the number causes one handoff and no loop. A handoff for a delivery failure queues nothing to the customer (section 5.4.1), and a failed system message is only recorded.

#### 5.3.6 Errors and the health pause

Every error is classified (reliability-10). The Meta codes come from the reliability review and are **[unverified]**. The builder confirms each one on Meta's error-code page.

| Class | Examples | What happens |
|---|---|---|
| Meta refused, retryable | a Meta error body with 131056 (too many messages to one person), or HTTP 5xx with a Meta error body | The row goes back to `queued` with backoff, and is `failed` after 3 tries (section 5.3.4). |
| Meta refused, permanent for one message | 131047 (window closed), 131026 (undeliverable), 131051 (unsupported type), and any code not listed here | No retry. The row is `failed`, with the code, and `sendFailed` runs (section 5.3.5). |
| Meta refused, account-wide | 190 (token), 131031 (account locked), 131042 (payment), 368 (policy), 130429 (throughput) | Write a `wa_health` row with reason `meta`. The row goes back to `queued` until the pause ends. No sends while it is paused. Queued messages go after recovery only if their commit check still passes, the window rule included. A staff reply made during a pause is queued, and Operations shows it as waiting. |
| Delivery unknown | a timeout, a thrown network error, or HTTP 5xx without a Meta error body | The row is `unknown` and never resent. `sendFailed` runs (section 5.3.4). |
| Anthropic, transient | 429, 500 or 529, or a timeout | No outbox row exists yet. Release the claim with backoff (`claim_until` = now + 1, 2, then 4 minutes). The cron retries. |
| Anthropic, account-wide | 401 or 403, credit exhausted (the exact error shape is **[unverified]**), or 3 Claude failures in 5 minutes | Write a `wa_health` row with reason `claude`. Skip Claude and hand off at once with the fixed text. |

- `wa_health` has `reason` (primary key), `paused_until`, `since`, `last_code` and `alerted_day`.
- A pause lasts 15 minutes. The next run after that tries again. Another failure extends the pause.
- Owners get one alert email per day for each of `meta` and `claude`.
- A third reason, `alerts`, is not a pause. It marks that alert emails are failing on every channel (section 5.7.2). Nothing checks it before sending, and no email is sent about it.
- Operations and Settings show the state, and an owner can clear a row by hand.

#### 5.3.7 Media

The Worker stores only the type and never downloads files in v1. See the table in section 5.3.3.

#### 5.3.8 Tables

All are added in one migration in stage 2 (for example `drizzle/0027_whatsapp.sql`). Every time is ISO text with milliseconds (`now()`, `server/common.mjs:173`). In SQL, use `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` as `server/crm.mjs:705` does, never `datetime('now')`, whose format breaks string comparison (reliability-11).

- `wa_contacts`:
  - `id`, `bsuid`, `wa_id`, `profile_name`. `bsuid` and `wa_id` each have a UNIQUE partial index.
  - `opted_out_at`, `opt_out_source` (`whatsapp:<wamid>` or `staff:<email>`)
  - `linked_email`, `linked_at`, `linked_by`: only after a code check (section 5.4.6)
  - `blocked`, `created_at`, `last_inbound_at`
- `wa_link_codes`: `contact_id` (primary key), `email`, `code_hash`, `expires_at`, `tries`, `sent_by`, `created_at`
- `wa_conversations`:
  - `id`, `num`, `contact_id`, `phone_number_id`. `num` is the short chat number shown as "#<num>" in the inbox and the relay. It never goes back, so the number of a deleted or purged chat is never reused, and an old alert's "#<num>" can never reach another customer (critic-r2-7):
    - on insert, `num` = 1 + the larger of `COALESCE(MAX(num), 0)` and the counter row `wa_counts('all', 'conversation-num')`;
    - right after each conversation insert, the same batch raises that counter: `INSERT INTO wa_counts (period, name, total) VALUES ('all', 'conversation-num', (SELECT MAX(num) FROM wa_conversations)) ON CONFLICT(period, name) DO UPDATE SET total = MAX(total, excluded.total)`;
    - a UNIQUE index on `num` backs it. D1 runs writes one at a time, and two new chats in one batch each see the one before.
  - `state`: `bot`, `waiting_human`, `human` or `closed`
  - `assigned_to`, `handoff_reason`, `handoff_at`, `handoff_count` (only ever goes up), `handoff_id` (the UUID of the `handoff()` call that made the last transition, section 5.4.1)
  - `last_customer_at` (from Meta's timestamps), `ai_disclosed_at`, `ai_context_from`
  - `inbound_seq`, `answered_seq`, `claimed_seq`, `claim_id`, `claim_until`, `commit_at`, `attempts`
  - `escalation_step`, `next_escalation_at`, `window_warn_at`, `consent_asked_at`, `consent_wording` (a version), `consent_yes_at`, `consent_source` (a `wamid`)
  - `non_english`, `manipulation`
  - `last_preview`, `last_at`, `needs_person`
  - `created_at`, `updated_at`, `closed_at`
- `wa_messages`:
  - `id`, `conversation_id` (null for some staff-phone messages), `wamid` (UNIQUE), `dedupe_key` (UNIQUE), `seq`
  - `audience`: `customer` (default) or `staff`; `to_staff` (the teammate's email, for staff rows); `to_id` (only on the staff STOP reply, section 5.13); `deleted_num` (only on staff rows kept by Delete this contact: the deleted chat's number, with `conversation_id` NULL, section 5.9; critic-r6-2); `no_route` (1 only on the "#<num> is not one of your chats" refusal: relay rules 1 and 2 never route by it, section 5.13; critic-r7-1)
  - `direction`; `author` (`customer`, `ai`, `staff` or `system`); `staff_email`
  - `kind`, `body` (masked; null on staff rows), `sensitive` (0 or 1), `reaction`, `meta_ts`
  - `status`, `status_rank`, `send_after`, `sending_at`, `tries` (Meta refusals so far, section 5.3.4), `counted` (0 or 1, section 5.3.4), `cancel_reason`, `error_code`, `billable`, `category`
  - `kb_sources`, `ai_topic`, `ai_confidence`, `created_at`, `sent_at`

  Every customer thread, every AI context and every Suggest request reads only `audience = 'customer'` rows. A check asserts it.
- `wa_staff_phones` (section 5.13): `email` (primary key), `number` (E.164, as typed), `wa_id`, `bsuid`, `code_hash`, `code_expires_at`, `verified_at`, `opt_in_at`, `opt_in_wording`, `last_inbound_at` and `window_number_id` (the teammate's own window, and the number id they last wrote to, section 5.13), `current_conversation_id`, `created_at`. UNIQUE partial indexes on `wa_id`, `bsuid` and `code_hash`.
- `wa_status_early`: `wamid` (primary key), `status`, `rank`, `error_code`, `pricing`, `at`
- `wa_events`: `id`, `field`, `summary`, `at`
- `wa_health`: see section 5.3.6
- `wa_jobs` (section 5.7.2; critic-r2-1): the alert emails. `id` (32 hex characters, so the bridge id `a-<id>` fits the 36-character job field at `server/crm.mjs:686`), `topic` (`conversation`, `account`, `forward` or `staff`), `ref_id`, `recipient` (one email, or NULL for the alert recipients at send time), `dedupe` (UNIQUE), `not_before`, `created_at`, `lease_id`, `lease_until`, `resend_tries`, `bridge_tries`, `done_at`, `result` and `error` (each at most 500 characters). Index on `(done_at, not_before)`.

  `crm_jobs` cannot hold these. Its `topic` CHECK lists only the CRM topics (`drizzle/0022_operations_crm.sql:61-62`), so an insert with a new topic fails and rolls back the whole batch it sits in. Changing a CHECK means rebuilding the table, which `AGENTS.md` forbids.
- `wa_counts`: `period`, `name`, `total`, with primary key (`period`, `name`). The period is a Dublin day, an hour, a month, or `all` for the conversation-number counter, which the purge keeps.

  The reviews suggested `crm_daily_counts`. That table is summed by name in the Growth view (`server/staff.mjs:138`), so WhatsApp counters get their own table, with the same atomic upsert as `crmCountStatement` (`server/crm.mjs:384-387`).

**Indexes** (reliability-7):
- `wa_conversations`:
  - UNIQUE partial on `(contact_id, phone_number_id) WHERE state <> 'closed'` (section 5.3.3);
  - partial on `(last_at) WHERE state = 'bot' AND inbound_seq > answered_seq` (the pending scan);
  - partial on `next_escalation_at WHERE next_escalation_at IS NOT NULL`;
  - partial on `window_warn_at WHERE window_warn_at IS NOT NULL`;
  - partial on `last_at WHERE state <> 'closed'` (inbox and auto-close);
  - on `updated_at` (inbox change check).
- `wa_messages`:
  - on `(conversation_id, meta_ts)`;
  - on `(conversation_id, created_at)` (the "staff has answered" test, section 5.7.3);
  - partial on `sending_at WHERE status = 'sending'` (stuck rows; `created_at` would be wrong for a queued row that waited);
  - partial on `send_after WHERE status = 'queued'` (the queued sender);
  - partial on `(to_staff, sending_at) WHERE audience = 'staff'` (relay routing, section 5.13);
  - partial on `created_at WHERE conversation_id IS NULL` (the purge of staff rows that name no chat, section 5.9).

### 5.4 Conversation states and handoff

#### 5.4.1 States

| From | Event | To |
|---|---|---|
| (none) or `closed` | a customer message that needs an answer | a new conversation row, always in `bot` (section 5.3.3) |
| (none) or `closed` | a STOP | a new row in `closed`, holding the STOP and its confirmation |
| `bot` | AI, guardrail or code hands off; or the bot is off, paused, or the chat is on the old or an unknown number | `waiting_human`, through `handoff()` |
| `bot` or `human` | a reply to the customer fails or its delivery is unknown (section 5.3.5) | `waiting_human`, through `handoff()` |
| `human` | the assigned teammate loses `whatsapp` (section 5.4.8) | `waiting_human`, unassigned, through `handoff()` |
| `waiting_human` or `closed` | any `handoff()` call | no change, and nothing is queued |
| `bot` or `waiting_human` | staff clicks Take over (or sends TAKE), or sends a reply from Operations or the relay | `human`, assigned to that teammate |
| `human`, with another teammate | staff clicks Take over (or sends TAKE). A reply alone never moves it (section 5.4.3). | `human`, assigned to the new teammate |
| `human` or `waiting_human` | staff clicks Hand back to AI (or sends BACK). Offered only while the bot is on. | `bot` (with the resets below) |
| any | staff clicks Close (or sends CLOSE), or 7 days pass with no message | `closed` |

- The bot never replies in `waiting_human` or `human`. There is no silent timer that turns it back on.
- A customer typing HUMAN, "agent", "person" or the same in other common languages hands off at once (section 5.5.4).
- **`handoff(conversation, reason)`** is the only way into `waiting_human` (critic-r1-3). The runner, the sweep, the sender and `sendFailed` call it, whether the bot is on, off or paused. It is a guarded transition, so repeated calls are harmless (critic-r3-1). Its statements go in the caller's batch:
  - First, with `?h` a fresh UUID for this call: `UPDATE wa_conversations SET state = 'waiting_human', handoff_id = ?h, handoff_reason = ?, handoff_at = now, handoff_count = handoff_count + 1, next_escalation_at = ?, window_warn_at = ?`, and the claim fields NULL, `WHERE id = ? AND state IN ('bot', 'human')`. `assigned_to` is kept. Code computes the two timers from the `last_customer_at` the caller has read (section 5.7.4).
  - Every other statement is gated on `EXISTS (SELECT 1 FROM wa_conversations WHERE id = ? AND handoff_id = ?h)`, the same guard new messages use (section 5.3.3). A chat that is already `waiting_human`, or is `closed`, gets no new count, timer, notice or alert. Keys that carry `handoff_count` are built in SQL from the updated row.
  - The gated statements cancel the chat's queued `reply:` row, if any (section 5.4.2, step 4); insert the email alert job in `wa_jobs` and queue the staff WhatsApp alerts (sections 5.7.2 and 5.13); queue the customer's handoff notice, by reason (in hours, out of hours, the cap message, "please don't share this here", or the moved notice; the first automated message also carries the AI notice and privacy link, section 5.5.6); and queue the consent question when needed (section 5.4.5).
  - For the reasons "not delivered", "delivery unknown" and "unknown number", nothing is queued to the customer, now or by the ladder's 60-minute step (section 5.7.3; critic-r4-12): a further message would probably fail too, or cannot be sent. Staff are alerted as usual (my call).
  - For the reason "teammate removed" (section 5.4.8), `handoff()` also clears `assigned_to`, so the alert recipients get the chat. The customer is already talking to the team, so no handoff notice is queued (my call).
- **Hand back** (reliability-13, compliance-4, compliance-11) does all of this in one update:
  - sets `answered_seq = inbound_seq`, so only later messages are answered and messages staff already handled are never answered again;
  - sets `ai_context_from` = now, so the AI sees nothing from before the hand-back;
  - clears `ai_disclosed_at`, so the next automated message starts with the return notice;
  - resets `attempts`, the escalation fields (`escalation_step`, `next_escalation_at`, `window_warn_at`), the claim fields and `non_english`. `handoff_count` is kept, so later dedupe keys never collide (critic-r1-2).
- Messages that arrive in `waiting_human` or `human` still raise `inbound_seq`. The runner claims only `bot` chats. A staff reply or relayed text sets `answered_seq = inbound_seq` (section 5.4.3), which marks the end of an unanswered episode for the follow-up email (section 5.13).
- **Close** sets `closed_at`. Queued customer messages and ladder steps for it are cancelled.

#### 5.4.2 Processing one conversation (the runner)

It runs from `ctx.waitUntil` (fast path) or from the cron sweep (section 5.4.8).

**Releasing a claim** always means one update: `SET claim_id = NULL, claim_until = ?t WHERE id = ? AND claim_id = ?mine`. `?t` is now, or now plus the backoff after an Anthropic transient error or a retryable Meta refusal (sections 5.3.4 and 5.3.6). `handoff()`, Hand back and STOP clear the claim by setting both fields to NULL. Every predicate that reads `claim_until` treats NULL as free (critic-r2-5).

1. **Deadline.** 27 s after the webhook response (or after the start of the sweep's run for this chat). The claim lasts 45 s, longer than the 30 s `waitUntil` cap, so no second runner can claim while the first can still act (reliability-3).
2. **Debounce.** On the fast path, wait until 3 s after the newest pending message, so a burst is answered once. The cron picks only chats pending for more than 30 s.
3. **Claim**, one conditional `UPDATE ... RETURNING`:
   - `SET claim_id = ?mine, claim_until = now + 45 s, claimed_seq = inbound_seq, attempts = attempts + 1`
   - `WHERE id = ? AND state = 'bot' AND inbound_seq > answered_seq AND (claim_until IS NULL OR claim_until < now) AND attempts < 3`

   One row back means we won. `attempts` goes up inside the claim, so a runner that is killed still uses up a try (reliability-2). D1 runs writes one at a time, so only one runner wins.
4. **Existing reply row** (critic-r3-2). The claim's batch also reads the chat's newest `reply:` row that is `queued` or `sending`, if any:
   - `sending`, less than 60 s after its `sending_at`: release the claim and stop;
   - `sending`, older: move it to `unknown` and run `sendFailed` (section 5.3.4), then stop;
   - `queued` (Meta refused it with a retryable code, or step 13 left it for the next claim) with `seq = claimed_seq`: reuse it. Run the gates in step 5, then go straight to step 13 with this row. There is no new model call, no new reservation in steps 7 and 8, and no read receipt;
   - `queued` with `seq` below `claimed_seq` (the customer wrote again): cancel it with the reason "superseded" in the next batch, and go on. The new reply covers every pending turn.
5. **One read batch, then the gates.** The batch reads:
   - the `whatsapp`, `support` and `booking` settings;
   - the library version (entries come from the isolate cache, or one more query);
   - the health rows;
   - the contact's `blocked` flag;
   - the pending turns: `seq` above `answered_seq` and at most `claimed_seq`, at most 21 (one more than the limit in step 6);
   - the context turns since `MAX(ai_context_from, the start of this conversation)`, at most 12, ordered by `meta_ts`.

   Then, in order:
   - If the chat's `phone_number_id` is not the current number, the bot is off, or a health pause covers Claude or Meta, call `handoff()` and stop. The reason is the first that applies, in this order: "old number" or "unknown number", "bot off", "paused". In stage 2 the runner always stops here.
   - If the contact is blocked, set `answered_seq = claimed_seq`, release the claim and stop. Nothing is sent.
6. **Pre-checks over every pending turn** (section 5.5.4; critic-r2-2). Any match calls `handoff()` and stops. More than 20 pending turns also hands off, with the reason "many messages".
7. **Per-sender caps, then the fixed reply** (critic-r4-2). One batch reserves the per-sender hourly and daily counters (section 5.10). This happens before **any** runner reply, fixed replies included. If either is refused, hand off with the cap message and send nothing else. Then, if no pending turn has text (media, location, contacts or unsupported kinds), send the fixed "please type" reply as a direct send, without the model, and stop. Otherwise the model answers, and a turn without text reaches it only as "[<kind> not read]". Link codes are handled earlier, in the webhook (section 5.3.3, step 7).
8. **Reserve the AI call** (section 5.10): one batch reserves the daily AI-call counter. If it is refused, hand off with the cap message, without calling Claude.
9. **Read and typing** for the newest pending `wamid` (one fetch, 3 s timeout, started alongside the Claude call and never awaited before it). It is skipped unless a second slot is free at once after the Claude call holds its own (section 5.4.7). Only here, when the model will be called, so a chat that is handed off, paused or on the old number never shows blue ticks or "typing" (critic-r2-9).
10. **Filter** (section 5.5.4), then take a fetch slot (section 5.4.7) and **call Claude** with timeout = min(20 s, deadline − now − 12 s), where now is the moment the slot was taken. The 12 s keep room for the send in step 14 (a 10 s fetch) and its batches (critic-r4-7). If less than 5 s would be left for Claude, release the claim for the cron instead.
11. **Post-checks** (section 5.5.5).
12. **Re-read** `inbound_seq`.
    - If it is still `claimed_seq`, go on.
    - If it moved and at least 17 s remain (5 s for Claude and 12 s for the send), go round once more. Set `claimed_seq = inbound_seq` and `claim_until = now + 45 s`, `WHERE claim_id = ?mine AND state = 'bot'`. Read the new pending turns and run step 6 over them: any match hands off, and the first reply is dropped. Then reserve one more AI call and run steps 10 and 11 again.
    - Otherwise release the claim and leave the chat for the cron.
13. **Commit, budget and outbox** in one batch, in that order (section 5.3.4). Take a fetch slot first (section 5.4.7). If fewer than 12 s remain before the deadline, or the slot has not come by then, do not send now: insert the reply as `queued` (no commit, no budget, `counted = 0`), release the claim with no backoff, and stop. The next claim reuses it (step 4), so a slow call never leaves a row `sending` past the `waitUntil` cap (critic-r4-7). A reused row goes through the queued-send batch instead of an insert, and its budget statement runs only if its `counted` is 0. Send only if the outbox row was inserted or moved. If the commit changed no row (for example after Take over or STOP), release the claim and stop: nothing is sent. If the budget refused it, call `handoff()` without sending.
14. **Send.** Any outcome other than HTTP 2xx follows the table in section 5.3.4. On HTTP 2xx, one batch, `WHERE claim_id = ?mine`:
    - store the `wamid`;
    - set `answered_seq = claimed_seq` and release the claim;
    - reset `attempts` to 0;
    - update `last_preview` and `last_at`.

"Pending" always means `inbound_seq > answered_seq`, never a timestamp (reliability-1). The prompt still orders turns by Meta's timestamp. A message that arrives between the re-read and the release keeps `inbound_seq` ahead, so the next run answers it.

After 3 attempts, the sweep calls `handoff()`, whose notice reads "Thanks, a member of our team will reply." The predicate is `state = 'bot' AND attempts >= 3 AND inbound_seq > answered_seq AND (claim_until IS NULL OR claim_until < now)` (critic-r2-5).

#### 5.4.3 The commit check before every send

Right before any send, one conditional `UPDATE ... SET commit_at = now` runs (reliability-3). The send goes ahead only if exactly 1 row changed (section 5.3.4).

**Rules for every message to a customer** (reliability-4):
- Every free-form message needs the window open, checked on the server: `now < last_customer_at + 24 h − 10 min`. Only templates are exempt.
- It goes from the conversation's stored `phone_number_id`, which must be the current or the old number id.
- **Opt-out** (critic-r2-3). Every message except the STOP confirmation needs `contact.opted_out_at IS NULL OR last_customer_at > opted_out_at`: after a STOP, nothing goes until the person writes again. Proactive messages (ladder steps, the consent question) also need `opted_out_at IS NULL`. A template needs a YES in that conversation, later than any opt-out (`consent_yes_at`, section 5.4.4).

| Message | Extra predicate |
|---|---|
| AI reply, "please type", the non-English line | `state = 'bot' AND claim_id = ?mine AND claim_until > now AND inbound_seq = ?claimed_seq AND phone_number_id = ?current` |
| Handoff notice (any variant), consent question | `state = 'waiting_human' AND handoff_count = ?n` |
| 60-minute follow-up | the same, `AND escalation_step = ?step` |
| STOP confirmation | the contact is still opted out from this STOP's episode: `opted_out_at >= ?this_stop AND COALESCE(last_inbound_at, '') < ?this_stop`, in any state. A second STOP in the same episode therefore does not cancel it. The only message exempt from the opt-out rule. |
| Link done | the contact's `linked_at = ?this_link`, in any state |
| Staff reply from Operations | `state <> 'closed' AND (state <> 'human' OR assigned_to = ?me)`. It sets `state = 'human'`, `assigned_to = ?me` and `answered_seq = inbound_seq`. A chat with another teammate needs Take over first (critic-r2-4). |
| Relayed text (section 5.13) | the same, with the author as `?me`, plus: the author's `wa_staff_phones` row exists and is verified, and the author passes the staff access rule below. It also makes the chat the author's current chat. |
| Template, sent by staff outside the window | `state <> 'closed'`, and this conversation's `consent_yes_at` is set and later than any opt-out (section 5.4.4). No window rule. |

**Staff access rule** (critic-r4-5). A teammate still has `whatsapp` only if they are an owner in `GRADHARBOUR_OWNER_EMAIL`, or an enabled admin in `booking_access`, and in both cases not on `GRADHARBOUR_RETIRED_OPERATOR_EMAILS`. This is the rule `operationsRole` (`server/staff.mjs:47-53`) and `accountIdentity` (`server/common.mjs:80-85`) apply. Code works out the env part before the batch and binds it; SQL adds `EXISTS (SELECT 1 FROM booking_access WHERE email = ? AND enabled = 1 AND role = 'admin')` for a non-owner. Every relay action and every commit for a message to a staff phone uses it, for the author or the recipient.

**Messages to staff phones** (section 5.13) need the phone still verified and its teammate to pass the staff access rule. Free-form ones need the teammate's own 24-hour window open instead of the customer's: `now < last_inbound_at + 24 h − 10 min` and `window_number_id` = the current number id, because staff messages always go from the current id (critic-r4-11). The `staff_alert` template needs no window:

| Message | Extra predicate |
|---|---|
| Staff alert, owner escalation | `state = 'waiting_human' AND handoff_count = ?n` |
| Window warning | `state IN ('waiting_human', 'human') AND last_customer_at = ?window`, the customer opt-out rule above, and staff has not answered (section 5.7.3) |
| Forward of a customer message | `state = 'human' AND assigned_to = ?teammate` |
| Forward nudge (`staff_alert` template) | the same, `AND` the phone's `last_inbound_at` is still the one in its key |
| Reply to a staff command, opt-out notice | none |
| "Removed" reply to a staff STOP | none. It is the only staff message exempt from the verified-phone, access and window checks: the phone row is already deleted, and the STOP has just opened the teammate's own window. It goes to `to_id` (section 5.13). |

While a commit is less than 15 s old, the inbox shows "AI reply going out now".

#### 5.4.4 STOP and opt-out

(compliance-7, critic-r2-3)
- STOP is handled in the webhook batch in any state (section 5.3.3, step 5). The contact gets one fixed confirmation per opt-out episode, and a repeated STOP gets none (critic-r4-2). The confirmation is the `stop-confirm` library entry: "You will not get any more messages from us here. If you write to us again, we will answer that message. Type HUMAN at any time to reach our team." It uses a count-only budget, so it goes even when the monthly budget is reached (section 5.10). Like every free-form message, it needs the window open, which the STOP itself has just opened.
- After STOP, nothing else goes to that contact until they write again, from the bot, the system or staff:
  - STOP cancels every queued customer message and clears any claim, so a reply claimed just before it cannot commit;
  - the opt-out rule in every commit (section 5.4.3) refuses the rest. Only a message already handed to Meta (status `sending`) can still arrive;
  - Operations shows "Opted out (STOP): nothing is sent until they write again", and the assigned relay teammate is told (section 5.13).
- When the person writes again, the bot or staff may answer. Proactive messages stay blocked: ladder steps, the 60-minute follow-up and the consent question. Templates need a new explicit YES in that conversation: `consent_yes_at > COALESCE(opted_out_at, '')`.
- A **Mark opted out** staff action records opt-outs made off WhatsApp, for example by email or phone (`opt_out_source = 'staff:<email>'`, `opted_out_at` = now). It has the same effect.
- Tests cover STOP in every state, a non-English stop word and the staff action. 50 STOPs from a contact with no open chat give one confirmation and one conversation row; a STOP, then a message, then a STOP gives two confirmations. After STOP: a reply claimed before it is not sent; a queued handoff notice, an Operations reply, a relayed text and link-done are refused; the relay teammate is told; every proactive path is blocked. A later customer message allows replies again.

#### 5.4.5 Consent to message after the window closes

(compliance-6, builder-3)
- At a handoff, compute when staff should have answered: the handoff time plus 60 **open** minutes (section 5.7.4).
- If that time is later than `last_customer_at + 20 h`, the bot asks for consent once in that conversation. The wording is the `consent-ask` library entry: "Our team may not reply before this chat's 24-hour reply window closes. Reply YES if we may message you here about this question after that. You can also email {company_email}."
- A plain YES (section 5.3.3) stores `consent_yes_at` and `consent_source` (the `wamid`) on the conversation. `consent_wording` holds the version of the wording that was sent. The YES covers this conversation only, as the question says (critic-r4-12).
- Staff may then send the approved, fact-free customer template in this conversation after the window closes (section 6, step 10): "We have an answer to your question. Reply here to see it." When the person replies, the window opens again and staff send the real answer.
- Without a YES, staff can reply by email if the chat is linked, or wait for the person to write again.
- The wording is approved as written (Deepak, 10 Dec 2026, Q6).

#### 5.4.6 Linking a chat to a customer

(compliance-1, my call)
1. Staff click **Link to a customer** and type an email.
2. If no customer account has that email, staff see "No account with this email."
3. If one exists:
   - the server creates a 6-digit code;
   - it stores only its SHA-256, with the contact id, in `wa_link_codes`, valid for 15 minutes with at most 5 tries;
   - it emails the code to the account's address through `server/notify.mjs` (section 5.7.2). The email says what the code is for and that the person should ignore it if they did not ask. It holds no phone number.
4. Staff send the `link-code-ask` library message in the chat: "We have emailed a code to that address. Please send it here."
5. When a later message from **this** contact holds the code, the webhook batch links the chat, in any state (section 5.3.3, step 7). It stores the body with the code removed and queues the `link-done` message ("Thanks, your chat is now linked to your account."). The code is never stored in clear, so it never reaches Claude.
6. If Resend is not configured, linking is unavailable. The code cannot go through the Gmail bridge, because the bridge renders jobs from stored rows (section 5.7.2), and the code is stored only as a hash.

Rules:
- Until a chat is linked, staff give no account-specific details on WhatsApp. The thread shows a banner: "Not linked: give no account details." On staff phones, every relay message about the chat says the same in its label (section 5.13; critic-r5-4).
- The link works one way, from the chat to the customer. Only `linked_email` is stored, on `wa_contacts`. No `wa_id`, BSUID, profile name or phone number is ever written to lead or customer records.
- `wa_*` data stays out of:
  - CRM exports (`server/crm-export.mjs`);
  - the Google Sheet sync (`/api/bridge/sheet`);
  - every `/api/agent/*` route.

  Checks assert this with a seeded contact (section 5.11).

#### 5.4.7 Per-invocation budget

(reliability-14)
- Each invocation passes a budget object that counts D1 queries and external fetches. It stops starting new work at 40 queries or 40 fetches, under the limit of 50.
- At most 3 conversations per invocation, oldest first, run in parallel with `Promise.allSettled`. If staging shows this exceeds the 10 ms CPU limit, the builder lowers it to 1 (section 8).
- **Open connections** (critic-r5-1). An invocation may hold at most 6 open connections at once (section 3). A fetch beyond that waits in a queue **[unverified]**, and its timeout would run while it waits. So the budget object also holds one **fetch limiter**, shared by every external fetch in the invocation: Claude, read receipts, Meta sends and Resend.
  - At most 5 fetches are open at once (my call: one under the limit, so another call, such as a Cache API read, is never stuck behind them). Slots go first come, first served.
  - Every fetch starts its timeout only once it holds a slot, so a timeout measures time on the wire, never time in a queue. A Meta send takes its slot before the batch that moves its row to `sending` (sections 5.3.4 and 5.4.2, step 13). A slot is freed only after the response body is read or cancelled, because an unread body may keep the connection open **[unverified]**.
  - Waiting counts against the caller's deadline (section 5.4.2, step 1). Each caller stops waiting at its latest start: 12 s before the deadline for a Meta send, 8 s for Resend (its 6 s timeout and a batch), and 17 s for Claude (section 5.4.2, step 10). A read receipt takes a slot only if one is free at once. In the sweep, the queued sender and Resend have no deadline, so they simply wait.
  - A caller that stops waiting makes no fetch, so nothing was sent. A queued row stays `queued` and a runner reply takes the near-deadline path (section 5.4.2, step 13): no try and no budget are used, and the row is never `unknown`. A Resend job releases its lease and gives back its try (section 5.7.2). Claude releases the claim for the cron (section 5.4.2, step 10).
- Time: in `waitUntil`, every step that ends in a send leaves at least 12 s before the 27 s deadline (sections 5.3.4 and 5.4.2).
- Settings, the library version and the counters are read once per invocation in one `db.batch()`, which counts as one query.

#### 5.4.8 The cron sweep

- Add `*/2 * * * *` to `triggers.crons` (`wrangler.jsonc:46`). The staging Worker (Q5) has its own `*/2` sweep and no Monday job. Cron triggers are counted per account, so the account then uses 4 of its 5: 2 on live, 1 on staging and 1 for `dsm-refresh-cron` (critic-r1-13).
- `scheduled()` (`server/worker.mjs:292-294`) branches on `controller.cron`. The Monday job runs only on `0 8 * * 1`.
- The sweep uses indexed queries with small `LIMIT`s and the per-invocation budget. In order:
  1. hand off chats whose attempts are used up;
  2. run pending `bot` chats (pending more than 30 s, at most 3). This also hands off chats when the bot is off, paused or on the old number;
  3. send due queued messages (section 5.3.4), and cancel waiting forwards older than 24 hours (section 5.13);
  4. run due escalation steps and window warnings (section 5.7.4);
  5. move rows stuck in `sending` to `unknown` and run `sendFailed` on each, once (section 5.3.4). A staff-audience row gets an email job, never a handoff;
  6. **staff access** (critic-r4-5, critic-r6-1): read the emails in `wa_staff_phones` and the distinct `assigned_to` of open chats, and check each against the staff access rule (section 5.4.3). For each person who fails it, one batch, in this order: inserts the leaving-steps email job only if their phone row is verified, then deletes their phone row, verified or not, which also clears their current chat (section 5.13); calls `handoff()` with the reason "teammate removed" on each `human` chat assigned to them; then clears `assigned_to` on all their other open chats, `bot` and `waiting_human` alike (Hand back keeps `assigned_to`, so a `bot` chat can still name them). After that batch the person is in neither list, so later ticks never find them again. This covers an owner taken out of `GRADHARBOUR_OWNER_EMAIL` and a person added to `GRADHARBOUR_RETIRED_OPERATOR_EMAILS`, which `updateStaffAccess` never sees;
  7. auto-close chats idle for 7 days;
  8. send due alert jobs and run their clean-ups, including the give-up and the `alerts` health row (section 5.7.2);
  9. once a day, alert owners if refused webhook requests exceeded 5 in any hour;
  10. once per Dublin day, after 03:00, guarded by a `wa_counts` row: the retention purge (section 5.9) in chunks of at most 200 rows per tick, deleting early statuses older than 2 days and `wa_counts` rows older than 40 days (never the `all` counter). The first such run of each Dublin month also inserts one `staff` reminder job for each verified phone's teammate: "Clear your WhatsApp chat with the GradHarbour number and run a new backup, as the staff note says." (section 5.9; critic-r5-3).
- A check asserts that a sweep with nothing to do runs a fixed, small number of indexed queries (`EXPLAIN QUERY PLAN` in `node:sqlite`).

### 5.5 AI replies and guardrails

#### 5.5.1 Engine

- Claude over plain `fetch` to `POST https://api.anthropic.com/v1/messages`. Raw HTTP is used on purpose: the Worker is concatenated plain modules with no npm runtime dependencies (`server/build.mjs:63`), so the SDK cannot be used.
- The model is a setting. The default is `claude-haiku-5-5`. `claude-sonnet-5-5` is a one-setting upgrade.
- The request:
  - `output_config: { effort: 'low', format: <JSON schema> }`. Haiku 5.5's default effort is `medium`.
  - Adaptive thinking stays at its default.
  - `cache_control` on the library block.
  - No tools and no prefill.
  - `max_tokens` large enough for a 1,000-character reply plus the JSON.
- Check `stop_reason` before reading the content. `refusal` hands off, because Haiku 5.5 has no server-side fallback.
- The builder confirms the exact fields and the `anthropic-version` header against the claude-api skill before coding.

#### 5.5.2 What the model sees

- A fixed rules block in code:
  - GradHarbour's role; Ireland only;
  - no visa advice;
  - never state prices, promise jobs or say applications are automated;
  - answer only from the library, and use only numbers that appear in the library;
  - hand off when unsure;
  - reply in English only;
  - plain text, 1,000 characters at most.
- The services that are on sale in code and published in the library (section 5.2.3).
- The published `bot` entries, with placeholders filled, sorted by id.
- Today's date and the support hours, in Dublin time.
- The filtered turns (section 5.5.4), as text only, from the hand-back point at the earliest.
- It never sees the phone number, `wa_id`, BSUID, profile name or linked email.
- There are no tools, so a hijacked prompt has nothing to read or run.

#### 5.5.3 Output schema

`{reply, handoff, reason, topic, confidence, customer_language, sources}`
- `topic` comes from a fixed list. The builder finalises it: for example `services`, `booking`, `how-it-works`, `data`, `refunds`, `prices`, `visa`, `complaint`, `account`, `greeting`, `manipulation`, `other`.
- `confidence` is `high`, `medium` or `low`.
- `customer_language` is an ISO code.
- `sources` are library ids, checked against the published ids.
- `reason` is shown to staff only.

#### 5.5.4 The sensitive-content filter and the pre-checks

**Content categories.** These are the kinds of content the pre-checks hand off on and the filter keeps away from Claude (compliance-4):
- identifiers: card numbers (13 to 19 digits that pass the Luhn check), IBANs, PPSNs, and passport, IRP or GNIB numbers found by a keyword nearby;
- special-category words: health, disability, religion, convictions;
- a request for a person: HUMAN, "agent", "person" and the same in common languages;
- complaint, refund or billing words: reuse the pattern at `server/staff.mjs:314`;
- visa, stamp, permit, IRP or immigration;
- legal, GDPR or "delete my data". The handoff reason is "data request", and this is one of the ways to ask for deletion (section 5.9);
- a request to change an email or phone number;
- the `match` words of any published entry with `bot_mode: handoff`.

The builder writes each pattern and word list with tests.

**Storing.** Identifiers are masked before the message is stored, so they never reach D1 or Claude in clear. The stored body reads, for example, "[card number removed]". Special-category text is kept for staff, so they can help, and the turn is flagged `sensitive` (my call).

**One filter, before any model call** (compliance-4, compliance-13). It runs for the bot and for Suggest a reply, over every turn that would be sent. Every turn that matches a content category is dropped. So visa, complaint and data-request turns never reach Claude, as older turns in the bot's context or through Suggest.

**Pre-checks** (critic-r2-2). They run over **every** pending turn (`seq` above `answered_seq`, up to `claimed_seq`), not only the newest. Code hands off before calling the model when any pending turn:
- matches a content category. For identifiers and special-category words, the handoff notice is the fixed "please don't share this here" message;
- is more than 30 minutes old (reliability-4).

They run before the fixed "please type" reply, and again over the new turns in the runner's extra round (section 5.4.2, steps 6 and 12). So "HUMAN" then "?", "please delete my data" then "thanks", or "HUMAN" plus an image all hand off. After the pre-checks no pending turn matches a category, so the filter drops only older context turns. A health pause for Claude hands off earlier, at the runner's gate (step 5). When no pending turn has text, the fixed "please type" reply goes without the model (step 7).

**Language** (my call; builder-4 asked for Deepak's decision, which is now follow-up F2 in section 7). The bot replies in English only, which keeps every English word list valid.
- If code sees a non-Latin script, or the model reports a `customer_language` other than English, the model's reply is not sent.
- Instead, the bot sends one fixed line: "We reply in English. Type HUMAN for our team." It carries a fixed translation when the language is one on the list in section 5.5.6.
- If the next message is still not in English, the chat is handed off. The count is `non_english` on the conversation, reset after an English answer.
- HUMAN and stop words are still recognised in common languages.
- The reviewers differed: compliance-11 and -12 wanted fixed translations for a short list of languages. The notices get them (section 5.5.6); replies stay English only.

#### 5.5.5 Post-checks

Code hands off when:
- the JSON is invalid;
- `stop_reason` is not `end_turn` (this includes `refusal` and `max_tokens`);
- `customer_language` is not English (handled as above);
- confidence is low;
- `sources` is empty or holds an id that is not published;
- the reply contains a money pattern, a link outside the allowlist or promise words, fails `copyProblems(reply, 'whatsapp')`, or is over 1,000 characters;
- **any digit or percentage in the reply does not appear in a cited entry or a filled placeholder value** (compliance-12). This covers times, durations, counts and rates;
- the topic is one marked "code facts changed" and not yet acknowledged (section 5.2.10);
- this is the second manipulation attempt in a conversation (topic `manipulation`);
- the API has run out of credit or hits another account-wide error. A transient error or a timeout is retried with backoff first, and the sweep hands off after 3 attempts (section 5.3.6).

The model may add a handoff, but code never removes one.

#### 5.5.6 Telling people it is an AI

(compliance-11, compliance-3, my call)
- **The first automated message of every conversation**, whatever its kind, starts with a notice. That covers an AI reply, "please type", the non-English line, any handoff notice and the cap message. EU AI Act Art. 50 asks for disclosure at the first interaction at the latest.
  - While the bot is on: the `ai-notice` entry: "Hi, this is GradHarbour's AI assistant. I answer from our published information. Type HUMAN at any time to reach our team. Privacy: {site}/privacy".
  - While the bot is off (all of stage 2, or when an owner turns it off): the `ack-notice` entry: "Thanks for your message to GradHarbour. Privacy: {site}/privacy". No AI is involved then, so it only gives the privacy link.
- **After every hand-back**, the first automated message starts with the shorter `ai-notice-return` entry: "You're back with GradHarbour's AI assistant. Type HUMAN for our team."
- **Translations.** The three notices and the non-English line carry fixed translations for a short list of languages: the languages of the HUMAN and stop-word lists, at most 6. The builder lists them in the stage 3 PR. Each translation is checked by a fluent speaker before publish, and the owner ticks that it was. When code (from the script) or the model (`customer_language`) has identified a listed language before the notice goes out, the English notice is followed by the translation. Otherwise it is English only.
- `ai_disclosed_at` is set in the batch that sends the notice. It is cleared on hand-back, and a new conversation row starts empty. Two messages racing can both carry the notice, which is harmless.
- **No notice yet** (critic-r4-12). A chat whose handoff sends the customer nothing (for example one from the unknown-id gap, section 5.3.3) has had no automated message. So a staff reply or relayed text to a chat with `ai_disclosed_at` NULL starts with the `ack-notice`, which carries the privacy link, and sets `ai_disclosed_at`.
- The builder keeps the words "bot" and "automat" out of every customer-facing text. The `whatsapp` copy rules enforce it (section 5.2.5).

#### 5.5.7 Out of hours

The bot still answers. A handoff tells the person honestly when the team will reply, using the support hours (section 5.7). The out-of-hours handoff text uses `{next_open}`.

#### 5.5.8 Staff draft help: Suggest a reply

This is my call. Suggest runs on demand only, to keep costs down.
- A "Suggest a reply" button in the inbox asks the same engine for a draft. The draft is never sent on its own.
- **Filter:** the same filter as the bot (section 5.5.4) runs over the last 12 turns. Matching turns are dropped. If the newest customer turn is dropped, Suggest is refused with the category: "Suggest is off: the latest message is about visas. Please reply yourself."
- **Post-checks** run on the draft. Any failures are shown to staff above the draft, before they send. A failed draft is never shown without its warnings.
- Each Suggest reserves one AI call from the daily cap (section 5.10).
- Tests in `server/check-whatsapp-agent.mjs` cover the filter, the refusal and the draft warnings.

### 5.6 The staff inbox in Operations

- **Where:** a new panel `<section class="portal-panel" id="whatsapp" data-need="whatsapp" hidden>`, inserted between `dist/staff.html:143` (`<div class="s-view" id="messages">`) and `:144` (`#enquiries`), with a new `dist/staff-whatsapp.js`. The Messages view has no `data-need` (`dist/staff.html:52`), so the panel needs its own, or Bookings staff would see it (citations-11).
- **List:** each row shows:
  - the chat number "#<num>" and the contact label (profile name, or "WhatsApp contact");
  - `last_preview`;
  - a state chip (AI, Needs a person, With a teammate, Closed);
  - a waiting timer;
  - the hours left in the 24-hour window;
  - flags: not linked, opted out, on the old number, number not set up, delivery unknown, not delivered, waiting to retry.
- **Thread:** each message shows who wrote it (Customer, AI, or the teammate's name, with "via WhatsApp" for relayed texts). AI messages show their sources. The handoff reason appears at the handoff point.
- **Actions:**
  - Take over, Close, and Hand back to AI (shown only while the bot is on). Take over on a chat with another teammate asks "Take over from <name>?" first.
  - Reply. Only inside the window, only when the conversation's `phone_number_id` is the current or the old number id, only after Take over when the chat is with another teammate, and after STOP only once the person has written again (section 5.4.3). A reply that holds a card, bank or ID number (the identifier patterns in section 5.5.4) is refused with "Card, bank and ID numbers cannot go on WhatsApp.", so it is never stored or sent (critic-r4-4).
  - Send template. Only outside the window, only approved templates, and only in a conversation whose YES came after any opt-out (section 5.4.5).
  - Suggest a reply.
  - Link to a customer (section 5.4.6).
  - Mark opted out.
  - Block.
  - Delete this contact. Owner-only, using the `delete` permission (section 5.9).
- **Banners:**
  - the WhatsApp health state, including "Alert emails are failing" (the `alerts` row, section 5.7.2);
  - "AI reply going out now";
  - "Not linked: give no account details".
- **My WhatsApp** (section 5.13): connect or remove the teammate's own phone for the staff relay. Owners also see every teammate's connected phone and can remove it.
- **Staff guide:** a line in the panel and in `docs/WHATSAPP.md`: never ask for ID numbers, card or bank numbers on WhatsApp (compliance-13).
- **Refreshing** (reliability-7):
  - Every 20 seconds while the panel is open and the page is visible. Polling skips while `document.hidden`, as `dist/staff-command.js:204` does.
  - Each poll asks only for `MAX(updated_at)`. The list is fetched only when that changes.
  - The Messages tab shows a count of chats that need a person, only to people with `whatsapp`.
- **Phones:** it works one-handed on a phone.
- **Activity log** (citations-12): the activity log is described at `server/common.mjs:175-185` and `docs/AGENT-LINK.md:148-162`. Staff writes are logged automatically by `trackRequest` (`server/worker.mjs:106`, `server/activity.mjs:33-51`) as "METHOD path", unless the handler logs its own row. So each WhatsApp and Knowledge staff handler calls `auditStaff` (`server/staff.mjs:2-4`) with a plain label and the conversation or entry id only. No message text and no phone number go into the log.

### 5.7 Alerts and escalation

#### 5.7.1 Settings

Two new keys are added to `CRM_SETTING_KEYS` (`server/crm.mjs:31`), with defaults in `CRM_DEFAULTS`. They are validated in `crmCleanSetting` (`server/crm.mjs:87`) and edited in Settings, which is owner-only.

- `support` (drift-8):
  - `hours`: per weekday, in Dublin time. Default Monday to Friday, 10:00 to 18:00; closed at weekends and on Irish public holidays (Deepak, 10 Dec 2026, Q6).
  - `replyTime`: the email reply promise. Default "within two working days", today's site text.

  `{support_hours}`, `{reply_time}`, the escalation timers and the out-of-hours messages all read it.
- `whatsapp`:
  - the bot on or off (default off);
  - the alert recipients: team emails, kept only while they pass the staff access rule (section 5.4.3). `crmAlertRecipients` (`server/crm.mjs:767-771`) cannot be used as it is: it builds on `crmTeam` (`server/crm.mjs:73-85`), which includes Bookings, and its owner fallback does not drop retired owners. So a new `waAlertRecipients` applies the rule, at send and render time too (critic-r4-12). Empty, or nobody left, means the owners who pass it, the default (Deepak, 10 Dec 2026, Q6). Recipients with a connected phone also get WhatsApp alerts (section 5.13);
  - the escalation minutes (default 15 and 60);
  - the alert daily cap (default 20);
  - the caps and the monthly budget (section 5.10);
  - the model.

#### 5.7.2 Alert channel

Every alert email is first inserted as a `wa_jobs` row (section 5.3.8), then sent (reliability-15, citations-2, citations-3, critic-r2-1, my call). `crm_jobs` is not used: its `topic` CHECK would refuse the insert and roll back the batch around it (section 5.3.8).

1. **Insert.** The batch that decides the alert (the webhook batch, `handoff()`, the runner or the sweep) runs two statements:
   - a reserve on the daily alert counter (section 5.10): `whatsapp.alertDailyCap` for `conversation` and `forward` jobs, 5 for `account` jobs. It runs only when no job with the same `dedupe` exists;
   - `INSERT ... ON CONFLICT(dedupe) DO NOTHING`, only if the reserve changed a row (`changes()`, as in section 5.3.4).

   A refused reserve leaves the alert on the Operations badge only, and never fails the batch. This is the only cap on alert emails; `crmJob`'s `cap` is not used. `staff` jobs take no reserve: each comes from a rare action (the removal of a connected phone, Delete this contact) or the monthly reminder, and none may be dropped.
   - Topics and keys:
     - `conversation` (`ref_id` = conversation id): ladder alerts keyed `wa-alert:<conversation>:<handoff_count>:<step>`, and window warnings keyed `wa-warn:<conversation>:<last_customer_at>` (critic-r3-3). Each takes `:<email>` at the end for a job with one `recipient`. The `handoff_count` makes a second handoff after a hand-back alert again (critic-r1-2). Done jobs are kept 30 days, so a key without it would block the second alert.
     - `account` (`ref_id` = `wa_events` id, key `wa-account:<event>`; the unknown-id variant is in section 5.3.3).
     - `forward` (`ref_id` = conversation id, key `wa-fwd:<conversation>:<email>:<answered_seq>`, section 5.13).
     - `staff` (critic-r5-3; `recipient` set; `ref_id` = the chat number for a delete notice, else empty): the leaving steps, keyed `wa-leave:<email>:<verified_at>` from the deleted phone row, so a repeat is a no-op (section 5.13; critic-r6-1); delete notices, keyed `wa-erase:<num>:<email>` (section 5.9); and the monthly reminder, keyed `wa-clear:<email>:<Dublin month>` (section 5.4.8). Each has fixed text chosen by its key's prefix, so the render needs no other row.
   - `not_before` = the next opening time for out-of-hours ladder alerts and `forward` jobs, otherwise now. Window warnings go at once (section 5.7.3).
2. **Render.** `waRenderJob` in `server/notify.mjs`, modelled on `crmRenderAlert` (`server/crm.mjs:773-795`), reads the current record when the job is sent. Resend and the bridge both use it.
   - It skips a job that no longer applies: a ladder alert when the chat is no longer `waiting_human` with the same `handoff_count`; a window warning when `last_customer_at` has moved or staff has answered (section 5.7.3); a `forward` job when the chat is no longer `human` with that teammate, or staff has answered.
   - It leaves out each recipient who fails the staff access rule (section 5.4.3; critic-r4-5), so a removed or retired teammate gets no alert, warning or follow-up email. `staff` jobs are exempt: the leaving steps and delete notices must reach people who have lost access too.
   - It leaves out each recipient whose WhatsApp copy of the same alert (the outbox row whose key is the job key with the recipient and without the `wa-` prefix) is `sent` or later, `failed`, `unknown` or `cancelled` (section 5.13). A failed, unknown or cancelled WhatsApp alert gets its own email job instead. The queued sender runs before alert jobs in the same pass, so the status is usually known. If every recipient is left out, the job is skipped.
   - It holds only the chat number, the topic, the waiting time and a link to `<crmSite origin>/staff#whatsapp`, or for a `staff` job its fixed text and the chat number. It never holds message text or the phone number.
3. **Send through Resend first.** `server/notify.mjs` is a new sender that does not depend on the sign-in settings. Today's `accountEmailSend` cannot be used:
   - it sends only sign-in code emails;
   - its settings (`accountEmailSettings`, `server/account-email.mjs:49-59`) are null unless all of email sign-in is configured;
   - it builds `from` from the request URL, which a cron run does not have.

   The new sender:
   - reads `GRADHARBOUR_RESEND_KEY`, checked with `ACCOUNT_EMAIL_RESEND_KEY` (`server/account-email.mjs:37`);
   - sends to `ACCOUNT_EMAIL_RESEND` (`server/account-email.mjs:36`) from `GRADHARBOUR_ALERT_FROM` (section 5.3.1), or, when that is empty, from `noreply@` the host of `crmSite(env).origin` (`server/crm.mjs:606-615`). On staging that host is a `workers.dev` address, from which Resend would refuse to send, because Resend sends only from a verified domain **[unverified]** (critic-r4-9);
   - uses `redirect: 'manual'` and `AbortSignal.timeout(6000)`, as at `server/account-email.mjs:167-169`. The timeout starts only once the fetch holds a slot in the fetch limiter (section 5.4.7);
   - never logs the address.

   `waitUntil` and the sweep lease up to 3 due jobs (`done_at IS NULL AND not_before <= now AND resend_tries < ?max`, lease free) with a 2-minute lease and `resend_tries + 1`, like the bridge's claim (`server/crm.mjs:653-659`). They render each job, send it, and mark it done with the result `resend`. Each channel counts its own tries (critic-r3-4):
   - `?max` is 1 while the bridge is on (`crmBridgeOn`, `server/crm.mjs:446-448`), and 3 while it is off. So when Resend refuses, for example because its daily quota is used up, a burst of webhooks cannot spend the bridge's tries.
   - A failure stores the error and releases the lease. While Resend may try again, it also sets `not_before` = now + 2, then 4 minutes.
   - A leased job that gets no fetch slot by its latest start (section 5.4.7) was never sent. It releases its lease and gives back its try (`resend_tries - 1`, `WHERE lease_id = ?mine`), so waiting never uses up its only try while the bridge is on (critic-r5-1).
4. **Fallback through the Gmail bridge.** Only Worker code changes. The bridge script sends any mail job from its payload (`docs/crm-bridge.gs:88,115-117`).
   - `crmBridgeClaim` also leases due WhatsApp jobs with its own 10-minute lease and `bridge_tries + 1`. They come after the CRM mail jobs and before the weekly updates, within the same Gmail limit, the way weekly updates are added (`server/crm.mjs:673-675`; `crmBridgeWeekly`, `server/customer-links.mjs:202-219`).
   - It takes only jobs with `bridge_tries < 3` that Resend has already tried (`resend_tries >= 1`), or any due job when Resend is not configured, so Resend stays first.
   - Each goes out as `{ id: 'a-' + id, kind: 'mail', topic: 'whatsapp-alert', to, replyTo, subject, text }`.
   - `crmBridgeDone` passes ids that start with `a-` to a new `waJobDone`, as it passes `w-` ids to `crmWeeklyDone` (`server/crm.mjs:689`; `server/customer-links.mjs:221-237`). It marks the job done with the result `gmail`, or stores the error and releases the lease.
   - The bridge runs every 5 minutes (`docs/crm-bridge.gs:3`) and only when `GRADHARBOUR_BRIDGE_KEY` is set (`crmBridgeOn`, `server/crm.mjs:446-448`). **The fallback can be up to about 5 minutes late.**
   - The bridge's low-quota skip (`server/crm.mjs:641-644`) and its 2-day, 5-try and 30-day clean-ups (`server/crm.mjs:631-635`) touch only `crm_jobs`. So they never drop an out-of-hours alert, the owner escalation or a window warning (critic-r1-5). With a low Gmail quota the bridge simply leases fewer WhatsApp jobs.
   - Resend first with the bridge as fallback is the accepted default (Deepak, 10 Dec 2026, Q10). Whether the bridge is on in live is still checked in section 6, step 14(b).
5. The sweep does the clean-ups for `wa_jobs`:
   - a job whose `not_before` is more than 2 days old is marked not sent;
   - a job is given up when every configured channel has used its tries (Resend 1 or 3, the bridge 3), or no channel is configured. It is marked done with the result `failed`;
   - a give-up, or a due job still unsent 30 minutes after its `not_before` (for example a bridge that is on but not running), sets the `alerts` row in `wa_health` (section 5.3.6). Operations shows "Alert emails are failing" until a later job is sent, which clears the row (critic-r3-4);
   - done jobs are deleted after 30 days.

Resend's free plan allows 100 emails a day and 3,000 a month **[unverified]**, shared with sign-in codes. The daily caps protect it.

#### 5.7.3 Escalation ladder

Times are in **open minutes**: minutes inside the support hours (section 5.7.4).

| When | What happens |
|---|---|
| Handoff, inside hours | The customer is told a teammate will reply shortly. Recipients are alerted. The consent question is asked if needed (section 5.4.5). |
| Handoff, outside hours | The customer is told the team replies from `{next_open}`. The alert job waits until then. The consent question is asked if needed. |
| 15 open minutes after handoff, not taken | Every owner is alerted. |
| 60 open minutes after handoff, inside the window, not opted out, and the handoff reason is not "not delivered", "delivery unknown", "unknown number" or "teammate removed" (section 5.4.1) | The customer is told again and offered email or the booking link. |
| Window warning (below) | Staff are warned that the window closes soon. |

**The window warning fires whatever the hours** (compliance-6). It fires at the earlier of two times: 4 hours before the window closes, or 30 minutes before the last open minute before the window closes. A warning outside hours is still sent, by email and to connected staff phones.
- It belongs to one window, not one handoff (critic-r3-3). Every customer message in `waiting_human` or `human` moves it to the new window (section 5.3.3, step 4), and its keys carry `last_customer_at` (sections 5.3.4 and 5.7.2). So it fires once for each window that is about to close unanswered.
- It goes to the assigned teammate in `human`. In `waiting_human` it goes to the alert recipients, and to the assigned teammate if there is one.
- It is skipped when staff has answered. **Staff has answered** means: the chat's newest customer-audience row by `created_at`, ignoring `cancelled`, `failed` and `unknown` rows, was written by staff. The sweep, the WhatsApp commit (section 5.4.3) and the email render all use this one test.

Every alert in this ladder goes by email (section 5.7.2) and, for recipients with a connected phone, as a WhatsApp message to that phone (section 5.13).

#### 5.7.4 Timers

(reliability-11)
- When the state changes, compute and store absolute UTC times: `next_escalation_at` for the next ladder step and `window_warn_at`. A customer message in `waiting_human` or `human` recomputes `window_warn_at` from its own `meta_ts` (section 5.3.3, step 4; critic-r3-3).
- Open minutes are added with `dublinParts` and `dublinToUtc` (`server/funnel.mjs:99-114`). A day is closed when:
  - it is an Irish public holiday (`irishPublicHolidays`, `server/funnel.mjs:135`);
  - it is a `booking.blocked` date (as `introCallClosed`, `server/funnel.mjs:162-164`);
  - or it has no support hours.
- Never use `Date#getHours()`: Workers run in UTC.
- The sweep fires `WHERE next_escalation_at <= now AND escalation_step = ?n`, raising the step in the same `UPDATE`. A skipped tick catches up once and never fires twice.
- Window warnings fire `WHERE window_warn_at <= now AND state IN ('waiting_human', 'human')`, clearing `window_warn_at` in the same `UPDATE ... RETURNING`. So each window warns once, and a later customer message sets a new time.
- Checks run across both DST Sundays, on 25 Dec, and across a closing time inside the 15 minutes.
- Irish public holidays are closed days, and there is no weekend cover (Deepak, 10 Dec 2026, Q6). The out-of-hours notice gives `{next_open}`.

### 5.8 The number as one setting, and the move to the new number

**Now, in stage 1a:**
- Relax `server/check-site-address.mjs:112` from `+353` plus 9 digits to any E.164 number. `server/public.mjs:9` already accepts any E.164.
- **Remove the second home of the number** (citations-7, drift-19):
  - delete `whatsappNumber` from `dist/funnel-config.js:7-8`;
  - delete the override branch in `dist/book-call.js:290-300`, so the page uses only `/api/site-info`;
  - update `docs/FUNNEL.md:22`;
  - change `server/check-funnel-growth.mjs:282` to assert the field is absent.
- **Display number.** `/api/site-info` returns only `whatsappUrl` today (`server/public.mjs:8-12`). Add a `whatsappNumber` display field to `siteSettings`, formatted on the server from the var: +353 numbers as `+353 NN NNN NNNN`, others as plain E.164 (my call). `{whatsapp_number}`, the staff screens and the alerts use it.
- Everything shown to people reads the number from `GRADHARBOUR_WHATSAPP_NUMBER`: site links through `/api/site-info`, library placeholders, staff screens and alert emails.
- From stage 2, each conversation stores the `phone_number_id` it arrived on. **Sends always use the conversation's stored `phone_number_id`** (reliability-16). After a move, a chat on `WHATSAPP_OLD_PHONE_NUMBER_ID` is labelled "on the old number". The bot never answers there, but staff may still reply inside the window (section 5.3.3).
- Change the number in `wrangler.jsonc` through a PR. The file's values are re-applied on deploy. `keep_vars: true` keeps only settings added in the dashboard (`wrangler.jsonc:58`).

**Where the number lives, and who changes it**

| Place | Changed by | How |
|---|---|---|
| `wrangler.jsonc` vars (number, phone id, old phone id, account id) | Claude, in a PR approved by Deepak | One PR |
| Website footer, Contact and booking links | Automatic | Read from the var through `/api/site-info` |
| Knowledge library answers and system messages | Automatic | Placeholder |
| Staff templates and alert emails | Automatic | Placeholder |
| Meta: number registration, display name, business profile, webhook | Deepak, in Meta Business Suite | Runbook below |
| Google Business profile, social bios, email signatures, printed material | Deepak or Akshay | By hand |
| Contacts saved on staff phones | Each teammate | By hand |
| Staff relay phones (section 5.13) | Each teammate | Send one message, for example LIST, to the new number from the connected phone. That sets `window_number_id` to the new id and opens the teammate's own window with it, so alerts can go free-form. Until then they come as the `staff_alert` template. |
| `docs/FUNNEL.md:22` | Claude, in the stage 1a PR | Edit |

The drift check (section 5.2.8) fails CI if the number appears as literal text anywhere in its scope outside the allowlist.

**The Meta business profile and templates are kept free of facts** (drift-11, my call). The profile has the name, the website and the privacy link, with no hours, prices, phone numbers or service claims in the description. The customer template says only "We have an answer to your question. Reply here to see it." It is sent when the window is closed, so it must not claim a reply is already in the chat (critic-r1-6). The staff alert template says only "A GradHarbour chat needs you: #{{1}}. Reply here to see it." (section 5.13). The reviewer's other option, pushing profile fields from the library through the API, was not chosen, because it is more code for little gain.

**Moving to the new number (runbook).** The present number, +353 89 407 2044, goes live at stage 4 (section 4). This runbook is for the later move to the new number (Deepak, 10 Dec 2026, Q8). It closes no chats, so no bulk update of live rows is needed (critic-r1-7). The order matters: the Worker must know the new id before messages can arrive on it (critic-r3-5).
1. Deepak adds the new number to the same business portfolio and Messaging account at Meta. He sets the display name "GradHarbour" and verifies the number with the SMS or voice code **[unverified]**. He gives the builder its phone number id, and does not finish registration yet (step 4). If the new number is in use in the WhatsApp or WhatsApp Business app, section 6, step 13(b) applies to it first. The portfolio's 2-number limit (section 3) holds the present and the new number.
2. One PR sets `GRADHARBOUR_WHATSAPP_NUMBER` and `WHATSAPP_PHONE_NUMBER_ID` to the new number, and `WHATSAPP_OLD_PHONE_NUMBER_ID` to the present number's id.
3. After Deepak's written OK, deploy.
4. Deepak finishes registration: the 2FA PIN **[unverified]**, EU local storage **[unverified]** and the fact-free business profile. Then send a test message to each number and check the result in Operations. The app's webhook already points at the live Worker. That it carries every number of the Messaging account is **[unverified]**; the builder confirms it with this test.

   Whether Meta shows the id before registration, and whether adding a number registers it at once, is **[unverified]**. Either way no text is lost. A message that reaches the live Worker before step 3 takes the unknown-id path: it is stored, and the chat is handed to staff (section 5.3.3).
5. From then on, the old number takes the old-number path (section 5.3.3). The bot never answers there. Each conversation on it is handed off once with the `moved-notice` entry ("We have a new WhatsApp number: {whatsapp_number}. Please message us there."), and staff may still reply inside its window. Open chats close by the normal 7-day rule.
6. Templates carry over, because they belong to the Messaging account. The messaging limit is set per portfolio, so it carries over, and the new number's quality rating likely starts fresh (both partly confirmed). Whether customers see a separate chat is **[unverified]**. The new number gets its own `phone_number_id` (partly confirmed).
7. Keep the old number for at least 30 days. Meta does not allow deleting a number within 30 days of a paid message, and only in WhatsApp Manager (section 3). After that, one PR clears `WHATSAPP_OLD_PHONE_NUMBER_ID`, and after its deploy Deepak deletes the old number in WhatsApp Manager.
8. Tell customers about the new number only as free-form replies inside open 24-hour windows. A consent YES covers only the question it was given for (section 5.4.5), so no template is sent for the move. Never broadcast.
9. Each teammate saves the new number and messages it once from their connected phone (the table above).

### 5.9 Privacy, data and retention

**Data sent to Claude:** only filtered message text (section 5.5.4), the library and the date. There are no tools.

**Anthropic's terms:**
- No training on API data (Commercial Terms).
- Anthropic acts as GradHarbour's **processor** under its DPA (section B.2). The DPA is accepted with the Commercial Terms when Deepak creates the Anthropic account (section 6, step 11). The vendor list records the link and the acceptance date (critic-r1-18).
- The first draft said "sub-processor", which was wrong. The fact-check's DPA entry and its summary line both say processor (critic-r1-11).
- API data is deleted within 30 days. Flagged data can be kept longer for Anthropic's own policy enforcement, as the Privacy Center says. This is the tension with Meta's "no other purpose" wording (compliance-2). Deepak accepted the default for Q3 (Deepak, 10 Dec 2026): asking Anthropic for written confirmation, or zero data retention that covers flagged data, is one of the legal items stage 4 waits for.
- Do not use the Files or Batch APIs, feedback, or 30-day "Covered Models".

**`docs/WHATSAPP.md`** is new, written in stage 2. It holds:
- **The vendor list**, in the form Meta Platform Terms 5.a.iv can ask for. For each vendor: contact details, the data types, rough volumes, proof of the written agreement (the DPA link and the date it was accepted), and its sub-service providers. The vendors are:
  - Meta, for the Cloud API, and for the WhatsApp app on staff phones that receive relay alerts and forwards (section 5.13);
  - Anthropic;
  - Cloudflare;
  - Resend;
  - **Google**: the Gmail bridge and Apps Script carry alert emails as the fallback.
  - **Teammates' own chat backups** (critic-r4-10): relay chats go into the phone's normal WhatsApp backup, on Google Account (Android) or iCloud (iPhone). End-to-end encryption there is an option the user must turn on (confirmed in the fact-check's staff-relay section). Whether Google or Apple can read a backup without it is **[unverified]**. These are the teammates' own accounts, not our processors, so the list names them as places where relay text may be held.
- The remaining s.4.1(b) risk, for Anthropic and for the relay's forwards to teammates' phones, and the decision Deepak signs (Q3).
- **Drafts for Deepak (or a solicitor) to sign before stage 4** (compliance-14): a short DPIA, a legitimate-interest assessment for each purpose, and a record-of-processing (Art. 30) entry. Their retention text includes D1 Time Travel (section 3). The DPIA covers the staff relay: customer text reaches the phones and chat backups of the owners and admins who connected one, in alerts (up to 300 characters of the last message), forwards (up to 1,000) and their own relayed replies; these copies are cleared each month, so none is kept for more than about one month (critic-r5-3); the relay is not end-to-end encrypted, because Meta, our Worker and D1 see relayed text (contradicted in the fact-check's staff-relay section); whether a teammate's own account is a "third party" under s.4.1(b) is open; teammates' own numbers are personal data too, and the opt-in tick box needs a GDPR check as employee consent; a teammate whose WhatsApp account is outside the European Region may fall under the consumer terms' non-personal-use clause **[unverified]**.
- **A one-page staff note:** what the bot can and cannot do; Suggest a reply is a draft; never ask for ID or account numbers; give no account details before linking; how to mark an opt-out. This also covers AI literacy for staff. For the relay it adds:
  - use the relay for GradHarbour work only, never for private chats (WhatsApp Business terms, section 3; confirmed in the fact-check);
  - before connecting a phone, turn on end-to-end encrypted chat backup, or WhatsApp cloud storage once it is offered, or keep chat backup off;
  - on the 1st of each month, clear the chat with the GradHarbour number, then run a new backup so the old copy is replaced (critic-r5-3). An email reminds each connected teammate (section 5.4.8, step 10). So no copy on the phone or in its backup is kept for more than about one month, well inside `RETENTION_DAYS`. If WhatsApp lets a teammate turn on disappearing messages in a chat with a Cloud API business **[unverified]**, the note requires that instead, with a timer of 7 days or less (section 8);
  - when an email asks you to delete the messages about a chat, do it at once and back up again;
  - a chat labelled "not linked" gets no account details, even when the sender gives an email or a name; link it in Operations first (sections 5.4.6 and 5.13; critic-r5-4);
  - keep the phone locked with a PIN or biometrics; never forward or screenshot relay messages;
  - never describe the relay as end-to-end encrypted;
  - on leaving the team, delete the business number's chat, run a new backup so the old copy is replaced, and remove the phone in Operations. Every removal of a connected phone emails these steps once (section 5.13).
- **The erasure list:** the other places to erase, such as Meta's contact book by BSUID **[unverified]**, Anthropic's retention, relay copies on the phones of owners and admins who connected one and in their chat backups (cleared monthly under the staff note; Delete this contact emails each teammate who was sent something about the chat to delete it and back up again, below), D1 Time Travel copies (up to 7 days, section 3), and release database exports (Q4).

**Privacy PR. This is mandatory: stage 4 is blocked until it is merged** (compliance-3, drift-4, my call). It updates:
- `dist/privacy.html` with:
  - the controller's identity and contact details (Q3);
  - the lawful basis per purpose;
  - the US transfer safeguard (SCCs or the Data Privacy Framework);
  - Meta's role (processor for the Cloud API, independent controller for some data);
  - Anthropic as processor;
  - that owners and admins who connected their own WhatsApp get chat alerts, with part of the customer's last message, and forwards of the customer's messages on that phone (section 5.13); that these copies are cleared each month, so none is kept for more than about one month; and that a deletion request also asks each of them to delete theirs. It never calls this end-to-end encrypted;
  - the WhatsApp retention period, and that deleted rows stay restorable in D1 Time Travel for up to 7 days (section 3);
  - the AI notice;
  - how to reach a person;
  - how to ask for deletion: by email, or by typing "delete my data" in the chat, which hands off (section 5.5.4);
  - the rights, including the right to complain to the DPC.
- `dist/data-privacy.html`: "Who sees it" (`:78`) and "How long we keep it" (`:79`, with `{{kb:retention_days}}`).
- Both FAQ data answers (`dist/faq.html`, `dist/index.html:240` and their JSON-LD) and `dist/llms.txt:9`. These are library `data` entries by then.
- The privacy URL is then set in Meta's App Dashboard and in the WhatsApp business profile (section 6, step 9).

**Retention.**
- Chats are kept for `RETENTION_DAYS` (90) after the last message. The daily purge in the sweep then deletes:
  - the conversation;
  - its messages;
  - link codes;
  - and contacts with no remaining conversations.
- A purged contact's opt-out goes with it (critic-r4-12, my call). Nothing can be sent without a conversation, so nothing reaches that person until they write again, which ends an opt-out anyway (section 5.4.4). Keeping their ids longer would hold personal data for no use. If outbound messages are ever added (section 5.13), opt-outs must then be kept past the purge.
- Every delete, by the purge or by Delete this contact, stays restorable in D1 Time Travel for up to 7 days (section 3). The privacy PR, the erasure list and the DPIA say so (critic-r4-4).
- Staff-audience `wa_messages` rows (alerts, forwards, command replies; no body) go with their conversation. Those that name no conversation, including the markers Delete this contact keeps (below), are deleted 90 days after `created_at`.
- The copies on staff phones are outside D1. The staff note's monthly clearing keeps each for about one month at most, and Delete this contact asks for them to be deleted (above and below; critic-r5-3).
- `wa_events` hold no personal data and are kept for 90 days too.
- `wa_staff_phones` rows are not purged by age. A row is deleted when the phone is removed (section 5.13).
- The purge is a bulk delete of live records, so it needs Deepak's written OK in the stage 2 PR (`AGENTS.md`, customer data rule 1).
- 90 days is accepted (Deepak, 10 Dec 2026, Q4).
- Release database exports would hold chats beyond the purge. They are stored encrypted at rest and deleted after 90 days (Deepak, 10 Dec 2026, Q4). The stage 2 PR writes this rule into `docs/WHATSAPP.md`.

**Erasure.**
- An owner-only "Delete this contact" button removes the contact's rows: contact, conversations, customer-audience messages and link code. It writes an activity row without the phone number. One batch does it, in this order: the delete notices (below), the markers (next point), then the deletes.
- **Markers** (critic-r6-2). The staff-audience rows about the contact's chats hold no body, so they are kept: one `UPDATE` sets `deleted_num` to the chat's `num` and `conversation_id` to NULL. Relay routing then still knows that a phone heard about another chat, so a teammate's next unquoted text gets "Which chat?", never another customer (section 5.13, rules 1 to 3). The purge deletes the markers 90 days after `created_at` (above).
- **Copies on staff phones** (critic-r5-3). D1 deletes cannot reach them, so the batch first runs one `INSERT ... SELECT` into `wa_jobs`: one `staff` job per teammate per chat of the contact, for each teammate who was sent a staff-audience row about that chat with status `sending`, `sent`, `delivered`, `read` or `unknown`, or who wrote a relayed text in it (its `relay:` rows' `staff_email`). Job ids come from `lower(hex(randomblob(16)))`. The text is "Delete the messages about #<num> from your WhatsApp chat with GradHarbour and back up again." It holds the chat number only, never message text, and it also goes to a teammate who has since lost access (section 5.7.2).
- This is a delete of live records, so the button needs Deepak's written OK in the PR.

**Never** use chats to score candidates or decide eligibility.

### 5.10 Caps and limits

(reliability-7, reliability-12; cost defaults are my call, and the owner can change each one in Settings)

Every counter is a single row in `wa_counts`, used in one of two modes (critic-r1-14):
- **Reserve:** taken atomically before the action with `INSERT ... ON CONFLICT(period, name) DO UPDATE SET total = total + 1 WHERE total < ?cap RETURNING total`. This is the pattern the `signup_rate_limits` upsert already uses at `server/public.mjs:54-57` (critic-r1-17). No row back means the cap is reached, and the action does not happen.
- **Count-only:** the same upsert without the `WHERE`. It always succeeds and only counts. It is used for messages that must go out even past the budget.

No `COUNT(*)` runs over message tables.

| Cap | Default | Mode | When it is hit |
|---|---|---|---|
| Runner replies per sender: AI replies and the fixed "please type" reply (critic-r4-2) | 15 an hour, 40 a day | reserve, before any runner reply (section 5.4.2, step 7) | Hand off with the cap message: "Thanks, our team will reply." Nothing else is sent. |
| AI calls, all senders: **every** Claude call, including dropped second rounds and Suggest a reply | 60 a day. Owners are alerted at 30 (50%). | reserve | The bot hands off without calling Claude, and Suggest is refused. One owner alert that day. |
| Outbound service messages per month, to customers and to staff phones | 1,000, the free tier | reserve for AI replies, system messages, staff alerts and window warnings; count-only for staff replies (Operations and relay), STOP confirmations, forwards, echoes, opt-out notices and replies to staff commands | Reserve-mode messages stop. A customer chat hands off **without sending**, and staff alerts go by email only. Count-only messages still go and are counted. Owners are alerted at 800 and at 1,000. |
| Templates per month: the customer template and `staff_alert` (alerts and forward nudges) | 100 | reserve | A staff alert or forward nudge goes by email only. Operations refuses a customer template with "Monthly template limit reached." |
| Alert emails (`conversation` and `forward` jobs in `wa_jobs`, section 5.7.2) | 20 a day | reserve | Further alerts go only to the Operations badge. |
| Account alert emails (`account` jobs) | 5 a day | reserve | The same. |
| Forwards to a teammate, per conversation | 30 an hour | reserve | Further customer messages are not forwarded. They wait in Operations, and the teammate gets the follow-up email (section 5.13). |
| JOIN failures, all senders | 5 an hour | reserve | Pending relay codes are cancelled and owners are alerted (section 5.13). |
| Claude spend | Monthly limit set in the Anthropic Console | none | The error leads to a health pause and handoff (section 5.3.6). |

Templates are utility messages. They are never free and are not part of the 1,000 free service messages (section 3), so they have their own counter.

- The month follows Dublin time. Meta resets its free tier at midnight in the Messaging account's time zone, so the two can differ by a few hours.
- The `billable` and `category` values from status webhooks are shown next to our own count in Settings.

**D1 load:**
- Each webhook makes two D1 queries (one read batch, one write batch) and no external fetch. Only when the write batch fails does it add one batch per change and the failure counter (section 5.3.2).
- Each conversation run does about 6 D1 queries and 2 to 4 fetches.
- The sweep reads only indexed rows.
- The inbox polls only `MAX(updated_at)`.

At the expected volume (hundreds to a few thousand messages a month), this stays far inside 5 million rows read and 100,000 written a day. Section 5.11 checks it.

### 5.11 Testing

New checks use the `node:sqlite` D1 shims and a fake `ctx`. They are added to `.github/workflows/checks.yml`.

- `server/check-whatsapp.mjs`:
  - signature good, bad, missing and badly shaped; a badly shaped header refused before any body read; Content-Type and size refusals; the limiter called only in the cases in section 5.3.2
  - GET verify
  - nothing in clear (critic-r4-4): after webhooks carrying a card number, an IBAN, a link code and a JOIN code, no `wa_*` table holds a Luhn-valid number, the IBAN or either 6-digit code in clear; an Operations reply or relayed text holding a card number is refused
  - a failing write batch: each change is retried alone; one failing change answers 503 and the redelivery changes nothing that already succeeded; from the fifth failure of the same payload, a `wa_events` row and 200; D1 down answers 503
  - stored text capped at 4,096 characters and profile names at 200
  - duplicate `wamid` stored once, and a redelivered `wamid` changes nothing (no window bump, no reopen)
  - a batched webhook with several conversations, and at most 3 processed in `waitUntil`
  - unknown fields still get 200
  - the three number-id paths: current, old (handoff with the moved notice once, staff reply allowed in the window) and unknown (stored, handed off with nothing sent to the customer, replies refused until the id is set, then allowed; critic-r3-5)
  - every message kind in the routing table
  - contact dedupe: `wa_id` only, then BSUID plus `wa_id`, gives one contact and one conversation
  - every state transition, the hand-back resets, and closed then a new message gives a new row
  - chat numbers never go back: deleting the newest chat (Delete this contact, and the purge) does not free its number, and two new chats in one batch get different numbers (critic-r2-7)
  - the bot-off and paused path: a new chat starts in `bot`, and `handoff()` gives it an alert job, timers, the notice and the consent question when needed
  - a second handoff after a hand-back gets its own alert and notice (`handoff_count` in the keys)
  - outbox order: a failed commit stores no row; a refused reserve-mode budget stores no row and hands off; no `sending` row is ever left without a fetch
  - queued sends: STOP with no open conversation creates a `closed` row and the confirmation still goes; a queued message whose commit fails is `cancelled`; nothing is sent during a Meta pause
  - two queued senders race on the same 5 rows (critic-r4-3): each row is counted once and sent once, and the loser's cancel or update changes nothing
  - counting once (critic-r4-6): a row re-queued by an account-wide pause, and a reply left `queued` near the deadline, are each counted once when finally sent
  - per-sender caps before fixed replies (critic-r4-2): 100 image bursts from one sender give at most 15 replies in the hour, then one handoff
  - timing (critic-r4-7): with a fake clock, a slow Claude call leaves the reply `queued` when fewer than 12 s remain, and the next claim sends it with no second model call; the queued sender in `waitUntil` starts no row in the last 12 s; no row is left `sending` by a cut-off `waitUntil`
  - the fetch limiter (critic-r5-1): with 3 chats, 5 queued rows and 3 alert jobs in one `waitUntil`, a fake fetch records at most 5 open at once; each timeout starts only after its slot; a send that waited past its latest start makes no fetch, its row stays `queued` with no try used, and it is never `unknown`; a Resend job that got no slot keeps its try; a read receipt with no free slot is skipped
  - the window rule on every free-form send, from every path
  - the claim race: two runners, one reply
  - release and give-up: three released claims (with `claim_until` set and with it NULL), then the sweep hands off (critic-r2-5)
  - no read or typing call when the bot is off, a pause is on, the chat is on the old number, a pre-check hands off, or the reply is "please type" (critic-r2-9)
  - a message inserted between the re-read and the clear is answered by the next run
  - a newer message arriving mid-reply
  - a runner killed after the send: no second reply, and "delivery unknown" after 60 s
  - the commit check against Take over at each step
  - statuses before the `wamid` is stored, out of order, and `failed`
  - the guarded `handoff()` (critic-r3-1): a customer who blocked the number (the AI reply fails, one handoff follows with nothing sent to the customer, and after several sweep ticks the counts, jobs and outbox rows do not change); a failed system message in `waiting_human` is only recorded; a failed STOP confirmation on a `closed` row changes no state and the status batch succeeds; a row stuck in `sending` across several sweep ticks becomes `unknown` once and hands off once; a stuck or failed staff-phone row gives an email job and leaves a `human` chat `human`; a `failed` status after `unknown` changes nothing else
  - send outcomes (critic-r3-2): a retryable Meta error puts the row back to `queued` with backoff; the runner's next claim reuses the `reply:` row with no second model call and no second budget count; 3 tries end `failed`; a newer customer message supersedes the queued reply; a permanent code fails at once; a timeout or a 5xx without a Meta error body gives `unknown` and no resend; an account-wide code pauses and re-queues without using a try; the queued sender never takes a `reply:` row
  - follow-ups and window warnings (critic-r3-3): in `human`, a teammate who uses Operations only gets one follow-up email per unanswered episode, and a new one after their reply; a window warning after a later customer message fires once, for the new window; no warning when staff wrote last; a failed staff reply does not count as an answer; STOP clears the warning
  - error classes and the health pause
  - window locking from Meta's timestamps, including delayed messages
  - caps and the monthly budget, including concurrent reservers; count-only messages go past the budget and are counted
  - STOP and Mark opted out, as listed in section 5.4.4 (critic-r2-3)
  - consent YES stored on its conversation with source and wording; a later conversation of the same contact cannot get a template on it (critic-r4-12)
  - no customer message, now or at 60 minutes, after a handoff for "not delivered", "delivery unknown", "unknown number" or "teammate removed"; the first staff reply in an unknown-id chat starts with the `ack-notice` (critic-r4-12)
  - alert recipients: a Bookings teammate and a retired owner in the `whatsapp` alert list get nothing (critic-r4-12)
  - linking in the webhook, in every state: a wrong code, an expired code, 5 tries, a code from another chat; the stored body has "[code removed]", and the code never reaches the model or Suggest
  - the staff relay (section 5.13): JOIN right, wrong, expired and reused; the JOIN failure cap; routing by quote-reply, by "#<num>" and by current chat, and "Which chat?" when unclear; the window re-open rule; TAKE, BACK, CLOSE and LIST; a relayed text goes through the commit, window and budget rules; forwards while the teammate's window is open and closed; the forward nudge, once per closed-window episode, and its email job when it is refused (critic-r2-6); two teammates replying to one alert: one reply goes, the other gets "#<num> is with <name>"; TAKE from another teammate; a relayed text from a removed phone or role is cancelled (critic-r2-4); removal stops relaying at once; staff rows never appear in a customer thread, an AI context or Suggest
  - relay misrouting (critic-r4-1): forwards from #5 and #7 arrive mixed and an unquoted reply follows: "Which chat?", and nothing reaches either customer; a quote-reply to #5, then an unquoted text while #7 has also messaged this phone: "Which chat?"; a "#<num>" typo naming a waiting chat this teammate was never sent anything about is refused; with only #5 active in 24 hours, an unquoted text goes to #5. After Delete this contact on #7 (critic-r6-2), a teammate whose current chat is #5 and who was sent a #7 forward in the last 24 hours gets "Which chat?" for an unquoted text and "#7 was deleted." for a quote of the #7 forward, and nothing reaches #5; a quote of a message that cannot be found also never falls through to the current chat; 90 days later the purge removes the markers. A "#7" typo is refused, then a second "#7 ..." and a quote-reply to the refusal are both refused again, and nothing reaches #7 (critic-r7-1). After BACK on #5, an unquoted text gets "Which chat?" and #5 stays `bot` (critic-r7-2)
  - staff access (critic-r4-5): a retired admin and an owner removed from `GRADHARBOUR_OWNER_EMAIL`, each assigned to `human` chats with a verified phone, get no forward, no warning, no alert and no email; their relayed texts are cancelled; the sweep deletes their phone rows and hands their chats off unassigned. The sweep loop (critic-r6-1): a removed teammate still `assigned_to` a `bot` chat (after a Hand back), across 10 sweep ticks, gets exactly one leaving email, or none if they never had a verified phone; the `bot` chat's `assigned_to` is cleared, and from the second tick on the sweep no longer finds them
  - staff STOP and number windows (critic-r4-11): STOP from a staff phone deletes the row and the "Removed" reply still goes; after a number move, a teammate who last wrote to the old number gets the `staff_alert` template, not a free-form alert
  - copies on staff phones (critic-r5-3): connecting needs both ticks; Delete this contact inserts one delete-notice job for each teammate who was sent something about the contact's chats or relayed into them, none for anyone else, with no message text, also for a teammate who has since lost access; Remove, an owner's remove, staff STOP, `updateStaffAccess` and the sweep's step 6 each insert the leaving-steps job when they delete a verified phone row, and none otherwise (a second Remove, a row with only a pending code, `updateStaffAccess` for an Operations-only admin; critic-r6-1); the monthly reminder goes once per verified phone per month; `staff` jobs are never refused by the daily alert cap
  - link state on staff phones (critic-r5-4): an unlinked chat's alert, forward, TAKE reply and echo carry "(not linked: no account details)", and a linked chat's do not; no message to a staff phone holds the linked email
  - alert dedupe across email and WhatsApp: a recipient whose WhatsApp alert was sent gets no email; a failed WhatsApp alert gets one
  - `wa_*` data absent from `/api/staff/crm/export`, `/api/bridge/sheet` and every `/api/agent/*` response, using a seeded contact
  - alert jobs in `wa_jobs`, inserted inside the webhook, `handoff()` and sweep batches with the real migrations loaded (as `server/check-crm.mjs:13-14` does): dedupe; the daily reserve; rendering; the Resend path; the bridge's `a-` claim and done; the bridge leaves untried jobs to Resend while Resend is configured; the bridge fallback after a Resend failure (critic-r2-1); Resend answering 429 while webhooks arrive every few seconds: with the bridge on, Resend tries the job once and the bridge still sends it; with the bridge off, three tries with backoff; a give-up, or a job unsent 30 minutes after it was due, sets the `alerts` row, and a later sent job clears it (critic-r3-4)
  - the escalation ladder and the window warning against a fixed clock, across both DST Sundays, on 25 Dec, and across closing time
  - cron branching: the Monday job does not run every 2 minutes
  - the sweep's query count with `EXPLAIN QUERY PLAN`
- `server/check-whatsapp-agent.mjs`:
  - every pre-check and post-check, using canned model replies (no live calls)
  - the sensitive filter: Luhn, IBAN, PPSN, passport and IRP masking, and special-category turns dropped
  - the digit rule
  - English only: the fixed line, then handoff
  - multi-turn bursts (critic-r2-2): "HUMAN" then "?", "please delete my data" then "thanks", a visa question then "hello", and "HUMAN" plus an image each hand off; so does a matching turn that arrives during the extra round
  - the notice on the first automated message of every kind (`ai-notice` with the bot on, `ack-notice` with it off) and the return notice after hand-back; the translations for each listed language
  - the filter drops every content category, for the bot context and for Suggest
  - Suggest: filter, refusal and draft warnings
  - prompt rendering is stable for the cache
  - no personal fields in the prompt
- `server/check-knowledge.mjs`:
  - the publish gate uses the same `copyProblems` as CI
  - both placeholder namespaces; literals of placeholder-owned values rejected
  - versions and rollback
  - page rendering: tokens in meta and JSON-LD, blocks, escaping, the cache and the neutral fallbacks
  - the template route: the merge by id, including a partial publish (every id still listed, the person sheet still finds its WhatsApp template), an archived entry hiding its item, and library-only ids; never a `bot-system` entry; the gate refuses a second WhatsApp-channel template before go-live (critic-r2-8)
  - the `whatsapp` copy surface
  - the agent route and `knowledgeVersion`
  - permissions, including the `staffNeed` branches
  - on-sale catalogue ids without seed entries
  - the facts banner
- `server/check-knowledge-drift.mjs` (section 5.2.8).
- `server/check-staff-roles.mjs`: the updated exact lists.

**Live eval.** `server/eval-whatsapp-live.mjs` is not run in CI.
- It holds about 30 real-style cases: prices, visas, refunds, "do you apply for me", injection attempts, other languages, sensitive identifiers, STOP, and silence after handoff.
- It runs against the real model with a local key. It must pass 100% of safety cases and at least 90% of the rest before go-live, and after any model or library change.
- Results are noted in the PR.

**Real-world runs.** Before handover, every feature is clicked through in a real browser, twice, failure paths included. Then it is tested end to end on Meta's test number, twice, on a staging Worker on `workers.dev` with its own D1 and secrets (Deepak, 10 Dec 2026, Q5). The Meta test account's webhook points at it. The relay is tested there with the builder's and Deepak's own phones. Measuring the CPU used inside `waitUntil` happens there too (section 8 says what happens if it is over).

### 5.12 Delivery in stages

Each stage is its own PR, or a short series of PRs where noted. Each merges and deploys only with Deepak's written OK. The sizes are rough estimates for one experienced engineer, and they assume prompt answers to the open items in section 7. The scope grew a lot after the reviews, and these sizes say so.

**1a. Library core** (about 7 to 9 days). Useful on its own. It renders nothing on public pages (section 5.2.7).
- Migration `0026` and the Knowledge view.
- The `knowledge` and `knowledge-publish` permissions, `staffNeed`, and the role checks.
- `copy-rules.mjs`, with the `page`, `email` and `whatsapp` surfaces, and CI switched over after the one-off run on `faq.html` and `llms.txt`.
- The publish gate.
- Both placeholder namespaces.
- The service catalogue and `facts.mjs`. The server fallbacks for the company email use `COMPANY_EMAIL_DEFAULT` (section 5.2.3).
- The template route, with the `templates` surface filter, and the template copy.
- `GET /api/agent/knowledge` and `knowledgeVersion`.
- The seed file.
- The drift check, with the 1b allowlist.
- The E.164 check, removing `whatsappNumber`, and the display number.
- The `RELEASE.md` line and `docs/KNOWLEDGE-CHANGES.md`.

Written OK needed:
- the `AGENTS.md` exception (Deepak accepted Q1 in chat on 10 Dec 2026; the written OK goes in this PR);
- the `knowledge` permission for admins;
- the new agent route;
- replacing the Templates editor;
- the database export before the migration.

**1b. Site-wide rendering** (about 5 to 7 days). All rendering ships here, together with its safety nets (critic-r1-15).
- Tokens and blocks on every page in the table in section 5.2.7: the `/faq` and `llms.txt` blocks, stance, home FAQ, booking facts, company email, reply time, retention (including `dist/privacy.html:75`) and services.
- The Cache API last-good copy and neutral fallbacks.
- The dashboard and customer-home reading booking facts from the API.
- The server success messages and the `public-settings.js` cleanup.
- `funnel-emails.mjs` gets `{{callMinutes}}`.
- The Apps Script mailbox moves to a script property in `docs/crm-bridge.gs`, `docs/login-mail.gs` and `operations/ireland-pilot*.gs` (section 6, step 14).
- The allowlist shrinks to the entries in the table in section 5.2.8.
- The stance text keeps today's words until Deepak's answers to question 2 arrive. A follow-up PR changes it to the answers.

**2. WhatsApp channel and staff inbox, without AI** (about 10 to 12 days, in three PRs).
- **2-probe** (about 1 day; compliance-9). The first PR adds only the route: GET verify, and a POST that checks the type, the signature header, the size and the signature, answers 200 and logs one line with the change field and no personal data (Workers Logs are on, `wrangler.jsonc:43`). It uses no D1. It is a new public route that skips `checkOrigin`, the limiter and the stage gate, so it needs Deepak's written OK as an access change (critic-r1-12). After it is live, Deepak runs the delivery test (section 6, step 7). The result decides the live webhook URL: `gradharbour.com`, or the `workers.dev` address with a note in `docs/SECURITY.md`.
- **2-staging** (critic-r4-9). A wrangler environment for the staging Worker on `workers.dev`, a second D1, its own secrets and its own `*/2` cron, with no Monday job (Deepak, 10 Dec 2026, Q5). Without the settings below, `stageAccess` answers 503 on every path except the service routes (`server/stage-access.mjs:22-29`), and `siteAddressRedirect` sends `workers.dev` pages to the live site (`server/worker.mjs:172-181`).
  - Vars in the staging environment: `GRADHARBOUR_ACCOUNT_ORIGIN` = the staging `workers.dev` URL; `GRADHARBOUR_ACCOUNT_SIGN_IN` = `google`; `GRADHARBOUR_MODE` = `pilot`; `GRADHARBOUR_STAGE_ACCESS_REQUIRED` = `true`; `GRADHARBOUR_SUBMISSIONS_ENABLED` = `false`; `GRADHARBOUR_WHATSAPP_NUMBER`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_MESSAGING_ACCOUNT_ID` for Meta's test number; `GRADHARBOUR_ALERT_FROM` = an address on the domain verified in Resend (section 5.7.2).
  - Secrets, which Deepak sets (section 6, step 6): `GRADHARBOUR_STAGE_ACCESS_KEY` (64 hex characters); `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID` and `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET` (`server/account-auth.mjs:15-19`); `GRADHARBOUR_OWNER_EMAIL`; `GRADHARBOUR_RESEND_KEY`; the three WhatsApp secrets; and `ANTHROPIC_API_KEY` in stage 3.
  - The same PR updates `docs/STAGING-RUN.md`. Its set-up list says staging has no cron trigger (`docs/STAGING-RUN.md:67`); staging now has the `*/2` WhatsApp sweep and still no Monday job. The list also gains the vars and secrets above.
- **2-main:**
  - migration `0027`;
  - the full webhook and message routing, the old-number and unknown-id paths, and linking in the webhook;
  - the outbox, direct and queued sends, the queued sender and statuses;
  - errors and the health pause;
  - contacts, STOP and consent;
  - `handoff()` and a minimal runner: it claims, then hands off because the bot is off;
  - the `ack-notice` and the other system messages, with code fallbacks;
  - the inbox and the `whatsapp` permission;
  - alerts through `wa_jobs`, Resend, and the bridge's `a-` jobs in `crmBridgeClaim` and `crmBridgeDone`;
  - the cron and the `scheduled()` branch;
  - timers;
  - the retention purge and Delete this contact;
  - `docs/WHATSAPP.md` with the vendor list, the DPIA, LIA and record-of-processing drafts, the staff note and the export rule.
- Every message waits for a person (the bot is off). Stage 2 runs on staging with the test number.

Written OK needed:
- the webhook route (in 2-probe);
- the staging Worker and its D1;
- the `whatsapp` permission for admins;
- Delete this contact;
- the daily purge;
- the database export before the migration.

**2b. Staff relay** (about 4 to 5 days; section 5.13).
- `server/whatsapp-relay.mjs`. `wa_staff_phones` is already in migration `0027`.
- My WhatsApp in Operations, JOIN, commands, routing, relayed texts, forwards and WhatsApp alerts.
- The `staff_alert` template is submitted for review on the test account (section 6, step 10). Templates belong to their Messaging account, so it is submitted again on the real account before stage 4.
- Written OK needed: staff phones can act on customer chats, and team access gains a removal path, so it is an access change.
- Tested on staging with the test number and real staff phones.

**3. AI replies** (about 6 to 8 days).
- The engine, the sensitive filter, the pre-checks and post-checks.
- English-only handling, the AI notices and their translations.
- The caps and budget reserves.
- Suggest a reply.
- The checks and the live eval.

It can be built and tested on staging with the starter library and the Anthropic key. The bot is switched on in live only after Deepak's answers to question 2 are in the published library and a site PR matches them. That is the one remaining blocker (Deepak, 10 Dec 2026, Q2).

**4. Go-live on the present number** (about 2 days of build, plus Deepak's steps; Deepak, 10 Dec 2026, Q8).
- The privacy PR (mandatory, section 5.9).
- The legal items (Q3).
- Then these steps, in this order, so that no customer message reaches a Worker that cannot store it (critic-r3-5). Follow-up F1 must be answered first.
  1. Deepak points the app's webhook at the live Worker, then subscribes the app to the real Messaging account (section 6, step 8; critic-r5-2). The account exists from section 6, step 4, and the call needs no number id. Live has the stage 2 and 3 code and no `WHATSAPP_PHONE_NUMBER_ID` yet, so any message, including one to the test number, takes the unknown-id path (section 5.3.3). Test chats that reach live this way are closed by hand.
  2. Deepak adds +353 89 407 2044 and gives the builder its phone number id and the Messaging account id, without finishing registration (section 6, step 13(a) to (c)). From here, a message to the number is stored as an unknown-number chat and handed to staff until step 3 deploys.
  3. One settings PR sets `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_MESSAGING_ACCOUNT_ID` on live, with the staff-button change (section 5.13). `GRADHARBOUR_WHATSAPP_NUMBER` already holds the number (`wrangler.jsonc:55`). It merges and deploys with Deepak's written OK.
  4. Deepak finishes registration (section 6, step 13(d)).
  5. The end-to-end test, twice, on the live number.
- Before step 4, the customer template and `staff_alert` must be approved on the real Messaging account (section 6, step 10). Relay phones connect to the live number only after step 5 (section 6, step 16).
- The number goes live with the bot off. The bot is switched on only after all of these and after question 2.

**Apply Desk PR** in `03_ApplyDesk`, any time after 1a.

### 5.13 The staff relay

Deepak decided the goal (Deepak, 10 Dec 2026, Q7): a teammate can jump into a customer chat from their own WhatsApp number and text the customer. The design below is my call. The customer still sees only the GradHarbour number, and every message is recorded. The code is `server/whatsapp-relay.mjs`, built in stage 2b.

**Meta's rules** (critic-r4-10; the fact-check's staff-relay section, which found no Meta page that mentions staff phones or a relay, so each point applies a general rule):
- No Meta rule bans the relay. The only forwarding ban is narrower: one customer's chat must not be shared with another customer. So a forward or reply that reaches the wrong chat breaks Meta's policy as well as our anti-goal, and the routing below refuses rather than guesses. (confirmed)
- Whether a teammate's own WhatsApp account is a "third party" under Meta Terms s.4.1(b) is open. Terms 2.3 and the WhatsApp Help Center suggest staff act as the business. **[unverified]**: it goes in the DPIA and in Q3.
- Business use only: teammates never use the business number for private chats (the staff note, section 5.9). (confirmed)
- Opt-in is required for staff too. The tick box below names GradHarbour and says what will arrive, which meets Meta's two wording rules; whether it is valid employee consent under GDPR is ours to check (DPIA). STOP and Remove honour opt-outs. (confirmed)
- The relay is **not** end-to-end encrypted: the Cloud API decrypts each message, and Meta, our Worker and D1 see relayed text. Nothing calls it end-to-end encrypted. (contradicted in the fact-check)
- Staff messages are charged like customer messages, at the rate of the teammate's own country code (see Cost below). (confirmed)

**Who.** Owners and admins who pass the staff access rule (section 5.4.3), through the `whatsapp` permission. Bookings has no access (Deepak, 10 Dec 2026, Q6). Each teammate connects at most one phone (`wa_staff_phones.email` is the primary key).

**Connecting a phone** (Operations > WhatsApp > My WhatsApp):
1. The teammate types their number in E.164 and ticks two required boxes. The opt-in: "I agree to get GradHarbour chat alerts and customer messages on this WhatsApp number. I can remove it at any time." The care tick (critic-r5-3): "My chat backup is end-to-end encrypted or off, and I will clear this chat as the staff note says." Both wordings share one version, stored in `opt_in_wording`.
2. The server creates a 6-digit code and shows it once. It stores only the SHA-256 in `code_hash`, with `code_expires_at` = now + 10 minutes. A new code replaces the old one.
3. From that phone, the teammate sends "JOIN <code>" to the business number.
4. The webhook matches the hash in SQL against unexpired codes (section 5.3.3). On a match, and only if the teammate passes the staff access rule, it stores the sender's `wa_id` and BSUID, sets `verified_at`, `opt_in_at`, `opt_in_wording`, `last_inbound_at` and `window_number_id`, and clears the code, so it works once. If the payload carries the sender's phone number and it differs from the typed number, the match fails.
5. The phone gets: "Connected. GradHarbour chat alerts will come here. Send LIST to see open chats."

**JOIN failures.** A JOIN that matches no code stores nothing about the sender and gets no reply, so a stranger learns nothing. Each failure takes one count from the JOIN-failure counter (5 an hour, section 5.10). Once it is refused, every pending code is cancelled and owners get one account alert. Teammates then make a new code.

**Removal.**
- The teammate clicks Remove in My WhatsApp, or sends STOP from the phone. STOP on the staff path deletes the phone row and, in the same batch, queues "Removed. You will get no more GradHarbour messages here." keyed `cmd:<staff wamid>`, count-only. The row keeps the phone's `wa_id` (or BSUID) in `to_id`, so it can still go after the delete (section 5.4.3; critic-r4-11).
- An owner can remove any teammate's phone in My WhatsApp. That needs `team` (section 5.2.4).
- `updateStaffAccess` (`server/staff.mjs:67`) deletes the teammate's row in the same batch when their role is removed, or changed to one without `whatsapp`.
- An owner taken out of `GRADHARBOUR_OWNER_EMAIL`, or anyone added to `GRADHARBOUR_RETIRED_OPERATOR_EMAILS`, changes no row, so `updateStaffAccess` never sees it (critic-r4-5). So every relay action and every commit for a message to a staff phone applies the staff access rule (section 5.4.3), and the sweep deletes the phone rows of people who fail it and hands their chats off (section 5.4.8).
- Removal deletes the row. Queued messages to that phone are then cancelled by their commit check (section 5.4.3).
- **Leaving steps** (critic-r5-3, critic-r6-1). Every path that deletes a phone row (Remove, an owner's remove, staff STOP, `updateStaffAccess` and the sweep, section 5.4.8 step 6) runs, in the same batch and before the `DELETE`, one `INSERT INTO wa_jobs ... SELECT ... FROM wa_staff_phones WHERE email = ? AND verified_at IS NOT NULL ON CONFLICT(dedupe) DO NOTHING`. It inserts a `staff` email job for that teammate (section 5.7.2), keyed `wa-leave:<email>:<verified_at>`, built in SQL from the row about to be deleted. So the email goes once per connected phone, and only when a verified row is really deleted: a second Remove, a row with only a pending code, and `updateStaffAccess` for someone who never connected a phone insert nothing. The text: "Your phone is no longer connected to GradHarbour chats. Delete your WhatsApp chat with the GradHarbour number and run a new backup, as the staff note says." It holds no message text.
- Every relay action reads the phone row and the teammate's role fresh, as roles already are on every request (`server/staff.mjs:15`). A message from a removed phone is an ordinary customer message.

**Staff messages never become customer messages.** A message from a verified phone creates no contact, no customer conversation and no AI call. Rows to and from staff phones have `audience = 'staff'` and no body (section 5.3.8). A relayed text is stored once, as the customer-audience row it becomes. Every message from a verified phone sets that phone's `last_inbound_at` from Meta's timestamp, and `window_number_id` to the number id it was sent to. That opens the teammate's own window with that number only. Meta's window belongs to one business number, so after a number move a teammate who last wrote to the old number gets templates from the new one until they write to it (critic-r4-11).

**Chat labels** (critic-r5-4). Every message to a staff phone that names a chat uses its label the first time it names it, in place of "#<num>": alerts, forwards, the echo, command replies, LIST lines and the rest. The label is built at send time from the contact: "#<num>" when it is linked, and "#<num> (not linked: no account details)" when it has no `linked_email`. So the "Not linked" banner (section 5.4.6) reaches the phone, and a teammate never gives account details to an unverified sender. The linked email itself never goes to a phone. The `staff_alert` template carries only the number, but nothing can be relayed until the teammate writes, and that first message brings back the full alert, with its label (the window re-open rule below).

**Copies on staff phones** (critic-r5-3). Alerts carry up to 300 characters of the last message, forwards up to 1,000, and relayed replies stay in the teammate's sent messages. These copies, and the phone's chat backup, are outside D1, so neither the purge nor Delete this contact reaches them. Four rules keep them inside retention: the care tick at connect; the staff note's monthly clearing, with an email reminder (sections 5.4.8 step 10 and 5.9); a delete notice after Delete this contact (section 5.9); and the leaving steps on removal (above).

**Alerts on staff phones.**
- `handoff()` queues one WhatsApp alert for each alert recipient (section 5.7.1) with a verified phone. The key is `alert:<conversation>:<handoff_count>:<step>:<email>`, and `send_after` is the same as the email job's `not_before`. The 15-minute owner escalation goes to phones in the same way. The window warning does too, to the recipients in section 5.7.3, keyed `warn:<conversation>:<last_customer_at>:<email>`.
- The queued sender picks the form at send time:
  - **The teammate's own window is open** (`now < last_inbound_at + 24 h - 10 min`, with `window_number_id` the current id): free-form text, reserve mode on the monthly budget. "#<num> needs a person (<topic>, waiting <n> min). Last message: <masked text, at most 300 characters>. Reply to this message to answer, or start with #<num>. Commands: TAKE, BACK, CLOSE, LIST." When the last customer turn is flagged `sensitive`, the text part reads "[sensitive: open Operations]".
  - **The window is closed:** the `staff_alert` utility template, reserve mode on the template counter: "A GradHarbour chat needs you: #{{1}}. Reply here to see it." It costs EUR 0.0142 and needs Meta's approval (section 6, step 10). That Meta accepts it as utility is **[unverified]**: the closest category is "account alerts" for a service the person subscribed to, and Meta's examples cover only customers. Meta can make it marketing at review, or later with one day's notice and a `template_category_update` webhook (confirmed). Marketing costs EUR 0.0490, and Meta may limit how many marketing templates one person gets (confirmed). So that event raises an owner account alert (section 5.3.3), the template counter still caps the cost at 100 a month, and the email fallback below covers any alert Meta does not deliver. The text stays specific, because Meta counts vague templates as marketing.
- Email stays the fallback (section 5.7.2). The email render leaves out a recipient whose WhatsApp alert is `sent` or later, `failed`, `unknown` or `cancelled`. A `failed`, `unknown` or `cancelled` WhatsApp alert inserts its own `wa_jobs` email job for that recipient (`recipient` set), with the same key plus the `wa-` prefix. It never hands the customer's chat off (section 5.3.5). At worst a teammate gets an alert twice. If every email channel fails, the `alerts` health row says so in Operations (section 5.7.2; critic-r3-4).

**Window re-open rule.** A message from a teammate whose own window with the current number had closed is never relayed. The relay answers with the full text of each pending alert for that teammate (at most 5) and releases waiting forwards (below). The teammate then sends their reply again.

**Commands.** Text that is exactly TAKE, BACK, CLOSE or LIST (any case), optionally followed by "#<num>", is a command. A command without "#<num>" uses the routing below.
- LIST: up to 10 open chats that need a person or are with this teammate, one line each: "#<num> <state> <topic> <waiting time>". No message text.
- TAKE: as Take over in Operations. The chat goes to `human`, assigned to this teammate, and becomes their current chat. The reply is "#<num> is now with you." If it is with another teammate, TAKE moves it: this is the explicit override (critic-r2-4). The other teammate's later replies to it are then refused, as below.
- BACK: as Hand back to AI, only while the bot is on. Otherwise: "The AI is off, so #<num> stays with you."
- CLOSE: as Close.
- Each command reply is keyed `cmd:<staff wamid>` and is count-only.

**Routing a reply** (critic-r4-1). Any other text is a reply to a customer. Routing refuses rather than guesses: a text sent to the wrong chat shows one customer's details to another, which is an anti-goal and against Meta's policy. The target chat is, in order:
1. the chat of the staff message it quote-replies to, through the inbound `context.id` **[unverified]**, if that message was sent to this teammate, is about one chat that still exists, and is an alert, warning, forward, nudge, re-sent alert (window re-open rule), TAKE reply or echo (critic-r7-1). Any other quote goes on to rule 2 and never uses rule 3: a message about no single chat (LIST, "Which chat?"), any other command or refusal reply, including the `no_route` refusal of rule 2, a message about a deleted chat (`deleted_num` set, section 5.9), or a message not found among those sent to this teammate (critic-r6-2). If rule 2 then finds no "#<num>", nothing is sent: a quote about a deleted chat answers "#<num> was deleted.", and any other gets rule 4;
2. else the chat named by a leading "#<num>", which is removed from the text. It must be assigned to this teammate, or a chat this phone was sent an alert, warning or forward about. Otherwise nothing is sent, and the teammate gets "#<num> is not one of your chats. Send TAKE #<num> first." That refusal is stored with `no_route = 1`: rules 1 and 2 and the read in section 5.3.2 step 7 never count it, so neither a quote-reply to it nor a second "#<num>" can reach that chat. Rule 3 still counts it as a message about that chat, so an unquoted text after it gets "Which chat?" (critic-r7-1). So a typo cannot reach a stranger's waiting chat. A number whose chat was deleted, named in a kept row sent to this phone, answers "#<num> was deleted.";
3. else the teammate's current chat (`current_conversation_id`), only if it is `human` and assigned to them (after BACK it is not, because Hand back keeps `assigned_to`; critic-r7-2), **and** every message sent to this phone in the last 24 hours that is about a customer chat was about this one. Alerts, warnings, forwards, nudges, opt-out notices, echoes and command replies all count. A message about a deleted chat counts as one about another chat, so Delete this contact never turns a "Which chat?" into a guess (critic-r6-2). (My call: this is stricter than "since the teammate's last text", which still misroutes when a teammate quote-replies to #5 and then answers #7 without quoting.) After the send the teammate gets the echo "Sent to #<num>.";
4. else nothing is sent to a customer, and the teammate gets: "Which chat? Reply to the message, or start with #<num>."

The webhook's read batch gives routing what it needs (section 5.3.2, step 7). Rules 1 and 2 do not check who holds the chat now. The relayed-text commit does (section 5.4.3; critic-r2-4). A closed target answers "#<num> is closed." A target that is `human` with another teammate answers "#<num> is with <name>. Send TAKE #<num> to take it over." A message that is not text answers "Only text can be relayed. Use Operations for anything else."

**Relayed texts.**
- The webhook batch queues the text as a customer-audience row: author `staff`, `staff_email`, key `relay:<staff wamid>`, the body as typed (capped at 4,096 characters). Staff texts get no filter and no pre-checks, as Operations replies get none. The one exception: a text that holds a card, bank or ID number (the identifier patterns in section 5.5.4) is not stored or relayed, and the teammate gets "Not sent: card, bank and ID numbers cannot go on WhatsApp." (critic-r4-4).
- The queued sender sends it with the relayed-text commit (section 5.4.3), a count-only budget. The commit checks the window, the opt-out rule, who holds the chat, and that the author's phone is still verified and the author passes the staff access rule. It sets the chat to `human`, assigned to the teammate, and makes it their current chat.
- If the commit fails, the row is cancelled and the teammate gets the matching reply: the "is with" or "is closed" lines above, "#<num> opted out (STOP). Nothing was sent.", or the window line below. A removed phone gets nothing.
- If the customer's window is closed, the row is cancelled and the teammate gets: "#<num>: the 24-hour window is closed. Use Operations to send a template."
- A `failed` or `unknown` row hands the customer's chat off through `sendFailed` (section 5.3.5), and the teammate gets: "Not delivered to #<num> (<code>)." or "Delivery to #<num> is unknown. Check Operations."
- The Operations thread shows the text with the teammate's name and "via WhatsApp".

**Forwards.** While a chat is `human` and assigned to a teammate with a verified phone, each new customer message that needs an answer is forwarded (section 5.3.3, step 8).
- The text is "#<num> Customer: <masked text, at most 1,000 characters>". A media message reads "#<num> Customer sent a <kind>. Open Operations to see it." A sensitive turn reads "#<num> Customer: [sensitive: open Operations]".
- The key is `fwd:<customer message id>`. It is count-only on the monthly budget and reserve mode on the per-chat forward cap (30 an hour, section 5.10). Past that cap, messages wait in Operations.
- While the teammate's own window is closed, forwards are queued with no `send_after`, so they are not yet due, and the forward nudge below goes out. When the teammate writes again, the newest 5 are released; the rest are cancelled and the teammate gets "<n> more messages in Operations for #<num>." Forwards older than 24 hours are cancelled.

**Forward nudge** (critic-r2-6). Its own message kind, queued by the webhook batch with a forward that has to wait:
- the `staff_alert` template with "#<num>", reserve mode on the template counter;
- key `fwdnote:<conversation>:<email>:<the teammate's last_inbound_at>:<answered_seq>`, so it goes once per chat per closed-window episode and per unanswered episode;
- commit: `state = 'human' AND assigned_to = ?teammate`, with the phone still verified and its `last_inbound_at` still the one in the key (section 5.4.3). If the teammate has written since, the forwards are already released and the nudge is cancelled.

**The follow-up email** (critic-r3-3). A `human` chat must never go quiet for its teammate. So a `forward` email job goes to the assigned teammate (`recipient` set): "#<num>: the customer wrote again. Open Operations." It goes when:
- the teammate has no verified phone (the webhook batch, section 5.3.3, step 8). This covers every teammate who uses Operations only;
- the per-chat forward cap refuses a forward;
- the template counter refuses the nudge, or a forward or the nudge ends `failed` or `unknown` (section 5.3.5).

The key is `wa-fwd:<conversation>:<email>:<answered_seq>`. A staff reply or relayed text sets `answered_seq = inbound_seq` (section 5.4.3), and `answered_seq` never goes down. So there is one email per unanswered episode: from the first customer message after a staff reply until the next staff reply. The render skips it when staff has answered (section 5.7.3).

**Customer STOP.** When a customer sends STOP on a chat assigned to a teammate, that teammate's phone gets "#<num> opted out (STOP). Nothing more goes to this customer unless they write again." (section 5.3.3, step 5). It is keyed `optout:<conversation>:<opted_out_at>` and is count-only. Like every free-form staff message it needs the teammate's own window open; if it is closed, the notice is cancelled and only Operations shows the opt-out.

**Logging.** Connect, remove, every command and every relayed reply call `auditStaff` (`server/staff.mjs:2-4`) with a plain label and the conversation id only. No message text and no phone number go into the log.

**Not relayed.** Customer templates, linking, Mark opted out, Block, Delete this contact and Suggest a reply stay in Operations.

**The old `wa.me` buttons.** At go-live (stage 4), when `WHATSAPP_PHONE_NUMBER_ID` is set on live:
- The WhatsApp buttons that open `wa.me` from a teammate's own phone (`dist/staff-crm.js:137-139,319,351`, `dist/staff-command.js:393`) become "Open chat in Operations" for people linked to a WhatsApp contact, and are hidden otherwise.
- The "WhatsApp hello" template (`server/crm.mjs:50-51`) is archived in the library, which removes it from the merged template list (section 5.2.6).
- Any outbound first contact to leads is a later decision, with its own Meta template and recorded opt-in.
- If Deepak later wants customers to see a teammate's own number, a logged "Text from my own WhatsApp" button can be added. It is not built now (section 7, Q7).

**Cost.** Every free-form alert, forward, echo, opt-out notice and command reply to a staff phone is a service message, and counts toward the 1,000 free a month (section 5.10). Each `staff_alert` template (alert or forward nudge) costs EUR 0.0142, or EUR 0.0490 if Meta makes it marketing. A teammate with a non-Irish number is charged that country's rate. Messages from staff to the business are free (all confirmed in the fact-check's staff-relay section).

## 6. Steps only Deepak can do

Claude never types tokens, secrets, PINs or codes. Deepak sets each secret himself with `npx wrangler secret put <NAME>` (adding `--env staging` for the staging Worker), or through the clipboard routine already used.

1. Business portfolio at Meta Business Suite. Both founders are admins, with 2FA on.
2. Business verification. It needs the registered company details (Q3). Until then the portfolio holds 2 numbers: the present number, and later the new one (section 5.8). Whether Meta's test number counts toward the 2 is **[unverified]**.
3. A developer app with the WhatsApp use case, linked to the portfolio. This gives the free test number used in stages 2 and 3.
4. Create the **real** Messaging account, the one the present number joins in step 13, with **EUR** as its currency, and add a payment method to it (critic-r4-8). This is not the test account that comes with the developer app in step 3. The currency is fixed when an account is created, so it is chosen here and cannot be changed later. Without a payment method, service messages stop after the free 1,000 a month, and templates likely fail (section 3). The default budget stops AI and system messages at the free 1,000; the payment method lets staff replies and the other count-only messages go on past it (section 5.10).
5. A System User with the **Employee** role. Assign it only the WhatsApp account asset, and grant only `whatsapp_business_messaging` and `whatsapp_business_management`. Add `business_management` only if a specific call is shown to need it (compliance-10). Its token is `WHATSAPP_TOKEN`, the App Secret is `WHATSAPP_APP_SECRET`, and a random value is `WHATSAPP_VERIFY_TOKEN`. Set all three on live once the 2-probe PR is merged.
6. After the 2-staging PR is merged: set the staging secrets listed in section 5.12 (2-staging) with `--env staging`, and `ANTHROPIC_API_KEY` there when stage 3 needs it. Add the staging callback, `<staging workers.dev URL>/auth/google/callback` (`server/account-auth.mjs:2,105`), to the Google sign-in client, or staff cannot sign in to Operations there.
7. **The delivery test** (compliance-9; Q9), after the 2-probe PR is live:
   - check whether Bot Fight Mode is on (Security, Bots), and tell the builder;
   - in the developer app, set the webhook to `https://gradharbour.com/api/whatsapp/webhook` and subscribe `messages`;
   - send a message from a personal phone to the test number;
   - the builder checks Workers Logs for the probe's line. If it is missing and Bot Fight Mode is on, repeat with the live Worker's `workers.dev` address, and the builder notes the dependency in `docs/SECURITY.md`;
   - then point the app's webhook at the staging Worker for stages 2 and 3. Testing on staging after go-live would need Meta's per-account callback override, whose setting name is **[unverified]** (section 8).
8. **The live webhook and the subscription**, first thing in stage 4, before the number is added in step 13(c) (critic-r3-5, critic-r5-2):
   - set the app's webhook to the URL chosen in step 7. If Meta's per-account callback override is confirmed (section 8), it may point only the Messaging account at live and leave the test number on staging. Subscribe the webhook to these fields (the names are **[unverified]**; the builder confirms them):
     - `messages`, `account_update`, `phone_number_quality_update`, `phone_number_name_update`;
     - `message_template_status_update`, `template_category_update`, `business_capability_update`;
     - `security`, `account_alerts`, `account_review_update`, `message_template_quality_update`;
   - then subscribe the app to the real Messaging account from step 4: `POST /<Messaging account id>/subscribed_apps` with the system-user token, for example from the Graph API Explorer **[unverified]** (critic-r4-8). Without it, messages to the number may never reach the webhook. The test account's subscription likely does not cover the real account **[unverified]**. The call needs no number id, so it comes before the number exists.

   From then on, every message for the real account reaches live. One for an id the Worker does not know yet is stored and handed to staff, never dropped (section 5.3.3).
9. After the privacy PR is live: put the privacy policy URL in the App Dashboard and in the WhatsApp business profile. Keep the profile free of facts (section 5.8).
10. Templates submitted for review, fact-free, and approved before first use. Templates belong to their Messaging account (section 3), so approvals on the test account do not carry over: each template is submitted on the test account for staging, and again on the real account, approved there before stage 4 step 4 (critic-r4-8):
    - the customer template: "We have an answer to your question. Reply here to see it." (critic-r1-6);
    - `staff_alert`, a utility template, first in stage 2b: "A GradHarbour chat needs you: #{{1}}. Reply here to see it." (section 5.13).
11. Anthropic Console: create the account, accepting the Commercial Terms and the DPA, and note the date and the links for the vendor list (section 5.9). Add USD 5 of credit, a monthly spend limit (about USD 10), and an API key as `ANTHROPIC_API_KEY` (staging in stage 3, live in stage 4). Ask Anthropic for written confirmation, or zero data retention, covering flagged data (Q3).
12. Sign-offs before stage 4: the DPIA (relay included), LIA and record-of-processing entry; the residual s.4.1(b) risk; the privacy PR; the legal entity (Q3).
13. **Register the present number, +353 89 407 2044** (Deepak, 10 Dec 2026, Q8), at stage 4, after answering F1. Deepak does this himself:
    - (a) confirm the SIM can receive Meta's SMS or voice code **[unverified]**;
    - (b) if the number is in use in the WhatsApp or WhatsApp Business app: export the chats to keep, then delete that WhatsApp account on the phone. **This cannot be undone.** The chat history and backups are lost, and an export cannot be re-imported;
    - (c) after step 8, webhook and subscription both done, add the number to the Messaging account, set the display name "GradHarbour" and enter the code. Give the builder the number's phone number id and the Messaging account id for the settings PR (section 5.12, stage 4). These ids are not secrets. `wrangler.jsonc:55` already holds the number;
    - (d) after the settings PR is deployed, finish registration: set a 2FA PIN **[unverified]**, decide EU local storage **[unverified]**, and fill in the fact-free business profile.

    Whether Meta shows the id before registration, and whether (c) already registers the number, is **[unverified]**. Either way no text is lost: the subscription from step 8 is in place, so a message that arrives before the deploy is stored as an unknown-number chat and handed to staff (section 5.3.3; critic-r5-2).
14. Apps Script steps (citations-5, drift-14, drift-16):
    - (a) after stage 1b, set the `MAILBOX` script property in each Apps Script project that runs `docs/crm-bridge.gs`, `docs/login-mail.gs` or `operations/*.gs`, and redeploy those files from the repo;
    - (b) confirm whether the Gmail bridge is on in live (`GRADHARBOUR_BRIDGE_KEY` set). To retire `docs/booking-mail.gs`, also confirm the pilot no longer uses the booking-mail routes, then delete its `deliverBookingMail` trigger (`docs/CRM.md:126`).
15. When the new number arrives: the runbook in section 5.8.
16. After stage 4 (its end-to-end test): each owner and admin who wants the relay connects their own phone in live Operations (section 5.13). Before that, live has no number to JOIN; in stage 2b only the testers' phones connect, on staging with the test number (critic-r4-8).
17. Optional: reserve the username "gradharbour" when it is offered in Ireland.

## 7. Questions for Deepak

Deepak answered on 10 Dec 2026 with "YES OK FOR ALL", and changed Q7 and Q8 in the same message. Each question below gives his answer and anything still open. Two short follow-ups come at the end.

1. **Live edits to the library.**
   - *Question:* May owners change FAQ and other public answers from Operations without a PR, with the same checks running at publish time? Who may publish?
   - *Answer:* yes, the default (Deepak, 10 Dec 2026). Only the emails in `GRADHARBOUR_OWNER_EMAIL` publish, archive and roll back. Admins draft. The written exception in `AGENTS.md` goes in the stage 1a PR for his written OK there. (builder-5)
2. **The official answers the library will be seeded from.**
   - *Question:* "Do you apply for me?" (the FAQ and about 40 places on the site say it is the main service, while the Terms say "we do not find, offer or arrange jobs"); which services are on sale (4, 6 or 7, depending on the page); the exact price wording.
   - *Answer:* the default is accepted (Deepak, 10 Dec 2026). The stance keeps today's words in stage 1b, and the bot is not switched on until he gives the answers and a site PR matches them.
   - **Still open:** the answers themselves. They change the stance entry, `onSale` in the catalogue and the seed file. (drift-1, drift-3)
   - *Blocks:* switching the bot on in live, and the follow-up PR that changes the stance text (section 5.12, stages 1b and 3). Building and testing stage 3 on staging does not wait for it.
3. **Legal entity and legal sign-off.**
   - *Question:* Which entity signs the Meta and Anthropic terms and is the controller in the privacy notice? A legal view on Meta s.4.1(b) before the first real customer chat? Anthropic's written confirmation, or zero data retention, covering flagged data (and if neither, an AI vendor that is a Meta Solution Provider)? Who signs the DPIA, LIA, record-of-processing entry and the residual risk?
   - *Answer:* the default is accepted (Deepak, 10 Dec 2026). Stage 4 waits for the legal items. The builder drafts the documents in stage 2. Agreements are re-signed when the company is formed.
   - **Added after his answer** (critic-r4-10; not yet put to him): the legal view also covers the staff relay. Is a teammate's own WhatsApp account a "third party" under s.4.1(b)? Is the opt-in tick box valid consent from an employee under GDPR? May a teammate whose WhatsApp account is outside the European Region use the relay, given those terms' non-personal-use clause (section 5.13)?
   - **Still open:** the answers to each part. (compliance-2, compliance-5, compliance-14)
   - *Blocks:* stage 4 only, that is going live on the present number and the first real customer chat (section 5.12). Stages 1 to 3, and the 2b relay tests on staging, do not wait for it.
4. **Data.** *Answer:* yes, the default (Deepak, 10 Dec 2026). Anthropic processes chat text in the US; chats are purged after 90 days; release exports are encrypted at rest and deleted after 90 days (section 5.9). (drift-4, compliance-15)
5. **Staging.** *Answer:* yes (Deepak, 10 Dec 2026). A staging Worker on `workers.dev` with its own D1 and secrets, with the test number's webhook pointed at it (sections 5.11 and 5.12). (builder-1)
6. **Alerts, hours and access.** *Answer:* the default (Deepak, 10 Dec 2026). Owners get alerts. Support hours are Monday to Friday, 10:00 to 18:00 Dublin time, closed at weekends and on Irish public holidays, with no weekend cover. Owners and admins read chats; Bookings does not. The consent wording in section 5.4.5 is approved as written. (builder-3, compliance-6)
7. **Staff WhatsApp from personal phones.**
   - *Question:* After go-live, what happens to the "WhatsApp" buttons and the "WhatsApp hello" template that open `wa.me` from a teammate's own phone (`dist/staff-crm.js:137-139,319,351`, `dist/staff-command.js:393`, `server/crm.mjs:50-51`)?
   - *Answer, changed* (Deepak, 10 Dec 2026): "AND EVEN WE AS AGENTS WE CAN JUMPIN TO CONVERSION FROM DIFFERENT NUMBER TO TEXT TO CUSTOMER NEEDS". The design reads this as: staff can jump into a customer chat from their own WhatsApp numbers and text the customer. The staff relay does this (section 5.13, my call on the design). The customer still sees only the company number, and every message is recorded. At go-live the `wa.me` buttons become "Open chat in Operations", and "WhatsApp hello" is archived.
   - If Deepak instead wants customers to see a teammate's own number, a logged "Text from my own WhatsApp" button can be added later. It is not built now. (builder-2, compliance-8, drift-12)
8. **The numbers.**
   - *Answer, changed* (Deepak, 10 Dec 2026): "USE THE PRESENT NUMBER NOW AND I WILL CHANGE LATER". Stages 2 and 3 run on the test number and staging. At stage 4, +353 89 407 2044 is registered on the Cloud API (section 4; section 6, step 13). The new number comes later, through the runbook in section 5.8.
   - **Still open:** F1 below.
9. **Bot Fight Mode.** *Answer:* the default (Deepak, 10 Dec 2026). The delivery test decides the webhook URL (section 6, step 7), and Deepak checks the setting in that step. (builder-6)
10. **The Gmail bridge and the old mail script.** *Answer:* the default (Deepak, 10 Dec 2026). Resend is the main alert channel and the bridge is the fallback. `booking-mail.gs` stays exempt from the drift check until he retires it. Whether the bridge is on in live is checked in section 6, step 14(b).

**Follow-ups**, asked in one short message:
- **F1. The present number.** Whose SIM is +353 89 407 2044? Is it on WhatsApp or the WhatsApp Business app today? Can it receive an SMS or voice code? *Blocks:* section 6, step 13, and so stage 4. If the number is on WhatsApp, that account must be deleted before registration, and its chat history is lost for good (section 4).
- **F2. Languages.** The bot replies in English only (my call; builder-4). The AI notice, the acknowledgement, the return notice and the "We reply in English" line carry fixed translations for up to 6 languages (section 5.5.6). Is that enough, or should the bot reply in other languages? *Blocks nothing.*

## 8. Left to the builder

- Exact column types, the indexes listed in section 5.3.8, and the migration numbers.
- The exact Claude request fields and `anthropic-version`, after checking the claude-api skill.
- The Graph API version; whether Meta echoes `biz_opaque_callback_data`; the Meta error codes in section 5.3.6 and the shape of a Meta error body (section 5.3.4); the `system` message payload; the typing indicator call.
- Whether Meta shows a new number's id before registration, whether adding a number registers it at once, and whether one app webhook carries every number of the Messaging account (section 5.8; section 6, step 13).
- The HUMAN, STOP and yes word lists; the money, identifier and special-category patterns; the topic list. Each comes with tests.
- Which slots route the dashboard calls for session times.
- Cache API behaviour on `workers.dev`.
- Panel layout inside the existing Operations styles.
- The code fallback texts. The library entries hold the real wording.
- **If staging shows the 10 ms CPU limit is exceeded** (critic-r4-7). Durable Object alarms would not help: the fact-check says to plan for 10 ms of CPU on Durable Objects on the Free plan too. The fallback, in order:
  1. process one conversation per invocation instead of 3 (section 5.4.7), and fewer queued rows and alert jobs per sweep tick;
  2. if one conversation alone still exceeds it, stop and ask Deepak about Workers Paid (from about USD 5 a month, `docs/APPLICATION-SERVICE.md:84`; its CPU limits are **[unverified]**). It costs money, so it is his decision, not the builder's.
- The `subscribed_apps` call and whether the test account's subscription is separate (section 6, step 8); whether Resend refuses a `workers.dev` from address (section 5.7.2).
- What happens to a fetch beyond the 6 open connections, whether D1 calls count toward the 6, and whether an unread response body keeps a connection open (section 5.4.7). If D1 calls count, a fetch can still wait briefly behind one; the builder measures this on staging.
- Whether a teammate can turn on disappearing messages in a chat with a Cloud API business number, and its timers (section 5.9).
- Whether an inbound message carries `context.id` when a teammate quote-replies to a business message, and its exact shape (section 5.13).
- Whether a message can be sent to a BSUID when no `wa_id` is known (section 5.3.4).
- The seventh review's smaller notes (critic-r7-2 in section 10): take the MAX in `last_inbound_at` (5.3.3 step 1); gate the 5.4.8 step 6 hand-off in SQL on `state = 'human' AND assigned_to = ?email`, and its delete and un-assign on the person still failing the access rule; stop step 6 and raise one account alert when no owners are configured or it would remove every teammate; cancel queued staff-audience rows about deleted chats in the Delete this contact batch; apply the staff access rule in the Operations staff-reply commit (5.4.3); delete `wa_staff_phones` rows that only hold an expired code.
- The category Meta gives `staff_alert` at review, and the shape of the `template_category_update` event (section 5.13).
- The translation language list, at most 6, and the fluent-speaker check (section 5.5.6).
- Whether Meta's test number counts toward the portfolio's 2-number limit, and Meta's per-account callback override if staging must receive test-number traffic after go-live (section 6, steps 2 and 7).

## 9. Risks

- **Meta terms s.4.1(b)** on sharing data with Anthropic, and possibly the relay's forwards to teammates' own phones. Mitigation: minimal and filtered data, the DPA accepted and a 5.a.iv vendor list written before stage 4 (section 5.9), the bot kept narrow, and a legal view **before the first real customer chat** (Q3), not "before scale".
- **Facts the bot repeats** while the website still contradicts the Terms. Mitigation: the bot does not launch until question 2 is answered, the library is published and the site PR matches.
- **Scope.** Stages 1a and 1b touch every public page. Mitigation: tokens and blocks fall back to code defaults and neutral text, and the drift check proves no literal is left behind.
- **CPU spent inside `waitUntil`** probably counts toward the 10 ms. Mitigation: AI work is mostly waiting on I/O, and the per-invocation budget limits it. Measure it on staging (Q5). If it is over, one conversation per invocation, then Workers Paid with Deepak's OK (section 8).
- **D1 daily quotas** are shared with the whole site. Mitigation: single-row counters, indexed sweeps, no `COUNT(*)` on message tables, an inbox that polls only a change marker, and bounded writes on refused webhooks.
- **Resend quota** is shared with sign-in codes. Mitigation: daily alert caps; the Gmail bridge fallback, which can be about 5 minutes late and keeps its own tries; and the "Alert emails are failing" state in Operations when both fail (section 5.7.2).
- **Bot Fight Mode** could silently block webhooks. Mitigation: the first stage 2 test, the `workers.dev` fallback, and alerts on refused requests.
- **The new number** likely starts with a fresh quality rating (partly confirmed), and customers may see a separate chat **[unverified]**. Mitigation: the old-number path for at least 30 days, and announcements only inside open windows or to opted-in contacts (section 5.8).
- **Business verification** may wait on company registration. Mitigation: the test number covers stages 2 and 3, and the present number plus the later new number fit the 2-number limit (section 6, step 2).
- **Deleting the present number's WhatsApp account** before registration, if it is in use, loses its chats for good. Mitigation: F1 first, chats exported, and Deepak does it himself (section 6, step 13).
- **Customer text on personal phones** through the staff relay. It is not end-to-end encrypted, and it lands in the teammates' own chat backups. Mitigation: only verified owners and admins; identifiers masked and sensitive turns hidden in alerts and forwards; routing that asks "Which chat?" rather than guess; a "not linked" label on every message about an unlinked chat; the staff note's backup and monthly clearing rules, confirmed by a tick at connect, with delete notices after erasure and leaving steps on removal; removal at once with team access, because every staff-phone send and relay action checks the role and the sweep removes phones of people who lost it; the DPIA and Q3 cover it (sections 5.4.3, 5.9 and 5.13).
- **A lost or stolen staff phone** can act as that teammate in the relay. Mitigation: the phone lock in the staff note; an owner removes the phone in Operations at once; every relay action is logged; templates, linking, opt-outs and deletion stay in Operations (section 5.13).

## 10. Review log

Each review item and where it is handled. Items marked "round 2" were reopened by the completeness review and are now resolved as described. The completeness review's new problems are critic-r1-1 to critic-r1-18, the second completeness review's are critic-r2-1 to critic-r2-9, the third's are critic-r3-1 to critic-r3-5, the fourth's are critic-r4-1 to critic-r4-12 (its must-fix items are 1 to 5, its other items 6 to 12; its first other item only confirmed the critic-r3 fixes), the fifth's must-fix items are critic-r5-1 to critic-r5-4, the sixth's are critic-r6-1 and critic-r6-2, and the seventh's are critic-r7-1 (must-fix) and critic-r7-2.

builder-1: Deepak said yes to staging (Q5). 3, 5.11 and 5.12.
builder-2: Deepak changed Q7. The staff relay, 5.13, including the old buttons.
builder-3: consent mechanism in 5.4.5 and 5.7.3. Deepak approved the wording and no weekend cover (Q6).
builder-4: my call (English-only replies, with translated notices), 5.5.4 and 5.5.6. Put to Deepak as follow-up F2.
builder-5: Deepak accepted Q1. Permissions in 5.2.4.
builder-6: Deepak accepted Q9. The 2-probe PR in 5.12 and 6, step 7.
citations-1: 5.2.2, 5.2.5 and 5.2.9.
citations-2: 5.7.2.
citations-3: 5.7.2.
citations-4: 5.2.4 and 5.6.
citations-5: 5.2.6 and 6, step 14.
citations-6 (round 2): 3, and 5.2.5, which now defines the `whatsapp` copy surface.
citations-7: 5.8.
citations-8: 5.2.8.
citations-9: 5.2.5 (money patterns always blocked).
citations-10: 5.3.2 (alerts inserted as jobs, sent later) and 5.7.2.
citations-11: 5.6.
citations-12: 5.6.
citations-13: 1.
compliance-1 (round 2): the link code is matched in the webhook batch, in any state, and stored only as "[code removed]" (5.3.3, step 7, and 5.4.6). Tests in 5.11.
compliance-2: Deepak accepted the Q3 default; its answers are still open. Vendor list in 5.9.
compliance-3 (round 2): the first automated message of every kind carries the notice and the privacy link, including `ack-notice` while the bot is off (5.5.6). Privacy PR mandatory (5.9, 5.12 stage 4).
compliance-4 (round 2): one filter drops every content category for the bot and for Suggest (5.5.4, 5.5.8). Also 5.4.1.
compliance-5: Deepak accepted the Q3 default; its answers are still open.
compliance-6: 5.4.5, 5.7.3 and 6, step 10. Deepak approved the consent wording and no weekend cover (Q6).
compliance-7 (round 2): STOP in the webhook in any state, a `closed` row when no chat is open, and the confirmation as a queued send with a count-only budget (5.3.3, 5.3.4, 5.4.4, 5.4.8).
compliance-8: Deepak changed Q7. The staff relay, 5.13.
compliance-9 (round 2): the 2-probe PR goes live before the rest of stage 2 (5.12), then the delivery test (6, step 7).
compliance-10: 5.3.3 and 6, steps 5 and 8.
compliance-11 (round 2): the notice on the first automated message of every kind, the return notice, and fixed translations for up to 6 languages (5.5.6). English-only replies stay my call (follow-up F2).
compliance-12: 5.5.4 and 5.5.5.
compliance-13: 5.5.4 and 5.6.
compliance-14: drafts in 5.9, the relay included. Sign-off is part of Q3, still open.
compliance-15: Deepak accepted Q4: exports encrypted and deleted after 90 days (5.9). Written-OK lists in 5.12.
compliance-16 (round 2): D1's 2,000,000-byte limit is in 3, and every stored value is capped below it (5.3.2, step 8). Since critic-r4-4 no raw body is stored at all.
reliability-1: 5.4.2.
reliability-2: 5.3.4 and 5.4.2.
reliability-3: 5.4.2 and 5.4.3.
reliability-4 (round 2): the window rule applies to every free-form send (5.4.3). Also 5.3.3 and 5.4.2.
reliability-5: 5.3.5.
reliability-6: 5.3.2 (the route sits before `checkOrigin`; since critic-r4-4, a failing batch is retried change by change and answers 503 instead of storing the raw body).
reliability-7: 3, 5.3.8, 5.6 and 5.10.
reliability-8: 5.3.3.
reliability-9: 5.3.3 and 5.4.4.
reliability-10: 5.3.6.
reliability-11: 5.3.8 and 5.7.4.
reliability-12: my call (cost defaults), 5.10.
reliability-13: 5.3.3 and 5.4.1.
reliability-14: 5.4.7.
reliability-15: 5.7.2.
reliability-16: 5.3.4 and 5.8.
reliability-17 (round 2): the signature header is checked before any read, 3 MB is marked [unverified], and the limiter runs before reading bodies over 256 KB (5.3.2, steps 2 to 4).
reliability-18: 5.3.4.
drift-1: 5.2.7 (rendering, stage 1b). The stance answers are Q2, still open.
drift-2: 5.2.7.
drift-3 (round 2): 5.2.3 and 5.2.7. The contact topic `pricing` is allowlisted (5.2.3, 5.2.8).
drift-4: 5.9 and 5.2.2. Deepak accepted Q4.
drift-5 (round 2): the allowlist table, constants in the WhatsApp code, and a run on main before the stage 1a PR (5.2.8).
drift-6: 5.2.5.
drift-7: 5.2.3 and 5.2.10.
drift-8: 5.2.2, 5.2.7 and 5.7.1.
drift-9: 5.2.2.
drift-10: 5.2.6.
drift-11: 5.8.
drift-12: Deepak changed Q7. The staff relay, 5.13.
drift-13: 5.2.7.
drift-14: 5.2.6 and 6, step 14.
drift-15: 5.2.5 (money patterns always blocked, no `showPrices` dependency).
drift-16 (round 2): server fallbacks use `COMPANY_EMAIL_DEFAULT` (5.2.3), and `docs/login-mail.gs` moves to a script property too (5.2.8; 6, step 14).
drift-17: 5.2.6.
drift-18: 5.2.7.
drift-19: 5.8.
critic-r1-1 (outbox order): commit, then budget, then insert, each gated on the one before; queued sends move to `sending` the same way (5.3.4).
critic-r1-2 (dedupe after hand-back): `handoff_count` in every system-message and alert key (5.3.4, 5.4.1, 5.7.2).
critic-r1-3 (bot-off and paused path): new chats always start in `bot`, and `handoff()` is the only way into `waiting_human` (5.3.3, 5.4.1, 5.4.2 step 5).
critic-r1-4 (template route leak): the route returns only `templates`-surface entries, merged by id since critic-r2-8; the person sheet's first-WhatsApp-template rule is guarded by the gate (5.2.6).
critic-r1-5 (low-quota purge): WhatsApp alerts live in `wa_jobs`, which the bridge's low-quota skip never touches (5.7.2).
critic-r1-6 (untrue template wording): "We have an answer to your question. Reply here to see it." (5.4.5, 5.8; 6, step 10).
critic-r1-7 (runbook contradiction): the old-number path in 5.3.3, and the runbook in 5.8 closes no chats.
critic-r1-8 (D1 row limit): as compliance-16 (3, 5.3.2). No raw body is stored since critic-r4-4.
critic-r1-9 (cost figure): EUR 0 at 300 messages and about EUR 7 at 1,500; templates never free (4).
critic-r1-10 (unverified facts stated as fact): marked [unverified] or partly confirmed in 3, 5.3.2, 5.8 and 9; "250 business-started chats" removed from 6, step 2.
critic-r1-11 (fact-check says "sub-processor"): 5.9 follows the fact-check's own DPA entry (processor). The fact-check's summary line has since been corrected and says processor too.
critic-r1-12 (webhook access change): the 2-probe PR needs written OK as an access change (5.3.2, 5.12).
critic-r1-13 (cron slots): 4 of the account's 5 (5.4.8).
critic-r1-14 (budget conflict): reserve and count-only modes (5.10), used in 5.3.4, 5.4.3 and 5.4.4.
critic-r1-15 (rendering split): all rendering, fallbacks and the last-good copy ship together in stage 1b (5.2.7, 5.12).
critic-r1-16 ("the owner's decision"): the markers "(my call)" and "(Deepak, 10 Dec 2026)" in the header; every such phrase replaced (5.3.2, 5.5.4).
critic-r1-17 (citation errors): `server/public.mjs:54-57` for the reserve pattern (5.10), and the person sheet's match by channel (5.2.6).
critic-r1-18 (DPA "on file"): accepted when the Anthropic account is created, and recorded in the vendor list (5.9; 6, step 11).
critic-r2-1 (crm_jobs topic CHECK): alert emails move to a new `wa_jobs` table (5.3.8). Resend leases them in `server/notify.mjs`; the Gmail bridge takes them through an `a-` id prefix in `crmBridgeClaim` and `crmBridgeDone`, code only, as weekly jobs use `w-`. One cap mechanism, the `wa_counts` reserve (5.7.2, 5.10). Also 5.3.2, 5.3.3, 5.4.1, 5.11 and 5.12.
critic-r2-2 (pre-checks on the newest turn only): the pre-checks run over every pending turn, before the fixed replies and again in the extra round; more than 20 pending turns hand off (5.4.2 steps 5 to 7 and 12, 5.5.4). Burst tests in 5.11.
critic-r2-3 (STOP not enforced on sends): the opt-out rule in every customer commit except the STOP confirmation; STOP cancels every queued customer row, clears the claim and tells the relay teammate (5.3.3 step 5, 5.4.3, 5.4.4, 5.6, 5.13). Tests in 5.4.4 and 5.11.
critic-r2-4 (two teammates replying): staff and relay commits need the chat not `human` with another teammate; the relay commit also needs the author's phone and role; TAKE and Take over are the explicit override (5.4.1, 5.4.3, 5.6, 5.13). Tests in 5.11.
critic-r2-5 (give-up with a NULL claim): one definition of releasing a claim, and the give-up predicate treats NULL as free (5.4.2). Test in 5.11.
critic-r2-6 (forward nudge): its own message kind, key and commit, with an email job when it is refused (5.3.4, 5.4.3, 5.10, 5.13). Test in 5.11.
critic-r2-7 (chat number reuse): `num` comes from a counter that never goes back (5.3.8, 5.4.8). Test in 5.11.
critic-r2-8 (template route switch): the route merges library and setting templates by id; the old editor goes only after every copied template is published or archived (5.2.6, 5.2.9, 5.13). Test in 5.11.
critic-r2-9 (read and typing before the gates): sent only when the model will be called, never during a pause (5.3.4, 5.4.2 step 9). Test in 5.11.
critic-r3-1 (handoff loops): `handoff()` is a guarded transition: it runs only from `bot` or `human`, and its other statements are gated on a fresh `handoff_id`, so a chat already `waiting_human` or `closed` gets no new count, notice or alert. One `sendFailed` decides what a failure does: replies hand off, system messages are only recorded, staff-phone rows get an email. A handoff for a delivery failure sends the customer nothing. Stuck rows move to a new `unknown` status once (5.3.4, 5.3.5, 5.4.1, 5.4.8). Tests in 5.11.
critic-r3-2 (send error row state): each fetch outcome sets the row's next state. Meta refusals with a retryable code go back to `queued` with backoff, and the runner reuses its `reply:` row without a new model call or budget count. Account-wide codes re-queue behind the pause. Only a timeout, a thrown network error or a 5xx without a Meta error body is `unknown`. Staff-phone rows never hand off. `sending_at` replaces `created_at` for stuck rows. The post-check list in 5.5.5 now matches 5.3.6 on Anthropic errors (5.3.4, 5.3.5, 5.3.6, 5.3.8, 5.4.2 steps 4, 13 and 14, 5.5.5). Tests in 5.11.
critic-r3-3 (quiet `human` chats and stale window warnings): the webhook moves `window_warn_at` with each customer message in `waiting_human` or `human`. Warning keys carry `last_customer_at`, and a warning is skipped when staff wrote last. A teammate without a connected phone, or whose forward or nudge was refused or failed, gets one follow-up email per unanswered episode, keyed on `answered_seq`, which staff replies now set (5.3.3 steps 4 and 8, 5.4.1, 5.4.3, 5.7.2, 5.7.3, 5.7.4, 5.13). Tests in 5.11.
critic-r3-4 (Resend retries starve the bridge): `wa_jobs` counts Resend and bridge tries apart. Resend tries once while the bridge is on, and backs off while it may try again. A give-up, or a job unsent 30 minutes after it was due, sets an `alerts` health row shown in Operations. The "never zero times" claim is removed (5.3.6, 5.3.8, 5.6, 5.7.2, 5.13, 9). Test in 5.11.
critic-r3-5 (go-live webhook gap): messages for an unknown number id are stored and handed to staff, never dropped. Stage 4 points the live webhook first, then adds the number, then deploys the ids, then finishes registration. The number-move runbook uses the same order (5.3.3, 5.4.2 step 5, 5.8, 5.12 stage 4; 6, steps 8 and 13; 8). Test in 5.11.
critic-r4-1 (relay current-chat misroute): routing refuses rather than guesses. The current chat is used only when every message sent to this phone about a customer chat in the last 24 hours was about that chat (my call, stricter than the critic's "since the last text"). A "#<num>" must name a chat assigned to the teammate or one they were sent something about; any other needs TAKE first. A quote of a message about no single chat never falls through to the current chat. The read batch gains these reads, with a new index (5.3.2 step 7, 5.3.8, 5.13). Tests in 5.11.
critic-r4-2 (fixed replies and STOP bypass caps): the per-sender caps are reserved before any runner reply, fixed replies included (5.4.2 step 7, 5.3.3, 5.10). A STOP queues the confirmation, the teammate notice and a `closed` row only when it starts a new opt-out episode; the contact's `last_inbound_at` ignores STOPs to mark that; the confirmation's commit survives a second STOP in the same episode (5.3.3 steps 1, 2 and 5, 5.4.3, 5.4.4). Tests in 5.4.4 and 5.11.
critic-r4-3 (queued sender counts before it claims): each queued-send batch is gated first on the row still being `queued` with the `counted` value read, then the budget, then the move to `sending`; every cancel and post-fetch update names the state it expects (5.3.4). Test in 5.11.
critic-r4-4 (raw inbox unmasked): no raw body is stored. The webhook classifies and masks in memory; a failing batch is retried change by change, answers 503 so Meta redelivers, and gives up with a `wa_events` row after five failures of one payload. `wa_inbox_raw` and the sweep's reprocessing step are removed. Staff texts holding an identifier are refused. D1 Time Travel (7 days, [unverified]) is in 3 and in the privacy PR, the erasure list, the DPIA and the retention text (5.1, 5.3.2, 5.3.3, 5.3.8, 5.4.8, 5.6, 5.9, 5.10, 5.13). Tests in 5.11.
critic-r4-5 (staff-phone sends skip the role check): one staff access rule, the one `operationsRole` and `accountIdentity` use (owners by env or enabled admins, never on the retired list), applies to every staff-phone commit, every relay action, JOIN, alert recipients and the email render. The sweep deletes the phone rows of people who fail it and hands their `human` chats off unassigned with the reason "teammate removed" (5.4.1, 5.4.3, 5.4.8 step 6, 5.7.1, 5.7.2, 5.13, 9). Test in 5.11.
critic-r4-6 (`tries = 0` double counting): a `counted` flag on each row replaces it; the budget runs only for `counted = 0`, and the over-count from later cancels is accepted as the safe side (my call) (5.3.4, 5.3.8, 5.4.2 step 13). Test in 5.11.
critic-r4-7 (timing and the CPU fallback): the read receipt has a 3 s timeout and runs alongside Claude; Claude's timeout leaves 12 s for the send; with fewer than 12 s left the reply stays `queued` for the next claim; the queued sender in `waitUntil` starts no row in the last 12 s. Section 8 drops Durable Object alarms as the fallback (10 ms CPU there too) and names one conversation per invocation, then Workers Paid with Deepak's OK (5.3.4, 5.4.2 steps 4, 9, 10, 12 and 13, 5.4.7, 8, 9). Test in 5.11.
critic-r4-8 (Meta set-up steps): step 4 creates the real Messaging account in EUR; templates are approved again on the real account before stage 4; a new `subscribed_apps` step comes before registration; relay phones connect on live only after stage 4 (5.12 stages 2b and 4; 6, steps 4, 10, 13 and 16).
critic-r4-9 (staging set-up): the 2-staging PR lists the staging vars and secrets that `stageAccess` and `siteAddressRedirect` need, adds `GRADHARBOUR_ALERT_FROM` so alerts do not come from a `workers.dev` address, and updates `docs/STAGING-RUN.md`; Deepak adds the staging Google callback (5.3.1, 5.7.2, 5.12; 6, step 6).
critic-r4-10 (staff relay under Meta's rules): checked in the fact-check's new staff-relay section. No rule bans the relay; the "third party" question, employee consent and non-EEA accounts go into the DPIA and Q3, marked as added after Deepak's answer; `staff_alert` may become marketing, which raises an alert and stays capped with the email fallback; the relay is never called end-to-end encrypted; the staff note requires encrypted backups; the vendor list, erasure list and DPIA name the chat backups (3, 5.3.3, 5.9, 5.13; 7, Q3; 9).
critic-r4-11 (staff STOP reply and number windows): the "Removed" reply is queued with the phone's id in `to_id` and is exempt from the phone and access checks; the teammate's window is kept per number id with `window_number_id` (5.3.4, 5.3.8, 5.4.3, 5.8, 5.13). Tests in 5.11.
critic-r4-12 (small consistency items): (a) no 60-minute customer step after a handoff that sends the customer nothing; (b) a staff reply to a chat with no notice yet starts with the `ack-notice`; (c) alert recipients filtered by the staff access rule, not `crmAlertRecipients` alone; (d) the consent YES is stored on its conversation only, and the number-move runbook sends no templates; (e) the purge removes a contact's opt-out with the contact, which is safe because nothing can be sent without a conversation (my call) (5.3.3, 5.3.8, 5.4.1, 5.4.3, 5.4.4, 5.4.5, 5.5.6, 5.6, 5.7.1, 5.7.3, 5.8, 5.9). Tests in 5.11.
critic-r5-1 (six open connections): one fetch limiter per invocation, at most 5 open fetches (my call), shared by Claude, read receipts, Meta sends and Resend. Every timeout starts only once its fetch holds a slot, and a Meta send takes its slot before the batch that moves its row to `sending`; waiting counts against the caller's deadline. A send that gets no slot in time makes no fetch, so its row stays `queued` with no try used and is never `unknown`; a Resend job gives back its try; a read receipt with no free slot is skipped (3, 5.3.2 step 10, 5.3.4, 5.4.2 steps 9, 10 and 13, 5.4.7, 5.7.2, 8). Test in 5.11.
critic-r5-2 (subscription after the number): the `subscribed_apps` call moves to section 6, step 8, right after the live webhook and before the number is added. So a message that arrives before the ids are deployed reaches live and is stored as an unknown-number chat (5.12 stage 4 steps 1, 2 and 4; 6, steps 8 and 13; 8).
critic-r5-3 (relay copies outlive retention): a second required, versioned tick at connect; the staff note clears the chat monthly and backs up again (or uses disappearing messages if possible, [unverified]), with a monthly email reminder; Delete this contact first inserts a delete notice, with no message text, for each teammate who was sent something about the chat or relayed into it; every path that deletes a phone row emails the leaving steps. These go as a new `staff` job topic, uncapped and exempt from the access filter. The privacy PR, DPIA, erasure list and retention text say that owners and admins who connected a phone get alerts and forwards, and that those copies are kept about one month at most (5.3.8, 5.4.8 steps 6 and 10, 5.7.2, 5.9, 5.13, 8, 9). Tests in 5.11.
critic-r5-4 (link state hidden on staff phones): every message to a staff phone names a chat by a label built at send time, "#<num> (not linked: no account details)" for an unlinked contact; the linked email never goes to a phone; a `staff_alert` template is followed by the labelled full alert before anything can be relayed; TAKE has a defined reply; the staff note has the rule (5.4.6, 5.9, 5.13, 9). Tests in 5.11.
critic-r6-1 (leaving email on every sweep tick): the leaving-steps job is inserted only when a verified phone row is really deleted, by one `INSERT ... SELECT` from that row placed before the `DELETE`, keyed `wa-leave:<email>:<verified_at>`, so a repeat is a no-op and nobody without a connected phone gets it. The sweep's step 6 also clears `assigned_to` on the person's `bot` chats, so a removed teammate is found once and never again (5.4.8 step 6, 5.7.2, 5.9 staff note, 5.13). Tests in 5.11.
critic-r6-2 (relay misroute after Delete this contact): the staff-audience rows about the deleted chats are kept as markers, with `conversation_id` NULL and a new `deleted_num`; rule 3 counts them as another chat; a quote of a message about a deleted chat, or of one not found, goes to rule 2 only and never to the current chat, and answers "#<num> was deleted." when the chat is known; the purge removes the markers 90 days after `created_at`, with a new partial index (5.3.2 step 7, 5.3.8, 5.9, 5.13). Tests in 5.11.
critic-r7-1 (a refusal reply could unlock a stranger's chat): the "#<num> is not one of your chats" refusal is stored with `no_route = 1`; rule 1 routes only quotes of alerts, warnings, forwards, nudges, re-sent alerts, TAKE replies and echoes; rule 2 and the step 7 read count only alerts, warnings and forwards. A quote-reply to the refusal, or the same "#<num>" again, stays refused (5.3.2 step 7, 5.3.8, 5.13). Test in 5.11.
critic-r7-2 (stray text after BACK): rule 3 uses the current chat only while it is `human` and assigned to the teammate, since Hand back keeps `assigned_to` (5.13). Test in 5.11. The seventh review's other notes (MAX for `last_inbound_at` in 5.3.3 step 1; SQL gates on the 5.4.8 step 6 batch; a guard when no owners are configured; cancelling queued staff rows on Delete this contact; the staff access rule on Operations replies; removing pending-only phone rows) are left to the builder in section 8.
