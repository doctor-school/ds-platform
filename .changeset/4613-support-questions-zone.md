---
"@ds/api": patch
---

#4613: `old-platform:requests` no longer refuses the export of `support_questions` when a few senders had a wrong device clock. The zone of that export is the offset at least 95% of 20 or more dated rows give; every date is still read from `Creation Date` and `Modified Date`, and the report counts the other rows in `questionsWithOtherOffset`. The people and speakers imports stay strict.
