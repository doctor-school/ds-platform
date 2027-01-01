// 024 EARS-56/58 (#4839) — the events inside the long paths' lessons.
//
// The first modules of the 12-module path are the lessons a reviewer opens
// (`GOLDEN_LESSON_EVENT_DEMO`): none, one, three and twelve events, every state
// a doctor meets, and one lesson whose three events doctors do not see, so the
// admin shows a reason beside each. Behind them, and down the 30-module path,
// most lessons carry none, some one, some three, and one carries 22.
//
// The rows point at events the dataset already holds: the volume эфиры by
// ordinal. A grid ordinal keeps its week, format and audience at every pin, and
// only ordinals away from «now» are named, so a relation keeps its event and
// its state when a slot is seeded again. The events with no match there are
// `golden.lessonEvents`.
//
// EARS-62–64 (#4880) — the required events. The worker-pool doctors have passed
// modules 1–4 of that path, so module 4 (`GOLDEN_REQUIRED_EVENT_DEMO`) shows
// every state of a requirement on lessons already done; the course they have
// finished in the therapy school (`GOLDEN_REQUIRED_EVENT_LEFT`) has one required
// event ahead, so its document waits for that event alone.

import type { NewAuditLedgerRow } from "../../schema/audit-ledger.js";
import type { NewEvent } from "../../schema/events.js";
import type {
  learningFacts,
  learningLessonEvents,
} from "../../schema/learning.js";
import type { NewRegistration } from "../../schema/registrations.js";
import {
  golden,
  goldenLearningVolumeOrdinal,
  goldenUuid,
  GOLDEN_GROUP,
  SEED_EVENT_KINDS,
} from "./ids.js";
import {
  GOLDEN_LEARNING_PATH_COURSES,
  goldenLearningPathLessonCount,
} from "./learning-path-volume.js";
import {
  GOLDEN_VOLUME_FACT_COURSES,
  goldenVolumeLessonCount,
} from "./learning-volume.js";
import { shiftFromNow } from "./now.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";

export type GoldenLessonEvent = typeof learningLessonEvents.$inferInsert & {
  id: string;
};

const volumeEventId = (index: number): string =>
  goldenUuid(GOLDEN_GROUP.events, GOLDEN_VOLUME_ORDINAL_BASE + index);

/** The lesson ids of `learning-path-volume.ts`; `course`, `module`, `lesson` count from 0. */
const lessonOrdinalOf = (course: number, module: number, lesson: number) =>
  ((5001 + course) * 100 + module + 1) * 10 + lesson + 1;

/**
 * The lessons of the 12-module path a reviewer opens, by what their events show.
 * `module` and `lesson` are positions: the lesson within its module, from 1.
 */
export const GOLDEN_LESSON_EVENT_DEMO = Object.freeze({
  /** An upcoming webinar, the offline seminar with the very long title, a past one with a recording. */
  three: {
    module: 1,
    lesson: 1,
    eventIds: [
      volumeEventId(456),
      golden.lessonEvents.longTitle.id,
      volumeEventId(270),
    ],
  },
  /** On air now. */
  live: { module: 1, lesson: 2, eventIds: [golden.events.live.id] },
  none: { module: 2, lesson: 1, eventIds: [] },
  /** The offline congress. */
  congress: {
    module: 2,
    lesson: 2,
    eventIds: [golden.events.doctorCongress.id],
  },
  /** Four past (the third without a recording), then eight upcoming of every format. */
  many: {
    module: 2,
    lesson: 3,
    eventIds: [240, 266, 269, 271, 442, 454, 457, 458, 533, 534, 535, 536].map(
      volumeEventId,
    ),
  },
  /** A draft, a hidden and an experts-only one: doctors see none of them. */
  unseen: {
    module: 3,
    lesson: 1,
    eventIds: [
      volumeEventId(525),
      volumeEventId(445),
      golden.events.upcoming.id,
    ],
  },
  /** Its time has passed while it is still `published`; cancelled after its publication. */
  overtaken: {
    module: 3,
    lesson: 2,
    eventIds: [
      golden.lessonEvents.passedPublished.id,
      golden.lessonEvents.cancelled.id,
    ],
  },
} satisfies Record<
  string,
  { module: number; lesson: number; eventIds: string[] }
>);

/** One event of a lesson: required unless it says otherwise; `substituteFor` is an index in the lesson. */
interface RequiredEventDemo {
  eventId: string;
  participation?: "optional";
  substituteFor?: number;
}

/** The lessons of module 4 of the same path, in order: what an event the course requires shows. */
export const GOLDEN_REQUIRED_EVENT_DEMO = Object.freeze({
  /** Ahead; attended by the worker-pool doctors; an optional one beside them. */
  counted: {
    module: 4,
    lesson: 1,
    events: [
      { eventId: volumeEventId(456) },
      { eventId: golden.lessonEvents.attended.id },
      { eventId: volumeEventId(270), participation: "optional" },
    ],
  },
  /** Passed and missed: with nothing in its place, then with a substitute ahead. */
  missed: {
    module: 4,
    lesson: 2,
    events: [
      { eventId: volumeEventId(269) },
      { eventId: volumeEventId(271) },
      { eventId: volumeEventId(457), substituteFor: 1 },
    ],
  },
  /** Cancelled: with nothing in its place, then with a replacement marked. */
  cancelled: {
    module: 4,
    lesson: 3,
    events: [
      { eventId: golden.lessonEvents.cancelled.id },
      { eventId: golden.lessonEvents.replaced.id },
    ],
  },
} satisfies Record<
  string,
  { module: number; lesson: number; events: RequiredEventDemo[] }
>);

const THERAPY_SCHOOL = 3;
/**
 * EARS-64 — the course of the therapy school the worker-pool doctors finished
 * (`GOLDEN_VOLUME_FACT_COURSES.done`), its last lesson requiring an event ahead:
 * every lesson done, the document waiting for one event.
 */
export const GOLDEN_REQUIRED_EVENT_LEFT = Object.freeze({
  courseId: goldenUuid(
    GOLDEN_GROUP.learningCourses,
    goldenLearningVolumeOrdinal(
      THERAPY_SCHOOL,
      GOLDEN_VOLUME_FACT_COURSES.done,
    ),
  ),
  lessonOrdinal: goldenLearningVolumeOrdinal(
    THERAPY_SCHOOL,
    GOLDEN_VOLUME_FACT_COURSES.done,
    goldenVolumeLessonCount(GOLDEN_VOLUME_FACT_COURSES.done) - 1,
  ),
  eventId: volumeEventId(454),
});

const DEMO_MODULES = 3;
/** The lesson of the 30-module path at the canvas volume switch «22». */
const DENSE_LESSON = { course: 1, at: 40, events: 22 } as const;

/** How many events the `at`-th lesson of a long path carries outside the demo lessons. */
function lessonEventCount(course: number, at: number): number {
  if (course === DENSE_LESSON.course && at === DENSE_LESSON.at)
    return DENSE_LESSON.events;
  if (at % 6 === 1) return 1;
  return at % 6 === 4 ? 3 : 0;
}

/** The doctors' events of `golden.lessonEvents`. */
export function buildGoldenLessonOnlyEvents(
  now: Date,
  created: Date,
): NewEvent[] {
  const at = (days: number) => shiftFromNow(now, { days });
  const row = (
    ref: { id: string; slug: string },
    over: Pick<NewEvent, "title" | "startsAt" | "state" | "kindId"> &
      Partial<NewEvent>,
  ): NewEvent => ({
    id: ref.id,
    slug: ref.slug,
    school: "Doctor.School",
    durationMin: 90,
    description: "",
    specialties: ["Кардиология", "Терапия"],
    origin: "platform",
    participationFormat: "online",
    audience: "doctors",
    seatsLeft: null,
    version: 1,
    recordStatus: "active",
    createdAt: created,
    updatedAt: created,
    ...over,
  });
  return [
    row(golden.lessonEvents.passedPublished, {
      title: "Разбор клинических случаев: боль в грудной клетке",
      startsAt: at(-3),
      state: "published",
      kindId: SEED_EVENT_KINDS.vebinar.id,
      description:
        "Три случая с амбулаторного приёма: как отличить стенокардию от несердечной боли и когда вызывать скорую.",
    }),
    row(golden.lessonEvents.cancelled, {
      title: "Встреча клуба кардиологов: трудные решения в антикоагуляции",
      startsAt: at(10),
      state: "cancelled",
      cancelledFrom: "published",
      cancellationReason: "speaker",
      cancellationPublicText:
        "Встреча не состоится: ведущий эксперт не сможет приехать. Новую дату сообщим в расписании.",
      kindId: SEED_EVENT_KINDS.vstrechaKluba.id,
      participationFormat: "hybrid",
      venue: "Москва, тестовая площадка (эталон)",
      description:
        "Обсуждение случаев, в которых риск тромбоза и риск кровотечения одинаково высоки.",
      updatedAt: at(-1),
    }),
    row(golden.lessonEvents.longTitle, {
      title:
        "Очный семинар для кардиологов и терапевтов первичного звена: электрокардиография в трудных случаях — от блокад ножек пучка Гиса и преждевременного возбуждения желудочков до электролитных нарушений и лекарственного удлинения интервала QT",
      startsAt: at(21),
      state: "published",
      kindId: SEED_EVENT_KINDS.masterKlass.id,
      participationFormat: "offline",
      durationMin: 240,
      seatsLeft: 12,
      venue: "Москва, тестовая площадка (эталон)",
      description:
        "Четыре часа практики: участники читают плёнки в малых группах и сверяют заключения с преподавателем.",
    }),
    row(golden.lessonEvents.attended, {
      title: "Вебинар: подбор антигипертензивной терапии",
      startsAt: at(-20),
      liveAt: at(-20),
      state: "ended",
      kindId: SEED_EVENT_KINDS.vebinar.id,
      description:
        "С чего начать лечение гипертензии, когда усиливать терапию и как оценить её через месяц.",
    }),
    row(golden.lessonEvents.replaced, {
      title: "Разбор случаев: резистентная гипертензия",
      startsAt: at(12),
      state: "cancelled",
      cancelledFrom: "published",
      cancellationReason: "moved",
      cancellationPublicText:
        "Разбор не состоится в этот день: мы перенесли его на другую дату.",
      replacementEventId: golden.lessonEvents.replacement.id,
      kindId: SEED_EVENT_KINDS.vebinar.id,
      description:
        "Почему давление не снижается на трёх препаратах: приверженность, вторичные причины и выбор четвёртого.",
      updatedAt: at(-1),
    }),
    row(golden.lessonEvents.replacement, {
      title: "Разбор случаев: резистентная гипертензия (новая дата)",
      startsAt: at(26),
      state: "published",
      kindId: SEED_EVENT_KINDS.vebinar.id,
      description:
        "Почему давление не снижается на трёх препаратах: приверженность, вторичные причины и выбор четвёртого.",
    }),
  ];
}

/**
 * EARS-63 — the mark `EventsRepository.insertCopy` writes when a copy takes a
 * cancelled event's place. The server reads replacements from these rows alone
 * (`events.replacement_event_id` holds the last one), so a seeded pair without
 * its row would replace nothing. Fixed id and instant: a re-seed adds none.
 */
export function buildGoldenReplacementMarks(
  adminSub: string,
): (NewAuditLedgerRow & { id: string; createdAt: Date })[] {
  const id = goldenUuid(GOLDEN_GROUP.auditLedger, 1);
  return [
    {
      id,
      eventId: id,
      eventType: "event.replacement_marked",
      subjectId: adminSub,
      metadata: {
        aggregateId: golden.lessonEvents.replaced.id,
        replacementEventId: golden.lessonEvents.replacement.id,
      },
      createdAt: new Date("2026-01-01T09:00:00.000Z"),
    },
  ];
}

const attendees = golden.workerPool.verifiedCardiologist;

/** The worker-pool doctors' registrations on the event they attended; ordinals 200–299, between the pool's other ones (`dataset.ts`). */
export function buildGoldenAttendeeRegistrations(now: Date): NewRegistration[] {
  return attendees.map((doctor, d) => ({
    id: goldenUuid(GOLDEN_GROUP.registrations, 200 + d),
    userId: doctor.id,
    eventId: golden.lessonEvents.attended.id,
    registeredAt: shiftFromNow(now, { days: -25 }),
    recordStatus: "active",
  }));
}

/** EARS-63 — the `event-attended` fact the event's end recorded for each of them (`recordOnline`). */
export function buildGoldenAttendanceFacts(
  events: readonly NewEvent[],
): (typeof learningFacts.$inferInsert)[] {
  const event = events.find((e) => e.id === golden.lessonEvents.attended.id)!;
  return attendees.map((doctor, d) => ({
    id: goldenUuid(GOLDEN_GROUP.learningFacts, 4_880_000_000_000 + d),
    eventId: `learning:event-attended:online:${doctor.id}:${event.id}`,
    personId: doctor.id,
    kind: "event-attended",
    itemRef: event.id!,
    data: { how: "online", share: 90 },
    source: "system",
    occurredAt: new Date(
      event.startsAt.getTime() + event.durationMin! * 60_000,
    ),
  }));
}

/** The `learning_lesson_events` rows: an integer order from 1. */
export function buildGoldenLessonEvents(
  events: readonly NewEvent[],
  created: Date,
): GoldenLessonEvent[] {
  const rows: GoldenLessonEvent[] = [];
  const rowId = (lessonOrdinal: number, i: number) =>
    goldenUuid(GOLDEN_GROUP.learningLessonEvents, lessonOrdinal * 100 + i + 1);
  const put = (
    lessonOrdinal: number,
    lessonEvents: readonly (Pick<GoldenLessonEvent, "eventId"> &
      Pick<RequiredEventDemo, "substituteFor"> & {
        participation: GoldenLessonEvent["participation"];
      })[],
  ) =>
    lessonEvents.forEach(({ eventId, participation, substituteFor }, i) =>
      rows.push({
        id: rowId(lessonOrdinal, i),
        lessonId: goldenUuid(GOLDEN_GROUP.learningLessons, lessonOrdinal),
        eventId,
        position: i + 1,
        participation,
        substituteForId:
          substituteFor === undefined
            ? null
            : rowId(lessonOrdinal, substituteFor),
        createdAt: created,
        updatedAt: created,
      }),
    );
  const optional = (eventIds: readonly string[]) =>
    eventIds.map((eventId) => ({
      eventId,
      participation: "optional" as const,
    }));

  for (const demo of Object.values(GOLDEN_LESSON_EVENT_DEMO))
    put(
      lessonOrdinalOf(0, demo.module - 1, demo.lesson - 1),
      optional(demo.eventIds),
    );
  const required = new Set<number>();
  for (const demo of Object.values(GOLDEN_REQUIRED_EVENT_DEMO)) {
    const lesson = lessonOrdinalOf(0, demo.module - 1, demo.lesson - 1);
    required.add(lesson);
    put(
      lesson,
      demo.events.map((e: RequiredEventDemo) => ({
        ...e,
        participation: e.participation ?? "required",
      })),
    );
  }
  put(GOLDEN_REQUIRED_EVENT_LEFT.lessonOrdinal, [
    {
      eventId: GOLDEN_REQUIRED_EVENT_LEFT.eventId,
      participation: "required",
    },
  ]);

  // Past and upcoming doctors' эфиры, weeks away from «now» on both sides.
  const byId = new Map(events.map((e) => [e.id as string, e]));
  const inRange = (from: number, to: number, state: NewEvent["state"]) =>
    Array.from({ length: to - from }, (_, i) =>
      byId.get(volumeEventId(from + i)),
    )
      .filter((e) => e?.audience === "doctors" && e.state === state)
      .map((e) => e!.id as string);
  const past = inRange(230, 380, "ended");
  const upcoming = inRange(430, 555, "published");
  let next = 0;
  GOLDEN_LEARNING_PATH_COURSES.forEach((course, c) => {
    let at = 0;
    for (let m = 0; m < course.modules; m++)
      for (let l = 0; l < goldenLearningPathLessonCount(m); l++, at++) {
        if (c === 0 && m < DEMO_MODULES) continue;
        const ids = Array.from({ length: lessonEventCount(c, at) }, () => {
          const pool = next % 2 === 0 ? upcoming : past;
          return pool[Math.floor(next++ / 2) % pool.length]!;
        });
        // The counter has moved on, so every later lesson keeps its events.
        if (!required.has(lessonOrdinalOf(c, m, l)))
          put(lessonOrdinalOf(c, m, l), optional(ids));
      }
  });
  return rows;
}
