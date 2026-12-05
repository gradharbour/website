# GradHarbour release

## Public customer website

Website visitors can access Contact and Booking or choose My dashboard and sign in with their ChatGPT account. Customers can update their profile and search preferences, upload an original CV, review shortlisted roles and tailored materials, and track confirmed applications. They can also contact the team within their account. The separate structure and role keyword checks read files locally in the browser. The primary owner can manage candidates and log confirmed submissions in Operations. Authorised booking staff can manage the booking inbox. The activity log records staff changes, support replies and CV downloads.

## Company accounts

| Item | Proposed value or action |
| --- | --- |
| Public domain | `gradharbour.ie`, subject to brand and registrar clearance |
| Business inbox | `hello@gradharbour.ie`, created after verifying the domain |
| Support alias | `support@gradharbour.ie`, routed to the monitored inbox |
| Company GitHub | `gradharbour` organisation and private `platform` repository, subject to handle availability |
| Founders | Use separate identities, agree the authorised administrators and enable two-factor authentication |
| Hosting | Test signup, sign-in, permission removal, storage restoration and rollback with two separate synthetic candidate accounts before migrating production |

For this site, `HIREBRIDGE_STAFF_EMAILS` remains the existing host setting for authorised staff account emails.

## Website enquiries

The Contact form is accessible without sign-in. The host needs a private `GRADHARBOUR_CONTACT_KEY` of at least 32 characters and must supply a trusted `CF-Connecting-IP` to the worker. Authorised staff can read and delete submissions in Operations → Website messages and reply using a monitored account if the sender supplies an email. The form purges enquiries over 90 days old when a new enquiry arrives. Session requests appear in the same inbox and include the selected topic when provided. Filter messages by New, Replied or Closed and use Load older messages for earlier results. Existing messages start as New. Record Replied only after sending the email from your business mailbox. Agree availability by email before confirming a session. Set GRADHARBOUR_WHATSAPP_NUMBER to the verified company number in international format to show WhatsApp links. Monitor the inbox and verify the operator's public contact details before full onboarding.

## Public links and signup settings

Add only verified settings to the host. `GRADHARBOUR_PUBLIC_EMAIL` is the public business inbox, `GRADHARBOUR_GITHUB_URL` is the public company GitHub profile or repository, and `GRADHARBOUR_DATA_CONTROLLER` is the operator's confirmed legal name. To open email signup, first verify the short launch privacy notice, retention process and access to the inbox. Set `GRADHARBOUR_EARLY_ACCESS` to `true` and add a randomly generated private `GRADHARBOUR_SIGNUP_KEY` of 32 characters or more. The signup endpoint accepts same-origin submissions and requires the hosting network to supply the client IP for its limit. Test the full path on the real domain before announcing it. The form records a signup and displays an on-screen confirmation.

## Real onboarding and payments

Agree the founders' legal roles, company identity, policies and service scope. Confirm the licensing and charging position for the exact model. Finish candidate review of the final CV and answers, support response times, CV scanning, candidate account deletion, retention, and verified backup restoration. If candidate or employer payments are approved for this model, choose invoicing or hosted checkout and test receipts, duplicate payment events and refunds in the payment provider’s sandbox before enabling live billing.

## Draft licensing enquiry

Hello,

We are planning GradHarbour, a graduate job-search service in Ireland. We are considering helping candidates identify suitable vacancies, tailor their CVs and, where a candidate expressly approves, submit applications on their behalf. We are also considering how the service could be funded, including an employer-funded option, a candidate fee, or separate CV and interview coaching.

Could you please confirm whether the proposed activities require an employment agency licence, who may pay for each service, and whether any conditions apply to offering a refund if a paying customer does not secure an interview?

Kind regards,

The GradHarbour founders
