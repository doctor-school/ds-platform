import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { events } from "./events.js";
import { recordStatus } from "./lifecycle.js";
import { users } from "./users.js";

// 005 — the durable webinar-registration record (design §2; ADR-0003 Data
// Layer). The thin `(doctor, event, registeredAt)` fact: an authenticated
// `doctor_guest` registered for one event at one canonical UTC instant. It is
// the basis for room admission (006) and the sponsor roster (EARS-8). There is
// **no** cancelled state in wave 1 — every row is current (owner decision);
// adding cancellation later is an additive migration, not a shape 005
// pre-builds. The record carries no denormalized PII — the roster joins to the
// `users` mirror (003) at read time.
//
// #1278 — a registration is a RETAINED row (ADR-0003 design §3.6): both FKs are
// `RESTRICT`, so removing a doctor or an event can never silently erase the
// evidence that the doctor signed up, and the `record_status`/`deleted_at` pair
// below is where a future cancellation lands. The `UNIQUE (user_id, event_id)`
// constraint stays TOTAL rather than partial on purpose: one registration RECORD
// per (doctor, event) for all time, so a cancellation retires that row and a
// later re-registration is the explicit restore of §3.6 rule 2 (`record_status`
// back to `active`, `deleted_at` cleared) — never a second row. That also keeps
// the repository's `ON CONFLICT (user_id, event_id)` upsert keyed on a
// predicate-free constraint.
//
// EARS-1 landed the record + the one-action write + the immediate
// `EventRegistrationState` flip. EARS-3 layers the one-registration invariant on
// top: the `UNIQUE (user_id, event_id)` constraint below is the structural guard
// behind it (design §2), turning `RegisterForEvent` into an idempotent
// `INSERT … ON CONFLICT (user_id, event_id) DO NOTHING` upsert — a repeat via any
// path returns the existing row and emits no second `DoctorRegisteredForEvent` /
// terminal `audit_ledger` row. The invariant is enforced in the database, not by
// client discipline (ADR-0003 §5; Constraints).
/**
 * Structural shape of `registrations.answers` (044 EARS-5).
 *
 * MIRRORS `CongressSignUpAnswersSchema` in `@ds/schemas` — that Zod schema is
 * the owner and the validator; this declaration exists only so a Drizzle insert
 * is type-checked at the call site. It is duplicated rather than imported on
 * purpose and on precedent (`src/seed/golden/consent.ts`, `seed/golden/README.md`):
 * `@ds/db` sits BELOW `@ds/schemas` in the dependency order, and inverting that
 * — even with a type-only import, which still needs the workspace dependency
 * and the TypeScript project reference — for one interface is a cost this
 * package has already declined once. Every other cross-package contract in this
 * directory is mirrored the same way (`events.ts`, `specialties.ts`,
 * `taxonomy.ts`): the DB owns the column, `@ds/schemas` owns the rule.
 *
 * Divergence is caught where it matters rather than by the compiler here: the
 * only writer is the intake endpoint, which assembles this value exclusively
 * through the schema's own `toCongressSignUpAnswers` mapper and never by hand.
 */
export interface RegistrationAnswers {
  surname: string;
  firstName: string;
  // `| undefined` explicitly: under `exactOptionalPropertyTypes` an optional
  // Zod field infers `string | undefined`, and without it the contract's own
  // answers object is not assignable to this mirror at the writer (044 EARS-5).
  patronymic?: string | undefined;
  email: string;
  /** FK-by-value into `specialties_minzdrav.id`; never free text (EARS-3). */
  specialtyId: string;
  workplace: string;
  city: string;
  region: string;
  /** Exactly as the participant typed it (EARS-29). */
  contactPhone: string;
  /** The E.164 comparison key derived from it (EARS-29, EARS-30). */
  contactPhoneNormalised: string;
}

/**
 * 044 EARS-12 — the outcome of the congress confirmation-email dispatch.
 *
 * Two values and no third: a dispatch either reached the relay chain's
 * acceptance (`sent`) or was rejected after failover (`failed`). There is no
 * `pending` member, because the column is NULLABLE and `NULL` already carries
 * that meaning precisely — see the column's own comment. A `pending` enum value
 * would need a writer that sets it before the send and a reader that can tell
 * «pending since a second ago» from «pending since the process died», which is
 * an outbox; 044 deliberately has none (design §Mail failure).
 *
 * A SEPARATE type from `record_status` and from `events.state` on the #1278
 * precedent: this axis is «did one email leave the building», not the row's
 * presence and not a domain state machine.
 */
export const confirmationMailStatus = pgEnum("confirmation_mail_status", [
  "sent",
  "failed",
]);

/**
 * 044 EARS-35 — where a registration came from (044 design §Data model).
 *
 * `site` — the congress-site form; `desk` — a registrar's manual entry at the
 * congress desk; `platform` — a signed-in doctor registering from the feed
 * (EARS-16), which writes nothing and takes the column default. Both `site` and
 * `desk` are written by the ONE congress intake use-case, never by two.
 */
export const INTAKE_ORIGINS = ["site", "desk", "platform"] as const;
export type IntakeOrigin = (typeof INTAKE_ORIGINS)[number];

/**
 * The old platform's attendance verdict of a registration (Bubble
 * `user_events` status; ADR-0016 design §5).
 */
export const legacyAttendanceStatus = pgEnum("legacy_attendance_status", [
  "registered",
  "attended",
  "completed",
]);

export const registrations = pgTable(
  "registrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** FK users.id (003 UserMirror) — the registering doctor_guest. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** FK events.id (004/007 read model) — the event registered for. */
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    /** Canonical UTC instant the registration was recorded. */
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * #1278 retained-row lifecycle (§3.6). `active` is a live registration;
     * `retired` + `deleted_at` is the shape a cancellation would write. No
     * writer sets `retired` today — wave 1 has no cancel command (owner
     * decision) — so every row is `active`; the columns exist so cancellation is
     * an ordinary transition when it lands, not a reshape.
     */
    recordStatus: recordStatus("record_status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * 044 EARS-5 — the congress sign-up answers (044 design §Data model).
     *
     * NULLABLE, and the nullability is the decision, not a convenience. `null`
     * means «platform-origin row»: a signed-in doctor registering from the feed
     * (EARS-16) submits no answers at all, and the roster renders that row from
     * the account's own profile instead. A NOT NULL column defaulting to `{}`
     * would erase exactly that distinction — every platform-origin row would
     * read as a participant who answered nothing.
     *
     * The value carries surname, first name, optional patronymic, email, the
     * `specialties_minzdrav` id (the «Другое / не медицинский работник» row
     * included — it is an ordinary row), workplace, city, region, and the
     * contact phone TWICE: as the participant typed it and normalised
     * (EARS-29). The normalised copy is what the read-time «возможный дубль»
     * marker of EARS-30 groups on; keeping it in the payload rather than in its
     * own column keeps the answer sheet one object and the marker derived.
     * Neither phone is ever written to `users.phone`, which is UNIQUE and a
     * login identifier.
     */
    answers: jsonb("answers").$type<RegistrationAnswers | null>(),
    /**
     * 044 EARS-12 — the recorded outcome of the confirmation email for THIS
     * registration, and the instant it was recorded.
     *
     * NULLABLE, and both meanings of `NULL` are deliberate: a platform-origin
     * row (EARS-16, a signed-in doctor registering from the feed) is never owed
     * a congress confirmation and stays `NULL` for all time, and a congress row
     * is `NULL` only in the window between the commit and the off-response-path
     * dispatch resolving. Defaulting to a `pending` value would make those two
     * facts indistinguishable and would promise a sweeper that re-reads them;
     * 044 has no outbox and no scheduled sweep (design §Mail failure).
     *
     * The pair is what the resubmission path decides on: `failed` re-dispatches
     * and overwrites, `sent` sends no second email (EARS-12), and the roster
     * reads the same two columns to show the registrar the mail state. Written
     * ONLY after the account/registration/consent transaction has committed, so
     * a send outcome can never roll a registration back (EARS-11).
     */
    confirmationMailStatus: confirmationMailStatus("confirmation_mail_status"),
    confirmationMailAt: timestamp("confirmation_mail_at", {
      withTimezone: true,
    }),
    /**
     * 044 EARS-12 — whether the congress intake CREATED the account this
     * registration hangs off, recorded at the moment it happened.
     *
     * The confirmation email carries one of two paragraphs — «мы завели вам
     * аккаунт» or «войдите в существующий» — and which one is right is a fact
     * about THIS registration's first submission, not about the state of the
     * IdP at the instant some later dispatch runs. A resubmission after a
     * `failed` outcome finds the account already there (the first submission
     * created it), so deciding the paragraph from the current call would send
     * the existing-account text to a participant whose account this very intake
     * had minted. Storing the fact on the row is what makes the re-sent message
     * identical to the one that failed.
     *
     * NULLABLE, and `NULL` is the platform-origin row (EARS-16, a signed-in
     * doctor registering from the feed): no congress intake ran, no confirmation
     * email is owed, and no paragraph has to be chosen. Those rows are never
     * dispatched to.
     *
     * Written inside the account transaction by the intake's callback, and
     * `ON CONFLICT DO NOTHING` on the registration insert keeps the FIRST
     * submission's value for all time (EARS-8) — the same rule that freezes the
     * answers and the registration instant.
     */
    accountCreatedByIntake: boolean("account_created_by_intake"),
    /**
     * 044 EARS-35 — the origin of this registration ({@link IntakeOrigin}).
     *
     * `NOT NULL DEFAULT 'platform'`: the signed-in platform path (EARS-16) writes
     * nothing and takes the default; the congress intake writes `site` or
     * `desk`. `NULL` is not a state — migration 0040 backfilled every older row
     * (`site` where `answers IS NOT NULL`, since only the site intake has ever
     * written answers, `platform` for the rest) before the constraint was set.
     * Frozen with the rest of the row by `ON CONFLICT DO NOTHING` (EARS-8): the
     * FIRST intake that registered the pair is its origin.
     */
    intakeOrigin: text("intake_origin")
      .$type<IntakeOrigin>()
      .notNull()
      .default("platform"),
    /**
     * The old platform's attendance evidence of a migrated registration
     * (mapping register, #4491): its verdict ({@link legacyAttendanceStatus})
     * and the doctor's watched minutes. The only attendance evidence outside
     * the `views_logs` ping window and on offline events, and the sponsor-report
     * minutes (006 US-3/US-4) for broadcasts before 2024-02-06 and after
     * 2025-12-30. Written only by the old-platform migration; NULL on every
     * DS-native registration and where the old platform recorded none.
     */
    legacyAttendanceStatus: legacyAttendanceStatus("legacy_attendance_status"),
    legacyWatchedMin: integer("legacy_watched_min"),
  },
  (table) => [
    // The one-registration invariant (EARS-3, ADR-0003 §5): at most one
    // registration per (doctor, event). The `ON CONFLICT (user_id, event_id) DO
    // NOTHING` upsert in the repository keys on exactly this constraint.
    unique("registrations_user_id_event_id_unique").on(
      table.userId,
      table.eventId,
    ),
    check(
      "registrations_retired_iff_deleted",
      sql`(${table.recordStatus} = 'retired') = (${table.deletedAt} IS NOT NULL)`,
    ),
    // §3.6 rule 3: the roster and the `EventRegistrationState` flip both read
    // only live registrations, so the active-row path gets its own partial
    // index — predicated on `record_status = 'active'`, the exact expression a
    // reader must use for the planner to pick the index up (a `deleted_at IS
    // NULL` predicate is equivalent only through the CHECK, which the planner
    // does not consult).
    check(
      "registrations_intake_origin_check",
      sql`${table.intakeOrigin} IN ('site', 'desk', 'platform')`,
    ),
    check(
      "registrations_legacy_watched_min_non_negative",
      sql`${table.legacyWatchedMin} >= 0`,
    ),
    index("registrations_active_event_idx")
      .on(table.eventId)
      .where(sql`${table.recordStatus} = 'active'`),
  ],
);

export type Registration = typeof registrations.$inferSelect;
export type NewRegistration = typeof registrations.$inferInsert;
