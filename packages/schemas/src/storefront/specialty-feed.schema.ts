import { z } from "zod";

import { DoctorEventCardSchema } from "../events/doctor-event-card.schema.js";
import {
  LearningCourseDocumentSchema,
  LearningCourseProgressSchema,
} from "../learning/doctor.js";
import { SpecialtyRefSchema } from "../specialties/specialties.schema.js";

/**
 * 018 EARS-1 / LD-1 (#1496) — the specialty feed envelope, and 018 EARS-4
 * (#1499) — its nearest-events read (018-design §7).
 *
 * ## The feed is additive by content type (LD-1)
 *
 * `FEED_BLOCK_ORDER` is the F-018-1 order of EVERY block the feed can ever
 * carry — a server-side constant, identical for every viewer of a specialty,
 * with no ranking input. `blocks` lists only the CONNECTED ones, in that
 * relative order. A type that is not connected has no entry at all: it is not
 * a member of {@link FeedBlockKindSchema} until the Issue that connects it adds
 * it there, so an envelope naming it is REJECTED by this schema rather than
 * rendered as a placeholder. Connecting a type is: add its kind to the enum,
 * add it to `CONNECTED_FEED_BLOCKS`, ship its read (or, for envelope-carried
 * copy such as the EARS-7 value block, its union member) — no other block
 * moves.
 *
 * Every object is `.strict()`: a ranking score, a weighting or a
 * personalisation flag added upstream fails here (EARS-1).
 */

/**
 * The full F-018-1 order (018-design §1, blocks 1–7). Not every entry is
 * connected; this is the position table a connected block takes.
 */
export const FEED_BLOCK_ORDER = [
  "events",
  "schools",
  "lessons",
  "value",
  "adjacent",
  "leaderboard",
  "communities",
] as const;
export type FeedBlockPosition = (typeof FEED_BLOCK_ORDER)[number];

/**
 * The content types connected on the platform today: the nearest events
 * (EARS-4), the schools and courses of 023 (EARS-5), the lessons of 024
 * (EARS-6), «Зачем это мне» (EARS-7) and the adjacent areas (EARS-8);
 * leaderboard/communities join when 022 / 027 connect their content.
 */
export const CONNECTED_FEED_BLOCKS = [
  "events",
  "schools",
  "lessons",
  "value",
  "adjacent",
] as const satisfies readonly FeedBlockPosition[];
export const FeedBlockKindSchema = z.enum(CONNECTED_FEED_BLOCKS);
export type FeedBlockKind = z.infer<typeof FeedBlockKindSchema>;

/**
 * The connected kinds filled by a read of their own. A kind outside this list
 * travels inside the envelope (018-design §1: the value block is editorial
 * copy with no independent read and no error state).
 */
export const READ_FEED_BLOCKS = [
  "events",
  "schools",
  "lessons",
  "adjacent",
] as const satisfies readonly FeedBlockKind[];
export type FeedReadBlockKind = (typeof READ_FEED_BLOCKS)[number];

/**
 * A read-backed block: its kind and the read that fills it — the page reads
 * each block on its own (LD-7), so one failing block never takes its siblings
 * down.
 */
export const FeedReadBlockSchema = z
  .object({
    kind: z.enum(READ_FEED_BLOCKS),
    /** The block's own read, relative to the API base (`/v1/storefront/feed/{code}/events`). */
    read: z.string().min(1),
  })
  .strict();
export type FeedReadBlock = z.infer<typeof FeedReadBlockSchema>;

/** 018 EARS-7 — the three things the doctor gets (018-requirements scope). */
export const FEED_VALUE_ITEM_COUNT = 3;

export const FeedValueItemSchema = z
  .object({ title: z.string().min(1), body: z.string().min(1) })
  .strict();
export type FeedValueItem = z.infer<typeof FeedValueItemSchema>;

/**
 * 018 EARS-7 — «Зачем это мне» (018-design `ValueBlock`): the three items and
 * nothing else. Strict on purpose: LD-9 allows no payer, marking or
 * attribution beside the items, so a key carrying one is refused here rather
 * than filtered by the page.
 */
export const FeedValueBlockSchema = z
  .object({
    kind: z.literal("value"),
    items: z.array(FeedValueItemSchema).length(FEED_VALUE_ITEM_COUNT),
  })
  .strict();
export type FeedValueBlock = z.infer<typeof FeedValueBlockSchema>;
/** The editorial content of the value block, as its source supplies it. */
export type FeedValueContent = Omit<FeedValueBlock, "kind">;

/** One connected block of the feed, discriminated by its kind. */
export const FeedBlockSchema = z.discriminatedUnion("kind", [
  FeedReadBlockSchema,
  FeedValueBlockSchema,
]);
export type FeedBlock = z.infer<typeof FeedBlockSchema>;

/** The F-018-1 constant of LD-1 — «Б, сначала прийти». */
export const SPECIALTY_FEED_ORDER = "events-first" as const;

export const SpecialtyFeedSchema = z
  .object({
    specialty: SpecialtyRefSchema,
    blocks: z.array(FeedBlockSchema),
    order: z.literal(SPECIALTY_FEED_ORDER),
    /**
     * Who is reading. The session only changes card state and `viewer` — never
     * which blocks exist or their order (018-design §7). The leaderboard
     * consent flag joins with the leaderboard block (EARS-9, 022's consent),
     * not before: it has no source until then.
     */
    viewer: z.object({ loggedIn: z.boolean() }).strict(),
  })
  .strict();
export type SpecialtyFeed = z.infer<typeof SpecialtyFeedSchema>;

/**
 * How many nearest events the block shows. The block is a front door into
 * 019's events feed, not a second events feed (EARS-4): «Все события по
 * специальности →» carries the reader on.
 */
export const FEED_EVENTS_LIMIT = 3;

/**
 * How many published courses the schools block carries, all after its FIRST
 * school (018 EARS-5). LD-3: a block's depth is fixed and lives in one place in
 * the feed's read contract, and schools hand depth on to the surface that owns
 * it — every open school is its own card into its 023 school screen, where all
 * its courses are; a later school carries no course item on the feed.
 */
export const FEED_SCHOOL_COURSES_LIMIT = 1;

/**
 * 018 EARS-4 — the nearest events of a specialty. Each item is 019's ONE event
 * card payload (`DoctorEventCardSchema`, the `PublicEventSummary` of 019's
 * Event Model): `signUpCount` is `null` for an event whose «Скрыть число
 * записавшихся» option is on (019 EARS-19), `format` is the card's delivery
 * mode (an offline meet-up is the `offline` format of the same card), and
 * `nmo` is an attribute of the event only.
 */
export const FeedEventsSchema = z
  .object({
    items: z.array(DoctorEventCardSchema).max(FEED_EVENTS_LIMIT),
    /** The 019 events feed scoped to this specialty. */
    allEventsHref: z.string().min(1),
  })
  .strict();
export type FeedEvents = z.infer<typeof FeedEventsSchema>;

/**
 * 018 EARS-8 — one adjacent area: the adjacent SPECIALTY whose feed the entry
 * opens, labelled with the adjacent direction it was reached through. A feed
 * exists per closed-book specialty only (`/feed/{code}`), so the entry is a
 * specialty reached over managed rows — chosen specialty → its own directions
 * (`direction_specialties`) → their adjacent directions (`direction_adjacency`)
 * → the specialties linked to those (`direction_specialties`). `direction` is
 * that managed-row trace; there is no likeness score of any kind, and the
 * strict objects refuse one added upstream.
 */
export const AdjacentAreaSchema = z
  .object({
    specialty: SpecialtyRefSchema,
    direction: z
      .object({
        id: z.string().min(1),
        slug: z.string().min(1),
        title: z.string().min(1),
      })
      .strict(),
    /** The adjacent specialty's own feed — {@link specialtyFeedPath}. */
    feedHref: z.string().min(1),
  })
  .strict();
export type AdjacentArea = z.infer<typeof AdjacentAreaSchema>;

/**
 * 018 EARS-8 — the `AdjacentAreas` read of `GET /v1/storefront/feed/{code}/adjacent`
 * (018-design §7). Empty for «Другое» and for a specialty with no adjacency
 * row: the block then says so rather than disappearing.
 */
export const AdjacentAreasSchema = z
  .object({ items: z.array(AdjacentAreaSchema) })
  .strict();
export type AdjacentAreas = z.infer<typeof AdjacentAreasSchema>;

/**
 * 018 EARS-5 (#1500) — one school of the schools-and-courses block: an open
 * school (023: a published school holding a published course) as the doctor's
 * end product. Its counts are 023's — published courses and their published
 * lessons. No project, project id, price or partner news has a field here, and
 * the strict object refuses one added upstream.
 */
export const FeedSchoolItemSchema = z
  .object({
    kind: z.literal("school"),
    slug: z.string().min(1),
    title: z.string().min(1),
    description: z.string(),
    courseCount: z.number().int().nonnegative(),
    lessonCount: z.number().int().nonnegative(),
    /** The doctor-host school screen (023) — {@link doctorSchoolPath}. */
    href: z.string().min(1),
  })
  .strict();
export type FeedSchoolItem = z.infer<typeof FeedSchoolItemSchema>;

/**
 * 018 EARS-5 — one published course of an open school, counted in lessons
 * (023 D13): `lessonCount` is the course's published lessons — what the
 * doctor can take.
 * `state` is the signed-in doctor's 023 course state from the 024 evaluator,
 * null for a guest. The card fields are the 023 course read's
 * (`LearningSchoolCourse`: `document`, `nextLessonNumber` included), so the
 * one `@ds/learning` course card draws the same course alike on the feed and
 * on its school screen.
 */
export const FeedCourseItemSchema = z
  .object({
    kind: z.literal("course"),
    slug: z.string().min(1),
    title: z.string().min(1),
    description: z.string(),
    school: z
      .object({ slug: z.string().min(1), title: z.string().min(1) })
      .strict(),
    lessonCount: z.number().int().nonnegative(),
    academicHours: z.number().int().nonnegative(),
    /** 023 EARS-1 — the document the course leads to and what it needs. */
    document: LearningCourseDocumentSchema,
    /** 023 EARS-22 — the course partner's public name; null when not shown. */
    partner: z
      .object({ name: z.string().min(1) })
      .strict()
      .nullable(),
    state: LearningCourseProgressSchema.nullable(),
    /**
     * WHILE `state` is `started`, the course-wide ordinal (from 1) of the
     * lesson holding the doctor's current step (023-design §4); null otherwise.
     */
    nextLessonNumber: z.number().int().positive().nullable(),
    /** The doctor-host course path (024) — {@link doctorCoursePath}. */
    href: z.string().min(1),
  })
  .strict();
export type FeedCourseItem = z.infer<typeof FeedCourseItemSchema>;

/** One item of the schools-and-courses block. */
export const FeedSchoolsItemSchema = z.discriminatedUnion("kind", [
  FeedSchoolItemSchema,
  FeedCourseItemSchema,
]);
export type FeedSchoolsItem = z.infer<typeof FeedSchoolsItemSchema>;

/**
 * 018 EARS-5 / LD-4 — a school in preparation («Готовится»): a published
 * school with no published course yet (023's `soon`). `soonNote` is the
 * school's own expected-date text — data, never fixed copy (023).
 */
export const FeedSchoolRefSchema = z
  .object({
    slug: z.string().min(1),
    title: z.string().min(1),
    soonNote: z.string().nullable(),
    href: z.string().min(1),
  })
  .strict();
export type FeedSchoolRef = z.infer<typeof FeedSchoolRefSchema>;

/**
 * 018 EARS-5 — the `FeedSchools` read of `GET /v1/storefront/feed/{code}/schools`
 * (018-design §7): every open school of the specialty's own directions in read
 * order, the FIRST followed by at most {@link FEED_SCHOOL_COURSES_LIMIT} of its
 * published courses in school order (LD-3 — the others' courses are on their
 * school screens), and every school in preparation. Both empty for «Другое» and for a specialty no school reaches:
 * the block then states so rather than disappearing (018-design §3).
 */
export const FeedSchoolsSchema = z
  .object({
    items: z.array(FeedSchoolsItemSchema),
    preparing: z.array(FeedSchoolRefSchema),
  })
  .strict();
export type FeedSchools = z.infer<typeof FeedSchoolsSchema>;

/**
 * 018 EARS-6 — the reader's state of the lesson of the day. `gate` is the
 * anonymous reader's marker: a lesson requires an account (023 EARS-8), so the
 * card says «нужна регистрация» (LD-8). `started` / `done` are the signed-in
 * doctor's, `null` a signed-in doctor's with no progress in the lesson.
 */
export const FeedLessonStateSchema = z.enum(["gate", "started", "done"]);
export type FeedLessonState = z.infer<typeof FeedLessonStateSchema>;

/**
 * 018 EARS-6 (#1501) — the lesson of the day: the lesson's public metadata
 * (024 EARS-22), the same for every reader of the specialty; only `state`
 * differs. No step title, step body or media has a field here, so the read
 * cannot carry the gated payload to anyone (LD-8).
 */
export const FeedLessonOfTheDaySchema = z
  .object({
    /** The Moscow calendar day (`YYYY-MM-DD`) this lesson is chosen for. */
    date: z.iso.date(),
    id: z.uuid(),
    title: z.string().min(1),
    /** The lesson's length: the sum of its steps' minutes, as on the course path. */
    durationMin: z.number().int().nonnegative(),
    course: z
      .object({ slug: z.string().min(1), title: z.string().min(1) })
      .strict(),
    school: z
      .object({ slug: z.string().min(1), title: z.string().min(1) })
      .strict(),
    state: FeedLessonStateSchema.nullable(),
    /** The lesson's first step (023 EARS-21) — {@link doctorStepPath}. */
    href: z.string().min(1),
  })
  .strict();
export type FeedLessonOfTheDay = z.infer<typeof FeedLessonOfTheDaySchema>;

/**
 * 018 EARS-6 — the `FeedLessons` read of `GET /v1/storefront/feed/{code}/lessons`
 * (018-design §7). `lessonOfTheDay` is null when no lesson qualifies, «Другое»
 * included: the block then says so rather than disappearing.
 */
export const FeedLessonsSchema = z
  .object({ lessonOfTheDay: FeedLessonOfTheDaySchema.nullable() })
  .strict();
export type FeedLessons = z.infer<typeof FeedLessonsSchema>;

/** The doctor-host path of a school screen (023). */
export function doctorSchoolPath(schoolSlug: string): string {
  return `/schools/${encodeURIComponent(schoolSlug)}`;
}

/** The doctor-host path of a course — its learner path (024). */
export function doctorCoursePath(courseSlug: string): string {
  return `/courses/${encodeURIComponent(courseSlug)}`;
}

/** The doctor-host path of a lesson step; a lesson link opens its first step (023 EARS-21). */
export function doctorStepPath(courseSlug: string, stepId: string): string {
  return `${doctorCoursePath(courseSlug)}/steps/${encodeURIComponent(stepId)}`;
}

/** The block reads of the envelope, by kind — one place mints the path. */
export function specialtyFeedBlockRead(
  specialtyCode: string,
  kind: FeedReadBlockKind,
): string {
  return `/v1/storefront/feed/${encodeURIComponent(specialtyCode)}/${kind}`;
}

/**
 * The connected blocks of a specialty's feed, in the F-018-1 relative order.
 * Read-backed kinds get their read; the envelope-carried kinds take the
 * content their caller supplies, so this stays the one place the order lives.
 */
export function specialtyFeedBlocks(
  specialtyCode: string,
  content: { value: FeedValueContent },
): FeedBlock[] {
  return FEED_BLOCK_ORDER.filter((kind): kind is FeedBlockKind =>
    (CONNECTED_FEED_BLOCKS as readonly string[]).includes(kind),
  ).map((kind): FeedBlock => {
    switch (kind) {
      case "value":
        return { kind, items: content.value.items };
      case "events":
      case "schools":
      case "lessons":
      case "adjacent":
        return { kind, read: specialtyFeedBlockRead(specialtyCode, kind) };
    }
  });
}

/** The 019 events feed narrowed to one specialty — the EARS-4 link-out. */
export function specialtyEventsHref(specialtyCode: string): string {
  return `/events?specialty=${encodeURIComponent(specialtyCode)}`;
}

/** The doctor-host path of a specialty's feed. */
export function specialtyFeedPath(specialtyCode: string): string {
  return `/feed/${encodeURIComponent(specialtyCode)}`;
}
