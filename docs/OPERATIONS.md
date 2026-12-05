# GradHarbour operating plan

## Current deployment

GradHarbour’s public website links to a private dashboard for each signed-in customer. Use fictional profiles and test PDFs in local QA. The primary owner can manage candidate records and record confirmed applications in Operations. Customers see those records in their own accounts. Staff submit applications and communicate with employers through approved external channels.

The primary owner signs in with the address configured in the private GRADHARBOUR_OWNER_EMAIL setting. In Operations, open Access to grant or remove booking access by individual email. Booking staff can read enquiries and update their status. The primary owner controls account access, candidate records, CV downloads, permanent booking deletion, and the activity log. Existing addresses in HIREBRIDGE_STAFF_EMAILS receive booking access unless explicitly removed in Operations. Addresses in the private GRADHARBOUR_RETIRED_OPERATOR_EMAILS setting are excluded from Operations and pilot enrolment, including legacy staff grants. Site hosting ownership is controlled separately by the hosting account. The company Gmail and the primary owner sign-in serve separate purposes.

## Responsibilities

| Function | AI-assisted work | Founder control |
| --- | --- | --- |
| Candidate success | Draft a profile summary, suggest CV edits, prepare questions for an interview | Confirm qualifications and preferences with the candidate |
| Job research and delivery | Organise public job leads from permitted sources, compare them with the candidate’s requested roles, draft role-specific application materials | Verify the job and requirements, get candidate sign-off, choose a permitted submission route |
| Support | Draft a plain-English reply based on the candidate’s account and current service terms | Send or save the reply, handle disputes, escalate privacy requests |
| Product and design | Implement eligible improvements in the website and portal | Set scope and review the site |
| QA | Test with synthetic accounts for permissions, accuracy and regression | Approve release after independent QA and hosted verification |
| Management | Summarise the queue, overdue approvals and weekly activity | Own legal, financial and operational decisions |

Use an approved AI environment for any customer data. Never paste CVs into unapproved tools or grant a shared agent access to every candidate mailbox.

## Candidate workflow

1. Candidate provides an account profile, preferred roles, locations, skills and a CV.
2. Check each proposed role against the candidate’s preferences and the employer’s stated criteria. Ask the candidate to clarify uncertain work permission, credentials or experience. Do not infer or invent answers.
3. Add a shortlist entry with the original advert and a short explanation of fit. Draft a CV for the role using only verified claims. Show the candidate the material before anything is sent.
4. Obtain role-specific approval and confirm the materials the employer will receive. Use only channels that permit the chosen submission method. Where an account or board disallows delegated use or automation, let the candidate submit the prepared application.
5. Record a submission only with confirmation from the candidate or permitted source. Log interviews and outcomes separately. Never count drafts or approved roles as submissions.
6. Use the portal's weekly report. If consented mailbox integrations are introduced, confirm the data scope, recipient and content before activating scheduled reports. Do not ask for passwords or full mailbox access as a default.
7. Draft LinkedIn and Indeed profile text for the customer to review and apply themselves unless the platform provides a suitable authorised integration.

## Before public onboarding

- Confirm whether the exact Irish service needs an employment agency licence and how it may lawfully charge. Do not sell candidate-paid placement or advertise interview promises on the pilot site. Evaluate employer-funded recruitment or independently deliverable coaching with an Irish adviser.
- Verify each founder’s permission to perform their operating role, and publish the legal business name and support and privacy contacts. Finalise privacy terms, data retention, hosting and processor terms, and customer rights procedures.
- Establish an individual account for each founder, a company mailbox with delegated access, and an approved AI environment. Configure credentials only through the appropriate secret or connector setup.
- Verify customer sign-in, permissions, private storage and deletion in the hosted environment before expanding customer onboarding.
- If paid services are later approved, define scope, price, cancellation, refunds and evidence before taking payment. A refund policy does not change whether payment is allowed.
