// #2063 — public surface of the golden dataset (staging tech spec §4).
//
// Step 7's `route-params.ts` and the regression scenarios import from here.
// `run.ts` is deliberately NOT re-exported: it is a CLI with side effects.

export {
  GOLDEN_NOW_ENV_VAR,
  GoldenNowError,
  goldenDateOnly,
  resolveGoldenNow,
  shiftFromNow,
  type GoldenOffset,
} from "./now.js";
export {
  GOLDEN_ACCOUNT_KEYS,
  GOLDEN_GROUP,
  GOLDEN_WORKER_POOL_SIZE,
  golden,
  goldenUuid,
  goldenLearningVolumeCourseSlug,
  goldenLearningVolumeOrdinal,
  isGoldenUuid,
  SEED_EVENT_KINDS,
  type GoldenAccountKey,
  type GoldenCatalogue,
} from "./ids.js";
export {
  GOLDEN_IDP_ACCOUNTS,
  GoldenIdpError,
  missingSubjectEnvVars,
  resolveGoldenSubjects,
  type GoldenIdpAccount,
  type GoldenSubjectMap,
} from "./idp.js";
export {
  GOLDEN_CONSENT_PURPOSES,
  GOLDEN_CONSENT_VERSION,
  GoldenDatasetError,
  buildGoldenDataset,
  goldenSpecialtyIssues,
  type GoldenDataset,
  type GoldenDirectionSpecialtyLink,
  type GoldenDoctorSpecialtyLink,
} from "./dataset.js";
export {
  GOLDEN_VOLUME_ORDINAL_BASE,
  buildGoldenVolume,
  goldenDirectionId,
  goldenPartnerId,
  isGoldenVolumeUuid,
  type GoldenVolume,
} from "./volume.js";
export {
  GOLDEN_ADJACENCY,
  GOLDEN_ADJACENCY_RETIRED,
  GOLDEN_DIRECTION_EXTRA_LINKS,
  GOLDEN_DIRECTION_RETIRED_LINKS,
  GOLDEN_DIRECTIONS,
  GOLDEN_EMPTY_DIRECTION,
  GOLDEN_EMPTY_DIRECTION_ADJACENCY,
  GOLDEN_EMPTY_SPECIALTY,
  GOLDEN_EMPTY_SPECIALTY_FORMER_DIRECTION,
  GOLDEN_EMPTY_SCOPE_DIRECTION,
  GOLDEN_EMPTY_SCOPE_DIRECTION_ADJACENCY,
  GOLDEN_EMPTY_SCOPE_SPECIALTY,
  GOLDEN_EMPTY_SCOPE_SPECIALTY_FORMER_DIRECTION,
  GOLDEN_PARTNERS,
  GOLDEN_PUBLISHED_DIRECTIONS,
  GOLDEN_UNPUBLISHED_DIRECTIONS,
  GoldenTaxonomyError,
  directionIndexOf,
  publishedDirectionIndexOf,
  publishedDirectionIndexOfSpecialty,
  type GoldenAdjacencyEdge,
  type GoldenDirectionSpec,
  type GoldenPartnerSpec,
} from "./taxonomy.js";
export {
  eventProgrammeKey,
  expertPhotoKey,
  formatMskDate,
  formatMskTime,
  hasProgramme,
  isDatedProgrammeLine,
  ordinalFromExpertPhotoKey,
  ordinalFromPartnerLogoKey,
  partnerLogoKey,
  programmeLines,
  programmeSessionCount,
  programmeSessionMinutes,
  programmeSessions,
  programmeTotalMinutes,
  PROGRAMME_QA_MINUTES,
  type ProgrammeSession,
  type ProgrammeSpeaker,
  type ProgrammeSpec,
} from "./programme.js";
export {
  buildGoldenMediaPlan,
  createInMemoryGoldenMediaStore,
  goldenFileRows,
  goldenProgrammeSpecs,
  GOLDEN_MEDIA_CONCURRENCY,
  GoldenMediaError,
  PARTNER_LOGO_CONTENT_TYPE,
  PORTRAIT_CONTENT_TYPE,
  PROGRAMME_CONTENT_TYPE,
  renderPartnerLogoSvg,
  renderProgrammePdf,
  writeGoldenMedia,
  type GoldenMediaObject,
  type GoldenMediaRefresh,
  type GoldenMediaStore,
  type GoldenMediaWriteResult,
  type StoredGoldenMediaObject,
} from "./media.js";
export {
  buildGoldenLearning,
  GOLDEN_COURSE_MEMO_CONTENT_TYPE,
  GOLDEN_COURSE_MEMO_KEY,
  GOLDEN_COURSE_PRESET_NAME,
  goldenCourseMemoPdf,
  type GoldenLearning,
  type GoldenLearningPresetLayer,
} from "./learning.js";
export {
  buildGoldenLearningVolume,
  GOLDEN_RULE_CHANGE_COURSE,
  GOLDEN_RULE_CHANGE_DAY,
  GOLDEN_RULE_CHANGE_EARLIER_PASS_MARK,
  GOLDEN_VOLUME_COURSE_RULES,
  GOLDEN_VOLUME_FACT_COURSES,
  goldenVolumeLessonCount,
  type GoldenLearningOwnLayer,
  type GoldenLearningVolume,
} from "./learning-volume.js";
export {
  GOLDEN_SCHOOLS_BEYOND_LESSONS,
  type GoldenSchoolBeyondLessons,
} from "./learning-mentoring.js";
export {
  GOLDEN_REVIEW_SCHOOLS,
  goldenReviewSchoolSlug,
  type GoldenLearningReviews,
} from "./learning-reviews.js";
export {
  GOLDEN_CONTENT_STEPS_COURSE,
  goldenCardsOf,
} from "./learning-content-steps.js";
export {
  buildGoldenLearningPathVolume,
  GOLDEN_FORMAT_COURSE,
  GOLDEN_FORMAT_LESSON_TITLE,
  GOLDEN_LEARNING_PATH_COURSES,
  GOLDEN_LEARNING_PATH_SCHOOL,
  goldenLearningPathLessonCount,
  type GoldenLearningPathVolume,
} from "./learning-path-volume.js";
export {
  buildGoldenLessonEvents,
  buildGoldenLessonOnlyEvents,
  GOLDEN_LESSON_EVENT_DEMO,
  GOLDEN_REQUIRED_EVENT_DEMO,
  GOLDEN_REQUIRED_EVENT_LEFT,
  type GoldenLessonEvent,
} from "./learning-lesson-events.js";
export {
  buildGoldenEventPollsVolume,
  buildGoldenRoomViewers,
  GOLDEN_ROOM_VIEWERS,
  type GoldenEventPollsVolume,
} from "./event-polls-volume.js";
export {
  buildGoldenLearners,
  buildGoldenLearningResults,
  GOLDEN_LEARNERS,
  GOLDEN_RESULT_POOL,
  GOLDEN_LEARNING_PATH_PASS_MARK,
  GOLDEN_RESULTS_REALISTIC_MODULES,
  goldenLearnerId,
  goldenResultPlans,
  type GoldenLearners,
  type GoldenLearningResults,
  type GoldenResultPlan,
} from "./learning-results.js";
export {
  buildGoldenCongressVolume,
  GOLDEN_VOLUME_CONGRESSES,
  GoldenCongressVolumeError,
  type GoldenCongressVolume,
} from "./congress-volume.js";
export { buildGoldenFeedVolume, type GoldenFeedVolume } from "./feed-volume.js";
export {
  buildGoldenPointsLedger,
  GOLDEN_POINTS_RULE_IDS,
  goldenLearningCompletions,
  goldenLedgerEventId,
  resolveGoldenPointsRows,
  type GoldenPointsContext,
  type GoldenPointsFact,
  type GoldenPointsLedger,
} from "./points-ledger.js";
export {
  composeDescription,
  specialtiesWithoutParagraphBank,
  volumeEventTitle,
  VOLUME_EXPERTS,
  VOLUME_PROGRAMME,
  VOLUME_PROJECTS,
  type VolumeExpertSpec,
  type VolumeProjectSpec,
} from "./content.js";
export {
  GOLDEN_SEED_ORDER,
  GoldenPlanError,
  buildGoldenSeedPlan,
  goldenReferentialIssues,
  resolveDirectionSpecialtyRows,
  resolveDoctorSpecialtyRows,
  resolveLearningRuleLayerRows,
  type GoldenLearningPresetRow,
  type GoldenSeedStep,
  type GoldenVolumeChild,
} from "./plan.js";
export {
  applyGoldenStep,
  GOLDEN_MAX_BIND_PARAMS,
  loadGoldenPointsContext,
  loadLearningPresetByName,
  loadSpecialtyIdByName,
  seedGolden,
  type GoldenSeedResult,
  type RunGoldenSeedOptions,
} from "./seed.js";
