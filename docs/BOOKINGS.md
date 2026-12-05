# GradHarbour booking and customer replies

## Start taking bookings today

1. Share https://hirebridge-ireland.akshaykumardbs1.chatgpt.site/book.
2. Open https://hirebridge-ireland.akshaykumardbs1.chatgpt.site/staff.html and sign in with the primary owner email or a partner address approved in Operations.
3. Choose Website messages, then New. Open the request and choose Reply by email. The link opens your default email app with a draft. Send from gradharbour@gmail.com.
4. Agree a time and time zone with the customer before confirming. Mark the message Replied once the email is sent. Mark it Closed when follow-up is finished.
5. Keep CVs, identification and payment details out of the first message. Use the session to discuss the role, location and what support the customer wants.

## Turn on booking emails from the company mailbox

1. Sign in at https://script.google.com/ as gradharbour@gmail.com. Select New project.
2. Paste the contents of booking-mail.gs into Code.gs and save.
3. Select prepareBookingMail from the function menu and click Run. Approve access while signed in as GradHarbour.
4. In Project Settings, under Script properties, find BOOKING_MAIL_KEY. Put that value in the site's runtime variables as the secret GRADHARBOUR_BOOKING_MAIL_KEY and redeploy. Keep it out of chat and email. Both sides must use the same value.
5. Back in Apps Script, select startBookingMail and click Run. It checks the connection and installs a five-minute trigger. Submit a test booking from an inbox you control and check both inboxes. Use Executions in Apps Script to investigate errors.

The trigger sends a short receipt to the customer and a notice to the company inbox with a link to Operations. It processes new bookings after activation. It will not confirm availability or reply to email threads. If delivery is delayed or an email cannot be sent, the request stays in Website messages for follow-up. Delivery is subject to mailbox quotas and caps. Stop the trigger in Apps Script and remove the runtime key to disable it.

## Direct incoming emails

Connect Gmail to ChatGPT using the company account. Verify the connected address before setting up replies. Log booking requests in Operations if the customer came through email, or invite the customer to use the booking form to keep all requests in one place. Reply in plain English. For pricing, refund, availability or scope questions that lack a confirmed answer, ask a founder before making a commitment. Use GradHarbour as the signature.

## Job application handoff

Agree target locations, work eligibility, role titles and priorities. Collect a CV only through a permitted intake channel after the operator and privacy information are confirmed. Review the candidate's actual experience before tailoring a CV or LinkedIn draft. Have the candidate confirm each fact and approve the target role and final application. Use the employer's permitted submission route and record the role, date and submission evidence. Escalate eligibility questions and declarations to the candidate. Keep logins and passwords out of support messages.

Public CV intake, email-thread automation and job submission are separate from booking receipts. They need the verified business and account setup, an agreed handling process, and service-specific permissions before activation.
