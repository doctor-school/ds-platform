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
// its state when a slot is seeded again. The three events with no match there
// are `golden.lessonEvents`.

import type { NewEvent } from "../../schema/events.js";
import type { learningLessonEvents } from "../../schema/learning.js";
import { golden, goldenUuid, GOLDEN_GROUP, SEED_EVENT_KINDS } from "./ids.js";
import {
  GOLDEN_LEARNING_PATH_COURSES,
  goldenLearningPathLessonCount,
} from "./learning-path-volume.js";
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
  ];
}

/** The `learning_lesson_events` rows: an integer order from 1, every event optional (EARS-62). */
export function buildGoldenLessonEvents(
  events: readonly NewEvent[],
  created: Date,
): GoldenLessonEvent[] {
  const rows: GoldenLessonEvent[] = [];
  const put = (lessonOrdinal: number, eventIds: readonly string[]) =>
    eventIds.forEach((eventId, i) =>
      rows.push({
        id: goldenUuid(
          GOLDEN_GROUP.learningLessonEvents,
          lessonOrdinal * 100 + i + 1,
        ),
        lessonId: goldenUuid(GOLDEN_GROUP.learningLessons, lessonOrdinal),
        eventId,
        position: i + 1,
        participation: "optional",
        createdAt: created,
        updatedAt: created,
      }),
    );

  for (const demo of Object.values(GOLDEN_LESSON_EVENT_DEMO))
    put(lessonOrdinalOf(0, demo.module - 1, demo.lesson - 1), demo.eventIds);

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
        put(lessonOrdinalOf(c, m, l), ids);
      }
  });
  return rows;
}
