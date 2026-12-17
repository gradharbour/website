# Pay per sent application: pricing note

17 Dec 2026. For Deepak and Akshay. Job engine v2, sub-project P5. This note helps you decide. It changes no code and no price.

## The short answer

Our cost is almost all team time. A named person checks every application, and that costs about 10 times more than the AI and the scraping together. So we cannot match the robots on price. They charge €0.03 to €0.45 an application. We would charge €3 to €4. The check, and the Interview Guarantee, are what we sell.

I suggest Ladder B below. Do not build anything until you have settled the questions at the end.

## What the others charge

Study of 16 Dec 2026. Euro figures are my conversion.

| Service | Price | About per application | Failures and refunds |
|---|---|---|---|
| Tsenta | $19 / 600, $39 / 1,500, $99 / 4,500 a month | €0.02 to €0.03 | Failures credited back. 25 free. |
| FastApply | $14 to $89 a month for 200 to 2,000 (€13 to €82) | €0.04 to €0.07, plus $7 to $29 for tailoring | No refunds |
| AutoApplier | about $45 / 100, $80 / 200 a month | €0.37 to €0.42 | All sales final |

None of them has a person check the application.

## What one sent application costs us

Only the Firecrawl range comes from you. The rest are my estimates, so please check them.

| Part | Cost | Where it comes from |
|---|---|---|
| Firecrawl | about €0.03 | 1 to 2 credits a call, about 3 calls. I assumed €0.005 a credit. Your plan price is not in the repo. |
| AI (tailored CV and letter) | about €0.10 | Estimate. The PR #102 caps count answers and runs, not euros. |
| Cloud browser | about €0.005 | `docs/APPLYDESK-CLOUD.md`: about $0.005 on Workers Paid. |
| Failed applications we credit back | about €0.02 | Assumes 1 in 10 fails and costs a little before it does. |
| Team check | about €1.67 | Estimate: 4 minutes at €25 an hour. |
| **Total** | **about €1.85** | At 2 minutes it is about €1.00. At 6 minutes it is about €2.70. |

The team minutes decide everything. Measure them on real applications before you set a price.

## Three ladders

Margins are before payment fees, VAT and refunds. Failed applications are credited back automatically in all three. A failed one is not sent, so the customer does not pay for it.

| | Price | Per application | Margin at €1.85 |
|---|---|---|---|
| **A. Flat** | €3.00 each, packs of 30 or more | €3.00 | 38% |
| **B. Volume tiers** | 30 for €120 | €4.00 | 54% |
| | 90 for €315 | €3.50 | 47% |
| | 240 for €720 | €3.00 | 38% |
| **C. Monthly plan** | €79 a month with 25 included, then €2.75 each | €3.16, then €2.75 | 41%, then 33% |

- **A** is the easiest to say. It gives no reason to buy a bigger pack.
- **B** pays the bigger customers back with a lower price. The small pack is also the cheap way to try us. At 12 a day a customer finishes 240 in about three weeks.
- **C** gives us steady income. It needs a monthly billing system, and it is the hardest to explain to someone who wants a quick job.

## How each ladder fits the Interview Guarantee

Today the guarantee is simple. If a customer gets zero interview invitations in the agreed Application Support period, we refund 100% of the Application Support fee (`/terms`, `/refunds`). The period is in the written quote. Since PR #102, a "Refund check" task is made for an owner when a period ends with no invitation. It moves no money and sends no email.

Per-application pricing has no quote, so the rules need new words:

- **Period.** One pack, or one month, is one support period. The existing refund check should then work as it is, if each pack is stored as an Application Support service with dates. I have not tested that. Ask a developer.
- **Minimum work.** An interview needs enough applications. Without a minimum, a customer could send 3 and claim a refund. I suggest the guarantee starts at 25 sent in the period.
- **Refund size.** Refund only what was paid for the sent applications in that period. Never refund credited failures twice.
- **Exposure.** A refund returns the full price, but we have already spent about €1.85 an application. A 30-pack refund costs us €120 back and about €56 already spent. We need the real interview rate before we choose. The weekly report already counts it.

How the ladders compare:

- **A:** the exposure is easy to see, one price. Large packs mean large refunds.
- **B:** the 30-pack has the best margin and the smallest refund. The 240-pack has the largest refund at the thinnest margin. You could limit the guarantee to the first 90 applications.
- **C:** a monthly period is easy to count. A customer who asks for a refund every month is a risk.

Two more limits to know:

- A free Workers plan gives 10 browser minutes a day, about 3 applications. Our promise of up to 12 tailored CVs a day needs Workers Paid ($5 a month).
- The cloud-run cap in PR #102 is 50 customer runs a day. I could not tell from the code how many applications one run sends. Check before you promise volume.

## Against today's quote after a call

| | Quote after a free call | Per application, public price |
|---|---|---|
| Price seen first | After a call | On the page |
| Our time before a sale | A call and a written quote each time | None |
| Fit to the customer's need | Exact | Customer picks a pack |
| Guarantee | Already written, tied to the quote | Needs the new rules above |
| Comparison with Tsenta and others | Hard to make. They show prices. | Easy, and we look expensive |
| Build work | None | Payments, a credit ledger, failed-credit rules. Payments are not connected on the site yet (`docs/OPERATIONS.md`, founder digest). |

The quote model protects our margin and lets us sell a package. It hides our price from people who compare. Per-application pricing shows the price, and invites a comparison on cost. Our answer is the person who checks, and a guarantee they do not offer.

## Decisions only you can make

1. Do we publish prices, or keep the quote and only show "from €3 an application"?
2. Which ladder, or a test of two?
3. The floor price. Below about €2.50 we make little at 4 minutes a check.
4. How many minutes a check should take, and who does it. At 12 a day, one customer is about 48 minutes of team time a day.
5. Guarantee rules: the minimum of 25 sent, the period length, and whether a refund covers all the money or only the first 90 applications.
6. Free trial. Tsenta gives 25. Each free one costs us about €1.85. Is 3 free enough?
7. Do prices include VAT? Ask your accountant.
8. Do we keep the quote for bigger packages (CV rewrite, LinkedIn, coaching), which the guarantee does not cover today?
