-- ADR-0016 design 2.1 (#4607): the doctor's workplaces, linked to the medical
-- organisation reference book.
CREATE TYPE "public"."doctor_workplace_match_status" AS ENUM('unmatched', 'matched');--> statement-breakpoint
CREATE TYPE "public"."doctor_workplace_source" AS ENUM('doctor', 'migration');--> statement-breakpoint
CREATE TABLE "doctor_workplaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doctor_id" uuid NOT NULL,
	"med_organisation_id" uuid,
	"source_text" text,
	"position" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"source" "doctor_workplace_source" NOT NULL,
	"match_status" "doctor_workplace_match_status" DEFAULT 'unmatched' NOT NULL,
	"status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doctor_workplaces_matched_iff_linked" CHECK (("doctor_workplaces"."match_status" = 'matched') = ("doctor_workplaces"."med_organisation_id" IS NOT NULL)),
	CONSTRAINT "doctor_workplaces_says_something" CHECK ("doctor_workplaces"."med_organisation_id" IS NOT NULL OR length(btrim(coalesce("doctor_workplaces"."source_text", ''))) > 0 OR length(btrim(coalesce("doctor_workplaces"."position", ''))) > 0),
	CONSTRAINT "doctor_workplaces_period_ordered" CHECK ("doctor_workplaces"."valid_from" IS NULL OR "doctor_workplaces"."valid_to" IS NULL OR "doctor_workplaces"."valid_from" <= "doctor_workplaces"."valid_to"),
	CONSTRAINT "doctor_workplaces_retired_iff_deleted" CHECK (("doctor_workplaces"."status" = 'retired') = ("doctor_workplaces"."deleted_at" IS NOT NULL)),
	CONSTRAINT "doctor_workplaces_version_positive" CHECK ("doctor_workplaces"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "doctor_workplaces" ADD CONSTRAINT "doctor_workplaces_doctor_id_users_id_fk" FOREIGN KEY ("doctor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doctor_workplaces" ADD CONSTRAINT "doctor_workplaces_med_organisation_id_med_organisations_id_fk" FOREIGN KEY ("med_organisation_id") REFERENCES "public"."med_organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "doctor_workplaces_primary_active_uniq" ON "doctor_workplaces" USING btree ("doctor_id") WHERE "doctor_workplaces"."status" = 'active' AND "doctor_workplaces"."is_primary";--> statement-breakpoint
CREATE INDEX "doctor_workplaces_doctor_idx" ON "doctor_workplaces" USING btree ("doctor_id");--> statement-breakpoint
CREATE INDEX "doctor_workplaces_med_organisation_idx" ON "doctor_workplaces" USING btree ("med_organisation_id");--> statement-breakpoint
-- Where a doctor works and as what is personal data: masked in audit diffs (010
-- EARS-7). Mirrors `AUDIT_PD_COLUMNS` (packages/db/src/audit.ts); the parity e2e
-- asserts both.
CREATE OR REPLACE FUNCTION audit_pd_columns(p_table text) RETURNS text[] AS $$
  SELECT CASE p_table
    WHEN 'users' THEN ARRAY['email', 'phone', 'display_name', 'birth_date', 'surname', 'first_name', 'patronymic', 'gender', 'settlement_id', 'settlement_source_text', 'social_links']
    WHEN 'user_contacts' THEN ARRAY['value']
    WHEN 'doctor_workplaces' THEN ARRAY['med_organisation_id', 'source_text', 'position']
    WHEN 'consent_records' THEN ARRAY['user_id']
    WHEN 'registrations' THEN ARRAY['answers']
    WHEN 'congress_submissions' THEN ARRAY['authors']
    WHEN 'learning_feedback' THEN ARRAY['text']
    WHEN 'applications' THEN ARRAY['payload', 'contact', 'subject_line']
    WHEN 'application_notes' THEN ARRAY['body']
    ELSE ARRAY[]::text[]
  END;
$$ LANGUAGE sql IMMUTABLE;
--> statement-breakpoint
CREATE TRIGGER doctor_workplaces_audit AFTER INSERT OR UPDATE OR DELETE
  ON "doctor_workplaces" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
