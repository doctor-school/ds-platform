import { Inject, Injectable } from "@nestjs/common";
import { LearningDoctorService } from "@ds/learning/server";
import {
  type AdjacentArea,
  type AdjacentAreas,
  doctorCoursePath,
  doctorSchoolPath,
  doctorStepPath,
  FEED_EVENTS_LIMIT,
  FEED_SCHOOL_COURSES_LIMIT,
  type FeedLessons,
  type FeedSchools,
  type FeedEvents,
  parseDoctorEventsFeedQuery,
  type SpecialtyFeed,
  SPECIALTY_FEED_ORDER,
  type SpecialtyRef,
  specialtyEventsHref,
  specialtyFeedBlocks,
  specialtyFeedPath,
} from "@ds/schemas";
import { DoctorEventsService } from "./doctor-events.service.js";
import { SpecialtyError } from "./specialties.errors.js";
import { SpecialtiesService } from "./specialties.service.js";
import { SPECIALTY_FEED_VALUE_COPY } from "./specialty-feed.value-copy.js";
import { TargetingRepository } from "./targeting.repository.js";
import { TargetingService } from "./targeting.service.js";

/**
 * 018 EARS-1 / EARS-4 / EARS-5 / EARS-6 (#1496, #1499, #1500, #1501) — the specialty feed (018-design §1, §7).
 *
 * ## The envelope is a constant over the connected types (LD-1)
 *
 * {@link envelope} reads exactly one thing — the specialty the PATH names —
 * and composes the F-018-1 block list from `specialtyFeedBlocks`. No viewer
 * input reaches the block list or its order: the session sets only
 * `viewer.loggedIn`. Two doctors of one specialty therefore get the same
 * blocks in the same order by construction.
 *
 * ## The events block builds no events feed of its own (EARS-4)
 *
 * {@link events} is 019's targeted read — {@link DoctorEventsService.feed},
 * the one selection, lifecycle, card mapping and «Скрыть число записавшихся»
 * rule of the doctor storefront — asked for the PATH specialty alone (an
 * explicit `specialty` pick, which takes no adjacency widening: adjacent areas
 * are their own block, 018 F-018-3), then cut to the nearest
 * {@link FEED_EVENTS_LIMIT}. There is no second query.
 *
 * ## A path naming no member of the book is not-found
 *
 * The book membership check is 017's `resolveMember`; its 422 «not in book»
 * refusal is right for a SUBMITTED value, while here the reference is the
 * resource address, so the feed answers 404 `SPECIALTY_FEED_NOT_FOUND`.
 */
@Injectable()
export class SpecialtyFeedService {
  constructor(
    @Inject(SpecialtiesService)
    private readonly specialties: SpecialtiesService,
    @Inject(DoctorEventsService)
    private readonly doctorEvents: DoctorEventsService,
    @Inject(TargetingService)
    private readonly targeting: TargetingService,
    @Inject(TargetingRepository)
    private readonly targetingRows: TargetingRepository,
    @Inject(LearningDoctorService)
    private readonly learning: LearningDoctorService,
  ) {}

  async envelope(input: {
    specialty: string;
    loggedIn: boolean;
  }): Promise<SpecialtyFeed> {
    const specialty = await this.resolve(input.specialty);
    return {
      specialty,
      blocks: specialtyFeedBlocks(specialty.code, {
        value: SPECIALTY_FEED_VALUE_COPY,
      }),
      order: SPECIALTY_FEED_ORDER,
      viewer: { loggedIn: input.loggedIn },
    };
  }

  async events(input: { specialty: string }): Promise<FeedEvents> {
    const specialty = await this.resolve(input.specialty);
    const query = parseDoctorEventsFeedQuery({ specialty: specialty.code });
    if (!query.success) {
      // The code is a resolved member of the book; a failure here is a broken
      // codec, not a visitor input.
      throw new Error(
        "doctor events feed codec rejected a book specialty code",
      );
    }
    const feed = await this.doctorEvents.feed({
      query: query.data,
      specialtyReference: null,
    });
    return {
      // 004 EARS-21 — a teaser skips a cancelled event; the cap is filled from
      // the events that run (the full feed one click away keeps it).
      items: feed.days
        .flatMap((day) => day.items)
        .filter((item) => item.state !== "cancelled")
        .slice(0, FEED_EVENTS_LIMIT),
      allEventsHref: specialtyEventsHref(specialty.code),
    };
  }

  /**
   * 018 EARS-8 — the adjacent areas. A feed exists per closed-book specialty
   * only, so an entry is an adjacent SPECIALTY, reached over managed rows
   * alone: the chosen specialty's targeting set (017's
   * {@link TargetingService.resolve} — own directions, then their active
   * adjacency edges) and one more `direction_specialties` hop to the
   * specialties linked to each adjacent direction. There is no likeness path.
   *
   * The chosen specialty itself and «Другое» are never entries; a specialty
   * reached through several adjacent directions appears once, through the
   * heaviest edge (the targeting order breaks a weight tie). Entries are
   * ordered by that weight, then by the specialty name in the book's order.
   */
  async adjacent(input: { specialty: string }): Promise<AdjacentAreas> {
    // One book read: the targeting resolver checks membership itself.
    const { primary: chosen, adjacentDirections } = await this.inBook(() =>
      this.targeting.resolve(input.specialty),
    );
    if (chosen.isOther) return { items: [] };

    const rank = new Map(
      adjacentDirections.map((direction, index) => [
        direction.id,
        { direction, index },
      ]),
    );
    const rows = await this.targetingRows.findLinkedSpecialties([
      ...rank.keys(),
    ]);

    const best = new Map<
      string,
      { area: AdjacentArea; weight: number; index: number }
    >();
    for (const row of rows) {
      if (row.id === chosen.id || row.isOther) continue;
      const via = rank.get(row.directionId);
      if (!via) continue;
      const current = best.get(row.id);
      if (current && current.index <= via.index) continue;
      best.set(row.id, {
        weight: via.direction.weight,
        index: via.index,
        area: {
          specialty: {
            id: row.id,
            code: row.code,
            name: row.name,
            isOther: row.isOther,
          },
          direction: {
            id: via.direction.id,
            slug: via.direction.slug,
            title: via.direction.title,
          },
          feedHref: specialtyFeedPath(row.code),
        },
      });
    }

    // `best` keeps the rows' name order; the sort is stable.
    const items = [...best.values()]
      .sort((a, b) => b.weight - a.weight)
      .map((entry) => entry.area);
    return { items };
  }

  /**
   * 018 EARS-5 (#1500) — the schools and courses. A school reaches a feed only
   * through its direction: the chosen specialty's OWN directions (017's
   * {@link TargetingService.resolve}, the managed `direction_specialties` rows)
   * — adjacent directions are the adjacent-areas block's (F-018-3), so no
   * school of an adjacent direction is presented as the doctor's own. Each
   * school comes from {@link LearningDoctorService.schoolsOfDirections}, which
   * shares 023's school-read core: publication, the `open`/`soon` status,
   * counts and the signed-in doctor's course states are 023's rules, not
   * re-derived here, and every school of the feed is read in one batch (a
   * fixed number of queries, whatever the number of schools).
   *
   * Every open school becomes an item, in read order. The FIRST is followed by
   * at most {@link FEED_SCHOOL_COURSES_LIMIT} of its published courses in
   * school order, a course counted in its published lessons (023 D13); a later
   * school carries no course item — its card hands depth on to its school
   * screen (LD-3). A `soon` school is «Готовится» in `preparing` (LD-4). The
   * project of a school or course never reaches this read.
   */
  async schools(input: {
    specialty: string;
    personId: string | null;
  }): Promise<FeedSchools> {
    const { directions } = await this.inBook(() =>
      this.targeting.resolve(input.specialty),
    );
    const reads = await this.learning.schoolsOfDirections(
      directions.map((direction) => direction.id),
      input.personId,
    );
    const feed: FeedSchools = { items: [], preparing: [] };
    for (const { school, courses } of reads) {
      if (school.status === "soon") {
        feed.preparing.push({
          slug: school.slug,
          title: school.title,
          soonNote: school.soonNote,
          href: doctorSchoolPath(school.slug),
        });
        continue;
      }
      const first = feed.items.length === 0;
      feed.items.push({
        kind: "school",
        slug: school.slug,
        title: school.title,
        description: school.description,
        courseCount: school.courseCount,
        lessonCount: school.lessonCount,
        href: doctorSchoolPath(school.slug),
      });
      const depth = first ? courses.slice(0, FEED_SCHOOL_COURSES_LIMIT) : [];
      for (const course of depth)
        feed.items.push({
          kind: "course",
          slug: course.slug,
          title: course.title,
          description: course.description,
          school: { slug: school.slug, title: school.title },
          lessonCount: course.lessonCount,
          academicHours: course.academicHours,
          document: course.document,
          partner: course.partner,
          state: course.state,
          nextLessonNumber: course.nextLessonNumber,
          href: doctorCoursePath(course.slug),
        });
    }
    return feed;
  }

  /**
   * 018 EARS-6 (#1501) — the lesson of the day, chosen over the specialty's OWN
   * directions as the schools block is (an adjacent direction's lesson is never
   * the doctor's own). The choice is {@link LearningDoctorService.lessonOfTheDay}'s
   * and takes no viewer input (LD-1). An anonymous reader gets the same public
   * metadata with `state: "gate"`: starting a lesson requires an account (LD-8).
   */
  async lessons(input: {
    specialty: string;
    personId: string | null;
  }): Promise<FeedLessons> {
    const { directions } = await this.inBook(() =>
      this.targeting.resolve(input.specialty),
    );
    const chosen = await this.learning.lessonOfTheDay(
      directions.map((direction) => direction.id),
      input.personId,
    );
    if (!chosen) return { lessonOfTheDay: null };
    const { date, lesson, course, school, state } = chosen;
    return {
      lessonOfTheDay: {
        date,
        id: lesson.id,
        title: lesson.title,
        durationMin: lesson.durationMin,
        course,
        school,
        state: input.personId === null ? "gate" : state,
        href: doctorStepPath(course.slug, lesson.firstStepId),
      },
    };
  }

  private resolve(reference: string): Promise<SpecialtyRef> {
    return this.inBook(() => this.specialties.resolveMember(reference));
  }

  /** A path outside the book is the feed's 404, never 017's 422. */
  private async inBook<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (
        error instanceof SpecialtyError &&
        error.errorCode === "SPECIALTY_NOT_IN_BOOK"
      ) {
        throw new SpecialtyError("SPECIALTY_FEED_NOT_FOUND");
      }
      throw error;
    }
  }
}
