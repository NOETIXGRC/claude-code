---
description: Plan an audit, record findings and track remediation through to closure
argument-hint: "plan <name> | finding <audit-id> <finding> | status [audit-id]"
---

Run the audit workflow: **$ARGUMENTS**

Use the `audit-management` skill.

- **plan**: record the audit with `grc_audit_add` (type, framework, auditor, dates, scope). Then list the controls in scope with `grc_get_controls` and the evidence the auditor will expect for each.
- **finding**: record it with `grc_finding_add`, linked by `audit_id` and to the failing control(s) as `framework:control-id`. Set severity, owner and a due date. Then raise a remediation action with `grc_action_add` (`source_type: finding`).
- **status**: `grc_finding_list` (filtered by `search` on the audit id if one was given) and `grc_action_list`. Show open, overdue and closed findings, with evidence that closure has been tested.
