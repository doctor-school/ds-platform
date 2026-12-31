---
title: "023 — The school and the course (Design)"
description: "Design for feature 023 over the 024 `packages/learning` model: the school and course descriptive columns, the module reward setting, the review, mentoring-request and school-interest tables, the school read and screen, the course header, the module-done cascade to 025 and 038, the review lifecycle, the admin structure editor, the API and the delivery slices."
slug: 023-school-and-course-design
status: Draft
lang: en
---

> Requirements: [`023-requirements-en.md`](./023-requirements-en.md) · Scenarios: [`023-scenarios.feature`](./023-scenarios.feature) · PRD: [`023-product.md`](./023-product.md) · Model: [`024-design.md`](../024-learning-module-path/024-design.md)

# 023 — Design

## 1. Package and host boundary (ADR-0013 §A1)

023 adds no package: everything lands in `packages/learning` (`@ds/learning`, 024 design §1) next to the 024 model.

| Subpath    | 023 adds                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`        | The `module.reward` setting key and its platform seed (EARS-2); the school-status and course-state derivations over the 024 evaluator (EARS-3); RU copy of the school screen.                                                                                                                                                                                                                                         |
| `./server` | The school read, the review, mentoring and school-interest services, the school-opened notice sender (EARS-7), the module/course-done listener that requests 038 documents (EARS-14), the admin school / course / module editor endpoints.                                                                                                                                                                            |
| `./client` | `/v1/learning/schools/*`, `/v1/me/learning/courses/{courseId}/review`, `/v1/me/learning/schools/{schoolId}/reviews`, `/v1/me/learning/mentoring-requests`, `/v1/me/learning/schools/{schoolId}/interest`.                                                                                                                                                                                                             |
| `./ui`     | `SchoolScreen` per `design-source/doctor-school.dc.html` (course cards as the 018 content card `FeedCard` (`packages/design-system/src/blocks/feed-card.tsx`; the canvas's `unit-content-card`), the events section as a mount of `@ds/events-storefront/feed` with a cap of 4 and the school's club-event filter (EARS-15)), `CourseHeader` over 024 `CoursePath`; the single-module mode of `CoursePath` (EARS-12). |
| `./admin`  | `SchoolEditor`, `CourseStructureEditor`, `ReviewModeration` — `@ds/design-system` primitives and the 012 list/form compositions; module reward and club in completion edit through 024 `RulesEditor` fields.                                                                                                                                                                                                          |

`apps/doctor` adds `app/schools/[schoolSlug]/page.tsx` and host-config fields; the course route is 024's. `apps/admin` adds route files under `app/learning/schools/`. `apps/portal` adds nothing (EARS-24).

## 2. Data model

```mermaid
erDiagram
  learning_schools ||--o{ learning_courses : "024, school_id NOT NULL"
  learning_courses ||--o{ learning_modules : "024"
  learning_modules }o--o| events : "club_event_id (020)"
  learning_courses }o--o| organisations : "partner_organisation_id (032)"
  learning_courses ||--o{ learning_reviews : ""
  learning_schools ||--o{ learning_mentoring_requests : ""
  learning_schools ||--o{ learning_school_interests : ""
  learning_document_requests }o--|| learning_courses : "course or module"
```

- **Columns over 024 rows** (`doctor`): `learning_schools` + `description`, `facts jsonb` (≤4 `{label, text}`), `soon_note NULL`, `community_url NULL`, `mentoring_offer NULL`, `internship_offer NULL`; `learning_courses` + `description`, `academic_hours`, `document_kind: certificate | certificate-nmo | none` (default `certificate`), `document_prerequisites`, `partner_organisation_id NULL`, `position`; `learning_modules` + `club_event_id NULL`. The 024 rows, keys and `school_id` NOT NULL are unchanged.
- **Reviews** (`doctor`; `state` `admin-only` until published): `learning_reviews (id, person_id, course_id, stars 1..5, text, state: pending | published | rejected, submitted_at, moderated_by_sub NULL, moderated_at NULL, version; U (person_id, course_id))`. A resubmission updates the row back to `pending` under a new `version` (reviews are not facts; 010 audits staff moderation); the same review sent again while it waits changes nothing.
- **Mentoring requests** (`doctor`): `learning_mentoring_requests (id, person_id, school_id, requested_at, state: open | closed; U (person_id, school_id) WHERE state = open)`. The row links the doctor and copies nothing of the account; `closed` has no writer until the process after a request is specified.
- **School interests** (`doctor`): `learning_school_interests (person_id, school_id, state: active | withdrawn, registered_at, withdrawn_at NULL, notified_at NULL; PK (person_id, school_id))` — a register is an upsert to `active` (idempotent), a withdraw sets `withdrawn`; it never touches `person_specialties` or any 017 / 018 row (017's `PUT /v1/me/specialty` replaces the single primary specialty and is not used). The staff count is `count(*) WHERE state = active`.
- **Document requests** (`doctor`): `learning_document_requests (request_id U, person_id, item_kind: module | course, item_id, requested_at)` — the outbox to 038, `request_id = learning:<kind>-document:<personId>:<itemId>`.
- **Erasure**: reviews, requests, school interests and document requests follow the platform's personal-data erasure procedure with the 024 facts.

## 3. Settings (over 024 design §3)

| Key                                                           | Platform seed | Levels           | Read by                                     |
| ------------------------------------------------------------- | ------------- | ---------------- | ------------------------------------------- |
| `module.reward`                                               | `points`      | course, module   | the module-done listener (EARS-14)          |
| `school.mentoringEligibility` (`course-done` \| `any-doctor`) | `course-done` | platform, school | the mentoring section and request (EARS-16) |

`course.clubInCompletion` (seed `false`) is a 024 key (024 EARS-6, EARS-8); 023's editor writes it. Both go through 024 `SetRuleLayer`, so on a published course they need `learning_rules_editor` and the change dialog (024 EARS-30, EARS-31). The two keys of the table decide no completion, so a change of them alone is always saved as «keep» and the dialog asks nothing about earned completions (`packages/learning/src/rules/changed.ts`).

## 4. School read and screen (EARS-3…EARS-13)

```mermaid
sequenceDiagram
  participant B as apps/doctor /schools/{slug}
  participant S as SchoolReadService
  participant V as Evaluator (024)
  participant D as 037 verification
  B->>S: GET /v1/learning/schools/{slug}
  S->>S: published school + published courses (position order)
  alt signed-in doctor
    S->>V: course status per course (024 EARS-11)
    S->>D: documents verification status
  end
  S-->>B: school, status open|soon, counts, cards[state], verification
  B->>B: SchoolScreen: header · о школе · band? · courses (≤6 cards | «Вы учитесь» + rows) · events · document · mentoring · reviews · community
```

- **Course state** on a card: `done` = 024 `CourseCompleted` status; `started` = any done or current step that is not the first; else `not-started`. A started course also carries `nextLessonNumber` — the course-wide ordinal of the lesson holding the doctor's `current` step (024 EARS-11), for the card's «Продолжить — урок N →»; null otherwise. No percent is stored or sent.
- **One batched read**: the school read loads every published course's tree, the rule layers of all their items and the doctor's facts once per request, then evaluates each course in memory — no per-course loads.
- **Over six courses**: the read returns all published cards (bounded by the school); search and «Показать ещё 10» are client-side over that list, built from `@ds/design-system` primitives — no URL edit (unlike `EventList`'s show-more, which pages a server read). **[Amended 2026-12-15 ([#4810](https://github.com/doctor-school/ds-platform/issues/4810)) — the rows are read, searched and paged on the server through the list module; see 023 requirements «Amendment — 2026-12-15».]**
- **Course header** (`CourseHeader`) reads the existing 024 path read `GET /v1/learning/courses/{courseSlug}/path`, whose `course` carries the EARS-1 columns (description, academic hours, lesson count, document, partner) and the rules summary from the 024 sentence builder for the course scope; for a course with one lesson the builder reads the opening off its steps (one sentence true of all of them, else none); for `document_kind: none` it leaves the certificate sentence out and the read answers `document: null` in place of the document node; the preset's name is stripped by design — the builder takes resolved values, not the `preset` field of the resolver.
- **Events section** (EARS-15): the school read returns `clubEventIds`, the club events of its published modules, each once and at most 200, the latest by start. `SchoolEvents` mounts `EventsFeed` of `@ds/events-storefront/feed` with `limit: 4` and those ids as `clubs`; the block sends them to `GET /v1/storefront/doctor/events?clubs=<id,id>` in both tenses it reads (scheduled, else ended) and binds them to its «Повторить». The feed read lists only the named events, in place of the specialty targeting and under every other condition of its one predicate. `clubs=` with no value is an empty list and lists nothing; only a missing parameter is no filter. The parameter belongs to the read alone: the events page's URL does not carry it. Cards, «Все события», empty, error and «Повторить» are the block's own; 023 adds the heading.
- **Mentoring** (EARS-16): the school read returns `mentoring` WHILE the school has an offer: the resolved `eligibility`, whether the signed-in doctor meets it (null for a guest) and the open request. «A course done» is the check of the graduate reviews (`doneCourses`). Two parallel sends meet on the partial unique index, and the second answers the first one's row.
- **Single module** (EARS-12): `CoursePath` receives `modules.length === 1` and renders lesson segments without module headers; the outline lists lessons.

## 5. Module and course done → 025 and 038 (EARS-14)

```mermaid
sequenceDiagram
  participant P as StatusProjector (024)
  participant R as Resolver (024)
  participant E as PointsEngine (025)
  participant L as DocumentRequestListener
  participant O as 038 issuance
  P->>R: resolve module.reward(module)
  alt reward includes points
    P->>E: record(tx, module.completed {mode})
  end
  P-->>L: ModuleCompleted (after commit)
  opt reward includes document
    L->>L: insert learning_document_requests (request_id U)
    L->>O: request module document
  end
  P-->>L: CourseCompleted (after commit)
  L->>L: insert request (course) ; L->>O: request course certificate
```

The reward check sits inside 024's projector transaction (024 EARS-12), so 025 hears `module.completed` only under points; the 038 request is an outbox row, so a replay is a duplicate on `request_id`. 038 owns the issuance of the course certificate and the module document as well as the НМО registry (functional map §B 038; ADR-0016 §7); until 038's contract exists, this slice is `blocked_by` #1798 — no stand-in issuance.

## 6. School interest and the school-opened notice (EARS-7)

```mermaid
sequenceDiagram
  participant B as SchoolScreen
  participant I as SchoolInterestService
  participant A as Admin publish course
  participant N as SchoolOpenedNoticeSender
  participant M as Mailer (product notice)
  B->>I: PUT /v1/me/learning/schools/{id}/interest
  I->>I: upsert (person, school) state = active
  I-->>B: 200 «Вы в списке»
  A->>A: PublishCourse — no other course of the school is published (soon → open)
  A->>I: claim active interests with notified_at NULL: set notified_at (same transaction)
  A-->>N: claimed notices (after commit, not awaited)
  loop each claimed interest
    N->>M: send school-opened notice (notice-emails.ts)
  end
```

The claim runs inside the publish transaction, only when the publication turns the school from `soon` to `open` (no other course of the school is published), and sets `notified_at` on every active interest that has none; the claimed doctors are sent the letter after the commit, through the `LearningNoticePort` that the api host implements over the product-notice class of the `Mailer` port (no code, no credential). A replay, a second course publication while the school is open, or a withdrawn interest sends nothing; a school that went back to `soon` and opens again notifies only doctors never notified before. The port is called without being awaited: the host dispatches the letters off the publish response path (like the congress receipt), so a slow relay never holds the response and no address-lookup or relay failure turns a committed publication into a failed one. A rejected letter is logged by person id, a failed lookup with the count of letters it left unsent; neither is retried — the claim already stands, so a doctor never gets the letter twice, and a claimed letter that failed is not sent later (no send-status column; recorded in `DEBT.md`). An open school takes no new interest: the capture is a `soon` state, so a register on a school with a published course is refused `409 INVALID_TRANSITION`.

A guest's capture rides the 021 registration return target: the school screen with the closed marker `?capture=interest`, which the same-origin return guard (`parseSameOriginReturnTarget`, `@ds/schemas`) keeps as an allowlisted query — any other value, a repeat or a foreign parameter still drops the whole query, and a foreign origin is refused. On return the screen completes the capture with the same `PUT` and drops the marker from the address, so a reload never registers again. The letter's copy and look, and the capture's copy, are the owner's Stage A pick in slice 3.

## 7. Review lifecycle (EARS-18…EARS-20)

```mermaid
stateDiagram-v2
  [*] --> pending: graduate submits
  pending --> published: staff publish (010 audit)
  pending --> rejected: staff reject (010 audit)
  published --> rejected: staff take down (010 audit)
  published --> pending: author resubmits
  rejected --> pending: author resubmits
```

Only `published` rows reach a public read, which carries no name, person id or state; the author line is the profile's primary specialty and the city of its settlement, what there is of the two, «врач» without both. The average is over published reviews, one decimal. The form stands over the reviews for every graduate, with reviews and without (EARS-20); the doctor's own reviews with their states are a separate signed-in read, whose failure leaves the published ones on the page and whose `401` reads as a guest. With several done courses the form offers those without a review, and «Отзыв о другом курсе» opens the next.

A publish or a reject carries `If-Match` with the version staff read: a review its author changed meanwhile is `412 PRECONDITION_FAILED`, one already decided is `409 INVALID_TRANSITION`. A published review takes one more decision, a reject that takes it down; a rejected one takes none until its author sends it again. The admin list opens on `pending`, the longest wait first, and by its state filter shows `published`, the latest decision first. A changed published review leaves the page until it is published again.

## 8. API

| Method and path                                                                                                                                                                                           | Who                         | Clause         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------- |
| `GET /v1/learning/schools/{schoolSlug}`                                                                                                                                                                   | anyone (states per session) | EARS-3         |
| `GET /v1/storefront/doctor/events?clubs=` (the 019 feed read with the club filter)                                                                                                                        | anyone                      | EARS-15        |
| `GET /v1/learning/schools/{schoolSlug}/reviews?cursor=`                                                                                                                                                   | anyone                      | EARS-20        |
| `GET /v1/me/learning/schools/{schoolId}/reviews` (the done courses with the own reviews)                                                                                                                  | doctor, graduate            | EARS-18        |
| `PUT /v1/me/learning/courses/{courseId}/review`                                                                                                                                                           | doctor, graduate            | EARS-18        |
| `POST /v1/me/learning/schools/{schoolId}/mentoring-requests`                                                                                                                                              | doctor, graduate            | EARS-16        |
| `PUT /v1/me/learning/schools/{schoolId}/interest` · `DELETE …/interest` (withdraw)                                                                                                                        | doctor                      | EARS-7         |
| `PATCH /v1/admin/learning/schools/{id}` · `…/publish` · `…/unpublish` (create is 024's)                                                                                                                   | staff (047 content editing) | EARS-26, 28    |
| `PATCH /v1/admin/learning/courses/{id}` · `…/publish` · `PUT /v1/admin/learning/schools/{id}/course-order` · `PUT /v1/admin/learning/courses/{id}/module-order` · `PATCH /v1/admin/learning/modules/{id}` | staff                       | EARS-27, 28    |
| `GET /v1/admin/learning/reviews?state=` · `POST …/{id}/publish` · `POST …/{id}/reject`                                                                                                                    | staff                       | EARS-19        |
| `GET /v1/admin/learning/schools/{id}/mentoring-requests?page=` · the interest count on `GET /v1/admin/learning/schools/{id}`                                                                              | staff                       | EARS-7, 16, 26 |

The course header (EARS-11, EARS-13) adds no route: its fields ride the existing 024 path read `GET /v1/learning/courses/{courseSlug}/path` (anyone), whose `course` carries the EARS-1 columns and the rules summary.

Problems are RFC 7807: `REVIEW_NOT_GRADUATE` (403), `MENTORING_NOT_ELIGIBLE` (403), `PUBLISH_REQUIREMENTS_NOT_MET` (409), `PRECONDITION_FAILED` (412). Rule settings (`module.reward`, `school.mentoringEligibility`, `course.clubInCompletion`, `course.moduleSize`) use 024's `/v1/admin/learning/rules/*`.

## 9. UI mapping

- **School screen** — `design-source/doctor-school.dc.html` (Stage A «Го» 2026-11-12): poster header, loading, «О школе» with the verification band, courses (volumes 3 / 22 / 62: cards; «Вы учитесь» + rows + search + «Показать ещё 10»), «Школа готовится», the guest gate, events, document block (default / certificate available / waiting for verification), mentoring, reviews (the graduate's form and own review over ok / empty; error), community. The mentoring confirmation takes the pattern of «Вы в списке» (EARS-7); the community title is built from the school's title in the canvas form.
- **Course header** — over the 024 `CoursePath` of `design-source/doctor-course.dc.html` v16.
- **School-opened letter** (EARS-7) — no canvas yet: its copy and look go to the owner's Stage A in slice 3 (AGENTS.md §6, emails).
- **Admin** — no canvas, no Stage A (lead decision, Issue #1793 comment 6822255430): `build-ui-from-design-system` inventory → whitelist → report recorded in the slice PR.

## 10. Delivery slices

1. **School screen and course cards** (thinnest end-to-end): a school seeded through the 024 admin API with the EARS-1 columns, the school read, `SchoolScreen` with header, facts and course cards into the 024 path, the guest gate, the course header with the rules summary, the single-module path.
2. **Structure editor** — `SchoolEditor`, `CourseStructureEditor`, module club and reward, the admin envelope.
3. **«Скоро» and interest** — the soon state, the school-interest record and «Вы в списке», the staff count, the guest capture through 021 and the school-opened notice.
4. **Documents and the module reward** — the verification band (037), the document block and the 038 requests, the conditional 025 module fact.
5. **Graduate reviews** — form, moderation, section.
6. **Beyond lessons** — club events through the events feed block, mentoring requests with `school.mentoringEligibility`, community.
7. **Browser journeys and the phone** — CI journeys, 390 px, axe.

## 11. Dependencies

- **024** — every row, the resolver, the evaluator, the projector, the path block and the admin envelope (slice 1: 024 «First course path»; slice 2: 024 «Rules editor and live changes»).
- **018** — the content card `FeedCard` (`packages/design-system/src/blocks/feed-card.tsx`) and the «урок дня» link (slice 1). **017** — the shell (slice 1); 023 never writes the doctor's specialty. **021** — the registration return (slice 3). **Mailer** — the product-notice class of `apps/api/src/mailer/notice-emails.ts` (slice 3).
- **037** — the verification status and upload entry; **038** (#1798) — issuance of the course certificate and the module document (slice 4).
- **020** — the club events (slices 2, 6); **019** / `packages/events-storefront` — the events feed block and its feed read with the club filter (slice 6). **032** — partner organisations (slice 1). **047** — the content-editing grant; **010** — change audit; **012** — admin compositions, idempotency and `If-Match`.
