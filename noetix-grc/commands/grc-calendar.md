---
description: Show overdue and upcoming compliance deadlines across every module
argument-hint: "[days ahead, default 90]"
---

Show the compliance calendar for the next **$ARGUMENTS** days (default 90).

Call `grc_calendar` with `days`. Present three groups (overdue, next 30 days, and later) with the date, type, item and owner. For each overdue item, suggest the next step: an owner chase, a new due date with `grc_<module>_update`, or a risk acceptance. Close with the three items that most need attention this week.
