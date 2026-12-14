---
"@ds/api": minor
"@ds/schemas": minor
"@ds/db": patch
"@ds/learning": patch
"@ds/admin": patch
---

012 EARS-13 (#4749): the preview of retiring a published direction lists its published learning schools (the new `school` row kind), and every school that references the direction is in the fingerprint, so a school added or changed after the preview makes the confirmation 412 `LIFECYCLE_IMPACT_STALE`. Creating a school claims its direction and refuses a retired one with a `directionId` field error, which «Новая школа» shows at the field. The retire dialog's texts name the schools.

030 EARS-17 (#4751): the «Публикация» tab of a published project without results says that the project is not on the site and why.
