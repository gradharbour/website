# Email marketing

Operations > Growth > Email marketing, for owners and admins. One email with career tips or an offer goes to the people who agreed to such emails, and to nobody else. Ordered by a founder on 30 December 2026: the accounts without a service can be used for it.

## Who can get one

Only who said yes. Our privacy page promises that, and the law asks for it.

| Who | Where they say yes |
| --- | --- |
| Somebody with a fit check or CV results by email | They tick the box for tips and offers on the form |
| Somebody with an account | The first page of their dashboard asks once: "Career tips and offers by email?" Only somebody without a service is asked. The box under Details, Your emails, changes it at any time, for customers too |
| Anybody else in Contacts | A teammate writes down there where and when they agreed |

Every yes and every no stands in Contacts, with the day and where it was said. These people are left out, and the page says how many they are:

- who did not say yes yet, and who said no;
- who is marked Do not contact, is archived in Contacts, or has an address that does not work;
- who got one in the last 7 days, until you tick "Also to the ... who got one in the last 7 days";
- an account that is being deleted, and the addresses of the team.

An account that the team churned can still get one, when they agreed. "Leave for now" in the dashboard takes the yes back.

## Write and send one

1. Press **New email** in Growth. Or tick accounts on the Database page, under Accounts without a service, and press **Email**.
2. Choose who gets it: accounts without a service, contacts, customers. The number beside each group says how many can get it now.
3. Write the subject and the text, and choose a button if you want one. The right side shows how it arrives. The site adds the greeting with the first name, why they get it, the unsubscribe link and our postal address.
4. Press **Send me a test**. It goes to your own address. The team can send 10 tests a day.
5. Press **Send to ... people**, then **Yes, send it**.

What you wrote stays on your device until it is sent.

## What happens then

- The first 20 get it at once. The others get it by themselves: 20 an hour between 9 and 18 o'clock Irish time, at most 40 in 24 hours. Our email sender takes 100 emails a day in its free plan, and log-in codes and the emails to customers need the rest.
- Press an email in the list to see how far it is, who got it and who unsubscribed. **Stop** ends it for everybody who still waits. **Go on** lets it go to them after all. **Use again** opens its words as a new email.
- Everybody is asked for once more right before it is their turn: who took the yes back meanwhile gets nothing.
- Nobody gets the same email twice, also when a connection breaks in the middle.
- **Unsubscribe** in an email works without a log-in. It takes the yes back everywhere: in Contacts, in the dashboard, and for the drafts with tips under Messages, Emails to approve. The mailing counts it.

## What has to be there first

The page says what is missing, and sends nothing until it is there:

- the postal address of the company: Settings, Company details. It has to stand under every such email;
- the key of the email sender, `GRADHARBOUR_RESEND_KEY`, and the key that signs the unsubscribe links, `GRADHARBOUR_CONTACT_KEY` ([HOSTING.md](HOSTING.md)).

## How it works

- `server/mailings.mjs` does all of it: who can get one, the words, the sending, the routes. The comment at its top names the routes. The page: `dist/staff-mailings.js` (the list, one of them), `dist/staff-mailing-write.js` (the sheet where one is written).
- The answer to "may we?" is `crm_people.consent = 'opt_in'`. `candidates.tips` keeps what somebody answered in the dashboard, so that it asks only once.
- A mailing is a row in `mailings`, with a row in `mailing_sends` for each person. A lot of 20 is claimed before it leaves, under a number of its own. When the answer of the sender gets lost, the same lot goes again under the same number, and the sender knows it. After 23 hours it does not ask any more: those rows say "Not sent".
- The hourly run sends the next lot (`mailingsHourly`, called in `server/ops-alerts.mjs`).
- Who got which email is deleted 90 days after everybody had it (`MAILING_KEEP_DAYS`, also on the privacy page). The numbers stay. When somebody's account or contact is deleted, their rows go too.
- With a bigger plan of the sender, `MAILING_DAY` and `MAILING_LOT` can go up. The Free plan of Cloudflare allows 50 calls to other services in one run.
- `server/check-mailings.mjs` plays all of it through with a clock of its own and a made-up sender. `server/check-mailings-page.mjs` does it in a browser.
