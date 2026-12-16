---
"@ds/api": minor
---

033 EARS-11 (#4847): the team notice of a new application of any kind is one message in the team's Mattermost channel «DS Лиды» — the kind, the Moscow submission time and the admin link, no personal data — instead of an email to every `platform_admin` account, which is retired. The api posts through the optional `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`: one attempt, 5 seconds, the outcome on the row (`sent`, `failed`, or `skipped` while the variable is unset). The intake's answer and the «Заявка получена» letter do not change.
