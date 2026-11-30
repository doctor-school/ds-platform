---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
---

024 EARS-32 / EARS-33 / EARS-4 / EARS-19 (#4272): test question formats. A test question takes a `format` — `choice` (the default), `multi`, `statement`, `order`, `match` or `image-choice` — each validated by its own bounds, with an optional `context` and the per-question explanation. `PUT /v1/admin/learning/questions/{id}/media` uploads an image-choice question's image with its alt text, and publishing refuses an image-choice question without both. An attempt serves opaque per-attempt ids (order items and match rights shuffled, never the correct order) recorded in `learning_attempts.presented`; a submit resolves every id through it, grades per format and refuses a malformed answer with `422 LEARNING_ANSWER_INVALID` before storing anything. The result lists, per question, the doctor's answer, the correct answer and the explanation. An attempt started before this release is graded the old way. Migration 0080 adds the question columns, `learning_question_items`, `learning_question_pairs` and `learning_attempts.presented`.
