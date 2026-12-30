CREATE TYPE "public"."participation_outcome_basis" AS ENUM('computed', 'migrated', 'corrected-manually');--> statement-breakpoint
CREATE TABLE "participation_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"registration_id" uuid NOT NULL,
	"attended" boolean NOT NULL,
	"minutes" integer,
	"completed" boolean NOT NULL,
	"basis" "participation_outcome_basis" NOT NULL,
	"rule_version" integer,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "participation_outcomes_registration_id_unique" UNIQUE("registration_id"),
	CONSTRAINT "participation_outcomes_completed_attended" CHECK ("participation_outcomes"."attended" OR NOT "participation_outcomes"."completed"),
	CONSTRAINT "participation_outcomes_minutes_nonnegative" CHECK ("participation_outcomes"."minutes" >= 0),
	CONSTRAINT "participation_outcomes_rule_version_positive" CHECK ("participation_outcomes"."rule_version" >= 1),
	CONSTRAINT "participation_outcomes_rule_version_by_basis" CHECK (CASE "participation_outcomes"."basis" WHEN 'computed' THEN "participation_outcomes"."rule_version" IS NOT NULL WHEN 'migrated' THEN "participation_outcomes"."rule_version" IS NULL ELSE true END)
);
--> statement-breakpoint
ALTER TABLE "participation_outcomes" ADD CONSTRAINT "participation_outcomes_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- 010 EARS-1: every write of an outcome is in the ledger. The row holds a link to
-- a registration, two flags and numbers, so `audit_pd_columns()` is unchanged.
CREATE TRIGGER participation_outcomes_audit AFTER INSERT OR UPDATE OR DELETE
  ON "participation_outcomes" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
