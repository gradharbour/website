# The job mailbox

A customer can have two addresses, given on their dashboard or by the team (customer, Details, "Email addresses"):

- **Email for applications.** It stands on the CV and in application forms, and employers answer there. Without one we use the address they log in with.
- **Personal email (optional).** It gets a copy of the weekly and monthly reports and nothing else, and only after its owner used the link we send there. Every copy has a link that stops them.

The mailbox of the first address forwards its mail to a secret address of its own, `jobs+<22 letters>@gradharbour.com`. The Worker reads it (`server/job-inbox.mjs`) with the rules of the employer emails (`server/employer-mail.mjs`): a clear answer moves the role, an unclear one goes to a person.

## Switch it on: a founder, once for all customers

In Cloudflare, gradharbour.com:

1. **Email > Email Routing > Settings:** turn **Subaddressing** on.
2. **Email > Email Routing > Routing rules:** add `jobs@gradharbour.com`, action **Send to a Worker**, Worker `www`.
3. **Test:** write any email to `jobs+test@gradharbour.com`. Open a customer, Account. "Not switched on yet" and the two steps are gone.

`GRADHARBOUR_PORTAL_VAULT_KEY` has to be set: it seals the secret address. `GRADHARBOUR_CONTACT_KEY` has to be set as well: it signs the link that stops the copies, and without it no copy goes out.

## Connect one mailbox: about five minutes

Customer, **Account**, **Job mailbox**, **Connect**. The steps there have copy buttons.

- **Gmail:** 1 add the secret address under Forwarding and POP/IMAP; 2 Google's code shows in the block, type it in Gmail; 3 choose "Forward a copy" and save; 4 for sending, make the helper and run it once at script.google.com in that mailbox.
- **Outlook:** Settings, Mail, Forwarding; paste the address, keep a copy, save. We cannot send from an Outlook mailbox.

The helper (`scripts/job-mailbox.gs.txt`) sends what we hand it, from that mailbox. Once a day it brings the mails of the last two days that did not arrive. Its code works once and for 30 minutes, only in the mailbox with the customer's address for applications. It asks at most every 15 minutes, and today there is nothing to send.

## What the block says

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
- Google's older permission (`job_mailboxes`) still works beside it. The block shows one state for both.
