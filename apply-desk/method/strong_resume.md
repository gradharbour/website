# Strong resume: the evidence and the recipes

Ported 17 Dec 2026 (job engine v2, P3) from the strong-resume skill (`SKILL.md`, `references/research.md`,
`references/bullet-recipes.md`, `references/ats-and-ireland.md`, `references/sales-roles.md`). Only the generic rules and
evidence are here. Left out: the founder's own facts, titles, employers, examples, file names and official-record paths.
Every fact about a customer comes from that customer's `record.md`. `method/resume_rules.md` wins where they differ.
The scorer is `applydesk/vendor/resume_audit.py` (vendored from the skill): 85 or more and no red flags.

## What the evidence says (researched 6 Nov 2026)
Confidence: High = several independent sources agree; Medium = one decent study or broad practitioner agreement.
1. **The first scan is short and top-heavy (Medium).** Ladders 2018 eye-tracking: about 7 seconds, top third first,
   titles, companies and dates down the left edge. Rule: the top third sells the fit alone (target title, a proof number,
   the right skills).
2. **Matching the job title is the biggest lever (Medium).** Jobscan, 2.5M applications: a title matching the listing
   had a 10.6x higher interview rate. Rule: the advert's exact title in the headline and as the role-fit bracket after
   a real title, never replacing it. Use both forms of key terms ("Customer Relationship Management (CRM)").
3. **Two A4 pages is the Irish norm (Medium-High).** ResumeGo 2018: two pages preferred 2.3x. Rule: never pad, never cut
   relevant experience to fit one page.
4. **ATS parsing punishes layout, not writing (High).** One column, standard headings, no tables, text boxes, icons,
   skill bars or images; contact details in the body, not the Word header or footer. Workday reads table cells out of
   order; Workday and iCIMS parse DOCX cleaner than PDF.
5. **Impact bullets beat duty bullets (High).** Google's X-Y-Z: "Accomplished X as measured by Y, by doing Z". Rule: 60%+
   of bullets carry a real number from `record.md`.
6. **Recruiters reject mass-produced text (Medium).** HR surveys: about 80% say they can tell AI-written resumes; top
   giveaways are unnatural phrasing, repetitive or generic language and inflated claims. Rule: specific nouns, plain
   verbs, varied sentence shapes and lengths, no superlatives (`humanize_check.py` checks these).
7. **Consistency with LinkedIn is checked (Medium).** Titles, employers, dates and numbers must match the record.

## Workflow (one CV for one advert)
1. Decode the advert: exact title, 6+ must-have hard skills, 3-4 soft skills, seniority, KPIs, tools; top 25 keywords
   in the advert's own wording.
2. Map evidence: for each must-have, the strongest true proof in `record.md`. No proof means leave it out.
3. Top third: name, then one contact line (city, phone, email, LinkedIn) in the body; headline = the advert's exact title
   plus 2-3 core skills; summary of 40 words or fewer, no "I", opening with the target title, with the best true number;
   Key Skills in 3 groups in the advert's wording.
4. Experience, newest first: `Real Title (advert-language bracket) | Company | City | Mon YYYY - Mon YYYY`. X-Y-Z or
   scope-and-result bullets; 60%+ with a number; the first bullet per job answers the top must-have; no verb more than
   twice; 12-28 words each.
5. Format for ATS: one column, standard headings, black text, A4, 2 pages. DOCX for Workday, iCIMS, Taleo and
   SuccessFactors; a text PDF elsewhere when allowed.
6. Humanise, then score and fix (`tailor.py build`), then clean metadata (the build does it and gates on it).

## Bullet recipes
- **X-Y-Z (default):** `<Result X> as measured by <number Y>, by <how Z>.` Lead with the verb of the result.
- **Scope + result:** `Ran <scope> and <result>.`
- **Recognition:** `Won <award> for <reason with number>.`
- **No number in the record:** use scope and method, and list the gap in the Key Optimizations Summary.

| Weak (reject) | Why | Strong pattern |
|---|---|---|
| Responsible for managing client accounts | duty, no result | Managed N accounts worth €X and grew them Y% |
| Helped the team with lead generation | passive, vague | Generated N leads a week through calls and email |
| Results-driven professional with a proven track record | cliché, no proof | <Title> who <best true result> |
| Spearheaded cross-functional synergy initiatives | AI tell, jargon | Ran weekly reviews with <teams> to fix <problem> |
| Excellent communication skills | claim without proof | Ran discovery calls and monthly reviews with <clients> |

Verb bank (plain, varied, max 2 uses each): grew, won, booked, sold, closed, signed, opened, ran, managed, built,
launched, set up, cut, raised, lifted, doubled, trained, coached, wrote, planned, tracked, reported, fixed, rebuilt,
tested, analysed, negotiated, renewed, expanded, prospected, qualified, onboarded, delivered, coordinated, presented.
Avoid list: `applydesk/vendor/ai_tells.txt`.

## Ireland
- 2 A4 pages for 5+ years of experience; a 3rd page is never needed.
- Leave out photo, date of birth, age, marital status, nationality, PPS number, visa or Stamp details.
- Include name, city, mobile, email, LinkedIn URL; GitHub or a portfolio if relevant.
- Irish/UK spelling (optimise, programme), but copy the advert's spelling for keywords. No referees on the CV.

## Sales, account and marketing roles: what managers scan for
- **SDR / BDR:** quota attainment, meetings booked, pipeline sourced, SQLs, connect and reply rates, call volume.
- **Account Executive / Manager:** revenue or portfolio size, growth %, retention or renewal rate, upsell, accounts,
  deal size, awards.
- **Ad sales / media:** managed spend, ROAS, ACOS, CPA, CTR, CVR, budget planning.
- **Digital / performance marketing:** budgets, CPA/CAC cut, conversion lift, A/B tests, channels, reporting tools.
- **Customer success / onboarding:** clients onboarded, time-to-value, adoption, renewals, SLAs.
When `record.md` has no number for a metric, show the activity and the scope instead, and list the gap.
