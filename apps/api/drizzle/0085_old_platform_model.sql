CREATE TYPE "public"."user_contact_kind" AS ENUM('email', 'phone');--> statement-breakpoint
CREATE TYPE "public"."user_gender" AS ENUM('female', 'male');--> statement-breakpoint
CREATE TYPE "public"."legacy_attendance_status" AS ENUM('registered', 'attended', 'completed');--> statement-breakpoint
ALTER TYPE "public"."doctor_specialty_role" ADD VALUE 'additional';--> statement-breakpoint
ALTER TYPE "public"."old_platform_consent_source" ADD VALUE 'intake-2024';--> statement-breakpoint
CREATE TABLE "user_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "user_contact_kind" NOT NULL,
	"value" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_contacts_user_id_kind_value_unique" UNIQUE("user_id","kind","value")
);
--> statement-breakpoint
CREATE TABLE "user_workplaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_workplaces_user_id_position_unique" UNIQUE("user_id","position"),
	CONSTRAINT "user_workplaces_position_non_negative" CHECK ("user_workplaces"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "nmo_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"credits" integer,
	"issued_on" date,
	"event_id" uuid,
	"event_title" text,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nmo_codes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP CONSTRAINT "old_platform_people_old_id_present";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "patronymic" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender" "user_gender";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "positions" text[];--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "associations" text[];--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "social_links" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_key" text;--> statement-breakpoint
ALTER TABLE "registrations" ADD COLUMN "legacy_attendance_status" "legacy_attendance_status";--> statement-breakpoint
ALTER TABLE "registrations" ADD COLUMN "legacy_watched_min" integer;--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD COLUMN "intake_table" text;--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD COLUMN "intake_row_id" text;--> statement-breakpoint
ALTER TABLE "user_contacts" ADD CONSTRAINT "user_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_workplaces" ADD CONSTRAINT "user_workplaces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nmo_codes" ADD CONSTRAINT "nmo_codes_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nmo_codes" ADD CONSTRAINT "nmo_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nmo_codes_user_idx" ON "nmo_codes" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_intake_row_unique" UNIQUE("intake_table","intake_row_id");--> statement-breakpoint
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_legacy_watched_min_non_negative" CHECK ("registrations"."legacy_watched_min" >= 0);--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_intake_pair" CHECK (("old_platform_people"."intake_table" IS NULL) = ("old_platform_people"."intake_row_id" IS NULL));--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_intake_table_check" CHECK ("old_platform_people"."intake_table" IN ('all_users', 'new_users', 'loose_users', 'exchange_datawebhookdata'));--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_old_id_present" CHECK ("old_platform_people"."webuser_id" IS NOT NULL OR "old_platform_people"."bubble_user_id" IS NOT NULL OR "old_platform_people"."intake_row_id" IS NOT NULL);--> statement-breakpoint
-- ── feature-010 PD registry (010 EARS-7, ADR-0009 §2.4) ─────────────────────
-- The ADR-0016 design §2.1 profile fields on `users`, the new contact /
-- workplace tables, the old-platform person keys, the legacy attendance of a
-- registration and the НМО code with its holder are personal data: masked in audit diffs. Mirrors
-- `AUDIT_PD_COLUMNS` (packages/db/src/audit.ts); the parity e2e asserts both.
CREATE OR REPLACE FUNCTION audit_pd_columns(p_table text) RETURNS text[] AS $$
  SELECT CASE p_table
    WHEN 'users' THEN ARRAY['email', 'phone', 'display_name', 'patronymic', 'gender', 'city', 'positions', 'associations', 'social_links', 'avatar_key']
    WHEN 'user_contacts' THEN ARRAY['value']
    WHEN 'user_workplaces' THEN ARRAY['title']
    WHEN 'old_platform_people' THEN ARRAY['webuser_id', 'bubble_user_id', 'intake_row_id']
    WHEN 'nmo_codes' THEN ARRAY['code', 'user_id']
    WHEN 'consent_records' THEN ARRAY['user_id']
    WHEN 'registrations' THEN ARRAY['answers', 'legacy_attendance_status', 'legacy_watched_min']
    WHEN 'congress_submissions' THEN ARRAY['authors']
    WHEN 'learning_feedback' THEN ARRAY['text']
    WHEN 'applications' THEN ARRAY['payload', 'contact', 'subject_line']
    WHEN 'application_notes' THEN ARRAY['body']
    ELSE ARRAY[]::text[]
  END;
$$ LANGUAGE sql IMMUTABLE;
--> statement-breakpoint
-- ── feature-010 audit attachment (010 EARS-8) ──────────────────────────────
CREATE TRIGGER user_contacts_audit AFTER INSERT OR UPDATE OR DELETE
  ON "user_contacts" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER user_workplaces_audit AFTER INSERT OR UPDATE OR DELETE
  ON "user_workplaces" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER nmo_codes_audit AFTER INSERT OR UPDATE OR DELETE
  ON "nmo_codes" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
