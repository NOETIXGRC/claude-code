---
description: Draft an information security policy mapped to framework controls
argument-hint: "<policy name, e.g. access control, acceptable use, incident response>"
---

Draft the policy: **$ARGUMENTS**

Use the `policy-writer` skill. Ask for organisation name, size and target frameworks if not known. Write the policy to `policies/<kebab-name>.md` in the current project and include a control mapping table built from `grc_get_controls` / `grc_crosswalk`.

Then register it with `grc_policy_add`: title, version `0.1`, owner, status `draft`, the mapped `controls` as `framework:id`, and `document` set to the file path. When the user confirms approval, set status `approved` and `approved_on` with `grc_policy_update`. The annual review date is then set automatically.
