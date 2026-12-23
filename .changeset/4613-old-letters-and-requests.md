---
"@ds/api": minor
---

#4613: two operator commands of the old-platform migration. `old-platform:messages` writes the old mail history (`sendmail`, `maillog`, `sendler_log`) into `message_log`; `old-platform:requests` writes the old support requests (`feedback_form_ds`, `support_questions`) into the application queue as the kind `support`. Both send nothing, take `--dry-run` and `--raw-prefix`, print one JSON report of counts and write nothing on a second run. In production run the second one only when the release to roll back to already contains #4972.
