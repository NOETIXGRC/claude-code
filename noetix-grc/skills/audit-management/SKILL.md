---
name: audit-management
description: Plan internal, external, certification, customer or regulatory audits, record findings against controls, and drive remediation actions to verified closure. Use for audit prep, ISO 27001 internal audits, SOC 2 readiness, DORA or NIS2 supervisory reviews, or tracking audit findings.
---

# Audit management (Noetix GRC)

## Plan
- Record the audit with `grc_audit_add`: type, framework key, auditor, start and end dates, and scope. While its status is `planned`, the start date appears on the compliance calendar.
- Build the evidence request list from `grc_get_controls`, and check `grc_gap_assessment` for weak domains before the auditor finds them.
- ISO 27001 internal audits must be independent of the area being audited (clause 9.2). Use the `grc-auditor` agent to test controls.

## Record findings
- One finding per distinct deficiency, recorded with `grc_finding_add`:
  - `audit_id`: links it to the audit. An audit that still has findings cannot be deleted.
  - `control`: the failing control(s) as `framework:id`, for example `iso-27001-2022:A.5.15`.
  - Severity:
    - **critical / high**: major nonconformity, or a control that is absent.
    - **medium**: minor nonconformity.
    - **low**: an observation or opportunity for improvement.
  - `recommendation`, owner and `due_date`.
- Update the control's status with `grc_control_set_status` so that coverage reflects the finding.

## Remediate and close
- Every open finding needs at least one action (`grc_action_add`, `source_type: finding`, `source_id`: the finding id).
- Close a finding only once evidence shows the fix is operating, not just designed.
- `risk_accepted` needs a named accountable executive and an expiry date, recorded in the finding.
- Report open and overdue findings in the board pack. `grc_report` includes them.
