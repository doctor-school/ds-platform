---
"@ds/learning": minor
"@ds/admin": patch
"@ds/db": patch
---

024 EARS-34 / EARS-19 / EARS-4 (#4272): the doctor storefront renders every test question format — one answer, several answers, true/false, order («выше» / «ниже» per item, keyboard-reachable), match (tap a left item, then a right one; a visible pair number on both sides, unpair before submit) and image choice — and submits each format's answer shape. The test result lists every question in its own form under «Ответы по вопросам»: right or wrong, the doctor's answer, the correct answer, the explanation and, when set, the corrective step. The temporary publish refusal for non-`choice` formats is removed; the admin's format refusal line now reads «Выберите формат вопроса». The golden seed publishes the order/match format lesson.
