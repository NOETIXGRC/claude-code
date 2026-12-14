---
description: Log, triage and track a security incident, including regulatory notification deadlines
argument-hint: "<what happened> | update <INC-id> <note> | list"
---

Handle the incident request: **$ARGUMENTS**

Use the `incident-response` skill.

- **New incident** (the default): ask only for what is missing (what happened, when it was detected, which systems and data are affected, and who owns it). Then:
  1. Record it with `grc_incident_add`: severity, category, `detected_on`, owner, affected `assets` (match names against `grc_asset_list`).
  2. Decide whether it may be notifiable under GDPR, NIS2, DORA or PCI DSS. If it is, set `notifiable: true` and `notify_by` to the earliest deadline, and explain the clock.
  3. Create containment and follow-up actions with `grc_action_add` (`source_type: incident`, `source_id`: the incident id).
- **update `<id>`**: change the status or append a timeline note with `grc_incident_update` (`note`).
- **list**: `grc_incident_list` with `open: true`, showing severity, status and any notification deadline.

Do not give legal advice. Say when the Data Protection Officer, legal counsel or the regulator should decide.
