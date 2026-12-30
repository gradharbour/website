# Security

## Report a problem

Email gradharbour@gmail.com. The same contact is published at https://gradharbour.com/.well-known/security.txt. Never test with real customer data or real accounts.

## What the site does

### Every request

- **Bad addresses are refused (URL injection).** Hidden control characters, encoded slashes or backslashes in the path, double encoding and addresses longer than 4,096 characters get an error before any route runs. Redirects only ever point to this site.
- **HTTPS only.** `http://` on gradharbour.com and www moves to `https://`. A form or API call sent over `http://` is refused. Browsers are told to use HTTPS for two years, subdomains included (HSTS).
- **Rate limits** per client network (one IPv4 address, or one IPv6 /64), in each Cloudflare location: sign-in 20 a minute, public forms 20 a minute, content policy reports 20 a minute, the rest of the API 300 a minute. Agent and background routes check their own keys instead. The database limits on each public form stay as well.
- **Errors say nothing inside.** An unexpected failure answers with a plain message. Details go to Workers Logs only.

### Pages in the browser

- **Content-Security-Policy.** Scripts, styles, images, fonts, video and connections come only from gradharbour.com. No inline scripts, no inline style attributes (the page-fade line is allowed by its hash), no plugins, no `<base>`, forms post only to this site, and no other site can frame a page (clickjacking).
- **Trusted Types.** Page code can not turn text into HTML or scripts. The CV checker's policy lets exactly two of the site's own files load as scripts: the PDF reader's worker and JSZip.
- **The team's files.** The scripts and styles that only `/staff` uses show how we work, so the server gives them to a signed-in teammate and to nobody else: a visitor or a customer gets the "page not found" answer. `server/build.mjs` finds them (everything `/staff` loads and no public page does, plus every file whose name starts with `staff`). `server/check-team-only.mjs` checks every file for every role.
- **Our tools have no name outside the team.** Text that a teammate or a tool wrote (a note, a reply, an old message) is read once more before it leaves: `outsideWords` in `server/common.mjs` puts "our team" where one of our tools was named, in every answer to a customer, every customer email and every WhatsApp message.
- **Violation reports** go to `/api/csp-report` and are logged ("Security: content policy report" in Workers Logs). They are never stored, and query strings are not logged.
- **Other headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, a `Permissions-Policy` that turns off camera, microphone, location, payment, USB and similar features, `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`, `Cross-Origin-Resource-Policy`, `Origin-Agent-Cluster`, `X-DNS-Prefetch-Control: off`, `X-Permitted-Cross-Domain-Policies: none`, `X-XSS-Protection: 0`. API answers get a deny-all policy and are never cached or indexed.
- **Links from data** (job adverts, shared files) open only when they are `https://` links. The server checks every saved link the same way.

### Accounts and data

- Google sign-in with state, PKCE and nonce, and a full check of Google's signed ID token.
- Session cookies use the `__Host-` prefix and are `Secure`, `HttpOnly` and `SameSite=Lax`. The database keeps only a hash of each session, and a session lasts 12 hours.
- Sign-out ends the session in the database and tells the browser to drop this site's cookies and cached files (`Clear-Site-Data`).
- Cross-site request forgery: a change is accepted only when `Sec-Fetch-Site` is `same-origin` and `Origin`, when sent, is this site. A request that carries a GradHarbour cookie but neither header is refused.
- Database queries use bound parameters only. Inputs are checked for type and length. CVs are private PDFs of up to 5 MB and download as attachments. Keys are stored hashed and compared in constant time. An agent key opens only what it was made for: the customers' job work, or the lists of jobs and hiring contacts, which hold no customer. Scrape Studio needs no key: it runs inside the Worker, keeps to each site's robots.txt, says nothing about us to the sites it reads, follows no redirect to a private address, and never sees a customer ([SCRAPE-STUDIO.md](SCRAPE-STUDIO.md)). Secrets stay in Cloudflare's secret settings.
- Every teammate has one access: Owner, Admin, Applications or Bookings (`docs/CRM.md`, Access). The server reads it on every request, so a change counts from the next click. Somebody with Applications gets a CV, a letter, the answers, a password or a log-in code only for a role they hold or may take; the two lists narrow themselves in the database, and every other address must name such a role (`server/apply-level.mjs`). An address this file does not know is refused. The bell and the board ask the same rules: a line or a card names a customer or a role only when its reader may open it now, and a task given to somebody with Applications comes without the customer's email address. An owner may look at Operations as a smaller access (`seeAs` in `server/staff.mjs`): the header that says so counts for owners only, the answer has the rights of that access, and every request that is not a read is refused.

### Code and releases

- `server/check-security.mjs` runs in GitHub with the other checks. It fails when a page gets an inline script or style attribute, when site code turns text into HTML, when a header goes missing, or 30 days before security.txt expires.
- GitHub Actions are pinned to exact commits and check out the code without saved credentials. Dependabot proposes their updates every week.
- Every change goes through a pull request with passing checks, merged by the founder who asked for it (`AGENTS.md`, `.github/CODEOWNERS`).

## Owner checklist

Only a founder (Akshay or Deepak) can change these. Claude does not change account or dashboard settings.

Cloudflare dashboard, site gradharbour.com:

1. **SSL/TLS, Edge Certificates:** turn on Always Use HTTPS. Set Minimum TLS Version to 1.2. Keep TLS 1.3 on.
2. **DNS, Settings:** turn on DNSSEC.
3. **DNS, Records:** add a CAA record so only approved certificate authorities can issue certificates for the domain. Cloudflare adds the records its own certificates need.
4. **Email spoofing:** add a DMARC record (`_dmarc`, `v=DMARC1; p=reject`). While no mail is sent from an @gradharbour.com address, add SPF `v=spf1 -all`. When Zoho Mail is set up, use Zoho's SPF and DKIM records instead, then keep DMARC at `p=reject` once mail is delivered correctly.
5. **Security, Bots:** turn on Bot Fight Mode. Then open the site and the dashboard and check the browser console. If a Cloudflare script under `/cdn-cgi/` is blocked by the content policy, ask Claude to adjust the policy.
6. **Security, WAF, Rate limiting rules** (optional, one free rule): for example, block a client for 10 seconds after 10 requests to `/auth/` within 10 seconds.

Accounts:

7. Two-step verification (passkey or authenticator app) on gradharbour@gmail.com, the Cloudflare account and every GitHub account with access.
8. **GitHub repository, Settings, Advanced Security:** turn on Dependabot alerts, secret scanning and push protection where the plan offers them.

Later:

9. **HSTS preload** is hard to undo. After a month without problems, Claude can add `preload` to the header and Deepak can submit gradharbour.com at hstspreload.org.
10. **security.txt expires on 30 November 2027.** Move `SECURITY_TXT_EXPIRES` in `server/security.mjs` forward before then. The check fails 30 days ahead as a reminder.

## When adding something new

- A script, image, font, video or connection from another site (analytics, chat, maps, embedded video) is blocked until its address is added to the policy in `server/security.mjs`. Add only what is needed and review each one.
- Page code: no inline `<script>`, no `style="..."`, no `innerHTML`. Build elements with `document.createElement` or the `el()` helpers, and set styles with classes or a style object.
- After each release, search Workers Logs for `Security:` lines.
