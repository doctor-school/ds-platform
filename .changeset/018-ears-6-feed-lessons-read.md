---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
---

018 EARS-6 (#1501): `GET /v1/storefront/feed/{specialty}/lessons` answers `FeedLessons` — `{ lessonOfTheDay }`, one lesson per Moscow calendar day, the same for every reader of the specialty, or null when none qualifies. The candidates are the lessons of the published courses of the specialty's own directions that a doctor with no progress can start (not locked, not hidden, at least one step), in read order; the day's number picks one, with no storage and no job (`LearningDoctorService.lessonOfTheDay`, a fixed number of queries). The payload is the lesson's public metadata: title, length, course, school, the day it is chosen for and `href` to its first step (`doctorStepPath`); `state` is `gate` for a guest, `started` / `done` / null for a signed-in doctor. Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads. The block is not in `SpecialtyFeed.blocks` yet: its doctor render connects it. The spec drops the mobile-application line until the application exists and the all-lessons link for good.
