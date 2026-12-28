# Steps to follow: the business and the project

For the founders, the team and any AI that helps them. Plain steps in the order they come. "Operations" is https://gradharbour.com/staff.

## 1. The business

### Every day

1. Operations > **My work**. Do what is late first, then today. The three dots of a line hold it all: done, another day, give it to a teammate, dismiss.
2. **Messages** and **WhatsApp**: answer everybody who waits.
3. **Apply queue**: what waits for a person, such as a log-in or a question of an employer.
4. **Overview**: read what stands in red or yellow. It says what to do.

### Every week

1. **Monday:** Overview > Founder report. Compare with the week before.
2. **Pipeline:** every lead needs a next step with a day. Close the ones that said no.
3. **Customers > Paid services of every customer > Ending in 30 days:** write to them before it ends.
4. **Team:** who has too much? Give some of it to somebody else.
5. **Growth:** which channel brought customers? Do more of that one.

### Every month

1. Send the team one update: Operations > **Team > Email the team**. Send yourself the test first.
2. **Team > Team access:** take away the access of anybody who left.
3. **Overview** says "Backups: on" and when the last copy was made. Is it from the last days?
4. Look at the bills of Cloudflare, GitHub, Google and Resend.

### A new customer, from A to Z

1. They write, take the fit check or book a call. They stand in **Pipeline** by themselves.
2. The call: agree the service, the dates and the price. Prices never go on the website.
3. They pay.
4. **Customers > New customer** opens their account and tells them by email. If they have an account already, open it.
5. **Services > Give a service:** tick what they bought and the dates. They get an email with what comes next.
6. **Details:** fill in what is missing with them, and upload their CV. Applications start by themselves with the last answer.
7. The team finds roles, checks each role and CV, and applies. The customer reads all of it on their dashboard and can stop an application.
8. An interview comes: tell them the same day. They prepare for it themselves; their dashboard shows what we know about it.
9. Two weeks before the end: ask if they go on. **Services > Change dates** makes it longer.

### A customer who still has an older service

Open the customer > **Services** > **Move to today's services**. The old ones end and stay on record; what replaces them runs at least as long. No email goes out, so tell the customer.

### A new teammate

1. An owner: **Team > Give someone access**, with the email of their Google account. Start with the smallest access that is enough.
2. They log in at gradharbour.com and open Operations. They choose an animal as their picture in the menu at the top right.
3. Computer that helps with the work: **Team > Computers**, see [COMPUTERS.md](COMPUTERS.md).

### Something is wrong

| What you see | What to do |
| --- | --- |
| Something in red on Overview | Press it. It opens the place and says what to do |
| A customer got no email | The customer > Emails & reports: it says why |
| Applications stand still | The customer > **Who does it**: it lists what is missing, with a button for each. For everybody: Operations > **Control** |
| A computer could not be added | **Team > Computers**: it says at which step it stopped and why. Then make a new line |
| The website is down or looks broken | Go back to the version before: [RELEASE.md](RELEASE.md), "To go back". Then look for the reason |
| Somebody saw data that is not theirs, or a key got out | [SECURITY.md](SECURITY.md) at once. Change the key first |

## 2. The project

### Change something on the website or in Operations

1. **Say what you want** in one or two sentences, with a picture if you have one. For an AI, start with: "Read AGENTS.md and docs/README.md first, and follow them."
2. **A branch** from the newest `main`. One person or AI for each task. Never work on `main`.
3. **Change it where it stands.** The table in [README.md](README.md) says where. One fact, one place.
4. **Test it:** `node server/build.mjs`, then every `server/check-*.mjs` (`sh scripts/run-checks.sh .`). Made-up people only.
5. **Look at it** on a computer, a tablet and a phone, light and dark. Show the pictures to the founder who asked.
6. **A pull request** that says what changed, what was tested and what is left. Write the same in [PROGRESS.md](../PROGRESS.md).
7. The founder who asked says yes. Then it is merged.

### Put it live

Merging changes nothing on the live site. Follow [RELEASE.md](RELEASE.md):

1. Does it add a file in `drizzle/`? Export the live database first.
2. Publish from a clean copy of `main`.
3. https://gradharbour.com/api/version shows the commit and `"dirty": false`.
4. Open the pages that changed, on a computer and a phone.
5. Write the commit and the site version in the pull request.

### Add, rename or stop a service

1. `server/services.mjs`: one line. To stop one, `onSale: false`, and say in `becomes` what has its place.
2. The texts people read: the pages named in [AGENTS.md](../AGENTS.md), Services.
3. `node server/check-services-connected.mjs --list` names every place that still differs. It also follows one change from Operations to the customer's own dashboard.
4. After publishing: an owner publishes the changed answers in the knowledge library, and moves the customers who have the old one.

### Keep it tidy

- **Code and guides:** GitHub, repository `gradharbour/website`. Nothing else is the original.
- **Customer data:** only in the database and the files on Cloudflare. Never on GitHub, never in a chat.
- **Keys and passwords:** only in the secret settings of Cloudflare.
- **On the computer:** `_pc/` in the project folder, which never goes to GitHub.
- A branch that was merged can go. Before anything else is deleted, look at what is in it and ask the founder it belongs to.
