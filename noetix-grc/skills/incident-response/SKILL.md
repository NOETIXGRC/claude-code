---
name: incident-response
description: Triage, record and manage security incidents through containment, recovery and lessons learned, including GDPR, NIS2, DORA and PCI DSS notification clocks. Use when a user reports a breach, phishing, ransomware, a lost device, account compromise or any suspected security incident.
---

# Incident response (Noetix GRC)

Follow the NIST SP 800-61 lifecycle. The incident record's `status` tracks it: `detected` → `triaged` → `contained` → `eradicated` → `recovered` → `closed`.

## 1. Triage (first hour)
- Record it straight away with `grc_incident_add`. Accuracy can follow later through `grc_incident_update` notes, and every status change and note lands on the incident timeline.
- Severity:
  - **critical**: business stopped, a large-scale data breach, or ransomware spreading.
  - **high**: confirmed compromise of sensitive data or key systems.
  - **medium**: contained compromise with limited impact.
  - **low**: an attempt or event without confirmed impact.
- Link affected assets (`grc_asset_list`). Assets classed confidential or restricted make notification more likely.

## 2. Notification clocks
Flag a possible obligation early. The decision belongs to the DPO, legal counsel and management. Always tell the user to confirm the current rules and their regulator's own guidance before relying on these timings.

| Regime | Trigger | Deadlines (from awareness unless noted) |
|---|---|---|
| GDPR Art. 33 / 34 | Personal data breach likely to risk individuals' rights | Supervisory authority without undue delay and, where feasible, within **72h**. Data subjects without undue delay if the risk is high. |
| NIS2 Art. 23 | Significant incident at an essential or important entity | Early warning within **24h**. Incident notification within **72h**. Final report within **1 month** of the notification. |
| DORA Art. 19 | Major ICT-related incident at a financial entity | Initial notification within 4h of classifying it as major, and no later than **24h** from awareness. Intermediate report within **72h** of the initial notification. Final report within **1 month** of the intermediate report. Check the current RTS/ITS for the exact rules. |
| PCI DSS v4.0 Req 12.10 | Suspected compromise of cardholder data | Follow the incident response plan. Notify the acquirer and card brands under their own rules, often immediately. |

Set `notifiable: true` and put the earliest deadline in `notify_by`. It then shows on the compliance calendar and the dashboard.

## 3. Contain, eradicate and recover
- Create actions with `grc_action_add` (`source_type: incident`, `source_id`: the incident id, plus an owner, priority and due date).
- Preserve evidence before wiping anything: logs, images and mailbox exports. Keep a record of who handled each item.
- Typical containment steps: reset credentials and revoke sessions and tokens, isolate hosts, block indicators of compromise, and disable compromised accounts.

## 4. Close out
- Fill in `lessons_learned` before setting the status to `closed`.
- Raise or re-score risks (`grc_risk_add` / `grc_risk_update`) for the root cause.
- Map the gaps that were exposed to controls (`grc_control_set_status`), for example the incident domain in `grc_get_controls`.
