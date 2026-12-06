# GradHarbour bookings and customer replies

Operations (https://gradharbour.com/staff) holds every booking and website message. `docs/CRM.md` explains the screens, the spam checks and how to connect the company Gmail.

## How people book

- **Free intro call:** https://gradharbour.com/book-call. The guest picks a day and a time and books straight away. The times follow Operations > Settings > Call booking hours. By default that is Monday to Friday, 10:00 to 18:00 Irish time, 30-minute calls, at least 2 hours' notice, the next 14 weekdays, and at most 24 new bookings in 24 hours. Each time can be booked once, and a person can hold one upcoming intro call.
- **1-on-1 session:** signed-in customers book these from their dashboard, on the same hours.
- **Written requests:** https://gradharbour.com/book and https://gradharbour.com/contact send a message, not a booking. Reply by email.

Times already booked, the break between calls, blocked dates and, with the Gmail bridge on, busy times in the company calendar are never offered.

## What the guest gets

Straight after booking, the page shows the time, what happens next, a calendar file to save, and the guest's private link.

With the company Gmail bridge on (`docs/CRM.md`, "Connect the company Gmail"):

- a Google Calendar invite with a Google Meet link, sent by Google;
- a confirmation email from gradharbour@gmail.com with the time, the Meet link and the private link;
- a reminder 24 hours before calls booked more than 26 hours ahead;
- an email for every move or cancel, and the calendar event moves or goes with it.

Without the bridge, the page tells the guest their time is held. If the older `docs/booking-mail.gs` script runs, it sends a short receipt. The team confirms the call and sends the call link by email.

## The private link

Every booking has a private link, `https://gradharbour.com/book-call?manage=...`. The guest can move or cancel the call there until it starts. A move offers the same free times as a new booking. A cancel asks first and then frees the time. The link stays the same after a move. Treat it like a password: never post it anywhere public.

## Daily routine

1. Open Operations > Messages. New forms are at the top. With alerts on, each new form also arrives by email.
2. Open a message to see everything about that person. Reply with a template in Gmail or WhatsApp, then mark the message Replied. With the bridge on, a reply sent from the company Gmail is marked by itself.
3. To cancel a call for the guest, open its message and choose More, then Cancel call. With the bridge on, the guest gets an email with a link to book again. Without it, email the guest yourself.
4. After each call, record Showed up or No-show under Growth > Funnel > Calls waiting for an outcome.
5. Agree a time and time zone in writing before confirming anything booked by email. Keep CVs, identification and payment details out of the first messages.

## Emails that come straight to the company inbox

Reply from gradharbour@gmail.com and sign as GradHarbour. If the person wants to talk, send the booking link with the "Invite to book a call" template, so the call and the person's history land in Operations. For pricing, refund, availability or scope questions without a confirmed answer, ask a founder before making a commitment.

## Job application handoff

Agree target locations, work eligibility, role titles and priorities. Collect a CV only through a permitted intake channel after the operator and privacy information are confirmed. Review the candidate's actual experience before tailoring a CV or LinkedIn draft. Have the candidate confirm each fact and approve the target role and final application. Use the employer's permitted submission route and record the role, date and submission evidence. Escalate eligibility questions and declarations to the candidate. Keep logins and passwords out of support messages.

Public CV intake, email-thread automation and job submission are separate from bookings. They need the verified business and account setup, an agreed handling process, and service-specific permissions before activation.
