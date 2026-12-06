# Hosting

The site is one worker: `node server/build.mjs` turns `server/` and `dist/` into `dist/server/index.js`. It needs:

- `DB`: a D1 (SQLite) database with every migration in `drizzle/` applied in order.
- `BUCKET`: an R2 bucket for uploaded CVs. Keep it private.
- `ASSETS` (Cloudflare only): the file store for the split build below.

The rules in `AGENTS.md` apply to every host: Deepak approves each release, export the database before a migration, and secrets never go in the repository.

## Cloudflare (Workers Free plan)

Account: gradharbour@gmail.com. Worker `www`, with database `gradharbour` and bucket `gradharbour-uploads`. All plain settings are in `wrangler.jsonc`.

The site's address is https://gradharbour.com. The domain is registered with Cloudflare in the same account, and `wrangler deploy` connects `gradharbour.com` and `www.gradharbour.com` to the worker (`routes` in `wrangler.jsonc`). Pages opened on www.gradharbour.com or on the old address https://www.gradharbour.workers.dev get a permanent redirect to https://gradharbour.com. `/api/` calls on the old address still work, so scripts and agents can move to the new address when convenient.

The Free plan takes a worker of at most 3 MiB compressed. `wrangler deploy` therefore runs a split build (`--external-assets`): pages and code stay in the worker, and images, video and files of 100 KB or more go to Cloudflare's file store. The worker still answers every request first and reads only files that its build lists. `server/check-static-assets.mjs` fails when the split worker reaches 3 MiB. The Free plan also allows 100,000 requests a day and 10 ms of CPU per request.

Publish an approved `main` commit:

1. `npx wrangler login` (once per computer, as gradharbour@gmail.com).
2. If the release adds a migration, export the database first and keep the file outside the repository: `npx wrangler d1 export gradharbour --remote --output=../gradharbour-backup.sql`
3. `npx wrangler d1 migrations apply gradharbour --remote`
4. `npx wrangler deploy`

Secrets, set once with `npx wrangler secret put <NAME>`:

| Name | Value |
| --- | --- |
| `GRADHARBOUR_OWNER_EMAIL` | Owner emails, separated by commas. |
| `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID` | Google sign-in client ID. Its callback URL is `https://gradharbour.com/auth/google/callback`. When `GRADHARBOUR_ACCOUNT_ORIGIN` changes, add the new callback to the client before the deploy, or sign-in stops working. |
| `GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET` | Google sign-in client secret. |
| `GRADHARBOUR_CONTACT_KEY` | 32 or more random characters. The public forms stay closed without it. |
| `GRADHARBOUR_LOGIN_MAIL_URL` | Email log-in only. The web app address of `docs/login-mail.gs`, ending in `/exec`. |
| `GRADHARBOUR_LOGIN_MAIL_KEY` | Email log-in only. `LOGIN_MAIL_KEY` from that script's Script properties. Keep it out of chat and email. |

Mail, Gmail and background-service keys are listed in `docs/OPERATIONS.md` and `docs/APPLICATION-SERVICE.md`. Add them when those features are turned on. `GRADHARBOUR_ACCOUNT_SIGN_IN` must stay `google` on Cloudflare. Email log-in codes work next to Google when both log-in mail secrets are set. Without them `/login` shows Google only.

## Email log-in codes

Customers can log in with a 6-digit code sent from gradharbour@gmail.com. Owners and staff always log in with Google.

1. Signed in to Google as gradharbour@gmail.com, open https://script.google.com and make a new project called `GradHarbour log-in mail`.
2. Paste `docs/login-mail.gs` into `Code.gs` and save.
3. Run `prepareLoginMail` once and allow what it asks for: sending email as gradharbour@gmail.com.
4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Copy the web app address.
5. `npx wrangler secret put GRADHARBOUR_LOGIN_MAIL_URL` and paste the address.
6. Project Settings > Script properties: copy `LOGIN_MAIL_KEY`, then `npx wrangler secret put GRADHARBOUR_LOGIN_MAIL_KEY` and paste it.
7. The release needs migration `0020_email_sign_in.sql`. Export the database first, as above.

After any change to the script, use Manage deployments > Edit > New version, so the address stays the same. A free Gmail account sends to at most 100 people a day (Google Workspace: 1,500). When the quota runs out, the log-in page asks people to try again or continue with Google.

## Moving to another host

1. **Domain.** Point your own domain at the host. Then the address stays the same when the host changes. Rebuild with `--site-origin=https://<domain>`, set `GRADHARBOUR_ACCOUNT_ORIGIN` to the same address, and add `https://<domain>/auth/google/callback` to the Google sign-in client.
2. **Database.** `npx wrangler d1 export gradharbour --remote --output=../gradharbour.sql` writes the whole database as SQL that any SQLite database can load.
3. **CV files.** Copy the bucket with any S3-compatible tool, such as `rclone`, using an R2 access key made for that copy.
4. **Code.** Hosts that run Cloudflare-style workers, such as ChatGPT Sites, take the normal build (`node server/build.mjs`, everything in one file). Other hosts need a small adapter that gives the worker a SQLite database as `DB` and file storage as `BUCKET`.
