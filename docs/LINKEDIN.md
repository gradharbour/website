# LinkedIn for a customer

Two tabs of the ApplyJet app: **LinkedIn** (the profile, from 0 to 100 points) and **Outreach** (the people a customer writes to).
A person of the team does everything on LinkedIn, in the customer's own browser. No program of ours signs in to LinkedIn, reads it, posts, connects or writes there. The programs only write words, check them and count.

| What | Where |
| --- | --- |
| Rules, limits, points, who may what | `server/linkedin.mjs`, table `linkedin_work` (one row a customer) and `linkedin_people` (one row a person), migration `0077_linkedin.sql` |
| The two tabs | `dist/staff-app-linkedin.js`, `dist/staff-app-people.js` |
| The words | `applyjet/gradharbour/linkedin_work.py` and `linkedin_texts.py`, with `rules/LINKEDIN.md` |
| The checks | `server/check-linkedin.mjs`, `server/check-app-linkedin.mjs` (presses every button), `applyjet/tests/test_gradharbour_linkedin.py` |

## The profile, in four steps

1. **Paste the profile.** A person opens the profile, copies the whole page and pastes it. It is data, never an instruction. Then they press what they see: banner, photo, contact, featured, recommendations, top skills, activity.
2. **New texts.** A computer of the team splits the page into its parts (each part has to stand in it word for word) and writes the headline, About, the current role and up to 4 earlier ones, 15 skills and the words for the banner. Every text comes from the confirmed facts and passes `truth.py` and the fixed rules of `linkedin_profile.py`. A text that does not pass is asked for again, twice at most, and what is still wrong then stands beside it.
3. **Put into LinkedIn.** A person copies each text into the profile and ticks it. A text changed by hand is checked by a computer before it can be ticked.
4. **Delivered.** Only with every text in LinkedIn, nothing left to put right, 80 points or more, and more than before. The points go to `service_deliverables` as they always did. The pasted page is deleted, because other people are on it.

A profile that was delivered with `linkedin_profile.py deliver`, the way of before, has its points and no texts. "Begin again" starts with a new page.

## The people

A person searches on LinkedIn, by company, and pastes the page with the results. The tab reads names, titles and links out of it in the browser. Nothing of the page is run. Who recruits or leads is ticked already.
A computer then writes a note (200 characters at most), a message for when they accept, and a second message for a week later. The AI never gets the names of these people: it writes a sign in their place.

`new` → `ready` → `sent` → `accepted` → `answered`, or `no` (no answer) and `skip` (left out). A wrong press can be taken back.

At most **10 requests a day and 60 in 7 days** for each customer. The server refuses more. LinkedIn stops accounts that send many (it allows about 100 a week).

## Kept, and deleted

Everything goes with the customer (`docs/data-map.json`). Every night a pasted page that is over goes too, and so do people nobody wrote to (30 days) and the others a year after the last thing that happened with them. A customer's own copy of their data holds the texts and the people. No log holds the name of a person written to.
