# WhatsApp: the assistant, handoff to the team, and the number

Code: `server/whatsapp.mjs`, screen `dist/staff-whatsapp.js` (Operations > WhatsApp), test `node server/check-whatsapp.mjs`.
Migration `0031_whatsapp` adds `wa_chats` and `wa_messages`. Full design: `docs/superpowers/specs/2026-12-10-whatsapp-agent-design.md`.

## How it works

1. A customer writes to the company number. Meta's Cloud API posts the message to `/api/whatsapp/webhook`, signed
   with the app secret. Unsigned posts and posts for another number are refused or ignored.
2. The automatic assistant answers only from **published** knowledge library entries that have **WhatsApp replies**
   ticked, using each entry's **Words that bring this answer up** (the longest matching phrase wins). Placeholders such
   as `{booking_link}` and `{whatsapp_number}` are filled in; an entry with a placeholder the site cannot fill is not used.
   The first reply says it is an automatic assistant and that PERSON reaches the team.
3. The chat goes to the team (state "Needs a person") when the person asks for one, the matching entry is set to
   **Hand to a person**, nothing in the library answers, or the assistant is off. The customer is told a person will
   reply. The teammates on the handoff list (or the form-alert people) get an email (through Resend, or the company Gmail bridge),
   and automations see the event **WhatsApp chat needs a person** (make a task, email the team, call a webhook).
4. In Operations > WhatsApp anyone with Messages access can take a chat, give it to a teammate, reply, hand it back
   to the assistant or close it. While a teammate has a chat, the assistant stays quiet. When the customer wrote last
   (a reply WhatsApp refused does not count), the chat shows "Needs a reply" here and in the Unified inbox. The
   teammate gets one email when someone else gives them a chat, and one when the customer
   writes again after a team reply; if they have left the team it goes to the handoff list. WhatsApp allows a free reply
   only within 24 hours of the customer's last message. A reaction, a sticker or a number change is kept, but it gets
   no answer, does not open a closed chat and does not need a reply.
5. STOP stops every message to that person; START turns them back on. When the person is deleted, the bare number stays,
   so that STOP holds.
6. AI answers (Claude Haiku) are off by default. When an owner turns them on and `ANTHROPIC_API_KEY` is set, they are
   used only when no words match. The AI must name a library entry, and a reply with a price, a promise or a
   placeholder is never sent: the chat goes to the team instead. At most the owner's daily number of AI answers
   (Operations > Settings > AI spend caps, 100 a day by default, counted per Irish day): past it the chat goes to the
   team with the reason "Daily AI answer limit reached" and the owners get an alert.

## The number

Owners change the company number in Operations > WhatsApp > Number and assistant. The website footer, Contact page
and booking page follow at once through `/api/site-info`. `GRADHARBOUR_WHATSAPP_NUMBER` in `wrangler.jsonc` is the
fallback when no number is saved. It is kept nowhere else: no page or script holds its own copy. Moving to a new number at Meta also needs the new `WHATSAPP_PHONE_NUMBER_ID`.

## Connecting to Meta (Deepak does these steps)

Nothing is sent or received until these are set. Replies are kept in Operations as "Not sent" until then. An owner reads the same steps in Operations > WhatsApp > Number and assistant > **Connect the number at Meta**; the
secrets can also be added in Cloudflare's dashboard: Workers & Pages > `www` > Settings > Variables and Secrets.

1. In Meta Business Suite, create a WhatsApp Business app and add the number. A number used in the WhatsApp or
   WhatsApp Business phone app must be removed from it first (export its chats; this cannot be undone).
2. Set the secrets on the Worker (values are typed into the terminal prompt, never into files or chat):
   - `npx wrangler secret put WHATSAPP_TOKEN` (a permanent system-user token with `whatsapp_business_messaging`)
   - `npx wrangler secret put WHATSAPP_APP_SECRET` (App settings > Basic > App secret)
   - `npx wrangler secret put WHATSAPP_VERIFY_TOKEN` (any random text of 16+ characters; the same text goes into Meta)
   - `npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID` (WhatsApp > API setup > Phone number ID)
   - optional: `npx wrangler secret put ANTHROPIC_API_KEY` for AI answers
3. In Meta, WhatsApp > Configuration: callback URL `https://gradharbour.com/api/whatsapp/webhook`, the verify token
   from step 2, and subscribe to the `messages` field.
4. Before going live: the privacy notice must say that WhatsApp chats are kept and, if AI answers are on, that
   Anthropic processes them. That wording waits for Deepak's written OK, as for every legal page.
