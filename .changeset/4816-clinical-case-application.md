---
"@ds/api": minor
"@ds/schemas": minor
"@ds/db": minor
"@ds/api-client": minor
"@ds/legal-content": minor
---

033 EARS-26…EARS-30 (#4816): `POST /v1/public/applications/clinical-case`, the one-step form of the expert landing. One submission creates the Doctor.School account, or finds the one the email has, files a `clinical_case` application in the queue and answers with a sign-in hand-off. The admin «Заявки» gains the kind «Клинический случай». Expand migration 0099 widens two checks; the consent document `consent-author-application` has a new edition of 2026-12-15 that names the clinical case and the contacts typed in the form.
