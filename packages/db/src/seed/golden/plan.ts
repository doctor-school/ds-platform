// #2063 — the pure write plan of the golden seed.
//
// Everything that can be decided without a database is decided here: the order
// the tables are written in, which column each upsert conflicts on, which
// columns a re-run refreshes, and whether the dataset is referentially sound.
// `seed.ts` then does nothing but execute this plan, which is what makes the
// interesting half of the seed unit-testable without a Postgres.
//
// Idempotency is a property of the plan, not of the executor: every step
// conflicts on a PINNED identity and updates in place, so a second run rewrites
// the same values into the same rows and changes nothing observable.

import { type SQL, sql } from "drizzle-orm";

import { doctorSpecialties } from "../../schema/doctor-specialties.js";
import { auditLedger } from "../../schema/audit-ledger.js";
import { eventRoleGrants } from "../../schema/event-role-grants.js";
import { files, type NewStoredFile } from "../../schema/files.js";
import { eventRecordings } from "../../schema/event-recordings.js";
import {
  eventPollOptions,
  eventPolls,
  eventPollVoteOptions,
  eventPollVotes,
} from "../../schema/event-polls.js";
import {
  eventProgrammeFiles,
  programmeDays,
  programmeSectionModerators,
  programmeSections,
  programmeTalks,
  programmeTalkSpeakers,
} from "../../schema/event-programme.js";
import { events, streamConfig } from "../../schema/events.js";
import {
  feedEntries,
  feedEntryMessages,
  feedEntryVkObjects,
  feedSources,
  materials,
} from "../../schema/materials.js";
import { applicationNotes, applications } from "../../schema/applications.js";
import { messageLog } from "../../schema/message-log.js";
import { consentRecords } from "../../schema/consent-records.js";
import {
  congressSubmissionKindSettings,
  congressSubmissionSettings,
} from "../../schema/congress-submission-settings.js";
import { congressSubmissions } from "../../schema/congress-submissions.js";
import { participationOutcomes } from "../../schema/participation-outcomes.js";
import { registrationAttendance } from "../../schema/registration-attendance.js";
import { registrations } from "../../schema/registrations.js";
import {
  directionAdjacency,
  directions,
  directionSpecialties,
  eventDirections,
  eventSpecialties,
  eventExperts,
  eventOrganisations,
  eventProjects,
  experts,
  organisations,
  organisationRoleAssignments,
  projectExperts,
  projectOrganisations,
  projectResults,
  projects,
} from "../../schema/taxonomy.js";
import { users } from "../../schema/users.js";
import {
  learningCourses,
  learningAttempts,
  learningFacts,
  learningFeedback,
  learningLessonEvents,
  learningLessonRatings,
  learningLessons,
  learningModules,
  learningNodeStatus,
  learningOptions,
  learningQuestionItems,
  learningQuestionPairs,
  learningQuestions,
  learningRuleChanges,
  learningRuleLayers,
  learningMentoringRequests,
  learningReviews,
  learningSchoolInterests,
  learningSchools,
  learningSteps,
  learningTests,
} from "../../schema/learning.js";
import type { GoldenLearningPresetLayer } from "./learning.js";
import type { GoldenLearningOwnLayer } from "./learning-volume.js";
import {
  pointsAccounts,
  pointsFacts,
  pointsPostingKeys,
  pointsPostings,
} from "../../schema/points-ledger.js";
import {
  type GoldenPointsContext,
  resolveGoldenPointsRows,
} from "./points-ledger.js";
import { goldenEventProgrammeFiles } from "./event-programme.js";
import { GOLDEN_GROUP, SEED_EVENT_KINDS } from "./ids.js";
import type {
  GoldenDataset,
  GoldenDirectionSpecialtyLink,
  GoldenDoctorSpecialtyLink,
  GoldenEventSpecialtyLink,
} from "./dataset.js";

/** Raised when the plan cannot be built — a missing dependency, never a warning. */
export class GoldenPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoldenPlanError";
  }
}

/**
 * One idempotent upsert.
 *
 * `conflictKeys` and `updateKeys` are Drizzle PROPERTY names (`eventId`), not
 * column names; `seed.ts` translates them through the table's column map so a
 * column rename in the schema can never leave a stale string here.
 */
export interface GoldenSeedStep {
  /**
   * Physical table name — used in logs and in the step-count report. A table
   * whose rows have two natural keys takes two steps, the second with its
   * qualifier in brackets.
   */
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous table set; the executor narrows per step
  table: any;
  rows: Record<string, unknown>[];
  conflictKeys: string[];
  updateKeys: string[];
  /**
   * Set-once publication instants ({@link SET_ONCE_KEYS}) the step writes: a
   * re-run leaves a written instant alone but fills one still NULL — a
   * database seeded before the seed stamped the column (024 EARS-30) converges
   * in place. The set-once triggers allow NULL → value.
   */
  fillKeys: string[];
  /**
   * Id group ({@link GOLDEN_GROUP}) whose VOLUME ordinal namespace this step
   * owns outright and replaces on every run.
   *
   * Declared by the steps whose rows are a pin-dependent PAIRING rather than a
   * pinned identity: a later pin reshuffles which logical pair each positional
   * ordinal carries, so a row-by-row upsert on `id` walks straight into the
   * table's pair unique key against an ordinal the same run has not rewritten
   * yet (`registrations_user_id_event_id_unique` #2271,
   * `event_directions_pair_key` #2351). The executor deletes
   * `[GOLDEN_VOLUME_ORDINAL_BASE, max ordinal]` of this group inside the seed
   * transaction, immediately before the upsert.
   *
   * Deliberately NOT a blanket policy. Named catalogue rows sit BELOW the
   * volume base and keep their identity through the upsert, product-created
   * rows carry no golden uuid at all, and a step may declare it only while
   * every table that references its rows is named in
   * {@link volumeNamespaceChildren} — an undeclared child FK would turn the
   * replacement into a cascade or a `restrict` failure.
   */
  replacesVolumeNamespace?: number;
  /**
   * Child tables whose rows reference the replaced range, cleared in this
   * order BEFORE the range itself (inside the same seed transaction).
   *
   * Retained children reference their parent `ON DELETE RESTRICT` (#1278), so
   * replacing a volume range they point at is an ordered child cleanup the plan
   * names, never a physical cascade. A child is listed here only when it hangs
   * off the replaced rows alone and carries no meaning without them — today the
   * per-day attendance marks of a registration (044 EARS-34, #2381), which a
   * registrar may set on a staging golden registration, and the congress
   * submissions it holds (046 EARS-5, #2433), which a tester may create on one;
   * both go with the registration the re-pin replaces. `parentKey` is the Drizzle property name
   * of the child's FK column.
   */
  volumeNamespaceChildren?: GoldenVolumeChild[];
  /**
   * The rows of these parents are the step's alone: whatever else hangs off
   * them is deleted before the upsert. The specialties of the golden events
   * need it (#2612): migration 0119 makes links of its own for events an older
   * seed wrote, and a tester may edit them, so rows with other ids may hold the
   * pair or the primary mark. Nothing references a link.
   */
  replacesRowsOf?: { parentKey: string; ids: string[] };
}

/** One child table cleared before a volume namespace replacement. */
export interface GoldenVolumeChild {
  /** Physical table name — used in logs and in the plan assertion. */
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous table set; the executor narrows per step
  table: any;
  /** Drizzle property name of the child column referencing the step's `id`. */
  parentKey: string;
}

/**
 * Table write order. Parents first: every FK a step writes must already be
 * satisfiable by an earlier step, otherwise the whole seed transaction rolls
 * back on the first `restrict` reference.
 */
export const GOLDEN_SEED_ORDER = Object.freeze([
  "users",
  // ADR-0016 design §2.21 (#4606) — before the experts and organisations that link to them.
  "files",
  "experts",
  "projects",
  // #2213 — the taxonomy books, before anything that classifies through them.
  "directions",
  "organisations",
  "organisation_role_assignments",
  "events",
  // 024 EARS-63 (#4880) — the replacement marks: the ledger rows the seed writes itself.
  "audit_ledger",
  "event_role_grants",
  "stream_config",
  "event_experts",
  "event_projects",
  "event_directions",
  // ADR-0016 design §2.17 (#2612) — after the events and the Минздрав book.
  "event_specialties",
  "registrations",
  // #4172 — the desk's day marks on the volume congresses' registrations.
  "registration_attendance",
  // ADR-0016 design §2.19 (#4491) — after the registrations.
  "participation_outcomes",
  // 046 EARS-1 (#2432) — the event's congress intake settings, then its kinds.
  "congress_submission_settings",
  "congress_submission_kind_settings",
  // #4172 — the volume congresses' submissions, after their registrations.
  "congress_submissions",
  "event_recordings",
  "consent_records",
  "doctor_specialties",
  "direction_specialties",
  "direction_adjacency",
  "project_experts",
  "project_organisations",
  // ADR-0016 design §2.17 (#4609) — after its event and organisation.
  "event_organisations",
  // 030 EARS-17 (#3503) — after its project and migration 0055's output kinds.
  "project_results",
  // 048 (#3705) — after the experts and organisations a material may reference,
  // then the feed card that references the material.
  "materials",
  // 048 slice 2 (#4172) — a network card references its source; the message
  // ids reference their card.
  "feed_sources",
  "feed_entries",
  "feed_entry_messages",
  // 048 slice 3 (#4004) — a VK publication's key references its card.
  "feed_entry_vk_objects",
  "learning_schools",
  "learning_courses",
  "learning_modules",
  "learning_lessons",
  // 024 EARS-56 (#4839) — after the events (above) and the lessons.
  "learning_lesson_events",
  "learning_steps",
  "learning_tests",
  // 024 EARS-20 (#4014) — the same table: a test-out test is keyed by its lesson.
  "learning_tests (test-out)",
  "learning_questions",
  "learning_options",
  "learning_question_items",
  "learning_question_pairs",
  "learning_rule_layers",
  // #4012 — the past rule change on a long path's layer (024 EARS-31).
  "learning_rule_changes",
  // 023 EARS-5 (#4017) — the golden doctor's facts, after the steps and users.
  "learning_facts",
  // #4012 — the long paths' submitted attempts, then the status projection
  // their facts leave (after the facts its cause ids name).
  "learning_attempts",
  "learning_node_status",
  "learning_school_interests",
  // 024 EARS-23 (#4013) — after the lessons, the steps and the doctors.
  "learning_lesson_ratings",
  "learning_feedback",
  "learning_reviews",
  "learning_mentoring_requests",
  // #4172 — the doctors' 025 accruals: accounts, then each fact's posting keys
  // and journal row, then the postings that reference both.
  "points_accounts",
  "points_posting_keys",
  "points_facts",
  "points_postings",
  // 033 (#4030) — after the applicants and their consent records; a note
  // references its application.
  "applications",
  "application_notes",
  // ADR-0016 design §2.22 (#4613) — after the people it names.
  "message_log",
  // 052 (#5025) — after their event and the voters.
  "event_polls",
  "event_poll_options",
  "event_poll_votes",
  "event_poll_vote_options",
  // ADR-0016 design §2.18 (#4610) — after the events, the files and the experts.
  "event_programme_files",
  "programme_days",
  "programme_sections",
  "programme_talks",
  "programme_section_moderators",
  "programme_talk_speakers",
]);

/**
 * Resolves the doctor↔specialty links against the seeded Минздрав book.
 *
 * The book's ids belong to the book seed (`seedSpecialtiesMinzdrav`), which
 * derives them from each row's `code` on INSERT and never rewrites them on
 * conflict — so a database seeded before that derivation existed still holds
 * randomly generated ids. The golden dataset therefore holds names and this
 * function resolves them against whatever the target database actually carries.
 * A name the book does not carry is a hard failure: silently dropping the link
 * would produce a template whose «doctor with a specialty» scenario has no
 * specialty, and the scenario would fail far from its cause.
 */
export function resolveDoctorSpecialtyRows(
  links: readonly GoldenDoctorSpecialtyLink[],
  specialtyIdByName: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  const missing = links
    .map((link) => link.specialtyName)
    .filter((name) => !specialtyIdByName.has(name));
  if (missing.length > 0) {
    throw new GoldenPlanError(
      `the Минздрав specialty book does not carry: ${[...new Set(missing)].join(", ")} — run the book seed before the golden seed`,
    );
  }
  return links.map((link) => ({
    id: link.id,
    doctorId: link.doctorId,
    specialtyId: specialtyIdByName.get(link.specialtyName) as string,
    role: "primary",
    status: "active",
    version: 1,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
  }));
}

/** Resolves the event↔specialty links, as {@link resolveDoctorSpecialtyRows} does. */
export function resolveEventSpecialtyRows(
  links: readonly GoldenEventSpecialtyLink[],
  specialtyIdByName: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  return links.map(({ specialtyName, ...row }) => {
    const specialtyId = specialtyIdByName.get(specialtyName);
    if (specialtyId === undefined) {
      throw new GoldenPlanError(
        `the Минздрав specialty book does not carry: ${specialtyName} — run the book seed before the golden seed`,
      );
    }
    return { ...row, specialtyId, status: "active", version: 1 };
  });
}

/**
 * Resolves the direction↔specialty links against the seeded Минздрав book.
 *
 * The twin of {@link resolveDoctorSpecialtyRows}, and for the same reason: the
 * book's ids belong to the book seed, so the golden dataset holds names. A name
 * the book does not carry is a hard failure — dropping the link silently would
 * produce a template in which a whole specialty resolves to no direction, and
 * the doctor feed would render empty far from the cause (017 EARS-8).
 */
export function resolveDirectionSpecialtyRows(
  links: readonly GoldenDirectionSpecialtyLink[],
  specialtyIdByName: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  const missing = links
    .map((link) => link.specialtyName)
    .filter((name) => !specialtyIdByName.has(name));
  if (missing.length > 0) {
    throw new GoldenPlanError(
      `the Минздрав specialty book does not carry: ${[...new Set(missing)].join(", ")} — run the book seed before the golden seed`,
    );
  }
  return links.map((link) => {
    const row: Record<string, unknown> = {
      id: link.id,
      directionId: link.directionId,
      specialtyMinzdravId: specialtyIdByName.get(link.specialtyName) as string,
      status: link.status,
      version: 1,
      createdAt: link.createdAt,
      updatedAt: link.updatedAt,
    };
    if (link.deletedAt) row.deletedAt = link.deletedAt;
    return row;
  });
}

/** A `learning_presets` row as the plan reads it: migration 0065 mints its id. */
export interface GoldenLearningPresetRow {
  id: string;
  values: Record<string, unknown>;
}

/**
 * 024 (#4059) — resolves the golden rule layers that apply a preset, exactly as
 * `LearningAdminService.applyPreset` writes one on a layer with no own values:
 * the preset row's values (merged over nothing) and `applied_preset_id` set.
 * The preset is read from the database, never copied here, so the layer is
 * what applying the preset the platform holds produces. A missing preset is a
 * hard stop — the migrations that insert the three presets did not run.
 */
export function resolveLearningRuleLayerRows(
  layers: readonly (GoldenLearningPresetLayer | GoldenLearningOwnLayer)[],
  presetByName: ReadonlyMap<string, GoldenLearningPresetRow>,
): Record<string, unknown>[] {
  const missing = layers
    .flatMap((layer) => ("presetName" in layer ? [layer.presetName] : []))
    .filter((name) => !presetByName.has(name));
  if (missing.length > 0) {
    throw new GoldenPlanError(
      `learning_presets does not carry: ${[...new Set(missing)].join(", ")} — run the migrations (0065 inserts the presets) before the golden seed`,
    );
  }
  return layers.map((layer) => {
    // 023 (#4017) — a layer with its own values and no preset, as the admin
    // rule editor writes it.
    if (!("presetName" in layer)) {
      return {
        id: layer.id,
        scopeKind: layer.scopeKind,
        scopeId: layer.scopeId,
        values: structuredClone(layer.values),
        appliedPresetId: null,
        version: layer.version ?? 1,
        createdAt: layer.createdAt,
        updatedAt: layer.updatedAt,
      };
    }
    const preset = presetByName.get(layer.presetName)!;
    return {
      id: layer.id,
      scopeKind: layer.scopeKind,
      scopeId: layer.scopeId,
      values: structuredClone(preset.values),
      appliedPresetId: preset.id,
      version: 1,
      createdAt: layer.createdAt,
      updatedAt: layer.updatedAt,
    };
  });
}

/** Builds the ordered, idempotent write plan for a dataset. */
export function buildGoldenSeedPlan(
  dataset: GoldenDataset,
  specialtyIdByName: ReadonlyMap<string, string>,
  learningPresetByName: ReadonlyMap<string, GoldenLearningPresetRow>,
  pointsContext: GoldenPointsContext,
  fileRows: readonly NewStoredFile[],
): GoldenSeedStep[] {
  const points = resolveGoldenPointsRows(dataset.pointsLedger, pointsContext);
  const fileKeys = new Set(fileRows.map((row) => row.storageKey));
  // Looked up in the database, not taken from the row: a database that held the
  // key before the seed wrote `files` has the file under another id.
  const fileIdOf = (key: string | null | undefined): SQL | null => {
    if (!key) return null;
    if (!fileKeys.has(key)) {
      throw new GoldenPlanError(`no files row for the seeded key "${key}"`);
    }
    return sql`(SELECT ${files.id} FROM ${files} WHERE ${files.storageKey} = ${key})`;
  };
  const steps: GoldenSeedStep[] = [
    step("users", users, dataset.users, ["id"]),
    step("files", files, fileRows, ["storageKey"], { setOnceKeys: ["id"] }),
    step(
      "experts",
      experts,
      dataset.experts.map(({ photoKey, ...row }) => ({
        ...row,
        photoFileId: fileIdOf(photoKey),
      })),
      ["id"],
    ),
    step("projects", projects, dataset.projects, ["id"]),
    step("directions", directions, dataset.directions, ["id"]),
    step(
      "organisations",
      organisations,
      dataset.partners.map(({ logoKey, ...row }) => ({
        ...row,
        logoFileId: fileIdOf(logoKey),
      })),
      ["id"],
    ),
    step(
      "organisation_role_assignments",
      organisationRoleAssignments,
      dataset.organisationRoleAssignments,
      ["organisationId", "roleId"],
    ),
    step(
      "events",
      events,
      dataset.events.map(({ programPdfKey: _, ...row }) => row),
      ["id"],
    ),
    // The ledger is append-only and partitioned by `created_at`, which its
    // key carries: the row's instant is fixed, so a re-run meets it.
    step(
      "audit_ledger",
      auditLedger,
      dataset.replacementMarks,
      ["id", "createdAt"],
      { appendOnly: true },
    ),
    step(
      "event_role_grants",
      eventRoleGrants,
      dataset.eventRoleGrants ?? [],
      ["userId", "role", "eventId"],
      { setOnceKeys: ["id", "createdAt"] },
    ),
    // `stream_config` is keyed by its event, not by a surrogate id.
    step("stream_config", streamConfig, dataset.streamConfig, ["eventId"]),
    step("event_experts", eventExperts, dataset.eventExperts, ["id"]),
    step("event_projects", eventProjects, dataset.eventProjects, ["id"]),
    // The three tables below carry a pairing that walks with the pin rather
    // than a pinned identity: see `replacesVolumeNamespace`.
    step("event_directions", eventDirections, dataset.eventDirections, ["id"], {
      replacesVolumeNamespace: GOLDEN_GROUP.eventDirections,
    }),
    step(
      "event_specialties",
      eventSpecialties,
      resolveEventSpecialtyRows(dataset.eventSpecialties, specialtyIdByName),
      ["id"],
      {
        replacesRowsOf: {
          parentKey: "eventId",
          ids: dataset.events.map((event) => event.id as string),
        },
      },
    ),
    step("registrations", registrations, dataset.registrations, ["id"], {
      replacesVolumeNamespace: GOLDEN_GROUP.registrations,
      volumeNamespaceChildren: [
        {
          name: "registration_attendance",
          table: registrationAttendance,
          parentKey: "registrationId",
        },
        // ADR-0016 design §2.19 (#4491).
        {
          name: "participation_outcomes",
          table: participationOutcomes,
          parentKey: "registrationId",
        },
        {
          name: "congress_submissions",
          table: congressSubmissions,
          parentKey: "registrationId",
        },
      ],
    }),
    // #4172 — a mark is keyed by its registration and day (no surrogate id); a
    // re-pin clears it with its registration (`volumeNamespaceChildren` above).
    step(
      "registration_attendance",
      registrationAttendance,
      dataset.registrationAttendance,
      ["registrationId", "day"],
    ),
    // One per registration. The step replaces those of every golden registration:
    // an end or a mark on a stand may have made its own, and one left on an event
    // that a re-pin opens again would stand for the next end.
    step(
      "participation_outcomes",
      participationOutcomes,
      dataset.participationOutcomes,
      ["registrationId"],
      {
        replacesRowsOf: {
          parentKey: "registrationId",
          ids: dataset.registrations.map((r) => r.id as string),
        },
      },
    ),
    // Keyed by the event (and the kind), like `stream_config`: one settings
    // row per congress, no surrogate id.
    step(
      "congress_submission_settings",
      congressSubmissionSettings,
      dataset.congressSubmissionSettings,
      ["eventId"],
    ),
    step(
      "congress_submission_kind_settings",
      congressSubmissionKindSettings,
      dataset.congressSubmissionKindSettings,
      ["eventId", "kind"],
    ),
    // #4172 — cleared with its registration on a re-pin, like the marks.
    step(
      "congress_submissions",
      congressSubmissions,
      dataset.congressSubmissions,
      ["id"],
    ),
    step("event_recordings", eventRecordings, dataset.eventRecordings, ["id"], {
      replacesVolumeNamespace: GOLDEN_GROUP.eventRecordings,
    }),
    step("consent_records", consentRecords, dataset.consentRecords, ["id"]),
    step(
      "doctor_specialties",
      doctorSpecialties,
      resolveDoctorSpecialtyRows(dataset.doctorSpecialties, specialtyIdByName),
      ["id"],
    ),
    step(
      "direction_specialties",
      directionSpecialties,
      resolveDirectionSpecialtyRows(
        dataset.directionSpecialties,
        specialtyIdByName,
      ),
      ["id"],
    ),
    step(
      "direction_adjacency",
      directionAdjacency,
      dataset.directionAdjacency,
      ["id"],
    ),
    step("project_experts", projectExperts, dataset.projectExperts, ["id"]),
    step(
      "project_organisations",
      projectOrganisations,
      dataset.projectPartners,
      ["id"],
    ),
    step("event_organisations", eventOrganisations, dataset.eventPartners, [
      "id",
    ]),
    // The result editor replaces a project's set with fresh ids (030 EARS-2), so
    // a stand re-run meets the row on its pinned (project, position) slot — the
    // unique `project_results_project_position_key` — not on a golden id the
    // stand may no longer hold.
    step("project_results", projectResults, dataset.projectResults, [
      "projectId",
      "position",
    ]),
    step("materials", materials, dataset.materials, ["id"]),
    // Unpublish removes a card and a re-publish writes a fresh id (048 EARS-6),
    // so a stand re-run meets the card on its unique source key
    // (`feed_entries_source_key`), not on a golden id the stand may no longer
    // hold. The card date is the material's first publication instant, kept
    // set-once with it so a re-run never makes the two disagree.
    step("feed_sources", feedSources, dataset.feedSources, ["id"]),
    step(
      "feed_entries",
      feedEntries,
      dataset.feedEntries,
      ["sourcePlatform", "sourceRef"],
      { setOnceKeys: ["publishedAt"] },
    ),
    // 048 EARS-27 — one row per Telegram message id of a card, keyed as the
    // webhook dedups it.
    step("feed_entry_messages", feedEntryMessages, dataset.feedEntryMessages, [
      "feedSourceId",
      "messageId",
    ]),
    // 048 EARS-43 — one row per VK object of a card, keyed as the connector
    // dedups it.
    step(
      "feed_entry_vk_objects",
      feedEntryVkObjects,
      dataset.feedEntryVkObjects,
      ["feedSourceId", "vkGroupId", "objectKind", "vkObjectId"],
    ),
    step("learning_schools", learningSchools, dataset.learningSchools, ["id"]),
    step("learning_courses", learningCourses, dataset.learningCourses, ["id"]),
    step("learning_modules", learningModules, dataset.learningModules, ["id"]),
    step("learning_lessons", learningLessons, dataset.learningLessons, ["id"]),
    step(
      "learning_lesson_events",
      learningLessonEvents,
      dataset.learningLessonEvents,
      ["id"],
    ),
    step("learning_steps", learningSteps, dataset.learningSteps, ["id"]),
    step(
      "learning_tests",
      learningTests,
      dataset.learningTests.filter((row) => row.stepId != null),
      ["stepId"],
    ),
    step(
      "learning_tests (test-out)",
      learningTests,
      dataset.learningTests.filter((row) => row.scopeItem != null),
      ["scopeItem"],
    ),
    step("learning_questions", learningQuestions, dataset.learningQuestions, [
      "id",
    ]),
    step("learning_options", learningOptions, dataset.learningOptions, ["id"]),
    step(
      "learning_question_items",
      learningQuestionItems,
      dataset.learningQuestionItems,
      ["id"],
    ),
    step(
      "learning_question_pairs",
      learningQuestionPairs,
      dataset.learningQuestionPairs,
      ["id"],
    ),
    step(
      "learning_rule_layers",
      learningRuleLayers,
      resolveLearningRuleLayerRows(
        dataset.learningRuleLayers,
        learningPresetByName,
      ),
      ["scopeKind", "scopeId"],
    ),
    // #4012 (024 EARS-31) — a rule change is a record of a save that happened:
    // a re-run inserts it once and never rewrites it.
    step(
      "learning_rule_changes",
      learningRuleChanges,
      dataset.learningRuleChanges,
      ["id"],
      { appendOnly: true },
    ),
    // 023 EARS-5 (#4017) — `learning_facts` is append-only (a trigger refuses
    // UPDATE): a re-run meets a fact on its client event key and leaves it.
    step(
      "learning_facts",
      learningFacts,
      dataset.learningFacts,
      ["personId", "eventId"],
      { appendOnly: true },
    ),
    // #4012 — a submitted attempt is never edited, and the projection belongs
    // to the doctor's next real fact or rule change once written: a re-run
    // inserts what is missing and leaves a row a slot has since moved.
    step(
      "learning_attempts",
      learningAttempts,
      dataset.learningAttempts,
      ["id"],
      { appendOnly: true },
    ),
    step(
      "learning_node_status",
      learningNodeStatus,
      dataset.learningNodeStatus,
      ["personId", "itemId"],
      { appendOnly: true },
    ),
    // 023 EARS-7 (#4019) — one interest per (doctor, school), keyed as the
    // register upsert writes it; after its school and doctors.
    step(
      "learning_school_interests",
      learningSchoolInterests,
      dataset.learningSchoolInterests,
      ["personId", "schoolId"],
    ),
    // 024 EARS-23 (#4013) — a rating belongs to its doctor once written, and a
    // feedback is never edited: a re-run inserts what is missing.
    step(
      "learning_lesson_ratings",
      learningLessonRatings,
      dataset.learningLessonRatings,
      ["personId", "lessonId"],
      { appendOnly: true },
    ),
    step(
      "learning_feedback",
      learningFeedback,
      dataset.learningFeedback,
      ["id"],
      { appendOnly: true },
    ),
    // 023 EARS-18 (#4021) — a review is its doctor's and the staff's decision
    // once written: a re-run inserts what is missing.
    step(
      "learning_reviews",
      learningReviews,
      dataset.learningReviews,
      ["personId", "courseId"],
      { appendOnly: true },
    ),
    // 023 EARS-16 (#4022) — a request is its doctor's once sent: a re-run
    // inserts what is missing.
    step(
      "learning_mentoring_requests",
      learningMentoringRequests,
      dataset.learningMentoringRequests,
      ["id"],
      { appendOnly: true },
    ),
    // #4172 — the 025 ledger is append-only (triggers refuse UPDATE/DELETE):
    // an account opened before meets its (subject, unit) key and keeps its
    // id, and the facts the ledger already holds were dropped from `points`
    // (the engine's dedupe on `points_posting_keys`), so a re-seed adds none.
    step(
      "points_accounts",
      pointsAccounts,
      dataset.pointsLedger.accounts,
      ["subjectKind", "subjectId", "unit"],
      { appendOnly: true },
    ),
    step(
      "points_posting_keys",
      pointsPostingKeys,
      points.pointsPostingKeys,
      ["eventId"],
      { appendOnly: true },
    ),
    step("points_facts", pointsFacts, points.pointsFacts, ["eventId"], {
      appendOnly: true,
    }),
    step(
      "points_postings",
      pointsPostings,
      points.pointsPostings,
      ["eventId", "leg", "occurredAt"],
      { appendOnly: true },
    ),
    // 033 (#4030) — an application moves through the admin queue (status,
    // erasure) and a note is erased to the sentinel: a re-run inserts what is
    // missing and never rewinds a row a slot has since moved — a rewrite would
    // undo an erasure.
    step("applications", applications, dataset.applications, ["id"], {
      appendOnly: true,
    }),
    step(
      "application_notes",
      applicationNotes,
      dataset.applicationNotes,
      ["id"],
      { appendOnly: true },
    ),
    // ADR-0016 design §2.22 (#4613) — `sent_at` moves with «now» and is part of
    // the primary key (the partition key), so a re-run replaces the rows: an
    // upsert would add a second row under each id.
    step("message_log", messageLog, dataset.messageLog, ["id", "sentAt"], {
      replacesVolumeNamespace: GOLDEN_GROUP.messageLog,
    }),
    // 052 (#5025) — a stand moves these rows on: a tester closes the open poll,
    // opens the draft, votes. A re-run puts the polls back whole, because an
    // upsert in place meets `event_polls_one_open_per_event` and leaves the
    // tester's votes behind. Votes go before the options they name. A poll the
    // tester created stays, closed by the executor if it is open on a golden event.
    step("event_polls", eventPolls, dataset.eventPolls, ["id"], {
      replacesVolumeNamespace: GOLDEN_GROUP.eventPolls,
      volumeNamespaceChildren: [
        {
          name: "event_poll_vote_options",
          table: eventPollVoteOptions,
          parentKey: "pollId",
        },
        {
          name: "event_poll_votes",
          table: eventPollVotes,
          parentKey: "pollId",
        },
        {
          name: "event_poll_options",
          table: eventPollOptions,
          parentKey: "pollId",
        },
      ],
    }),
    step("event_poll_options", eventPollOptions, dataset.eventPollOptions, [
      "id",
    ]),
    step("event_poll_votes", eventPollVotes, dataset.eventPollVotes, ["id"]),
    step(
      "event_poll_vote_options",
      eventPollVoteOptions,
      dataset.eventPollVoteOptions,
      ["voteId", "optionId"],
    ),
    // Which events publish a programme moves with the pin, so a re-run replaces the
    // links. One that the migration of #4610 made has an id of its own: it is found by its
    // place and takes the golden id.
    step(
      "event_programme_files",
      eventProgrammeFiles,
      goldenEventProgrammeFiles(dataset.events).map(({ fileKey, ...row }) => ({
        ...row,
        fileId: fileIdOf(fileKey),
      })),
      ["eventId", "position"],
      { replacesVolumeNamespace: GOLDEN_GROUP.eventProgrammeFiles },
    ),
    step(
      "programme_days",
      programmeDays,
      dataset.eventProgramme.programmeDays,
      ["id"],
    ),
    step(
      "programme_sections",
      programmeSections,
      dataset.eventProgramme.programmeSections,
      ["id"],
    ),
    step(
      "programme_talks",
      programmeTalks,
      dataset.eventProgramme.programmeTalks,
      ["id"],
    ),
    step(
      "programme_section_moderators",
      programmeSectionModerators,
      dataset.eventProgramme.programmeSectionModerators,
      ["id"],
    ),
    step(
      "programme_talk_speakers",
      programmeTalkSpeakers,
      dataset.eventProgramme.programmeTalkSpeakers,
      ["id"],
    ),
  ];

  const planned = steps.map((s) => s.name);
  const expected = [...GOLDEN_SEED_ORDER];
  if (planned.join(",") !== expected.join(",")) {
    throw new GoldenPlanError(
      `golden seed plan order drifted from GOLDEN_SEED_ORDER: ${planned.join(", ")}`,
    );
  }
  return steps;
}

/**
 * Columns a re-run must NOT rewrite.
 *
 * `first_published_at` is a publication instant: the `taxonomy_first_published_at_set_once`
 * trigger (migration 0015, attached to every publishable taxonomy table) raises a
 * `check_violation` when an UPDATE moves or clears it. A slot database is cloned from the
 * `ds_golden` template, so its rows already carry the instant the template build wrote —
 * a re-run that tried to refresh it would abort the whole seed transaction. The insert
 * still writes it; a re-run keeps the instant of that first write and refreshes every
 * other column.
 */
const SET_ONCE_KEYS = ["firstPublishedAt"] as const;

function step(
  name: string,
  table: unknown,
  rows: readonly Record<string, unknown>[],
  conflictKeys: string[],
  options: {
    replacesVolumeNamespace?: number;
    volumeNamespaceChildren?: GoldenVolumeChild[];
    replacesRowsOf?: GoldenSeedStep["replacesRowsOf"];
    /** Step-specific columns a re-run keeps, on top of {@link SET_ONCE_KEYS}. */
    setOnceKeys?: string[];
    /** An append-only table: a re-run inserts what is missing and updates nothing. */
    appendOnly?: boolean;
  } = {},
): GoldenSeedStep {
  const setOnce = new Set<string>([
    ...SET_ONCE_KEYS,
    ...(options.setOnceKeys ?? []),
  ]);
  const keys = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row)) keys.add(key);
  return {
    name,
    table,
    rows: rows as Record<string, unknown>[],
    conflictKeys,
    ...(options.replacesVolumeNamespace === undefined
      ? {}
      : { replacesVolumeNamespace: options.replacesVolumeNamespace }),
    ...(options.volumeNamespaceChildren === undefined
      ? {}
      : { volumeNamespaceChildren: options.volumeNamespaceChildren }),
    ...(options.replacesRowsOf === undefined
      ? {}
      : { replacesRowsOf: options.replacesRowsOf }),
    // A re-run refreshes every non-key column it wrote, minus the set-once
    // publication instants. Columns the dataset never sets are left alone
    // rather than reset to a default: the seed owns what it writes, not the
    // whole row.
    updateKeys: options.appendOnly
      ? []
      : [...keys].filter(
          (key) => !conflictKeys.includes(key) && !setOnce.has(key),
        ),
    fillKeys: options.appendOnly
      ? []
      : SET_ONCE_KEYS.filter((key) => keys.has(key)),
  };
}

/**
 * Referential problems inside the dataset, as human-readable lines.
 *
 * Cheaper and far more legible than discovering the same defect as a Postgres
 * FK violation two minutes into a template build, and it runs with no database
 * at all — which is the only reason CI can guard the golden dataset.
 */
export function goldenReferentialIssues(dataset: GoldenDataset): string[] {
  const issues: string[] = [];
  const userIds = idSet(dataset.users);
  const eventIds = idSet(dataset.events);
  const expertIds = idSet(dataset.experts);
  const projectIds = idSet(dataset.projects);

  const check = <T extends object>(
    label: string,
    rows: readonly T[],
    key: keyof T & string,
    known: ReadonlySet<string>,
  ) => {
    for (const row of rows) {
      const value = (row as Record<string, unknown>)[key];
      if (typeof value !== "string" || !known.has(value)) {
        issues.push(
          `${label}.${key} references an unknown row: ${String(value)}`,
        );
      }
    }
  };

  check("event_role_grants", dataset.eventRoleGrants ?? [], "userId", userIds);
  check(
    "event_role_grants",
    dataset.eventRoleGrants ?? [],
    "eventId",
    eventIds,
  );
  check("registrations", dataset.registrations, "userId", userIds);
  check("registrations", dataset.registrations, "eventId", eventIds);
  check("consent_records", dataset.consentRecords, "userId", userIds);
  check("event_recordings", dataset.eventRecordings, "eventId", eventIds);
  check("stream_config", dataset.streamConfig, "eventId", eventIds);
  check(
    "congress_submission_settings",
    dataset.congressSubmissionSettings,
    "eventId",
    eventIds,
  );
  check(
    "congress_submission_kind_settings",
    dataset.congressSubmissionKindSettings,
    "eventId",
    new Set(dataset.congressSubmissionSettings.map((row) => row.eventId)),
  );
  check("event_experts", dataset.eventExperts, "eventId", eventIds);
  check("event_experts", dataset.eventExperts, "expertId", expertIds);
  // 012 EARS-26 — the kinds are migration 0046's seed rows, not golden rows.
  check(
    "events",
    dataset.events,
    "kindId",
    new Set(Object.values(SEED_EVENT_KINDS).map((kind) => kind.id)),
  );
  check("event_projects", dataset.eventProjects, "eventId", eventIds);
  check("event_projects", dataset.eventProjects, "projectId", projectIds);
  check("doctor_specialties", dataset.doctorSpecialties, "doctorId", userIds);

  // #2213 — the taxonomy link tables.
  const directionIds = idSet(dataset.directions);
  const partnerIds = idSet(dataset.partners);
  check(
    "direction_specialties",
    dataset.directionSpecialties,
    "directionId",
    directionIds,
  );
  check(
    "direction_adjacency",
    dataset.directionAdjacency,
    "directionId",
    directionIds,
  );
  check(
    "direction_adjacency",
    dataset.directionAdjacency,
    "adjacentDirectionId",
    directionIds,
  );
  check("event_directions", dataset.eventDirections, "eventId", eventIds);
  check(
    "event_directions",
    dataset.eventDirections,
    "directionId",
    directionIds,
  );
  check("event_specialties", dataset.eventSpecialties, "eventId", eventIds);
  check("project_experts", dataset.projectExperts, "projectId", projectIds);
  check("project_experts", dataset.projectExperts, "expertId", expertIds);
  check(
    "project_organisations",
    dataset.projectPartners,
    "projectId",
    projectIds,
  );
  check(
    "project_organisations",
    dataset.projectPartners,
    "organisationId",
    partnerIds,
  );
  check("event_organisations", dataset.eventPartners, "eventId", eventIds);
  check(
    "event_organisations",
    dataset.eventPartners,
    "organisationId",
    partnerIds,
  );
  check("project_results", dataset.projectResults, "projectId", projectIds);
  check(
    "organisation_role_assignments",
    dataset.organisationRoleAssignments,
    "organisationId",
    partnerIds,
  );

  // 048 (#3705) — a material's expert / partner, and the card's material.
  check(
    "materials",
    dataset.materials.filter((row) => row.expertId != null),
    "expertId",
    expertIds,
  );
  check(
    "materials",
    dataset.materials.filter((row) => row.partnerOrganisationId != null),
    "partnerOrganisationId",
    partnerIds,
  );
  check(
    "feed_entries",
    dataset.feedEntries.filter((row) => row.sourcePlatform === "academy"),
    "materialId",
    idSet(dataset.materials),
  );
  // 048 slice 2 (#4172) — a network card and its message ids name their source.
  const feedSourceIds = idSet(dataset.feedSources);
  check(
    "feed_entries",
    dataset.feedEntries.filter((row) => row.sourcePlatform !== "academy"),
    "feedSourceId",
    feedSourceIds,
  );
  check(
    "feed_entry_messages",
    dataset.feedEntryMessages,
    "feedSourceId",
    feedSourceIds,
  );
  check(
    "feed_entry_messages",
    dataset.feedEntryMessages,
    "feedEntryId",
    idSet(dataset.feedEntries),
  );
  check(
    "feed_entry_vk_objects",
    dataset.feedEntryVkObjects,
    "feedSourceId",
    feedSourceIds,
  );
  check(
    "feed_entry_vk_objects",
    dataset.feedEntryVkObjects,
    "feedEntryId",
    idSet(dataset.feedEntries),
  );

  // 046 / 044 (#4172) — a submission and a desk mark hang off a registration.
  const registrationIds = idSet(dataset.registrations);
  check(
    "congress_submissions",
    dataset.congressSubmissions,
    "registrationId",
    registrationIds,
  );
  check(
    "congress_submissions",
    dataset.congressSubmissions,
    "eventId",
    eventIds,
  );
  check("congress_submissions", dataset.congressSubmissions, "userId", userIds);
  check(
    "registration_attendance",
    dataset.registrationAttendance,
    "registrationId",
    registrationIds,
  );
  check(
    "participation_outcomes",
    dataset.participationOutcomes,
    "registrationId",
    registrationIds,
  );

  // 024 (#4059) — the learning course hangs together top to bottom.
  check(
    "learning_schools",
    dataset.learningSchools,
    "directionId",
    directionIds,
  );
  check("learning_schools", dataset.learningSchools, "leadExpertId", expertIds);
  check("learning_schools", dataset.learningSchools, "projectId", projectIds);
  check(
    "learning_school_interests",
    dataset.learningSchoolInterests,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_school_interests",
    dataset.learningSchoolInterests,
    "schoolId",
    idSet(dataset.learningSchools),
  );
  check(
    "learning_courses",
    dataset.learningCourses,
    "schoolId",
    idSet(dataset.learningSchools),
  );
  check("learning_courses", dataset.learningCourses, "projectId", projectIds);
  const courseIds = idSet(dataset.learningCourses);
  check("learning_modules", dataset.learningModules, "courseId", courseIds);
  check(
    "learning_lessons",
    dataset.learningLessons,
    "moduleId",
    idSet(dataset.learningModules),
  );
  check("learning_lessons", dataset.learningLessons, "projectId", projectIds);
  check(
    "learning_lesson_events",
    dataset.learningLessonEvents,
    "lessonId",
    idSet(dataset.learningLessons),
  );
  check(
    "learning_lesson_events",
    dataset.learningLessonEvents,
    "eventId",
    eventIds,
  );
  check(
    "learning_lesson_events",
    dataset.learningLessonEvents.filter((row) => row.substituteForId != null),
    "substituteForId",
    idSet(dataset.learningLessonEvents),
  );
  check(
    "events",
    dataset.events.filter((row) => row.replacementEventId != null),
    "replacementEventId",
    eventIds,
  );
  check(
    "learning_steps",
    dataset.learningSteps,
    "lessonId",
    idSet(dataset.learningLessons),
  );
  const testStepIds = new Set(
    dataset.learningSteps
      .filter((row) => row.type === "test")
      .map((row) => row.id as string),
  );
  check(
    "learning_tests",
    dataset.learningTests.filter((row) => row.scopeItem == null),
    "stepId",
    testStepIds,
  );
  check(
    "learning_tests",
    dataset.learningTests.filter((row) => row.scopeItem != null),
    "scopeItem",
    idSet(dataset.learningLessons),
  );
  // A test's id is the id of what it belongs to (`learning_tests.id`).
  const testIds = new Set(
    dataset.learningTests.map((row) => (row.stepId ?? row.scopeItem) as string),
  );
  check("learning_questions", dataset.learningQuestions, "testId", testIds);
  check(
    "learning_options",
    dataset.learningOptions,
    "questionId",
    idSet(dataset.learningQuestions),
  );
  check(
    "learning_question_items",
    dataset.learningQuestionItems,
    "questionId",
    idSet(dataset.learningQuestions),
  );
  check(
    "learning_question_pairs",
    dataset.learningQuestionPairs,
    "questionId",
    idSet(dataset.learningQuestions),
  );
  check(
    "learning_rule_layers",
    dataset.learningRuleLayers,
    "scopeId",
    new Set([...courseIds, ...idSet(dataset.learningSchools)]),
  );
  check(
    "learning_modules",
    dataset.learningModules.filter((m) => m.clubEventId),
    "clubEventId",
    idSet(dataset.events),
  );
  check(
    "learning_mentoring_requests",
    dataset.learningMentoringRequests,
    "schoolId",
    idSet(dataset.learningSchools),
  );
  check(
    "learning_mentoring_requests",
    dataset.learningMentoringRequests,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_rule_changes",
    dataset.learningRuleChanges,
    "scopeId",
    courseIds,
  );
  // A fact names a step, or — `event-attended` — the event as its item.
  check(
    "learning_facts",
    dataset.learningFacts.filter((row) => row.kind !== "event-attended"),
    "stepId",
    idSet(dataset.learningSteps),
  );
  check(
    "learning_facts",
    dataset.learningFacts.filter((row) => row.kind === "event-attended"),
    "itemRef",
    eventIds,
  );
  check(
    "learning_facts",
    dataset.learningFacts,
    "personId",
    idSet(dataset.users),
  );
  check("learning_attempts", dataset.learningAttempts, "testId", testIds);
  check(
    "learning_attempts",
    dataset.learningAttempts,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_node_status",
    dataset.learningNodeStatus,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_node_status",
    dataset.learningNodeStatus,
    "causeId",
    idSet(dataset.learningFacts),
  );
  check(
    "learning_lesson_ratings",
    dataset.learningLessonRatings,
    "lessonId",
    idSet(dataset.learningLessons),
  );
  check(
    "learning_lesson_ratings",
    dataset.learningLessonRatings,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_feedback",
    dataset.learningFeedback,
    "stepId",
    idSet(dataset.learningSteps),
  );
  check(
    "learning_feedback",
    dataset.learningFeedback,
    "personId",
    idSet(dataset.users),
  );
  check(
    "learning_reviews",
    dataset.learningReviews,
    "courseId",
    idSet(dataset.learningCourses),
  );
  check(
    "learning_reviews",
    dataset.learningReviews,
    "personId",
    idSet(dataset.users),
  );

  // 052 (#5025) — a poll hangs off its event, a vote off its poll and voter.
  const pollIds = idSet(dataset.eventPolls);
  check("event_polls", dataset.eventPolls, "eventId", eventIds);
  check("event_poll_options", dataset.eventPollOptions, "pollId", pollIds);
  check("event_poll_votes", dataset.eventPollVotes, "pollId", pollIds);
  check("event_poll_votes", dataset.eventPollVotes, "userId", userIds);
  check(
    "event_poll_vote_options",
    dataset.eventPollVoteOptions,
    "voteId",
    idSet(dataset.eventPollVotes),
  );
  check(
    "event_poll_vote_options",
    dataset.eventPollVoteOptions,
    "optionId",
    idSet(dataset.eventPollOptions),
  );

  return issues;
}

function idSet<T extends object>(rows: readonly T[]): Set<string> {
  return new Set(
    rows
      .map((row) => (row as Record<string, unknown>).id)
      .filter((id): id is string => typeof id === "string"),
  );
}
