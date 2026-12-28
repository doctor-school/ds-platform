import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import {
  eventProgrammeFiles,
  events,
  expertPubliclyVisible,
  experts,
  programmeDays,
  programmeSectionModerators,
  programmeSections,
  programmeTalks,
  programmeTalkSpeakers,
} from "@ds/db";
import type { EventProgramme, ProgrammePerson } from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { FilesService } from "../files/index.js";
import { ACTIVE_EVENT } from "./events.repository.js";

type Db = DrizzleHandle["db"];
type PersonTable =
  typeof programmeSectionModerators | typeof programmeTalkSpeakers;

/** Rows grouped under the id of their parent, in the order they came. */
function grouped<Row, View>(
  rows: readonly Row[],
  parentOf: (row: Row) => string,
  view: (row: Row) => View,
): (parentId: string) => View[] {
  const groups = new Map<string, View[]>();
  for (const row of rows) {
    const parent = parentOf(row);
    const group = groups.get(parent);
    if (group) group.push(view(row));
    else groups.set(parent, [view(row)]);
  }
  return (parentId) => groups.get(parentId) ?? [];
}

/**
 * The read side of an event's programme (ADR-0016 design §2.18). No endpoint
 * serves it yet, so whether the event itself is public is the caller's check.
 */
@Injectable()
export class EventProgrammeService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /** The programme and the programme files of one event, or `null` for an unknown or retired event. */
  async programmeOf(eventId: string): Promise<EventProgramme | null> {
    const [event] = await this.db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, eventId), ACTIVE_EVENT));
    if (!event) return null;

    const days = await this.db
      .select()
      .from(programmeDays)
      .where(
        and(
          eq(programmeDays.eventId, eventId),
          eq(programmeDays.recordStatus, "active"),
        ),
      )
      .orderBy(asc(programmeDays.position));
    const sections = await this.db
      .select()
      .from(programmeSections)
      .where(
        and(
          inArray(
            programmeSections.dayId,
            days.map((day) => day.id),
          ),
          eq(programmeSections.recordStatus, "active"),
        ),
      )
      .orderBy(asc(programmeSections.position));
    const sectionIds = sections.map((section) => section.id);
    const talks = await this.db
      .select()
      .from(programmeTalks)
      .where(
        and(
          inArray(programmeTalks.sectionId, sectionIds),
          eq(programmeTalks.recordStatus, "active"),
        ),
      )
      .orderBy(asc(programmeTalks.position));

    const moderatorsOf = await this.people(
      programmeSectionModerators,
      programmeSectionModerators.sectionId,
      sectionIds,
    );
    const speakersOf = await this.people(
      programmeTalkSpeakers,
      programmeTalkSpeakers.talkId,
      talks.map((talk) => talk.id),
    );
    const talksOf = grouped(
      talks,
      (talk) => talk.sectionId,
      (talk) => ({
        id: talk.id,
        startsAt: talk.startsAt.toISOString(),
        endsAt: talk.endsAt?.toISOString() ?? null,
        topic: talk.topic,
        speakers: speakersOf(talk.id),
      }),
    );
    const sectionsOf = grouped(
      sections,
      (section) => section.dayId,
      (section) => ({
        id: section.id,
        startsAt: section.startsAt.toISOString(),
        endsAt: section.endsAt?.toISOString() ?? null,
        title: section.title,
        hall: section.hall,
        moderators: moderatorsOf(section.id),
        talks: talksOf(section.id),
      }),
    );
    return {
      eventId,
      days: days.map((day) => ({
        id: day.id,
        date: day.date,
        title: day.title,
        sections: sectionsOf(day.id),
      })),
      files: await this.filesOf(eventId),
    };
  }

  /**
   * The people of the given parents in order. A matched reference answers its
   * expert and never the source name, so an expert who is not public (012: not
   * published, retired, removed) is left out, as everywhere else.
   */
  private async people(
    table: PersonTable,
    parentColumn:
      | typeof programmeSectionModerators.sectionId
      | typeof programmeTalkSpeakers.talkId,
    parentIds: string[],
  ): Promise<(parentId: string) => ProgrammePerson[]> {
    const name: SQL<string> = sql`concat_ws(' ', ${experts.familyName}, ${experts.givenName}, ${experts.patronymic})`;
    const rows = await this.db
      .select({
        parentId: sql<string>`${parentColumn}`,
        expertId: experts.id,
        slug: experts.slug,
        expertName: name,
        sourceName: table.sourceName,
      })
      .from(table)
      .leftJoin(
        experts,
        and(eq(experts.id, table.expertId), expertPubliclyVisible),
      )
      .where(
        and(
          inArray(parentColumn, parentIds),
          eq(table.recordStatus, "active"),
          or(isNull(table.expertId), sql`${experts.id} IS NOT NULL`),
        ),
      )
      .orderBy(asc(table.position));
    return grouped(
      rows,
      (row) => row.parentId,
      (row): ProgrammePerson =>
        row.expertId !== null && row.slug !== null
          ? {
              kind: "expert",
              expertId: row.expertId,
              slug: row.slug,
              name: row.expertName,
            }
          : { kind: "source", name: row.sourceName! },
    );
  }

  private async filesOf(eventId: string): Promise<EventProgramme["files"]> {
    const links = await this.db
      .select()
      .from(eventProgrammeFiles)
      .where(eq(eventProgrammeFiles.eventId, eventId))
      .orderBy(asc(eventProgrammeFiles.position));
    const urls = await this.files.urlsOf(links.map((link) => link.fileId));
    return links.map((link) => ({
      id: link.id,
      title: link.title,
      url: urls.get(link.fileId)!,
    }));
  }
}
