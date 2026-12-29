---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/db": minor
"@ds/learning": minor
"@ds/design-system": minor
"@ds/doctor": minor
"@ds/admin": minor
"@ds/showcase": patch
---

023 EARS-18 / EARS-19 / EARS-20 (#4021): graduate reviews. A doctor who has done a course of a school rates and reviews it in a form open on the school page, sees the review's state and may change it; staff publish or reject it in «Обучение → Отзывы выпускников», and may take a published one down; everyone reads the published reviews with the average, the author's specialty and city, never the name. New endpoints: `GET /v1/learning/schools/{slug}/reviews`, `GET /v1/me/learning/schools/{id}/reviews`, `PUT /v1/me/learning/courses/{id}/review`, `GET /v1/admin/learning/reviews`, `POST …/reviews/{id}/publish|reject`. New table `learning_reviews` (migration 0118).

`@ds/design-system`: `StarRating` takes `invalid` and `describedBy`; `StarScore` shows a given rating; `Badge` has the `danger` variant; the body of `Alert` fills its width; `Textarea` over its limit reads invalid whatever the caller passes, and `countedText` names the text its budget counts.
