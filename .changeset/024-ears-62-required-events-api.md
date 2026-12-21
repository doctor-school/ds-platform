---
"@ds/admin": patch
"@ds/api": minor
"@ds/api-client": minor
"@ds/db": minor
"@ds/learning": minor
"@ds/schemas": minor
---

024 EARS-62…EARS-65 (#4880): an event of a lesson can be required, and a course that has required events is done only when the doctor took part in each, in its replacement or in its substitute; lessons, steps and their unlocks do not depend on it. Staff set the participation and a substitute with `PATCH /v1/admin/learning/lesson-events/:id` (or on add), see how many doctors a change affects with `POST …/lessons/:id/events/preview` and choose whether earned completions stay, and record participation by the account's email with `POST …/lesson-events/:id/marks`. On a course that was ever published a change of requirements needs `learning_rules_editor`. The admin lesson read names the required events that need action and why. The course path and the lesson read carry `attendance`, `awaitingReplacement` and `hasSubstitute` on a required event, and the path carries `requiredEventsLeft` when only required events are left. A course completed earlier stays completed unless the staff member chose otherwise, also when the doctor finishes it while the change is being saved. Publishing or unpublishing a lesson with a required event recomputes the doctors of the course. A change, a publish, an attendance mark or the end of an event that waits too long for another change answers `503 RESOURCE_BUSY` instead of a 500, and the admin says to repeat it. Migration `0102_4880_required_events` adds `learning_lesson_events.substitute_for_id`, the subject of a rule change and an index on the replacement marks of `audit_ledger`.
