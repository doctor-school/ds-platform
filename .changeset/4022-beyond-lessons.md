---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/db": minor
"@ds/learning": minor
"@ds/events-storefront": minor
"@ds/doctor": minor
"@ds/admin": minor
---

023 EARS-15 / EARS-16 / EARS-17 (#4022): the school page goes on beyond lessons. «Вебинары-разборы» shows the club events of the school's modules through the events feed block, whatever the doctor's specialty; a school without clubs shows no event of the general feed. «Наставничество и стажировка» shows the school's offers and lets a doctor who meets `school.mentoringEligibility` (`course-done` by default, `any-doctor`) send one request, confirmed on the page; «Сообщество школы» links to its community. The school editor sets who may ask and lists the requests with the doctor's current name and email. New endpoints: `POST /v1/me/learning/schools/{id}/mentoring-requests`, `GET /v1/admin/learning/schools/{id}/mentoring-requests`; `GET /v1/storefront/doctor/events` takes `clubs`; the school read adds `mentoring` and `clubEventIds`. New table `learning_mentoring_requests` (migration 0120).

`@ds/events-storefront`: `EventsFeed` and its block retry take `clubs`.

A rule change that touches only `school.mentoringEligibility` or `module.reward` is always saved as «keep» and its dialog asks nothing: neither decides completion, so it can no longer take a completed course away.
