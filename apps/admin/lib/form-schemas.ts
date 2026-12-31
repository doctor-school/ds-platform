import { z } from "zod";
import {
  ConfigureStreamRequestSchema,
  CreateEventExpertRequestSchema,
  CreateEventFieldsSchema,
  CreateExpertRequestSchema,
  CreateOrganisationRequestSchema,
  CreateOrganisationRoleRequestSchema,
  CreateProjectOutputKindRequestSchema,
  CreateProjectRequestSchema,
  PROJECT_DESCRIPTION_MAX,
  PROJECT_RESULT_DESCRIPTION_MAX,
  PROJECT_SOUGHT_EXPERT_MAX,
  PROJECT_STAGE_NOTE_MAX,
  ProjectResultInputSchema,
  type ProjectStage,
  ProjectStageSchema,
  CreateDirectionRequestSchema,
  CreateDirectionSpecialtyRequestSchema,
  type DirectionAdjacencyKind,
  DirectionAdjacencyKindSchema,
  DurationSecSchema,
  EmbedRefSchema,
  EVENT_EXPERT_POSITION_MAX,
  EVENT_EXPERT_ROLE_MAX,
  type EventExpertProgramRole,
  EventExpertProgramRoleSchema,
  LegacyBroadcastCreateBodySchema,
  EXPERT_AFFILIATION_MAX,
  EXPERT_BIO_MAX,
  EXPERT_CREDENTIALS_MAX,
  EXPERT_PROFESSIONAL_ROLE_MAX,
  ORGANISATION_WEBSITE_URL_MAX,
  OrganisationWebsiteUrlSchema,
  OrganisationDescriptionSchema,
  OrganisationRoleIdsSchema,
  POSTER_REF_MAX,
  PosterRefSchema,
  RECORDING_DURATION_SEC_MAX,
  type RecordingKind,
  RecordingKindSchema,
  RecordingExpectedBySchema,
  refineEmbedRefForProvider,
  type TypedStreamProvider,
  TypedStreamProviderSchema,
  CongressDeskRegistrationRequestSchema,
  CreateEventKindRequestSchema,
  MATERIAL_AUTHOR_LINE_MAX,
  MATERIAL_TITLE_MAX,
  MaterialKindSchema,
  type EventAudience,
  EVENT_CITY_MAX_LENGTH,
  type EventAdminDetail,
  type EventParticipationFormat,
  EventParticipationFormatSchema,
  type EventSpecialtyLink,
  MSK_LOCAL_DATETIME,
  EventSpecialtyLinkSchema,
  UpdateEventRequestSchema,
} from "@ds/schemas";
import {
  CurrentPasswordFieldSchema,
  EmailFieldSchema,
} from "@ds/design-system/fields";
import { dateTimeProblem } from "@ds/design-system/date-time-input";

import { cityIsOptional, type EventCityFields } from "@/lib/event-city";
import {
  type StoredEventTime,
  typedInstant,
  typedLength,
  type TypedTime,
} from "@/lib/event-time";

/**
 * Admin-form client validation schemas (#665), DERIVED from the `@ds/schemas` SSOT
 * (ADR-0002) — never a hand-duplicated second copy of the bounds. Each field reuses
 * the exact create-schema field validator (`CreateEventFieldsSchema.shape.*`), so
 * the client and the api can never drift; these schemas are applied ONLY as the RHF
 * resolver (the submitted body still passes the api's Zod DTO — the server stays the
 * authority). The RU rendering of these structured issues is owned by
 * `use-localized-resolver.ts` (EARS-10); the raw schema messages stay English.
 *
 * The create schema is the source for BOTH the create and the edit form: they author
 * the same aggregate (edit only pre-fills), so a single form schema validates both.
 */
const create = CreateEventFieldsSchema.shape;
/** The 014 EARS-24 «архивный эфир» body — the legacy half of the same form. */
const legacyCreate = LegacyBroadcastCreateBodySchema.shape;

/** Why a typed date and time cannot be read: empty, unfinished or not on the calendar. */
function typedTimeProblem(typed: string) {
  return (
    dateTimeProblem(typed) ??
    (MSK_LOCAL_DATETIME.test(typed) ? null : "required")
  );
}

/** The parsed comma list a `specialtiesText` box maps to (the SSOT array validator). */
function parseSpecialties(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The event create/edit form shape. `specialtiesText` is the operator-facing comma
 * box; it is validated by folding the parsed tokens back through the SSOT
 * `specialties` array validator (per-token length + list-count cap) so the rule is
 * the schema's, not a re-typed constant. `venue` is an optional free-text box
 * ("" when empty) that only the PLATFORM variant of the form carries, so its rule
 * is applied in the refinement rather than at the object level; `programPdf` is
 * validated separately (a File, not a JSON field). An event's partners are not a
 * form field: they are links edited on its «Партнёры» tab (#4609).
 *
 * 014 EARS-24 (#1741) adds `legacy` — «Это архивный эфир» — and the recording
 * block it makes mandatory. There is deliberately NO second schema: the owner's
 * decision is one create form with a checkbox, so the checkbox is a FIELD here
 * and the recording rules are conditional rather than a parallel validator. The
 * recording sub-object is nested under `recording` so its issue paths end in the
 * very field names (`embedRef`) the localized
 * resolver already branches on — the RU sentence an operator reads is the same
 * one the attach dialog shows, from the same SSOT refinement.
 */
export function eventFormSchema({
  requireRecording,
  cityOptional = false,
  stored,
}: {
  /**
   * Whether the «Запись» block is part of THIS form — true on create with «Это
   * архивный эфир» checked, false on the edit form of an existing эфир.
   */
  requireRecording: boolean;
  /** An in-person event that never had a city is saved without one (007 EARS-26). */
  cityOptional?: boolean;
  /** The event under edit: a time nobody changed is read as it is stored. */
  stored?: StoredEventTime;
}) {
  // One of the two fields exists at a time, chosen by the audience (#2612): the
  // other is not on the screen, so what was typed there is neither checked nor
  // sent.
  return z.preprocess(
    (values) => {
      const fields = values as Partial<EventFormFields>;
      if (fields.audience === "doctors") {
        return { ...fields, specialtiesText: "" };
      }
      return { ...fields, specialtyLinks: [] };
    },
    z
      .object({
        title: create.title,
        // Validated in the refinement below, not here: «Школа / серия» is REQUIRED
        // for a platform broadcast (`CreateEvent`) and optional for an архивный эфир
        // (`LegacyBroadcastCreateBody` defaults it to ""), because an эфир that
        // predates the platform routinely predates the series taxonomy too. Both
        // rules are the SSOT's own — the branch picks which one applies.
        school: z.string(),
        // The hours as typed; the zone they are read in is the city's in person
        // and МСК otherwise, so the moment itself is checked below.
        startsAt: z.string().superRefine((typed, ctx) => {
          const reason = typedTimeProblem(typed);
          if (reason) ctx.addIssue({ code: "custom", params: { reason } });
        }),
        cityTyped: z.boolean(),
        settlementId: z.string(),
        venueCity: z.string().trim().max(EVENT_CITY_MAX_LENGTH),
        venueTimeZone: z.string(),
        // Only the pair of the format is on the screen (007 EARS-27), so each of
        // the two is checked in the refinement below.
        endsAt: z.string(),
        durationMin: z.unknown(),
        description: create.description,
        // «Место проведения» (#2517) — validated in the refinement below, not
        // here: it is a PLATFORM-only field. The legacy variant of the form does
        // not render it, so a value left over from before the box was checked
        // must not fail a submit on a field the operator can no longer see.
        venue: z.string(),
        // 012 EARS-26/29/30 (#2509) — three required choices the form offers from
        // closed lists: the kind (published kinds), the participation format (only
        // those the chosen kind allows) and the audience. An empty select is the
        // «Обязательное поле.» refusal; the value set itself is the server's rule.
        kindId: z.string().min(1),
        participationFormat: z.string().min(1),
        audience: z.string().min(1),
        // Optional and CREATE-only: the project the new event is linked to, whose
        // default audience prefills `audience` (EARS-30). "" = no project.
        projectId: z.string(),
        specialtiesText: z.string().superRefine((text, ctx) => {
          const result = create.specialties.safeParse(parseSpecialties(text));
          if (result.success) return;
          for (const issue of result.error.issues) {
            // A too_big at the ARRAY level (empty path) is the list-count cap → a `custom`
            // issue the resolver maps to "too many"; a too_big on an element (numeric path)
            // is a per-token length problem → keep the too_big code (mapped to "too long").
            // NB: no baked `message` on either issue — an explicit issue message outranks
            // the localized per-parse error map and would leak English (#200 precedent).
            if (issue.code === "too_big" && issue.path.length === 0) {
              ctx.addIssue({ code: "custom" });
            } else {
              ctx.addIssue({
                code: "too_big",
                origin: "string",
                maximum: 100,
                inclusive: true,
              });
            }
          }
        }),
        // The field itself keeps the rows whole; the SSOT rule is the backstop.
        specialtyLinks: z
          .array(EventSpecialtyLinkSchema)
          .superRefine((links, ctx) => {
            const result = create.specialtyLinks.safeParse(
              links.map(({ specialtyId, isPrimary }) => ({
                specialtyId,
                isPrimary,
              })),
            );
            if (!result.success) ctx.addIssue({ code: "custom" });
          }),
        legacy: z.boolean(),
        // 007 EARS-12 (#2913) — «Скрыть число записавшихся», a plain boolean.
        hideSignUpCount: z.boolean(),
        // 007 EARS-13 (#2911) — «Показывать зрителям число участников», a plain boolean.
        showPresenceCount: z.boolean(),
        // Free-text at the object level; the CONDITIONAL rules below are what make it
        // a real source triple, so an untouched block on a platform event is not an
        // error the operator has to clear before saving.
        recording: z.object({
          kind: RecordingKindSchema,
          provider: TypedStreamProviderSchema,
          embedRef: z.string(),
        }),
      })
      .superRefine((values, ctx) => {
        const school = (
          values.legacy ? legacyCreate.school : create.school
        ).safeParse(values.school);
        if (!school.success) {
          for (const issue of school.error.issues) {
            const { message: _resolved, ...rest } = issue;
            ctx.addIssue({ ...rest, path: ["school"] } as never);
          }
        }

        const legacyCreating = values.legacy && requireRecording;
        const format = values.participationFormat;
        if (!legacyCreating && format && format !== "online") {
          if (values.venueCity === "") {
            if (format === "offline" && !cityOptional) {
              ctx.addIssue({ code: "custom", path: ["venueCity"] });
            } else if (values.venueTimeZone !== "") {
              ctx.addIssue({ code: "custom", path: ["venueCity"] });
            }
          } else if (values.venueTimeZone === "") {
            ctx.addIssue({ code: "custom", path: ["venueTimeZone"] });
          }
        }
        const typed: TypedTime = {
          startsAt: values.startsAt,
          endsAt: values.endsAt,
          participationFormat: values.legacy
            ? ""
            : (format as EventParticipationFormat | ""),
          venueTimeZone: values.venueTimeZone,
        };
        const hasStart = MSK_LOCAL_DATETIME.test(values.startsAt);
        // The clocks of a city can skip an hour, and no moment has that name.
        if (hasStart && !legacyCreating && typedInstant(typed) === null) {
          ctx.addIssue({
            code: "custom",
            path: ["startsAt"],
            params: { reason: "skipped" },
          });
        }
        if (typed.participationFormat === "offline") {
          const length = hasStart ? typedLength(typed, stored) : null;
          const reason =
            typedTimeProblem(values.endsAt) ??
            (typeof length === "string" ? length : null);
          if (reason) {
            ctx.addIssue({
              code: "custom",
              path: ["endsAt"],
              params: { reason },
            });
          }
        } else {
          // An архивный эфир already held in person may be as long as any other
          // in-person event; every other start in МСК takes the create rule.
          const { durationMin } =
            values.legacy && !legacyCreating && format === "offline"
              ? UpdateEventRequestSchema.shape
              : create;
          const length = durationMin.safeParse(values.durationMin);
          if (!length.success) {
            for (const issue of length.error.issues) {
              const { message: _resolved, ...rest } = issue;
              ctx.addIssue({ ...rest, path: ["durationMin"] } as never);
            }
          }
        }

        if (!values.legacy) {
          const venue = create.venue.safeParse(values.venue);
          if (!venue.success) {
            for (const issue of venue.error.issues) {
              const { message: _resolved, ...rest } = issue;
              ctx.addIssue({ ...rest, path: ["venue"] } as never);
            }
          }
        }

        // The recording block is authored WITH the эфир and only then: on the edit
        // form the «Записи» tab owns recordings, the block is not rendered, and a
        // requirement here would make an existing архивный эфир unsavable.
        if (!values.legacy || !requireRecording) return;
        const result = RecordingSourceRefSchema.safeParse(values.recording);
        if (result.success) return;
        for (const issue of result.error.issues) {
          // Re-pathed under `recording`, and stripped of its already-resolved
          // `message`: an explicit message outranks the localized per-parse error
          // map and would leak English into the form (#200 precedent). Everything
          // else — the `custom` provider tag `params.shape` included — is carried
          // through unchanged, which is what keeps this a fold of the SSOT rule
          // rather than a second copy of it.
          const { message: _resolved, path, ...rest } = issue;
          ctx.addIssue({
            ...rest,
            path: ["recording", ...(path ?? [])],
          } as never);
        }
      }),
  );
}

/** The CREATE form's schema — the recording block is part of it. */
export const EventFormSchema = eventFormSchema({ requireRecording: true });

/**
 * The EDIT form's schema for the event it shows — recordings live in the «Записи»
 * tab by then, and an in-person event that never had a city needs none.
 */
export function eventEditFormSchema(
  detail: StoredEventTime & Pick<EventAdminDetail, "venueCity">,
) {
  return eventFormSchema({
    requireRecording: false,
    cityOptional: cityIsOptional(detail),
    stored: detail,
  });
}

export interface EventRecordingFields {
  kind: RecordingKind;
  provider: TypedStreamProvider;
  embedRef: string;
}

export interface EventFormFields extends EventCityFields {
  title: string;
  school: string;
  /** `YYYY-MM-DDTHH:mm` by the clock of the city in person, МСК otherwise. */
  startsAt: string;
  /** The end by the same clock, typed in person (007 EARS-27). */
  endsAt: string;
  /** The length in minutes, typed for every other event; the end follows it. */
  durationMin: number;
  description: string;
  /** «Место проведения» (#2517) — "" when unset. */
  venue: string;
  /** «Для кого» of an event for `experts`: text labels, comma-separated. */
  specialtiesText: string;
  /** «Специальности» of an event for `doctors`, in the editor's order (#2612). */
  specialtyLinks: EventSpecialtyLink[];
  /** 014 EARS-24 — «Это архивный эфир» (server-assigned `legacy` origin). */
  legacy: boolean;
  recording: EventRecordingFields;
  /** 012 EARS-26 — the event kind id ("" until chosen). */
  kindId: string;
  /** 020 EARS-1 / 012 EARS-26 — one of the kind's allowed formats ("" until chosen). */
  participationFormat: EventParticipationFormat | "";
  /** 012 EARS-29 — the storefront selector ("" until chosen or prefilled). */
  audience: EventAudience | "";
  /** 012 EARS-30 — create only: the linked project ("" = none). */
  projectId: string;
  /** 007 EARS-12 (#2913, #3479) — «Скрыть число записавшихся» (on / ticked by default). */
  hideSignUpCount: boolean;
  /** 007 EARS-13 (#2911) — «Показывать зрителям число участников» (default off). */
  showPresenceCount: boolean;
}

/** The stream-config form validator — the SSOT request schema verbatim (EARS-3). */
export const StreamConfigFormSchema = ConfigureStreamRequestSchema;

/**
 * The admin login form (007 EARS-8 surface, #665 rework — the Stage-B finding:
 * native browser bubbles instead of DS RU errors). Composed from the semantic
 * field-schema fragments the design-system field primitives own (#197 — the same
 * fragments the portal auth forms use): the email box is the `z.email()` SSOT
 * shape, the password box the permissive login guard (min 8 / ≤256, NO complexity
 * — never lock out a legacy credential client-side; #147). Applied ONLY as the RHF
 * resolver; the submitted body stays the loose `LoginRequestSchema` contract and
 * Zitadel remains the credential authority.
 */
export const LoginFormSchema = z.object({
  email: EmailFieldSchema,
  password: CurrentPasswordFieldSchema,
});

export interface LoginFormFields {
  email: string;
  password: string;
}

export interface StreamConfigFields {
  provider: (typeof ConfigureStreamRequestSchema)["_output"]["provider"];
  embedRef: string;
}

export { parseSpecialties };

/**
 * The 012 project create/edit form (#1283). DERIVED from the `@ds/schemas` SSOT
 * exactly as the event form is: each field reuses the create-schema validator, so
 * the bound the operator sees before submit is the bound the API enforces.
 *
 * Slug is intentionally absent: every mutation derives it server-side and the
 * admin only exposes the resulting public link after save.
 *
 * `description` is optional here exactly as it is in the contract (030 EARS-1:
 * «nullable only on a draft»): an empty box is saved as `null`, and the publish
 * rule (030 EARS-6) — or an edit of a published project — is what refuses a
 * missing description, field-addressed back onto this box.
 */
const projectCreate = CreateProjectRequestSchema.shape;

export const ProjectFormSchema = z
  .object({
    title: projectCreate.title,
    // Bounded, never required: empty ⇒ no description (`null` on the wire).
    description: z.string().trim().max(PROJECT_DESCRIPTION_MAX),
    // 012 EARS-30 (#2509) — required; "" (nothing chosen yet) is the
    // «Обязательное поле.» refusal rather than an unknown-value one.
    defaultAudience: z.string().min(1),
    // 030 EARS-1 — «Проект идёт» / «Скоро» / «Завершён».
    stage: ProjectStageSchema,
    // Bounded here; required only for «Скоро» (the refinement below), and the
    // form sends nothing for another stage, which the server stores empty.
    stageNote: z.string().trim().max(PROJECT_STAGE_NOTE_MAX),
    // 030 EARS-21 — «Кого ищет проект»: optional, bounded; empty ⇒ none (`null`).
    soughtExpert: z.string().trim().max(PROJECT_SOUGHT_EXPERT_MAX),
    // 030 EARS-22 — «Показывать на главной».
    showOnHome: z.boolean(),
  })
  .superRefine((value, ctx) => {
    // No `message`: an explicit issue message outranks the resolver's error
    // map, so the operator would read the SSOT English text instead of the
    // RU catalog's `stageNote` (the event form's `school` / `venue` precedent).
    if (value.stage === "soon" && value.stageNote.length === 0) {
      ctx.addIssue({ code: "custom", path: ["stageNote"] });
    }
  });

export interface ProjectFormFields {
  title: string;
  description: string;
  defaultAudience: EventAudience | "";
  stage: ProjectStage;
  stageNote: string;
  soughtExpert: string;
  showOnHome: boolean;
}

/**
 * One row of the «Результаты» editor (030 EARS-2), DERIVED from the SSOT result
 * input: the same bounds and the same absolute-https link shape. The kind box
 * is a select, so «nothing chosen» is its own refusal; whether the link sits on
 * the doctor-storefront origin is the server's answer (it holds the origin).
 */
const resultInput = ProjectResultInputSchema.shape;

export const ProjectResultRowFormSchema = z.object({
  outputKindId: z.string().min(1),
  title: resultInput.title,
  description: z.string().trim().max(PROJECT_RESULT_DESCRIPTION_MAX),
  // The SSOT link rule, folded in with each issue stripped of its resolved
  // `message`: the schema's English refine text would otherwise outrank the
  // localized per-parse error map (#200 precedent).
  storefrontUrl: z.string().superRefine((value, ctx) => {
    const result = resultInput.storefrontUrl.safeParse(value);
    if (result.success) return;
    for (const issue of result.error.issues) {
      const { message: _resolved, path: _path, ...rest } = issue;
      ctx.addIssue(rest as never);
    }
  }),
});

export interface ProjectResultRowFormFields {
  outputKindId: string;
  title: string;
  description: string;
  storefrontUrl: string;
}

/**
 * The 012 event-kind create/edit form (EARS-25, #2509) — the Directions twin
 * plus the allowed participation formats: a non-empty set chosen from the closed
 * format list. Slug is absent (server-derived), and so is any storefront field —
 * the storefront is the event's audience alone (LD-12).
 */
export const EventKindFormSchema = z.object({
  title: CreateEventKindRequestSchema.shape.title,
  allowedFormats: z.array(EventParticipationFormatSchema).min(1),
});

export interface EventKindFormFields {
  title: string;
  allowedFormats: EventParticipationFormat[];
}

/**
 * The 012 Expert form (EARS-19/20). Required family/given names reuse the SSOT
 * validators; patronymic is optional, User is a closed Combobox UUID (or empty),
 * and slug is absent because every mutation derives it server-side.
 *
 * Where it deliberately differs from `ProjectFormSchema`: professional role,
 * credentials, affiliation and bio are OPTIONAL in the form. The API accepts a
 * draft expert with only structured names (`CreateExpertRequestSchema` — every
 * other field is `.nullish()`), and an expert record is routinely started from a
 * business card and completed later. Forcing them at authoring time would make
 * the form refuse a state the platform itself considers legal. Publication, and
 * a save of a published expert, need at least one of professional role and
 * credentials (012 EARS-5): the form says so above these boxes, and the server's
 * `PUBLISH_REQUIREMENTS_NOT_MET` is marked at its field.
 */
const expertCreate = CreateExpertRequestSchema.shape;

/** Empty box ⇒ the field is cleared/omitted; a non-empty one is bounded by the SSOT max. */
function optionalBoundedText(max: number) {
  return z.string().trim().max(max);
}

export const ExpertFormSchema = z.object({
  familyName: expertCreate.familyName,
  givenName: expertCreate.givenName,
  patronymic: z.string().trim().max(80),
  userId: z.union([z.literal(""), z.uuid()]),
  professionalRole: optionalBoundedText(EXPERT_PROFESSIONAL_ROLE_MAX),
  credentials: optionalBoundedText(EXPERT_CREDENTIALS_MAX),
  affiliation: optionalBoundedText(EXPERT_AFFILIATION_MAX),
  bio: optionalBoundedText(EXPERT_BIO_MAX),
});

export interface ExpertFormFields {
  familyName: string;
  givenName: string;
  patronymic: string;
  userId: string;
  professionalRole: string;
  credentials: string;
  affiliation: string;
  bio: string;
}

/**
 * The 012 direction create/edit form (#1285, EARS-3) — the thinnest of the four
 * taxonomy forms, and deliberately so: a curated direction IS a title plus the
 * permanent address it will be reachable at (012-requirements EARS-3; §2.2
 * matrix). There is no description, no media and no second descriptive column,
 * so the form has exactly two boxes and adding a third would be inventing an
 * entity shape the API refuses (`CreateDirectionRequestSchema` is `.strict()`).
 *
 * `title` reuses the SSOT create-schema validator verbatim (trim + 1…120), and
 * it is the ONLY box: «адрес страницы» is derived from the title by the server
 * and frozen on first publish (017-design §9.3), so there is no slug field to
 * validate here — `CreateDirectionRequestSchema` is `.strict()` and would refuse
 * one outright.
 */
const directionCreate = CreateDirectionRequestSchema.shape;

export const DirectionFormSchema = z.object({
  title: directionCreate.title,
});

export interface DirectionFormFields {
  title: string;
}

/**
 * The organisation create/edit form (012 #1286 partner, 032 EARS-1/EARS-2 #3492). Same derivation rule as the
 * sibling taxonomy forms: `title` reuses the SSOT create-schema validator
 * verbatim, and the website box folds the SSOT `OrganisationWebsiteUrlSchema` back in
 * rather than re-typing the https rule — that regex is the exact twin of the DB
 * CHECK `partners_website_url_https`, so the sentence the operator reads before
 * submit is the rule the column enforces.
 *
 * An organisation is a descriptive card: a required display title, an optional site
 * link, an optional logo and description, a role set and two public display rules. `websiteUrl` is therefore OPTIONAL in the form (the
 * API takes a draft partner carrying nothing but a title) and a non-empty value
 * is the only thing checked — an empty box means «сайта нет», not «invalid».
 */
const organisationCreate = CreateOrganisationRequestSchema.shape;

export const OrganisationFormSchema = z.object({
  title: organisationCreate.title,
  websiteUrl: z.string().superRefine((value, ctx) => {
    if (value.trim().length === 0) return; // empty ⇒ the partner has no site
    const result = OrganisationWebsiteUrlSchema.safeParse(value.trim());
    if (result.success) return;
    for (const issue of result.error.issues) {
      // Keep the DISTINCTION the SSOT makes: over the length cap is its own
      // sentence, everything else is the "absolute https:// address" rule. No
      // baked message — an explicit one would outrank the localized error map.
      ctx.addIssue(
        issue.code === "too_big"
          ? {
              code: "too_big",
              origin: "string",
              maximum: ORGANISATION_WEBSITE_URL_MAX,
              inclusive: true,
            }
          : { code: "invalid_format", format: "regex" },
      );
    }
  }),
  // 032 EARS-1 — the SSOT description bound (trimmed 0–1000); empty ⇒ none.
  description: OrganisationDescriptionSchema,
  // 032 EARS-2 — the role set; zero roles is a legal draft (EARS-6 gates publish).
  roleIds: OrganisationRoleIdsSchema,
  publicNameVisible: z.boolean(),
  publicLogoVisible: z.boolean(),
  catalogueHidden: z.boolean(),
});

export interface OrganisationFormFields {
  title: string;
  websiteUrl: string;
  description: string;
  roleIds: string[];
  publicNameVisible: boolean;
  publicLogoVisible: boolean;
  catalogueHidden: boolean;
}

/**
 * The 032 organisation-role add / rename form (EARS-3): the title reuses the SSOT
 * create-schema validator verbatim (trimmed 1–80). Uniqueness among active roles
 * is the server's answer (400 VALIDATION_FAILED on `title`), shown on the field.
 */
export const OrganisationRoleFormSchema = z.object({
  title: CreateOrganisationRoleRequestSchema.shape.title,
});

export interface OrganisationRoleFormFields {
  title: string;
}

/** The 030 EARS-3 output-kind add / rename form: the title, trimmed 1–60 by the SSOT. */
export const ProjectOutputKindFormSchema = z.object({
  title: CreateProjectOutputKindRequestSchema.shape.title,
});

export interface ProjectOutputKindFormFields {
  title: string;
}

/**
 * The 014 recordings source form (#1339 — attach and edit share one shape, exactly
 * as the event create/edit forms do: both author the same source triple).
 *
 * DERIVED from the `@ds/schemas` SSOT: the provider enum, the embed-reference
 * bounds and the per-provider reference shape all come from the SAME validators
 * feature 006's stream config runs (`refineEmbedRefForProvider`), so «is this a
 * valid rutube id» keeps one answer across the live room and the recording.
 *
 * The two optional fields are TEXT boxes here, not `number | null` — an operator
 * types into a box, and an empty box means «none». So emptiness is legal at the
 * form layer and only a NON-empty value is folded back through the SSOT
 * validator; the panel converts «» to the `null`/absent the API expects.
 */
const recordingSourceRef = z.object({
  provider: TypedStreamProviderSchema,
  embedRef: EmbedRefSchema,
});

/**
 * The source REFERENCE alone — provider + embed reference, with the SSOT
 * per-provider shape refinement. It is what the create-event form's «Запись»
 * block asks for (014 EARS-24): the owner refused a poster typed as a storage
 * key and a hand-typed duration on Stage B (2026-09-03), and both arrive as a
 * file upload / a metadata read in #1611 (EARS-20). Sharing the base object
 * keeps «is this a valid rutube id» a single answer across all three surfaces.
 */
export const RecordingSourceRefSchema = recordingSourceRef.superRefine(
  (values, ctx) => {
    refineEmbedRefForProvider(ctx, values.provider, values.embedRef);
  },
);

export const RecordingSourceFormSchema = recordingSourceRef
  .extend({
    posterRef: z.string(),
    durationSecText: z.string(),
  })
  .superRefine((values, ctx) => {
    refineEmbedRefForProvider(ctx, values.provider, values.embedRef);

    const poster = values.posterRef.trim();
    if (poster.length > 0 && !PosterRefSchema.safeParse(poster).success) {
      ctx.addIssue({
        code: "too_big",
        origin: "string",
        maximum: POSTER_REF_MAX,
        inclusive: true,
        path: ["posterRef"],
      });
    }

    const duration = values.durationSecText.trim();
    if (duration.length === 0) return;
    const parsed = DurationSecSchema.safeParse(duration);
    if (parsed.success) return;
    // Preserve the DISTINCTION the SSOT makes: over the 24h cap is its own
    // actionable sentence, everything else ("", "abc", 0, -1) is the same
    // "positive whole number of seconds" guidance.
    ctx.addIssue(
      parsed.error.issues.some((issue) => issue.code === "too_big")
        ? {
            code: "too_big",
            origin: "number",
            maximum: RECORDING_DURATION_SEC_MAX,
            inclusive: true,
            path: ["durationSecText"],
          }
        : { code: "custom", path: ["durationSecText"] },
    );
  });

export interface RecordingSourceFields {
  provider: TypedStreamProvider;
  embedRef: string;
  posterRef: string;
  durationSecText: string;
}

/**
 * 014 EARS-1 (#1339) — the event-level readiness date box.
 *
 * An empty box is legal and means «no promise» (the panel sends `null` to clear
 * it); anything else must be the SAME calendar-checked day the API enforces, so
 * the SSOT schema is folded in rather than re-typed. The date control keeps a
 * typed-in value the browser could not parse in its own buffer and hands the
 * form an empty string, so this guard is not the only thing standing between the
 * operator and a bad date — but a pasted `2026-13-45` is caught here, in RU, on
 * blur, instead of coming back as the server's generic "проверьте поля".
 */
export const RecordingExpectedByFormSchema = z.object({
  // One refinement rather than `z.union([z.literal(""), …])`: a union reports one
  // issue PER member, and the box has exactly one sentence to say — two issues
  // carrying the same message is noise the form layer would have to de-duplicate.
  expectedBy: z
    .string()
    .refine(
      (value) =>
        value === "" || RecordingExpectedBySchema.safeParse(value).success,
    ),
});

export interface RecordingExpectedByFields {
  expectedBy: string;
}

/**
 * 012 EARS-7 (#1289) — the event↔expert link form. Create and edit share one
 * shape: both author the same values (which expert, which programme role, the
 * optional caption, which slot), and the edit simply cannot move the expert
 * (re-pointing a link at another expert would rewrite a row the audit ledger
 * already attributes — that is a retire plus a new link, 012-design §5.1), so the
 * edit renders the expert as a fact rather than a second schema.
 *
 * DERIVED from the `@ds/schemas` SSOT rather than re-typed: the closed programme
 * role set (EARS-31), the caption's 80-character bound and the 0–32767 slot range
 * come from the same validators the API enforces, so a refusal reads the same in
 * the browser and on the wire. The programme role box starts EMPTY on create so
 * the operator chooses — `""` is outside the closed set and is refused. The
 * caption stays a string in the form (blank = no caption); the submit maps blank
 * to `null`, the SSOT's own «no caption».
 *
 * `position` is a TEXT box here, not a `number`. An operator types into a box,
 * and `<input type="number">` hands React an empty string for «12abc» — folding
 * the SSOT number check over the typed text is what lets «» and «abc» and «-1»
 * all resolve to the ONE actionable sentence («whole number 0…32767») while an
 * over-cap value keeps its own.
 */
export const EventExpertFormSchema = z.object({
  expertId: z.uuid(),
  programRole: EventExpertProgramRoleSchema,
  role: z.string().trim().max(EVENT_EXPERT_ROLE_MAX),
  // Refined on the FIELD, not the object: an object-level refinement is skipped
  // once another field fails its type (an empty closed-set select does), and
  // the operator would meet the slot sentence only after fixing the role.
  positionText: z.string().superRefine((value, ctx) => {
    const text = value.trim();
    // Parsed by hand rather than with `Number()`: `Number(" ")` is 0 and
    // `Number("1e3")` is 1000, so a blank box and an exponent would both slip
    // past as a legal slot the operator never typed.
    const parsed = CreateEventExpertRequestSchema.shape.position.safeParse(
      /^\d+$/.test(text) ? Number(text) : Number.NaN,
    );
    if (parsed.success) return;
    ctx.addIssue(
      parsed.error.issues.some((issue) => issue.code === "too_big")
        ? {
            code: "too_big",
            origin: "number",
            maximum: EVENT_EXPERT_POSITION_MAX,
            inclusive: true,
          }
        : { code: "custom" },
    );
  }),
});

export interface EventExpertFormFields {
  expertId: string;
  /** `""` until the operator picks one — refused by the closed set. */
  programRole: EventExpertProgramRole | "";
  role: string;
  positionText: string;
}

/**
 * #1483 — the direction↔specialty link form (ADR-0016 §5). The link carries no
 * attribute of its own: it IS the pair of endpoints, so the form has exactly two
 * boxes and there is no edit counterpart anywhere in the admin (the API exposes no
 * PATCH — re-pointing a link is retiring one and authoring another).
 *
 * Both ids reuse the SSOT create-schema validators verbatim rather than a re-typed
 * `z.uuid()`, so «what counts as a direction id» keeps one answer on both sides of
 * the wire.
 */
const directionSpecialtyCreate = CreateDirectionSpecialtyRequestSchema.shape;

export const DirectionSpecialtyFormSchema = z.object({
  directionId: directionSpecialtyCreate.directionId,
  specialtyMinzdravId: directionSpecialtyCreate.specialtyMinzdravId,
});

export interface DirectionSpecialtyFormFields {
  directionId: string;
  specialtyMinzdravId: string;
}

/**
 * #1483 — the direction adjacency form (ADR-0016 §5; 017-design §5, EARS-18).
 * Unlike the specialty link, an adjacency edge DOES carry an attribute of its own
 * — `kind` — so this form serves both create and edit, with one deliberate
 * asymmetry the API mirrors: the two ENDPOINTS are the edge's identity and are
 * therefore not patchable, so the edit renders them read-only rather than
 * validating a move the server would refuse.
 *
 * `weight` is NOT a field. It is a tuning parameter of the targeting resolution
 * with a server default, and 017-design §9.3 rules that a number no operator can
 * reason about does not earn a box — the API defaults it, so the form neither
 * collects nor sends it.
 *
 * The self-edge rule is NOT re-implemented here — it is asserted by the SSOT
 * `CreateDirectionAdjacencyRequestSchema` refinement, folded in below, so the
 * browser and the API refuse the same thing for the same reason.
 */
export const DirectionAdjacencyFormSchema = z
  .object({
    directionId: z.uuid(),
    adjacentDirectionId: z.uuid(),
    // The SSOT enum verbatim: «вид связи» is a closed vocabulary (017-design
    // §9.3), so the form validates membership, not a string shape.
    kind: DirectionAdjacencyKindSchema,
  })
  .superRefine((values, ctx) => {
    if (
      values.directionId &&
      values.directionId === values.adjacentDirectionId
    ) {
      ctx.addIssue({ code: "custom", path: ["adjacentDirectionId"] });
    }
  });

export interface DirectionAdjacencyFormFields {
  directionId: string;
  adjacentDirectionId: string;
  /**
   * `""` is «ещё не выбрано» — a state the SCHEMA refuses, which is exactly the
   * point: a closed vocabulary has no neutral member to pre-select, so an
   * unpicked kind must fail validation with a sentence rather than be silently
   * defaulted to whichever option happened to be listed first.
   */
  kind: DirectionAdjacencyKind | "";
}

/**
 * 044 EARS-35 — the desk entry form. It IS the SSOT desk request
 * (`CongressDeskRegistrationRequestSchema`, which is itself the public intake
 * request with the paper consent in place of the screen consent), so the browser
 * refuses exactly what the API refuses. The one adaptation is the box, not the
 * rule: an empty «Отчество» box is «no patronymic» (EARS-3 — the one optional
 * answer), which the request expresses as an ABSENT key, not an empty string.
 */
export const DeskRegistrationFormSchema = z.preprocess((value) => {
  if (typeof value !== "object" || value === null) return value;
  const { patronymic, ...rest } = value as Record<string, unknown>;
  return typeof patronymic === "string" && patronymic.trim() === ""
    ? rest
    : value;
}, CongressDeskRegistrationRequestSchema);

export interface DeskRegistrationFormFields {
  surname: string;
  firstName: string;
  patronymic: string;
  email: string;
  specialtyId: string;
  workplace: string;
  city: string;
  region: string;
  contactPhone: string;
  paperConsent: boolean;
}

/**
 * The material full-page form (048 EARS-1, EARS-19; `material-form` of
 * 048-design §Admin). The bounds are the SSOT's (`MATERIAL_TITLE_MAX`,
 * `MATERIAL_AUTHOR_LINE_MAX`); the kind-dependent author is the SSOT rule
 * `materialAuthorIssues` read from the form's side — a column needs its expert,
 * a news item's expert box is not on the form at all. An empty select is `""`.
 * The body is not an RHF field: the editor owns its document, and the server is
 * the authority on the EARS-2 allowlist (its refusal lands at «Текст»).
 */
export const MaterialFormSchema = z
  .object({
    kind: MaterialKindSchema,
    title: z.string().trim().min(1).max(MATERIAL_TITLE_MAX),
    authorLine: z.string().trim().max(MATERIAL_AUTHOR_LINE_MAX),
    expertId: z.string(),
    partnerOrganisationId: z.string(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "column" && !value.expertId) {
      ctx.addIssue({ code: "custom", path: ["expertId"] });
    }
  });
export type MaterialFormFields = z.infer<typeof MaterialFormSchema>;
