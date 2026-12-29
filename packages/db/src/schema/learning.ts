import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { events, streamProvider } from "./events.js";
import { directions, experts, organisations, projects } from "./taxonomy.js";
import { users } from "./users.js";

// 024 — the learning path (024-design §2; ADR-0016 §4, §5, §8, §9; ADR-0003 §2.7).
//
// Storefront ownership (ADR-0016 §8): the structure rows (schools, courses,
// modules, lessons, steps, tests), the facts, the projection, ratings and
// feedback are `doctor`; the rule layers, presets and rule changes are
// `admin-only`.
//
// drizzle does not model the append-only trigger on `learning_facts` or the 010
// `audit_row_change()` attachments — that DDL is hand-written in migration
// `0065_learning_path.sql`; the seed rows of the platform layer and the three
// presets are inserted there too (EARS-5, EARS-9).

/** The structure's two-state lifecycle (EARS-1, EARS-4). */
export const learningState = pgEnum("learning_state", ["draft", "published"]);

/** 023 EARS-1 — the document a course leads to; `none` = the course promises no document. */
export const learningDocumentKind = pgEnum("learning_document_kind", [
  "certificate",
  "certificate-nmo",
  "none",
]);

/** 023 EARS-1 — one «О школе» fact; at most four per school (validated in `@ds/schemas`). */
export interface LearningSchoolFactRow {
  label: string;
  text: string;
}

const versioned = {
  /** Optimistic-concurrency counter behind the admin ETag; starts at 1. */
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/** EARS-1 — the minimal school row; one school per leading expert and direction. Ownership `doctor`. */
export const learningSchools = pgTable(
  "learning_schools",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    directionId: uuid("direction_id")
      .notNull()
      .references(() => directions.id),
    leadExpertId: uuid("lead_expert_id")
      .notNull()
      .references(() => experts.id),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    state: learningState("state").notNull().default("draft"),
    // 023 EARS-1 — the school's descriptive data (ownership `doctor`).
    description: text("description").notNull().default(""),
    facts: jsonb("facts")
      .$type<LearningSchoolFactRow[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    soonNote: text("soon_note"),
    communityUrl: text("community_url"),
    mentoringOffer: text("mentoring_offer"),
    internshipOffer: text("internship_offer"),
    ...versioned,
  },
  (t) => [
    check(
      "learning_schools_facts_max",
      sql`jsonb_typeof(${t.facts}) = 'array' AND jsonb_array_length(${t.facts}) <= 4`,
    ),
    unique("learning_schools_direction_expert_key").on(
      t.directionId,
      t.leadExpertId,
    ),
  ],
);

/** 023 EARS-7 — the doctor's interest in a «скоро» school: active or withdrawn. */
export const learningSchoolInterestState = pgEnum(
  "learning_school_interest_state",
  ["active", "withdrawn"],
);

/**
 * 023 EARS-7 (023-design §2) — one doctor ↔ school interest. A register is an
 * upsert to `active` (idempotent), a withdraw sets `withdrawn`; it never touches
 * the doctor's specialties or feed. `notified_at` is set once, when the
 * school-opened notice is claimed for the doctor, so a replay or a later course
 * publication sends nothing. Ownership `doctor`.
 */
export const learningSchoolInterests = pgTable(
  "learning_school_interests",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => learningSchools.id),
    state: learningSchoolInterestState("state").notNull().default("active"),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.schoolId] }),
    index("learning_school_interests_school_idx").on(t.schoolId, t.state),
  ],
);

/** 023 EARS-16 — `closed` has no writer yet: the process after a request is a feature of its own. */
export const learningMentoringRequestState = pgEnum(
  "learning_mentoring_request_state",
  ["open", "closed"],
);

/**
 * 023 EARS-16 (#4022, 023-design §2) — a doctor's request for a mentor of a
 * school, at most one open per doctor and school. The doctor is only linked:
 * staff read the name and the email from the account. Ownership `doctor`.
 */
export const learningMentoringRequests = pgTable(
  "learning_mentoring_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => learningSchools.id),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    state: learningMentoringRequestState("state").notNull().default("open"),
  },
  (t) => [
    uniqueIndex("learning_mentoring_requests_open_key")
      .on(t.personId, t.schoolId)
      .where(sql`${t.state} = 'open'`),
    index("learning_mentoring_requests_school_idx").on(
      t.schoolId,
      t.state,
      t.requestedAt,
    ),
  ],
);

/** EARS-1 — a course always lives in a school (`school_id` NOT NULL). Ownership `doctor`. */
export const learningCourses = pgTable(
  "learning_courses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => learningSchools.id),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    state: learningState("state").notNull().default("draft"),
    // 024 EARS-30, EARS-31 — when the course was first published; never
    // cleared. A course once published keeps doctors' progress, so its rules
    // stay governed as published (the rules editor, the rule-change record)
    // whatever its current state; only a never-published draft has no learners.
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    // 023 EARS-1 — the course's descriptive data (ownership `doctor`).
    description: text("description").notNull().default(""),
    academicHours: integer("academic_hours").notNull().default(0),
    documentKind: learningDocumentKind("document_kind")
      .notNull()
      .default("certificate"),
    documentPrerequisites: text("document_prerequisites").notNull().default(""),
    /** 023 EARS-22 — an optional partner of the 032 organisation registry. */
    partnerOrganisationId: uuid("partner_organisation_id").references(
      () => organisations.id,
    ),
    /** 023 EARS-1 — the course's place in its school (school order); a create appends. */
    position: integer("position").notNull().default(0),
    ...versioned,
  },
  (t) => [
    index("learning_courses_school_idx").on(t.schoolId, t.position),
    check("learning_courses_academic_hours_min", sql`${t.academicHours} >= 0`),
  ],
);

/** EARS-1 — a course's ordered modules. Ownership `doctor`. */
export const learningModules = pgTable(
  "learning_modules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => learningCourses.id),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    /** 023 EARS-1 — the module's club: an optional 020 event (ownership `doctor`). */
    clubEventId: uuid("club_event_id").references(() => events.id, {
      onDelete: "set null",
    }),
    ...versioned,
  },
  (t) => [index("learning_modules_course_idx").on(t.courseId, t.position)],
);

/** EARS-31 — a step as the doctors saw it: what the evaluator reads of one. */
export interface LearningSeenStep {
  id: string;
  type: string;
  title: string;
  durationMin: number;
  payload: Record<string, unknown>;
}

/** EARS-1 — a module's ordered lessons; the lesson is the funding unit (ADR-0016 §4). Ownership `doctor`. */
export const learningLessons = pgTable(
  "learning_lessons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => learningModules.id),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    teaser: text("teaser").notNull().default(""),
    state: learningState("state").notNull().default("draft"),
    /**
     * EARS-62 — when the lesson was first published. From then on its required
     * events count toward the course, also WHILE it is unpublished for an edit.
     * An unpublish on a course never published clears it: nobody saw the lesson.
     */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    /**
     * EARS-31 — the steps as the doctors last saw them, in path order: written
     * by the unpublish, cleared by the publish. A rule change saved WHILE the
     * lesson is hidden is judged on them, whatever the edit makes of the lesson.
     * NULL on a hidden lesson: unpublished before the column, judged on its live
     * steps.
     */
    seenSteps: jsonb("seen_steps").$type<LearningSeenStep[]>(),
    ...versioned,
  },
  (t) => [index("learning_lessons_module_idx").on(t.moduleId, t.position)],
);

/**
 * EARS-1, EARS-2 — a lesson's ordered steps. `type` is an element-type name of
 * the `@ds/learning` catalog (code, so not a DB enum); `payload` is validated by
 * that type's schema on write. A removed step keeps its row (its facts point
 * at it) and leaves the composition. Ownership `doctor`.
 */
export const learningSteps = pgTable(
  "learning_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => learningLessons.id),
    position: integer("position").notNull(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    durationMin: integer("duration_min").notNull(),
    payload: jsonb("payload").notNull().default({}),
    partnerOrganisationId: uuid("partner_organisation_id").references(
      () => organisations.id,
    ),
    companion: boolean("companion").notNull().default(false),
    /**
     * A `video` step's source — the 006 provider abstraction reused verbatim,
     * exactly as `event_recordings` (014): the provider and its provider-scoped
     * id. The API never fetches what it points at and stores no media bytes.
     */
    provider: streamProvider("provider"),
    embedRef: text("embed_ref"),
    /**
     * A `download` step's file under the 012 media contract: the
     * server-generated object key of the uploaded file (a registered media
     * slot), its content type and size. Never client input, never served raw —
     * the doctor's gated step read signs it (EARS-22).
     */
    mediaRef: text("media_ref"),
    mediaContentType: text("media_content_type"),
    mediaSizeBytes: integer("media_size_bytes"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    ...versioned,
  },
  (t) => [
    index("learning_steps_lesson_idx").on(t.lessonId, t.position),
    check("learning_steps_duration_positive", sql`${t.durationMin} > 0`),
    check(
      "learning_steps_source_pair",
      sql`(${t.provider} IS NULL) = (${t.embedRef} IS NULL)`,
    ),
  ],
);

/** EARS-56, EARS-62 — how an event of a lesson counts: `required` toward the course alone. */
export const learningEventParticipation = pgEnum(
  "learning_event_participation",
  ["optional", "required"],
);

/**
 * EARS-56 — an existing event as a part of a lesson, never a step: no field of
 * the event is copied and its visibility to doctors is computed on each read
 * (EARS-58). A write checks and bumps the lesson's `version`. Ownership `doctor`.
 */
export const learningLessonEvents = pgTable(
  "learning_lesson_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => learningLessons.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    /** The order among the lesson's events; the lesson's version serialises its writes. */
    position: integer("position").notNull(),
    participation: learningEventParticipation("participation")
      .notNull()
      .default("optional"),
    /**
     * EARS-63 — this row is a substitute: participation in its event meets the
     * requirement of the named row, a required one of the same lesson that is
     * itself no substitute (the write checks it). A substitute is `required`
     * and adds no requirement of its own.
     */
    substituteForId: uuid("substitute_for_id").references(
      (): AnyPgColumn => learningLessonEvents.id,
      { onDelete: "restrict" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("learning_lesson_events_lesson_event_key").on(t.lessonId, t.eventId),
    index("learning_lesson_events_event_idx").on(t.eventId),
    check(
      "learning_lesson_events_substitute",
      sql`${t.substituteForId} IS NULL OR (${t.participation} = 'required' AND ${t.substituteForId} <> ${t.id})`,
    ),
  ],
);

/**
 * A test (024-design §2 «Tests»): a lesson's entry or exit test, attached to its
 * `test` step, or the test-out test of a lesson (EARS-20), which is no step of
 * it. `id` is the id of what the test belongs to, so a step's test keeps the
 * step's id in stored questions, attempts and facts. Ownership `doctor`.
 */
export const learningTests = pgTable(
  "learning_tests",
  {
    id: uuid("id")
      .generatedAlwaysAs(sql`COALESCE("step_id", "scope_item")`)
      .primaryKey(),
    stepId: uuid("step_id")
      .unique()
      .references(() => learningSteps.id),
    kind: text("kind").notNull(),
    /** The lesson a test-out test passes; null for a step's test. */
    scopeItem: uuid("scope_item")
      .unique()
      .references(() => learningLessons.id),
    ...versioned,
  },
  (t) => [
    check(
      "learning_tests_kind",
      sql`${t.kind} IN ('entry', 'exit', 'test-out')`,
    ),
    check(
      "learning_tests_owner",
      sql`CASE WHEN ${t.kind} = 'test-out' THEN ${t.scopeItem} IS NOT NULL AND ${t.stepId} IS NULL ELSE ${t.stepId} IS NOT NULL AND ${t.scopeItem} IS NULL END`,
    ),
  ],
);

/** A test's questions; corrective material per question (EARS-19, #4014). Ownership `doctor`. */
export const learningQuestions = pgTable(
  "learning_questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    testId: uuid("test_id")
      .notNull()
      .references(() => learningTests.id),
    position: integer("position").notNull(),
    /** EARS-32 — the question format; NULL (stored before the formats) reads as `choice`. */
    format: text("format").$type<
      "choice" | "multi" | "statement" | "order" | "match" | "image-choice"
    >(),
    /** EARS-32 — the optional context line above the text. */
    context: text("context"),
    text: text("text").notNull(),
    /** `statement` only — the statement's truth value; never reaches a doctor before submission. */
    statementTrue: boolean("statement_true"),
    /** `image-choice` only — the 012 media object key of the question image. */
    mediaRef: text("media_ref"),
    /** `image-choice` only — the image's alt text, uploaded with it. */
    mediaAlt: text("media_alt"),
    correctiveStepId: uuid("corrective_step_id").references(
      () => learningSteps.id,
    ),
    correctiveText: text("corrective_text"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("learning_questions_test_idx").on(t.testId, t.position)],
);

/** A question's options; `correct` never reaches a doctor (EARS-18). Ownership `doctor`. */
export const learningOptions = pgTable(
  "learning_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => learningQuestions.id),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    correct: boolean("correct").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("learning_options_question_idx").on(t.questionId, t.position)],
);

/** EARS-32 — an `order` question's items; `position` is the correct order. Ownership `doctor`. */
export const learningQuestionItems = pgTable(
  "learning_question_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => learningQuestions.id),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("learning_question_items_question_idx").on(t.questionId, t.position),
  ],
);

/** EARS-32 — a `match` question's pairs, in the author's order. Ownership `doctor`. */
export const learningQuestionPairs = pgTable(
  "learning_question_pairs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => learningQuestions.id),
    position: integer("position").notNull(),
    leftText: text("left_text").notNull(),
    rightText: text("right_text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("learning_question_pairs_question_idx").on(t.questionId, t.position),
  ],
);

/** EARS-9 — a preset as data, seeded with three rows by 0065. Ownership `admin-only`. */
export const learningPresets = pgTable("learning_presets", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(),
  values: jsonb("values").notNull(),
  ...versioned,
});

/**
 * EARS-5 — one rule layer per scope; `values` a partial map of setting keys,
 * the platform row (`scope_id = 'platform'`) holding every key. Ownership
 * `admin-only`.
 */
export const learningRuleLayers = pgTable(
  "learning_rule_layers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scopeKind: text("scope_kind").notNull(),
    scopeId: text("scope_id").notNull(),
    values: jsonb("values").notNull().default({}),
    appliedPresetId: uuid("applied_preset_id").references(
      () => learningPresets.id,
    ),
    ...versioned,
  },
  (t) => [
    unique("learning_rule_layers_scope_key").on(t.scopeKind, t.scopeId),
    check(
      "learning_rule_layers_scope_kind",
      sql`${t.scopeKind} IN ('platform', 'school', 'course', 'module', 'lesson', 'step')`,
    ),
  ],
);

/** EARS-31 (#4012) — one rule change on a published course. Ownership `admin-only`. */
export const learningRuleChanges = pgTable(
  "learning_rule_changes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * What the change is of: a scope's setting values, or (EARS-65) the
     * required events of a course — the course scope, `before` / `after`
     * holding its requirements, only the course's own completion re-judged.
     */
    subject: text("subject").notNull().default("settings"),
    scopeKind: text("scope_kind").notNull(),
    scopeId: text("scope_id").notNull(),
    before: jsonb("before").notNull(),
    after: jsonb("after").notNull(),
    earnedProgress: text("earned_progress").notNull(),
    actorSub: text("actor_sub"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    // EARS-31 — set when the after-commit recompute of the affected doctors
    // finished; a change left NULL (an interrupted run) is resumed on boot.
    recomputedAt: timestamp("recomputed_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "learning_rule_changes_earned",
      sql`${t.earnedProgress} IN ('keep', 'require-again')`,
    ),
    check(
      "learning_rule_changes_subject",
      sql`${t.subject} IN ('settings', 'required-events')`,
    ),
  ],
);

/**
 * EARS-10 — the append-only progress facts (ADR-0003 §2.7): a unique client or
 * server event id; a BEFORE UPDATE OR DELETE trigger raises (0065), except the
 * ADR-0009 erasure re-pointing of `person_id`. Ownership `doctor`.
 */
export const learningFacts = pgTable(
  "learning_facts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: text("event_id").notNull(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(),
    stepId: uuid("step_id").references(() => learningSteps.id),
    itemRef: uuid("item_ref"),
    data: jsonb("data").notNull().default({}),
    source: text("source").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("learning_facts_person_idx").on(t.personId, t.recordedAt),
    // EARS-10 — a client event id is deduplicated per person: one doctor's id
    // can never collide with (and silently drop) another doctor's fact.
    unique("learning_facts_person_event_key").on(t.personId, t.eventId),
    check(
      "learning_facts_source",
      sql`${t.source} IN ('web', 'app', 'system')`,
    ),
  ],
);

/** EARS-18 — an attempt in progress until it is submitted. Ownership `doctor`. */
export const learningAttempts = pgTable(
  "learning_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    testId: uuid("test_id")
      .notNull()
      .references(() => learningTests.id),
    questionIds: jsonb("question_ids").notNull(),
    /**
     * EARS-33 — the served record: per drawn question each opaque served id with
     * the row it stands for, in served order. NULL = started before the formats
     * (answers name the stored option row ids).
     */
    presented: jsonb("presented"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    index("learning_attempts_person_test_idx").on(
      t.personId,
      t.testId,
      t.startedAt,
    ),
  ],
);

/** EARS-11 — the rebuildable status projection, used to detect transitions (EARS-12). Ownership `doctor`. */
export const learningNodeStatus = pgTable(
  "learning_node_status",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    itemKind: text("item_kind").notNull(),
    itemId: uuid("item_id").notNull(),
    status: text("status").notNull(),
    since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
    causeKind: text("cause_kind").notNull(),
    causeId: text("cause_id"),
    // EARS-24 — the rule change that moved this item: written by the save
    // that records the change (not by its recompute). An item it moved off
    // done keeps it through every later transition until done again; an item
    // it only locked again (`reason_while_locked`) keeps it while locked.
    reasonRuleChangeId: uuid("reason_rule_change_id").references(
      () => learningRuleChanges.id,
    ),
    reasonWhileLocked: boolean("reason_while_locked").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.itemId] }),
    check(
      "learning_node_status_cause",
      sql`${t.causeKind} IN ('fact', 'rule-change')`,
    ),
  ],
);

/** EARS-23 (#4013) — one rating per doctor and lesson. Ownership `doctor`. */
export const learningLessonRatings = pgTable(
  "learning_lesson_ratings",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => learningLessons.id),
    stars: integer("stars").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.lessonId] }),
    check("learning_lesson_ratings_stars", sql`${t.stars} BETWEEN 1 AND 5`),
  ],
);

/** EARS-23 (#4013) — a doctor's feedback on a partner's step. Ownership `doctor`. */
export const learningFeedback = pgTable("learning_feedback", {
  id: uuid("id").defaultRandom().primaryKey(),
  personId: uuid("person_id")
    .notNull()
    .references(() => users.id),
  stepId: uuid("step_id")
    .notNull()
    .references(() => learningSteps.id),
  text: text("text").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

/** 023 EARS-18, EARS-19 — a graduate review's moderation state (023-design §7). */
export const learningReviewState = pgEnum("learning_review_state", [
  "pending",
  "published",
  "rejected",
]);

/**
 * 023 EARS-18…EARS-20 (#4021) — a graduate's review of a course, one per doctor
 * and course. Every change by the doctor returns it to `pending` under a new
 * `version`, so staff publish only the text they read. Ownership `doctor`;
 * `state` is `admin-only` until published.
 */
export const learningReviews = pgTable(
  "learning_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id),
    courseId: uuid("course_id")
      .notNull()
      .references(() => learningCourses.id),
    stars: integer("stars").notNull(),
    text: text("text").notNull(),
    state: learningReviewState("state").notNull().default("pending"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The admin session's subject that published or rejected it. */
    moderatedBySub: text("moderated_by_sub"),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("learning_reviews_person_course_key").on(t.personId, t.courseId),
    index("learning_reviews_course_state_idx").on(
      t.courseId,
      t.state,
      t.moderatedAt,
    ),
    index("learning_reviews_state_submitted_idx").on(t.state, t.submittedAt),
    check("learning_reviews_stars", sql`${t.stars} BETWEEN 1 AND 5`),
    check(
      "learning_reviews_moderated",
      sql`(${t.state} = 'pending') = (${t.moderatedAt} IS NULL)`,
    ),
  ],
);

// ── 024 §10 — lesson video on Kinescope (EARS-44…EARS-53, ADR-0017) ─────────
// Ownership `admin-only`: the masters and handoffs are the editors' and the
// integration's working records; no doctor read touches them.

/** EARS-45 — a master's own state; the handoff carries everything after `stored`. */
export const learningVideoMasterState = pgEnum("learning_video_master_state", [
  "uploading",
  "stored",
  "abandoned",
]);

/** EARS-47 — a handoff's state machine (024-design §10.2). */
export const learningVideoHandoffState = pgEnum(
  "learning_video_handoff_state",
  ["sending", "processing", "done", "error"],
);

/**
 * EARS-45 — the master of a `video` step (`part_id` null) or of a series part:
 * a server-generated object key under `video-masters/` in the private uploads
 * bucket, never published through the CDN. `id` is the `uploadId` the admin
 * sees; `multipart_upload_id` is the storage's own and never leaves the API.
 */
export const learningVideoMasters = pgTable(
  "learning_video_masters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stepId: uuid("step_id")
      .notNull()
      .references(() => learningSteps.id),
    partId: uuid("part_id"),
    objectKey: text("object_key").notNull().unique(),
    multipartUploadId: text("multipart_upload_id").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    declaredSizeBytes: bigint("declared_size_bytes", {
      mode: "number",
    }).notNull(),
    /** The stored object's size and storage ETag, read after the completion (§10.2 «ETag»). */
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    etag: text("etag"),
    state: learningVideoMasterState("state").notNull().default("uploading"),
    /** The admin session's subject that started the upload. */
    createdBySub: text("created_by_sub"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    storedAt: timestamp("stored_at", { withTimezone: true }),
  },
  (t) => [
    index("learning_video_masters_target_idx").on(
      t.stepId,
      t.partId,
      t.createdAt,
    ),
    index("learning_video_masters_state_idx").on(t.state),
  ],
);

/**
 * EARS-47 — one handoff of a stored master to Kinescope. `id` is the handoff
 * id `H`, sent as `X-Video-Title`; the row is committed before the POST. A
 * recorded `kinescope_video_id` always remains the handoff's video. The sweep
 * (EARS-49) leases a row through `lease_until` while it works it.
 */
export const learningVideoHandoffs = pgTable(
  "learning_video_handoffs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    masterId: uuid("master_id")
      .notNull()
      .references(() => learningVideoMasters.id),
    state: learningVideoHandoffState("state").notNull().default("sending"),
    kinescopeVideoId: text("kinescope_video_id").unique(),
    /** The last POST's outcome was not learnt: never POST again before the title search. */
    outcomeUnknown: boolean("outcome_unknown").notNull().default(false),
    /** `refused | processing-failed | gave-up` (`LearningVideoErrorReasonSchema`). */
    errorReason: text("error_reason"),
    /** The provider's own wording of a refusal, for the operator; never shown to an editor. */
    errorDetail: text("error_detail"),
    durationSec: integer("duration_sec"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("learning_video_handoffs_master_idx").on(t.masterId, t.createdAt),
    index("learning_video_handoffs_state_idx").on(t.state, t.finishedAt),
    check(
      "learning_video_handoffs_error_reason",
      sql`(${t.state} = 'error') = (${t.errorReason} IS NOT NULL)`,
    ),
  ],
);

export type LearningVideoMasterRow = typeof learningVideoMasters.$inferSelect;
export type LearningVideoHandoffRow = typeof learningVideoHandoffs.$inferSelect;

export type LearningSchoolRow = typeof learningSchools.$inferSelect;
export type LearningCourseRow = typeof learningCourses.$inferSelect;
export type LearningModuleRow = typeof learningModules.$inferSelect;
export type LearningLessonRow = typeof learningLessons.$inferSelect;
export type LearningStepRow = typeof learningSteps.$inferSelect;
export type LearningReviewRow = typeof learningReviews.$inferSelect;
export type LearningMentoringRequestRow =
  typeof learningMentoringRequests.$inferSelect;
export type LearningFactRow = typeof learningFacts.$inferSelect;
