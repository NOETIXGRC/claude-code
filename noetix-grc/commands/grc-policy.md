---
description: Draft a policy, standard or procedure in the policy library, mapped to framework controls
argument-hint: "<document, e.g. access control policy, password standard, incident procedure>"
---

Draft: **$ARGUMENTS**

Use the `policy-writer` skill. If you don't know the organisation's name, size and target frameworks, ask for them.

1. Check the library first (`grc_policy_list` with `search`). If the document exists, open it with `grc_policy_get` and revise it rather than creating a duplicate.
2. Build the control mapping table from `grc_get_controls` and `grc_crosswalk`, so the ids are real.
3. Save the document to the library with `grc_policy_add`:
   - `body`: the full Markdown;
   - `type`, `owner`, `version: 0.1`, `status: draft`;
   - the mapped `controls` as `framework:id`.
4. Tell the user they can edit it in the web UI's policy editor (`/grc-ui`), and offer a Word copy (`grc_policy_export_docx`).
5. When the user confirms approval, set `status: approved` and `approved_on` with `grc_policy_update`. The annual review date is then set automatically.
