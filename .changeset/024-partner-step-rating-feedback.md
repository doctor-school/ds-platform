---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/design-system": minor
"@ds/doctor": minor
"@ds/showcase": patch
"@ds/admin": minor
---

024 EARS-2 / EARS-16 / EARS-23 / EARS-28 (#4013): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.
