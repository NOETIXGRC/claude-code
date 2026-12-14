---
description: Run a control gap assessment against a framework and produce a prioritised remediation plan
argument-hint: "[framework: nist-csf-2 | iso-27001-2022 | soc2 | cis-v8 | essential-eight | nis2 | dora | pci-dss-4]"
---

Run a Noetix GRC gap assessment for framework: **$ARGUMENTS** (if empty, ask which framework, recommending `nist-csf-2` for a first baseline).

Use the `gap-assessment` skill. Steps:

1. Call `grc_gap_assessment` to see what is already recorded.
2. For controls still `not_started`, gather evidence from what you can see: this repository (CI config, IaC, auth code, dependency tooling, logging), any docs the user points to, and short questions to the user grouped by domain. Do not invent evidence.
3. Record each finding with `grc_control_set_status` (status, owner, evidence reference, notes).
4. Re-run `grc_gap_assessment` and present: overall coverage, the three weakest domains, and a remediation plan ordered by risk reduction per effort (quick wins first), each item with an owner and a 30/60/90 day target.
5. For each gap you plan to close, create a remediation action with `grc_action_add` (`source_type: control`, `source_id`: `framework:control-id`) with its owner and target date, so it appears on the compliance calendar.
6. Offer to raise risks for material gaps with `/grc-risk`.
