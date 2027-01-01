// #2063 — the golden dataset itself: every row the staging template database
// carries, derived from ONE resolved «now» and a fixed identity catalogue.
//
// Shape rules this module obeys, all of them load-bearing for the §9 drift rule:
//   * no `Date.now()`, no `new Date()` without an argument, no `defaultNow()`
//     reliance — `created_at`/`updated_at` are written explicitly, otherwise two
//     builds of `ds_golden` differ in every row's audit columns;
//   * no generated ids — identities come from `ids.ts`;
//   * no IdP writes — `zitadel_sub` mirrors an env-declared subject (`idp.ts`).
//
// The dataset covers every state the specs distinguish, because a regression
// contour that only carries the happy path proves only the happy path.

import type { NewConsentRecord } from "../../schema/consent-records.js";
import type {
  congressSubmissionKindSettings,
  congressSubmissionSettings,
} from "../../schema/congress-submission-settings.js";
import type { EventRoleGrant } from "../../schema/event-role-grants.js";
import type { NewEventRecording } from "../../schema/event-recordings.js";
import type { NewFeedEntry, NewMaterial } from "../../schema/materials.js";
import {
  buildGoldenLearning,
  type GoldenLearning,
  type GoldenLearningPresetLayer,
} from "./learning.js";
import {
  buildGoldenLearningVolume,
  type GoldenLearningOwnLayer,
  type GoldenLearningVolume,
} from "./learning-volume.js";
import {
  buildGoldenAttendanceFacts,
  buildGoldenAttendeeRegistrations,
  buildGoldenLessonEvents,
  buildGoldenLessonOnlyEvents,
  buildGoldenReplacementMarks,
  type GoldenLessonEvent,
} from "./learning-lesson-events.js";
import { buildGoldenParticipationOutcomes } from "./participation-outcomes.js";
import type { NewEvent, NewStreamConfigRow } from "../../schema/events.js";
import type { NewParticipationOutcome } from "../../schema/participation-outcomes.js";
import type { NewRegistration } from "../../schema/registrations.js";
import type {
  NewDirection,
  NewDirectionAdjacency,
  NewEventDirection,
  NewEventExpert,
  NewEventProject,
  NewOrganisationRoleAssignment,
  NewProject,
  NewProjectExpert,
  NewProjectOrganisation,
  NewEventOrganisation,
  NewProjectResult,
} from "../../schema/taxonomy.js";
import { SEED_ORGANISATION_ROLES } from "../../schema/taxonomy.js";
import type { NewUser } from "../../schema/users.js";
import { RAZDEL_I_NAMES } from "../specialties-minzdrav.data.js";
import { GOLDEN_CONSENT_PURPOSES, GOLDEN_CONSENT_VERSION } from "./consent.js";
import {
  golden,
  GOLDEN_EVENT_SPECIALTY_SLOTS,
  GOLDEN_GROUP,
  goldenUuid,
  SEED_EVENT_KINDS,
  SEED_PROJECT_OUTPUT_KINDS,
  stageAgentCommittee,
} from "./ids.js";
import {
  buildGoldenCongressVolume,
  type GoldenCongressVolume,
} from "./congress-volume.js";
import {
  buildGoldenApplicationsVolume,
  type GoldenApplicationsVolume,
} from "./applications-volume.js";
import { buildGoldenMessageLogVolume } from "./message-log-volume.js";
import type { NewMessageLogRow } from "../../schema/message-log.js";
import {
  buildGoldenEventPollsVolume,
  buildGoldenRoomViewers,
  type GoldenEventPollsVolume,
} from "./event-polls-volume.js";
import { buildGoldenCityEvents } from "./city-events.js";
import { buildGoldenExpertPage } from "./expert-page.js";
import { buildGoldenPartnerPage } from "./partner-page.js";
import { buildGoldenPartnersCatalogue } from "./partners-catalogue.js";
import { buildGoldenFeedVolume, type GoldenFeedVolume } from "./feed-volume.js";
import { buildGoldenLearners } from "./learning-results.js";
import {
  buildGoldenPointsLedger,
  type GoldenPointsLedger,
} from "./points-ledger.js";
import {
  buildGoldenEventProgramme,
  type GoldenEventProgramme,
} from "./event-programme.js";
import type { GoldenSubjectMap } from "./idp.js";
import { GOLDEN_IDP_ACCOUNTS } from "./idp.js";
import {
  goldenDateOnly,
  goldenLiveStart,
  goldenMskMidnight,
  shiftFromNow,
} from "./now.js";
import {
  expertPhotoKey,
  type GoldenEventRow,
  type GoldenExpertRow,
  type GoldenPartnerRow,
} from "./programme.js";
import {
  buildGoldenVolume,
  goldenDirectionId,
  goldenPartnerId,
  GOLDEN_VOLUME_ORDINAL_BASE,
} from "./volume.js";

// The pinned legal acceptances live in `consent.ts` so the volume half can write
// them without importing this module back (a runtime cycle). Re-exported here so
// the public surface of the dataset is unchanged.
export { GOLDEN_CONSENT_PURPOSES, GOLDEN_CONSENT_VERSION } from "./consent.js";

/**
 * A doctor↔specialty link BEFORE resolution.
 *
 * `specialties_minzdrav.id` belongs to the book seed
 * (`seedSpecialtiesMinzdrav`), not to this dataset. The seed derives it from the
 * row's `code`, so a freshly built template gets the same id every time — but a
 * database seeded before that derivation still holds a random id, and the
 * conflict branch never rewrites one. Pinning an id here would make the golden
 * seed depend on a value it does not own. The link therefore carries the stable
 * `name`, and the planner resolves it to an id at seed time.
 */
export interface GoldenDoctorSpecialtyLink {
  id: string;
  doctorId: string;
  specialtyName: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A direction↔specialty link BEFORE resolution.
 *
 * Carries the specialty's NAME for the same reason {@link GoldenDoctorSpecialtyLink}
 * does: `specialties_minzdrav.id` belongs to the book seed, and the planner
 * resolves the name against whatever the target database actually carries
 * (`resolveDirectionSpecialtyRows`).
 */
export interface GoldenDirectionSpecialtyLink {
  id: string;
  directionId: string;
  specialtyName: string;
  status: "active" | "retired";
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** An event↔specialty link, resolved through the book like the two above. */
export interface GoldenEventSpecialtyLink {
  id: string;
  eventId: string;
  specialtyName: string;
  isPrimary: boolean;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface GoldenDataset {
  eventRoleGrants?: EventRoleGrant[];
  users: NewUser[];
  experts: GoldenExpertRow[];
  projects: NewProject[];
  events: GoldenEventRow[];
  /** 024 EARS-63 (#4880) — the marks of the replaced events, and no other ledger row. */
  replacementMarks: ReturnType<typeof buildGoldenReplacementMarks>;
  streamConfig: NewStreamConfigRow[];
  congressSubmissionSettings: (typeof congressSubmissionSettings.$inferInsert)[];
  congressSubmissionKindSettings: (typeof congressSubmissionKindSettings.$inferInsert)[];
  /** 046 / 044 (#4172) — the volume congresses' submissions and desk marks. */
  congressSubmissions: GoldenCongressVolume["congressSubmissions"];
  registrationAttendance: GoldenCongressVolume["registrationAttendance"];
  /** ADR-0016 design §2.19 (#4491) — of the registrations on events that are over. */
  participationOutcomes: NewParticipationOutcome[];
  eventExperts: NewEventExpert[];
  eventProjects: NewEventProject[];
  registrations: NewRegistration[];
  eventRecordings: NewEventRecording[];
  consentRecords: NewConsentRecord[];
  doctorSpecialties: GoldenDoctorSpecialtyLink[];
  directions: NewDirection[];
  partners: GoldenPartnerRow[];
  /** 032 EARS-11 — every volume partner holds «Инвестор»; #5006 adds the other roles. */
  organisationRoleAssignments: NewOrganisationRoleAssignment[];
  directionSpecialties: GoldenDirectionSpecialtyLink[];
  directionAdjacency: NewDirectionAdjacency[];
  eventDirections: NewEventDirection[];
  projectExperts: NewProjectExpert[];
  projectPartners: NewProjectOrganisation[];
  /** ADR-0016 design §2.17 (#2612) — the specialties of every event for doctors. */
  eventSpecialties: GoldenEventSpecialtyLink[];
  /** ADR-0016 design §2.17 (#4609) — the volume events' partner links. */
  eventPartners: NewEventOrganisation[];
  /**
   * 030 EARS-2 / EARS-17 — the ordered results of every published project but
   * `golden.projects.publishedNoResults` (see `buildProjectResults`).
   */
  projectResults: NewProjectResult[];
  /** 048 (#3705) — the own materials and the feed cards they publish. */
  materials: NewMaterial[];
  feedEntries: NewFeedEntry[];
  /** 048 slice 2 (#4172) — the connected network sources and their posts' message ids. */
  feedSources: GoldenFeedVolume["feedSources"];
  feedEntryMessages: GoldenFeedVolume["feedEntryMessages"];
  /** 048 slice 3 (#4004) — the VK publications' dedup keys. */
  feedEntryVkObjects: GoldenFeedVolume["feedEntryVkObjects"];
  /**
   * 024 (#4059) — the golden learning course (`learning.ts`), and 023 (#4017)
   * the schools at volume with the golden doctor's facts (`learning-volume.ts`).
   */
  learningSchools: GoldenLearning["learningSchools"];
  learningCourses: GoldenLearning["learningCourses"];
  learningModules: GoldenLearning["learningModules"];
  learningLessons: GoldenLearning["learningLessons"];
  /** 024 EARS-56 (#4839) — the events of the long paths' lessons. */
  learningLessonEvents: GoldenLessonEvent[];
  learningSteps: GoldenLearning["learningSteps"];
  learningTests: GoldenLearning["learningTests"];
  learningQuestions: GoldenLearning["learningQuestions"];
  learningOptions: GoldenLearning["learningOptions"];
  learningQuestionItems: GoldenLearningVolume["learningQuestionItems"];
  learningQuestionPairs: GoldenLearningVolume["learningQuestionPairs"];
  learningRuleLayers: (GoldenLearningPresetLayer | GoldenLearningOwnLayer)[];
  learningFacts: GoldenLearningVolume["learningFacts"];
  /** #4012 — the long paths' submitted attempts and their status projection. */
  learningAttempts: GoldenLearningVolume["learningAttempts"];
  learningNodeStatus: GoldenLearningVolume["learningNodeStatus"];
  /** #4012 — the past rule change on the 30-module path (024 EARS-31). */
  learningRuleChanges: GoldenLearningVolume["learningRuleChanges"];
  /** #4019 — the «скоро» school's interests (023 EARS-7). */
  learningSchoolInterests: GoldenLearningVolume["learningSchoolInterests"];
  /** 024 EARS-23 (#4013) — the lesson ratings and the partner-step feedback. */
  learningLessonRatings: GoldenLearningVolume["learningLessonRatings"];
  learningFeedback: GoldenLearningVolume["learningFeedback"];
  /** 023 EARS-18…EARS-20 (#4021) — the graduate reviews (`learning-reviews.ts`). */
  learningReviews: GoldenLearningVolume["learningReviews"];
  /** 023 EARS-16 (#4022) — the mentoring requests (`learning-mentoring.ts`). */
  learningMentoringRequests: GoldenLearningVolume["learningMentoringRequests"];
  /** #4172 — the golden doctors' attention-points accruals (`points-ledger.ts`). */
  pointsLedger: GoldenPointsLedger;
  /** 033 (#4030) — the admin «Заявки» queue and its team notes. */
  applications: GoldenApplicationsVolume["applications"];
  applicationNotes: GoldenApplicationsVolume["applicationNotes"];
  /** ADR-0016 design §2.22 (#4613) — the outgoing-message log. */
  messageLog: NewMessageLogRow[];
  /** 052 (#5025) — the polls of a live event and an ended one, with their votes. */
  eventPolls: GoldenEventPollsVolume["eventPolls"];
  eventPollOptions: GoldenEventPollsVolume["eventPollOptions"];
  eventPollVotes: GoldenEventPollsVolume["eventPollVotes"];
  eventPollVoteOptions: GoldenEventPollsVolume["eventPollVoteOptions"];
  /** ADR-0016 design §2.18 (#4610) — the programme of the upcoming volume congress. */
  eventProgramme: GoldenEventProgramme;
}

/** Raised when the dataset itself is inconsistent — a fixture defect, not a run defect. */
export class GoldenDatasetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoldenDatasetError";
  }
}

/**
 * #2805 — the verified doctor's registrations, as the shape each worker-pool copy
 * repeats (event + offset). Kept beside the named rows' own offsets below.
 */
const VERIFIED_REGISTRATION_TEMPLATE = [
  { eventId: golden.events.upcoming.id, registeredAt: { days: -10 } },
  { eventId: golden.events.live.id, registeredAt: { days: -5 } },
  { eventId: golden.events.academyLive.id, registeredAt: { days: -5 } },
  { eventId: golden.events.pastWithRecording.id, registeredAt: { days: -40 } },
  { eventId: golden.events.doctorCongress.id, registeredAt: { days: -5 } },
] as const;

/**
 * Builds every golden row for the resolved «now» (see `now.ts`).
 *
 * The same timestamp and subjects always yield byte-identical rows.
 */
export function buildGoldenDataset(
  now: Date,
  subjects: GoldenSubjectMap,
  committeeSubject?: string,
  committeeEmail: string = stageAgentCommittee.email,
): GoldenDataset {
  const at = (offset: Parameters<typeof shiftFromNow>[1]) =>
    shiftFromNow(now, offset);
  const created = at({ days: -90 });
  if (committeeSubject && Object.values(subjects).includes(committeeSubject)) {
    throw new GoldenDatasetError(
      "stage committee subject is already used by a golden account",
    );
  }

  const subjectOf = (key: keyof GoldenSubjectMap): string => {
    const subject = subjects[key];
    if (!subject) {
      throw new GoldenDatasetError(`no IdP subject declared for ${key}`);
    }
    return subject;
  };

  const accountOf = (key: keyof GoldenSubjectMap) => {
    const account = GOLDEN_IDP_ACCOUNTS.find((a) => a.key === key);
    if (!account) {
      throw new GoldenDatasetError(`no IdP account declared for ${key}`);
    }
    return account;
  };

  const doctors = golden.doctors;
  const admin = golden.admins.platform;
  // #2805 — the pool copies of the verified doctor (index 0 is the original,
  // already a named row above), so each parallel worker signs in as its own.
  const verifiedPool = golden.workerPool.verifiedCardiologist.slice(1);

  // #2213 — the volume half. APPENDED after every named row, never interleaved:
  // the catalogue rows keep their ids, their offsets and their position, so a
  // scenario compiled against the named dataset sees exactly what it saw before.
  const volume = buildGoldenVolume(now);
  const learners = buildGoldenLearners(now);
  // 052 (#5025) — the viewers of the two poll events who are no learners.
  const roomViewers = buildGoldenRoomViewers(now);
  // #4827 — the states of an Academy expert page.
  const expertPage = buildGoldenExpertPage(now, created);
  // #5007 — the volume of the Academy partners catalogue.
  const partnersCatalogue = buildGoldenPartnersCatalogue(now, created);
  // #5006 — the states of an Academy partner page.
  const partnerPage = buildGoldenPartnerPage(now, created, {
    expertPageEvents: expertPage.events,
    volumeEvents: volume.events,
  });
  // #4172 — the congresses at volume, their registrants, submissions and marks.
  const congressVolume = buildGoldenCongressVolume(now, volume);
  // 033 (#4030) — the application queue, filed by volume doctors and learners.
  const applicationQueue = buildGoldenApplicationsVolume(now, {
    doctors: volume.users,
    learners: learners.users,
    adminId: admin.id,
  });

  const committeeRole = "congress-program-committee";
  const users: NewUser[] = [
    mirrorUser(doctors.unverified, subjectOf("doctorUnverified"), {
      role: accountOf("doctorUnverified").role,
      emailVerified: accountOf("doctorUnverified").emailVerified,
      created,
      updated: created,
    }),
    mirrorUser(doctors.verifiedCardiologist, subjectOf("doctorVerified"), {
      role: accountOf("doctorVerified").role,
      emailVerified: true,
      created,
      updated: at({ days: -30 }),
    }),
    mirrorUser(doctors.mfaEnrolled, subjectOf("doctorMfa"), {
      role: accountOf("doctorMfa").role,
      emailVerified: true,
      created,
      updated: at({ days: -30 }),
    }),
    {
      ...mirrorUser(doctors.deleted, subjectOf("doctorDeleted"), {
        role: accountOf("doctorDeleted").role,
        emailVerified: true,
        created,
        updated: at({ days: -7 }),
      }),
      // 018 erasure shape: retired iff deleted (`users_retired_iff_deleted`).
      recordStatus: "retired",
      deletedAt: at({ days: -7 }),
      deactivatedAt: at({ days: -7 }),
    },
    mirrorUser(admin, subjectOf("admin"), {
      role: accountOf("admin").role,
      emailVerified: true,
      created,
      updated: created,
    }),
    // #2805 — the worker pool: a verified doctor per parallel worker, mirrored
    // exactly like the original (same role, same verified state, same dates).
    ...verifiedPool.map((copy) =>
      mirrorUser(copy, subjectOf(copy.key), {
        role: accountOf(copy.key).role,
        emailVerified: true,
        created,
        updated: at({ days: -30 }),
      }),
    ),
    ...volume.users,
    // #4012 — the non-login learners of the 30-module course's results.
    ...learners.users,
    ...roomViewers.users,
  ];
  if (committeeSubject) {
    users.push(
      mirrorUser(
        { ...stageAgentCommittee, email: committeeEmail },
        committeeSubject,
        {
          role: committeeRole,
          emailVerified: true,
          created,
          updated: created,
        },
      ),
    );
  }
  const eventRoleGrants: EventRoleGrant[] = committeeSubject
    ? [
        {
          id: goldenUuid(GOLDEN_GROUP.eventRoleGrants, 1),
          userId: stageAgentCommittee.id,
          eventId: golden.events.doctorCongress.id,
          role: committeeRole,
          createdAt: created,
        },
      ]
    : [];

  const experts: GoldenExpertRow[] = [
    {
      id: golden.experts.published.id,
      slug: golden.experts.published.slug,
      familyName: "Ветров",
      givenName: "Дмитрий",
      patronymic: "Аркадьевич",
      professionalRole: "Профессор кафедры кардиологии",
      credentials: "д.м.н., профессор",
      affiliation: "НМИЦ кардиологии",
      bio: "Эталонный эксперт золотого набора: опубликован, привязан к опубликованному событию и к проекту-школе.",
      // Ordinals 1 and 2 of the `experts` group — the two named portraits,
      // committed next to the volume ones (golden README → Media).
      photoKey: expertPhotoKey(1),
      status: "published",
      firstPublishedAt: at({ days: -60 }),
      version: 1,
      createdAt: created,
      updatedAt: at({ days: -60 }),
    },
    {
      id: golden.experts.draft.id,
      slug: golden.experts.draft.slug,
      familyName: "Ларина",
      givenName: "Ольга",
      patronymic: "Викторовна",
      professionalRole: "Врач-невролог",
      bio: "Эталонный эксперт-черновик: заполнен так же, как опубликованный, чтобы предпросмотр карточки в админке показывал настоящую карточку, а не пустой каркас.",
      photoKey: expertPhotoKey(2),
      status: "draft",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    ...expertPage.experts,
    ...volume.experts,
  ];

  const projects: NewProject[] = [
    {
      id: golden.projects.publishedSchool.id,
      slug: golden.projects.publishedSchool.slug,
      legacyKind: "school",
      stage: "running",
      title: "Школа кардиолога (эталон)",
      defaultAudience: "doctors",
      description:
        "Опубликованный проект-школа золотого набора: несёт куратора-эксперта и опубликованные события.",
      status: "published",
      firstPublishedAt: at({ days: -60 }),
      version: 1,
      createdAt: created,
      updatedAt: at({ days: -60 }),
    },
    {
      id: golden.projects.draft.id,
      slug: golden.projects.draft.slug,
      legacyKind: "media",
      stage: "running",
      title: "Медиапроект в черновике (эталон)",
      defaultAudience: "experts",
      status: "draft",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: golden.projects.publishedNoResults.id,
      slug: golden.projects.publishedNoResults.slug,
      legacyKind: "school",
      stage: "running",
      title: "Проект без результатов (эталон)",
      defaultAudience: "doctors",
      description:
        "Опубликованный проект золотого набора, у которого нет ни одного результата: он не виден ни в одном публичном чтении, а в админке несёт отметку «Не на сайте: нет результатов».",
      status: "published",
      firstPublishedAt: at({ days: -45 }),
      version: 1,
      createdAt: created,
      updatedAt: at({ days: -45 }),
    },
    ...volume.projects,
    // Last: the ids of `project_results` count over this list.
    ...partnerPage.projects,
  ];

  const events: GoldenEventRow[] = [
    baseEvent({
      id: golden.events.draft.id,
      slug: golden.events.draft.slug,
      title: "Черновик эфира (эталон)",
      startsAt: at({ days: 30 }),
      state: "draft",
      created,
      updated: created,
      specialties: ["Кардиология"],
    }),
    {
      ...baseEvent({
        id: golden.events.upcoming.id,
        slug: golden.events.upcoming.slug,
        title: "Предстоящий эфир (эталон)",
        startsAt: at({ days: 14 }),
        state: "published",
        created,
        updated: at({ days: -20 }),
        specialties: ["Кардиология", "Терапия"],
        seatsLeft: 120,
      }),
      // 044 EARS-13 (#2517) — the configured congress of every seeded box: the
      // intake refuses a congress event with no venue, and the confirmation
      // email names this one.
      venue: "Москва, тестовая площадка (эталон)",
    },
    {
      ...baseEvent({
        id: golden.events.live.id,
        slug: golden.events.live.slug,
        title: "Идущий сейчас эфир (эталон)",
        // Started 15 minutes before the pin: live, and far enough from the
        // boundary that a slow scenario never races the transition. Never
        // before 00:00 МСК of the pin's day, so «сегодня» holds it (#4349).
        startsAt: goldenLiveStart(now, 15),
        state: "live",
        created,
        updated: goldenLiveStart(now, 15),
        specialties: ["Кардиология"],
      }),
      // 007 stamps `live_at` on the transition; a live event without it cannot
      // render the room's live-duration element (#717).
      liveAt: goldenLiveStart(now, 15),
      // 019 EARS-6 (#2628) — the doctor storefront's named room: its
      // «Идёт сейчас» block reads only `doctors` live events.
      kindId: SEED_EVENT_KINDS.vebinar.id,
      audience: "doctors",
      // 052 EARS-8 (#5025) — viewers read the number of voters here, and only
      // percents where the count is hidden (`pastWithRecording`).
      showPresenceCount: true,
    },
    {
      ...baseEvent({
        id: golden.events.academyLive.id,
        slug: golden.events.academyLive.slug,
        title: "Идущий сейчас эфир Академии (эталон)",
        startsAt: goldenLiveStart(now, 15),
        state: "live",
        created,
        updated: goldenLiveStart(now, 15),
        specialties: ["Кардиология"],
      }),
      liveAt: goldenLiveStart(now, 15),
    },
    baseEvent({
      id: golden.events.hidden.id,
      slug: golden.events.hidden.slug,
      title: "Скрытый эфир (эталон)",
      startsAt: at({ days: 7 }),
      state: "hidden",
      created,
      updated: at({ days: -3 }),
      specialties: ["Неврология"],
    }),
    {
      ...baseEvent({
        id: golden.events.pastWithRecording.id,
        slug: golden.events.pastWithRecording.slug,
        title: "Прошедший эфир с записью (эталон)",
        startsAt: at({ days: -30 }),
        state: "ended",
        created,
        updated: at({ days: -29 }),
        specialties: ["Кардиология", "Терапия"],
      }),
      liveAt: at({ days: -30 }),
      recordingExpectedBy: goldenDateOnly(at({ days: -23 })),
    },
    {
      ...baseEvent({
        id: golden.events.archived.id,
        slug: golden.events.archived.slug,
        title: "Архивный эфир (эталон)",
        startsAt: at({ days: -365 }),
        state: "in_archive",
        created: at({ days: -400 }),
        updated: at({ days: -300 }),
        specialties: ["Терапия"],
      }),
      origin: "legacy",
      liveAt: at({ days: -365 }),
    },
    {
      ...baseEvent({
        id: golden.events.doctorCongress.id,
        slug: golden.events.doctorCongress.slug,
        title: "Конгресс для врачей (эталон)",
        // The cabinet selects the configured congress with the latest start (046 EARS-4).
        startsAt: at({ days: 15 }),
        state: "published",
        created,
        updated: created,
        specialties: ["Кардиология", "Терапия"],
      }),
      kindId: SEED_EVENT_KINDS.kongress.id,
      audience: "doctors",
      participationFormat: "offline",
      durationMin: 480,
      venue: "Москва, тестовая площадка (эталон)",
    },
    ...expertPage.events,
    ...buildGoldenCityEvents(now, created),
    ...buildGoldenLessonOnlyEvents(now, created),
    ...volume.events,
  ];

  const streamConfig: NewStreamConfigRow[] = [
    {
      eventId: golden.events.live.id,
      provider: "rutube",
      embedRef: "golden-live-embed",
    },
    {
      eventId: golden.events.academyLive.id,
      provider: "rutube",
      embedRef: "golden-live-academy-embed",
    },
    {
      eventId: golden.events.pastWithRecording.id,
      provider: "rutube",
      embedRef: "golden-past-embed",
    },
    ...volume.streamConfig,
  ];

  // 046 EARS-1 (#2432) — the upcoming эфир (the registration happy path, which
  // carries the named registrations) is a configured congress, so the admin
  // intake-settings screen opens on saved values and the cabinet has a section:
  // oral and poster open at the pin, abstracts announced for later. The limits
  // are the product defaults of EARS-2. Instants sit on Moscow day boundaries,
  // as the settings screen writes them (EARS-3): an opening at 00:00 MSK of its
  // day, a closing at 00:00 MSK of the day after the last day.
  const mskDay = (days: number) => goldenMskMidnight(at({ days }));
  const congressSubmissionSettings: GoldenDataset["congressSubmissionSettings"] =
    [
      {
        eventId: golden.events.upcoming.id,
        registrationUrl: "https://orthobio.ru/congress/registration",
        firstAuthorCounts: false,
      },
      {
        eventId: golden.events.doctorCongress.id,
        registrationUrl: null,
        firstAuthorCounts: false,
      },
    ];
  const congressSubmissionKindSettings: GoldenDataset["congressSubmissionKindSettings"] =
    [
      {
        eventId: golden.events.upcoming.id,
        kind: "oral",
        opensAt: mskDay(-7),
        closesAt: mskDay(22),
        submitLimit: null,
        maxAgeYears: null,
      },
      {
        eventId: golden.events.upcoming.id,
        kind: "poster",
        opensAt: mskDay(-7),
        closesAt: mskDay(22),
        submitLimit: null,
        maxAgeYears: 40,
      },
      {
        eventId: golden.events.upcoming.id,
        kind: "abstract",
        opensAt: mskDay(8),
        closesAt: mskDay(29),
        submitLimit: 3,
        maxAgeYears: null,
      },
      {
        eventId: golden.events.doctorCongress.id,
        kind: "oral",
        opensAt: mskDay(-7),
        closesAt: mskDay(14),
        submitLimit: null,
        maxAgeYears: null,
      },
    ];

  // #1943 — the seeded event carries an expert, so the event page's expert block
  // is exercised by the contour instead of rendering an empty slot.
  const eventExperts: NewEventExpert[] = [
    {
      id: goldenUuid(GOLDEN_GROUP.eventExperts, 1),
      eventId: golden.events.upcoming.id,
      expertId: golden.experts.published.id,
      programRole: "speaker",
      role: "Спикер",
      position: 0,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.eventExperts, 2),
      eventId: golden.events.live.id,
      expertId: golden.experts.published.id,
      programRole: "speaker",
      role: "Спикер",
      position: 0,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.eventExperts, 4),
      eventId: golden.events.academyLive.id,
      expertId: golden.experts.published.id,
      programRole: "speaker",
      role: "Спикер",
      position: 0,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.eventExperts, 3),
      eventId: golden.events.pastWithRecording.id,
      expertId: golden.experts.published.id,
      programRole: "speaker",
      role: "Спикер",
      position: 0,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    ...expertPage.eventExperts,
    ...volume.eventExperts,
  ];

  const eventProjects: NewEventProject[] = [
    {
      id: goldenUuid(GOLDEN_GROUP.eventProjects, 1),
      eventId: golden.events.upcoming.id,
      projectId: golden.projects.publishedSchool.id,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.eventProjects, 2),
      eventId: golden.events.pastWithRecording.id,
      projectId: golden.projects.publishedSchool.id,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    ...volume.eventProjects,
  ];

  const polls = buildGoldenEventPollsVolume(now, events);

  const registrations: NewRegistration[] = [
    {
      id: golden.registrations.verifiedOnUpcoming.id,
      userId: doctors.verifiedCardiologist.id,
      eventId: golden.events.upcoming.id,
      registeredAt: at({ days: -10 }),
      recordStatus: "active",
    },
    {
      id: golden.registrations.verifiedOnLive.id,
      userId: doctors.verifiedCardiologist.id,
      eventId: golden.events.live.id,
      registeredAt: at({ days: -5 }),
      recordStatus: "active",
    },
    {
      id: golden.registrations.mfaOnLive.id,
      userId: doctors.mfaEnrolled.id,
      eventId: golden.events.live.id,
      registeredAt: at({ days: -5 }),
      recordStatus: "active",
    },
    {
      id: golden.registrations.verifiedOnAcademyLive.id,
      userId: doctors.verifiedCardiologist.id,
      eventId: golden.events.academyLive.id,
      registeredAt: at({ days: -5 }),
      recordStatus: "active",
    },
    {
      id: golden.registrations.verifiedOnPast.id,
      userId: doctors.verifiedCardiologist.id,
      eventId: golden.events.pastWithRecording.id,
      registeredAt: at({ days: -40 }),
      recordStatus: "active",
    },
    {
      id: golden.registrations.verifiedOnDoctorCongress.id,
      userId: doctors.verifiedCardiologist.id,
      eventId: golden.events.doctorCongress.id,
      registeredAt: at({ days: -5 }),
      recordStatus: "active",
    },
    // #2805 — every pool copy holds the verified doctor's named registrations.
    // Ordinals stay in the named range and clear of 1..6: 100 + 10·n + k up to copy 9,
    // 200 + 10·n + k from copy 10 on, because 200–299 are the attended эфир's rows
    // (`buildGoldenAttendeeRegistrations`) and a written row keeps its id (#5178).
    ...verifiedPool.flatMap((copy, poolIndex) =>
      VERIFIED_REGISTRATION_TEMPLATE.map((template, k) => ({
        id: goldenUuid(
          GOLDEN_GROUP.registrations,
          (poolIndex < 9 ? 100 : 200) + 10 * (poolIndex + 1) + k,
        ),
        userId: copy.id,
        eventId: template.eventId,
        registeredAt: at(template.registeredAt),
        recordStatus: "active" as const,
      })),
    ),
    ...buildGoldenAttendeeRegistrations(now),
    ...volume.registrations,
    ...congressVolume.registrations,
    ...polls.registrations,
  ];

  const eventRecordings: NewEventRecording[] = [
    {
      id: golden.recordings.pastEdited.id,
      eventId: golden.events.pastWithRecording.id,
      kind: "edited",
      provider: "rutube",
      embedRef: "golden-past-recording-edited",
      posterRef: "golden-past-recording-poster",
      durationSec: 3600,
      status: "published",
      firstPublishedAt: at({ days: -25 }),
      version: 1,
      createdAt: at({ days: -28 }),
      updatedAt: at({ days: -25 }),
    },
    {
      id: golden.recordings.pastRawDraft.id,
      eventId: golden.events.pastWithRecording.id,
      kind: "raw",
      provider: "rutube",
      embedRef: "golden-past-recording-raw",
      durationSec: 4200,
      status: "draft",
      version: 1,
      createdAt: at({ days: -29 }),
      updatedAt: at({ days: -29 }),
    },
    ...expertPage.eventRecordings,
    ...volume.eventRecordings,
  ];

  // Golden «legal documents»: the pinned acceptances (see GOLDEN_CONSENT_PURPOSES).
  const consentBearers = [
    doctors.unverified,
    doctors.verifiedCardiologist,
    doctors.mfaEnrolled,
    doctors.deleted,
    ...verifiedPool,
  ];
  const consentRecords: NewConsentRecord[] = [
    ...consentBearers.flatMap((doctor, doctorIndex) =>
      GOLDEN_CONSENT_PURPOSES.map((purpose, purposeIndex) => ({
        id: goldenUuid(
          GOLDEN_GROUP.consentRecords,
          doctorIndex * 10 + purposeIndex + 1,
        ),
        userId: doctor.id,
        purpose,
        version: GOLDEN_CONSENT_VERSION,
        capturedAt: created,
      })),
    ),
    ...volume.consentRecords,
    ...learners.consentRecords,
    ...roomViewers.consentRecords,
    ...applicationQueue.consentRecords,
  ];

  const doctorSpecialties: GoldenDoctorSpecialtyLink[] = [
    {
      id: goldenUuid(GOLDEN_GROUP.doctorSpecialties, 1),
      doctorId: doctors.verifiedCardiologist.id,
      specialtyName: doctors.verifiedCardiologist.specialtyName,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.doctorSpecialties, 2),
      doctorId: doctors.mfaEnrolled.id,
      specialtyName: doctors.mfaEnrolled.specialtyName,
      createdAt: created,
      updatedAt: created,
    },
    ...verifiedPool.map((copy, poolIndex) => ({
      id: goldenUuid(GOLDEN_GROUP.doctorSpecialties, 3 + poolIndex),
      doctorId: copy.id,
      specialtyName: copy.specialtyName,
      createdAt: created,
      updatedAt: created,
    })),
    ...volume.doctorSpecialties,
    ...learners.doctorSpecialties,
    ...roomViewers.doctorSpecialties,
  ];

  // The taxonomy top-level rows are authored wholly in the catalogue
  // (`taxonomy.ts`): a «named» direction beside them would be a second book the
  // admin has to reconcile, and the curated scenarios address directions by
  // slug through `goldenDirectionId` instead.
  const directions: NewDirection[] = [...volume.directions];
  const partners: GoldenPartnerRow[] = [
    ...volume.partners,
    ...partnerPage.partners,
    ...partnersCatalogue.partners,
  ];
  const directionSpecialties: GoldenDirectionSpecialtyLink[] = [
    ...volume.directionSpecialties,
  ];
  const directionAdjacency: NewDirectionAdjacency[] = [
    ...volume.directionAdjacency,
  ];

  // The curated эфиры are classified BY HAND: a scenario that asserts «the
  // cardiologist sees the reference upcoming эфир» must not depend on where a
  // round-robin happened to file it.
  const namedEventDirections: readonly (readonly [string, string])[] = [
    [golden.events.upcoming.id, "cardiology"],
    [golden.events.upcoming.id, "general-practice"],
    [golden.events.live.id, "cardiology"],
    [golden.events.hidden.id, "neurology"],
    [golden.events.pastWithRecording.id, "cardiology"],
    [golden.events.pastWithRecording.id, "general-practice"],
    [golden.events.archived.id, "general-practice"],
    [golden.events.academyLive.id, "cardiology"],
    [golden.events.doctorCongress.id, "cardiology"],
    [golden.lessonEvents.passedPublished.id, "cardiology"],
    [golden.lessonEvents.cancelled.id, "cardiology"],
    [golden.lessonEvents.longTitle.id, "cardiology"],
    [golden.lessonEvents.attended.id, "cardiology"],
    [golden.lessonEvents.replaced.id, "cardiology"],
    [golden.lessonEvents.replacement.id, "cardiology"],
    [golden.cityEvents.experts.east.id, "cardiology"],
    [golden.cityEvents.experts.west.id, "cardiology"],
    [golden.cityEvents.experts.abroad.id, "cardiology"],
    [golden.cityEvents.doctors.east.id, "cardiology"],
  ];
  const eventDirections: NewEventDirection[] = [
    ...namedEventDirections.map(([eventId, slug], index) => ({
      id: goldenUuid(GOLDEN_GROUP.eventDirections, index + 1),
      eventId,
      directionId: goldenDirectionId(slug),
      status: "active" as const,
      version: 1,
      createdAt: created,
      updatedAt: created,
    })),
    ...expertPage.eventDirections,
    ...volume.eventDirections,
  ];

  const projectExperts: NewProjectExpert[] = [
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 1),
      projectId: golden.projects.publishedSchool.id,
      expertId: golden.experts.published.id,
      role: "curator",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 2),
      projectId: golden.projects.publishedSchool.id,
      expertId: golden.experts.draft.id,
      role: "member",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    // A draft project is a project: `012-design §3.2`'s single-curator rule is
    // not conditional on publication, and the admin's team block has to render.
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 3),
      projectId: golden.projects.draft.id,
      expertId: golden.experts.published.id,
      role: "curator",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 4),
      projectId: golden.projects.draft.id,
      expertId: goldenUuid(GOLDEN_GROUP.experts, GOLDEN_VOLUME_ORDINAL_BASE),
      role: "member",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    // 030 EARS-17 — the no-result project is a real published project: one
    // active curator like every other (`012-design §3.2`).
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 5),
      projectId: golden.projects.publishedNoResults.id,
      expertId: golden.experts.published.id,
      role: "curator",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectExperts, 6),
      projectId: golden.projects.publishedNoResults.id,
      expertId: goldenUuid(
        GOLDEN_GROUP.experts,
        GOLDEN_VOLUME_ORDINAL_BASE + 1,
      ),
      role: "member",
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    ...partnerPage.projectExperts,
    ...volume.projectExperts,
  ];

  const projectPartners: NewProjectOrganisation[] = [
    {
      id: goldenUuid(GOLDEN_GROUP.projectPartners, 1),
      projectId: golden.projects.publishedSchool.id,
      organisationId: goldenPartnerId(0),
      roleId: SEED_ORGANISATION_ROLES.investor.id,
      isPrimary: true,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectPartners, 2),
      projectId: golden.projects.publishedSchool.id,
      organisationId: goldenPartnerId(11),
      roleId: SEED_ORGANISATION_ROLES.investor.id,
      isPrimary: false,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectPartners, 3),
      projectId: golden.projects.draft.id,
      organisationId: goldenPartnerId(1),
      roleId: SEED_ORGANISATION_ROLES.investor.id,
      isPrimary: true,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: goldenUuid(GOLDEN_GROUP.projectPartners, 4),
      projectId: golden.projects.publishedNoResults.id,
      organisationId: goldenPartnerId(2),
      roleId: SEED_ORGANISATION_ROLES.investor.id,
      isPrimary: true,
      status: "active",
      version: 1,
      createdAt: created,
      updatedAt: created,
    },
    ...partnerPage.projectPartners,
    ...volume.projectPartners,
  ];

  const specialtyIssues = goldenSpecialtyIssues([
    ...doctorSpecialties,
    ...withEventSpecialties(events).eventSpecialties,
  ]);
  if (specialtyIssues.length > 0) {
    throw new GoldenDatasetError(specialtyIssues.join("; "));
  }

  const learning = withPointsLedger(
    mergeGoldenLearning(
      buildGoldenLearning(created),
      // The past rule change was saved by the golden admin (its IdP subject).
      buildGoldenLearningVolume(created, subjectOf("admin")),
    ),
    at({ days: -75 }),
  );

  const learningFacts = [
    ...learning.learningFacts,
    ...buildGoldenAttendanceFacts(events),
  ];

  return {
    users,
    eventRoleGrants,
    experts,
    projects,
    ...withEventSpecialties(events),
    replacementMarks: buildGoldenReplacementMarks(subjectOf("admin")),
    streamConfig,
    congressSubmissionSettings: [
      ...congressSubmissionSettings,
      ...congressVolume.congressSubmissionSettings,
    ],
    congressSubmissionKindSettings: [
      ...congressSubmissionKindSettings,
      ...congressVolume.congressSubmissionKindSettings,
    ],
    congressSubmissions: congressVolume.congressSubmissions,
    applications: applicationQueue.applications,
    applicationNotes: applicationQueue.applicationNotes,
    messageLog: buildGoldenMessageLogVolume(now, [
      ...volume.users,
      ...learners.users,
    ]),
    eventProgramme: buildGoldenEventProgramme(events, eventExperts),
    eventPolls: polls.eventPolls,
    eventPollOptions: polls.eventPollOptions,
    eventPollVotes: polls.eventPollVotes,
    eventPollVoteOptions: polls.eventPollVoteOptions,
    registrationAttendance: congressVolume.registrationAttendance,
    participationOutcomes: buildGoldenParticipationOutcomes({
      events,
      registrations,
      registrationAttendance: congressVolume.registrationAttendance,
      learningFacts,
    }),
    eventExperts,
    eventProjects,
    registrations,
    eventRecordings,
    consentRecords,
    doctorSpecialties,
    directions,
    partners,
    organisationRoleAssignments: [
      ...volume.partners.map((p) => ({
        organisationId: p.id as string,
        roleId: SEED_ORGANISATION_ROLES.investor.id,
      })),
      ...partnerPage.roleAssignments,
      ...partnersCatalogue.roleAssignments,
    ],
    directionSpecialties,
    directionAdjacency,
    eventDirections,
    projectExperts,
    projectPartners,
    eventPartners: [...partnerPage.eventPartners, ...volume.eventPartners],
    projectResults: buildProjectResults(projects, created),
    ...withFeedVolume(
      buildMaterials(at({ days: -20 }), created),
      buildGoldenFeedVolume(now),
    ),
    ...learning,
    learningFacts,
    learningLessonEvents: buildGoldenLessonEvents(events, created),
  };
}

/** The learning rows and the doctors' ledger their completions accrue (#4172). */
function withPointsLedger<
  T extends Parameters<typeof buildGoldenPointsLedger>[0]["learning"],
>(learning: T, starterAt: Date): T & { pointsLedger: GoldenPointsLedger } {
  return {
    ...learning,
    pointsLedger: buildGoldenPointsLedger({ learning, starterAt }),
  };
}

/** The golden course's rows first, then the volume schools' (023 EARS-5, #4017). */
function mergeGoldenLearning(
  course: GoldenLearning,
  volume: GoldenLearningVolume,
): Pick<
  GoldenDataset,
  | "learningSchools"
  | "learningCourses"
  | "learningModules"
  | "learningLessons"
  | "learningSteps"
  | "learningTests"
  | "learningQuestions"
  | "learningOptions"
  | "learningQuestionItems"
  | "learningQuestionPairs"
  | "learningRuleLayers"
  | "learningFacts"
  | "learningAttempts"
  | "learningNodeStatus"
  | "learningRuleChanges"
  | "learningSchoolInterests"
  | "learningLessonRatings"
  | "learningFeedback"
  | "learningReviews"
  | "learningMentoringRequests"
> {
  return {
    learningSchools: [...course.learningSchools, ...volume.learningSchools],
    learningCourses: [...course.learningCourses, ...volume.learningCourses],
    learningModules: [...course.learningModules, ...volume.learningModules],
    // 024 EARS-62 — a lesson published now carries its first publish.
    learningLessons: [...course.learningLessons, ...volume.learningLessons].map(
      (l) =>
        l.state === "published" ? { ...l, firstPublishedAt: l.createdAt } : l,
    ),
    learningSteps: [...course.learningSteps, ...volume.learningSteps],
    learningTests: [...course.learningTests, ...volume.learningTests],
    learningQuestions: [
      ...course.learningQuestions,
      ...volume.learningQuestions,
    ],
    learningOptions: [...course.learningOptions, ...volume.learningOptions],
    learningQuestionItems: volume.learningQuestionItems,
    learningQuestionPairs: volume.learningQuestionPairs,
    learningRuleLayers: [
      ...course.learningRuleLayers,
      ...volume.learningOwnRuleLayers,
    ],
    learningFacts: volume.learningFacts,
    learningAttempts: volume.learningAttempts,
    learningNodeStatus: volume.learningNodeStatus,
    learningRuleChanges: volume.learningRuleChanges,
    learningSchoolInterests: volume.learningSchoolInterests,
    learningLessonRatings: volume.learningLessonRatings,
    learningFeedback: volume.learningFeedback,
    learningReviews: volume.learningReviews,
    learningMentoringRequests: volume.learningMentoringRequests,
  };
}

/** The named material and its card first, then the feed volume (#4172). */
function withFeedVolume(
  named: { materials: NewMaterial[]; feedEntries: NewFeedEntry[] },
  volume: GoldenFeedVolume,
): Pick<
  GoldenDataset,
  | "materials"
  | "feedEntries"
  | "feedSources"
  | "feedEntryMessages"
  | "feedEntryVkObjects"
> {
  return {
    materials: [...named.materials, ...volume.materials],
    feedEntries: [...named.feedEntries, ...volume.feedEntries],
    feedSources: volume.feedSources,
    feedEntryMessages: volume.feedEntryMessages,
    feedEntryVkObjects: volume.feedEntryVkObjects,
  };
}

/**
 * The source name of an Academy news card — the API's `ACADEMY_SOURCE_NAME`
 * (`apps/api/src/materials/own-materials.feed-source.ts`, 048 EARS-9).
 */
const ACADEMY_NEWS_SOURCE_NAME = "Академия";

/**
 * 048 EARS-1, EARS-2, EARS-4, EARS-11 (#3705) — one published Academy news item
 * and the feed card its publish writes.
 *
 * The reading page `/materials/[slug]` renders only a published material, so a
 * golden stand without one leaves the stage route walk nothing to address. A
 * news item, not a column: it needs no expert, and no partner (EARS-19) — the
 * fixture states only what the reading page needs. No cover: a cover is a 012
 * media object, and the page renders without one.
 *
 * The card mirrors what `OwnMaterialsFeedSource.write` derives from the
 * material, its date included: the card date IS the first publication instant,
 * and the plan keeps both set-once on a re-run (`plan.ts`).
 */
function buildMaterials(
  published: Date,
  created: Date,
): { materials: NewMaterial[]; feedEntries: NewFeedEntry[] } {
  const material = golden.materials.published;
  const title = "Эталонная новость Академии";
  return {
    materials: [
      {
        id: material.id,
        slug: material.slug,
        kind: "news",
        title,
        authorLine: "Редакция Академии",
        expertId: null,
        partnerOrganisationId: null,
        coverRef: null,
        body: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Эталонный материал золотого набора: опубликованная новость Академии без обложки и партнёра.",
                },
              ],
            },
            {
              type: "heading",
              attrs: { level: 2 },
              content: [{ type: "text", text: "Что внутри" }],
            },
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    {
                      type: "paragraph",
                      content: [
                        { type: "text", text: "Абзац, " },
                        {
                          type: "text",
                          text: "полужирный",
                          marks: [{ type: "bold" }],
                        },
                        { type: "text", text: " и " },
                        {
                          type: "text",
                          text: "курсив",
                          marks: [{ type: "italic" }],
                        },
                        { type: "text", text: "." },
                      ],
                    },
                  ],
                },
                {
                  type: "listItem",
                  content: [
                    {
                      type: "paragraph",
                      content: [
                        {
                          type: "text",
                          text: "Ссылка на сайт Академии",
                          marks: [
                            {
                              type: "link",
                              attrs: { href: "https://academy.doctor.school" },
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        status: "published",
        firstPublishedAt: published,
        version: 1,
        createdAt: created,
        updatedAt: published,
      },
    ],
    feedEntries: [
      {
        id: goldenUuid(GOLDEN_GROUP.feedEntries, 1),
        sourcePlatform: "academy",
        sourceRef: material.id,
        materialId: material.id,
        kind: "news",
        title,
        imageRef: null,
        imageUrl: null,
        sourceName: ACADEMY_NEWS_SOURCE_NAME,
        authorExpertId: null,
        partnerOrganisationId: null,
        href: `/materials/${material.slug}`,
        publishedAt: published,
        createdAt: published,
        updatedAt: published,
      },
    ],
  };
}

/**
 * 030 EARS-2 / EARS-17 — the ordered result set of every published golden
 * project except `golden.projects.publishedNoResults`.
 *
 * The `public_project` predicate (030-design) hides a published project with no
 * result from every public read, so a golden stand without results would show
 * no project anywhere. Every other published project gets two results whose
 * kinds follow its former 012 kind (a school: Школа + Курс; a media project:
 * Подкаст + Событие), at dense positions 0..1, with deterministic ids. The
 * dedicated project stays without one so the admin mark has a row to show.
 *
 * No result states a storefront link: the editor refuses a link off the stand's
 * own `DOCTOR_PUBLIC_ORIGIN`, which differs per stand, so a fixed golden link
 * would make every re-save of a golden project fail.
 */
function buildProjectResults(
  projects: readonly NewProject[],
  created: Date,
): NewProjectResult[] {
  const rows: NewProjectResult[] = [];
  let ordinal = 1;
  for (const project of projects) {
    if (project.status !== "published" || project.deletedAt) continue;
    if (project.id === golden.projects.publishedNoResults.id) continue;
    const kinds =
      project.legacyKind === "media"
        ? ([
            [SEED_PROJECT_OUTPUT_KINDS.podkast.id, "Подкаст проекта"],
            [SEED_PROJECT_OUTPUT_KINDS.sobytie.id, "Открытые эфиры проекта"],
          ] as const)
        : ([
            [SEED_PROJECT_OUTPUT_KINDS.shkola.id, "Цикл занятий школы"],
            [SEED_PROJECT_OUTPUT_KINDS.kurs.id, "Курс по материалам школы"],
          ] as const);
    kinds.forEach(([outputKindId, title], position) => {
      rows.push({
        id: goldenUuid(GOLDEN_GROUP.projectResults, ordinal++),
        projectId: project.id as string,
        outputKindId,
        position,
        title,
        description: `Результат проекта «${project.title}».`,
        storefrontUrl: null,
        createdAt: created,
        updatedAt: created,
      });
    });
  }
  return rows;
}

/**
 * Golden specialty links that name something the Минздрав nomenclature does not
 * carry.
 *
 * The book is a CLOSED reference (017): a golden doctor whose specialty is not
 * in it could never be produced by the product path, so a fixture that invents
 * one would let a scenario pass against data the platform cannot create.
 */
export function goldenSpecialtyIssues(
  links: readonly { specialtyName: string }[],
): string[] {
  return links
    .filter((link) => !RAZDEL_I_NAMES.includes(link.specialtyName))
    .map(
      (link) =>
        `golden specialty "${link.specialtyName}" is not a member of the Минздрав book — the golden dataset may only reference seeded specialties`,
    );
}

/**
 * ADR-0016 design §2.17 (#2612) — an event for `doctors` names its specialties
 * by links to the book, in order, the first one primary, and holds no text; an
 * event for `experts` keeps its text labels and has no link.
 */
function withEventSpecialties(authored: readonly GoldenEventRow[]): {
  events: GoldenEventRow[];
  eventSpecialties: GoldenEventSpecialtyLink[];
} {
  const eventSpecialties: GoldenEventSpecialtyLink[] = [];
  const events = authored.map((event) => {
    if (event.audience !== "doctors") return event;
    const id = event.id as string;
    const ordinal = Number.parseInt(id.slice(-12), 16);
    (event.specialties ?? []).forEach((specialtyName, position) => {
      eventSpecialties.push({
        id: goldenUuid(
          GOLDEN_GROUP.eventSpecialties,
          ordinal * GOLDEN_EVENT_SPECIALTY_SLOTS + position,
        ),
        eventId: id,
        specialtyName,
        isPrimary: position === 0,
        position,
        createdAt: event.createdAt as Date,
        updatedAt: event.createdAt as Date,
      });
    });
    return { ...event, specialties: [] };
  });
  return { events, eventSpecialties };
}

interface MirrorOptions {
  role: string;
  emailVerified: boolean;
  created: Date;
  updated: Date;
}

function mirrorUser(
  account: { id: string; email: string; displayName: string },
  zitadelSub: string,
  options: MirrorOptions,
): NewUser {
  return {
    id: account.id,
    zitadelSub,
    email: account.email,
    displayName: account.displayName,
    emailVerified: options.emailVerified,
    phoneVerified: false,
    role: options.role,
    recordStatus: "active",
    createdAt: options.created,
    updatedAt: options.updated,
  };
}

interface BaseEventOptions {
  id: string;
  slug: string;
  title: string;
  startsAt: Date;
  state: NonNullable<NewEvent["state"]>;
  created: Date;
  updated: Date;
  specialties: string[];
  seatsLeft?: number;
}

function baseEvent(options: BaseEventOptions): NewEvent {
  return {
    id: options.id,
    slug: options.slug,
    title: options.title,
    school: "Doctor.School",
    startsAt: options.startsAt,
    durationMin: 60,
    description:
      "Событие золотого набора. Данные детерминированы и привязаны к закреплённому GOLDEN_NOW.",
    specialties: options.specialties,
    state: options.state,
    origin: "platform",
    participationFormat: "online",
    // 012 EARS-26 / EARS-29 (#2628) — the named эфиры are the Academy's
    // reference contour: the Academy listing, archive and month view read only
    // `experts` events (004 content set), and the Academy-host scenarios
    // (004/014, the registration happy path, the Academy room) address these
    // rows. An online experts event is an «Эфир», as the volume half
    // classifies it. The one exception is `live`, the doctor storefront's
    // named room, which overrides both to a `doctors` «Вебинар».
    kindId: SEED_EVENT_KINDS.efir.id,
    audience: "experts",
    seatsLeft: options.seatsLeft ?? null,
    version: 1,
    recordStatus: "active",
    createdAt: options.created,
    updatedAt: options.updated,
  };
}
