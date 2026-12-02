---
"@ds/learning": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/admin": minor
---

024 EARS-28 / EARS-19 (#4014): staff set a question's corrective step in the admin test editor. Each question has «Разбор при ошибке» listing the course's steps by module › lesson, with «Без разбора» as the empty choice; the pick is saved and read back on edit. The API accepts `correctiveStepId` on every question format only for a live step of the same course other than the test itself, otherwise it refuses with a field error on `payload.questions.<i>.correctiveStepId` and nothing changes; the admin lesson read carries `courseSteps` for the picker. A doctor who answers that question wrong sees «Разбор по этой ошибке» with «Посмотреть разбор» leading to the step.
