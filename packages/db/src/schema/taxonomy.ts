import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { eventAudience, eventParticipationFormat } from "./event-vocabulary.js";
// Lazy `references(() => events.id)` only — events.ts imports this file back
// for `events.kind_id → event_kinds.id`.
import { events } from "./events.js";
import { files } from "./files.js";
import { medOrganisations } from "./med-organisations.js";
import { specialtiesMinzdrav } from "./specialties.js";
import { users } from "./users.js";

// 012 — Content taxonomy: the retained entity write model (012-design §2, §2.1;
// ADR-0003 §4 retained-row lifecycle). EARS-1 (#1283) lands the FIRST entity of
// the four — `projects`. `experts` / `directions` / `organisations` (012 `partners`) are their own W1
// verticals (#1284–#1286) and land in this same file as siblings; the two enums
// and the shared constraint vocabulary below are authored once here.
//
// Every taxonomy value column is ORDINARY editorial text (012-design §1): no
// digest column, no external key reference, no shadow copy. Media binaries live
// in object storage — the row links to a `files` row (`cover_file_id`), never
// bytes and never a client-supplied URL.

/**
 * The shared three-state entity lifecycle of every taxonomy top-level row
 * (012-design §2.1, §3). `retired ⇔ deleted_at IS NOT NULL` is a DB CHECK, not
 * a convention: nothing in 012 is ever physically deleted, so "gone" is always
 * a retained row filtered out of default reads.
 */
export const taxonomyStatus = pgEnum("taxonomy_status", [
  "draft",
  "published",
  "retired",
]);

/**
 * The former closed 012 project-kind set. Since 030 EARS-17 (migration 0055) it
 * types only the read-only `projects.legacy_kind` hint the admin form shows;
 * no write path sets it and no public read carries it.
 */
export const projectKind = pgEnum("project_kind", [
  "school",
  "media",
  "program",
]);

/**
 * The closed `project_experts.role` set (012-design §2.1). `curator` is the
 * single accountable owner a published project must have; `member` is every
 * other listed expert. The distinction is a DB enum rather than a boolean
 * because the partial unique index below is written against the VALUE — a
 * boolean would leave "which role is the accountable one" implicit in code.
 */
export const projectExpertRole = pgEnum("project_expert_role", [
  "curator",
  "member",
]);

/**
 * The closed `event_experts.program_role` set (012-design §2.1, 012 EARS-31).
 * A DB enum, like `project_expert_role`, so a writer outside the API contract
 * still cannot store a third value; the free caption stays in `role`.
 */
export const eventExpertProgramRole = pgEnum("event_expert_program_role", [
  "speaker",
  "moderator",
]);

/**
 * The authored slug grammar (012-design §2.1): lowercase ASCII words joined by
 * single hyphens. Shared by every taxonomy table's slug CHECK and mirrored by
 * `SlugSchema` in `@ds/schemas` — the DB owns the column constraint, the Zod
 * schema owns the wire contract, and the API's canonical slugifier produces
 * values inside both.
 */
export const SLUG_PATTERN = "^[a-z0-9]+(-[a-z0-9]+)*$";

/**
 * Canonical UUID text, forbidden as a slug so `/:idOrSlug` stays unambiguous
 * (012-design §2.1): a request token that parses as a canonical UUID resolves
 * only by `id`, every other token only by `slug`. Without this CHECK an
 * operator could author the slug of another row's id.
 */
export const UUID_TEXT_PATTERN =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
export const TAXONOMY_SLUG_MAX = 80;

export const PROJECT_TITLE_MAX = 160;
export const PROJECT_DESCRIPTION_MAX = 2000;
export const PROJECT_STAGE_NOTE_MAX = 80;
/** 030 EARS-21 — mirrors `PROJECT_SOUGHT_EXPERT_*` of the `@ds/schemas` contract. */
export const PROJECT_SOUGHT_EXPERT_MIN = 1;
export const PROJECT_SOUGHT_EXPERT_MAX = 120;

/** 030 EARS-1 — the closed project stage set the badge vocabulary depends on. */
export const projectStage = pgEnum("project_stage", [
  "running",
  "soon",
  "completed",
]);

/**
 * `projects` — a first-class retained editorial record (012 EARS-1). A project
 * is never an event string or a second copy: one row feeds the admin list, the
 * admin detail and (from #1294) the public projection.
 *
 * `description` is nullable because a `draft` may be incomplete; publication
 * (#1287) requires it, and a later PATCH that would null it on a `published`
 * row is refused with 409 `PUBLISH_REQUIREMENTS_NOT_MET`. `first_published_at`
 * is set once by the first publish transaction and pinned by the
 * `projects_first_published_at_set_once` trigger (migration) — clearing or
 * changing it is refused at the DB level, so the public URL identity a doctor
 * bookmarked can never silently move.
 */
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The permanent public identity. Editable only while `first_published_at IS NULL`. */
    slug: text("slug").notNull(),
    /**
     * 030 EARS-17 — the former 012 kind, kept only as a read-only admin hint
     * («Прежний тип (012)»). Null on every project created after 0055.
     */
    legacyKind: projectKind("legacy_kind"),
    title: text("title").notNull(),
    /** Publish-required; null only on an incomplete draft. */
    description: text("description"),
    /** The cover file, a normalized WebP; never a client value. */
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "restrict",
    }),
    /** 030 EARS-1 — «Проект идёт» / «Скоро» / «Завершён»; the service defaults a new project to `soon`. */
    stage: projectStage("stage").notNull(),
    /** 030 EARS-1 — «Что происходит сейчас», present iff `stage = soon` (CHECK below). */
    stageNote: text("stage_note"),
    /**
     * 030 EARS-21 — «Кого ищет проект», the administrator's optional free text
     * the expert card completes as «Проект ищет <text>.». Null = no sentence.
     */
    soughtExpert: text("sought_expert"),
    /**
     * 030 EARS-22 — «Показывать на главной»: the Academy home block reads only
     * marked public projects (`?onHome=true`). A display preference of the home
     * only — never part of the public predicate nor of a public item.
     */
    showOnHome: boolean("show_on_home").notNull().default(true),
    /** 030 EARS-5 — dense display order over non-retired rows; a new project goes last. */
    displayPosition: integer("display_position"),
    /**
     * 012 LD-12 / EARS-30 (#2509) — the audience that prefills a new event
     * linked to this project. A prefill only: changing it never rewrites the
     * audience of an existing event.
     */
    defaultAudience: eventAudience("default_audience").notNull(),
    /** Set once by the first publish transaction; trigger-pinned thereafter. */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    status: taxonomyStatus("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Per-table slug uniqueness spans EVERY retained row (012-design §2.1): a
    // retired project keeps holding its slug, so the URL cannot later resolve
    // to a different project. Deliberately NOT a partial index.
    uniqueIndex("projects_slug_key").on(t.slug),
    index("projects_cover_file_id_idx").on(t.coverFileId),
    check(
      "projects_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "projects_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "projects_slug_not_uuid",
      sql`${t.slug} !~ ${sql.raw(`'${UUID_TEXT_PATTERN}'`)}`,
    ),
    check(
      "projects_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "projects_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(PROJECT_TITLE_MAX))}`,
    ),
    check(
      "projects_description_bounds",
      sql`${t.description} IS NULL OR char_length(${t.description}) BETWEEN 1 AND ${sql.raw(String(PROJECT_DESCRIPTION_MAX))}`,
    ),
    check("projects_version_positive", sql`${t.version} >= 1`),
    // 030 EARS-1: the stage note exists exactly while the stage is `soon`.
    check(
      "projects_stage_note_iff_soon",
      sql`(${t.stage} = 'soon') = (${t.stageNote} IS NOT NULL)`,
    ),
    check(
      "projects_stage_note_bounds",
      sql`${t.stageNote} IS NULL OR char_length(${t.stageNote}) BETWEEN 1 AND ${sql.raw(String(PROJECT_STAGE_NOTE_MAX))}`,
    ),
    // 030 EARS-21: the contract trims and turns an empty value into null.
    check(
      "projects_sought_expert_bounds",
      sql`${t.soughtExpert} IS NULL OR char_length(${t.soughtExpert}) BETWEEN ${sql.raw(String(PROJECT_SOUGHT_EXPERT_MIN))} AND ${sql.raw(String(PROJECT_SOUGHT_EXPERT_MAX))}`,
    ),
    // A published row always carries its publication instant; a draft never
    // does until its first publish (012-design §2.1).
    check(
      "projects_published_has_first_published_at",
      sql`${t.status} <> 'published' OR ${t.firstPublishedAt} IS NOT NULL`,
    ),
  ],
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

export const EXPERT_PERSON_NAME_MAX = 80;
export const EXPERT_PROFESSIONAL_ROLE_MAX = 160;
export const EXPERT_CREDENTIALS_MAX = 500;
export const EXPERT_AFFILIATION_MAX = 240;
export const EXPERT_BIO_MAX = 4000;

/**
 * `experts` — the standalone editorial expert record (012 EARS-2, #1284).
 *
 * An expert is NOT a platform user and NOT a second copy of an event speaker
 * string: one retained row feeds the admin list, the admin detail, the later
 * public projection (#1294) and the merged event-speaker projection (#1290).
 * There is no required `users` link and no parallel expert type.
 *
 * Every descriptive column is ordinary editorial text (012-design §1): the
 * name, professional role, credentials, affiliation and bio are the same public
 * regalia the person already publishes on conference sites. 012 adds no
 * encryption, no key management and no compliance workflow of its own.
 *
 * The person/descriptive columns are NULLABLE — not because a draft may be sloppy, but
 * because §2.4's editorial removal (`RemoveExpertContent`, #1306) NULLs them
 * while keeping the row, its id and its slug forever. `content_removed_at`
 * exists here from day one so that lifecycle is expressible in schema terms;
 * this slice ships NO removal route. `experts_content_removed_shape` pins the
 * exact removed shape, and `experts_structured_name_present_unless_removed`
 * keeps family/given names mandatory for every row that has not been removed.
 */
export const experts = pgTable(
  "experts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The permanent public identity. Editable only while `first_published_at IS NULL`. */
    slug: text("slug").notNull(),
    /** Structured person identity. Family/given are null only after editorial removal. */
    familyName: text("family_name"),
    givenName: text("given_name"),
    patronymic: text("patronymic"),
    /** Optional one-to-one convergence with the retained platform User. */
    userId: uuid("user_id"),
    /** The photo file, a normalized WebP; never a client value. */
    photoFileId: uuid("photo_file_id").references(() => files.id, {
      onDelete: "restrict",
    }),
    /**
     * A published expert has at least one of professional role and credentials
     * (012 EARS-5); affiliation and bio are optional. All four are null on a
     * removed row.
     */
    professionalRole: text("professional_role"),
    credentials: text("credentials"),
    affiliation: text("affiliation"),
    bio: text("bio"),
    /** Set once by the first publish transaction; trigger-pinned thereafter. */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    status: taxonomyStatus("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** §2.4 editorial removal instant. Written only by #1306; NULL everywhere here. */
    contentRemovedAt: timestamp("content_removed_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans EVERY retained row, removed ones included (012-design §2.1, §2.4):
    // a removed expert keeps holding its slug, so the URL a doctor bookmarked
    // can never later resolve to a different person.
    uniqueIndex("experts_slug_key").on(t.slug),
    uniqueIndex("experts_user_id_key").on(t.userId),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
      name: "experts_user_id_users_id_fk",
    }).onDelete("restrict"),
    index("experts_photo_file_id_idx").on(t.photoFileId),
    check(
      "experts_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "experts_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "experts_slug_not_uuid",
      sql`${t.slug} !~ ${sql.raw(`'${UUID_TEXT_PATTERN}'`)}`,
    ),
    check(
      "experts_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "experts_family_name_bounds",
      sql`${t.familyName} IS NULL OR char_length(${t.familyName}) BETWEEN 1 AND ${sql.raw(String(EXPERT_PERSON_NAME_MAX))}`,
    ),
    check(
      "experts_given_name_bounds",
      sql`${t.givenName} IS NULL OR char_length(${t.givenName}) BETWEEN 1 AND ${sql.raw(String(EXPERT_PERSON_NAME_MAX))}`,
    ),
    check(
      "experts_patronymic_bounds",
      sql`${t.patronymic} IS NULL OR char_length(${t.patronymic}) BETWEEN 1 AND ${sql.raw(String(EXPERT_PERSON_NAME_MAX))}`,
    ),
    check(
      "experts_professional_role_bounds",
      sql`${t.professionalRole} IS NULL OR char_length(${t.professionalRole}) BETWEEN 1 AND ${sql.raw(String(EXPERT_PROFESSIONAL_ROLE_MAX))}`,
    ),
    check(
      "experts_credentials_bounds",
      sql`${t.credentials} IS NULL OR char_length(${t.credentials}) BETWEEN 1 AND ${sql.raw(String(EXPERT_CREDENTIALS_MAX))}`,
    ),
    check(
      "experts_affiliation_bounds",
      sql`${t.affiliation} IS NULL OR char_length(${t.affiliation}) BETWEEN 1 AND ${sql.raw(String(EXPERT_AFFILIATION_MAX))}`,
    ),
    check(
      "experts_bio_bounds",
      sql`${t.bio} IS NULL OR char_length(${t.bio}) BETWEEN 1 AND ${sql.raw(String(EXPERT_BIO_MAX))}`,
    ),
    check("experts_version_positive", sql`${t.version} >= 1`),
    check(
      "experts_published_has_first_published_at",
      sql`${t.status} <> 'published' OR ${t.firstPublishedAt} IS NOT NULL`,
    ),
    // Family and given names are mandatory for every row that still describes a
    // person; only §2.4's removal is allowed to take them away.
    check(
      "experts_structured_name_present_unless_removed",
      sql`${t.contentRemovedAt} IS NOT NULL OR (${t.familyName} IS NOT NULL AND ${t.givenName} IS NOT NULL)`,
    ),
    // §2.4 exact removed shape: retired, deleted, and every descriptive value
    // NULL — never sentinel person text. Pinned in the DB so no future writer
    // can invent a half-removal.
    check(
      "experts_content_removed_shape",
      sql`${t.contentRemovedAt} IS NULL OR (
        ${t.status} = 'retired'
        AND ${t.deletedAt} IS NOT NULL
        AND ${t.familyName} IS NULL
        AND ${t.givenName} IS NULL
        AND ${t.patronymic} IS NULL
        AND ${t.photoFileId} IS NULL
        AND ${t.professionalRole} IS NULL
        AND ${t.credentials} IS NULL
        AND ${t.affiliation} IS NULL
        AND ${t.bio} IS NULL
      )`,
    ),
  ],
);

export type Expert = typeof experts.$inferSelect;
export type NewExpert = typeof experts.$inferInsert;

export const DIRECTION_TITLE_MAX = 120;

/**
 * `directions` — the curated editorial direction record (012 EARS-3, #1285).
 *
 * A direction is a first-class retained row, never a free-form event tag: an event
 * is classified by LINKING it to an existing direction (`event_directions`, #1293), so
 * there is no inline creation path and no per-event string that could drift into
 * a second spelling of the same subject. One row feeds the admin list, the admin
 * detail and (from #1294) the public `PublicDirection { id, slug, title }`
 * projection.
 *
 * The direction is the THINNEST taxonomy entity of the four (§2 ER): a stable id, a
 * permanent slug, a title and the shared lifecycle. It carries no description
 * and no media — the §5.2 public DTO exposes exactly `id`, `slug`, `title`, so a
 * descriptive column here would be an unreadable field, and its authoring
 * requests are therefore always `application/json` (§5.1). It also carries no
 * `content_removed_at`: §2.4's editorial removal is about a PERSON's regalia
 * (`experts`), and a subject heading has nothing to remove.
 *
 * `title` is NOT NULL: unlike a project description or an expert's regalia there
 * is no publish-required-but-draft-incomplete field to model — a direction with no
 * title would be an unlabelled row with nothing else to identify it.
 */
export const directions = pgTable(
  "directions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The permanent public identity. Editable only while `first_published_at IS NULL`. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** Set once by the first publish transaction; trigger-pinned thereafter. */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    status: taxonomyStatus("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans EVERY retained row (012-design §2.1): a retired direction keeps holding
    // its slug, so a bookmarked direction URL can never later resolve to a different
    // subject. Deliberately NOT a partial index.
    uniqueIndex("directions_slug_key").on(t.slug),
    check(
      "directions_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "directions_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "directions_slug_not_uuid",
      sql`${t.slug} !~ ${sql.raw(`'${UUID_TEXT_PATTERN}'`)}`,
    ),
    check(
      "directions_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "directions_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(DIRECTION_TITLE_MAX))}`,
    ),
    check("directions_version_positive", sql`${t.version} >= 1`),
    check(
      "directions_published_has_first_published_at",
      sql`${t.status} <> 'published' OR ${t.firstPublishedAt} IS NOT NULL`,
    ),
  ],
);

export type Direction = typeof directions.$inferSelect;
export type NewDirection = typeof directions.$inferInsert;

export const EVENT_KIND_TITLE_MAX = 120;

/**
 * 012 LD-11 / EARS-25…EARS-28 (#2509) — the open, editor-managed dictionary of
 * event kinds. The same retained-entity shape as {@link directions} (system
 * slug pinned by `first_published_at`, `draft | published | retired`,
 * `retired ⇔ deleted_at`), plus the non-empty set of participation formats the
 * kind allows. A kind carries no storefront attribute: the storefront is the
 * event's `audience` alone (LD-12). Every event references exactly one kind
 * (`events.kind_id`), so this is a many-to-one reference, not a join.
 *
 * The five seed kinds are ordinary published rows inserted by migration 0046,
 * not constants in code (EARS-27).
 */
export const eventKinds = pgTable(
  "event_kinds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The permanent public identity. Editable only while `first_published_at IS NULL`. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** Non-empty, duplicate-free set of formats an event of this kind may take. */
    allowedFormats: eventParticipationFormat("allowed_formats")
      .array()
      .notNull(),
    /** Set once by the first publish transaction; trigger-pinned thereafter. */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    status: taxonomyStatus("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("event_kinds_slug_key").on(t.slug),
    check(
      "event_kinds_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "event_kinds_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "event_kinds_slug_not_uuid",
      sql`${t.slug} !~ ${sql.raw(`'${UUID_TEXT_PATTERN}'`)}`,
    ),
    check(
      "event_kinds_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "event_kinds_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(EVENT_KIND_TITLE_MAX))}`,
    ),
    // A kind with no allowed format would make every event of it unsavable.
    check(
      "event_kinds_allowed_formats_non_empty",
      sql`cardinality(${t.allowedFormats}) BETWEEN 1 AND 3`,
    ),
    check("event_kinds_version_positive", sql`${t.version} >= 1`),
    check(
      "event_kinds_published_has_first_published_at",
      sql`${t.status} <> 'published' OR ${t.firstPublishedAt} IS NOT NULL`,
    ),
  ],
);

export type EventKind = typeof eventKinds.$inferSelect;
export type NewEventKind = typeof eventKinds.$inferInsert;

export const ORGANISATION_TITLE_MAX = 160;
export const ORGANISATION_WEBSITE_URL_MAX = 2048;
export const ORGANISATION_DESCRIPTION_MAX = 1000;
export const ORGANISATION_ROLE_TITLE_MAX = 80;

/**
 * The absolute-HTTPS shape a partner website must have (012-design §2.2 — "an
 * optional absolute HTTPS website up to 2048"). Enforced in the DATABASE, not
 * only in Zod: `website_url` becomes an outbound link on the public partner
 * projection (§5.2 `PublicPartner`), so a relative path, a `javascript:` token
 * or a plaintext `http://` origin must be unrepresentable in the column — a row
 * written by a migration, a fixture or a future service must satisfy the same
 * rule the wire contract states.
 */
export const HTTPS_URL_PATTERN = "^https://[^\\s/?#]+[^\\s]*$";

/**
 * `organisations` — the one organisation registry (032 EARS-1, EARS-11), the
 * feature-012 `partners` table (012 EARS-4, #1286) renamed in place by
 * migration 0054 so every id, slug, version and project link survived.
 *
 * One row is one organisation whatever its roles: the roles are a SET held in
 * `organisation_role_assignments` over the `organisation_roles` reference
 * book (032-design §Data model), never a table per kind. One row feeds the
 * admin list, the admin detail, the public partner projection (#1294) and the
 * `project_organisations` join (#1291). There is no inline creation path.
 *
 * Shape-wise it is the `projects` lifecycle plus ONE media slot, ONE URL, an
 * optional plain-text description and the two public display rules (both on by
 * default — the absorbed partners were all publicly shown). `title` is NOT
 * NULL; `logo_file_id`, `website_url` and `description` are nullable.
 *
 * It carries NO `content_removed_at`: the 012 editorial removal is about a
 * PERSON's regalia (`experts`); an organisation has no personal data to
 * remove, and retire/restore already expresses "off the site".
 */
export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The permanent public identity. Editable only while `first_published_at IS NULL`. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** The logo file, a normalized WebP; never a client value. */
    logoFileId: uuid("logo_file_id").references(() => files.id, {
      onDelete: "restrict",
    }),
    /** Optional absolute HTTPS site — the only outbound link a partner carries. */
    websiteUrl: text("website_url"),
    /** 032 EARS-1 — optional plain-text description, trimmed 0–1000. */
    description: text("description"),
    /** 032 EARS-1 — «Показывать название публично»; on by default. */
    publicNameVisible: boolean("public_name_visible").notNull().default(true),
    /** 032 EARS-1 — «Показывать логотип публично»; on by default. */
    publicLogoVisible: boolean("public_logo_visible").notNull().default(true),
    /** 032 EARS-33 — «Скрыть из каталога партнёров»; off by default. */
    catalogueHidden: boolean("catalogue_hidden").notNull().default(false),
    /** The clinical base's FRMO record (ADR-0016 design §2.3, §2.16); empty until matched. */
    medOrganisationId: uuid("med_organisation_id").references(
      () => medOrganisations.id,
      { onDelete: "restrict" },
    ),
    /** Set once by the first publish transaction; trigger-pinned thereafter. */
    firstPublishedAt: timestamp("first_published_at", { withTimezone: true }),
    status: taxonomyStatus("status").notNull().default("draft"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans EVERY retained row (012-design §2.1): a retired partner keeps
    // holding its slug, so a bookmarked partner URL can never later resolve to a
    // different organization. Deliberately NOT a partial index.
    uniqueIndex("organisations_slug_key").on(t.slug),
    index("organisations_logo_file_id_idx").on(t.logoFileId),
    check(
      "organisations_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "organisations_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "organisations_slug_not_uuid",
      sql`${t.slug} !~ ${sql.raw(`'${UUID_TEXT_PATTERN}'`)}`,
    ),
    check(
      "organisations_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "organisations_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(ORGANISATION_TITLE_MAX))}`,
    ),
    check(
      "organisations_website_url_bounds",
      sql`${t.websiteUrl} IS NULL OR char_length(${t.websiteUrl}) BETWEEN 1 AND ${sql.raw(String(ORGANISATION_WEBSITE_URL_MAX))}`,
    ),
    // Absolute HTTPS or nothing — see `HTTPS_URL_PATTERN`.
    check(
      "organisations_website_url_https",
      sql`${t.websiteUrl} IS NULL OR ${t.websiteUrl} ~ ${sql.raw(`'${HTTPS_URL_PATTERN}'`)}`,
    ),
    check(
      "organisations_description_bounds",
      sql`${t.description} IS NULL OR char_length(${t.description}) <= ${sql.raw(String(ORGANISATION_DESCRIPTION_MAX))}`,
    ),
    check("organisations_version_positive", sql`${t.version} >= 1`),
    check(
      "organisations_published_has_first_published_at",
      sql`${t.status} <> 'published' OR ${t.firstPublishedAt} IS NOT NULL`,
    ),
  ],
);

export type Organisation = typeof organisations.$inferSelect;
export type NewOrganisation = typeof organisations.$inferInsert;

/** 032 EARS-3 / EARS-4 — an organisation role is `active` or `retired`. */
export const organisationRoleStatus = pgEnum("organisation_role_status", [
  "active",
  "retired",
]);

/**
 * `organisation_roles` — the operator-extensible role reference book (032
 * EARS-3). A reference table rather than a Postgres enum because an operator
 * adds a role without a migration (Q-40 / US-3). Seeded by migration 0054 with
 * exactly `investor`, `clinical-base` and `educational-licensee`.
 *
 * Title uniqueness is among ACTIVE roles only and case-insensitive: a partial
 * unique index on `lower(title)`; a retired role keeps its title for history.
 */
export const organisationRoles = pgTable(
  "organisation_roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** System-generated, permanent. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    status: organisationRoleStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("organisation_roles_slug_key").on(t.slug),
    uniqueIndex("organisation_roles_active_title_key")
      .on(sql`lower(${t.title})`)
      .where(sql`${t.status} = 'active'`),
    check(
      "organisation_roles_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "organisation_roles_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "organisation_roles_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "organisation_roles_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(ORGANISATION_ROLE_TITLE_MAX))}`,
    ),
    check("organisation_roles_version_positive", sql`${t.version} >= 1`),
  ],
);

export type OrganisationRole = typeof organisationRoles.$inferSelect;
export type NewOrganisationRole = typeof organisationRoles.$inferInsert;

/**
 * `organisation_role_assignments` — the role SET of one organisation (032
 * EARS-2). Primary key `(organisation_id, role_id)`; replacing the set is
 * delete-missing + insert-new inside the organisation's version-checked
 * transaction, so `organisations.version` stays the one ETag of the form. A
 * retired role's rows are kept (EARS-4).
 */
export const organisationRoleAssignments = pgTable(
  "organisation_role_assignments",
  {
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "restrict" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => organisationRoles.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organisationId, t.roleId] }),
    index("organisation_role_assignments_role_id_idx").on(t.roleId),
  ],
);

export type OrganisationRoleAssignment =
  typeof organisationRoleAssignments.$inferSelect;
export type NewOrganisationRoleAssignment =
  typeof organisationRoleAssignments.$inferInsert;

/**
 * The shared two-state JOIN lifecycle (012-design §2.1, §3 `JoinLifecycle`).
 * A relationship is `active` or `retired`; retiring one affects only that
 * relationship, and a restore reuses the SAME row and id — a retired relation is
 * restored, never reinserted.
 */
export const relationshipStatus = pgEnum("relationship_status", [
  "active",
  "retired",
]);

export const EVENT_EXPERT_ROLE_MIN = 1;
export const EVENT_EXPERT_ROLE_MAX = 80;
/** `position` is a signed 2-byte range (012-design §2.2): integer step 1, 0–32767. */
export const EVENT_EXPERT_POSITION_MIN = 0;
export const EVENT_EXPERT_POSITION_MAX = 32767;

/**
 * `event_experts` — the explicit expert↔event link (012 EARS-7, #1289).
 *
 * Since the EARS-24 cutover this is the SOLE source of an event's speaker
 * projection: the free-text speaker list of feature 007 no longer
 * exists, so there is no legacy match to express and no suppression rule to
 * apply. A published, eligible expert linked here IS the speaker.
 *
 * `ON DELETE RESTRICT` on both endpoints plus the retained lifecycle envelope
 * means nothing here is ever physically deleted — there is no DELETE route
 * (§5.1).
 */
export const eventExperts = pgTable(
  "event_experts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => experts.id, { onDelete: "restrict" }),
    /**
     * The closed programme role of this expert in the event (EARS-31): required
     * on every API create. The column default exists for the forward migration
     * that gave every pre-existing link `speaker`.
     */
    programRole: eventExpertProgramRole("program_role")
      .notNull()
      .default("speaker"),
    /**
     * The optional per-event caption shown above the speaker's name — ordinary
     * trimmed editorial text, 1–80 when present (EARS-7 as amended by
     * EARS-31). Null when the operator wrote none, and cleared to null by
     * `RemoveExpertContent` (#1306) when the person is taken off the site.
     */
    role: text("role"),
    /** Presentation order within the event's merged visible speaker projection. */
    position: integer("position").notNull(),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // The logical endpoint pair spans EVERY retained row (§2.1): a retired link
    // is RESTORED, never re-created, so the same expert cannot accumulate two
    // rows on one event.
    uniqueIndex("event_experts_event_expert_key").on(t.eventId, t.expertId),
    // The visible-slot rule of §4, now enforced in full by the database:
    // partial on `active`, so a retired link never squats on a slot the live
    // projection needs. With the free-text speaker list gone this index is the ONLY
    // source of a slot collision — the service surfaces it as 409
    // `SPEAKER_POSITION_OCCUPIED`.
    uniqueIndex("event_experts_event_position_active_uniq")
      .on(t.eventId, t.position)
      .where(sql`${t.status} = 'active'`),
    check(
      "event_experts_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "event_experts_role_bounds",
      sql`${t.role} IS NULL OR char_length(${t.role}) BETWEEN ${sql.raw(String(EVENT_EXPERT_ROLE_MIN))} AND ${sql.raw(String(EVENT_EXPERT_ROLE_MAX))}`,
    ),
    check(
      "event_experts_position_bounds",
      sql`${t.position} BETWEEN ${sql.raw(String(EVENT_EXPERT_POSITION_MIN))} AND ${sql.raw(String(EVENT_EXPERT_POSITION_MAX))}`,
    ),
    check("event_experts_version_positive", sql`${t.version} >= 1`),
  ],
);

export type EventExpert = typeof eventExperts.$inferSelect;
export type NewEventExpert = typeof eventExperts.$inferInsert;

/**
 * `event_projects` — the retained event↔project relationship (012 EARS-6,
 * #1288), and the first join table of the feature.
 *
 * Several projects may relate to one event and several events to one project;
 * the row is the relationship itself, never a copy of either endpoint's
 * editorial values. Creating, retiring or restoring it has NO lifecycle side
 * effect on the event or the project (012-design §3): public traversal simply
 * filters an ineligible endpoint out.
 *
 * The logical pair is unique across ACTIVE AND RETAINED rows
 * (`event_projects_pair_key` is deliberately NOT partial): a retired relation is
 * RESTORED — same row, same id, `version + 1` — never re-inserted as a second
 * row. That is what makes «этот проект уже был привязан к эфиру» answerable, and
 * what stops a duplicate audit lineage for one relationship.
 *
 * Both FKs are `RESTRICT`: nothing in 012 is physically deleted, so a cascade
 * would have no legitimate trigger and its presence in generated SQL is itself a
 * 012-design §2.1 violation (`retained-data` CI guard).
 */
export const eventProjects = pgTable(
  "event_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans active AND retained rows (012-design §2.1) — the restore-never-
    // reinsert rule expressed as a constraint rather than as service etiquette.
    uniqueIndex("event_projects_pair_key").on(t.eventId, t.projectId),
    check(
      "event_projects_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("event_projects_version_positive", sql`${t.version} >= 1`),
    // Both traversal directions of §5.2 are indexed reads, not scans: the pair
    // index already serves `event_id`-leading lookups, so only the reverse
    // direction needs its own.
    index("event_projects_project_id_idx").on(t.projectId),
  ],
);

export type EventProject = typeof eventProjects.$inferSelect;

/**
 * `event_directions` — the retained event↔direction relationship (012 EARS-11,
 * #1293; renamed from `event_topics` by #1645 per ADR-0016 §5).
 *
 * This is the ONLY way an event is classified by subject: the operator LINKS an
 * existing, non-retired `directions` row, so there is no inline direction
 * creation path and no per-event string that could drift into a second spelling
 * of the same subject. The event's specialties — `event_specialties` for the
 * audience `doctors`, the text array `events.specialties[]` for `experts` — are
 * a SEPARATE axis and are neither read nor written by this join
 * (012-requirements EARS-11, §axis invariant).
 *
 * Several directions may classify one event and several events may carry one
 * direction; the row is the relationship itself, never a copy of either
 * endpoint's editorial values. Creating, retiring or restoring it has NO
 * lifecycle side effect on the event or the direction (012-design §3): public
 * traversal simply filters an ineligible endpoint out.
 *
 * The logical pair is unique across ACTIVE AND RETAINED rows
 * (`event_directions_pair_key` is deliberately NOT partial): a retired relation is
 * RESTORED — same row, same id, `version + 1` — never re-inserted as a second
 * row, so one relationship keeps one audit lineage.
 *
 * Both FKs are `RESTRICT`: nothing in 012 is physically deleted, so a cascade
 * would have no legitimate trigger and its presence in generated SQL is itself a
 * 012-design §2.1 violation (`retained-data` CI guard).
 */
export const eventDirections = pgTable(
  "event_directions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    directionId: uuid("direction_id")
      .notNull()
      // #1483 renamed the `topics` book to `directions` (ADR-0016 §5) and
      // #1645 renamed this join's own column `topic_id` → `direction_id` in the
      // same true-rename discipline: the row, its id and its audit lineage are
      // the 012 EARS-11 link untouched, only the NAME moved.
      .references(() => directions.id, { onDelete: "restrict" }),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans active AND retained rows (012-design §2.1) — the restore-never-
    // reinsert rule expressed as a constraint rather than as service etiquette.
    uniqueIndex("event_directions_pair_key").on(t.eventId, t.directionId),
    check(
      "event_directions_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("event_directions_version_positive", sql`${t.version} >= 1`),
    // Both traversal directions of §5.2 are indexed reads, not scans: the pair
    // index already serves `event_id`-leading lookups, so only the reverse
    // direction needs its own.
    index("event_directions_direction_id_idx").on(t.directionId),
  ],
);

export type EventDirection = typeof eventDirections.$inferSelect;
export type NewEventDirection = typeof eventDirections.$inferInsert;
export type NewEventProject = typeof eventProjects.$inferInsert;

/**
 * `project_experts` — the retained project↔expert relationship (012 EARS-9,
 * #1291), and the table the published-project curator invariant is written on.
 *
 * The row carries ONE attribute, `role`, and that attribute is the whole reason
 * this join is not shaped like `event_projects`: 012-design §3.2 requires every
 * committed `published` project to have exactly ONE active curator whose expert
 * is itself published and non-retired. The upper bound of that invariant lives
 * here as `project_experts_project_curator_active_uniq`, a PARTIAL unique index
 * over `(project_id) WHERE status = 'active' AND role = 'curator'`. Postgres
 * evaluates it IMMEDIATELY, not at commit — which is exactly why
 * `ReplaceProjectCurator` (§3.2) must demote the outgoing curator to `member`
 * BEFORE promoting the candidate: the two rows would otherwise collide mid-
 * transaction even though the end state is legal.
 *
 * The LOWER bound (at least one, and an eligible one) is not expressible as an
 * index — it spans this table and `experts.status` — so the publish, curator
 * and expert-lifecycle services enforce it under the shared §3.2 lock order:
 * affected experts by stable id → affected projects by stable id →
 * `project_experts` rows.
 *
 * The logical pair is unique across ACTIVE AND RETAINED rows: a retired
 * relation is RESTORED — same row, same id, `version + 1` — never re-inserted,
 * so one relationship never accumulates two audit lineages. Both FKs are
 * `RESTRICT`; nothing in 012 is physically deleted and there is no DELETE route.
 *
 * `role` is NOT NULL. §2.4's `RemoveExpertContent` (#1306) clears
 * `event_experts.role` because that column holds authored editorial text about
 * the person; `project_experts.role` is a structural enum that says which side
 * of the curator invariant the row sits on, and a removal RETIRES the row rather
 * than blanking it.
 */
export const projectExperts = pgTable(
  "project_experts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    expertId: uuid("expert_id")
      .notNull()
      .references(() => experts.id, { onDelete: "restrict" }),
    /** `curator` (at most one active per project) or `member`. */
    role: projectExpertRole("role").notNull(),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans active AND retained rows (012-design §2.1) — restore, never reinsert.
    uniqueIndex("project_experts_pair_key").on(t.projectId, t.expertId),
    // The §3.2 upper bound. Partial on the ACTIVE CURATOR pair: a retired
    // curator row and an active member row both leave the slot free.
    uniqueIndex("project_experts_project_curator_active_uniq")
      .on(t.projectId)
      .where(sql`${t.status} = 'active' AND ${t.role} = 'curator'`),
    check(
      "project_experts_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("project_experts_version_positive", sql`${t.version} >= 1`),
    // The reverse traversal of §5.2 (`/experts/:key/projects`) is an indexed
    // read, not a scan; the pair index already serves `project_id`-leading ones.
    index("project_experts_expert_id_idx").on(t.expertId),
  ],
);

export type ProjectExpert = typeof projectExperts.$inferSelect;
export type NewProjectExpert = typeof projectExperts.$inferInsert;

/**
 * `project_organisations` — the retained project↔organisation relationship
 * (012 EARS-10, #1292), the former `project_partners` renamed in place by
 * migration 0054 (032 EARS-11) with every id, flag and status kept.
 *
 * Its one attribute is `is_primary`. A project may list many partners; at most
 * ONE of them is the primary, and that one is what `PublicProjectSummary
 * .primaryPartner` resolves to (012-design §5.2). The bound is the same shape
 * as the curator one and for the same reason — a partial unique index over
 * `(project_id) WHERE status = 'active' AND is_primary`, immediate rather than
 * deferrable, so a service that wants to MOVE the primary flag must clear the
 * incumbent before setting the successor inside one transaction.
 *
 * Unlike the curator, there is no LOWER bound: a published project with no
 * primary partner is perfectly legal and its `primaryPartner` is `null`. That is
 * why this table needs no counterpart to the §3.2 lock protocol — the invariant
 * is entirely within one project's rows, so the project row lock plus the index
 * is the whole argument.
 */
export const projectOrganisations = pgTable(
  "project_organisations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "restrict" }),
    /**
     * 030 EARS-4 / EARS-17 — the 032 role the organisation plays in this
     * project. Migration 0055 gives every absorbed link the investor role.
     */
    roleId: uuid("role_id")
      .notNull()
      .references(() => organisationRoles.id, { onDelete: "restrict" }),
    /**
     * ADR-0016 design §2.17 (#4609) — the partnership level of this link;
     * empty until an editor sets one.
     */
    partnershipLevelId: uuid("partnership_level_id").references(
      () => partnershipLevels.id,
      { onDelete: "restrict" },
    ),
    /** 030 EARS-4 — optional note (0–160). */
    note: text("note"),
    /** At most one ACTIVE true per project — the index below is the backstop. */
    isPrimary: boolean("is_primary").notNull().default(false),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("project_organisations_pair_key").on(
      t.projectId,
      t.organisationId,
    ),
    uniqueIndex("project_organisations_project_primary_active_uniq")
      .on(t.projectId)
      .where(sql`${t.status} = 'active' AND ${t.isPrimary}`),
    check(
      "project_organisations_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("project_organisations_version_positive", sql`${t.version} >= 1`),
    check(
      "project_organisations_note_bounds",
      sql`${t.note} IS NULL OR char_length(${t.note}) <= ${sql.raw(String(PROJECT_ORGANISATION_NOTE_MAX))}`,
    ),
    index("project_organisations_organisation_id_idx").on(t.organisationId),
    index("project_organisations_role_id_idx").on(t.roleId),
  ],
);

export type ProjectOrganisation = typeof projectOrganisations.$inferSelect;
export type NewProjectOrganisation = typeof projectOrganisations.$inferInsert;

export const PROJECT_ORGANISATION_NOTE_MAX = 160;
export const PARTNERSHIP_LEVEL_TITLE_MAX = 80;
export const EVENT_ORGANISATION_NOTE_MAX = 160;

/** ADR-0016 design §2.17 — a partnership level is `active` or `retired`. */
export const partnershipLevelStatus = pgEnum("partnership_level_status", [
  "active",
  "retired",
]);

/**
 * `partnership_levels` — the editorial reference book of partnership levels
 * (ADR-0016 design §2.17, #4609): strategic, general, event partner,
 * single-broadcast partner, scientific-programme partner, exhibition partner,
 * and for the congress organiser and information partner — seeded by
 * migration 0103 with stable ids. A reference table, not an enum, for the same
 * reason as `organisation_roles`: the editorial team adds a level without a
 * migration. Retained-row lifecycle: a retired level keeps every link that
 * carries it.
 */
export const partnershipLevels = pgTable(
  "partnership_levels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** System-generated, permanent. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** The order the levels are offered in, ascending. */
    position: integer("position").notNull(),
    status: partnershipLevelStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("partnership_levels_slug_key").on(t.slug),
    uniqueIndex("partnership_levels_active_title_key")
      .on(sql`lower(${t.title})`)
      .where(sql`${t.status} = 'active'`),
    check(
      "partnership_levels_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "partnership_levels_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "partnership_levels_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "partnership_levels_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(PARTNERSHIP_LEVEL_TITLE_MAX))}`,
    ),
    check("partnership_levels_position_nonnegative", sql`${t.position} >= 0`),
    check("partnership_levels_version_positive", sql`${t.version} >= 1`),
  ],
);

export type PartnershipLevel = typeof partnershipLevels.$inferSelect;
export type NewPartnershipLevel = typeof partnershipLevels.$inferInsert;

/**
 * `event_organisations` — the retained event↔organisation relationship
 * (ADR-0016 design §2.17, #4609): the same fields and the same role reference
 * as `project_organisations` — `role_id` → `organisation_roles`, the optional
 * `partnership_level_id`, `note`, `is_primary` — and the same join lifecycle.
 * An event holds no free-text partner: migration 0103 carried every name of the
 * former `events.partner_ref` column into these links.
 *
 * At most ONE active primary per event, by the same immediate partial unique
 * index as the project link; the service pre-checks it under the event lock so
 * a refusal is a 409 with zero mutation.
 */
export const eventOrganisations = pgTable(
  "event_organisations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id, { onDelete: "restrict" }),
    /** The 032 role the organisation plays in this event. */
    roleId: uuid("role_id")
      .notNull()
      .references(() => organisationRoles.id, { onDelete: "restrict" }),
    /** The partnership level of this link; empty until an editor sets one. */
    partnershipLevelId: uuid("partnership_level_id").references(
      () => partnershipLevels.id,
      { onDelete: "restrict" },
    ),
    /** Optional note (0–160). */
    note: text("note"),
    /** At most one ACTIVE true per event — the index below is the backstop. */
    isPrimary: boolean("is_primary").notNull().default(false),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("event_organisations_pair_key").on(t.eventId, t.organisationId),
    uniqueIndex("event_organisations_event_primary_active_uniq")
      .on(t.eventId)
      .where(sql`${t.status} = 'active' AND ${t.isPrimary}`),
    check(
      "event_organisations_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("event_organisations_version_positive", sql`${t.version} >= 1`),
    check(
      "event_organisations_note_bounds",
      sql`${t.note} IS NULL OR char_length(${t.note}) <= ${sql.raw(String(EVENT_ORGANISATION_NOTE_MAX))}`,
    ),
    index("event_organisations_organisation_id_idx").on(t.organisationId),
    index("event_organisations_role_id_idx").on(t.roleId),
    index("event_organisations_partnership_level_id_idx").on(
      t.partnershipLevelId,
    ),
  ],
);

export type EventOrganisation = typeof eventOrganisations.$inferSelect;
export type NewEventOrganisation = typeof eventOrganisations.$inferInsert;

/**
 * `event_specialties` — the retained event↔specialty relationship (ADR-0016
 * design §2.17, #2612): an event of the audience `doctors` names its
 * specialties from the closed Минздрав book, in the editor's order, exactly one
 * of them primary. An event of the audience `experts` has no row that is active.
 *
 * The rows are written with the event itself, in its transaction and under its
 * `version` (`EventsRepository`), so no endpoint addresses one row. A pair the
 * editor takes out is retired and, when picked again, restored.
 */
export const eventSpecialties = pgTable(
  "event_specialties",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    specialtyId: uuid("specialty_id")
      .notNull()
      .references(() => specialtiesMinzdrav.id, { onDelete: "restrict" }),
    /** At most one ACTIVE true per event — the index below is the backstop. */
    isPrimary: boolean("is_primary").notNull().default(false),
    /** The editor's order, 0-based; the public pages put the primary first. */
    position: integer("position").notNull(),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("event_specialties_pair_key").on(t.eventId, t.specialtyId),
    uniqueIndex("event_specialties_event_primary_active_uniq")
      .on(t.eventId)
      .where(sql`${t.status} = 'active' AND ${t.isPrimary}`),
    check(
      "event_specialties_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("event_specialties_position_nonnegative", sql`${t.position} >= 0`),
    check("event_specialties_version_positive", sql`${t.version} >= 1`),
    // The feed enters from the specialty side (019 EARS-3) and needs the event
    // id of the active links only, so this index answers it alone.
    index("event_specialties_specialty_active_idx")
      .on(t.specialtyId, t.eventId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export type EventSpecialty = typeof eventSpecialties.$inferSelect;
export type NewEventSpecialty = typeof eventSpecialties.$inferInsert;

export const PROJECT_OUTPUT_KIND_TITLE_MAX = 60;
export const PROJECT_RESULT_TITLE_MAX = 120;
export const PROJECT_RESULT_DESCRIPTION_MAX = 300;
export const PROJECT_RESULT_URL_MAX = 2048;

/** 030 EARS-3 — an output kind is `active` or `retired`. */
export const projectOutputKindStatus = pgEnum("project_output_kind_status", [
  "active",
  "retired",
]);

/**
 * `project_output_kinds` — the operator-extensible «Виды результатов» reference
 * book (030 EARS-3). A reference table, not an enum: adding a kind changes no
 * page (US-11). Seeded by migration 0055 with Школа, Курс, Подкаст, Событие,
 * Конгресс, Клуб. Title unique among ACTIVE kinds, case-insensitively.
 */
export const projectOutputKinds = pgTable(
  "project_output_kinds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** System-generated, permanent. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    status: projectOutputKindStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the admin ETag. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("project_output_kinds_slug_key").on(t.slug),
    uniqueIndex("project_output_kinds_active_title_key")
      .on(sql`lower(${t.title})`)
      .where(sql`${t.status} = 'active'`),
    check(
      "project_output_kinds_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check(
      "project_output_kinds_slug_pattern",
      sql`${t.slug} ~ ${sql.raw(`'${SLUG_PATTERN}'`)}`,
    ),
    check(
      "project_output_kinds_slug_bounds",
      sql`char_length(${t.slug}) BETWEEN 1 AND ${sql.raw(String(TAXONOMY_SLUG_MAX))}`,
    ),
    check(
      "project_output_kinds_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(PROJECT_OUTPUT_KIND_TITLE_MAX))}`,
    ),
    check("project_output_kinds_version_positive", sql`${t.version} >= 1`),
  ],
);

export type ProjectOutputKind = typeof projectOutputKinds.$inferSelect;
export type NewProjectOutputKind = typeof projectOutputKinds.$inferInsert;

/**
 * `project_results` — the ordered result set of one project (030 EARS-2). Child
 * rows replaced as ONE set under the project's version (the 032 role-set
 * pattern): no lifecycle of their own, so `projects.version` stays the one ETag
 * of the form. `position` is dense 0..n-1 per project.
 */
export const projectResults = pgTable(
  "project_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    outputKindId: uuid("output_kind_id")
      .notNull()
      .references(() => projectOutputKinds.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    /** Absolute HTTPS URL on the configured doctor-storefront origin, or null. */
    storefrontUrl: text("storefront_url"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("project_results_project_position_key").on(
      t.projectId,
      t.position,
    ),
    index("project_results_output_kind_id_idx").on(t.outputKindId),
    check("project_results_position_nonnegative", sql`${t.position} >= 0`),
    check(
      "project_results_title_bounds",
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(PROJECT_RESULT_TITLE_MAX))}`,
    ),
    check(
      "project_results_description_bounds",
      sql`${t.description} IS NULL OR char_length(${t.description}) BETWEEN 1 AND ${sql.raw(String(PROJECT_RESULT_DESCRIPTION_MAX))}`,
    ),
    check(
      "project_results_storefront_url_https",
      sql`${t.storefrontUrl} IS NULL OR (${t.storefrontUrl} ~ '^https://' AND char_length(${t.storefrontUrl}) <= ${sql.raw(String(PROJECT_RESULT_URL_MAX))})`,
    ),
  ],
);

export type ProjectResult = typeof projectResults.$inferSelect;
export type NewProjectResult = typeof projectResults.$inferInsert;

// ── ADR-0016 §2.8 / §5 — the direction reference relations ──────────────────
//
// `directions` is the feature-012 taxonomy row family renamed (ADR-0016 §5:
// "the only shipped-surface change is the `topics` → `directions` rename"), and
// the two tables below are the EXTENSION that makes it the platform's targeting
// substrate: which official specialties a direction serves, and which other
// directions are adjacent to it.
//
// Both are JOIN rows under the §2.1 two-state `relationshipStatus` lifecycle,
// not editorial entities: they carry no slug, no title and no publication
// state — a link is `active` or `retired`, a retired link is RESTORED (same row,
// same id) rather than re-inserted, and nothing is ever physically deleted
// (`onDelete: "restrict"` on every endpoint, ADR-0003).
//
// 017 EARS-8 reads exactly these two tables: chosen specialty →
// `direction_specialties` → own directions → `direction_adjacency` → adjacent
// directions. Nothing enters a `TargetingSet` without a managed row behind it,
// so neither table has an inference, similarity or fallback path.

/**
 * `direction_specialties` — the many-to-many link between a direction and an
 * entry of the closed Минздрав specialty book (ADR-0016 §2.8; 017-design §5).
 *
 * This link DRIVES CONTENT DISPLAY (ADR-0016 §2.8, REQ-1): it is the only
 * managed statement that a direction serves a given specialty. There is no
 * name-similarity, shared-prefix or computed-likeness path anywhere — 017 EARS-8
 * forbids one explicitly, and the absence of such a column is the guard.
 *
 * The specialty endpoint is `specialties_minzdrav`, whose rows survive a re-seed
 * by `code` (see `specialties.ts`), so a link authored today keeps pointing at
 * the same specialty after an amended nomenclature order.
 */
export const directionSpecialties = pgTable(
  "direction_specialties",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    directionId: uuid("direction_id")
      .notNull()
      .references(() => directions.id, { onDelete: "restrict" }),
    specialtyMinzdravId: uuid("specialty_minzdrav_id")
      .notNull()
      .references(() => specialtiesMinzdrav.id, { onDelete: "restrict" }),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Spans active AND retained rows (012-design §2.1): the pair is the
    // relationship's identity, so a retired link is restored rather than
    // duplicated — «эта специальность уже привязана к направлению» stays
    // answerable and the audit lineage stays single.
    uniqueIndex("direction_specialties_pair_key").on(
      t.directionId,
      t.specialtyMinzdravId,
    ),
    check(
      "direction_specialties_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("direction_specialties_version_positive", sql`${t.version} >= 1`),
    // The 017 EARS-8 read enters from the SPECIALTY side (chosen specialty →
    // own directions); the pair index already serves the direction-leading
    // admin read, so only the reverse direction needs its own.
    index("direction_specialties_specialty_id_idx").on(t.specialtyMinzdravId),
  ],
);

export type DirectionSpecialty = typeof directionSpecialties.$inferSelect;
export type NewDirectionSpecialty = typeof directionSpecialties.$inferInsert;

/**
 * The adjacency `kind` vocabulary — CLOSED, and closed here (017-design §9.3).
 *
 * An operator picking «вид связи» is making a taxonomy decision, so the set of
 * decisions available has to be enumerable at the point of choice: a `Combobox`
 * can only offer options that exist, and a shape CHECK over free text offers
 * none. The enum is therefore the single place the vocabulary lives — the Zod
 * contract mirrors it, the generated SDK carries it, and the RU labels the
 * operator reads are presentation over these machine values, never stored.
 *
 * The three members are the distinctions the reference book actually draws:
 * `related` — a neighbouring direction, no hierarchy implied; `subdiscipline` —
 * the adjacent direction is a narrower part of this one; `interdisciplinary` —
 * the two meet across fields rather than within one.
 */
export const directionAdjacencyKind = pgEnum("direction_adjacency_kind", [
  "related",
  "subdiscipline",
  "interdisciplinary",
]);

/** The relative-strength scale of an adjacency edge; 1 = weakest, 100 = strongest. */
export const DIRECTION_ADJACENCY_WEIGHT_MIN = 1;
export const DIRECTION_ADJACENCY_WEIGHT_MAX = 100;
/**
 * The declared weight every authored edge gets (017-design §9.3): weight is a
 * tuning parameter of targeting resolution, not an editorial decision, so it is
 * absent from the operator interface and the column supplies it. Mid-scale by
 * construction — an unweighted edge is neither promoted nor demoted against its
 * siblings, so the adjacent set falls back to its own ordering rather than to an
 * accident of the default.
 */
export const DIRECTION_ADJACENCY_WEIGHT_DEFAULT = 50;

/**
 * `direction_adjacency` — the direction ↔ direction self-relation carrying
 * `kind` and `weight` (ADR-0016 §2.8; 017-design §5 `DIRECTION_ADJACENCY`).
 *
 * The edge is DIRECTED: one row states that, reading FROM `direction_id`,
 * `adjacent_direction_id` is adjacent with this kind and this weight. Adjacency
 * in practice is not symmetric — a narrow direction may sit adjacent to a broad
 * one without the broad one wanting the narrow one's content in its own targeted
 * selection — so a mutual relation is TWO authored rows, each with its own kind
 * and weight, rather than one row read in both directions. Making it implicitly
 * symmetric would publish an edge no operator ever authored, which 017 EARS-8's
 * "nothing enters TargetingSet without a managed row behind it" forbids.
 *
 * `weight` orders the adjacent set when a targeted block has more candidates
 * than slots; it is never a similarity score and is never computed.
 */
export const directionAdjacency = pgTable(
  "direction_adjacency",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    directionId: uuid("direction_id")
      .notNull()
      .references(() => directions.id, { onDelete: "restrict" }),
    adjacentDirectionId: uuid("adjacent_direction_id")
      .notNull()
      .references(() => directions.id, { onDelete: "restrict" }),
    /** The authored edge label — one member of the closed vocabulary above. */
    kind: directionAdjacencyKind("kind").notNull(),
    /**
     * Relative strength of the edge within the source direction's adjacent set.
     * Server-supplied: the operator never authors it (017-design §9.3).
     */
    weight: integer("weight")
      .notNull()
      .default(DIRECTION_ADJACENCY_WEIGHT_DEFAULT),
    status: relationshipStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Optimistic-concurrency counter behind the join ETag; starts at 1, `++` per successful write. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // One edge per ordered pair, across active AND retained rows: a retired
    // edge is restored, never re-inserted as a second row with a different
    // weight.
    uniqueIndex("direction_adjacency_pair_key").on(
      t.directionId,
      t.adjacentDirectionId,
    ),
    // A direction is not adjacent to itself: the 017 EARS-8 read labels
    // everything reached through this table as ADJACENT, so a self-edge would
    // render the doctor's own direction as someone else's.
    check(
      "direction_adjacency_no_self_edge",
      sql`${t.directionId} <> ${t.adjacentDirectionId}`,
    ),
    // No `kind` CHECK: the enum type IS the constraint now, so a shape check
    // beside it would be a second, weaker statement of the same rule.
    check(
      "direction_adjacency_weight_bounds",
      sql`${t.weight} BETWEEN ${sql.raw(String(DIRECTION_ADJACENCY_WEIGHT_MIN))} AND ${sql.raw(String(DIRECTION_ADJACENCY_WEIGHT_MAX))}`,
    ),
    check(
      "direction_adjacency_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("direction_adjacency_version_positive", sql`${t.version} >= 1`),
    // The reverse traversal ("which directions point at this one") is an
    // indexed read, not a scan; the pair index already serves the forward one.
    index("direction_adjacency_adjacent_id_idx").on(t.adjacentDirectionId),
  ],
);

export type DirectionAdjacency = typeof directionAdjacency.$inferSelect;
export type NewDirectionAdjacency = typeof directionAdjacency.$inferInsert;

/**
 * 032 EARS-3 — the three roles migration 0054 seeds, under fixed ids so the
 * golden seed and fixtures can name them. Ordinary rows thereafter: an operator
 * may rename or retire any of them. There is no «Работодатель», «Спонсор» or
 * «Рекламодатель» seed role. The fourth kind, the professional association
 * (ADR-0016 design §2.3), is inserted by migration 0098 unless an operator had
 * already made a row of that slug or title, so code finds it by `slug`, never by
 * `id`.
 */
export const SEED_ORGANISATION_ROLES = Object.freeze({
  investor: {
    id: "03200000-0000-4000-8000-000000000001",
    slug: "investor",
    title: "Инвестор",
  },
  clinicalBase: {
    id: "03200000-0000-4000-8000-000000000002",
    slug: "clinical-base",
    title: "Клиническая площадка",
  },
  educationalLicensee: {
    id: "03200000-0000-4000-8000-000000000003",
    slug: "educational-licensee",
    title: "Образовательный лицензиат",
  },
  professionalAssociation: {
    id: "03200000-0000-4000-8000-000000000004",
    slug: "professional-association",
    title: "Профессиональная ассоциация",
  },
} as const);
