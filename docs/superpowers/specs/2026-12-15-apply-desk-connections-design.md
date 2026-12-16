# Apply Desk Connections: per-customer job accounts run by the team

Date: 15 Dec 2026. Status: design, waiting for the founder's approval. Builds on the `apply-desk-autopilot-design` branch (PR #72).

## Intent

Every paying customer gets their own Apply Desk set-up. The team connects and runs all of the customer's job accounts for them:
the job email, LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie and any employer portal. The customer never signs in anywhere.
The team, the cloud runs and the agents use one customer's connections only for that customer.

## Goals

- A **Connections** panel on each customer's file in Operations (staff only), with one row per account.
- The team can add, update and remove each account. Passwords go straight into the existing encrypted vault.
- Status for each row, so the team can see what is ready and what needs fixing.
- A read-only list on the customer's dashboard showing which sites are connected. It never shows passwords.
- A one-time secure form the team can send a customer to collect an existing login (usually LinkedIn).
- Glassdoor is treated like LinkedIn and Indeed: by-hand only, and never applied to by software.

## Non-goals

- No customer sign-in to any site, and no customer self-service set-up.
- No consent column, consent tick or consent record. **Founder's decision, 15 Dec 2026.** The founder was told this leaves no
  proof of the customer's agreement if a customer complains.
- No official "connect" or OAuth for LinkedIn, Indeed or Glassdoor. Those sites offer none that lets someone apply for a person.
- No stored browser sessions or cookies (possible later).

## Anti-goals (failure even if it works)

- A password shown, logged, emailed or sent in a WhatsApp message, or visible to anyone other than the audited reveal.
- One customer's account used for another customer.
- Software typing a password or a code, solving a CAPTCHA, or pressing Easy Apply, Indeed Apply or Glassdoor apply.

## Constraints

- Builds on `server/applydesk-vault.mjs`, `server/job-mailbox.mjs`, the Apply queue and the cloud session code. Migrations only add.
- Keep the existing reveal rule: owner or admin, or the team member holding a live take on that customer's role. Every reveal is audited with
  an id and no customer name or email in the text.
- Codes: portal mail and codes go to the customer's dedicated job Gmail, and the team reads them in the queue (existing Task 14 code reading).
  LinkedIn may send a code to the customer's own phone or email. Then the team asks the customer for it once (existing "Waiting on customer").
- `GRADHARBOUR_SUBMISSIONS_ENABLED` stays false. `cloudLive` is unchanged.

## Approaches considered

- **A. Customers add their own logins.** Self-service. Rejected: the founder wants the team to do everything.
- **B. The team runs every connection (chosen).** The team creates or receives each login and stores it in the vault. The customer sees status only.
- **C. The customer signs in once in the cloud browser and we keep the session.** No password is stored, but sessions expire, LinkedIn flags
  new devices, and the cloud browser is not connected yet. Possible later.

## Design (decided)

1. **Sites list.** Job email (Gmail), LinkedIn, Indeed, Glassdoor, IrishJobs, Jobs.ie, and "Other portal" (any host the team types). Each
   vault row keeps a `site` label as well as the host.
2. **Connections panel** (Operations > customer file). One row per site, showing:
   - site
   - login email
   - status: Connected, Needs attention, or Not set up
   - last used (time of the last take, reveal or cloud session on that account)
   - who last revealed it, and when

   Actions: Add/Update (login email plus password, write-only), Reveal (the existing audited rule), Remove, and "Mark needs attention"
   with a short reason (for example, password changed or account locked).
3. **Job email row.** Shows the connected job Gmail from `job-mailbox.mjs`. The team connects it through the existing Google flow while signed in
   as the customer's dedicated job Gmail.
4. **Collect-login form.** The team creates a link from the panel for one customer and one site. It lasts 48 hours, works once, and is not
   indexed. The customer opens it, types the login email and password, and it is saved straight into the vault. The link dies on use, and the
   panel shows "Received". No password ever goes through email or WhatsApp. The link itself can be sent by any channel.
5. **Customer dashboard.** A read-only "Your job accounts" list showing each site with Connected or Not set up. No emails and no passwords.
6. **Consent gate removed.** Every `accountAccess` consent check added on the branch for job-board roles is removed: take, Applied, cloud start,
   and vault reveal. The `accountAccessLive` public-wording switch and Akshay's wording PR #61 are left as they are, for the founder to settle.
7. **Glassdoor** joins `applydeskIsBoard`: `glassdoor.com` and its country domains (glassdoor.ie, glassdoor.co.uk, and so on). It follows the
   by-hand rule: the cloud session never approves or submits on it.
8. **Use by the agents.** Agents and cloud runs look up a customer's connections only by that customer's id. They never list another
   customer's rows.

## Left to the builder

- The exact table or columns for `site`, status and the needs-attention reason. Extend the vault table with additive migration columns,
  or add a small `applydesk_connections` table.
- How "last used" is computed.
- The collect-link token format and how it is stored (store a hash only).
- Layout details within the existing staff kit and tokens. Mobile-friendly.
- Tests: behavioural checks for the panel rules, the collect link (single use, expiry, wrong customer), the dashboard list showing no
  secrets, the Glassdoor host matching, and that the removed consent gate no longer blocks job-board takes.
