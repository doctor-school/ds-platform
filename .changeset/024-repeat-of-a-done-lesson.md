---
"@ds/learning": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/doctor": patch
---

024 EARS-21 (#4015): the rule «repeat allowed» now takes effect. While it is off, a done step of a done lesson is offered as «Открыть» instead of «Повторить», its test has no start or retake, a new fact is answered `not-recorded` and stored nowhere, and an attempt is refused with `409 LEARNING_ATTEMPT_UNAVAILABLE`. A step that is not done, or that the rule of an unfinished item still reads, takes facts and attempts as before. Path, lesson, step and attempt-result reads carry `repeatAllowed`. With the rule on, which is the default, no screen changes.
