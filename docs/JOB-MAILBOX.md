# The job mailbox

A customer can have two addresses, given on their dashboard or by the team (customer, Details, "Email addresses"):

- **Email for applications.** It stands on the CV and in application forms, and employers answer there. Without one we use the address they log in with.
- **Personal email (optional).** It gets a copy of the weekly and monthly reports and nothing else, and only after its owner used the link we send there. Every copy has a link that stops them.

We read the mailbox of the first address in one of two ways:

1. **Gmail by a button.** We send one email, the customer presses one button and says yes at Google. This is the first choice. It works for a Gmail and for up to 100 people. Only this way can the ApplyJet window put in the codes that career pages send ([PASSWORDS.md](PASSWORDS.md)).
2. **Forwarding.** About five minutes of somebody with the mailbox open. For Outlook and others, and when the 100 are used.

## Gmail by a button

**It goes out by itself** (`server/connect-self.mjs`, a step of the 5-minute check). Whoever is started and never connected a mailbox gets the email with the button once, 3 days later one reminder with a new link, and 3 days after that whoever has the customer gets one task, "Ask for the job Gmail". Then nothing more goes out by itself. The first email goes at any hour, a reminder and the task in the support hours. An email that somebody sent by hand counts as the first one. Is the address not at Gmail, the task comes at once: ask for a free Gmail only for job applications, written down as "Email for applications", and the email goes to them by itself the next day. The task closes when the Gmail is connected. An owner turns it off under Control, the values for the team, **Ask for the Gmail by itself** (`team.autoConnect`, on from the start).

A pause of ApplyJet or of the applications stops none of this page: employers go on writing. A service that ended, a stopped customer and a deletion request do.

By hand:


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
| Connected | Nothing. **Open mailbox** opens them. So does **Mailbox** at the top of the window |

When the activity log says "Google gave no connection", the customer read "Google did not answer". Look in the logs of the Worker for "Gmail connection failed": `invalid_client` is a wrong value in step 7 below, 403 a Gmail API that is not switched on (step 2), anything else a Google that was slow or down.

### On a computer of the team, without an email

ApplyJet, the round button with the three dots, **Gmail accounts**: every customer, who is read, and since when. **Connect** opens the same page as the button in the email, in the customer's own browser on that computer. A person of the team chooses the address and presses Allow.
It is meant for the Gmail that a customer made only for job applications and gave us the password of. For any other mailbox send the email: its owner says yes.

One customer has one link. When an email went out already, **Connect** opens the link of that email, and the button in it goes on working. A page that was opened this way counts as no email: the first one still goes by itself, and "Connect email sent" does not stand there.
Only owners and admins can do it, and the activity log says who did it for whom: "Job mailbox: connect page opened by the team".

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

## The job inbox: every email about an application

Operations, **Messages**, **Job inbox** (`dist/staff-mail.js`, `server/employer-mail.mjs`). All customers in one list, with the open email beside it: **Needs an answer**, **All**, **Interviews**, **Offers**, **Tests**, and a search for a customer, a company, a job or a subject. From a customer: **Mailbox** at the top of their window, **Open mailbox** in the box Employers' replies, or at one job **Read the whole emails**. **Open in Gmail** leads to the same email at Google: it opens only where somebody is signed in to that Gmail.

- **The whole email comes out of the customer's Gmail in the moment somebody opens it.** We keep who wrote, the subject, the day and the sentences that decided, and nothing else. Somebody deleted it at Gmail, or the Gmail is not connected any more: the sentences are left. An email that came by forwarding has only its sentences.
- Codes to log in are hidden. Links can be pressed only when Gmail proved who sent the email. Files are named, and opened in the mailbox.
- **"We received your application" needs nobody.** Many such emails also explain the hiring in general ("if other candidates fit better, you may not hear from us right away"). ApplyJet's rules call that unclear, so the website looks a second time without such sentences (`mailSecondLook`, `server/mail-rules.mjs`). Whatever says something about this application stays with a person.
- The activity log says who opened which customer's email ("Employer email opened"), and no word of it.
- Only emails about applications come here. Private mail of the customer is not opened, not listed and not kept.
- **How soon.** Every second run of the 5-minute check reads the mailbox that waited longest: one connected Gmail is read every 10 minutes, two every 20, and from six on each one once an hour. **Refresh** reads the two that waited longest at once, and so does opening the list after some minutes. More often is not possible on the free plan of Cloudflare: one run has 50 calls, a quiet one uses 26 before a mailbox is read, and one mailbox takes up to 15.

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
| Not connected | Nothing: the email with the button goes out by itself. Or press Send connect email |
| Not switched on yet | A founder makes the two settings above |
| Waiting for the first mail | The forwarding is not on yet, or nobody wrote. Send one mail to the mailbox from another address |
| Mail came from another mailbox | Look at the address it names. At Gmail: correct the address, or set the forwarding in the right mailbox. Elsewhere: say whether it is theirs |
| Silent for 2 days | Applications went out in the last 14 days and no mail came. With forwarding: look whether it is still on; the lead gets one task. With a Gmail connected by the button: nothing to do, we go on looking |
| Connected | Nothing |

More than 20 unclear emails of one mailbox in 24 hours make no more tasks: they stand in the job inbox, and nothing moves.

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
