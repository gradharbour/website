# Practice forms

Fifteen made-up employers whose application forms work like the ones on real job sites. `server/check-practice-forms.mjs` opens the first twelve in a
real browser on this computer, fills them with the details of a made-up customer, answers what is asked and stops before Submit. The last three want an
account first. `server/check-apply-window.mjs` does all fifteen in the ApplyJet window, and `server/check-window-login.mjs` tries the log-ins on many more
pages of its own. Nothing leaves the computer, and the checks fail when anything is sent. The way the browser fills a form: `docs/APPLYDESK-CLOUD.md`, and the log-ins:
`docs/APPLYJET-WINDOW.md`.

| File | What is special about it |
| --- | --- |
| `01-aldermoor` | Lists that open on a click, the code of a phone, a town that is searched for, a cover letter as a file |
| `02-brindlewick` | The advert comes first; a question about this employer; a box that gives consent |
| `03-calder-finch` | Yes and No as buttons; "without sponsorship"; the page itself sends the form and says thank you where the form was |
| `04-dunmarrow` | Three steps; a number, a day, an amount |
| `05-everleigh` | A code by email before the form |
| `06-fennimore` | A code by email in the middle, in six boxes; choices that the page draws itself; a list that takes no letters, where only a hidden box says that it is needed |
| `07-glenhaven` | Lists behind buttons; a range of pay; country and postal code |
| `08-harrowgate` | Questions about the person, answered with "prefer not to say"; several choices; consent |
| `09-isleworth` | Another country: right to work, sponsorship and pay are asked, not guessed |
| `10-juniper-lane` | Traps: a hidden box, a promo code, "email" in a question, a question that appears later |
| `11-kestrel-bay` | A human check before the form. Software stops there; a person ticks the box, and only then the form goes on |
| `12-larkspur-mills` | A human check at the end of the form, in a frame of another site (`12-human-check`), as Google and others build it. The form is filled in first; a person does the check and presses Submit, within two minutes |
| `13-merrowdale` | As on Workday: "Apply" asks for a way (Apply Manually), then Google, LinkedIn or email. A new account with rules for its password, a box for robots, terms, news that are ticked already and a cover over the button; a code by email; two steps |
| `14-northolme` | The email address first, the password on the next page. All three customers have an account there: the right password is saved for one, an old one for another, none for the third |
| `15-osprey-quay` | As with Oracle: no account, but an email address, a hidden box, a tick for the terms that the page draws itself, and a code in six boxes |

A new kind of question on a real form: add it to one of these, or make another one, and write in the check what should happen.
