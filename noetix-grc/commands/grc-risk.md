---
description: Add, review or update risks in the Noetix GRC risk register
argument-hint: "[risk description | review | update <id>]"
---

Work with the Noetix GRC risk register. Input: **$ARGUMENTS**

Use the `risk-assessment` skill.

- If the input describes a risk: turn it into a cause → event → consequence statement, propose likelihood and impact (1–5) with a one-line reason for each, suggest mitigating controls (use `grc_crosswalk` / `grc_get_controls` for real control ids), confirm with the user, then save with `grc_risk_add`.
- If the input is `review` (or empty): call `grc_risk_list`, flag overdue, unowned, or critical/high risks without treatment, and recommend next actions.
- If the input is `update <id>`: apply the requested change with `grc_risk_update` and show the before/after score.
