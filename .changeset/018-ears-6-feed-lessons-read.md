---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/doctor": minor
"@ds/auth-flow": minor
---

018 EARS-6 (#1501): `GET /v1/storefront/feed/{specialty}/lessons` answers `FeedLessons` — `{ lessonOfTheDay }`, one lesson per Moscow calendar day, the same for every reader of the specialty, or null when none qualifies. The candidates are the lessons of the published courses of the specialty's own directions that a doctor with no progress can start (not locked, not hidden, at least one step), in read order; the day's number picks one, with no storage and no job (`LearningDoctorService.lessonOfTheDay`, a fixed number of queries). The payload is the lesson's public metadata: title, length, course, school, the day it is chosen for and `href` to its first step (`doctorStepPath`); `state` is `gate` for a guest, `started` / `done` / null for a signed-in doctor. Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads. `lessons` joins `SpecialtyFeed.blocks` between the schools and «Зачем это мне», and the doctor sees the «Уроки» block in the specialty feed: the lesson of the day as one featured content card with its school, course and length, leading to the lesson's first step; a started lesson says «Продолжить →», a done one carries its mark, a guest's card says «нужна регистрация» and leads to registration and back to the feed. Without a lesson the block says so; it has its own skeleton and its own «Повторить» on a failed read. The spec drops the mobile-application line until the application exists and the all-lessons link for good.

018 EARS-11: the doctor storefront's auth flow admits a specialty feed (`/feed/<code>`, `routes.feed`) as a return target, so a guest who registers or signs in from the lesson card lands back on that specialty's feed. The Academy declares no feed and is unchanged.
