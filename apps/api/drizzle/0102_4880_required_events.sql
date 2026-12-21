-- 024 (#4880): required events of a course (024-design 13.4).
--
-- `audit_ledger` is partitioned: an index on the parent is created on every
-- partition, present and future. CONCURRENTLY is not possible on a partitioned
-- parent; the plain build blocks ledger writes for its duration. It goes first,
-- so the learning tables are not locked while it builds.
--
-- Rollback: the previous code runs on this schema. It ignores `subject` and the
-- requirements, so WHILE it runs a required event holds no course, and a
-- «require again» of the required events re-judges the kept credits of the
-- course's lessons too, as one of the course's settings would.
CREATE INDEX "audit_ledger_event_replacement_idx" ON "audit_ledger" USING btree (("metadata"->>'aggregateId'),("metadata"->>'replacementEventId')) WHERE "audit_ledger"."event_type" = 'event.replacement_marked';--> statement-breakpoint
ALTER TABLE "learning_lesson_events" ADD COLUMN "substitute_for_id" uuid;--> statement-breakpoint
ALTER TABLE "learning_rule_changes" ADD COLUMN "subject" text DEFAULT 'settings' NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_lesson_events" ADD CONSTRAINT "learning_lesson_events_substitute_for_id_learning_lesson_events_id_fk" FOREIGN KEY ("substitute_for_id") REFERENCES "public"."learning_lesson_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_lesson_events" ADD CONSTRAINT "learning_lesson_events_substitute" CHECK ("learning_lesson_events"."substitute_for_id" IS NULL OR ("learning_lesson_events"."participation" = 'required' AND "learning_lesson_events"."substitute_for_id" <> "learning_lesson_events"."id"));--> statement-breakpoint
ALTER TABLE "learning_rule_changes" ADD CONSTRAINT "learning_rule_changes_subject" CHECK ("learning_rule_changes"."subject" IN ('settings', 'required-events'));
