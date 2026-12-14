---
name: policy-writer
description: Draft clear, auditable information security policies and standards mapped to ISO 27001, SOC 2, NIST CSF and CIS controls. Use when the user asks for a policy, standard, procedure or Statement of Applicability.
---

# Policy writer (Noetix GRC)

## Structure (every policy)
1. **Document control**: title, version, owner, approver, effective date, review cycle (annual by default).
2. **Purpose**: one paragraph.
3. **Scope**: people, systems, data and locations covered.
4. **Policy statements**: numbered, testable "must" statements. Use *must* for mandatory, *should* for recommended. Each statement should be checkable by an auditor.
5. **Roles and responsibilities**: a short RACI.
6. **Exceptions**: how to request them, who approves, and when they expire.
7. **Compliance and enforcement**.
8. **Control mapping**: a table of statement → framework control ids, built with `grc_get_controls` / `grc_crosswalk` so the ids are real.
9. **Related documents** and **revision history**.

## Style
- Plain English, short sentences, and nothing that is aspirational but untestable.
- Size it to the organisation. A 20-person company does not need a 30-page policy.
- Put specifics such as password length, patch SLAs and retention periods in a separate *standard* that can change without re-approving the policy. Offer to draft it.

## Common policy set
Information security (top level), acceptable use, access control, cryptography, asset management and data classification, incident response, business continuity and disaster recovery, backup, vulnerability and patch management, secure development, supplier security, HR security, physical security, logging and monitoring, privacy, and AI use (increasingly asked about by customers).

Write files to `policies/` and recommend legal review for jurisdiction-specific obligations.
