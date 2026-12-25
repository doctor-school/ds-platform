---
"@ds/admin": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/db": minor
"@ds/doctor": minor
"@ds/learning": minor
"@ds/schemas": minor
---

024 EARS-20 (#4014): the test-out of a lesson. A doctor who knows the material passes a later lesson by its own test: where only the order holds the lesson, the course path of the doctor storefront offers «Перейти сюда — сдать тест по пропущенному», and «Начать досрочную сдачу» opens the test on its own screen `/courses/{courseSlug}/test-outs/{lessonId}`. A pass credits the lesson and every skipped step before it, and the path goes on from the next lesson; a fail changes nothing on the path and names when the next attempt opens. A guest gets the registration gate with this address as the return target.

Staff keep the test on the lesson's composition screen; it is no step and changes no step count, duration or completion rule. It is offered only where the rules allow it (`testOut.allowed`), with the pause of `testOut.pauseMin` after a fail. In the API: `PUT` / `DELETE /v1/admin/learning/lessons/{id}/test-out` under the lesson's version, `GET /v1/me/learning/test-outs/{lessonId}`, `POST …/attempts` and `POST …/attempts/{attemptId}/submit`; the path marks such a lesson `test-out-reachable` and carries `testOut` and `testedOut`. Migration `0115_4014_test_out_tests` lets a test belong to a lesson instead of a step.
