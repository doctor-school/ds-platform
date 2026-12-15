-- 010 (#4775): the product reads of the audit ledger get an index, and the
-- old-platform crosswalk leaves the row-change capture (010-design 5 and 7).
--
-- `audit_ledger` is partitioned: an index on the parent is created on every
-- partition, present and future. CONCURRENTLY is not possible on a partitioned
-- parent; the plain build blocks ledger writes for its duration.
CREATE INDEX "audit_ledger_subject_event_idx" ON "audit_ledger" USING btree ("subject_id","event_type" text_pattern_ops,"created_at") WHERE "audit_ledger"."subject_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_ledger_congress_submission_idx" ON "audit_ledger" USING btree (("metadata"->'pk'->>'id'),"created_at") WHERE "audit_ledger"."metadata"->>'table' = 'congress_submissions';--> statement-breakpoint
CREATE INDEX "audit_ledger_registration_attendance_idx" ON "audit_ledger" USING btree (("metadata"->'pk'->>'registration_id'),"created_at") WHERE "audit_ledger"."metadata"->>'table' = 'registration_attendance';--> statement-breakpoint
-- A crosswalk row is itself the record of the import that wrote it, so its
-- trail rows only grew the ledger (`AUDIT_CAPTURE_ALLOWLIST`, packages/db).
-- Trail rows already written stay: the ledger is append-only.
DROP TRIGGER "migration_crosswalk_audit" ON "migration_crosswalk";
