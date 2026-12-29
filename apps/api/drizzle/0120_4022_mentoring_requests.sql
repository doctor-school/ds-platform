CREATE TYPE "public"."learning_mentoring_request_state" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TABLE "learning_mentoring_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"school_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" "learning_mentoring_request_state" DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learning_mentoring_requests" ADD CONSTRAINT "learning_mentoring_requests_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_mentoring_requests" ADD CONSTRAINT "learning_mentoring_requests_school_id_learning_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."learning_schools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "learning_mentoring_requests_open_key" ON "learning_mentoring_requests" USING btree ("person_id","school_id") WHERE "learning_mentoring_requests"."state" = 'open';--> statement-breakpoint
CREATE INDEX "learning_mentoring_requests_school_idx" ON "learning_mentoring_requests" USING btree ("school_id","state","requested_at");--> statement-breakpoint
-- 010 EARS-1, EARS-7: every write of a request is in the ledger. The row holds no
-- personal data beside the link to the account, so `audit_pd_columns()` is unchanged.
CREATE TRIGGER learning_mentoring_requests_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_mentoring_requests" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
-- 023 EARS-16 — the `school.mentoringEligibility` setting's platform seed
-- (`course-done`), the value LEARNING_PLATFORM_SEED of
-- packages/learning/src/rules/seed.ts holds. Every other key of the row stays.
UPDATE "learning_rule_layers"
SET "values" = "values" || '{"school.mentoringEligibility":"course-done"}'::jsonb,
	"version" = "version" + 1,
	"updated_at" = now()
WHERE "scope_kind" = 'platform' AND "scope_id" = 'platform' AND NOT ("values" ? 'school.mentoringEligibility');
