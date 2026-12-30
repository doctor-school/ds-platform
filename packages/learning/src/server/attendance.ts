import {
  learningFacts,
  learningModules,
  registrationAttendance,
  registrations,
} from "@ds/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  SERVER_EVENT_PREFIX,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";
import { lockPersonCourse, project } from "./projector.js";
import {
  courseById,
  courseOfLesson,
  evaluateLoaded,
  loadCourseTree,
  countingFacts,
  loadFactRecords,
  loadLayersFor,
  requireAgainChanges,
  scopesOf,
  type LoadedCourse,
} from "./repository.js";
import {
  metBy,
  requirementsOf,
  rowsMetBy,
  type LessonEventRow,
} from "./required-events.js";
import {
  doctorsOnCourse,
  holdHidden,
  keepWhilePending,
} from "./rule-change.js";

// 024 EARS-3, EARS-63 (024-design §13.4 «The fact») — the one producer of the
// attendance facts. `event-attended` is written for any event, whether a lesson
// refers to it or not; `club-attended` from the same attendance for every
// module whose club the event is. Online: once, at the event's end, whatever
// the share — the evaluator compares it. Offline: while a `present` mark (044)
// of the doctor on the event stands. Facts are append-only, so clearing the
// last standing mark appends a `…-withdrawn` fact and a later mark the next
// fact; a fact stands while its count exceeds the count of its withdrawals.
//
// EARS-62, EARS-63 (#4880) — a fact of an event a lesson requires, a withdrawal
// of it and a mark by hand evaluate the doctor on every course they may meet a
// requirement of. A change of those requirements holds the event exclusive too.
//
// Locks, in this order in every path: the event (shared by the writers of
// attendance; exclusive for a module changing its club, and for a change of
// what a course requires on every event that may evaluate the course, so
// neither misses the other), the doctor on the event (concurrent marks), then
// per doctor every course concerned, in ascending course id, and only after all
// of them the 025 accounts (the projector's points fact).
//
// The API holds the event ROW before any of them, exclusive at the event's end
// and shared at a mark, and writes the participation outcomes (ADR-0016 design
// §2.19) under it: at the end first of all, at a mark after `syncOffline`.

/** Run after COMMIT: the 025 publications and the in-process events. */
export type LearningAfterCommit = () => Promise<void>;

export type LearningAttendanceHow = "offline" | "online";
type AttendanceKind = "event-attended" | "club-attended";

/** The attended event's club modules and, read once, the trees of their courses. */
export interface LearningAttendedEvent {
  readonly eventId: string;
  readonly modules: ReadonlyArray<{ id: string; courseId: string }>;
  /** EARS-63 — the courses a requirement of which the event may meet, whatever the state of the lesson. */
  readonly requiringCourseIds: readonly string[];
  /** Of those courses, the attendees learning there; absent when no attendees were named. */
  readonly learners?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly courses: Map<string, LoadedCourse | null>;
}

/** The nth fact of one attendance; the first carries no ordinal (migration 0101 writes the same ids). */
export function attendanceEventId(
  kind: AttendanceKind | `${AttendanceKind}-withdrawn`,
  how: LearningAttendanceHow,
  ids: readonly string[],
  n = 1,
): string {
  return `${SERVER_EVENT_PREFIX}${kind}:${how}:${ids.join(":")}${n > 1 ? `:${n}` : ""}`;
}

/** How often a fact was recorded and withdrawn. */
interface Tally {
  recorded: number;
  withdrawn: number;
}
const stands = (t: Tally | undefined): boolean =>
  t !== undefined && t.recorded > t.withdrawn;

const how = sql<LearningAttendanceHow>`${learningFacts.data}->>'how'`;
const recorded = (kind: AttendanceKind) =>
  sql<number>`(count(*) FILTER (WHERE ${learningFacts.kind} = ${kind}))::int`;
const withdrawn = (kind: AttendanceKind) =>
  sql<number>`(count(*) FILTER (WHERE ${learningFacts.kind} = ${`${kind}-withdrawn`}))::int`;
const kindsOf = (kind: AttendanceKind) => [kind, `${kind}-withdrawn`];

const noop: LearningAfterCommit = async () => {};

export class LearningAttendanceProducer {
  constructor(
    private readonly deps: Pick<
      LearningServerDeps,
      "points" | "events" | "now"
    >,
  ) {}

  /**
   * Enter an event for writing attendance: its club modules cannot change until
   * COMMIT. With the attendees of an event that ends, one read per requiring
   * course finds those learning there, and {@link recordOnline} locks and
   * evaluates only them. A doctor whose FIRST fact on the course is being saved
   * at that moment is not among them: reads compute the attendance live, and
   * the doctor's next fact projects it.
   */
  async attendedEvent(
    tx: LearningTx,
    eventId: string,
    attendeeIds?: readonly string[],
  ): Promise<LearningAttendedEvent> {
    await lockEventShared(tx, eventId);
    const modules = await tx
      .select({ id: learningModules.id, courseId: learningModules.courseId })
      .from(learningModules)
      .where(eq(learningModules.clubEventId, eventId));
    const requiring = new Set<string>();
    for (const lessonId of new Set(
      (await rowsMetBy(tx, eventId)).map((r) => r.lessonId),
    ))
      requiring.add((await courseOfLesson(tx, lessonId))!.course.id);
    const entered = {
      eventId,
      modules,
      requiringCourseIds: [...requiring],
      courses: new Map<string, LoadedCourse | null>(),
    };
    if (!attendeeIds) return entered;
    const learners = new Map<string, ReadonlySet<string>>();
    for (const courseId of requiring) {
      const course = await evaluableCourse(tx, courseId);
      entered.courses.set(courseId, course);
      learners.set(
        courseId,
        new Set(
          course && attendeeIds.length > 0
            ? await doctorsOnCourse(tx, course, attendeeIds)
            : [],
        ),
      );
    }
    return { ...entered, learners };
  }

  /**
   * EARS-63 — one doctor's presence in the room of an event that ends. Call it
   * in ascending person id, before the doctor's own 025 facts.
   */
  async recordOnline(
    tx: LearningTx,
    event: LearningAttendedEvent,
    attendance: { personId: string; share: number; at: Date },
  ): Promise<LearningAfterCommit> {
    const { personId, share, at } = attendance;
    const { eventId } = event;
    const attended = await append(tx, {
      eventId: attendanceEventId("event-attended", "online", [
        personId,
        eventId,
      ]),
      personId,
      kind: "event-attended",
      itemRef: eventId,
      data: { how: "online", share },
      at,
    });
    const written: ClubFact[] = [];
    for (const module of event.modules) {
      const id = await append(tx, {
        eventId: attendanceEventId("club-attended", "online", [
          personId,
          module.id,
          eventId,
        ]),
        personId,
        kind: "club-attended",
        itemRef: module.id,
        data: { event: eventId, how: "online", share },
        at,
      });
      if (id) written.push({ id, courseId: module.courseId });
    }
    return this.evaluate(tx, event.courses, personId, written, at, {
      id: attended,
      courseIds: event.requiringCourseIds.filter(
        (courseId) => event.learners?.get(courseId)?.has(personId) ?? true,
      ),
    });
  }

  /**
   * EARS-3, EARS-63 — bring one doctor's offline facts on an event into
   * agreement with the attendance marks as they stand now; call it after a mark
   * was written, in its transaction. A repeated mark or clear adds nothing.
   */
  async syncOffline(
    tx: LearningTx,
    input: { eventId: string; personId: string; at: Date },
  ): Promise<LearningAfterCommit> {
    const { eventId, personId, at } = input;
    const event = await this.attendedEvent(tx, eventId);
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${eventLock(eventId)}:${personId}`}))`,
    );
    // After the lock, so the marks a concurrent writer committed are counted.
    const [mark] = await tx
      .select({ day: registrationAttendance.day })
      .from(registrationAttendance)
      .innerJoin(
        registrations,
        eq(registrations.id, registrationAttendance.registrationId),
      )
      .where(
        and(
          eq(registrations.userId, personId),
          eq(registrations.eventId, eventId),
          eq(registrationAttendance.present, true),
        ),
      )
      .limit(1);
    const present = mark !== undefined;

    const [attended] = await tx
      .select({
        recorded: recorded("event-attended"),
        withdrawn: withdrawn("event-attended"),
      })
      .from(learningFacts)
      .where(
        and(
          eq(learningFacts.personId, personId),
          inArray(learningFacts.kind, kindsOf("event-attended")),
          eq(learningFacts.itemRef, eventId),
          sql`${how} = 'offline'`,
        ),
      );
    const changed = await this.toggle(tx, attended, present, {
      kind: "event-attended",
      personId,
      itemRef: eventId,
      ids: [personId, eventId],
      data: { how: "offline" },
      at,
    });

    // The modules whose club the event is now, and those it was the club of
    // when it was attended: a replaced club keeps its credit (023 EARS-1), so
    // a withdrawal takes it back there too and the next mark returns it.
    const clubs = await tx
      .select({
        moduleId: learningModules.id,
        courseId: learningModules.courseId,
        recorded: recorded("club-attended"),
        withdrawn: withdrawn("club-attended"),
      })
      .from(learningFacts)
      .innerJoin(learningModules, eq(learningModules.id, learningFacts.itemRef))
      .where(
        and(
          eq(learningFacts.personId, personId),
          inArray(learningFacts.kind, kindsOf("club-attended")),
          sql`${learningFacts.data}->>'event' = ${eventId}`,
          sql`${how} = 'offline'`,
        ),
      )
      .groupBy(learningModules.id, learningModules.courseId);
    const tallies = new Map<string, { courseId: string; tally?: Tally }>();
    for (const m of event.modules) tallies.set(m.id, { courseId: m.courseId });
    for (const c of clubs)
      tallies.set(c.moduleId, { courseId: c.courseId, tally: c });
    const written: ClubFact[] = [];
    for (const [moduleId, { courseId, tally }] of tallies) {
      const id = await this.toggle(tx, tally, present, {
        kind: "club-attended",
        personId,
        itemRef: moduleId,
        ids: [personId, moduleId, eventId],
        data: { event: eventId, how: "offline" },
        at,
      });
      if (id) written.push({ id, courseId });
    }
    return this.evaluate(tx, event.courses, personId, written, at, {
      id: changed,
      courseIds: event.requiringCourseIds,
      withdrawal: !present,
    });
  }

  /**
   * EARS-63, EARS-65 — one doctor's participation in a required event of a
   * lesson recorded by hand; the item is the relation row, so it speaks for
   * this course alone. Null when the doctor has the mark already.
   */
  async markByHand(
    tx: LearningTx,
    mark: {
      lessonEventId: string;
      eventId: string;
      courseId: string;
      personId: string;
      at: Date;
    },
  ): Promise<{ factId: string; afterCommit: LearningAfterCommit } | null> {
    const { lessonEventId, eventId, courseId, personId, at } = mark;
    await lockEventShared(tx, eventId);
    const id = await append(tx, {
      eventId: `${SERVER_EVENT_PREFIX}manual-mark:${personId}:${lessonEventId}`,
      personId,
      kind: "manual-mark",
      itemRef: lessonEventId,
      data: { event: eventId },
      at,
    });
    if (!id) return null;
    const afterCommit = await this.evaluate(tx, new Map(), personId, [], at, {
      id,
      courseIds: [courseId],
    });
    return { factId: id, afterCommit };
  }

  /**
   * EARS-3 — a module takes an event as its club: every doctor whose attendance
   * of the event already stands gets the missing `club-attended`.
   */
  async linkClub(
    tx: LearningTx,
    input: { moduleId: string; courseId: string; eventId: string; at: Date },
  ): Promise<LearningAfterCommit> {
    const { moduleId, courseId, eventId, at } = input;
    await lockEventsExclusive(tx, [eventId]);
    const attended = await tx
      .select({
        personId: learningFacts.personId,
        how,
        share: sql<number | null>`max((${learningFacts.data}->>'share')::int)`,
        recorded: recorded("event-attended"),
        withdrawn: withdrawn("event-attended"),
      })
      .from(learningFacts)
      .where(
        and(
          inArray(learningFacts.kind, kindsOf("event-attended")),
          eq(learningFacts.itemRef, eventId),
        ),
      )
      .groupBy(learningFacts.personId, how)
      .orderBy(learningFacts.personId, how);
    const standing = attended.filter(stands);
    if (standing.length === 0) return noop;
    const clubs = await tx
      .select({
        personId: learningFacts.personId,
        how,
        recorded: recorded("club-attended"),
        withdrawn: withdrawn("club-attended"),
      })
      .from(learningFacts)
      .where(
        and(
          inArray(learningFacts.kind, kindsOf("club-attended")),
          eq(learningFacts.itemRef, moduleId),
          sql`${learningFacts.data}->>'event' = ${eventId}`,
        ),
      )
      .groupBy(learningFacts.personId, how);
    const tallies = new Map(clubs.map((c) => [`${c.personId}:${c.how}`, c]));
    const written = new Map<string, ClubFact[]>();
    for (const a of standing) {
      const id = await this.toggle(
        tx,
        tallies.get(`${a.personId}:${a.how}`),
        true,
        {
          kind: "club-attended",
          personId: a.personId,
          itemRef: moduleId,
          ids: [a.personId, moduleId, eventId],
          data: {
            event: eventId,
            how: a.how,
            ...(a.how === "online" ? { share: a.share ?? 0 } : {}),
          },
          at,
        },
      );
      if (id)
        written.set(a.personId, [
          ...(written.get(a.personId) ?? []),
          { id, courseId },
        ]);
    }
    const courses: LearningAttendedEvent["courses"] = new Map();
    const publishes: LearningAfterCommit[] = [];
    // Map order is the query's: ascending person id.
    for (const [personId, facts] of written)
      publishes.push(await this.evaluate(tx, courses, personId, facts, at));
    return inOrder(publishes);
  }

  /** Append the fact, or its withdrawal, that makes the tally agree with `wanted`; null when it already does. */
  private async toggle(
    tx: LearningTx,
    tally: Tally | undefined,
    wanted: boolean,
    fact: {
      kind: AttendanceKind;
      personId: string;
      itemRef: string;
      ids: readonly string[];
      data: Record<string, unknown> & { how: LearningAttendanceHow };
      at: Date;
    },
  ): Promise<string | null> {
    if (stands(tally) === wanted) return null;
    const kind = wanted ? fact.kind : (`${fact.kind}-withdrawn` as const);
    const n = (wanted ? tally?.recorded : tally?.withdrawn) ?? 0;
    return append(tx, {
      ...fact,
      kind,
      eventId: attendanceEventId(kind, fact.data.how, fact.ids, n + 1),
    });
  }

  /**
   * EARS-11 — recompute one doctor on every course the written club facts are
   * of, and on those a requirement of which the attendance bears on (EARS-63),
   * where the doctor holds a fact: attending an event starts nobody on a
   * course. A course never published has no learners: its fact waits, and a read
   * computes from it once the course is published.
   */
  private async evaluate(
    tx: LearningTx,
    courses: LearningAttendedEvent["courses"],
    personId: string,
    written: readonly ClubFact[],
    at: Date,
    attended?: {
      id: string | null;
      courseIds: readonly string[];
      /** The facts take attendance back, and a completion with it. */
      withdrawal?: boolean;
    },
  ): Promise<LearningAfterCommit> {
    const own = new Set(written.map((f) => f.courseId));
    const causes = new Map(written.map((f) => [f.courseId, f.id]));
    if (attended?.id)
      for (const courseId of attended.courseIds)
        if (!own.has(courseId)) causes.set(courseId, attended.id);
    const courseIds = [...causes.keys()].sort();
    /** The facts just written: without them, what the doctor had before. */
    const fresh = new Set([...written.map((f) => f.id), attended?.id]);
    // All of them before the first projection: it may take the 025 accounts,
    // which another write of this doctor takes while holding a course.
    for (const courseId of courseIds)
      await lockPersonCourse(tx, personId, courseId);
    const publishes: LearningAfterCommit[] = [];
    for (const courseId of courseIds) {
      if (!courses.has(courseId))
        courses.set(courseId, await evaluableCourse(tx, courseId));
      const course = courses.get(courseId);
      if (!course) continue;
      // Under the lock, so the doctor's first facts on the course are counted.
      if (
        !own.has(courseId) &&
        (await doctorsOnCourse(tx, course, [personId])).length === 0
      )
        continue;
      const evaluate = async () => {
        // Read per doctor, under the lock: a rule saved while an event of many
        // doctors ends holds for those still to come.
        const layers = await loadLayersFor(tx, scopesOf(course));
        const records = await loadFactRecords(tx, [personId], [course]);
        const changes = await requireAgainChanges(tx, [course]);
        const own = records.get(personId)?.[0] ?? [];
        const run = (counted: typeof own) =>
          evaluateLoaded({
            loaded: course,
            layers,
            facts: countingFacts(counted, course, changes),
            now: at,
          });
        return {
          ...run(own),
          was: run(own.filter((r) => !fresh.has(r.id))).evaluation,
        };
      };
      const projection = await project(this.deps, tx, {
        personId,
        ...(await evaluate()),
        cause: { kind: "fact", id: causes.get(courseId)! },
        at,
        // A withdrawal credits no completion, so one that needed the mark goes.
        keep: (attended?.withdrawal ? holdHidden : keepWhilePending)(
          tx,
          { loaded: course, personId },
          evaluate,
        ),
      });
      publishes.push(projection.afterCommit);
    }
    return inOrder(publishes);
  }
}

/** A `club-attended` fact, or its withdrawal, just written. */
interface ClubFact {
  id: string;
  courseId: string;
}

const eventLock = (eventId: string): string => `learning:event:${eventId}`;

/** Held by every writer of attendance until COMMIT. */
async function lockEventShared(tx: LearningTx, eventId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(hashtext(${eventLock(eventId)}))`,
  );
}

/**
 * Hold these events against every writer of attendance until COMMIT, in
 * ascending id: attendance committed before is read by the change that takes
 * the lock, attendance after it reads the change.
 */
export async function lockEventsExclusive(
  tx: LearningTx,
  eventIds: readonly string[],
): Promise<void> {
  for (const eventId of [...new Set(eventIds)].sort())
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${eventLock(eventId)}))`,
    );
}

/**
 * EARS-62, EARS-65 — hold every event whose attendance may evaluate the course
 * while what it requires changes: an event being ended keeps the course as it
 * read it once, so one missed here would project from the old requirements.
 * They are the events that meet a requirement of `rows` (the course's event
 * rows before and after the change, whatever the state of their lesson) and
 * the clubs of its modules, a replaced one too WHILE it credits a doctor. The
 * caller holds the course row; the module rows held here keep their clubs.
 */
export async function lockCourseAttendance(
  tx: LearningTx,
  courseId: string,
  rows: readonly LessonEventRow[],
): Promise<void> {
  const modules = await tx
    .select({ id: learningModules.id, club: learningModules.clubEventId })
    .from(learningModules)
    .where(eq(learningModules.courseId, courseId))
    .orderBy(learningModules.id)
    .for("share");
  const credited = await tx
    .selectDistinct({
      eventId: sql<string>`${learningFacts.data}->>'event'`,
    })
    .from(learningFacts)
    .where(
      and(
        eq(learningFacts.kind, "club-attended"),
        inArray(
          learningFacts.itemRef,
          modules.map((m) => m.id),
        ),
      ),
    );
  await lockEventsExclusive(tx, [
    ...(await requirementsOf(tx, rows)).flatMap(metBy),
    ...modules.flatMap((m) => m.club ?? []),
    ...credited.map((c) => c.eventId),
  ]);
}

function inOrder(
  publishes: readonly LearningAfterCommit[],
): LearningAfterCommit {
  return async () => {
    for (const publish of publishes) await publish();
  };
}

async function evaluableCourse(
  tx: LearningTx,
  courseId: string,
): Promise<LoadedCourse | null> {
  const row = await courseById(tx, courseId);
  if (!row?.firstPublishedAt) return null;
  return loadCourseTree(tx, row, true);
}

/** Append one system fact; null when its event id is already stored. */
async function append(
  tx: LearningTx,
  fact: {
    eventId: string;
    personId: string;
    kind: string;
    itemRef: string;
    data: Record<string, unknown>;
    at: Date;
  },
): Promise<string | null> {
  const [row] = await tx
    .insert(learningFacts)
    .values({
      eventId: fact.eventId,
      personId: fact.personId,
      kind: fact.kind,
      itemRef: fact.itemRef,
      data: fact.data,
      source: "system",
      occurredAt: fact.at,
    })
    .onConflictDoNothing({
      target: [learningFacts.personId, learningFacts.eventId],
    })
    .returning({ id: learningFacts.id });
  return row?.id ?? null;
}
