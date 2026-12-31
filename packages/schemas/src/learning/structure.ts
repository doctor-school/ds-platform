import { z } from "zod";
import { EventVenueTimeZoneSchema } from "../events/event-venue.schema.js";
import {
  EmbedRefSchema,
  EventKindRefSchema,
  EventLifecycleStateSchema,
  refineEmbedRefForProvider,
  StreamProviderSchema,
  TypedStreamProviderSchema,
} from "../events/events.schema.js";
import { EventParticipationFormatSchema } from "../events/participation.schema.js";
import {
  LearningElementTypeSchema,
  LearningResolvedSettingSchema,
  LearningScopeKindSchema,
  LearningSettingValuesSchema,
} from "./settings.js";
import { LearningVideoUploadSchema } from "./video.js";

// 024 EARS-1, EARS-2, EARS-4, EARS-28, EARS-29 — the structure model's admin
// contracts (024-design §2, §7). Every write is JSON, idempotent and — except a
// create — under `If-Match` (the 012 conventions, EARS-30).

const slug = z
  .string()
  .min(1)
  .max(80)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "lowercase letters, digits and single hyphens",
  );
const title = z.string().trim().min(1).max(200);
const text = z.string().trim().max(4000);

/** The learning structure's two-state lifecycle. */
export const LearningStateSchema = z.enum(["draft", "published"]);
export type LearningState = z.infer<typeof LearningStateSchema>;

// ── Step payloads per element type (EARS-2) ─────────────────────────────────

// A step's source is NOT in the payload. A `video` step plays from the 006
// provider abstraction, exactly as a 014 recording: `{ provider, embedRef }`
// set through `PUT /v1/admin/learning/steps/{stepId}/source`, stored in
// `learning_steps.provider` + `embed_ref`; the API never fetches or stores the
// media bytes. A `download` file rides the 012 media contract — uploaded
// through `PUT /v1/admin/learning/steps/{stepId}/media`, kept as a
// server-generated object key in `learning_steps.media_ref` (a registered
// media slot) and served only as a short-lived signed URL on the doctor's
// gated step read (EARS-22). No client ever sends or receives a storage key.

/** `PUT /v1/admin/learning/steps/{stepId}/source` — a video step's provider-scoped source. */
export const SetLearningStepSourceRequestSchema = z
  .strictObject({
    // EARS-44: a typed `kinescope` is refused on `provider` — only a done
    // handoff writes a Kinescope source.
    provider: TypedStreamProviderSchema,
    embedRef: EmbedRefSchema,
  })
  .superRefine((value, ctx) => {
    refineEmbedRefForProvider(ctx, value.provider, value.embedRef);
  });
export type SetLearningStepSourceRequest = z.infer<
  typeof SetLearningStepSourceRequestSchema
>;

/** The provider-scoped source of a `video` step (admin and doctor reads alike). */
export const LearningStepSourceSchema = z.strictObject({
  provider: StreamProviderSchema,
  embedRef: z.string(),
});
export type LearningStepSource = z.infer<typeof LearningStepSourceSchema>;

/** The one multipart file part the step-media upload accepts. */
export const LEARNING_STEP_MEDIA_PART = "file";

/** The step-media size cap — the API's shared multipart cap (012 upload pipeline). */
export const LEARNING_STEP_MEDIA_MAX_BYTES = 25 * 1024 * 1024;

/** `video` — a series episode; `durationSec` is the media's real length (EARS-10 cap). */
export const LearningVideoPayloadSchema = z.strictObject({
  durationSec: z.number().int().min(1).max(86_400),
});

/** `download` — a downloadable material; `fileName` is what the doctor saves. */
export const LearningDownloadPayloadSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(255),
});

/** The admin view of a step's uploaded media — never its object key. */
export const LearningStepMediaAdminSchema = z.strictObject({
  contentType: z.string(),
  sizeBytes: z.number().int(),
});
export type LearningStepMediaAdmin = z.infer<
  typeof LearningStepMediaAdminSchema
>;

/** One option of a test question; `correct` never reaches a doctor (EARS-18). */
export const LearningTestOptionInputSchema = z.strictObject({
  text: z.string().trim().min(1).max(1000),
  correct: z.boolean(),
});

/**
 * EARS-32 — the question formats (the catalog lives in `packages/learning`);
 * a question stored without a format reads as `choice`.
 */
export const LEARNING_QUESTION_FORMATS = [
  "choice",
  "multi",
  "statement",
  "order",
  "match",
  "image-choice",
] as const;
export const LearningQuestionFormatSchema = z.enum(LEARNING_QUESTION_FORMATS);
export type LearningQuestionFormat = z.infer<
  typeof LearningQuestionFormatSchema
>;

const questionText = z.string().trim().min(1).max(2000);
const questionSide = z.string().trim().min(1).max(1000);
/**
 * Fields every format carries: an optional context line, the text, an
 * optional explanation and an optional corrective step — a live step of the
 * same course other than the test itself, checked on write (EARS-19, EARS-28).
 */
const questionBase = {
  context: z.string().trim().min(1).max(200).optional(),
  text: questionText,
  correctiveText: z.string().trim().min(1).max(4000).optional(),
  correctiveStepId: z.uuid().nullable().optional(),
};
const questionOptions = z.array(LearningTestOptionInputSchema).min(2).max(10);
const correctCount = (q: { options: { correct: boolean }[] }) =>
  q.options.filter((o) => o.correct).length;
const distinct = (values: string[]) =>
  new Set(values.map((v) => v.toLowerCase())).size === values.length;

/** `choice` — 2…10 options, exactly one correct; the format may be omitted. */
export const LearningChoiceQuestionInputSchema = z
  .strictObject({
    format: z.literal("choice").optional(),
    ...questionBase,
    options: questionOptions,
  })
  .refine((q) => correctCount(q) === 1, {
    message: "exactly one option is correct",
    path: ["options"],
  });

/** `multi` — 2…10 options, at least one correct. */
export const LearningMultiQuestionInputSchema = z
  .strictObject({
    format: z.literal("multi"),
    ...questionBase,
    options: questionOptions,
  })
  .refine((q) => correctCount(q) >= 1, {
    message: "at least one option is correct",
    path: ["options"],
  });

/** `statement` — a statement that is true or false. */
export const LearningStatementQuestionInputSchema = z.strictObject({
  format: z.literal("statement"),
  ...questionBase,
  statementTrue: z.boolean(),
});

/** `order` — 3…10 distinct items, given in their correct order. */
export const LearningOrderQuestionInputSchema = z
  .strictObject({
    format: z.literal("order"),
    ...questionBase,
    items: z.array(questionSide).min(3).max(10),
  })
  .refine((q) => distinct(q.items), {
    message: "the items are distinct",
    path: ["items"],
  });

/**
 * `match` — 3…10 pairs; the left items are distinct, the right items are
 * distinct. The served rights are never the correct pairing (EARS-33), so two
 * pairs would always be served swapped and give the answer away.
 */
export const LearningMatchQuestionInputSchema = z
  .strictObject({
    format: z.literal("match"),
    ...questionBase,
    pairs: z
      .array(z.strictObject({ left: questionSide, right: questionSide }))
      .min(3)
      .max(10),
  })
  .refine((q) => distinct(q.pairs.map((p) => p.left)), {
    message: "the left items are distinct",
    path: ["pairs"],
  })
  .refine((q) => distinct(q.pairs.map((p) => p.right)), {
    message: "the right items are distinct",
    path: ["pairs"],
  });

/**
 * `image-choice` — as `choice`, with a question image. The image and its alt
 * text are uploaded through the question-media endpoint after the save and
 * required at publish (EARS-4); `id` names a live question of this test whose
 * uploaded image the rewritten question keeps.
 */
export const LearningImageChoiceQuestionInputSchema = z
  .strictObject({
    format: z.literal("image-choice"),
    id: z.uuid().optional(),
    ...questionBase,
    options: questionOptions,
  })
  .refine((q) => correctCount(q) === 1, {
    message: "exactly one option is correct",
    path: ["options"],
  });

/** EARS-32 — one test question, validated by its format. */
export const LearningTestQuestionInputSchema = z.discriminatedUnion("format", [
  LearningChoiceQuestionInputSchema,
  LearningMultiQuestionInputSchema,
  LearningStatementQuestionInputSchema,
  LearningOrderQuestionInputSchema,
  LearningMatchQuestionInputSchema,
  LearningImageChoiceQuestionInputSchema,
]);
export type LearningTestQuestionInput = z.infer<
  typeof LearningTestQuestionInputSchema
>;

/** EARS-32 — a question image's alt text (012 media contract). */
export const LearningQuestionImageAltSchema = z.string().trim().min(1).max(500);

/** A lesson test step's kind: the entry test or the exit test (EARS-8, EARS-18). */
export const LearningLessonTestKindSchema = z.enum(["entry", "exit"]);
export type LearningLessonTestKind = z.infer<
  typeof LearningLessonTestKindSchema
>;

const testQuestions = z.array(LearningTestQuestionInputSchema).min(1).max(200);

/** `test` — a lesson's entry or exit test (the test-out test is no step: {@link LearningTestOutInputSchema}). */
export const LearningTestPayloadSchema = z.strictObject({
  kind: LearningLessonTestKindSchema,
  questions: testQuestions,
});

/** EARS-20 — `PUT /v1/admin/learning/lessons/{lessonId}/test-out`: the lesson's test-out test as a whole. */
export const LearningTestOutInputSchema = z.strictObject({
  questions: testQuestions,
});
export type LearningTestOutInput = z.infer<typeof LearningTestOutInputSchema>;

// ── The interactive series (EARS-35) ────────────────────────────────────────

/** EARS-35 — a series holds two to four options. */
export const LEARNING_SERIES_OPTIONS_MIN = 2;
export const LEARNING_SERIES_OPTIONS_MAX = 4;

const seriesChoice = z.strictObject({
  heading: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(200),
});
const seriesApproach = z.string().trim().min(1).max(120);

/**
 * EARS-35 — the payload a staff member writes: per part only its `partId`
 * (server-generated; a new part comes without one), per option its expert of
 * the 012 registry and the approach. The part's video source and media length
 * are not here: they are set through the part-source endpoint and kept across
 * payload writes, and the expert's name and photo are read from the registry.
 */
export const LearningSeriesPayloadInputSchema = z
  .strictObject({
    intro: z.strictObject({ partId: z.uuid().optional() }).default({}),
    choice: seriesChoice,
    options: z
      .array(
        z.strictObject({
          partId: z.uuid().optional(),
          expertId: z.uuid(),
          approach: seriesApproach,
        }),
      )
      .min(LEARNING_SERIES_OPTIONS_MIN)
      .max(LEARNING_SERIES_OPTIONS_MAX),
  })
  .refine(
    (v) => {
      const ids = [v.intro.partId, ...v.options.map((o) => o.partId)].filter(
        (x): x is string => x !== undefined,
      );
      return new Set(ids).size === ids.length;
    },
    { message: "every part id appears once", path: ["options"] },
  );
export type LearningSeriesPayloadInput = z.infer<
  typeof LearningSeriesPayloadInputSchema
>;

/** EARS-35 — a stored series part: its id and its 006 source with the media length (null until set). */
export const LearningSeriesPartStoredSchema = z.strictObject({
  partId: z.uuid(),
  provider: StreamProviderSchema.nullable(),
  embedRef: z.string().nullable(),
  durationSec: z.number().int().min(1).max(86_400).nullable(),
});
export type LearningSeriesPartStored = z.infer<
  typeof LearningSeriesPartStoredSchema
>;

/** EARS-35 — the series payload as `learning_steps.payload` stores it (no expert name, photo or media key). */
export const LearningSeriesPayloadStoredSchema = z.strictObject({
  intro: LearningSeriesPartStoredSchema,
  choice: seriesChoice,
  options: z.array(
    LearningSeriesPartStoredSchema.extend({
      expertId: z.uuid(),
      approach: seriesApproach,
    }),
  ),
});
export type LearningSeriesPayloadStored = z.infer<
  typeof LearningSeriesPayloadStoredSchema
>;

/**
 * `PUT /v1/admin/learning/steps/{stepId}/parts/{partId}/source` — a series
 * part's 006 source (as the `video` step source) plus its media length.
 */
export const SetLearningSeriesPartSourceRequestSchema = z
  .strictObject({
    provider: TypedStreamProviderSchema,
    embedRef: EmbedRefSchema,
    durationSec: z.number().int().min(1).max(86_400),
  })
  .superRefine((value, ctx) => {
    refineEmbedRefForProvider(ctx, value.provider, value.embedRef);
  });
export type SetLearningSeriesPartSourceRequest = z.infer<
  typeof SetLearningSeriesPartSourceRequestSchema
>;

// ── The card and case steps (EARS-2) ────────────────────────────────────────

/** EARS-2 — a microlearning step holds one to thirty cards. */
export const LEARNING_CARDS_MAX = 30;
/** EARS-2 — a clinical case holds one to twenty stages. */
export const LEARNING_CASE_STAGES_MAX = 20;
/** EARS-2 — a case question holds two to six options. */
export const LEARNING_CASE_OPTIONS_MIN = 2;
export const LEARNING_CASE_OPTIONS_MAX = 6;

const cardFields = {
  title: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(2000),
};
const stageText = z.string().trim().min(1).max(4000);
const casePrompt = z.string().trim().min(1).max(500);
const caseOptionLabel = z.string().trim().min(1).max(300);

const uniqueIds = (ids: readonly (string | undefined)[]): boolean => {
  const named = ids.filter((x) => x !== undefined);
  return new Set(named).size === named.length;
};

/**
 * EARS-2 — `microlearning` as a staff member writes it: ordered cards, each
 * with its server-generated `cardId` (a new card comes without one). A card's
 * illustration is not here: it is set through the card-image endpoint and kept
 * across payload writes.
 */
export const LearningMicrolearningPayloadInputSchema = z.strictObject({
  cards: z
    .array(z.strictObject({ cardId: z.uuid().optional(), ...cardFields }))
    .min(1)
    .max(LEARNING_CARDS_MAX)
    .refine((cards) => uniqueIds(cards.map((c) => c.cardId)), {
      message: "every card id appears once",
    }),
});
export type LearningMicrolearningPayloadInput = z.infer<
  typeof LearningMicrolearningPayloadInputSchema
>;

/** EARS-2 — the cards as `learning_steps.payload` stores them; `image.ref` is a 012 object key, never served. */
export const LearningMicrolearningPayloadStoredSchema = z.strictObject({
  cards: z
    .array(
      z.strictObject({
        cardId: z.uuid(),
        ...cardFields,
        image: z.strictObject({ ref: z.string(), alt: z.string() }).nullable(),
      }),
    )
    .min(1),
});
export type LearningMicrolearningPayloadStored = z.infer<
  typeof LearningMicrolearningPayloadStoredSchema
>;

/** EARS-2 — a card as the staff read it: the illustration by its alt text, never its object key. */
export const LearningMicrolearningCardAdminSchema = z.strictObject({
  cardId: z.uuid(),
  title: z.string(),
  text: z.string(),
  image: z.strictObject({ alt: z.string() }).nullable(),
});
export type LearningMicrolearningCardAdmin = z.infer<
  typeof LearningMicrolearningCardAdminSchema
>;

/**
 * EARS-2 — `clinical-case` as a staff member writes it: ordered stages, each a
 * text and optionally a question. No option is marked correct: the review of
 * an answer is the next stage's text. Stage and option ids are the server's.
 */
export const LearningCasePayloadInputSchema = z.strictObject({
  stages: z
    .array(
      z.strictObject({
        stageId: z.uuid().optional(),
        text: stageText,
        question: z
          .strictObject({
            prompt: casePrompt,
            options: z
              .array(
                z.strictObject({
                  optionId: z.uuid().optional(),
                  label: caseOptionLabel,
                }),
              )
              .min(LEARNING_CASE_OPTIONS_MIN)
              .max(LEARNING_CASE_OPTIONS_MAX)
              .refine((options) => uniqueIds(options.map((o) => o.optionId)), {
                message: "every option id appears once",
              }),
          })
          .nullable()
          .optional(),
      }),
    )
    .min(1)
    .max(LEARNING_CASE_STAGES_MAX)
    .refine((stages) => uniqueIds(stages.map((s) => s.stageId)), {
      message: "every stage id appears once",
    }),
});
export type LearningCasePayloadInput = z.infer<
  typeof LearningCasePayloadInputSchema
>;

/** EARS-2 — the case as `learning_steps.payload` stores it and the staff read it. */
export const LearningCasePayloadStoredSchema = z.strictObject({
  stages: z
    .array(
      z.strictObject({
        stageId: z.uuid(),
        text: stageText,
        question: z
          .strictObject({
            prompt: casePrompt,
            options: z.array(
              z.strictObject({ optionId: z.uuid(), label: caseOptionLabel }),
            ),
          })
          .nullable(),
      }),
    )
    .min(1),
});
export type LearningCasePayloadStored = z.infer<
  typeof LearningCasePayloadStoredSchema
>;

export const LEARNING_STEP_PAYLOAD_SCHEMAS = {
  video: LearningVideoPayloadSchema,
  download: LearningDownloadPayloadSchema,
  test: LearningTestPayloadSchema,
  "interactive-series": LearningSeriesPayloadInputSchema,
  microlearning: LearningMicrolearningPayloadInputSchema,
  "clinical-case": LearningCasePayloadInputSchema,
} as const;

/** A step type's uploaded file under the 012 media contract. */
export interface LearningStepMediaRule {
  /** The content types the upload accepts. */
  readonly contentTypes: readonly string[];
  readonly maxBytes: number;
}

/**
 * EARS-2 / EARS-4 / EARS-28 — what each element type takes besides its
 * payload: an uploaded file (`media`), a 006 provider source
 * (`providerSource`) and/or a 032 partner organisation (`partner`: the one type
 * a partner's material may appear in, EARS-16). The `@ds/learning` catalog, the API's upload check, the
 * publish requirements and the admin composition screen all read this one
 * table, so the screen offers exactly the inputs the server requires.
 */
export const LEARNING_STEP_INPUTS: Readonly<
  Record<
    z.infer<typeof LearningElementTypeSchema>,
    {
      readonly media: LearningStepMediaRule | null;
      readonly providerSource: boolean;
      readonly partner: boolean;
    }
  >
> = {
  video: { media: null, providerSource: true, partner: false },
  download: {
    media: {
      contentTypes: [
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ],
      maxBytes: LEARNING_STEP_MEDIA_MAX_BYTES,
    },
    providerSource: false,
    partner: true,
  },
  test: { media: null, providerSource: false, partner: false },
  // EARS-35 — each part has its own source (the part-source endpoint), the step none.
  "interactive-series": { media: null, providerSource: false, partner: false },
  // EARS-2 — a card's illustration has its own endpoint, the step no file.
  microlearning: { media: null, providerSource: false, partner: false },
  "clinical-case": { media: null, providerSource: false, partner: false },
};

// ── Requests ────────────────────────────────────────────────────────────────

// 023 EARS-1 — the school's and the course's descriptive data over the 024 rows.

/** The most «О школе» facts a school carries (023 EARS-1). */
export const LEARNING_SCHOOL_FACTS_MAX = 4;

/** One «О школе» fact: a label and a text. */
export const LearningSchoolFactSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(300),
});
export type LearningSchoolFact = z.infer<typeof LearningSchoolFactSchema>;

export const LearningSchoolFactsSchema = z
  .array(LearningSchoolFactSchema)
  .max(LEARNING_SCHOOL_FACTS_MAX);

/** The document a course leads to; `none` = it promises no document (023 EARS-1). */
export const LearningDocumentKindSchema = z.enum([
  "certificate",
  "certificate-nmo",
  "none",
]);
export type LearningDocumentKind = z.infer<typeof LearningDocumentKindSchema>;

const optionalText = text.min(1).nullable().default(null);
const httpsUrl = z.url({ protocol: /^https$/ }).max(2000);

/**
 * 023 EARS-26 — the `leadExpertId` field-error message of a create refused by
 * the one-school-per-expert-and-direction rule; the admin form keys its RU
 * line on it, never on free text.
 */
export const LEARNING_SCHOOL_EXPERT_TAKEN =
  "this expert already leads a school in this direction";

/**
 * 023 EARS-26 (#4749) — the `directionId` field-error message of a create
 * refused because the direction is retired; keyed on like the one above.
 */
export const LEARNING_SCHOOL_DIRECTION_RETIRED = "the direction is retired";

export const CreateLearningSchoolRequestSchema = z.strictObject({
  directionId: z.uuid(),
  leadExpertId: z.uuid(),
  projectId: z.uuid(),
  slug,
  title,
  description: text.default(""),
  facts: LearningSchoolFactsSchema.default([]),
  soonNote: optionalText,
  communityUrl: httpsUrl.nullable().default(null),
  mentoringOffer: optionalText,
  internshipOffer: optionalText,
});
export type CreateLearningSchoolRequest = z.infer<
  typeof CreateLearningSchoolRequestSchema
>;

/** EARS-1 — a course always names its school; 023 EARS-1 adds its data, placed last in the school. */
export const CreateLearningCourseRequestSchema = z.strictObject({
  schoolId: z.uuid(),
  projectId: z.uuid(),
  slug,
  title,
  description: text.default(""),
  academicHours: z.number().int().min(0).max(10_000).default(0),
  documentKind: LearningDocumentKindSchema.default("certificate"),
  documentPrerequisites: text.default(""),
  partnerOrganisationId: z.uuid().nullable().default(null),
});
export type CreateLearningCourseRequest = z.infer<
  typeof CreateLearningCourseRequestSchema
>;

const nonEmptyChange = { message: "nothing to change" };

/**
 * 023 EARS-26 — edit a school's EARS-1 data (under the school's `If-Match`).
 * An optional text set to `null` clears it; the direction, the leading expert,
 * the project and the slug stay as created.
 */
export const UpdateLearningSchoolRequestSchema = z
  .strictObject({
    title: title.optional(),
    description: text.optional(),
    facts: LearningSchoolFactsSchema.optional(),
    soonNote: text.min(1).nullable().optional(),
    communityUrl: httpsUrl.nullable().optional(),
    mentoringOffer: text.min(1).nullable().optional(),
    internshipOffer: text.min(1).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, nonEmptyChange);
export type UpdateLearningSchoolRequest = z.infer<
  typeof UpdateLearningSchoolRequestSchema
>;

/** 023 EARS-27 — edit a course's EARS-1 data (under the course's `If-Match`). */
export const UpdateLearningCourseRequestSchema = z
  .strictObject({
    title: title.optional(),
    description: text.optional(),
    academicHours: z.number().int().min(0).max(10_000).optional(),
    documentKind: LearningDocumentKindSchema.optional(),
    documentPrerequisites: text.optional(),
    partnerOrganisationId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, nonEmptyChange);
export type UpdateLearningCourseRequest = z.infer<
  typeof UpdateLearningCourseRequestSchema
>;

/** 023 EARS-27 — the school's courses in their new order (every course exactly once). */
export const ReorderLearningCoursesRequestSchema = z.strictObject({
  courseIds: z.array(z.uuid()).min(1).max(500),
});
export type ReorderLearningCoursesRequest = z.infer<
  typeof ReorderLearningCoursesRequestSchema
>;

/** 023 EARS-27 — the course's modules in their new order (every module exactly once). */
export const ReorderLearningModulesRequestSchema = z.strictObject({
  moduleIds: z.array(z.uuid()).min(1).max(200),
});
export type ReorderLearningModulesRequest = z.infer<
  typeof ReorderLearningModulesRequestSchema
>;

/**
 * 023 EARS-27 — rename a module and set its club on or off (under the module's
 * `If-Match`): `clubEventId` is a live 020 event, `null` turns the club off; an
 * absent field is left as it is.
 */
export const UpdateLearningModuleRequestSchema = z.strictObject({
  title: title.optional(),
  clubEventId: z.uuid().nullable().optional(),
});
export type UpdateLearningModuleRequest = z.infer<
  typeof UpdateLearningModuleRequestSchema
>;

export const CreateLearningModuleRequestSchema = z.strictObject({
  courseId: z.uuid(),
  title,
});
export type CreateLearningModuleRequest = z.infer<
  typeof CreateLearningModuleRequestSchema
>;

export const CreateLearningLessonRequestSchema = z.strictObject({
  moduleId: z.uuid(),
  projectId: z.uuid(),
  title,
  description: text.default(""),
  teaser: text.default(""),
});
export type CreateLearningLessonRequest = z.input<
  typeof CreateLearningLessonRequestSchema
>;

export const UpdateLearningLessonRequestSchema = z
  .strictObject({
    title: title.optional(),
    description: text.optional(),
    teaser: text.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "nothing to change" });
export type UpdateLearningLessonRequest = z.infer<
  typeof UpdateLearningLessonRequestSchema
>;

/**
 * EARS-2 / EARS-28 — add a step. `type` is a string so an unknown type is
 * refused by the catalog with a `type` field error (EARS-2), and `payload` is
 * parsed by that type's schema.
 */
export const CreateLearningStepRequestSchema = z.strictObject({
  lessonId: z.uuid(),
  type: z.string().min(1).max(64),
  title,
  durationMin: z.number().int().min(1).max(600),
  payload: z.unknown(),
  /** EARS-28 — the 032 organisation whose material a `download` step is; refused on any other type. */
  partnerOrganisationId: z.uuid().nullable().optional(),
});
export type CreateLearningStepRequest = z.infer<
  typeof CreateLearningStepRequestSchema
>;

export const UpdateLearningStepRequestSchema = z
  .strictObject({
    title: title.optional(),
    durationMin: z.number().int().min(1).max(600).optional(),
    payload: z.unknown().optional(),
    /** EARS-28 — as on create; `null` removes the partner, absent leaves it. */
    partnerOrganisationId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "nothing to change" });
export type UpdateLearningStepRequest = z.infer<
  typeof UpdateLearningStepRequestSchema
>;

/** EARS-28 — the lesson's steps in their new order (every live step exactly once). */
export const ReorderLearningStepsRequestSchema = z.strictObject({
  stepIds: z.array(z.uuid()).min(1).max(200),
});
export type ReorderLearningStepsRequest = z.infer<
  typeof ReorderLearningStepsRequestSchema
>;

/** EARS-56, EARS-62 — how an event of a lesson counts: `required` toward the course alone. */
export const LEARNING_EVENT_PARTICIPATIONS = ["optional", "required"] as const;
export const LearningEventParticipationSchema = z.enum(
  LEARNING_EVENT_PARTICIPATIONS,
);
export type LearningEventParticipation = z.infer<
  typeof LearningEventParticipationSchema
>;

/**
 * EARS-57, EARS-63, EARS-65 — the field-error messages of a refused event of a
 * lesson, one per reason; the admin keys its own sentence on them, as on
 * {@link LEARNING_SCHOOL_DIRECTION_RETIRED}. The first group is on `eventId`,
 * the second on `substituteForId`, the third on `participation`, the last is of
 * the mark by hand.
 */
export const LEARNING_LESSON_EVENT_REFUSALS = {
  unknown: "the event does not exist",
  removed: "the event is removed",
  expertsOnly: "the event is for experts only",
  hidden: "the event is hidden",
  cancelled: "the event is cancelled",
  alreadyInLesson: "the event already stands in the lesson",
  // `substituteForId`
  substituteTargetUnknown: "the required event is not in the lesson",
  substituteOfItself: "an event cannot stand in for itself",
  substituteTargetOptional: "the event it stands in for is not required",
  substituteTargetIsSubstitute: "a substitute has no substitute",
  substituteHasSubstitutes: "an event with substitutes cannot be a substitute",
  requiredStillAttendable: "the required event can still be attended",
  substituteStillAttendable: "an attached substitute can still be attended",
  // `participation`
  substitutesAttached: "substitutes are attached to the event",
  lessonUnpublished: "the lesson is unpublished",
  // the mark by hand: `email`, `lessonEventId`
  accountUnknown: "no account has this email",
  markOfNotRequired: "only a required event is marked by hand",
} as const;

/**
 * EARS-31, owner D16 — what a rule change on a published course does to a
 * doctor's earned completion: «keep» (the default) stores a `completion-kept`
 * fact for every item that was done and would no longer be; «require-again»
 * lets the new rules decide.
 */
export const LEARNING_EARNED_PROGRESS = ["keep", "require-again"] as const;
export const LearningEarnedProgressSchema = z.enum(LEARNING_EARNED_PROGRESS);
export type LearningEarnedProgress = z.infer<
  typeof LearningEarnedProgressSchema
>;

/** A substitute is required by nature (EARS-63): the pair the writes refuse. */
const substituteIsRequired = (v: {
  participation: LearningEventParticipation;
  substituteForId: string | null;
}): boolean => v.substituteForId === null || v.participation === "required";
const SUBSTITUTE_IS_REQUIRED = {
  path: ["participation"],
  message: "a substitute is required",
};

/** EARS-57 — add an existing event to a lesson, placed last (the lesson's `If-Match`). */
const addedLessonEvent = {
  eventId: z.uuid(),
  participation: LearningEventParticipationSchema.default("optional"),
  /** EARS-63 — the required event of the lesson this one stands in for. */
  substituteForId: z.uuid().nullable().default(null),
};
export const AddLearningLessonEventRequestSchema = z
  .strictObject({
    ...addedLessonEvent,
    /**
     * EARS-65 — counts only on a course ever published and a published lesson,
     * as on {@link SetLearningScopeRulesRequestSchema}; so in the two below.
     */
    earnedProgress: LearningEarnedProgressSchema.default("keep"),
  })
  .refine(substituteIsRequired, SUBSTITUTE_IS_REQUIRED);
export type AddLearningLessonEventRequest = z.input<
  typeof AddLearningLessonEventRequestSchema
>;

/**
 * EARS-65 — how an event of a lesson counts from now on, whole: required or
 * optional, and what it stands in for (null = a requirement of its own).
 */
const setLessonEvent = {
  participation: LearningEventParticipationSchema,
  substituteForId: z.uuid().nullable().default(null),
};
export const SetLearningLessonEventRequestSchema = z
  .strictObject({
    ...setLessonEvent,
    earnedProgress: LearningEarnedProgressSchema.default("keep"),
  })
  .refine(substituteIsRequired, SUBSTITUTE_IS_REQUIRED);
export type SetLearningLessonEventRequest = z.input<
  typeof SetLearningLessonEventRequestSchema
>;

/** EARS-61, EARS-65 — `DELETE …/lesson-events/{id}`: its query. */
export const RemoveLearningLessonEventQuerySchema = z.strictObject({
  earnedProgress: LearningEarnedProgressSchema.default("keep"),
});

/**
 * EARS-65 — the change dialog's question over the lesson's events: the same
 * change the save takes, nothing written.
 */
export const PreviewLearningLessonEventRequestSchema = z.discriminatedUnion(
  "change",
  [
    z
      .strictObject({ change: z.literal("add"), ...addedLessonEvent })
      .refine(substituteIsRequired, SUBSTITUTE_IS_REQUIRED),
    z
      .strictObject({
        change: z.literal("set"),
        lessonEventId: z.uuid(),
        ...setLessonEvent,
      })
      .refine(substituteIsRequired, SUBSTITUTE_IS_REQUIRED),
    z.strictObject({ change: z.literal("remove"), lessonEventId: z.uuid() }),
  ],
);
export type PreviewLearningLessonEventRequest = z.input<
  typeof PreviewLearningLessonEventRequestSchema
>;

/** EARS-65 — one doctor's participation recorded by hand, by the account's exact email. */
export const MarkLearningLessonEventRequestSchema = z.strictObject({
  email: z.string().trim().min(3).max(320),
});
export type MarkLearningLessonEventRequest = z.infer<
  typeof MarkLearningLessonEventRequestSchema
>;
export const LearningLessonEventMarkSchema = z.strictObject({
  lessonEventId: z.uuid(),
  /** False: the doctor had the mark already and nothing changed. */
  recorded: z.boolean(),
});
export type LearningLessonEventMark = z.infer<
  typeof LearningLessonEventMarkSchema
>;

/**
 * EARS-61 — the lesson's events in their new order (every one exactly once), by
 * the relation's id. No upper bound: a lesson takes any number of events
 * (EARS-56) and adding sets no limit, so the order must name them all.
 */
export const ReorderLearningLessonEventsRequestSchema = z.strictObject({
  lessonEventIds: z.array(z.uuid()).min(1),
});
export type ReorderLearningLessonEventsRequest = z.infer<
  typeof ReorderLearningLessonEventsRequestSchema
>;

/**
 * EARS-9 / EARS-29 — apply a preset on a school or a course. On a scope a
 * once-published course resolves through the apply is a rule change (EARS-31):
 * `earnedProgress` is the author's choice, «keep» by default (owner D16).
 */
export const ApplyLearningPresetRequestSchema = z.strictObject({
  presetId: z.uuid(),
  earnedProgress: LearningEarnedProgressSchema.default("keep"),
});
export type ApplyLearningPresetRequest = z.input<
  typeof ApplyLearningPresetRequestSchema
>;

/**
 * EARS-29, EARS-31 — replace a scope's own values. `values` is validated per
 * scope by the rules validator (EARS-6); `earnedProgress` counts only on a
 * scope a published course resolves through.
 */
export const SetLearningScopeRulesRequestSchema = z.strictObject({
  values: z.record(z.string(), z.unknown()),
  earnedProgress: LearningEarnedProgressSchema.default("keep"),
});
export type SetLearningScopeRulesRequest = z.input<
  typeof SetLearningScopeRulesRequestSchema
>;

/** EARS-31 — the change dialog's question: the new values, nothing written. */
export const PreviewLearningRuleChangeRequestSchema = z.strictObject({
  values: z.record(z.string(), z.unknown()),
});
export type PreviewLearningRuleChangeRequest = z.infer<
  typeof PreviewLearningRuleChangeRequestSchema
>;

/**
 * EARS-31 — the doctors whose statuses would change under the new values
 * (the evaluator over their facts, old rules vs new); `toDone` / `toNotDone`
 * count the doctors with at least one item turning done / no longer done.
 */
export const LearningRuleChangePreviewSchema = z.strictObject({
  affectedDoctors: z.number().int().min(0),
  toDone: z.number().int().min(0),
  toNotDone: z.number().int().min(0),
});
export type LearningRuleChangePreview = z.infer<
  typeof LearningRuleChangePreviewSchema
>;

/** EARS-9, EARS-29 — replace a preset's values (`learning_rules_editor`). */
export const UpdateLearningPresetRequestSchema = z.strictObject({
  values: z.record(z.string(), z.unknown()),
});
export type UpdateLearningPresetRequest = z.infer<
  typeof UpdateLearningPresetRequestSchema
>;

// ── Admin read models ───────────────────────────────────────────────────────

export const LearningSchoolAdminSchema = z.strictObject({
  id: z.uuid(),
  directionId: z.uuid(),
  leadExpertId: z.uuid(),
  projectId: z.uuid(),
  slug: z.string(),
  title: z.string(),
  state: LearningStateSchema,
  description: z.string(),
  facts: z.array(LearningSchoolFactSchema),
  soonNote: z.string().nullable(),
  communityUrl: z.string().nullable(),
  mentoringOffer: z.string().nullable(),
  internshipOffer: z.string().nullable(),
  version: z.number().int(),
});
export type LearningSchoolAdmin = z.infer<typeof LearningSchoolAdminSchema>;

/**
 * 023 EARS-7, EARS-26 — `GET /v1/admin/learning/schools/{id}`: the school with
 * the number of doctors holding an active interest in it — a count, never a
 * name.
 */
export const LearningSchoolAdminDetailSchema = LearningSchoolAdminSchema.extend(
  { activeInterestCount: z.number().int().nonnegative() },
);
export type LearningSchoolAdminDetail = z.infer<
  typeof LearningSchoolAdminDetailSchema
>;

export const LearningCourseAdminSchema = z.strictObject({
  id: z.uuid(),
  schoolId: z.uuid(),
  projectId: z.uuid(),
  slug: z.string(),
  title: z.string(),
  state: LearningStateSchema,
  description: z.string(),
  academicHours: z.number().int(),
  documentKind: LearningDocumentKindSchema,
  documentPrerequisites: z.string(),
  partnerOrganisationId: z.uuid().nullable(),
  /** The course's place in its school, from 1. */
  position: z.number().int(),
  version: z.number().int(),
});
export type LearningCourseAdmin = z.infer<typeof LearningCourseAdminSchema>;

/**
 * 023 EARS-1 — the module club's 020 event, for display; `removed` = the event
 * was removed after it was set, so staff re-pick the club.
 */
export const LearningModuleClubEventSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  startsAt: z.iso.datetime(),
  format: EventParticipationFormatSchema,
  venueTimeZone: EventVenueTimeZoneSchema,
  removed: z.boolean(),
});
export type LearningModuleClubEvent = z.infer<
  typeof LearningModuleClubEventSchema
>;

export const LearningModuleAdminSchema = z.strictObject({
  id: z.uuid(),
  courseId: z.uuid(),
  position: z.number().int(),
  title: z.string(),
  /** 023 EARS-1 — the module's club event; null = no club. */
  clubEventId: z.uuid().nullable(),
  clubEvent: LearningModuleClubEventSchema.nullable(),
  version: z.number().int(),
});
export type LearningModuleAdmin = z.infer<typeof LearningModuleAdminSchema>;

export const LearningTestOptionAdminSchema = z.strictObject({
  id: z.uuid(),
  text: z.string(),
  correct: z.boolean(),
});
const questionAdminBase = {
  id: z.uuid(),
  context: z.string().nullable(),
  text: z.string(),
  correctiveText: z.string().nullable(),
  /** EARS-19 — the step offered for a wrong answer; null = none. */
  correctiveStepId: z.uuid().nullable(),
};
/** EARS-32 — a question as the admin reads it, by its format (a format-less row reads as `choice`). */
export const LearningTestQuestionAdminSchema = z.discriminatedUnion("format", [
  z.strictObject({
    format: z.enum(["choice", "multi"]),
    ...questionAdminBase,
    options: z.array(LearningTestOptionAdminSchema),
  }),
  z.strictObject({
    format: z.literal("image-choice"),
    ...questionAdminBase,
    options: z.array(LearningTestOptionAdminSchema),
    /** The uploaded image's alt text; null = no image yet (required at publish). */
    image: z.strictObject({ alt: z.string() }).nullable(),
  }),
  z.strictObject({
    format: z.literal("statement"),
    ...questionAdminBase,
    statementTrue: z.boolean(),
  }),
  z.strictObject({
    format: z.literal("order"),
    ...questionAdminBase,
    /** In the correct order. */
    items: z.array(z.strictObject({ id: z.uuid(), text: z.string() })),
  }),
  z.strictObject({
    format: z.literal("match"),
    ...questionAdminBase,
    pairs: z.array(
      z.strictObject({ id: z.uuid(), left: z.string(), right: z.string() }),
    ),
  }),
]);
export type LearningTestQuestionAdmin = z.infer<
  typeof LearningTestQuestionAdminSchema
>;

export const LearningStepAdminSchema = z.strictObject({
  id: z.uuid(),
  lessonId: z.uuid(),
  position: z.number().int(),
  type: LearningElementTypeSchema,
  title: z.string(),
  durationMin: z.number().int(),
  /**
   * The stored payload; for `test` the `kind` only — questions are in
   * `questions`; a `microlearning` card's `image` is `{ alt }` or null.
   */
  payload: z.record(z.string(), z.unknown()),
  questions: z.array(LearningTestQuestionAdminSchema).nullable(),
  /** The uploaded file of a `download` step; null = none yet (or another type). */
  media: LearningStepMediaAdminSchema.nullable(),
  /** The provider source of a `video` step; null = none yet (or another type). */
  source: LearningStepSourceSchema.nullable(),
  /** EARS-28 — the partner of a `download` step; null = none (or another type). */
  partnerOrganisationId: z.uuid().nullable(),
  /**
   * EARS-42 — the parts of an `interactive-series` step any doctor holds a
   * fact on (their options cannot be removed, EARS-35); null for any other type.
   */
  playedPartIds: z.array(z.uuid()).nullable(),
  /** EARS-46 — the latest video upload of a `video` step; null = none (or another type). */
  videoUpload: LearningVideoUploadSchema.nullable(),
  /** EARS-46 — the latest video upload of each series part that has one; null for any other type. */
  partVideoUploads: z.record(z.uuid(), LearningVideoUploadSchema).nullable(),
  version: z.number().int(),
});
export type LearningStepAdmin = z.infer<typeof LearningStepAdminSchema>;

/**
 * EARS-28 — a live step of the lesson's course, in path order, that a test
 * question may name as its corrective step (EARS-19).
 */
export const LearningCourseStepChoiceSchema = z.strictObject({
  id: z.uuid(),
  moduleTitle: z.string(),
  lessonTitle: z.string(),
  type: LearningElementTypeSchema,
  title: z.string(),
});
export type LearningCourseStepChoice = z.infer<
  typeof LearningCourseStepChoiceSchema
>;

/** EARS-61 — why doctors do not see an event of a lesson (024-design §13.1). */
export const LEARNING_LESSON_EVENT_HIDDEN_REASONS = [
  "draft",
  "hidden",
  "cancelled-before-publication",
  "removed",
  "experts-only",
] as const;
export const LearningLessonEventHiddenReasonSchema = z.enum(
  LEARNING_LESSON_EVENT_HIDDEN_REASONS,
);
export type LearningLessonEventHiddenReason = z.infer<
  typeof LearningLessonEventHiddenReasonSchema
>;

/**
 * EARS-30 — who may change a scope's rules: `rules-editor` for the platform
 * layer and every scope a once-published course resolves through
 * (`learning_rules_editor`), `course-editor` for a draft course's scopes (the
 * staff who edit that course).
 */
export const LEARNING_RULES_AUTHORITIES = [
  "rules-editor",
  "course-editor",
] as const;
export const LearningRulesAuthoritySchema = z.enum(LEARNING_RULES_AUTHORITIES);
export type LearningRulesAuthority = z.infer<
  typeof LearningRulesAuthoritySchema
>;

/** EARS-65 — why nothing a doctor who has not taken part could attend is left. */
export const LEARNING_LESSON_EVENT_ACTION_REASONS = [
  "draft",
  "cancelled",
  "hidden",
  "removed",
  "experts-only",
  "passed",
  /** `live` past its planned end and air window: staff close it (007). */
  "still-on-air",
] as const;
export const LearningLessonEventActionSchema = z.strictObject({
  reason: z.enum(LEARNING_LESSON_EVENT_ACTION_REASONS),
  /** The way out besides the mark by hand: EARS-63 allows a substitute now. */
  substituteAllowed: z.boolean(),
});
export type LearningLessonEventAction = z.infer<
  typeof LearningLessonEventActionSchema
>;

/** EARS-61 — one event of a lesson as the staff see it; `id` is the relation's. */
export const LearningLessonEventAdminSchema = z.strictObject({
  id: z.uuid(),
  position: z.number().int(),
  participation: LearningEventParticipationSchema,
  /** Computed at read time; null WHILE doctors see the event. */
  hiddenReason: LearningLessonEventHiddenReasonSchema.nullable(),
  /** EARS-63 — the required event of the lesson this one stands in for. */
  substituteForId: z.uuid().nullable(),
  /** EARS-65 — a required event (never a substitute) that needs the staff; else null. */
  needsAction: LearningLessonEventActionSchema.nullable(),
  event: z.strictObject({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    startsAt: z.iso.datetime(),
    durationMin: z.number().int(),
    format: EventParticipationFormatSchema,
    venueTimeZone: EventVenueTimeZoneSchema,
    kind: EventKindRefSchema,
    state: EventLifecycleStateSchema,
  }),
});
export type LearningLessonEventAdmin = z.infer<
  typeof LearningLessonEventAdminSchema
>;

export const LearningLessonAdminSchema = z.strictObject({
  id: z.uuid(),
  moduleId: z.uuid(),
  projectId: z.uuid(),
  position: z.number().int(),
  title: z.string(),
  description: z.string(),
  teaser: z.string(),
  state: LearningStateSchema,
  /** EARS-1 — the sum of the steps' durations. */
  durationMin: z.number().int(),
  steps: z.array(LearningStepAdminSchema),
  /** EARS-20 — the lesson's test-out test, which is no step; null = none. */
  testOut: z
    .strictObject({ questions: z.array(LearningTestQuestionAdminSchema) })
    .nullable(),
  /** EARS-28 — the course's live steps a question may name as its corrective step. */
  courseSteps: z.array(LearningCourseStepChoiceSchema),
  /** EARS-61 — the lesson's events in the staff's order; never steps (EARS-56). */
  events: z.array(LearningLessonEventAdminSchema),
  /**
   * EARS-65 — who may change what the lesson's events require: `rules-editor`
   * once the course was ever published, then through the change dialog.
   */
  requirementsAuthority: LearningRulesAuthoritySchema,
  /**
   * EARS-62, EARS-65 — the lesson was published once, so its required events
   * count, also WHILE it is unpublished; then no change of them is taken until
   * the lesson is published again.
   */
  requirementsInForce: z.boolean(),
  version: z.number().int(),
});
export type LearningLessonAdmin = z.infer<typeof LearningLessonAdminSchema>;

/** EARS-28 — `GET …/lessons/{id}/feedback`: the page of the doctors' feedback to read. */
export const LearningFeedbackListQuerySchema = z.strictObject({
  page: z.coerce.number().int().positive().max(100_000).default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});
export type LearningFeedbackListQuery = z.infer<
  typeof LearningFeedbackListQuerySchema
>;

/**
 * EARS-23, EARS-28 — one feedback on a partner's step as the staff read it:
 * the step, the text and the instant, never who wrote it.
 */
export const LearningFeedbackAdminSchema = z.strictObject({
  id: z.uuid(),
  stepTitle: z.string(),
  text: z.string(),
  at: z.iso.datetime(),
});
export type LearningFeedbackAdmin = z.infer<typeof LearningFeedbackAdminSchema>;

/** EARS-28 — the lesson's feedback, newest first. */
export const LearningFeedbackListSchema = z.strictObject({
  data: z.array(LearningFeedbackAdminSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type LearningFeedbackList = z.infer<typeof LearningFeedbackListSchema>;

/**
 * 023 EARS-16, EARS-26 — an open mentoring request as staff read it: the
 * account's CURRENT name and email (read live, never copied) and the instant.
 */
export const LearningMentoringRequestAdminSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  requestedAt: z.iso.datetime(),
});
export type LearningMentoringRequestAdmin = z.infer<
  typeof LearningMentoringRequestAdminSchema
>;

/** `GET …/schools/{id}/mentoring-requests` — the open requests of the school, newest first. */
export const LearningMentoringRequestListSchema = z.strictObject({
  data: z.array(LearningMentoringRequestAdminSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type LearningMentoringRequestList = z.infer<
  typeof LearningMentoringRequestListSchema
>;

/** The course composition: modules → lessons (no steps) for the admin outline. */
export const LearningCourseCompositionSchema = LearningCourseAdminSchema.extend(
  {
    modules: z.array(
      LearningModuleAdminSchema.extend({
        lessons: z.array(
          LearningLessonAdminSchema.omit({
            steps: true,
            testOut: true,
            courseSteps: true,
            events: true,
            requirementsAuthority: true,
            requirementsInForce: true,
          }),
        ),
      }),
    ),
  },
);
export type LearningCourseComposition = z.infer<
  typeof LearningCourseCompositionSchema
>;

export const LearningSchoolListSchema = z.strictObject({
  data: z.array(LearningSchoolAdminSchema),
});
export type LearningSchoolList = z.infer<typeof LearningSchoolListSchema>;
export const LearningCourseListSchema = z.strictObject({
  data: z.array(LearningCourseAdminSchema),
});
export type LearningCourseList = z.infer<typeof LearningCourseListSchema>;

/** EARS-9 — a preset as data. */
export const LearningPresetSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  values: LearningSettingValuesSchema,
  version: z.number().int(),
});
export type LearningPreset = z.infer<typeof LearningPresetSchema>;
export const LearningPresetListSchema = z.strictObject({
  data: z.array(LearningPresetSchema),
});
export type LearningPresetList = z.infer<typeof LearningPresetListSchema>;

/** EARS-5 / EARS-29 — the effective rules of a scope; `layerVersion` 0 = no row yet. */
export const LearningScopeRulesSchema = z.strictObject({
  scopeKind: LearningScopeKindSchema,
  scopeId: z.string(),
  layerVersion: z.number().int(),
  /** EARS-30 — the authority a change of this scope takes. */
  authority: LearningRulesAuthoritySchema,
  appliedPreset: z.string().nullable(),
  /** This layer's own values (the overrides set here). */
  values: LearningSettingValuesSchema,
  effective: z.array(LearningResolvedSettingSchema),
});
export type LearningScopeRules = z.infer<typeof LearningScopeRulesSchema>;
