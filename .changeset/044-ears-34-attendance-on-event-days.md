---
"@ds/api": minor
"@ds/admin": minor
"@ds/schemas": patch
---

044 EARS-34 (#4921): attendance is marked on the days of the event whose registrants list is open. The configured congress keeps the days of `CONGRESS_SIGNUP_EVENT_DAYS`; any other event has its own Moscow calendar days, from its start to its last instant, and does not read the congress configuration. The list, the presence filter, the participant card and the mark use the same days; a day the event does not have is refused with 422 `CONGRESS_DAY_UNKNOWN`.
