# v5 changes, 5 Dec 2026

Screenshots: `after/after-v5-<page>-<mobile|desktop>.png`, before shots in `before/before-v5-*`.
Lighting and glass: `after/after-v5-lighting-<home|dashboard>-<light|dark>-<mobile|desktop>.png`. Mobile menu glass: `after/after-v5-menu-mobile.png`.

## Pages
- **Header, every public page:** one header. Desktop links are Services, How it works, About, Contact and Log in. The mobile menu sheet holds the same four links, Log in and one "Start fit check". The burger turns into an X and closes on Esc, a link tap or a backdrop tap. It locks scroll and traps focus. The duplicate breadcrumb list is gone.
- **Home:** cut from 10 sections to 6: hero, How it works, See what you get, Services, Questions and Plan your next move. Word count 979 to 602.
  - Cut: the trust strip, the comparison, the duplicate "always do" card, the canvas bridge, the tabs and the decorative art.
  - Moved: the 90-day plan to /services#ninety-days. The CV check now folds behind one row.
  - The steps are now one compact numbered card.
  - New Dublin hero photo in a 24px frame with a soft glow and one "Example" glass stat. The stat is hidden under 360px.
- **Services:** inner hero, then two groups of three equal cards, each with one "Request a quote" link. The CV example sits in an expander. The 90-day plan moved here. Cut: the jump nav, three work-sample blocks and the duplicate price cards.
- **About:** the lead names Ireland. Cut the "Where we help" section, which repeated other content. Closes with "Meet us first" and "Book free call".
- **Fit check:** shorter lead with 2 bullets. Each option row is a 44px label. The result button is "Book free call".
- **Book call:** shorter lead with 3 bullets. Days show one week at a time, with a "More dates" button. The fallback is "Send a written request".
- **Book:** renamed "Send a written request". Shorter lead. Cut the back link and the email/WhatsApp block.
- **Contact:** removed the duplicate label and the duplicate breadcrumb. One white form card.
- **FAQ, Dashboard tour, Sample report, 404, Login:** new header and footer, one primary "Start fit check", and the same CTA wording.
- **Privacy, Data privacy, Terms, Refunds:** each now ends with a next step ("Ask about your data", "Contact us", "Read the terms").
  - "approved by Akshay" became "approved by the company".
  - These pages now have clean URLs: /privacy, /terms, /refunds and /sample-weekly-report.
- **Client dashboard:**
  - The left icon rail, which repeated the top tabs, is hidden. The tab bar is glass.
  - Removed the decorative hero ring.
  - One h1 per page; view titles are now h2.
  - Recent activity shows 3 rows and a "See all activity (37)" drawer.
  - Mobile targets are 44px and notes are 14px.
  - Approve, Undo, Skip, drawers, the account menu and Sign out were click-tested at 375 and 1440.
- **Staff command centre:** features unchanged. "Founder workspace/activity" became "Team workspace/activity". Phone controls are 44px. Removed a dead `#` link.

## Site-wide systems
- **CTA wording:** the primary is always "Start fit check" and the secondary is always "Book free call". "Request a session" is gone from public CTAs; /book is now "Send a written request".
- **Hover set (hirebridge.css tokens `--ix-*`):**
  - Primary buttons darken, lift 1px and gain a soft shadow. Secondary buttons get a teal tint. Press moves 1px down.
  - Links get a 2px underline. Card links lift 2px and change border. Nav, tab and menu items get a tint.
  - Focus-visible matches hover and adds a ring.
  - All of this sits inside `@media (hover:hover)`. Reduced motion keeps the colour change only.
- **Glass on floating layers:** header (blur on mobile only), menu sheet, dropdowns, tooltips, drawers, toasts, notices, sticky CTA and the dashboard tab bar.
  - Light: rgba(255,255,255,.72). Dark: rgba(15,20,20,.68).
  - `blur(14px) saturate(160%)`, with a solid fallback under `@supports not` and `prefers-reduced-transparency`.
- **Premium light:**
  - One fixed ambient layer of three soft radial glows (teal and warm sand). It drifts over 30s and stops under reduced motion. Dark mode uses lower glows.
  - Content cards use frosted glass at .68 with a 12px blur, a 1px top highlight and layered shadows.
  - Forms, tables and legal text use near-solid .9.
  - Primary buttons have an inner highlight. Teal bands have one light sweep.
  - Headlines use tighter tracking.
- **Layout:** one spacing scale (`--v5-gap` 16px, section padding clamp 48 to 80px, 40px on mobile), one card style and one h2 scale. Images carry an explicit aspect-ratio, object-fit and width/height.
- **Site origin:** canonical, OG, sitemap, robots and llms.txt come from one build-time setting, `GRADHARBOUR_SITE_ORIGIN`. It defaults to the current live origin. TODO (company): set the purchased domain.
- **Checks:** `check-funnel-growth.mjs` now expects:
  - the "Start fit check" label;
  - "Book free call" (in place of "Request a session");
  - the 90-day plan on /services;
  - the clean sample-report URL.
