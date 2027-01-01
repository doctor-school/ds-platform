// 010 — Universal edit audit: the TS-side mirror of the trigger's data
// registries (010-design §5). The SQL source of truth for masking lives in the
// `audit_pd_columns()` function (migration 0013_universal_edit_audit.sql);
// this mirror is what the coverage guard (EARS-8) and the parity e2e read —
// the e2e asserts SQL ⇄ TS agreement so the two cannot drift silently.

/**
 * PD-column registry (EARS-7, ADR-0009 §2.4): per PD-bearing table, the columns
 * whose values are masked out of audit diffs (`{masked: true}`, no old/new).
 * As-built PD-bearing tables: `users`, `user_contacts` (ADR-0016 design §2.1:
 * `value`, a person's additional e-mail or phone), `doctor_workplaces` (§2.1:
 * where a doctor works and as what), `memberships` (§2.4: which organisation or
 * association a person belongs to), `consent_records`,
 * `registrations`, `congress_submissions` (046: `authors`),
 * `learning_feedback` (024: `text`,
 * the doctor's free-text comment on a step — it can carry anything the doctor
 * types, names and contacts included), `learning_reviews` (023: `text`, the
 * doctor's free-text review of a course), `applications` / `application_notes`
 * (033: the request content, contact, subject line and the team's notes); a
 * future table the ADR-0009 retention matrix classifies as PD-bearing is added
 * here AND in a migration regenerating `audit_pd_columns()`.
 *
 * `users.zitadel_sub` is deliberately NOT listed — the opaque Zitadel `sub` is
 * not PD per the as-built ledger contract (010-requirements → Constraints).
 *
 * `registrations` joined the registry with the 044 `answers` column (#2296):
 * the congress answer sheet carries a participant's surname, patronymic, phone
 * (twice) and email inside one jsonb value, so the table crossed from
 * «FK-only, no denormalized PII» to PD-bearing the moment the column landed.
 * Only `answers` is masked — the row's own `user_id` / `event_id` / timestamps
 * are the structural facts the ledger exists to answer, and masking them would
 * erase the diff without protecting anything (the 012-design §6 reasoning).
 */
export const AUDIT_PD_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  users: [
    "email",
    "phone",
    "display_name",
    "birth_date",
    "surname",
    "first_name",
    "patronymic",
    "gender",
    "settlement_id",
    "settlement_source_text",
    "social_links",
  ],
  user_contacts: ["value"],
  doctor_workplaces: ["med_organisation_id", "source_text", "position"],
  memberships: ["organisation_id", "source_text"],
  consent_records: ["user_id"],
  registrations: ["answers"],
  congress_submissions: ["authors"],
  learning_feedback: ["text"],
  learning_reviews: ["text"],
  // 033 EARS-25: the application queue — the request content, the no-account
  // contact and the admin subject line; a note may name the applicant.
  applications: ["payload", "contact", "subject_line"],
  application_notes: ["body"],
};

/**
 * Capture allowlist (EARS-8 seed, 010-design §5): schema tables that carry NO
 * audit trigger, each with its recorded rationale. Everything else in the
 * `packages/db` schema is trigger-attached by migration; the EARS-8 coverage
 * guard (#1089) turns CI red for any table in neither set.
 */
export const AUDIT_CAPTURE_ALLOWLIST: readonly {
  table: string;
  rationale: string;
}[] = [
  {
    table: "audit_ledger",
    rationale: "recursion — the ledger cannot audit itself (010-design §5)",
  },
  {
    table: "idempotency_keys",
    rationale:
      "technical request-dedup cache, no domain truth (010-design §5; 012-design §6 — one of the exact two taxonomy technical exclusions, retained-lifecycle tested)",
  },
  {
    table: "media_cleanup_jobs",
    rationale:
      "technical object-cleanup coordination table, no domain truth — feature 010 audits the DOMAIN media-ref mutation that creates the job (012-design §5.1/§6; the second and last taxonomy technical exclusion)",
  },
  {
    table: "files",
    rationale:
      "the ADR-0016 design §2.21 stored files — a row describes one object and is written only with the link of its owner row, whose audit entry already records who set or changed the file; the storage key and source address of an old upload can hold a person's name and must leave no copy in the ledger (010-design §5)",
  },
  {
    table: "presence_beats",
    rationale:
      "append-only telemetry stream, itself an event log — auditing would duplicate the stream 1:1 with no WHO/WHAT gain (010-design §5)",
  },
  {
    table: "event_poll_votes",
    rationale:
      "the 052 poll votes — append-only, one final row per account and poll, itself the record of who voted and when; auditing would duplicate it 1:1 (052-design «Endpoints and access»)",
  },
  {
    table: "event_poll_vote_options",
    rationale:
      "the options of a 052 poll vote — append-only and written only with their vote, so the pair is itself the record of who voted for what; auditing would duplicate it 1:1 (052-design «Endpoints and access»)",
  },
  {
    table: "points_postings",
    rationale:
      "the 025 attention-points ledger itself — append-only double-entry postings (UPDATE/DELETE refused by trigger, 025 EARS-27), each row already the WHO/WHAT/WHEN record of one domain fact; auditing would duplicate the ledger 1:1 (the audit_ledger recursion argument, 010-design §5)",
  },
  {
    table: "message_log",
    rationale:
      "the ADR-0016 design §2.22 outgoing-message log — each row is itself the record of one message sent (what, to whom, when, with what result), written by the platform's own send path or a migration run and never edited; auditing would duplicate it 1:1. The one UPDATE is the ADR-0009 account erasure, which nulls the provider message id and must leave no copy behind (010-design §5)",
  },
  {
    table: "learning_facts",
    rationale:
      "the 024 learning progress facts — append-only (UPDATE/DELETE refused by trigger, 024 EARS-10; only the ADR-0009 erasure re-pointing of person_id passes), each row already the WHO/WHAT/WHEN record of one doctor's progress event; auditing would duplicate it 1:1",
  },
  {
    table: "learning_node_status",
    rationale:
      "the 024 rebuildable status projection (024 EARS-11) — derived state recomputed from learning_facts and the audited rule layers on every write; no domain truth of its own, so its churn would only duplicate the facts that cause it",
  },
  {
    table: "points_facts",
    rationale:
      "the 025 engine's fact journal — one INSERT-only row per accepted fact with its evaluation trace (UPDATE/DELETE refused by trigger, 025 EARS-40; only the ADR-0009 erasure re-pointing of person_id passes), written in the transaction of that fact's postings; it is itself the WHO/WHAT/WHEN record of the fact, so auditing would duplicate it 1:1",
  },
  {
    table: "points_posting_keys",
    rationale:
      "the 025 ledger's append-only dedupe index — one INSERT-only row per fact (UPDATE/DELETE refused by trigger, 025 EARS-4), written in the same transaction as that fact's postings and carrying no state the postings do not; auditing would duplicate the ledger 1:1",
  },
  {
    table: "sign_in_host_records",
    rationale:
      "ephemeral sign-in-host session state (003 EARS-64), no domain truth: every row is an encrypted Zitadel session handle that lives at most 30 days and is replaced, deleted on mismatch/sign-out or purged when expired — auditing it would copy bearer envelopes into the 3-year ledger; the credential step itself is already in auth_audit (LoginSucceeded)",
  },
  {
    table: "telegram_update_cursor",
    rationale:
      "operational poller state of the 048 Telegram long poll, no domain truth (048-design «Offset», EARS-24/25/31): one row per bot holding the getUpdates `next_offset`, `polled_at` and the failing-update mark, advanced by the poller on every answered poll — no editor or administrator writes it, so the ledger's «which principal changed this» has no answer and auditing every offset advance would be pure churn (the idempotency_keys / presence_beats argument, 010-design §5); the feed entries the poll writes are what an editor acts on",
  },
  {
    table: "feed_vk_call_months",
    rationale:
      "operational call counter of the 048 VK connector, no domain truth (048-design «Call budget (slice 3)», EARS-44/51): one row per calendar month incremented by the VK API client on every outbound call — no editor or administrator writes it, so the ledger's «which principal changed this» has no answer and auditing every increment would be pure churn (the telegram_update_cursor argument, 010-design §5)",
  },
  {
    table: "event_kinescope_broadcasts",
    rationale:
      "the 007 record of a Kinescope broadcast — worker state: every sweep pass writes its lease, and the row itself carries who created it and when; the stream change it leads to is audited on `stream_config`, and each showing of the key writes its own `event.stream_key_shown` row (007 EARS-31)",
  },
  {
    table: "learning_video_handoffs",
    rationale:
      "operational state of the 024 Kinescope handoff worker, no domain truth of its own (024-design §10.2/§10.3, EARS-47/49): the API's worker advances each row under a row lease on every sweep pass (every few minutes, also for 24 h after `done`) — auditing every lease and status poll would be pure churn (the telegram_update_cursor argument, 010-design §5). The staff writes around it are audited where they land: the upload itself on learning_video_masters (trigger) and the resulting source swap on learning_steps; each handoff row is kept as the durable per-attempt record (never deleted)",
  },
  {
    table: "specialties_minzdrav",
    rationale:
      "seeded reference book with NO actor write path — the only writer is the provenance-stamped boot seed (017-design §2), so every row change has the same WHO (the deploy) and the same WHY (the committed nomenclature order, already in git); no storefront or admin surface can mutate it, and 017 EARS-3 tests that absence. The ledger's question «which principal changed this and when» has no domain answer here (010-design §5)",
  },
  {
    table: "regions",
    rationale:
      "GAR reference book with NO actor write path (ADR-0016 design §2.15) — the only writer is the operator GAR loader (`pnpm gar:load`), so every row change has the same WHO (the load) and the same WHY (the Federal Tax Service's published GAR archive), and the load prints its own inserted / updated / retired report; no storefront or admin surface can mutate it (the API declares only a GET search). The specialties_minzdrav argument (010-design §5)",
  },
  {
    table: "settlements",
    rationale:
      "GAR reference book with NO actor write path (ADR-0016 design §2.15) — the only writer is the operator GAR loader (`pnpm gar:load`), whose whole-country run touches ~10^5 rows: every change has the same WHO (the load) and the same WHY (the published GAR archive), the load prints its own inserted / updated / retired report, and a retired row is stamped, never deleted; no storefront or admin surface can mutate it (the API declares only a GET search). The specialties_minzdrav argument (010-design §5)",
  },
  {
    table: "med_organisations",
    rationale:
      "FRMO reference book with NO actor write path (ADR-0016 design §2.16) — the only writer is the operator FRMO loader (`pnpm frmo:load`), whose first run writes ~10^5 rows: every change has the same WHO (the load) and the same WHY (the Ministry of Health's published FRMO register), the load prints its own inserted / updated / retired report, and a retired row is stamped, never deleted; no storefront or admin surface can mutate it (the API declares only a GET search). The specialties_minzdrav argument (010-design §5)",
  },
  {
    table: "migration_crosswalk",
    rationale:
      "provenance crosswalk of the old-platform migration (ADR-0016 design §2.20) — the writer is always a migration run, so the ledger rows it would add carry no actor; it is never re-pointed (a merge is recorded in the audited `merge_log`), and each row is itself the record of one carried source record (source key, target row, first and last run time), so auditing would duplicate it 1:1 and grow the ledger with every imported row. Accepted loss: a manual SQL correction of a row leaves no trace (010-design §5)",
  },
];
