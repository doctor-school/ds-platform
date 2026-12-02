---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
---

024 EARS-19 (#4482): an entry test that does not count toward the lesson is blind, as the app's pre-test. `LearningAttemptResult` gains `blind: boolean`; on `POST /v1/me/learning/attempts/{attemptId}/submit` of such a test it is `true` and `questions` is empty, so no per-question verdict, answer, correct answer, explanation or corrective step leaves the server. Score, threshold, pass, attempts left, the pause and the changes stay as before, and the stored `attempt-submitted` fact keeps its answers and score. Counting entry tests and exit tests return `blind: false` and every question as before.

The path's test kicker facts gain `counts` (the same rule as the step read), so the kicker of an entry test that does not count names no pass mark («10 вопросов»). On the doctor step screen such an entry test's intro reads «Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.», and its result (also after a reload) is an info alert «Ответы приняты» / «Входной тест: N %.» with «Урок открыт — дальше по шагам, начиная с …» and the way to the next step — no verdict, no per-question answers, no corrective offer.
