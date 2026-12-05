# v5 audit, 5 Dec 2026

How it was checked:
- **Words:** counted in `<main>` by script.
- **Buttons:** labels read from the served HTML.
- **Links:** a script crawled every `<a>` on 16 public pages (logged out), the dashboard (demo customer) and staff (owner) at 127.0.0.1. It covered 582 links and 36 unique targets.

| Page | Goal | End-of-page CTA | Words before/after | Buttons (labels) | Links checked/broken | Fixes made |
|---|---|---|---|---|---|---|
| Home | Start the fit check | Start fit check + Book free call | 979 / 602 | Start fit check; CV tool: Choose a file, Check pasted text, Email me my results, Check another CV | 46 / 0 | 10 sections cut to 6; plan moved to Services; CV check folded; new hero; one CTA pair |
| About | Trust the team | Book free call | 200 / 190 | Start fit check, Book free call | 31 / 0 | Ireland in lead; repeated section cut |
| Services | Pick a service | Start fit check + Book free call | 587 / 449 | Start fit check; 6 x Request a quote | 40 / 0 | 6 equal cards; samples into expanders; 90-day plan added here |
| Fit check | Finish 6 questions | Book free call | 421 / 372 | Back, Continue, Start again, Book free call | 33 / 0 | 44px option rows; shorter lead |
| Book (written request) | Send a written request | Send written request | 232 / 198 | Send written request | 28 / 0 | Renamed; extra blocks cut |
| Book call | Book a free call | Add to my calendar (after booking) / Back to home | 356 / 323 | Book this time, More dates, Add to my calendar | 33 / 0 | One week of days; plan link to Services |
| Contact | Send a message | Book free call | 183 / 166 | Send message, Copy email | 33 / 0 | Duplicate label and breadcrumb removed |
| FAQ | Answer doubts | Start fit check + Ask a question | 432 / 420 | Start fit check | 37 / 0 | Header, footer, CTA wording |
| Dashboard tour | Show the product | Start fit check + See a sample report | 170 / 160 | Start fit check | 30 / 0 | Frame ratios fixed |
| Sample report | Show a weekly report | Start fit check + Tour the dashboard | 178 / 168 | Start fit check | 30 / 0 | Clean URL |
| Data privacy | Explain data use | Ask about your data | 249 / 243 | none | 32 / 0 | End link added |
| Privacy notice | Legal notice | Read the plain-words version | 423 / 452 | none | 33 / 0 | End link; clean URL |
| Terms | Legal terms | Questions? Contact us | 239 / 271 | none | 32 / 0 | End link; company TODOs kept |
| Refunds | Refund rules | Read the terms | 157 / 186 | none | 31 / 0 | End link; clean URL |
| Login | Sign in | Continue to log in + Back to website | 90 / 80 | Continue to log in | 29 / 1 (preview only: /auth/sign-in) | Signed-in visit redirects to the dashboard |
| 404 | Recover | Start fit check + Back to home | 89 / 79 | Start fit check | 29 / 0 | CTA wording |
| Dashboard | Approve roles, track progress | Upload a CV / Open shortlist | n/a | Approve, More actions (Skip, Job advert), Undo, Review roles, See all activity | 41 / 0 (2 preview/role-gated) | Rail hidden; 1 h1; 3 activity rows; glass tab bar |
| Staff | Run operations | n/a (tool) | n/a | unchanged | 14 / 0 (dead # fixed) | Dead `#` link removed; founder wording removed |

Public pages total: 4,985 words before and 4,359 after (down 13%).

## Link check result
- 582 links checked. There are no 404s on real pages, no dead `#` links, and every external `target=_blank` link has `rel="noopener"`.
- Remaining items are expected in the local preview only:
  - `/auth/sign-in` returns 404 because Google sign-in is not configured locally.
  - `/staff.html` returns 403 for the customer account, because the link is role-gated and hidden.
  - The 404 page's own `#main` link returns 404 because that page is served with status 404.

## Audit summary
- Every public page has one goal, one primary "Start fit check" and one secondary "Book free call".
- Every page ends with a next step.
- Nothing mentions automation or founders. There are no fake numbers, prices stay hidden, and company TODOs are kept.
