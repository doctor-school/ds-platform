import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { events } from "./events.js";
import { files } from "./files.js";
import { recordStatus } from "./lifecycle.js";
import { migrationSourceSystem } from "./migration-provenance.js";
import { experts, organisations } from "./taxonomy.js";

// ADR-0016 design §2.18 and §2.21 (#4610) — an event's programme (day →
// section → talk), its programme files and the pictures of its photo report.
// One model for a broadcast and the congress.

/** `position` is a signed 2-byte range, as in `event_experts`. */
const POSITION_MAX = 32767;
export const PROGRAMME_TITLE_MAX = 1000;
export const PROGRAMME_HALL_MAX = 300;
export const PROGRAMME_SOURCE_NAME_MAX = 300;
export const PROGRAMME_FILE_TITLE_MAX = 300;

/** The position a file takes when it is the event's only one. */
export const FIRST_PROGRAMME_FILE_POSITION = 1;

const lifecycle = () => ({
  recordStatus: recordStatus("record_status").notNull().default("active"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

const positionInRange = (position: AnyPgColumn): SQL =>
  sql`${position} BETWEEN 0 AND ${sql.raw(String(POSITION_MAX))}`;

const retiredIffDeleted = (t: {
  recordStatus: AnyPgColumn;
  deletedAt: AnyPgColumn;
}): SQL => sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`;

const lengthWithin = (column: AnyPgColumn, max: number): SQL =>
  sql`char_length(${column}) BETWEEN 1 AND ${sql.raw(String(max))}`;

export const programmeDays = pgTable(
  "programme_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    /** The Moscow calendar day. */
    date: date("date").notNull(),
    /** NULL for every day of the old platform: it has none. */
    title: text("title"),
    position: integer("position").notNull(),
    ...lifecycle(),
  },
  (t) => [
    uniqueIndex("programme_days_event_position_active_uniq")
      .on(t.eventId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    check("programme_days_retired_iff_deleted", retiredIffDeleted(t)),
    check("programme_days_position_bounds", positionInRange(t.position)),
    check(
      "programme_days_title_bounds",
      lengthWithin(t.title, PROGRAMME_TITLE_MAX),
    ),
  ],
);

export const programmeSections = pgTable(
  "programme_sections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dayId: uuid("day_id")
      .notNull()
      .references(() => programmeDays.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    /** NULL for every section of the old platform: it has none. */
    endsAt: timestamp("ends_at", { withTimezone: true }),
    title: text("title").notNull(),
    hall: text("hall"),
    position: integer("position").notNull(),
    ...lifecycle(),
  },
  (t) => [
    uniqueIndex("programme_sections_day_position_active_uniq")
      .on(t.dayId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    check("programme_sections_retired_iff_deleted", retiredIffDeleted(t)),
    check("programme_sections_position_bounds", positionInRange(t.position)),
    check(
      "programme_sections_title_bounds",
      lengthWithin(t.title, PROGRAMME_TITLE_MAX),
    ),
    check(
      "programme_sections_hall_bounds",
      lengthWithin(t.hall, PROGRAMME_HALL_MAX),
    ),
    check(
      "programme_sections_ends_after_start",
      sql`${t.endsAt} > ${t.startsAt}`,
    ),
  ],
);

export const programmeTalks = pgTable(
  "programme_talks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => programmeSections.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    topic: text("topic").notNull(),
    /** The talk's partner. */
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "restrict",
    }),
    position: integer("position").notNull(),
    ...lifecycle(),
  },
  (t) => [
    uniqueIndex("programme_talks_section_position_active_uniq")
      .on(t.sectionId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    index("programme_talks_organisation_id_idx").on(t.organisationId),
    check("programme_talks_retired_iff_deleted", retiredIffDeleted(t)),
    check("programme_talks_position_bounds", positionInRange(t.position)),
    check(
      "programme_talks_topic_bounds",
      lengthWithin(t.topic, PROGRAMME_TITLE_MAX),
    ),
    check("programme_talks_ends_after_start", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * A moderator or a speaker: an expert, or the record of the source system that
 * no expert was found for, or both once it is matched. The key is the one of
 * `migration_crosswalk`; it is an id, never an e-mail or a phone.
 */
const personReference = () => ({
  expertId: uuid("expert_id").references(() => experts.id, {
    onDelete: "restrict",
  }),
  sourceSystem: migrationSourceSystem("source_system"),
  sourceEntity: text("source_entity"),
  sourceId: text("source_id"),
  /** The name to show until an expert is set. */
  sourceName: text("source_name"),
  position: integer("position").notNull(),
  ...lifecycle(),
});

const personReferenceChecks = (
  table: string,
  t: Record<keyof ReturnType<typeof personReference>, AnyPgColumn>,
) => [
  check(`${table}_retired_iff_deleted`, retiredIffDeleted(t)),
  check(`${table}_position_bounds`, positionInRange(t.position)),
  check(
    `${table}_source_whole`,
    sql`num_nonnulls(${t.sourceSystem}, ${t.sourceEntity}, ${t.sourceId}, ${t.sourceName}) IN (0, 4)`,
  ),
  check(
    `${table}_expert_or_source`,
    sql`${t.expertId} IS NOT NULL OR ${t.sourceId} IS NOT NULL`,
  ),
  check(
    `${table}_source_name_bounds`,
    lengthWithin(t.sourceName, PROGRAMME_SOURCE_NAME_MAX),
  ),
];

export const programmeSectionModerators = pgTable(
  "programme_section_moderators",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sectionId: uuid("section_id").notNull(),
    ...personReference(),
  },
  (t) => [
    // Named by hand: the generated name is one character over Postgres's 63.
    foreignKey({
      name: "programme_section_moderators_section_id_fk",
      columns: [t.sectionId],
      foreignColumns: [programmeSections.id],
    }).onDelete("restrict"),
    uniqueIndex("programme_section_moderators_position_active_uniq")
      .on(t.sectionId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    uniqueIndex("programme_section_moderators_expert_active_uniq")
      .on(t.sectionId, t.expertId)
      .where(sql`${t.recordStatus} = 'active'`),
    index("programme_section_moderators_expert_id_idx").on(t.expertId),
    ...personReferenceChecks("programme_section_moderators", t),
  ],
);

export const programmeTalkSpeakers = pgTable(
  "programme_talk_speakers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    talkId: uuid("talk_id")
      .notNull()
      .references(() => programmeTalks.id, { onDelete: "restrict" }),
    ...personReference(),
  },
  (t) => [
    uniqueIndex("programme_talk_speakers_position_active_uniq")
      .on(t.talkId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    uniqueIndex("programme_talk_speakers_expert_active_uniq")
      .on(t.talkId, t.expertId)
      .where(sql`${t.recordStatus} = 'active'`),
    index("programme_talk_speakers_expert_id_idx").on(t.expertId),
    ...personReferenceChecks("programme_talk_speakers", t),
  ],
);

/**
 * An event's programme files in order. The row is only the link, so it has no
 * lifecycle: a retired one would hold its file for ever (`ON DELETE RESTRICT`),
 * and a file row goes with its last link (§2.21).
 *
 * Until `events.program_pdf_ref` is dropped, triggers keep it equal to the
 * storage key of the first file (#4610).
 */
export const eventProgrammeFiles = pgTable(
  "event_programme_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "restrict" }),
    title: text("title"),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("event_programme_files_event_position_key").on(
      t.eventId,
      t.position,
    ),
    uniqueIndex("event_programme_files_event_file_key").on(t.eventId, t.fileId),
    index("event_programme_files_file_id_idx").on(t.fileId),
    check("event_programme_files_position_bounds", positionInRange(t.position)),
    check(
      "event_programme_files_title_bounds",
      lengthWithin(t.title, PROGRAMME_FILE_TITLE_MAX),
    ),
  ],
);

/** The pictures of an event's photo report in order; the same shape, no title. */
export const eventPhotos = pgTable(
  "event_photos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("event_photos_event_position_key").on(t.eventId, t.position),
    uniqueIndex("event_photos_event_file_key").on(t.eventId, t.fileId),
    index("event_photos_file_id_idx").on(t.fileId),
    check("event_photos_position_bounds", positionInRange(t.position)),
  ],
);

export type ProgrammeDay = typeof programmeDays.$inferSelect;
export type NewProgrammeDay = typeof programmeDays.$inferInsert;
export type ProgrammeSection = typeof programmeSections.$inferSelect;
export type NewProgrammeSection = typeof programmeSections.$inferInsert;
export type ProgrammeTalk = typeof programmeTalks.$inferSelect;
export type NewProgrammeTalk = typeof programmeTalks.$inferInsert;
export type NewProgrammeSectionModerator =
  typeof programmeSectionModerators.$inferInsert;
export type NewProgrammeTalkSpeaker = typeof programmeTalkSpeakers.$inferInsert;
export type NewEventProgrammeFile = typeof eventProgrammeFiles.$inferInsert;
export type NewEventPhoto = typeof eventPhotos.$inferInsert;
