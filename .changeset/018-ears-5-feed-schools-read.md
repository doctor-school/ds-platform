---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/learning": minor
"@ds/doctor": minor
"@ds/design-system": minor
---

018 EARS-5 (#1500): `GET /v1/storefront/feed/{specialty}/schools` answers `FeedSchools` — the open schools of the specialty's own directions (`kind: "school"`, 023's course and lesson counts) each followed by its published courses (`kind: "course"`, `lessonCount` = its published lessons, 023 D13, the signed-in doctor's 023 course `state`, null for a guest), and the published schools with no published course in `preparing` («Готовится», with the school's own `soonNote`). Public, `private, no-store`; an unknown specialty is the feed's 404 as on the sibling reads; no project, project id or price is a field. A course carries `partner`, the 023 EARS-22 public partner name its 024 partner mark shows, plus `document` and `nextLessonNumber`, the 023 school-read card fields, so the one course card of `@ds/learning/ui` (`courseCard`, shared with the 023 school screen) draws a course alike on the feed and on its school screen. The design-system `FeedCard` content variant gains `featured`, the canvas large size of a block's lead card. `LearningDoctorService.schoolsOfDirections` reads every school of the feed in one batch (a fixed number of queries) over the same course-read core and school status as the 023 school read, so publication, the `open`/`soon` rule and per-doctor states stay 023's. `schools` joins `SpecialtyFeed.blocks` between events and «Зачем это мне», and the doctor sees the «Школы и курсы» block in the specialty feed: open schools and their courses as content cards (the first school featured; 023 copy, «N уроков», the course document, the partner mark of a partner course), a preparing school as «Готовится» with its note, an empty block saying so in a dashed frame with «Смежные области ↓» and «Общие события платформы →» (`/events?specialty=all`), a skeleton while it loads and its own «Повторить» on a failed read.
