# `learning` — 024 learning path host

Spec: `apps/docs/content/specs/features/024-learning-module-path/` (design §1–§7, §9–§11). The model and services live in `@ds/learning` (`packages/learning/README.md`); this module is the Nest host that wires them to the API. Tables: `packages/db/src/schema/learning.ts` + migration `apps/api/drizzle/0065_learning_path.sql` (a lesson's events: `0100_4839_lesson_events.sql`, `0102_4880_required_events.sql`; the steps of an unpublished lesson as the doctors saw them: `0106_4960_lesson_seen_steps.sql`). Contracts: `packages/schemas/src/learning/`.

## Files

- `learning.module.ts` — `LearningModule`: builds `LearningServerDeps` (Drizzle database, the audit-attributed transaction via `withRequestAuditContext`, the 025 `PointsEngine.record(tx, fact)` port, the 012 media signer, the doctor event cards of `DoctorEventsModule`, the in-process event bus) and provides `LearningAdminService` / `LearningDoctorService`; registers the `learning_steps.media_ref` and `learning_questions.media_ref` (the 024 `image-choice` question image) media slots.
- `learning-attendance.module.ts` — `LearningAttendanceModule`: the producer of the attendance facts (024 EARS-3, EARS-63) and the process's one `LearningEventBus`. It imports only `PointsModule`, so `RoomModule` and `RegistrationModule` can write through it while `LearningModule` depends on both.
- `learning.public.controller.ts` — public reads: `GET /v1/learning/courses/:courseSlug/path`, `GET /v1/learning/lessons/:lessonId`.
- `learning.me.controller.ts` — the doctor's routes (`doctor_guest` | `platform_admin`): `GET /v1/me/learning/steps/:stepId`, `POST /v1/me/learning/facts`, `POST /v1/me/learning/tests/:testId/attempts` (201), `POST /v1/me/learning/attempts/:attemptId/submit`, and the test-out (024 EARS-20): `GET /v1/me/learning/test-outs/:lessonId`, `POST …/test-outs/:lessonId/attempts` (201), `POST …/test-outs/:lessonId/attempts/:attemptId/submit`.
- `learning.admin.controller.ts` — `/v1/admin/learning/*` (`platform_admin`), the 012 command envelope (`Idempotency-Key` on every write, `If-Match` on versioned writes, replay returns the stored response): schools, courses (publish / unpublish), modules, lessons (publish / unpublish, step order, `PUT` / `DELETE …/lessons/:id/test-out` — the test-out test), events of a lesson (`POST …/lessons/:id/events`, `PUT …/lessons/:id/event-order`, `PATCH` / `DELETE …/lesson-events/:id`, `POST …/lessons/:id/events/preview`, `POST …/lesson-events/:id/marks`), steps (`PUT …/source` for `video` — the 006 provider + embed ref; `PUT …/media` multipart for `download`), questions (`PUT /v1/admin/learning/questions/:id/media` multipart — the `image-choice` image and its alt text), presets, rules per scope and apply-preset.
- `learning.errors.ts` — the learning problem filter: `LearningServerError` codes → RFC 7807 bodies (`PUBLISH_REQUIREMENTS_NOT_MET` 409, `EVENT_ID_RESERVED` 422, `LEARNING_ATTEMPT_UNAVAILABLE` 409 with `nextAt`, …).
- `learning.person.ts` — resolves the signed-in doctor's `users.id` from the session.

## Tests

API e2e under `apps/api/test/learning/` (`learning-doctor`, `learning-admin`, `learning-audit`, `learning-lesson-events`, `learning-event-attendance`, `learning-required-events`), built on `harness.ts` — every course is built through the admin API.
