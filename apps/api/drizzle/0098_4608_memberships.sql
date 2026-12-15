-- ADR-0016 design 2.4 (#4608): the person-organisation link, and 2.3: the kind
-- «professional association».
CREATE TYPE "public"."membership_role" AS ENUM('admin', 'investor-representative', 'medical-representative', 'finance', 'association-member');--> statement-breakpoint
CREATE TYPE "public"."membership_source" AS ENUM('organisation', 'doctor', 'migration');--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"organisation_id" uuid,
	"role_in_organisation" "membership_role" NOT NULL,
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"source" "membership_source" NOT NULL,
	"source_text" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_organisation_or_source_text" CHECK ("memberships"."organisation_id" IS NOT NULL OR ("memberships"."role_in_organisation" = 'association-member' AND length(btrim(coalesce("memberships"."source_text", ''))) > 0)),
	CONSTRAINT "memberships_source_text_association_only" CHECK ("memberships"."source_text" IS NULL OR "memberships"."role_in_organisation" = 'association-member'),
	CONSTRAINT "memberships_period_ordered" CHECK ("memberships"."valid_from" IS NULL OR "memberships"."valid_to" IS NULL OR "memberships"."valid_from" <= "memberships"."valid_to"),
	CONSTRAINT "memberships_revoked_by_needs_revoked_at" CHECK ("memberships"."revoked_by" IS NULL OR "memberships"."revoked_at" IS NOT NULL),
	CONSTRAINT "memberships_version_positive" CHECK ("memberships"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_staff_active_uniq" ON "memberships" USING btree ("person_id") WHERE "memberships"."revoked_at" IS NULL AND "memberships"."role_in_organisation" <> 'association-member';--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_person_organisation_role_active_uniq" ON "memberships" USING btree ("person_id","organisation_id","role_in_organisation") WHERE "memberships"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "memberships_person_idx" ON "memberships" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "memberships_organisation_idx" ON "memberships" USING btree ("organisation_id");--> statement-breakpoint
-- Which organisation or association a person belongs to is personal data: masked
-- in audit diffs (010 EARS-7). Mirrors `AUDIT_PD_COLUMNS`
-- (packages/db/src/audit.ts); the parity e2e asserts both.
CREATE OR REPLACE FUNCTION audit_pd_columns(p_table text) RETURNS text[] AS $$
  SELECT CASE p_table
    WHEN 'users' THEN ARRAY['email', 'phone', 'display_name', 'birth_date', 'surname', 'first_name', 'patronymic', 'gender', 'settlement_id', 'settlement_source_text', 'social_links']
    WHEN 'user_contacts' THEN ARRAY['value']
    WHEN 'doctor_workplaces' THEN ARRAY['med_organisation_id', 'source_text', 'position']
    WHEN 'memberships' THEN ARRAY['organisation_id', 'source_text']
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
CREATE TRIGGER memberships_audit AFTER INSERT OR UPDATE OR DELETE
  ON "memberships" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
--> statement-breakpoint
-- Operators add kinds themselves, so a row of this slug or active title may
-- already be there: it stays as it is.
INSERT INTO "organisation_roles" ("id", "slug", "title") VALUES
  ('03200000-0000-4000-8000-000000000004', 'professional-association', 'Профессиональная ассоциация')
  ON CONFLICT DO NOTHING;
