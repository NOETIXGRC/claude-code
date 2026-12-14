---
description: Generate an executive or board security posture report
argument-hint: "[framework] [audience: board | exec | audit]"
---

Produce a security posture report. Input: **$ARGUMENTS**

Use the `board-reporting` skill. Start from `grc_report` (pass the framework if one was given). It now covers risks, coverage, vendors, incidents, remediation actions, policies and audit findings. Add `grc_calendar` for upcoming deadlines, then write a narrative for the requested audience (default: board). Save it to `reports/grc-report-<YYYY-MM-DD>.md` in the current project.
