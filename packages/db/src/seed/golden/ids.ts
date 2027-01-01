// #2063 — the stable identity catalogue of the golden dataset.
//
// Everything downstream addresses golden rows through THIS module: step 7's
// `route-params.ts`, the regression scenarios, and any hand-driven check on a
// staging slot. The names below are a published contract — renaming one is a
// breaking change for the scenario suite, adding one is not.
//
// Identities are literal, not generated at seed time, because a preview slot is
// a CLONE of the template: a scenario compiled against `golden.events.live.id`
// must address the same row in every slot, in every rebuild of the template, on
// every box.

/** Every golden identity carries this marker in its first group. */
const GOLDEN_UUID_PREFIX = "20630063";

/**
 * Deterministic, RFC-4122-shaped identity for a golden row.
 *
 * The shape is `20630063-<group>-4d5b-8b63-<ordinal>`: version nibble `4` and
 * variant nibble `8` keep it a well-formed v4 so `uuid` columns and the
 * `*_slug_not_uuid` checks behave exactly as they do for production data, while
 * the fixed prefix makes a golden row recognisable at a glance in a `psql`
 * session or a failing scenario dump.
 */
export function goldenUuid(group: number, ordinal: number): string {
  assertRange("group", group, 0xffff);
  assertRange("ordinal", ordinal, 0xffff_ffff_ffff);
  const g = group.toString(16).padStart(4, "0");
  const o = ordinal.toString(16).padStart(12, "0");
  return `${GOLDEN_UUID_PREFIX}-${g}-4d5b-8b63-${o}`;
}

/** The exact shape `goldenUuid` mints — prefix, version and variant included. */
const GOLDEN_UUID_RE = new RegExp(
  `^${GOLDEN_UUID_PREFIX}-[0-9a-f]{4}-4d5b-8b63-[0-9a-f]{12}$`,
);

/**
 * True only for a uuid this module minted.
 *
 * The marker is the whole prefix, not the ordinal tail: a production uuid can
 * carry any tail at all, so a tail-only test answers `true` for rows the golden
 * seed never wrote.
 */
export function isGoldenUuid(id: string): boolean {
  return GOLDEN_UUID_RE.test(id);
}

function assertRange(label: string, value: number, max: number): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(
      `golden uuid ${label} must be an integer in [0, ${max}], got: ${value}`,
    );
  }
}

/** Group numbers, one per table. Append-only — a reused group re-identifies rows. */
export const GOLDEN_GROUP = Object.freeze({
  users: 0x0001,
  experts: 0x0002,
  projects: 0x0003,
  events: 0x0004,
  registrations: 0x0005,
  eventRecordings: 0x0006,
  consentRecords: 0x0007,
  eventExperts: 0x0008,
  eventProjects: 0x0009,
  doctorSpecialties: 0x000a,
  // #2213 part D — the taxonomy families the admin lists and the doctor feed
  // resolve through. Appended, never interleaved: every group above keeps the
  // number it was minted with.
  directions: 0x000b,
  partners: 0x000c,
  directionSpecialties: 0x000d,
  directionAdjacency: 0x000e,
  eventDirections: 0x000f,
  projectExperts: 0x0010,
  projectPartners: 0x0011,
  // 030 EARS-2 / EARS-17 (#3503) — the ordered result set of a project.
  projectResults: 0x0012,
  // 048 EARS-11 (#3705) — the own materials and the feed cards they publish.
  materials: 0x0013,
  feedEntries: 0x0014,
  // 024 (#4059) — the published learning course the doctor course routes and
  // the `live/doctor/learning` slot leg open.
  learningSchools: 0x0015,
  learningCourses: 0x0016,
  learningModules: 0x0017,
  learningLessons: 0x0018,
  learningSteps: 0x0019,
  learningQuestions: 0x001a,
  learningOptions: 0x001b,
  learningRuleLayers: 0x001c,
  eventRoleGrants: 0x001d,
  // 023 EARS-5 (#4017) — the golden doctor's facts on the volume schools.
  learningFacts: 0x001e,
  // #4172 — the volume families every schema table is held to
  // (`golden.spec.ts` «#4172 golden volume covers the schema»).
  congressSubmissions: 0x001f,
  feedSources: 0x0020,
  // #4172 — the golden doctors' attention-points ledger (`points-ledger.ts`).
  pointsAccounts: 0x0021,
  pointsPostings: 0x0022,
  pointsRuns: 0x0023,
  // 024 EARS-24, EARS-29–31 (#4012) — the submitted attempts on the long paths.
  learningAttempts: 0x0024,
  // 024 EARS-31 (#4012) — the past rule change on the 30-module path.
  learningRuleChanges: 0x0025,
  // 033 (#4030) — the admin «Заявки» queue and its team notes.
  applications: 0x0026,
  applicationNotes: 0x0027,
  // 024 EARS-32 (#4272) — the `order` items and `match` pairs of the long paths.
  learningQuestionItems: 0x0028,
  learningQuestionPairs: 0x0029,
  // 024 EARS-23 (#4013) — the feedback on the partners' materials.
  learningFeedback: 0x002a,
  // 024 EARS-2 (#4013) — ids inside a step's payload, not rows.
  learningCards: 0x002b,
  learningCaseStages: 0x002c,
  learningCaseOptions: 0x002d,
  // 024 EARS-56 (#4839) — the events of the long paths' lessons.
  learningLessonEvents: 0x002e,
  // 024 EARS-63 (#4880) — the one mark of a replaced event golden writes.
  auditLedger: 0x002f,
  // ADR-0016 design §2.17 (#4609) — the volume events' partner links.
  eventPartners: 0x0030,
  // ADR-0016 design §2.22 (#4613) — the outgoing-message log.
  messageLog: 0x0031,
  // ADR-0016 design §2.21 (#4606) — `files` rows, on the ordinals of their keys;
  // two groups, because portraits and logos share those ordinals.
  expertPhotoFiles: 0x0032,
  partnerLogoFiles: 0x0033,
  // 052 (#5025) — the polls of the two poll events (`event-polls-volume.ts`).
  eventPolls: 0x0034,
  eventPollOptions: 0x0035,
  eventPollVotes: 0x0036,
  // ADR-0016 design §2.18 (#4610) — an event's programme and its programme files;
  // a file, its link and the event share the ordinal.
  programmePdfFiles: 0x0037,
  eventProgrammeFiles: 0x0038,
  programmeDays: 0x0039,
  programmeSections: 0x003a,
  programmeTalks: 0x003b,
  programmeSectionModerators: 0x003c,
  programmeTalkSpeakers: 0x003d,
  // 023 EARS-18 (#4021) — the graduate reviews.
  learningReviews: 0x003e,
  // ADR-0016 design §2.17 (#2612) — the specialties of the events for doctors:
  // the event's ordinal × {@link GOLDEN_EVENT_SPECIALTY_SLOTS} + the position.
  eventSpecialties: 0x003f,
  // 023 EARS-16 (#4022) — the mentoring requests.
  learningMentoringRequests: 0x0040,
});

/** The most specialties one golden event may name. */
export const GOLDEN_EVENT_SPECIALTY_SLOTS = 8;

/**
 * The golden identity-provider accounts, by catalogue key.
 *
 * The seed NEVER creates these: a seed that provisions its own IdP users would
 * have to invent passwords, and a generated password is either committed (a
 * leak) or lost (an account nobody can sign in as). They are provisioned by the
 * box's `infra/dev-stand/idp` converge, and the seed refuses to run until every
 * subject id below is present in the environment (`idp.ts`).
 */
export const GOLDEN_ACCOUNT_KEYS = [
  "doctorUnverified",
  "doctorVerified",
  "doctorMfa",
  "doctorDeleted",
  "admin",
  // #2805 — the worker pool of `doctorVerified` (see `GOLDEN_WORKER_POOL_SIZE`).
  "doctorVerifiedW1",
  "doctorVerifiedW2",
  "doctorVerifiedW3",
  "doctorVerifiedW4",
  "doctorVerifiedW5",
  "doctorVerifiedW6",
  "doctorVerifiedW7",
  "doctorVerifiedW8",
  "doctorVerifiedW9",
  "doctorVerifiedW10",
  "doctorVerifiedW11",
  "doctorVerifiedW12",
  "doctorVerifiedW13",
  "doctorVerifiedW14",
  "doctorVerifiedW15",
] as const;

export type GoldenAccountKey = (typeof GOLDEN_ACCOUNT_KEYS)[number];

/**
 * #2805 — how many Playwright workers the regression suite may run at once.
 *
 * The suite runs on parallel workers, and a golden account that two workers sign
 * in as at the same time is shared state: one worker's logout revokes the other's
 * session, one worker's password-reset request arms a challenge the other's code
 * sign-in reads past. So every golden doctor a scenario SIGNS IN AS exists once
 * per worker: worker 0 is the catalogue account itself, workers 1..N-1 are its
 * pool copies below — same role, same specialty, same registrations, the same
 * password env var (no new secret), their own address and IdP subject. A run with
 * more workers than this ceiling fails loudly in `packages/e2e/lib/golden.ts`
 * rather than letting two workers share an account.
 *
 * #5178: the stage suite runs in parts at the same time, and every part signs in as
 * accounts of its own (`SUITE_PARTS` in `tools/staging/suite-parts.mjs`).
 *
 * Only `verifiedCardiologist` is pooled: it is the one golden doctor any scenario
 * or walk signs in as. `mfaEnrolled` and `admin` carry a second factor enrolled in
 * the owner's authenticator (no automation can sign in as them), `unverified` is
 * named by no scenario and `deleted` has no IdP account at all.
 */
export const GOLDEN_WORKER_POOL_SIZE = 16;

/** The default doctor of the regression suite: verified, one primary specialty. */
const VERIFIED_CARDIOLOGIST = Object.freeze({
  key: "doctorVerified" as GoldenAccountKey,
  id: goldenUuid(GOLDEN_GROUP.users, 2),
  email: "golden.doctor.verified@example.test",
  displayName: "Ковалёв Игорь Петрович",
  specialtyName: "Кардиология",
});

/** Worker `n`'s copy of the verified doctor (n ≥ 1; worker 0 is the original). */
function verifiedCardiologistCopy(worker: number) {
  return Object.freeze({
    key: `doctorVerifiedW${worker}` as GoldenAccountKey,
    // Ordinal 100 + n: inside the named range (< GOLDEN_VOLUME_ORDINAL_BASE) and
    // clear of the five named users.
    id: goldenUuid(GOLDEN_GROUP.users, 100 + worker),
    email: `golden.doctor.verified.w${worker}@example.test`,
    displayName: VERIFIED_CARDIOLOGIST.displayName,
    specialtyName: VERIFIED_CARDIOLOGIST.specialtyName,
  });
}

/**
 * 023 EARS-5 (#4017) — the ordinal of a volume school's row in its table's
 * group: course `c` (0-based) of volume school `v` is `(v + 1) * 1000 + c + 1`
 * in `learningCourses`, `learningModules` (its one module) and
 * `learningRuleLayers`; its lesson `l` multiplies that by 10 and adds `l + 1`;
 * the lesson's step `s` multiplies again by 10 and adds `s + 1`. Every value
 * sits far above the named rows (1..5) and below 2^48.
 */
export function goldenLearningVolumeOrdinal(
  school: number,
  course: number,
  lesson?: number,
  step?: number,
): number {
  let ordinal = (school + 1) * 1000 + course + 1;
  if (lesson !== undefined) ordinal = ordinal * 10 + lesson + 1;
  if (step !== undefined) ordinal = ordinal * 10 + step + 1;
  return ordinal;
}

/** A volume school's course slug: `golden-school-x` → `golden-course-x-<1-based position>`. */
export function goldenLearningVolumeCourseSlug(
  schoolSlug: string,
  course: number,
): string {
  return `${schoolSlug.replace(/^golden-school-/, "golden-course-")}-${course + 1}`;
}

// Dedicated staging-only subject, omitted from the ordinary golden identity map.
// A PR slot has a member of its own (#5118): `DS_STAGE_AGENT_COMMITTEE_EMAIL`.
export const stageAgentCommittee = {
  id: goldenUuid(GOLDEN_GROUP.users, 6),
  email: "golden.committee.agent@example.test",
  displayName: "Golden Stage Committee",
} as const;

/** The published catalogue. Read it, never re-derive an id or a slug by hand. */
export const golden = Object.freeze({
  doctors: Object.freeze({
    /** Signed up, never confirmed the address — the «подтвердите почту» state. */
    unverified: Object.freeze({
      key: "doctorUnverified" as GoldenAccountKey,
      id: goldenUuid(GOLDEN_GROUP.users, 1),
      email: "golden.doctor.unverified@example.test",
      displayName: "Голубева Анна Сергеевна",
    }),
    /** The default doctor of the regression suite: verified, one primary specialty. */
    verifiedCardiologist: VERIFIED_CARDIOLOGIST,
    /** Verified AND enrolled in a second factor at the IdP (see `idp.ts`). */
    mfaEnrolled: Object.freeze({
      key: "doctorMfa" as GoldenAccountKey,
      id: goldenUuid(GOLDEN_GROUP.users, 3),
      email: "golden.doctor.mfa@example.test",
      displayName: "Соколова Мария Ильинична",
      specialtyName: "Неврология",
    }),
    /** Soft-deleted: `record_status = 'retired'`, `deleted_at` stamped. */
    deleted: Object.freeze({
      key: "doctorDeleted" as GoldenAccountKey,
      id: goldenUuid(GOLDEN_GROUP.users, 4),
      email: "golden.doctor.deleted@example.test",
      displayName: "Тихонов Павел Юрьевич",
    }),
  }),
  /**
   * #2805 — per-worker accounts, indexed by Playwright `parallelIndex`:
   * `[0]` is the catalogue account, `[n]` its pool copy (see
   * `GOLDEN_WORKER_POOL_SIZE`).
   */
  workerPool: Object.freeze({
    verifiedCardiologist: Object.freeze([
      VERIFIED_CARDIOLOGIST,
      ...Array.from({ length: GOLDEN_WORKER_POOL_SIZE - 1 }, (_, i) =>
        verifiedCardiologistCopy(i + 1),
      ),
    ]),
  }),
  admins: Object.freeze({
    platform: Object.freeze({
      key: "admin" as GoldenAccountKey,
      id: goldenUuid(GOLDEN_GROUP.users, 5),
      email: "golden.admin@example.test",
      displayName: "Администратор Платформы",
    }),
  }),
  experts: Object.freeze({
    published: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.experts, 1),
      slug: "golden-expert-published",
    }),
    draft: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.experts, 2),
      slug: "golden-expert-draft",
    }),
    /** #4827 — a published expert with a name and nothing else: no photo, role, text, эфир or project. */
    nameOnly: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.experts, 3),
      slug: "golden-expert-name-only",
    }),
  }),
  projects: Object.freeze({
    publishedSchool: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.projects, 1),
      slug: "golden-school-published",
    }),
    draft: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.projects, 2),
      slug: "golden-media-draft",
    }),
    /**
     * 030 EARS-17 — the ONE published project with no result: off every public
     * read, and the row the admin mark «Не на сайте: нет результатов» shows on.
     */
    publishedNoResults: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.projects, 3),
      slug: "golden-project-published-no-results",
    }),
  }),
  events: Object.freeze({
    draft: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 1),
      slug: "golden-event-draft",
    }),
    /** Published and still to come — the registration happy path. */
    upcoming: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 2),
      slug: "golden-event-upcoming",
    }),
    /**
     * On air right now relative to the pin — the doctor storefront's room
     * happy path and its «Идёт сейчас» block (a `doctors` event).
     */
    live: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 3),
      slug: "golden-event-live",
    }),
    /** On air right now relative to the pin — the Academy's room happy path. */
    academyLive: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 7),
      slug: "golden-event-live-academy",
    }),
    doctorCongress: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 8),
      slug: "golden-doctor-congress",
    }),
    hidden: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 4),
      slug: "golden-event-hidden",
    }),
    /** Ended, carrying a published edited recording. */
    pastWithRecording: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 5),
      slug: "golden-event-past-recorded",
    }),
    archived: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 6),
      slug: "golden-event-archived",
    }),
  }),
  /** #4827 — the named эфир of the expert page (`expert-page.ts`). */
  expertPage: Object.freeze({
    /** `cancelled` after its publication, planned ahead of the pin. */
    cancelled: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 100),
      slug: "golden-expert-page-cancelled",
    }),
  }),
  /** #5006 — a partner for each state of the partner page (`partner-page.ts`). */
  partnerPage: Object.freeze({
    /** Two roles, every field, 14 projects, 12 past events, live and upcoming ones. */
    full: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 100),
      slug: "golden-partner-full",
    }),
    /** More than one «Показать ещё» in the projects, the experts and the past events. */
    volume: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 101),
      slug: "golden-partner-volume",
    }),
    /** A name and one role, nothing else: no project and no event. */
    nameOnly: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 102),
      slug: "golden-partner-name-only",
    }),
    /** No logo at all; one project. */
    noLogo: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 103),
      slug: "golden-partner-no-logo",
    }),
    /** A stored logo that its display rule hides. */
    logoHidden: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 104),
      slug: "golden-partner-logo-hidden",
    }),
    /** Three past events and no project: a guest sees no section. */
    eventsOnly: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 105),
      slug: "golden-partner-events-only",
    }),
    /** A name of 160 characters. */
    longName: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 106),
      slug: "golden-partner-long-name",
    }),
    /** The name rule is off: no page (404). */
    nameHidden: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 107),
      slug: "golden-partner-name-hidden",
    }),
    /** 032 EARS-33 — hidden from the catalogue: no page, still named on its project and event. */
    catalogueHidden: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.partners, 108),
      slug: "golden-partner-catalogue-hidden",
    }),
  }),
  /** 004 EARS-12 (#2547) — in-person events outside Moscow time (`city-events.ts`). */
  cityEvents: Object.freeze({
    experts: Object.freeze({
      east: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.events, 130),
        slug: "golden-city-academy-vladivostok",
      }),
      west: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.events, 131),
        slug: "golden-city-academy-kaliningrad",
      }),
      abroad: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.events, 132),
        slug: "golden-city-academy-dubai",
      }),
    }),
    doctors: Object.freeze({
      east: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.events, 133),
        slug: "golden-city-doctor-vladivostok",
      }),
    }),
  }),
  /**
   * 024 EARS-58 (#4839) — the doctors' events whose card in a lesson no other
   * golden event shows (`learning-lesson-events.ts`).
   */
  lessonEvents: Object.freeze({
    /** `published`, its time and air window behind the pin: nobody opened it. */
    passedPublished: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 9),
      slug: "golden-lesson-event-passed",
    }),
    /** `cancelled` after its publication; its planned start is ahead of the pin. */
    cancelled: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 10),
      slug: "golden-lesson-event-cancelled",
    }),
    /** An upcoming offline seminar under a very long title. */
    longTitle: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 11),
      slug: "golden-lesson-event-seminar",
    }),
    /** 024 EARS-63 (#4880) — `ended`; the worker-pool doctors were in its room. */
    attended: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 12),
      slug: "golden-lesson-event-attended",
    }),
    /** `cancelled`, with {@link golden.lessonEvents.replacement} marked in its place. */
    replaced: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 13),
      slug: "golden-lesson-event-replaced",
    }),
    replacement: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.events, 14),
      slug: "golden-lesson-event-replacement",
    }),
  }),
  materials: Object.freeze({
    /**
     * 048 EARS-11 — a published Academy news item: the address the reading
     * page `/materials/[slug]` and its feed card resolve to.
     */
    published: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.materials, 1),
      slug: "golden-material-published",
    }),
  }),
  /**
   * 024 (#4059) — the one published course: school → course → 2 modules →
   * lesson 1 (video → download → exit test) in module 1, lesson 2 (video →
   * exit test, with a test-out test, 024 EARS-20) in module 2, «Путь (Duolingo)» applied on the course. The doctor
   * route walk opens `/courses/<slug>` and lesson 1's video step; the
   * `live/doctor/learning` slot leg opens the same slug.
   */
  learning: Object.freeze({
    school: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.learningSchools, 1),
      slug: "golden-school-cardiology",
    }),
    course: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.learningCourses, 1),
      slug: "golden-course-path",
    }),
    modules: Object.freeze({
      first: Object.freeze({ id: goldenUuid(GOLDEN_GROUP.learningModules, 1) }),
      second: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningModules, 2),
      }),
    }),
    lessons: Object.freeze({
      first: Object.freeze({ id: goldenUuid(GOLDEN_GROUP.learningLessons, 1) }),
      second: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningLessons, 2),
      }),
    }),
    steps: Object.freeze({
      firstVideo: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSteps, 1),
      }),
      firstDownload: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSteps, 2),
      }),
      firstExitTest: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSteps, 3),
      }),
      secondVideo: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSteps, 4),
      }),
      secondExitTest: Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSteps, 5),
      }),
    }),
    courseRules: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.learningRuleLayers, 1),
    }),
    /**
     * 023 EARS-5 (#4017) — published schools at the canvas volume switch
     * (`design-source/doctor-school.dc.html` 3 / 22 / 62) and at 200, so a
     * slot shows the school screen with cards, rows, «Показать ещё 10» and
     * «Найти курс». Each course is one module of one to six lessons
     * (`learning-volume.ts`); its rows are addressed through
     * {@link goldenLearningVolumeOrdinal}.
     */
    volumeSchools: Object.freeze([
      Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSchools, 11),
        slug: "golden-school-endocrinology",
        courseCount: 3,
      }),
      Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSchools, 12),
        slug: "golden-school-orthobiology",
        courseCount: 22,
      }),
      Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSchools, 13),
        slug: "golden-school-neurology",
        courseCount: 62,
      }),
      Object.freeze({
        id: goldenUuid(GOLDEN_GROUP.learningSchools, 14),
        slug: "golden-school-therapy",
        courseCount: 200,
      }),
    ]),
  }),
  recordings: Object.freeze({
    /** Published edited recording of {@link golden.events.pastWithRecording}. */
    pastEdited: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.eventRecordings, 1),
    }),
    /** Draft raw recording — visible in the admin, never on the storefront. */
    pastRawDraft: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.eventRecordings, 2),
    }),
  }),
  registrations: Object.freeze({
    /** verifiedCardiologist → upcoming. */
    verifiedOnUpcoming: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.registrations, 1),
    }),
    /** verifiedCardiologist → live (the room roster the gate requires). */
    verifiedOnLive: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.registrations, 2),
    }),
    /** mfaEnrolled → live. */
    mfaOnLive: Object.freeze({ id: goldenUuid(GOLDEN_GROUP.registrations, 3) }),
    /** verifiedCardiologist → academyLive (the Academy room roster). */
    verifiedOnAcademyLive: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.registrations, 5),
    }),
    /** verifiedCardiologist → doctorCongress (the cabinet kind picker). */
    verifiedOnDoctorCongress: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.registrations, 6),
    }),
    /** verifiedCardiologist → pastWithRecording (the «моя запись» path). */
    verifiedOnPast: Object.freeze({
      id: goldenUuid(GOLDEN_GROUP.registrations, 4),
    }),
  }),
});

export type GoldenCatalogue = typeof golden;

/**
 * 030 EARS-3 (#3503) — the six seed output kinds («Виды результатов»). Like the
 * event kinds they are NOT golden rows: migration 0055 inserts them with these
 * fixed ids, and the golden results only reference them.
 */
export const SEED_PROJECT_OUTPUT_KINDS = Object.freeze({
  shkola: Object.freeze({ id: "03000000-0000-4000-8000-000000000001" }),
  kurs: Object.freeze({ id: "03000000-0000-4000-8000-000000000002" }),
  podkast: Object.freeze({ id: "03000000-0000-4000-8000-000000000003" }),
  sobytie: Object.freeze({ id: "03000000-0000-4000-8000-000000000004" }),
  kongress: Object.freeze({ id: "03000000-0000-4000-8000-000000000005" }),
  klub: Object.freeze({ id: "03000000-0000-4000-8000-000000000006" }),
});

/**
 * 012 EARS-27 (#2509) — the five seed event kinds. They are NOT golden rows:
 * migration 0046 inserts them into every database with these fixed ids, and
 * the golden seed only REFERENCES them (an editor may rename or retire them
 * like any other kind, so only the id and slug are relied on here).
 */
export const SEED_EVENT_KINDS = Object.freeze({
  vebinar: Object.freeze({
    id: "00460046-0000-4000-8000-000000000001",
    slug: "vebinar",
  }),
  efir: Object.freeze({
    id: "00460046-0000-4000-8000-000000000002",
    slug: "efir",
  }),
  kongress: Object.freeze({
    id: "00460046-0000-4000-8000-000000000003",
    slug: "kongress",
  }),
  vstrechaKluba: Object.freeze({
    id: "00460046-0000-4000-8000-000000000004",
    slug: "vstrecha-kluba",
  }),
  masterKlass: Object.freeze({
    id: "00460046-0000-4000-8000-000000000005",
    slug: "master-klass",
  }),
});
