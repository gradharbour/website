# Draft: reply to Akshay about QA round 2 (not sent)

Subject: GradHarbour QA round 2: fixes ready for review (PR 34)

Hi Akshay,

Thanks for the detailed report. Everything is on a branch for review. Nothing is merged or live yet.

**Refunds page first.** Our Interview Guarantee now opens /refunds, with your exact wording. Screenshots:
- Desktop: https://github.com/gradharbour/website/blob/akshay-qa-round2/docs/qa/2026-12-10-refunds-desktop.png
- Phone: https://github.com/gradharbour/website/blob/akshay-qa-round2/docs/qa/2026-12-10-refunds-mobile.png

The same zero-interview rule is now on Terms, the FAQ and the homepage. A check scans every legal page and email for the old wording.

**Branch, commits and checklist**
- Pull request: https://github.com/gradharbour/website/pull/34 (branch `akshay-qa-round2`, 16 commits on top of main)
- Checklist, one row per finding: https://github.com/gradharbour/website/blob/akshay-qa-round2/docs/qa/2026-12-10-akshay-qa-round2.md

Each row says what changed, how it was checked and what is still blocked.

**Tested locally (synthetic customers, mocked mail and job providers, nothing live)**
- All 18 backend checks pass, twice. A new check covers two customers: one cannot see or delete the other's CV, support questions or data export.
- Forms, fit check and bookings are safe to retry: one lead, one receipt and one team alert, and the same booking comes back.
- In the browser: I booked a call, moved it, cancelled it and reloaded the page. The dashboards recover when the first load fails. Phone and desktop layouts have no sideways scrolling.
- Database backup and restore: I ran the drill twice on a local copy, and everything came back identical. The restore steps are now in the hosting doc.
- Job engine: two runs never overlap, a failed source is named in the engine status, and a missed run shows up there too. I also found and fixed one bug: with sending switched off, the same jobs kept blocking newer ones. Real employer submissions stay off.

**Not verified on the live site, and why**
- Website email: the live site has neither the company Gmail bridge key nor the booking mail key. So no form or booking email leaves the site yet. Deepak needs to set the keys; then we can match each email in a test inbox.
- Gmail webhook: there isn't one in the code. The company Gmail is reached by Apps Script timers that run in the company Google account, so checking the thread and the Inbox needs that account.
- Hosted engine runs, a live database restore, and recovering CV files: there is no staging site and I had no account access. CV files have no backup at all.

**Decisions needed from you or Deepak**
1. The refund numbers on the page: ask within 14 days after the period ends, a decision within 5 working days, and the money within 14 days of that. I proposed these; please confirm or change them.
2. The price-change rule, and how long we keep data after an account is closed.
3. The company legal name, CRO number and address. They stay hidden until confirmed.
4. Whether to back up CV files.
5. How the job engine is scheduled in production, and whether a missed Monday update should be caught up.

Deepak's written OK is also needed for the legal wording from the earlier refund PR, which this branch includes.

Thanks,
Deepak
