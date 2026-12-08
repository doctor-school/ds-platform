---
title: "024 — The course path, lesson steps and the rules constructor (Design)"
description: "Design for feature 024: the `packages/learning` package (structure model, element-type and condition-type catalogs, layered rules with presets, append-only progress facts, one evaluator, the course-path and step UI blocks and the admin blocks), its tables, API, the evaluator and rule-change cascades, the node-state lifecycle, the 025 fact contract, lesson video on Kinescope (master, handoff, webhook, reconciliation, DRM viewer check, player) and the delivery slices."
slug: 024-learning-module-path-design
status: Draft
lang: en
---

> Requirements: [`024-requirements-en.md`](./024-requirements-en.md) · Scenarios: [`024-scenarios.feature`](./024-scenarios.feature) · PRD: [`024-product.md`](./024-product.md)

# 024 — Design

## 1. Package and host boundary (ADR-0013 §A1)

`packages/learning` (`@ds/learning`) is the one owner of the capability (registry row «Learning path — course page and lesson»):

| Subpath    | Contents                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`        | Pure model: the element-type catalog (EARS-2), the condition-type catalog (EARS-3), the setting keys and their platform-seed values, the layer resolver (EARS-5), the evaluator (EARS-6, 7, 11, 20, 21), the sentence builder (EARS-17), RU copy. No I/O.                                                                                                                               |
| `./server` | Framework-free services consumed by `apps/api`: repositories over `packages/db/src/schema/learning.ts`, the facts intake, the attempt grader, the status projector, the rule-change service and the `PointsEngine` port (EARS-12). The Nest module, controllers, guards and the audit-attributed transaction stay in `apps/api/src/learning`, because a package never imports the host. |
| `./client` | Browser / app transport for `/v1/learning/*` and `/v1/me/learning/*`.                                                                                                                                                                                                                                                                                                                   |
| `./ui`     | `CoursePath` (the «snake», EARS-14), `StepScreen` with one body per element type and one test body per question format (EARS-15, 16, 18–23, 34), `SeriesStep` with its in-step and full-screen presentations (EARS-39–41), the guest gate; built from `@ds/design-system` per the vendored canvases.                                                                                    |
| `./admin`  | `LessonComposition` with its `SeriesStepEditor` and the `VideoUpload` field of a video step or a series part (EARS-45, 46), `RulesEditor`, `RuleChangeDialog` (EARS-28, 29, 31, 42) — `@ds/design-system` primitives only, `AdminDataList` / form compositions of 012.                                                                                                                  |

Contracts are Zod in `packages/schemas/src/learning/` (ADR-0002); the mobile app reads the same REST API. `apps/doctor` adds `app/courses/[courseSlug]/page.tsx` and `app/courses/[courseSlug]/steps/[stepId]/page.tsx` plus host-config fields; `apps/admin` adds route files under `app/learning/`. `apps/portal` adds nothing (EARS-27). 023 adds the school route, the course header on the same course route and the school, course and module editor screens (`./admin`) over the same package and the same rows.

## 2. Data model

```mermaid
erDiagram
  directions ||--o{ learning_schools : "ADR-0016 §5"
  learning_schools ||--o{ learning_courses : "school_id NOT NULL"
  projects ||--o{ learning_courses : "project_id"
  learning_courses ||--o{ learning_modules : ""
  learning_modules ||--o{ learning_lessons : ""
  learning_lessons ||--o{ learning_steps : ""
  learning_steps ||--o| learning_tests : "type = test"
  learning_tests ||--o{ learning_questions : ""
  learning_questions ||--o{ learning_options : "choice | multi | image-choice"
  learning_questions ||--o{ learning_question_items : "order"
  learning_questions ||--o{ learning_question_pairs : "match"
  learning_rule_layers }o--|| learning_presets : "applied_preset_id (nullable)"
  learning_facts }o--|| learning_steps : "step_id (nullable)"
  learning_node_status }o--|| learning_courses : ""
  learning_rule_changes ||--o{ learning_facts : "completion-kept"
  learning_steps ||--o{ learning_video_masters : "step_id (+ part_id for a series part)"
  learning_video_masters ||--o{ learning_video_handoffs : "master_id"
  learning_kinescope_folders ||--o{ learning_kinescope_folders : "parent_id"
  learning_kinescope_folders ||--o{ learning_video_handoffs : "sent_folder_id"
```

- **Structure** (`doctor`, ADR-0016 §8): `learning_schools (id, direction_id, lead_expert_id, project_id, slug U, title, state, version; U (direction_id, lead_expert_id))`; `learning_courses (id, school_id NOT NULL, project_id, slug U, title, state, version)` — `school_id` NOT NULL from the first migration; `learning_modules (id, course_id, position, title, version)`; `learning_lessons (id, module_id NOT NULL, project_id, position, title, description, teaser, state, version)`; `learning_steps (id, lesson_id, position, type, title, duration_min, payload jsonb, partner_organisation_id NULL, companion bool, version)`. `payload` is validated by the type's Zod schema from the catalog; a `video` plays from the 006 provider abstraction exactly as a 014 recording — `learning_steps.provider` (`stream_provider`) + the provider-scoped `embed_ref`, set through the admin step-source endpoint; the API never fetches or stores media bytes — while a `download` file references the 012 media contract — the server-generated object key in `learning_steps.media_ref` (a registered media slot, with `media_content_type` and `media_size_bytes`), uploaded through the admin step-media endpoint and served only as a short-lived signed URL on the doctor's gated step read. 023 adds descriptive columns and its own tables (023 design §2), never the school table or `school_id`.
- **Tests**: `learning_tests (step_id, kind: entry | exit | test-out, scope_item)`, `learning_questions (id, test_id, position, format NULL, context NULL, text, statement_true NULL, media_ref NULL, media_alt NULL, corrective_step_id NULL, corrective_text NULL)`, `learning_options (id, question_id, position, text, correct)`, `learning_question_items (id, question_id, position, text)` — `position` is the correct order — and `learning_question_pairs (id, question_id, position, left_text, right_text)`. `format` NULL reads as `choice`, so questions and attempts stored before the formats stay valid with no data rewrite (ADR-0016 §9); `corrective_text` is the question's optional explanation («пояснение», EARS-19), shown after submission for every question that has one (a question without one shows none) — except in a blind result, an entry test that does not count toward the lesson, which shows no per-question data (EARS-19), and `corrective_step_id` the corrective step offered for a wrong answer — on write a live step of the test's own course other than the test itself (any other id is a field error on `payload.questions.<i>.correctiveStepId`, nothing written), picked from the course's live steps the admin lesson read carries as `courseSteps` (module › lesson › step, in path order). `statement_true` is set only for `statement`; `media_ref` / `media_alt` only for `image-choice` (a registered 012 media slot, uploaded through the admin question-media endpoint after the question is saved, required at lesson publish by EARS-4, served as a short-lived signed URL in the attempt). A test write replaces its questions as a whole, so an `image-choice` question in it may carry an optional `id` naming a live question of the same step, whose uploaded image and alt the rewritten question keeps. A test-out test is attached to the item it reaches (a lesson or a module).
- **Interactive series (EARS-35…38, 43)** — an `interactive-series` step keeps everything in `learning_steps.payload` (no new table): `{ intro: Part, choice: { heading, prompt }, options: [{ ...Part, expertId, approach }] }`, where a `Part` is `{ partId, provider, embedRef, durationSec }`; `learning_steps.provider` / `embed_ref` / `media_ref` stay NULL for this type. Bounds: heading 1…80, prompt 1…200, approach 1…120, options 2…4. **The option's expert** is a row of the 012 expert registry (`packages/db/src/schema/taxonomy.ts` `experts`, ADR-0013 A1 — one people catalog, no parallel expert type): the payload stores only `expertId`, and the expert's name and photo are read from that row — the name composed `family given patronymic` in the nominative as the 012 speaker projection composes it, the photo from the registry's registered `experts.photo_ref` slot, signed on the doctor's step read like the event speaker photo, with the name as its alt text. The step therefore holds no media key, so the 012 cleanup and upload-reconcile sweeps (`MediaCleanupService.isObjectReferenced`, column-registered slots only) need no jsonb awareness, and an expert's photo swap shows in every series at once [lead, 2026-12-03, [#4483 c.7368362030](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7368362030)]. A write's `expertId` must name a `published`, non-retired expert (else a field error on `payload.options.<i>.expertId`); the admin picks it through the 012 `GET /v1/admin/experts` search. The read joins the registry by id: a later-retired expert still reads with its retained name and photo; an editorially removed one (012 §2.4) reads with name and photo null, and the client renders the option by its approach alone. **Write semantics.** `partId` is a UUID the server generates when a part is first written; a payload write (`PATCH …/steps/{stepId}`) carries per part only its `partId` (a new option comes without one) and per option its `expertId` and `approach` — `provider`, `embedRef` and `durationSec` are not in the write schema: the server keeps them from the part-source endpoint, so a payload write never clears a source, and a new part starts with none. A `partId` not of this step is a field error. The video source of a part is written through `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` (the 006 `{ provider, embedRef }` of the `video` source endpoint, plus `durationSec`). **Option removal.** A payload write that omits the `partId` of an existing option is a removal; it is refused `409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED` (field error on `payload.options`, naming the option's `partId`) with nothing written WHEN the step's lesson is `published`, or WHEN any `learning_facts` row carries that step and `data.partId` — so an unpublished-again lesson keeps its played options too. A payload write that adds an option (an entry without `partId`) to a series of a `published` lesson is refused `409 INVALID_TRANSITION` with nothing written: a live lesson never carries an option without its branch source. Changing an option's `approach`, `expertId`, order or branch source, the `choice` heading and prompt, and the intro's source stays allowed in every state (a text correction or a replaced video on a live lesson touches no completion); on a `published` lesson an `expertId` switched to an expert that is not publishable — not `published`, retired, or without `photo_ref` — is refused with a field error on `payload.options.<i>.expertId` naming the expert, so a live lesson always meets EARS-36, and a series that is not published and holds no fact adds and removes options freely. The admin step read (`LearningStepAdmin.playedPartIds`) names the parts any doctor holds a fact on — null for any other type — so the editor shows removal unavailable with its reason before a write (EARS-42). Facts are thus never orphaned and option removal never enters the rule-change path of §5 [lead, 2026-12-03, [#4483 c.7368362030](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7368362030)]. Facts on the step carry `data.partId`: `branch-chosen { partId }` and `position { partId, positionSec, mediaDurationSec? }` (`partId` required on a series step, refused on any other type); the clamp and the kept media length of EARS-10 are indexed by `(step, part)` instead of `step`, so `LearningFactIndex.maxPosition` / `mediaLength` gain a part key. The first-chosen branch is the `branch-chosen` fact with the earliest `recorded_at` (ties by `id`). A `position` on a branch with no `branch-chosen` fact of the doctor, a `branch-chosen` naming the intro and any foreign `partId` are `422 LEARNING_SERIES_PART_INVALID`. For a series `position` the `RecordLearningFactResponse.progress` is the reported part's `{ partId, positionSec, watchedPercent }` (`partId` an optional key of the existing shape, present only for a series); for `branch-chosen` it is null. The intake judges each fact on arrival, so the website and the app send a branch's `branch-chosen` before its first `position` and replay a queued series' facts in recorded order, the next only after `recorded` / `duplicate` on the previous; a refused `position` is not retried [lead, 2026-12-03, [#4483 c.7368362030](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7368362030)]. The app's «Пропустить» writes nothing; skipping is the absence of a position, never a fact.
- **Question formats (EARS-32, 33)** — the catalog in `packages/learning` declares per format its write schema, its attempt shape, its answer shape and its grader; the contracts are a discriminated union on `format` in `packages/schemas/src/learning/`. Text bounds keep today's schema: question text 1…2000, an option, item or pair side 1…1000, explanation 1…4000, context line 1…200.

  | Format         | Write (admin, EARS-32)                                                                                       | Attempt payload (EARS-33)                                                              | Answer                       | Right when                       |
  | -------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------- |
  | `choice`       | options 2…10, exactly one `correct`                                                                          | options `{id, text}`                                                                   | `{optionId}`                 | the option is the correct one    |
  | `multi`        | options 2…10, at least one `correct`                                                                         | options `{id, text}`                                                                   | `{optionIds[]}`              | the set equals the correct set   |
  | `statement`    | `statementTrue: boolean`                                                                                     | the text only                                                                          | `{value: boolean}`           | `value = statement_true`         |
  | `order`        | items 3…10, distinct, given in the correct order                                                             | items `{id, text}` in a uniform non-correct order (§ below)                            | `{itemIds[]}` (all items)    | every position holds its item    |
  | `match`        | pairs 3…10, lefts distinct, rights distinct                                                                  | lefts `{id, text}` in author order, rights `{id, text}` in a uniform non-correct order | `{pairs: {leftId: rightId}}` | every left maps to its own right |
  | `image-choice` | options 2…10, exactly one `correct`; image + alt (012) uploaded after the save, required at publish (EARS-4) | image signed URL + alt, options `{id, text}`                                           | `{optionId}`                 | the option is the correct one    |

  **Served ids reveal no answer.** Every id in the attempt payload — an option, an item, a left, a right — is an opaque id generated at the attempt's start, independent of every other served id and of the stored row ids (a `match` right never shares or derives from its left's id or its pair row's id); `learning_attempts.presented` maps each served id to the row it stands for, and grading resolves every submitted id through it. Options are served in the author's order (an author may write «all of the above» last); items and rights are each served in an order drawn uniformly among every order but the correct one (a rank in [1, n!) decoded as a permutation), so a served `order` is never the answer, a served `match` column never sits in the correct pairing beside the lefts, and no order is likelier than another — a predictable order would leak the answer as surely as the correct one. A question left unanswered — an empty `optionIds[]` included — is wrong; an answer of another shape, naming an id outside its question, or repeating an id (an `order` item, a `match` right) is refused `422 LEARNING_ANSWER_INVALID` before anything is stored. The score is `round(right / asked × 100)`, unchanged for every format, so the threshold, attempts, pause, entry test and test-out of EARS-8, 18, 20 read no format. `learning_attempts.presented jsonb` keeps, per question, each served id with the row it stands for in the order it was served, so grading resolves the answer and the result renders the doctor's answer as it was answered. The `attempt-submitted` fact's `answers` are the submitted shapes per question. An attempt whose `presented` is NULL — started before the formats shipped — is graded the old way: its answers name the stored option row ids of `choice` questions, resolved directly.

- **Rules** (`admin-only`): `learning_rule_layers (scope_kind: platform | school | course | module | lesson | step, scope_id, values jsonb, applied_preset_id NULL, version)` — one row per scope, `values` a partial map of setting keys validated by `packages/schemas/src/learning/settings.ts`; the platform row holds every key. `learning_presets (id, name U, values jsonb, version)`, seeded by migration with the three presets of EARS-9. `learning_rule_changes (id, scope, before jsonb, after jsonb, earned_progress: keep | require-again, actor, at)` — the record a status reason (EARS-24, `learning_node_status.reason_rule_change_id`) and a `completion-kept` fact point to; the 010 audit row is written in the same transaction.
- **Facts** (`doctor`, append-only, ADR-0003 §2.7): `learning_facts (id, event_id U, person_id, kind, step_id NULL, item_ref NULL, data jsonb, source: web | app | system, occurred_at, recorded_at)`; kinds `position`, `opened`, `card-viewed`, `case-ended`, `attempt-submitted { testId, attempt, score, answers }`, `test-out-passed { item }`, `manual-mark { item, by }`, `club-attended { module }` (system-written from real attendance only: a 044 `registration_attendance` `present` mark for the club event's day offline, or 006 `presence_beats` covering at least `club.onlinePresenceShare` of the event's duration online; never from a registration), `completion-kept { item, ruleChangeId }`. A `BEFORE UPDATE OR DELETE` trigger raises. Attempts in progress live in `learning_attempts (id, person_id, test_id, question_ids, presented jsonb, started_at)` until submitted.
- **Projection**: `learning_node_status (person_id, item_kind, item_id, status, since, cause_kind: fact | rule-change, cause_id, reason_rule_change_id NULL, reason_while_locked)` — rebuildable; used to detect transitions (EARS-11, 12) and to carry the reason of EARS-24 (the anchor and how long it holds, §5). `learning_lesson_ratings (person_id, lesson_id PK, stars, at)` and `learning_feedback (id, person_id, step_id, text, at)`.
- **Video masters and handoffs (EARS-44…49, `admin-only`)** — `learning_video_masters (id, step_id NOT NULL, part_id NULL, object_key U, file_name, content_type, declared_size_bytes, size_bytes NULL, etag NULL, multipart_upload_id NULL, state: uploading | stored | abandoned, created_by, created_at, stored_at NULL)` and `learning_video_handoffs (id, master_id, kinescope_project_id, state: sending | processing | done | error, kinescope_video_id NULL U, outcome_unknown bool, error_reason NULL, created_at, sent_at NULL, checked_at NULL, finished_at NULL)`; §10 owns their behaviour. The handoff `id` is the title the video is uploaded under and the key of the duplicate search (§10.2). A step keeps its masters when it is removed: they are the platform's material, not the step's.
- **Kinescope layout (EARS-54, 55, `admin-only`)** — `learning_kinescope_folders (id, kinescope_project_id, node_kind: branch | school | course | module | lesson, node_id NULL, parent_id NULL → learning_kinescope_folders, kinescope_folder_id NULL U, applied_name, state: creating | ready | deleted, created_at, applied_at NULL; U (kinescope_project_id, node_kind, node_id) WHERE state <> 'deleted')` — one row per DS node that has a folder in this environment's project; the `branch` row («Курсы») has no `node_id`. `learning_video_handoffs` gains `sent_folder_id NULL` (the folder row the POST went into), `applied_title NULL` and `applied_folder_id NULL` (what Kinescope holds now, as last written by DS). The rows are this environment's view of its own project; the media registry (#4592) takes over where a provider folder id lives, and these rows fold into it then.
- **Erasure**: facts, ratings, feedback and the projection reference `person_id` and follow the platform's personal-data erasure procedure; the evaluator treats an erased person as having no facts.

## 3. Settings and resolution (EARS-5…9)

| Key                                                                                            | Platform seed               | Levels                         |
| ---------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------ |
| `completion` (rule tree)                                                                       | per kind, EARS-6            | lesson, step, module, course   |
| `viewed.video.percent` / `viewed.podcast.percent`                                              | 100 / 90                    | any                            |
| `unlock`                                                                                       | `after-previous`            | module, lesson, step           |
| `order`                                                                                        | `strict`                    | course, module                 |
| `lockedVisibility`                                                                             | `locked`                    | any                            |
| `test.threshold` / `.attempts` / `.pauseMin` / `.questions`                                    | 80 / unlimited / 0 / all    | any                            |
| `test.exitRequired` (D9 default, on in every preset; EARS-4, EARS-6)                           | true                        | any                            |
| `test.entryRequired` / `test.entryCounts`                                                      | false / false               | any                            |
| `testOut.allowed` / `testOut.pauseMin`                                                         | false / 0                   | any (D17: per-course override) |
| `repeat.allowed`                                                                               | true                        | any                            |
| `course.deliveryMode` / `course.moduleSize` / `course.closingClub` / `course.clubInCompletion` | `online` / 6 / true / false | course                         |
| `club.onlinePresenceShare` (EARS-3, percent of the club event's duration)                      | 70                          | course, module                 |

`resolve(key, item)` walks step → lesson → module → course → school → platform and returns `{ value, level, preset }` from the nearest layer holding `key`. Presets are copies: `ApplyPreset` writes `values` of the target layer with the preset's map merged over the keys it names and sets `applied_preset_id`; the keys the preset does not name and every lower layer stay. A preset edit (platform scope, EARS-29) changes later applications only.

## 4. Evaluator and facts cascade (EARS-10…12)

```mermaid
sequenceDiagram
  participant C as Client (web / app)
  participant I as LearningFactsIntake
  participant V as Evaluator (pure)
  participant P as StatusProjector
  participant E as PointsEngine (025)
  C->>I: POST /v1/me/learning/facts {eventId, stepId, kind, data}
  I->>I: authz (signed in), step openable? (EARS-11, 22)
  alt locked or guest
    I-->>C: 403 LEARNING_STEP_LOCKED / 401
  else
    I->>I: BEGIN; insert learning_facts (event_id U)
    alt duplicate event_id
      I-->>C: duplicate
    else new
      I->>V: evaluate(course, person facts, resolved rules)
      V-->>P: statuses
      P->>P: diff vs learning_node_status; upsert changed rows (cause = fact)
      opt lesson / module first turns done
        P->>E: record(tx, lesson.completed | module.completed {mode})
      end
      I->>I: COMMIT
      P->>E: publishAfterCommit(); publish StepCompleted / TestPassed / CourseCompleted
      I-->>C: recorded + changed nodes
    end
  end
```

- **Event id to 025.** `learning:lesson.completed:<personId>:<lessonId>` (resp. module) — derived from the item, not the fact, so a repeat, a rule change back and forth or a replay from the app is a 025 duplicate (EARS-12, EARS-21). `mode` = `course.deliveryMode` resolved at that instant.
- **Evaluation order.** Facts → step `done` by its completion tree → lesson `done` → module → course; then unlock per item in path order with `order` and `unlock`; `current` = first open-not-done step; `test-out-reachable` = locked item with `testOut.allowed` and a test-out test. A `test-out-passed` fact satisfies `done` of its item directly; a `completion-kept` fact does so only while no later «require again» rule change covers its item (a change on the item, on a scope that holds it, or inside it) — the later change re-judges the earlier kept credit, and no fact is updated or deleted for it. A `done` lesson under `repeat.allowed` stays `done` (the first-done is in the projection). An `interactive-series` step's `viewed` is `∃ branch b ∈ payload.options: chosen(b) ∧ watchedShare(videoTargetSec(b.durationSec, mediaLength(step, b)), maxPosition(step, b)) ≥ viewed.video.percent` — the `video` functions of the catalog applied per part, the intro never read; facts only grow and positions are maxima, so once true it stays true (EARS-38).
- **Video position and media length (EARS-10).** The intake clamps a reported position to the step's typed length and to the server time since the doctor's first accepted report on the step × `progress.maxPlaybackRate` + `progress.slackSec` once. The completion target is the media length the provider's player reported, and the read counts the clamped position only up to that target. A reported length is kept only when it arrives with a position that has reached it (within the end window), so a partial or streaming length reported mid-play never lowers the target. The shortest kept length wins, so a length can only lower the target. If the player ends without ever reporting a length, the client sends its last clock position as the length. The target is never longer than the typed length and never under half of it. **Why the floor is ½:** a forger can claim any length, but the claim lowers the target to `ceil(typed / 2)` at most. Reaching it still takes at least `typed / 2 / maxPlaybackRate` of server time, so a forger skips at most half of the watching the clamp enforces today. A typed length more than twice the real media stalls at the floor on purpose: that is a staff data error to correct, not a length to trust.
- **Cost.** One doctor × one course is evaluated per write and per path read (bounded by the course size); the rule-change impact (§5) evaluates the doctors holding facts in the scope in batches.

## 5. Rule change on a published course (EARS-31)

```mermaid
sequenceDiagram
  participant A as learning_rules_editor
  participant R as RuleChangeService
  participant V as Evaluator
  participant P as StatusProjector
  A->>R: POST /v1/admin/learning/rules/{scope}/preview {values}
  R->>V: for each doctor with facts in scope: evaluate(old) vs evaluate(new)
  R-->>A: {affectedDoctors, toDone, toNotDone}
  A->>R: PUT /v1/admin/learning/rules/{scope} {values, earnedProgress: keep|require-again} (If-Match)
  R->>R: BEGIN; write layer; insert learning_rule_changes; 010 audit row
  opt keep
    R->>R: insert completion-kept fact per (doctor, item) done→not-done
  end
  R->>R: anchor the status reason per (doctor, item) the change moves off done or locks again
  R->>R: COMMIT
  R-->>A: 200 (the save returns here)
  R->>P: in the background: recompute affected doctors in batches (cause = rule change), emit EARS-12 transitions
```

The save returns after its commit; the recompute runs after it in the background, so the editor never waits for it. A change that moves no doctor's status is recorded with `recomputed_at` set in the save and walks nobody. The recompute reads each batch's facts and projection at once and writes only the doctors whose projection differs; it is idempotent (the projection diff), so a batch interrupted before `recomputed_at` is set is resumed at host boot. Reads compute live from facts and rules, so a doctor never sees a stale status while it runs. A status reason (EARS-24) is anchored to the rule change that moved the item: the save writes `learning_node_status.reason_rule_change_id` before the recompute and independent of it, for two kinds of (doctor, item) the saved change (after «keep» holds its credits) moves: (a) an item moved from done to not done — every later transition keeps the anchor until a transition to done clears it, so a reopened lesson that opens, turns current or stays locked behind another keeps its reason until it is done again; (b) an item moved from neither done nor locked to locked — `reason_while_locked` is set, and the first transition out of `locked` (by any cause) clears the anchor, so a lesson the doctor never finished does not tell them to take its test «again». An item still holding an (a) anchor keeps that lifetime when a later change locks it. (c) An item the change unlocks or moves otherwise gets no anchor. A read shows the reason only while the live status is not `done` and, for (b), only while it is `locked`, so it is right before the recompute catches the projection up; the reason is rendered from the change's `before` / `after` by the sentence builder.

## 6. Node-state lifecycle (EARS-11)

```mermaid
stateDiagram-v2
  [*] --> locked: unlock unmet
  [*] --> open: unlock met
  locked --> test_out_reachable: testOut.allowed and a test-out test
  test_out_reachable --> done: test-out passed
  locked --> open: previous done / date reached / expression true
  open --> current: first open-not-done in path order
  current --> done: completion tree satisfied
  open --> done: completion tree satisfied (free order)
  done --> open: rule change, require again
  done --> done: repeat (stays done)
```

## 7. API

| Method and path                                                                                                                                                                                                                                                                                     | Who                                                   | Clause          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------- |
| `GET /v1/learning/courses/{courseSlug}/path`                                                                                                                                                                                                                                                        | anyone (states per session)                           | EARS-13         |
| `GET /v1/learning/lessons/{lessonId}`                                                                                                                                                                                                                                                               | anyone (no payload)                                   | EARS-15, 22     |
| `GET /v1/me/learning/steps/{stepId}` (a `kinescope` source carries its `drmAuthToken`, EARS-50)                                                                                                                                                                                                     | doctor, openable step                                 | EARS-15, 16, 50 |
| `POST /v1/me/learning/facts`                                                                                                                                                                                                                                                                        | doctor                                                | EARS-10         |
| `POST /v1/me/learning/tests/{testId}/attempts` · `…/{attemptId}/submit`                                                                                                                                                                                                                             | doctor                                                | EARS-18, 19, 33 |
| `POST /v1/me/learning/test-outs/{itemRef}`                                                                                                                                                                                                                                                          | doctor                                                | EARS-20         |
| `PUT /v1/me/learning/lessons/{lessonId}/rating` · `POST /v1/me/learning/steps/{stepId}/feedback`                                                                                                                                                                                                    | doctor                                                | EARS-23         |
| `POST /v1/admin/learning/schools` · `…/courses` (takes `schoolId`) · `…/modules` · `…/lessons` · `…/steps`, `PATCH`, `…/publish`, `…/unpublish`                                                                                                                                                     | staff                                                 | EARS-1, 4, 28   |
| `PUT /v1/admin/learning/steps/{stepId}/source` (`video`: provider + embed ref) · `…/media` (`download`: multipart file)                                                                                                                                                                             | staff                                                 | EARS-4, 28      |
| `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` (series part: provider + embed ref + `durationSec`); the option's expert is picked through the 012 `GET /v1/admin/experts` search                                                                                                     | staff                                                 | EARS-35, 36, 42 |
| `PATCH /v1/admin/learning/steps/{stepId}` on a series: an option removal refused `409 LEARNING_SERIES_OPTION_REMOVAL_REFUSED` on a published lesson or a part holding a fact                                                                                                                        | staff                                                 | EARS-35, 42     |
| `POST /v1/admin/learning/steps/{stepId}/video-uploads` (`{ partId?, fileName, contentType, sizeBytes }` → upload id, part size, presigned part URLs) · `POST /v1/admin/learning/video-uploads/{uploadId}/complete` (`{ parts: [{ partNumber, etag }] }`) · `POST …/video-uploads/{uploadId}/resend` | staff                                                 | EARS-45, 46, 47 |
| `POST /v1/integrations/kinescope/webhook`                                                                                                                                                                                                                                                           | Kinescope (HTTP Basic credentials)                    | EARS-48         |
| `POST /v1/integrations/kinescope/drm-auth`                                                                                                                                                                                                                                                          | Kinescope (callback credentials + the `drmauthtoken`) | EARS-51         |
| `PUT /v1/admin/learning/questions/{questionId}/media` (`image-choice`: multipart image + alt text, after the question's save; checked at publish)                                                                                                                                                   | staff                                                 | EARS-4, 28, 32  |
| `GET` / `PUT /v1/admin/learning/rules/{scopeKind}/{scopeId}` · `POST …/preview` · `POST …/apply-preset`                                                                                                                                                                                             | staff / `learning_rules_editor`                       | EARS-29–31      |
| `GET` / `PUT /v1/admin/learning/presets/{id}`                                                                                                                                                                                                                                                       | `learning_rules_editor`                               | EARS-9, 29      |

Problems are RFC 7807: `LEARNING_STEP_LOCKED` (403), `LEARNING_ATTEMPT_UNAVAILABLE` (409, `nextAt`), `LEARNING_ANSWER_INVALID` (422, field errors), `LEARNING_SERIES_PART_INVALID` (422, field errors), `LEARNING_SERIES_OPTION_REMOVAL_REFUSED` (409, field error on `payload.options`), `EVENT_ID_RESERVED` (422), `PUBLISH_REQUIREMENTS_NOT_MET` (409, field errors), `PRECONDITION_FAILED` (412). The role `learning_rules_editor` is one more staff role of 047 «Доступы» (049's pattern: TOTP, staff, no implicit hierarchy).

## 8. UI mapping

- **Course path** — `design-source/doctor-course.dc.html` v16: the snake axis with node offsets, module sections, lesson segments, club and document nodes, states (done, «Вы здесь», open, locked, test-out), the «Модули и уроки» outline, loading / empty / error states. `CoursePath` takes the path read only; host-config gives the route builder.
- **Step screen** — `design-source/doctor-lesson.dc.html` v18: header, lesson step strip, one body per type, the completion sentences, the test question and the passed / failed results (a wrong answer and its corrective step show only in the result after submission, EARS-19), the guest gate, the points plate.
- **Test question formats (EARS-34, EARS-19)** — the test body of `doctor-lesson.dc.html` (its «Тест» switches: формат / ответ / вопросов в результате) draws all six formats, the context line above the question text and the per-question result «Ответы по вопросам»; Stage A approved by the owner, 2026-11-30 («Теперь ок - го», [#4272 c.7279880625](https://github.com/doctor-school/ds-platform/issues/4272#issuecomment-7279880625)), and the bodies are built from the vendored canvas per `build-ui-from-design-system`. One question at a time, feedback only after submission. `choice` and `image-choice` are a single choice (the image with its alt text above the question text), `multi` a checkbox per option, `statement` «Верно» / «Неверно» side by side; `order` moves an item one place with its «выше» / «ниже» buttons (pointer and keyboard, no drag-only control; the focus follows the moved item); `match` pairs a tapped left with a tapped right in rows, the pair number shown on both sides, and a tap on a paired item breaks the pair before submit. The result lists every question with «Верно» / «Неверно», «Ваш ответ», the correct answer of a wrong one and the explanation, each in its format's own form (a set as lines, a numbered order, «left — right» pairs), and a wrong answer's corrective step as «Разбор по этой ошибке» with «Посмотреть разбор». An entry test that does not count toward the lesson is blind, as the app's pre-test (`revealAnswers={!isPretest}`): its result (`blind: true`, `questions: []`) shows only «Входной тест: N %.», «Ответы приняты» and that the lesson is open — no row leaves the server; the stored `attempt-submitted` fact keeps answers and score as for any test. The mobile app renders the same attempt and result contract in its own presentation (EARS-25).
- **Interactive series (EARS-39–41)** — the ES95 artboard `doctor-series` (Stage A «Го» on v1796271336-de3d, the full-screen button in v1796271998-c7bd, [#4483 c.7367574993](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7367574993)) is vendored as `design-source/doctor-series.dc.html` by the delivery slice and built from those files per `build-ui-from-design-system`. `SeriesStep` is one body of `StepScreen` holding one state — `{ phase: intro | choice | branch | closing, partId, positionSec, playing }` — and one player instance; the `in-step` and `immersive` presentations are two layouts over that state, so «На весь экран» / «Свернуть» swap the layout (a full-viewport layer on the same route, focus moved to «Свернуть» on open and back to «На весь экран» on close) and never remount the player. The step read (EARS-43) decides the opening phase: not done with a chosen branch short of the percent → `closing` in its resume form on the branch with the latest position fact; done or nothing chosen → `intro` from 0. The player is the 006 provider player of a `video` step, reporting `position { partId }` facts on the same cadence; it has no skip control, the intro seeks like any video and carries no completion weight, and the choice opens when the intro reaches its end (`ended`). The closing screen's offer depends on the options left not watched to the end: one → «Посмотреть другое мнение» plays it; two or more → «Выбрать другое мнение» reopens the choice with the watched options marked. Copy is the canvas's, built so the expert's name stays in the nominative as the 012 registry holds it («Вы остановились на 02:40 · <name>, <approach>»); no declined form is stored [lead, 2026-12-03, [#4483 c.7368215220](https://github.com/doctor-school/ds-platform/issues/4483#issuecomment-7368215220)]. The approach, heading and prompt are the author's data; the expert's name and photo are the registry's.

```mermaid
stateDiagram-v2
  [*] --> intro: nothing chosen, or step done (replay)
  [*] --> closing_resume: not done, a chosen branch unfinished
  intro --> choice: intro ended
  choice --> branch: option picked (branch-chosen)
  branch --> closing: branch ended
  closing --> branch: «Посмотреть другое мнение» (one option left)
  closing --> choice: «Выбрать другое мнение» (two or more left)
  closing_resume --> branch: «Продолжить с mm:ss» / another branch
  branch --> [*]: left via «Дальше», step strip, «К уроку» (position kept)
  closing --> [*]: «Дальше»
```

- **Admin** — no canvas, no Stage A (lead decision 4, c.6822255430): `build-ui-from-design-system` inventory → whitelist → report recorded in the slice PR. `LessonComposition`'s test editor picks a format per question and shows that format's fields (options with the correct mark — one or several —, the statement's truth value, the items in their correct order, the pairs, the image with its alt text), the context line, the explanation and the optional corrective step («Разбор при ошибке», a `NativeSelect` of the course's steps grouped by module › lesson, «Без разбора» empty, the test itself not offered); a refused write shows the field errors of EARS-32 on their fields.

## 9. 025 contract alignment

024 records only the catalog types 025 already registers (`packages/schemas/src/points/fact-types.ts`): `lesson.completed { mode }` ref `lesson` and `module.completed { mode }` ref `module`. «Element done» and «test passed» stay in-process events (`StepCompleted`, `TestPassed`); registering them as point facts is a 025 catalog change, not a 024 one. A failed attempt and a mistake produce no 025 fact (025 EARS-7).

## 10. Lesson video on Kinescope (EARS-44…55, ADR-0017)

ADR-0017 is the decision; this section is its shape in 024. The integration is ADR-0011 channel #13: one typed client, no PD, two ingress routes.

### 10.1 Where the code lives

| Piece                                                                                                      | Home                                                                                                | Why                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `KinescopeClient` — the typed client                                                                       | `apps/api/src/integrations/kinescope/`                                                              | ADR-0011 channel #13: the API is the only caller; Zod-validated requests and responses; token and presigned URLs redacted from logs and errors. |
| The two ingress controllers (`webhook`, `drm-auth`)                                                        | `apps/api/src/integrations/kinescope/`                                                              | They answer Kinescope, not a person: no session, no CSRF, their own checks (EARS-48, 51).                                                       |
| `VideoUploadService` (presign, complete), `VideoHandoffService` (EARS-47), `VideoReconcileSweep` (EARS-49) | `apps/api/src/learning/video/`                                                                      | They write the learning rows and the step or part source in one transaction with the handoff transition.                                        |
| The `drmAuthToken` signer                                                                                  | `apps/api/src/integrations/kinescope/`, called by the step read                                     | The signing key never leaves the API (EARS-50).                                                                                                 |
| The Kinescope branch of the player abstraction                                                             | the shared provider player (`@ds/event-page/recording-player`) that the `video` step already mounts | One player abstraction per ADR-0017 §6 and 006 §3; `packages/learning` reads `onClock` / `onMedia` as for any provider (EARS-52).               |
| `VideoUpload` admin field                                                                                  | `packages/learning/admin`                                                                           | One owner per capability (ADR-0013 §A1).                                                                                                        |

The masters go to the existing private uploads bucket (`S3_BUCKET_UPLOADS`, ADR-0002 §8) under the prefix `video-masters/`; the StorageModule gains the multipart presign, complete, abort and presigned GET it needs. No bucket is public and no master is published through the CDN.

### 10.2 Upload and handoff

```mermaid
sequenceDiagram
  participant B as Admin browser
  participant A as API
  participant S as DS S3 (private)
  participant K as Kinescope
  B->>A: POST /steps/{stepId}/video-uploads {partId?, fileName, contentType, sizeBytes}
  A->>A: refuse non-video / oversize; insert master (uploading); create multipart upload
  A-->>B: uploadId, partSize, presigned part URLs
  B->>S: PUT parts (direct, never through the API)
  B->>A: POST /video-uploads/{uploadId}/complete {parts}
  A->>S: complete multipart; HEAD → size, ETag
  alt size ≠ declared
    A-->>B: 422 field error, nothing handed off
  else
    A->>A: BEGIN; master stored; insert handoff (sending, id = H); COMMIT
    A-->>B: 202 {state: sending}
    A->>K: resolve the lesson folder (§10.6): create missing folders «Курсы» / school / course / module / lesson, ids recorded
    A->>K: POST uploader/v2/video  X-Video-URL=presigned GET, X-Parent-ID=lesson folder, X-Video-Title=H
    alt video id returned
      A->>A: handoff processing, kinescope_video_id, sent_folder_id
      A->>K: PATCH video {title: readable, description: H} (§10.6)
    else refused (4xx)
      A->>A: handoff error, reason
    else unknown outcome (timeout, reset, 5xx)
      A->>A: outcome_unknown := true (stays sending)
      Note over A,K: next attempt (inline retry or the sweep) first lists the project by title H
    end
  end
  K-->>A: webhook media.update.status (hint)
  A->>K: GET video (the truth)
  A->>A: done → step / part source := kinescope + id (part: durationSec); handoff done
```

```mermaid
stateDiagram-v2
  [*] --> uploading: upload started (master)
  uploading --> sending: complete, size matches (handoff written before POST)
  uploading --> abandoned: no complete within VIDEO_UPLOAD_ABANDON_HOURS (multipart aborted)
  sending --> processing: video id returned / adopted by title
  sending --> sending: unknown outcome → title search → none → POST again (same handoff id)
  sending --> error: refused / give-up
  processing --> done: API reports done → source set
  processing --> error: API reports error / give-up
  error --> sending: «Отправить заново» (new handoff, same master)
```

- **The displayed state** (EARS-46) is the master's state while it is `uploading` or `abandoned` (shown as `error`, «Загрузка не завершена», with no resend: the editor uploads again), otherwise the state of its latest handoff. The admin step read carries, per video target, `videoUpload: { uploadId, state, fileName, sizeBytes, uploadedShare?, errorReason? } | null` — the latest upload of `(step_id, part_id)`.
- **Recorded before it is sent.** The handoff row is committed before the POST; its lesson folder is resolved after that commit (§10.6), so a failure there leaves a `sending` handoff the sweep picks up, never a POST into the project root. A POST is never repeated for a handoff with `outcome_unknown` until `GET /v1/videos` filtered to the project and the title `H` returned nothing. None found → the POST is sent again under `H`.
- **Duplicates, deterministically** (EARS-47, EARS-49). A recorded `kinescope_video_id` always wins. With none recorded (the POST outcome unknown), the video titled `H` with the earliest `created_at` is adopted and its id recorded. Every other video titled `H` is deleted (`DELETE /v1/videos/{id}`, one `VideoDuplicateDeleted` log line each). The sweep (§10.3) repeats the title search for every handoff `sending` or `processing` and for 24 h after a handoff's `done` (`finished_at`), so a duplicate the first POST creates late — after a re-POST's video was recorded, or after `done` — is found and deleted; a `done` handoff older than 24 h is not searched again, and a duplicate later still would be a visible orphan in the project, not a second source.
- **Source swap.** `done` writes, in one transaction with the handoff transition and only when the handoff's master is the latest upload of its `(step_id, part_id)` (an earlier upload's handoff reaching `done` after a newer one leaves the source alone), `learning_steps.provider = 'kinescope'`, `embed_ref = <video id>` for a `video` step, or the part's `{ provider: 'kinescope', embedRef, durationSec }` in the series payload (§2). An earlier source plays until then (EARS-46); the earlier Kinescope video, if any, is left in place.
- **Hand-typed Kinescope ids are refused** on `PUT …/steps/{stepId}/source` and `…/parts/{partId}/source` (EARS-44): a Kinescope source without a master would break ADR-0017 §2.
- **ETag.** `etag` is the ETag storage reports for the object after the multipart completion. A multipart ETag identifies the stored object; it is not a hash of the content. With `size_bytes` it tells whether the object under the key is still the one that was handed over, which is what a later resend relies on. `x-amz-checksum-sha256` is not used: Timeweb support for it is unverified.

### 10.3 Webhook and reconciliation

- Kinescope's webhooks are unsigned; the account webhook carries HTTP Basic credentials (`login` / `password`), which the route compares in constant time with `KINESCOPE_WEBHOOK_LOGIN` / `KINESCOPE_WEBHOOK_PASSWORD`. Missing or wrong credentials are `401` before the body is read. The credentials are a noise filter, not the trust: no secret travels in the URL, so none reaches an access log, and the `Authorization` header is never logged. The body is parsed leniently for one video id; an id with no handoff of this environment is answered `200` and dropped (production receives the account's webhooks for every project, EARS-53). Kinescope retries any non-2xx, so only a credentials mismatch answers one; a failed re-read still answers `200` and is left to the sweep.
- **The sweep** follows the running 012 pattern (`MediaCleanupService.sweep`: an `@nestjs/schedule` cron with a lease on the rows it works, ADR-0002 decision 6); no BullMQ queue runs in `apps/api` today, and the handoff table is itself the durable work list. Every `KINESCOPE_RECONCILE_EVERY_MIN` it takes the handoffs `sending` or `processing` and those `done` less than 24 h ago, title-searches each (§10.2: adopt when no id is recorded, delete every other video titled `H`), re-reads a recorded id by `GET /v1/videos/{id}` and applies EARS-47; it moves to `error` a handoff older than `KINESCOPE_HANDOFF_GIVE_UP_HOURS`, and to `abandoned` a master left `uploading` beyond `VIDEO_UPLOAD_ABANDON_HOURS`, aborting its multipart upload.

### 10.4 Viewer check (DRM)

```mermaid
sequenceDiagram
  participant D as Doctor's browser
  participant A as API
  participant K as Kinescope
  D->>A: GET /v1/me/learning/steps/{stepId}
  A->>A: gating (EARS-10, 11, 22); sign drmAuthToken {vid, pid, iat, exp}
  A-->>D: source {provider: kinescope, embedRef}, drmAuthToken
  D->>K: Kinescope IFrame player (drm auth token)
  K->>A: POST /v1/integrations/kinescope/drm-auth {id, ip, type, token, user_agent}
  A->>A: verify callback credentials, signature (pinned alg), exp, vid == id
  A-->>K: 200 (plays) or 403 (refused)
```

- The token is a compact JWT, HS256 with `KINESCOPE_DRM_JWT_KEY`; claims `vid` (Kinescope video id), `pid` (a random playback id generated per read and stored nowhere), `iat`, `exp = iat + KINESCOPE_DRM_TOKEN_TTL_SEC`. No claim names a person. A series step read carries one token per Kinescope part. When a token expires mid-lesson, the client re-reads the step for a fresh one.
- The endpoint first compares the request's HTTP Basic credentials with `KINESCOPE_DRM_AUTH_LOGIN` / `KINESCOPE_DRM_AUTH_PASSWORD` in constant time (the `username` / `password` its project's DRM callback was configured with, EARS-53) — a noise filter, `403` on a mismatch; the token is the decision. It is a pure function of the request: no DB read, no session, no cache, so it answers well inside Kinescope's 5 s. Any exception answers `403` (strict mode: only `200` plays — ADR-0017 §5 forbids a fail-open path). `ip` and `user_agent` are neither stored nor logged.

### 10.5 Environments and configuration

| Name                                                       | Meaning                                                                                                                                                                                                     | Where set                                                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KINESCOPE_API_TOKEN`                                      | The one Kinescope API token — the production token (ADR-0017 §7)                                                                                                                                            | every environment; production through the API secret path                                                                                                |
| `KINESCOPE_PROJECT_ID`                                     | This environment's Kinescope project (the parent of the «Курсы» branch folder, the scope of every list, adoption, retitle, move and deletion, of every folder write, and of the DRM callback)               | per environment — dev, stage (one project shared by every slot) and production differ                                                                    |
| `KINESCOPE_WEBHOOK_LOGIN` / `KINESCOPE_WEBHOOK_PASSWORD`   | The webhook's HTTP Basic credentials                                                                                                                                                                        | production (the only environment the account webhook reaches)                                                                                            |
| `KINESCOPE_DRM_CALLBACK_URL`                               | This environment's public `drm-auth` URL; set → the API configures its project's DRM callback at boot                                                                                                       | stage (the stage main slot's API host `api-main.stage.doctor.school`, never a PR slot) and production; unset on a local dev stand                        |
| `KINESCOPE_DRM_AUTH_LOGIN` / `KINESCOPE_DRM_AUTH_PASSWORD` | The DRM callback's HTTP Basic credentials                                                                                                                                                                   | per environment with a callback URL                                                                                                                      |
| `KINESCOPE_DRM_JWT_KEY`                                    | The `drmauthtoken` signing key, its own secret                                                                                                                                                              | per environment (one for all stage slots)                                                                                                                |
| `KINESCOPE_DRM_TOKEN_TTL_SEC`                              | Token lifetime (default 900)                                                                                                                                                                                | config                                                                                                                                                   |
| `KINESCOPE_ACCOUNT_SETTINGS`                               | `apply` → the API registers or updates the account-wide webhook at boot (`GET` / `POST /v1/webhooks`, `PUT /v1/webhooks/{id}`, event `media.update.status`, the Basic credentials); any other value → never | production only — the env schema refuses `apply` unless `SENTRY_ENVIRONMENT` is explicitly set to `production` (its `production` default does not count) |
| `KINESCOPE_RECONCILE_EVERY_MIN`                            | Sweep period (default 5)                                                                                                                                                                                    | config                                                                                                                                                   |
| `KINESCOPE_HANDOFF_GIVE_UP_HOURS`                          | A handoff not finished by then goes to `error` (default 24)                                                                                                                                                 | config                                                                                                                                                   |
| `VIDEO_UPLOAD_MAX_BYTES` / `VIDEO_UPLOAD_ABANDON_HOURS`    | Upload size ceiling / when an unfinished multipart upload is aborted (default 24)                                                                                                                           | config                                                                                                                                                   |

- **Project DRM callback.** Kinescope takes the DRM callback per project — `PUT /v1/drm/auth/{project_id}` (`url`, `username`, `password`, `strict`) overrides the workspace setting, and a video uses its project's. Every environment with `KINESCOPE_DRM_CALLBACK_URL` applies it at boot, idempotently, for `KINESCOPE_PROJECT_ID` only (`strict: true`, its own `drm-auth` URL, its callback credentials). The workspace-wide `PUT /v1/drm/auth` is never called; the typed client has no method for it.
- **Encryption** is switched on per project in the Kinescope project settings, not through the API, and only Kinescope support switches it off — so it is set once, on the owner's go, for the stage and production projects. The local dev project stays unencrypted, so a dev stand with no public URL plays its videos without a callback; the step read still issues tokens there, so the client path is the same.
- **Stage slots** share one stage project, one signing key and one callback URL: the stage **main** slot's API host, `https://api-main.stage.doctor.school/v1/integrations/kinescope/drm-auth`. Neither the stage project's DRM callback nor the account webhook ever points at a PR slot. The `drm-auth` check is stateless, so a token signed by any slot verifies on the main slot Kinescope calls.
- **Stage gate exemption.** Every `api-<slot>` host sits behind the stage basic-auth gate, whose exemptions are enumerated in `infra/deploy/compose/stg-infra/Caddyfile` (header list and the `@stage_back_channel_logout` precedent) and in the staging spec §3 (`specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md`). Kinescope carries its own Basic credentials, which the gate would reject, so `api-main` gets an exemption for exactly `POST /v1/integrations/kinescope/drm-auth` — that host, that method and path only. The route carries its own Basic check and verifies the signed viewer token (EARS-51), and production has no gate in front of `api.`. The webhook route gets no exemption: the account webhook is registered by production only, so stage receives none and learns every outcome from the sweep (EARS-49, EARS-53); a webhook request to a stage host stays behind the gate. The exemption ships in the implementing PR, with the Caddyfile and the spec §3 list updated together.
- **Verification split.** The implementing PR's slot proves the upload and the handoff against the stage project (the outcome learnt by the sweep) and the `drm-auth` contract through API e2e (V-24: a valid token → `200`; a foreign video, an expired token or bad credentials → `403`). Strict DRM playback end to end (V-27) is checked on the stage main slot after the merge, before the release, since only `main` is the stage project's callback.
- **Account-wide webhook.** Kinescope's webhooks belong to the account, not to a project, so only production registers one (`KINESCOPE_ACCOUNT_SETTINGS=apply`, which the env schema refuses outside production); its ids of other projects are dropped (§10.3). Dev and stage hand over into their own projects with the same token, receive no webhook and learn outcomes from the sweep (EARS-49, EARS-53).

### 10.6 Folder taxonomy and readable titles (EARS-54, 55)

The owner accepted the DS Kinescope projects on the condition of a clear folder taxonomy inside them (#4591). DS is the source of that structure; Kinescope mirrors it and nobody keeps it by hand.

**The path.** Within each environment's project: `Курсы / <school> / <course> / <module> / <lesson>`, each folder named with its node's title verbatim. The first level is the **content type branch**: `Курсы` is 024's; another owner that moves its video onto Kinescope (006 webinar recordings, 014 event recordings, promo) adds its own branch beside it under the same rule — DS computes the path, folders are created on demand, ids are kept on the DS side. Anything outside the branches the integration created is the editors' own space.

**Why the module is in the path.** The DS tree is school → course → module → lesson (ADR-0016 §4, §5; §2 here); a lesson always has a module (`learning_lessons.module_id NOT NULL`). Leaving the module out would put every lesson of a course in one flat folder — 30–60 lessons for a full course — and the same module order editors see in the admin would be lost in Kinescope, which is the structure the owner asked to see. The extra level costs one folder per module. Positions are not part of the names: a reorder would rename folders for no gain, and the lesson title already identifies the lesson.

**Folder lifecycle.** A handoff resolves its lesson folder top-down: for each level, a `ready` row is reused; otherwise a `creating` row is committed first, then `POST /v1/projects/{project}/folders {name, parent_id}` (the branch folder's parent is the project), then the returned id is recorded and the row becomes `ready`. A creation whose outcome is unknown is not repeated blindly — the same rule as the handoff POST: the parent's folders are read, the earliest-created folder with the expected name that no row holds is adopted; with none, the folder is created again. A folder is created only for a handoff, so the tree holds no empty course or lesson folder.

**Readable titles.** A video is uploaded titled `H` (the duplicate search of §10.2 is unchanged). Once its id is recorded, `PATCH /v1/videos/{id}` sets the title and writes `H` into the description:

| Target                       | Title                                          |
| ---------------------------- | ---------------------------------------------- |
| `video` step                 | `<lesson title> — <step title>`                |
| series intro                 | `<lesson title> — <step title> — вступление`   |
| series option N (1…4, order) | `<lesson title> — <step title> — вариант N`    |
| a step with no title         | `шаг N` (its place in the lesson) as the title |

The recorded video of a handoff is never searched by title again (a recorded id always wins), so the rename does not weaken the duplicate rule: a late duplicate is created titled `H` and is still found and deleted. The lesson title stays in the video title because Kinescope's search and the player settings list videos outside their folder. Names and titles carry content titles only — no PD — which ADR-0011 channel #13 now lists among the data sent.

**Following the content (the layout run).** The sweep of §10.3 computes, per folder row, the name DS expects now and, per recorded video of a handoff, the title and folder it expects now, compares them with `applied_name` / `applied_title` / `applied_folder_id` — a DB-only comparison, no Kinescope listing — and writes only the differences: `PUT /v1/projects/{project}/folders/{id} {name}` for a rename; `PATCH /v1/videos/{id}` for a title; `PUT /v1/videos/{id}/move {project_id, folder_id}` for a folder change (the video id, its sources and every issued token stay valid). A node under another parent gets a new folder under the new parent, its videos are moved, and the old folder is deleted (`DELETE /v1/projects/{project}/folders/{id}`) only when Kinescope reports it empty; a non-empty one is kept as it is. A video is laid out while it is its step's or part's source or the video of the latest upload's handoff; any other recorded video (superseded, or of a removed step) keeps its folder and is titled once with « (не используется)» appended. A removed node keeps its folder. Each write is one structured log line (`KinescopeFolderCreated`, `…Renamed`, `…Deleted`, `KinescopeVideoRetitled`, `KinescopeVideoMoved`) and updates its `applied_*` column only after Kinescope accepted it, so a failure is retried by the next run. The videos handed over flat before this layout shipped have a recorded id and no `applied_folder_id`, so the first run creates their folders and moves them; no separate migration step exists.

**Scope.** Every folder write names a folder of the environment's own rows and every video write a video of its own handoffs (EARS-53); material put into the project by hand, inside the branch or outside it, is never renamed, moved or deleted.

**Verified and to verify.** Verified live on «DS dev» (2026-12-08): folders nest (three levels through `POST /v1/projects/{id}/folders` with `parent_id`); an upload lands in a folder with `X-Parent-ID` = that folder; folder rename `PUT /v1/projects/{pid}/folders/{fid}`; folder delete; video move `PUT /v1/videos/{id}/move`; video `PATCH` of title and description. Kinescope documents no depth limit; the five-level path, the folder read the adoption needs and a project-scoped video list that includes nested folders are checked live before the handoff code (V-29). A refusal there is a spec correction of this section, not a flatter path chosen in code.

## 11. Delivery slices

1. **First course path** (thinnest end-to-end): one school (the minimal row of EARS-1), one course in it and one module, created through the admin API, lessons of `video`, `download` and an exit `test` composed on the admin screen, «Путь (Duolingo)» applied on the course, the doctor's path page with computed states and the step screen for those types, facts, evaluator, 025 emission. Every table, the catalogs, the resolver and the presets land here.
2. **Rules editor and live changes** — the full editor, the role, the impact preview, D16, status reasons.
3. **Every step type** — microlearning, podcast companion, clinical case, partner download with the 032 mark, ratings, feedback.
4. **Tests in depth** — attempts, pauses, entry test, corrective material, test-out.
5. **Repeat and the guest gate** — repeat, the guest path, the 021 return target.
6. **Browser journeys and the phone** — CI journeys, 390 px, axe.
7. **Test question formats** (#4272) — the six question formats of the app prototype on top of slice 1: the catalog, per-format write validation and admin fields, the attempt shapes and the grader, the per-question explanation in the result; the storefront bodies after the owner's Stage-A pick.
8. **The interactive series** (#4483 discovery) — on top of slice 1: the `interactive-series` catalog type, its payload and part endpoints, the per-part facts and the evaluator rule, the publish items, the `SeriesStep` body with both presentations from the vendored canvas, resume and replay, the `SeriesStepEditor`, the step read for the app. One vertical slice (F-22, `surface: user-facing`): the backend and both UIs ship in one Issue.
9. **Lesson video on Kinescope** (#4565, ADR-0017) — on top of slices 1 and 8: the `kinescope` enum value (an additive `ALTER TYPE stream_provider ADD VALUE` and its `EMBED_REF_SHAPES` entry), the master and handoff tables, the upload endpoints and the `VideoUpload` admin field, the typed client, the handoff machine, the webhook, the reconciliation, the DRM token and endpoint, the Kinescope branch of the player abstraction, the environment config, the per-project DRM-callback apply, the production webhook registration and the stage gate exemption of `api-main` (§10.5). One vertical slice: the admin upload, the doctor's player and the backend ship in one Issue, #4574 (V-21…V-27).
10. **Kinescope folder taxonomy** (#4591) — on top of slice 9: the folder rows and the handoff columns, folder resolution before the POST, the readable title after the id is recorded, the layout run in the sweep, the channel #13 client methods (folder create, read, rename, delete; video PATCH and move). No screen changes: the layout lives in the Kinescope workspace only (V-28, V-29).

## 12. Dependencies

- **017** — doctor shell and the session on `apps/doctor` (slice 1).
- **025** — `PointsEngine.record(tx, fact)` (the overload that records inside the producer's transaction as a savepoint; publication follows that transaction's commit) and the two fact types, on `main` since #3858 and in the release tags from release-2026.11.10-1 (slice 1).
- **023** — the school screen, the course header and the structure editor build on slice 1's school, course and module rows; 023 does not block 024.
- **032** — the organisation registry (slice 3). **006** — the provider player and `{ provider, embedRef }` of every series part (slice 8). **021** — the registration return target (slice 5). **047 / 049** — the staff-role grant in «Доступы» (slice 2). **010** — change audit. **ADR-0017 / ADR-0011 channel #13** — Kinescope, its typed client and the two ingress routes (slice 9), the folder and title writes (slice 10). **Media registry (#4592)** — where provider folder ids live long-term; slice 10 keeps them in 024 until it lands. **012** — media contract, admin list/form compositions, idempotency and `If-Match`; the expert registry (`experts`, its `photo_ref` slot, `GET /v1/admin/experts`) a series option references (slice 8).
