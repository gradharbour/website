# Task 11 — public wording for team-led applications (DRAFT)

> **Note, 16 Dec 2026:** kept as a record of the Task 11 draft from #61. It is not live copy. Since #87 the team always decides roles: there is no per-customer team-decides consent or customer confirmation, and the `teamDecidesLive` switch no longer gates it. The "by default, you review and approve each role" wording below is therefore out of date and must be rewritten before any of it goes on a public page. The account-access paragraph still needs its own founder approval, and `accountAccessLive` stays off.

**Status:** Proposed only for Deepak's written approval. This document does not change any public pages, consent records, or runtime settings. Review alongside the approved design and #50. Leave `applydesk.teamDecidesLive` and `applydesk.accountAccessLive` false until the corresponding wording, consent flow, and operational checks are approved. Keep `GRADHARBOUR_SUBMISSIONS_ENABLED=false`.

## Terms (`dist/terms.html` — Your approval)

**Current:** We submit only the applications you select or approve in your dashboard. You check every tailored CV first, and we never add facts you have not given us. You can withdraw permission at any time.

**Proposed:** You choose how we handle your applications. By default, you review and approve each role and its tailored CV in your dashboard before we apply. If you give separate written permission for our team to decide on your behalf, a named member of our team reviews each role and tailored CV within your agreed job preferences and approves or declines it for you. We never add experience, qualifications or other facts you have not provided. We submit only where the employer or application provider permits it and your service and permissions remain active. You can pause the service or withdraw permission at any time. If you withdraw team-led permission, you return to approving each role yourself. Withdrawal does not undo applications already submitted.

**Additional paragraph (separate account-access approval required):** With your written permission, our team may set up employer application accounts in your name using your agreed job email to manage applications and responses. We may use your own LinkedIn or Indeed account manually only if you give separate written permission and the platform permits it. Account sharing or access from a new device may trigger verification, restrictions or suspension. You may refuse or revoke account access and complete account-only steps yourself. We will ask you to handle personal declarations, identity checks and any sign-in steps that require your involvement. We never bypass account security.

## FAQ (`dist/faq.html` and homepage FAQ)

**Current:** Do I approve each application? Yes. Nothing goes to an employer until you approve that job in your dashboard.

**Proposed:** Do I approve each application? You can keep approving each role yourself. If you choose team-led applications and give written permission, our team reviews the roles and tailored CVs against your preferences and approves them for you. You can see the progress in your dashboard, change your preferences or switch back to individual approval at any time.

**Current:** We send your details to an employer only for a job you approve, and we never sell them.

**Proposed:** We send your details to an employer or its application provider only for a role authorised by you or by our team under your written permission. We never sell your details. You can ask for a copy or request deletion as explained in our Data and privacy notice.

**New FAQ (separate account-access gate):** Can you apply using my LinkedIn or Indeed account? Only with your separate written permission and where the platform allows our team to do so. A team member handles those applications by hand. Using an account from another device or sharing access can trigger verification or account restrictions. You can decline or withdraw this permission and apply through the platform yourself.

## Homepage (`dist/index.html`)

**Current hero:** Our team finds the roles, tailors your CV to each one and applies for you. You approve every application before it goes out.

**Proposed hero:** Our team finds suitable roles in Ireland, tailors your CV to each one and helps submit authorised applications. Approve each role yourself, or give our team written permission to review and decide for you. Follow your progress in your dashboard.

**Current steps:** Our team applies to the roles you approve.

**Proposed steps:** Our team reviews your matched roles and applies with your approval or your written permission for team-led applications.

**Metadata (current):** Our team shortlists jobs in Ireland, tailors your CV for each one and applies for you once you approve. Free fit check and intro call.

**Proposed metadata:** Career support in Ireland: job shortlisting, tailored CVs and authorised applications, with progress in your dashboard. Free fit check and intro call.

Update visible FAQ, description, social metadata and any screenshot alt text that could imply a universal approval workflow in the later approved implementation.

## Services (`dist/services.html`)

**Current lead:** We apply to the roles you approve, and can get your CV and LinkedIn ready first. Every price comes in a written quote.

**Proposed lead:** We find roles that match your preferences, tailor your CV and help with authorised applications. You can review each role yourself or give our team written permission to decide on your behalf. We can get your CV and LinkedIn ready first. Your agreed service is confirmed in a written quote.

**Current service card:** We apply to the roles you approve, with a CV tailored to each.

**Proposed service card:** We prepare a tailored CV for each suitable role. Our team checks the facts and applies only with your approval or under your written team-led permission, where the employer allows it.

## Data and privacy (`dist/data-privacy.html`, align `dist/privacy.html` before publication)

**Current:** Your name, email, profile, job preferences, CVs, the roles you approve or skip, and messages with us. For the fit check, also your visa status and dates.

**Proposed:** Your contact details, profile, job preferences, CVs, application answers, right-to-work details you provide, application decisions, proof of submission, responses, and messages with us. We record your permission choices and the authorised staff member and time of each team decision. If you permit account access, we store the necessary employer portal or job-board login details securely with restricted access and audited reveals. Temporary verification codes expire after ten minutes and are not retained in application records or email notifications.

**Current:** You and authorised GradHarbour staff. When you approve a job, that application goes to the employer or its application provider. Cloudflare, Google and Resend (account emails) run our systems for us.

**Proposed:** You and authorised GradHarbour staff can access your service records. When a role is authorised by you or by a named team member under your written permission, the necessary application information goes to the employer or its application provider. We use service providers to host our systems and deliver account emails. With your separate agreement we may use your dedicated job mailbox to track application confirmations and employer messages. We do not access your personal mailbox.

**Current:** You approve every application. Nothing goes to an employer until you approve it. Pause or withdraw permission at any time.

**Proposed:** You control application permission. Choose individual approval or separate written permission for our team to review and decide roles. You can pause, withdraw team-led permission or revoke account access at any time. We stop future actions that depend on revoked permission. See the privacy notice for data retention and your access, correction and deletion rights.

## Fourth consent (optional; separate from required service permissions)

**Proposed exact checkbox text:** Our team chooses the roles and applies for you without asking each time. You can switch this off at any time.

Supporting text: A named team member checks each role and its tailored CV against your agreed preferences before approving it. You can see decisions and application progress in your dashboard. Choosing not to give this permission keeps individual role approval available. Do not preselect the checkbox. Record the wording version, who granted/recorded consent, time, and withdrawal.

## Separate optional account-access consent

**Proposed text:** I give GradHarbour permission to use my specified LinkedIn or Indeed account manually for agreed job applications. I understand that sharing access or signing in from a new device may cause verification requests, restrictions or suspension. I can withdraw this permission at any time.

Display distinct account controls and record separate written permission for account access (`gradharbour-account-access-v1`). Declining it must not grant access or disable the ordinary employer-portal service. Never collect passwords in general notes, use personal mailbox access, or expose credentials to other customers.

## Release checklist (owner decision)

- Confirm all copy describes the actual released service and both approval modes remain available.
- Obtain Deepak's written approval of wording and account-access scope, and resolve outstanding operator/legal, privacy, platform permission and retention questions before publishing. This is draft product copy, not legal clearance.
- Confirm actual vault, code expiry, audit, deletion, consent withdrawal and mailbox isolation behave as described.
- Preserve existing refund/Interview Guarantee terms and pricing policy. No new guarantees or claims about application volume, interviews or employment.
- In a separate reviewed PR, update all affected visible text, metadata, consent controls and full privacy notice together. Verify both gates off and on locally with fictional customers. Do not deploy or flip either gate in this PR.
