# The job mailbox

A customer can have two addresses, given on their dashboard or by the team (customer, Details, "Email addresses"):

- **Email for applications.** It stands on the CV and in application forms, and employers answer there. Without one we use the address they log in with.
- **Personal email (optional).** It gets a copy of the weekly and monthly reports and nothing else, and only after its owner used the link we send there. Every copy has a link that stops them.

We read the mailbox of the first address in one of two ways:

1. **Gmail by a button.** We send one email, the customer presses one button and says yes at Google. This is the first choice. It works for a Gmail and for up to 100 people.
2. **Forwarding.** About five minutes of somebody with the mailbox open. For Outlook and others, and when the 100 are used.

## Gmail by a button

Customer, **Account**, **Job mailbox**, **Send connect email**. For many at once: **Control**, **Send connect emails**, at most 25 in one time; it shows who gets one first. Owners and admins, and people with the access Applications for the customers of their roles, may send it. Only owners and admins can press **Disconnect**.

The link in the email works for 7 days, for one mailbox, and a new email ends it. The customer needs no log-in. Only the address they apply with can be connected: with another one nothing is saved, and the block says "Wrong Gmail chosen". We may read and nothing else.

| Words | What to do |
|---|---|
| Google connection is not set up yet | A founder does the steps below |
| Connect email goes out soon, Connect email sent, Opened | Wait. After some days: ask the customer, or Send again |
| Connect email not sent | Look at the address the customer logs in with. Then Send again |
| Wrong Gmail chosen | Tell the customer which address it has to be, or correct "Email for applications". The link still works |
| Link ended | Send again |
| Stopped | The customer took it back at Google, or changed the password. The customer has a new email and the lead one task, which closes by itself |
| Connected | Nothing |

When the activity log says "Google gave no connection", the customer read "Google did not answer". Look in the logs of the Worker for "Gmail connection failed": `invalid_client` is a wrong value in step 7 below, 403 a Gmail API that is not switched on (step 2), anything else a Google that was slow or down.

### Set it up: a founder, once, in Google Cloud (console.cloud.google.com)

1. Make a project "GradHarbour" with the company account.
2. **APIs & Services > Library:** switch on **Gmail API**.
3. **Google Auth Platform > Branding:** name GradHarbour, support@gradharbour.com, home page `https://gradharbour.com`, privacy page `https://gradharbour.com/privacy`, domain `gradharbour.com`.
4. **Data access:** add one scope, `https://www.googleapis.com/auth/gmail.readonly`.
5. **Audience:** External, then **Publish app**, so that it says "In production". In "Testing" every connection ends after 7 days.
6. **Clients:** Create, type Web application. Redirect address: `https://gradharbour.com/api/application-service/mailbox/callback`.
7. In Cloudflare, Worker `www`, **Settings > Variables and Secrets**, add as secrets: `GRADHARBOUR_GOOGLE_CLIENT_ID` and `GRADHARBOUR_GOOGLE_CLIENT_SECRET`. No third one: the key for the stored permission comes out of `GRADHARBOUR_PORTAL_VAULT_KEY`.
8. Test with a Gmail of your own, given as "Email for applications" of a test customer. An address that belongs to the team or the company is refused.

### The limit of 100

Until Google has reviewed the app, everybody sees a warning ("Google hasn't verified this app"), and at most 100 people can connect, counted over the whole life of the project. Control shows how many we used and warns from 80; at 100 no connect email goes out. Google also counts somebody who said yes with a wrong Gmail, so its own number (Audience, "OAuth user cap") can be higher than ours.

The review takes weeks, so start it at 80. Google asks for: the domain proven in Search Console, the home page and the privacy page, a reason for the scope, a video of the whole way, and, because we store what we read on a server, a security assessment by an approved company, again each year. One point to settle before: Google lets people read a customer's emails only when the customer agreed to it. Our page says it above the button; ask Google whether that is enough.

## Forwarding

The mailbox forwards its mail to a secret address of its own, `jobs+<22 letters>@gradharbour.com`. The Worker reads it (`server/job-inbox.mjs`) with the rules of the employer emails (`server/employer-mail.mjs`): a clear answer moves the role, an unclear one goes to a person.

### Switch it on: a founder, once for all customers

In Cloudflare, gradharbour.com:

1. **Email > Email Routing > Settings:** turn **Subaddressing** on.
2. **Email > Email Routing > Routing rules:** add `jobs@gradharbour.com`, action **Send to a Worker**, Worker `www`.
3. **Test:** write any email to `jobs+test@gradharbour.com`. Open a customer, Account. "Not switched on yet" and the two steps are gone.

`GRADHARBOUR_PORTAL_VAULT_KEY` has to be set: it seals the secret address. `GRADHARBOUR_CONTACT_KEY` has to be set as well: it signs the link that stops the copies, and without it no copy goes out.

### Connect one mailbox: about five minutes

Customer, **Account**, **Job mailbox**, **Use forwarding** (**Connect** while Google is not set up). The steps there have copy buttons.

- **Gmail:** 1 add the secret address under Forwarding and POP/IMAP; 2 Google's code shows in the block, type it in Gmail; 3 choose "Forward a copy" and save; 4 for sending, make the helper and run it once at script.google.com in that mailbox.
- **Outlook:** Settings, Mail, Forwarding; paste the address, keep a copy, save. We cannot send from an Outlook mailbox.

The helper (`scripts/job-mailbox.gs.txt`) sends what we hand it, from that mailbox. Once a day it brings the mails of the last two days that did not arrive. Its code works once and for 30 minutes, only in the mailbox with the customer's address for applications. It asks at most every 15 minutes, and today there is nothing to send.

### What the block says

| Words | What to do |
|---|---|
| Not connected | Press Connect |
| Not switched on yet | A founder makes the two settings above |
| Waiting for the first mail | The forwarding is not on yet, or nobody wrote. Send one mail to the mailbox from another address |
| Mail came from another mailbox | Look at the address it names. At Gmail: correct the address, or set the forwarding in the right mailbox. Elsewhere: say whether it is theirs |
| Silent for 2 days | Applications went out in the last 14 days and no mail came. Look whether the forwarding is still on. The lead gets one task |
| Connected | Nothing |

More than 20 unclear emails of one mailbox in 24 hours make no more tasks: they stand in Messages, employers' emails, and nothing moves.

- **New secret address:** the old one stops at once, and the forwarding is set again. Use it when the address got into wrong hands.
- **Take back the key:** the helper stops by itself with its next question. Reading goes on.
- **Another address for applications** ends the key and the confirmed mailbox. Connect again.

## Safety

- The secret address says whose mail it is. A mail counts for an employer only when it came through the customer's own mailbox and the employer's own signature held. All others wait for a person; none is lost.
- Mail to an address that does not exist is refused and counted. No mail of a customer is forwarded to anybody.
- A code to log in at a job site is not kept.
- The activity log says who did what, never the secret address or a key. Deleting a customer removes addresses, keys and mails, and the helper stops itself.
- A Gmail connection (`job_mailboxes`) and forwarding can work side by side: the block shows one state for both, and a mail that comes both ways counts once.
- Google's permission is stored sealed. The link of a connect email is in no table, no log and no list: only its hash is kept, for 30 days after it was used or ended. "Disconnect", the customer's own button and the deletion of a customer give the permission back to Google and wipe it.
