---
name: board-reporting
description: Turn GRC data into board, executive or audit-committee security reports with risk heatmaps, posture trends and decisions required. Use for board packs, quarterly security updates, or vCISO reporting.
---

# Board reporting (Noetix GRC)

Start with `grc_report`, which gives risks, a heatmap, framework coverage and vendors. Then shape the report for its audience.

## Board / audit committee (2 pages at most)
1. **Headline**: one sentence on posture and its direction (improving, stable or deteriorating).
2. **Decisions required**: risk acceptances, budget and policy approvals. Put these first.
3. **Top risks**: the five highest, in business terms (customers, revenue, regulators), with the trend and the treatment status.
4. **Heatmap**: copy from `grc_report`.
5. **Programme progress**: framework coverage % against target, and the milestones met or missed.
6. **Incidents and near misses**: a brief summary covering lessons learned.
7. **Outlook**: the next quarter's priorities.

## Executive / operational
Add owners, due dates, overdue actions, vendor tier 1 status and control gaps by domain from `grc_gap_assessment`.

## Rules
- No unexplained jargon. Explain CVEs, CIS, MFA and similar terms once, or not at all.
- Every number needs a "so what".
- Separate facts (from the register) from judgement (yours, clearly labelled).
- Save to `reports/` as markdown. Offer to turn it into a deck or document.
