---
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
---

024 EARS-4 / EARS-6 / EARS-8 / EARS-18 (#4014): the entry test. A lesson test step takes `kind: "entry"` besides `"exit"` on the admin write and reads it back; a lesson holds at most one entry test (a second is refused on `payload.kind`, nothing written). WHILE the resolved `test.entryRequired` is on, the lesson's other steps are `locked` with the new reason `{ kind: "entry-test", stepId }` («Шаг откроется после входного теста») until the doctor submits the entry test, whatever its score; WHILE `test.entryCounts` is also on, the entry test counts toward the lesson's completion only once passed. Publish refuses `entryTest` only when the rules require an entry test and the lesson has none.

The doctor's test step read adds `counts` (does the score count toward the lesson), `attempts` and `pauseMin`; the path/lesson step's test facts add `kind`. Editors pick a lesson test's kind on the composition screen («Итоговый тест» by default / «Входной тест»), and an edited test reads its stored kind back. On the doctor storefront the strip names the entry test and notes the steps it holds, a held step opened directly shows the reason and «К входному тесту», and the entry test has its own intro (with the counts alert WHILE it counts) and result (passed / failed, the lesson open, the way to the next step) per `design-source/doctor-lesson.dc.html`.
