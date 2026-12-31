# Practice forms

Twelve made-up employers whose application forms work like the ones on real job sites. `server/check-practice-forms.mjs` opens each of them in a
real browser on this computer, fills it with the details of a made-up customer, answers what is asked and stops before Submit. Nothing leaves
the computer, and the check fails when anything is sent. The way the browser fills a form: `docs/APPLYDESK-CLOUD.md`.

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

A new kind of question on a real form: add it to one of these, or make another one, and write in the check what should happen.
