/**
 * The `agent_ro` column manifest — release-pipeline spec A1 «Column manifest»
 * (`apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`
 * §«Amendments» A1; ADR-0011 A1, channel #12).
 *
 * `agent_ro` is the read schema of `ds_prod` that the role `agent_ro` may
 * `SELECT` from: every column of every view in it is declared here with one
 * class from the closed set below. The migration that creates the views
 * (`apps/api/drizzle/0082_agent_ro_read_schema.sql`) and this file change
 * together, in one reviewed PR; the api e2e `test/db/agent-ro.e2e-spec.ts`
 * fails when the two disagree, when a column's Postgres type does not fit its
 * class, when a view reads a denied source column (a whole-row reference counts
 * as reading every column of its table) or a non-built-in function, and when
 * the role's effective privileges reach past these views.
 *
 * Never in a view: names, a full or masked e-mail or phone, free-text bodies,
 * professional identifying fields (specialty, workplace, region, experience),
 * payment data, tokens, codes, secrets. A `text` column never fits any class —
 * a text-typed vocabulary (for example `users.role`) stays out until it is a
 * Postgres enum.
 */

export const AGENT_RO_COLUMN_CLASSES = [
  /** A UUID. */
  "internal-id",
  /** A Postgres enum value or a boolean: status, kind, role. */
  "enum",
  /** A timestamp or a date. */
  "timestamp",
  /** A count, an amount of platform points, a duration. */
  "number",
  "boolean",
  /** `ip24` / IPv6 `/48`, masked by the view. */
  "masked-network",
  /** Length, language, moderation flag or keyed hash of a free-text value. */
  "text-shape",
] as const;

export type AgentRoColumnClass = (typeof AGENT_RO_COLUMN_CLASSES)[number];

export type AgentRoViewManifest = Readonly<
  Record<string, Readonly<Record<string, AgentRoColumnClass>>>
>;

/** Every view of the schema `agent_ro`, every column with its class. */
export const AGENT_RO_VIEWS = {
  users: {
    id: "internal-id",
    email_verified: "boolean",
    phone_verified: "boolean",
    record_status: "enum",
    deactivated_at: "timestamp",
    deleted_at: "timestamp",
    created_at: "timestamp",
    updated_at: "timestamp",
  },
  events: {
    id: "internal-id",
    kind_id: "internal-id",
    state: "enum",
    origin: "enum",
    participation_format: "enum",
    audience: "enum",
    starts_at: "timestamp",
    duration_min: "number",
    seats_left: "number",
    hide_sign_up_count: "boolean",
    show_presence_count: "boolean",
    version: "number",
    live_at: "timestamp",
    recording_expected_by: "timestamp",
    record_status: "enum",
    deleted_at: "timestamp",
    created_at: "timestamp",
    updated_at: "timestamp",
  },
  stream_config: {
    event_id: "internal-id",
    provider: "enum",
    record_status: "enum",
    deleted_at: "timestamp",
  },
  event_recordings: {
    id: "internal-id",
    event_id: "internal-id",
    kind: "enum",
    provider: "enum",
    duration_sec: "number",
    status: "enum",
    first_published_at: "timestamp",
    deleted_at: "timestamp",
    version: "number",
    created_at: "timestamp",
    updated_at: "timestamp",
  },
  event_role_grants: {
    id: "internal-id",
    user_id: "internal-id",
    event_id: "internal-id",
    created_at: "timestamp",
  },
  registrations: {
    id: "internal-id",
    user_id: "internal-id",
    event_id: "internal-id",
    registered_at: "timestamp",
    confirmation_mail_status: "enum",
    confirmation_mail_at: "timestamp",
    account_created_by_intake: "boolean",
    record_status: "enum",
    deleted_at: "timestamp",
  },
  registration_attendance: {
    registration_id: "internal-id",
    day: "timestamp",
    present: "boolean",
  },
  presence_beats: {
    id: "internal-id",
    user_id: "internal-id",
    event_id: "internal-id",
    beat_at: "timestamp",
  },
} as const satisfies AgentRoViewManifest;

/**
 * Denied source columns of the schema `public`, by table: no `agent_ro` view
 * may read them, directly or through a whole-row reference. `"all"` denies
 * every column of a table whose rows are personal, free-text or secret as a
 * whole.
 */
export const AGENT_RO_DENIED_SOURCE_COLUMNS: Readonly<
  Record<string, readonly string[] | "all">
> = {
  users: ["zitadel_sub", "email", "phone", "display_name", "birth_date"],
  events: [
    "slug",
    "title",
    "school",
    "description",
    "specialties",
    "partner_ref",
    "venue",
    "program_pdf_ref",
  ],
  stream_config: ["embed_ref"],
  event_recordings: ["embed_ref", "poster_ref"],
  registrations: ["answers", "intake_origin"],
  sign_in_host_records: "all",
  consent_records: "all",
  doctor_specialties: "all",
  applications: "all",
  application_notes: "all",
  congress_submissions: "all",
  audit_ledger: "all",
  idempotency_keys: "all",
  learning_feedback: "all",
};
