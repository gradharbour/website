# GradHarbour release

## How an approved change goes live

https://gradharbour.com runs the Cloudflare worker `www` (`docs/HOSTING.md`). Only an approved commit on `main` of https://github.com/gradharbour/website goes live. Nothing publishes by itself: merging a pull request does not change the live site until someone runs the deploy in step 5.

1. **Pull request.** Work on a short branch and open a pull request against `main`. GitHub runs `node server/build.mjs` and every `server/check-*.mjs` (`.github/workflows/checks.yml`). All must pass. A change of the line that adds a computer, or of its program, also runs on clean computers of GitHub with Windows, Mac and Linux (`.github/workflows/install.yml`, by hand too; free as long as the repository is public).
2. **Approval.** The founder who asked for the change (Akshay or Deepak) approves it; neither needs the other's approval. Changes to access, owners, deleting, engine switches or real employer submissions need a founder's written OK in the pull request (`AGENTS.md`).
3. **Merge.** Squash-merge into `main` and note the new `main` commit.
4. **Database.** If the release adds a file in `drizzle/`, export the live database first and keep the file outside the repository, then apply the migrations (`docs/HOSTING.md`, steps 2 and 3).
5. **Deploy from a clean copy of that commit,** signed in to Wrangler as gradharbour@gmail.com:

   ```sh
   git fetch origin
   git worktree add --detach ../gradharbour-release origin/main
   cd ../gradharbour-release
   npx wrangler deploy --message "main $(git rev-parse --short HEAD)"
   ```

   `wrangler deploy` runs the build itself (`build.command` in `wrangler.jsonc`), so the worker is built from exactly that folder. Never deploy from a folder with changes that are not committed.
6. **Check.** `npx wrangler deployments status` shows the version that is now live and its message. https://gradharbour.com/api/version must show the `main` commit from step 3 and `"dirty": false`. Then open **every** page of Operations on the live site, at the size of a founder's screen (a window of 1536 by 640), and run what `faultsOf(page)` of `scripts/page-faults.mjs` gives in the console of each: it names every button that is pulled out of shape, cut off or covered. Only then is a release done (Deepak, 30 December 2026).
7. **Record.** Write the commit and the site version in the pull request.
8. **Knowledge library.** If the release changes what customers are told (a service, a policy, booking times, a reply template), list in the pull request the library entries an owner must update and publish in Operations > Workflow (`docs/OPERATIONS.md`, Workflow tab), and update them straight after the deploy. When a fact in code changes, `facts` on `/api/version` changes too: add a line to `docs/KNOWLEDGE-CHANGES.md` (`server/check-knowledge-drift.mjs` fails without it).
9. **Crons.** The worker has four crons (`0 8 * * *`, `0 7 * * *`, `*/5 * * * *` and `15 * * * *` in `wrangler.jsonc`). Before a release that adds a cron, the releasing founder confirms the account's total stays within the 5 the Workers free plan allows (`docs/OPERATIONS.md`, Automations).

To go back, `npx wrangler deployments list` lists the earlier versions and `npx wrangler rollback <version-id>` makes one live again. A rollback does not undo migrations. Migrations only add tables and columns, so the older code keeps working on the newer database.

Going back to a version from before 30 December 2026, when Scrape Studio got its place inside the Worker (the Durable Object class `ScrapeStudio`), does not work with `wrangler rollback`: Cloudflare refuses to go back past a new or deleted class. The same holds for a version from before 2 January 2027, when the live view got its class `LiveLine` (`server/live-line.mjs`): keep that file, its line and its binding too. For such an old version, revert the later commits on a branch, keep `server/studio-run.mjs` with its line in `server/build.mjs` and the two lines in `wrangler.jsonc`, and release that branch.

Going back to `2396c5a` (24 December 2026, #132) or an older version needs no SQL for the reminders. Those versions write an email about each waiting role. The version that is live marks the waiting roles every 3 hours, so they find nothing to write about. Only a role that came in the last 3 hours is not marked yet, and gets their own reminder when its time comes.

Going back to a version from before migration `0049` (who does what) needs one line of SQL, directly after the rollback. The customer's own export of those versions copies every column of `applications`, so it would show them the email of the teammate who recorded an application: `UPDATE applications SET recorded_by = NULL WHERE recorded_by IS NOT NULL`. The activity log still says who did it. Leads and own persons stay in the database and are only not seen.

### Which commit is live

- https://gradharbour.com/api/version: `commit` is the GitHub commit the live worker was built from. `"dirty": true` means the build had changes that were not committed, so the live site matches no commit.
- `npx wrangler deployments status`: the live version and the message given at deploy time.
- The pull request of each release names its commit and site version.

On 9 Dec 2026, before `/api/version` existed, the live site was version 7829355d-6257-4843-bc69-4a1c5784e9ff, deployed from `main` 38e53f5 (pull request 21).

### Pages that are open

Every answer under `/api/` names its release (`X-Site-Build`, the first 12 letters of the commit). An open page of Operations, of the app or of a customer hears of a new one with its next question
and loads itself again when nobody is in the middle of something (`dist/newer.js`). Until then its scripts are those of the release before: an address that an open page still asks must answer for
one release longer, and so must the fields that it reads.

### The old address

Before gradharbour.com, the site ran as a ChatGPT Sites project in Akshay's account: https://hirebridge-ireland.akshaykumardbs1.chatgpt.site. That project has its own database, and GitHub does not publish there, so it still shows an older copy of the site with different wording.

To retire it, Akshay exports anything still needed from its database, builds the current `main` (`node server/build.mjs`) and publishes `dist/server/index.js` to that Sites project once, the way he published it before. No migrations are needed. From then on (`SITE_OLD_HOSTS` in `server/worker.mjs`):

- every page there moves to the same path on https://gradharbour.com with a permanent redirect;
- its forms and `/api/` calls get `410 Gone` with the new address, so nothing new is saved in the old database.

Other places that used the old address: the canonical, social and sitemap addresses in `dist/` (now https://gradharbour.com), the booking mail script (`docs/booking-mail.gs`, fixed in pull request 18: the copy pasted into Apps Script must be updated from it) and the Gmail mailbox callback in `docs/APPLICATION-SERVICE.md`. The pilot test site (https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site) is a separate test copy and keeps its own address.

## Public customer website

Website visitors can access Contact and Booking or choose My dashboard and sign in with Google, or with an email and password. Customers can update their profile and search preferences, upload an original CV, see the roles our team chose and the tailored CVs, stop an application before it is sent, and track confirmed applications. They can also contact the team within their account. The separate structure and role keyword checks read files locally in the browser. The primary owner can manage candidates and log confirmed submissions in Operations. Authorised booking staff can manage the booking inbox. The activity log records staff changes, support replies and CV downloads.

## Company accounts

| Item | Proposed value or action |
| --- | --- |
| Public domain | `gradharbour.com`, live on Cloudflare (`docs/HOSTING.md`) |
| Business inbox | `hello@gradharbour.ie`, created after verifying the domain |
| Support alias | `support@gradharbour.ie`, routed to the monitored inbox |
| Company GitHub | `gradharbour` organisation and private `platform` repository, subject to handle availability |
| Founders | Use separate identities, agree the authorised administrators and enable two-factor authentication |
| Hosting | Test signup, sign-in, permission removal, storage restoration and rollback with two separate synthetic candidate accounts before migrating production |

For this site, `HIREBRIDGE_STAFF_EMAILS` remains the existing host setting for authorised staff account emails.

## Website enquiries

The Contact form is accessible without sign-in. The host needs a private `GRADHARBOUR_CONTACT_KEY` of at least 32 characters and must supply a trusted `CF-Connecting-IP` to the worker. Authorised staff can read and delete submissions in Operations → Website messages and reply using a monitored account if the sender supplies an email. Every day at 08:00 UTC the site deletes website messages over 90 days old, fit-check and CV-result leads 12 months after their last update, and free call bookings 12 months after the call, unless the person became a customer (`publicCleanup` in `server/public.mjs`). These are the periods in the privacy notice (`dist/privacy.html`, `dist/data-privacy.html`): change the code and both pages together. Refund claims and data requests arrive with the topics "Refund or cancellation" and "Your data: copy or deletion". Answer data requests within one month. Session requests appear in the same inbox and include the selected topic when provided. Filter messages by New, Replied or Closed and use Load older messages for earlier results. Existing messages start as New. Record Replied only after sending the email from your business mailbox. Agree availability by email before confirming a session. `GRADHARBOUR_WHATSAPP_NUMBER` in `wrangler.jsonc` is the company WhatsApp number in international format (the number the old ChatGPT Sites copy showed). It shows WhatsApp links in the footer, on Contact and on the booking page. Leave it empty to hide them. Monitor the inbox and verify the operator's public contact details before full onboarding.

## Public links and signup settings

Add only verified settings to the host. `GRADHARBOUR_PUBLIC_EMAIL` is the public business inbox, `GRADHARBOUR_GITHUB_URL` is the public company GitHub profile or repository, and `GRADHARBOUR_DATA_CONTROLLER` is the operator's confirmed legal name. The same legal name, with the CRO number and registered address, is saved by an owner in Operations > Settings > Company details (`crm_settings` 'company', served through `/api/site-info`): the footer and "Who we are" on Terms and Privacy show them, and stay empty until they are filled in. A field left empty there falls back to `company` in `dist/funnel-config.js`. To open email signup, first verify the short launch privacy notice, retention process and access to the inbox. Set `GRADHARBOUR_EARLY_ACCESS` to `true` and add a randomly generated private `GRADHARBOUR_SIGNUP_KEY` of 32 characters or more. The signup endpoint accepts same-origin submissions and requires the hosting network to supply the client IP for its limit. Test the full path on the real domain before announcing it. The form records a signup and displays an on-screen confirmation.

## Real onboarding and payments

Agree the founders' legal roles, company identity, policies and service scope. Confirm the licensing and charging position for the exact model. Finish the team's check of the final CV and answers, support response times, CV scanning, candidate account deletion, retention, and verified backup restoration. If candidate or employer payments are approved for this model, choose invoicing or hosted checkout and test receipts, duplicate payment events and refunds in the payment provider’s sandbox before enabling live billing.

## Draft licensing enquiry

Hello,

We are planning GradHarbour, a job application service for job seekers in any country. We are considering choosing suitable vacancies within the preferences a candidate gives us, tailoring their CV and, with the candidate's permission for the service, submitting applications on their behalf. A named member of our team would check each application, and the candidate could stop one before it is sent. We are also considering how the service could be funded, including an employer-funded option, a candidate fee, or separate CV and interview coaching.

Could you please confirm whether the proposed activities require an employment agency licence, who may pay for each service, and whether any conditions apply to offering a refund if a paying customer does not secure an interview?

Kind regards,

The GradHarbour founders
