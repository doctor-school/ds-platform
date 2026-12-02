---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
---

024 EARS-19 (#4482): an entry test that does not count toward the lesson is blind, as the app's pre-test. `LearningAttemptResult` gains `blind: boolean`; on `POST /v1/me/learning/attempts/{attemptId}/submit` of such a test it is `true` and `questions` is empty, so no per-question verdict, answer, correct answer, explanation or corrective step leaves the server. Score, threshold, pass, attempts left, the pause and the changes stay as before, and the stored `attempt-submitted` fact keeps its answers and score. Counting entry tests and exit tests return `blind: false` and every question as before.
