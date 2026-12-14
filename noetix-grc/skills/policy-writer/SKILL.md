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

## Where policies live
- The **policy library** is the system of record. Create a document with `grc_policy_add`, setting `body` to the full Markdown, `type`, `owner`, `version: 0.1`, `status: draft` and the mapped `controls`.
- Revise it with `grc_policy_update`, passing `body` and a `change_note`. Every content change is kept in the version history (`grc_policy_get`), and `grc_policy_restore` rolls back.
- The approval workflow is draft → in_review → approved. Approval sets `approved_on`, and the next review then defaults to one year later.
- Users edit documents in the web UI's editor (`/grc-ui`, Policy library). It handles headings, lists, tables, bold, italic and links, so keep to that Markdown.
- For a Word copy, use `grc_policy_export_docx`. If the user wants files in the repository, also write them to `policies/`.
- To bring in existing documents, use `/grc-import`.

Recommend legal review for jurisdiction-specific obligations.
