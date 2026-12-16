---
"@ds/api": minor
"@ds/api-client": minor
"@ds/db": minor
"@ds/learning": minor
"@ds/schemas": minor
---

024 EARS-56/57/58/61/62 (#4839): a lesson can refer to existing events of any kind and format. Staff add, reorder and remove them through `POST /v1/admin/learning/lessons/:id/events`, `PUT …/lessons/:id/event-order` and `DELETE …/lesson-events/:id`, under the lesson's version, on a draft and on a published lesson alike; every refusal is a field error that names its reason, and `participation: "required"` is refused until #4880. The admin lesson read lists the events with the reason doctors do not see one. The course path and the lesson read carry `events` beside `steps`, each with the card of the doctor events feed; steps, counts, durations and statuses are unchanged. Migration 0100 adds the table `learning_lesson_events` and the enum `learning_event_participation`.
