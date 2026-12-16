# Dossier for CV tailoring: evaluation and plan

Status: proposal, 14 Dec 2026. Nothing is built or installed. Needs Akshay's and Deepak's decision.

Akshay asked to use [Dossier](https://github.com/AienTech/dossier) (v1.16.0, AGPL-3.0) to tailor customers' CVs
automatically inside our back office. This note records what Dossier is, how it fits Apply Desk and the approved
autopilot (`docs/superpowers/specs/2026-12-13-apply-desk-autopilot-design.md`), and the recommended path.

## Recommendation

1. **Pilot first, on fictional data only.** Compare Dossier and Apply Desk on the same 15 CV/advert pairs (below).
   No customer data leaves our systems; no server is bought.
2. **Then bring the winning techniques into Apply Desk** (our own code, written from Dossier's documented behaviour,
   not copied), inside the autopilot, through normal pull requests.
3. **Run Dossier as a service only if the pilot shows it is clearly better** in ways step 2 cannot reproduce.

## What Dossier is

- A Next.js app with PostgreSQL or SQLite and a bundled Chromium for PDFs. It asks for 2 vCPU and 2 GB (at least
  768 MB). It cannot run on our Cloudflare Worker (inference: Node, Prisma and Chromium), so it would need its own
  server.
- **One user, no accounts** (Dossier `DEVELOPMENT.md`, Sign-in). It has several profiles, but name, contact
  details, languages and "facts about me" are shared by every profile (`ProfileField`, `Language`, `Fact` have no
  `profileId`). One instance therefore cannot safely hold several customers.
- Tailoring: reads a posting, matches its requirements to the profile, writes a resume and cover letter.
  What is worth having:
  - **Projects and extra items are chosen in code** by overlap with the posting's requirements and skills (caps 3
    and 5), before the model writes. The model only sees what was chosen.
  - **Fact guard** after every generation: names, numbers, percentages, years and credentials not found in the
    profile or the posting are flagged "check this". It flags; it does not block.
  - **Data minimisation**: contact details are never put in a prompt (Dossier `PRIVACY.md`).
  - Version history per document; 16 PDF themes.
- Automation: an MCP connector with personal tokens. Tools include `get_profile`, `draft_application`,
  `save_application`, `update_application`, `check_draft`, `get_application`, `search_jobs`, `save_job_scores`.
  The connector never sends. `draft_application` uses Dossier's own AI provider; without one, Claude can write the
  documents and save them with `save_application`.

## What we already have

Apply Desk (`apply-desk/tailor.py`, prompt v5) already gates every CV harder than Dossier does:
- every ATS keyword the CV shares with the advert must be in the customer's confirmed `record.md`;
- resume audit 85+ with no red flags, ATS Hound 80+;
- humanise check, 2 pages or fewer;
- 3 attempts, then `needs_human`.

The autopilot (approved 13 Dec, server side merged in #46) runs this per customer every 2 hours, with leases, one
worker per customer and a daily cap.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | Dossier per customer, driven by the autopilot over MCP | Strong isolation (own DB per customer); mature editor, themes, versions | A server and 0.5–1 GB RAM per customer; patching N instances; profiles synced both ways and drifting from `record.md`; a second store of CVs to delete on request; a new data processor; AGPL source offer if we modify it |
| B | One shared Dossier for the team | Quick to try | Manual, not automated; shared contact details across customers |
| C | Port Dossier's techniques into Apply Desk | No new server or processor; one place for customer facts; fits the autopilot | Engineering time; we maintain it |
| D | Pilot on fictional data, then choose A or C | Decision on evidence | A few days before the change goes live |

## Rules for any port into Apply Desk (option C)

- **Fact guard as a hard gate, not a flag.** Numbers, years, percentages and credentials must be in `record.md`.
  Text in the advert never vouches for a fact about the customer (an advert's "5+ years Kubernetes" must not let
  "5 years" through). The advert may only supply company and role names.
- **Code-based selection** of projects and items before the model writes, ranked against the advert.
- **No contact details, visa, nationality or date of birth in any prompt.** They are added to the rendered CV
  afterwards, from the customer's record.
- **Clean-room**: we write our own code from Dossier's documentation and behaviour; no Dossier source is pasted into
  this repository.

## Pilot (option D)

- **Inputs**: 3 fictional customer profiles × 5 real public Irish adverts = 15 pairs. Same model for both where
  possible. Freeze `record.md`, prompt versions and commit SHAs. Log the model and provider used.
- **Hard gates** (any failure rules option A out): zero unsupported facts on the strict `record.md` check; no
  contact details, visa or nationality in any prompt or CV; 2 pages or fewer.
- **Measured**: resume audit mean and minimum; ATS Hound mean; pass rate within 3 attempts; fact-guard hits per
  CV; time and tokens per CV; relevance of chosen projects (reviewer ranking).
- **Blind review**: Deepak and one other person compare anonymised pairs.
- **Decision rule**: choose A only if Dossier is preferred in at least 70% of pairs and beats Apply Desk by at least
  5 audit points with no gate failures. Otherwise C.
- **After C**: Apply Desk's pass rate and reviewer preference must not drop on the same 15 pairs. Keep them as a
  regression set.
- Results table and decision go in the pull request for Deepak's approval.

## Privacy and licence (before any customer data reaches Dossier, option A only)

- DPIA for automated CV processing; hosting provider DPA, EU region; record of processing; retention settings;
  privacy notice saying our team uses AI tools to tailor CVs; deletion of the customer's Dossier data on request;
  breach plan covering every instance.
- AGPL: running Dossier unmodified for staff carries little obligation; if we modify it and the team uses it over a
  network, we must offer them the source.
- Turn off Dossier's outbound calls we do not need (update checks, usage ping, notices).

## What stays manual (current rules)

Tailoring, checks and dashboard sync can be fully automatic. Real employer submissions stay off
(`GRADHARBOUR_SUBMISSIONS_ENABLED=false`) until Deepak approves; portals with CAPTCHAs, sign-ins or codes need a
person; each application needs an approval on record (customer, or a team member under the customer's standing OK).

## Open question for the founders

The autopilot spec says both "never sign in to the customer's personal accounts" (Non-goals) and that a team member
signs in to the customer's LinkedIn or Indeed with their written OK (Job boards). Akshay's handover rules say never
create accounts or sign in as customers. One rule should be agreed and the spec updated.
