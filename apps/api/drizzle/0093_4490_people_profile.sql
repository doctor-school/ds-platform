CREATE TYPE "public"."user_gender" AS ENUM('female', 'male');--> statement-breakpoint
CREATE TYPE "public"."user_contact_kind" AS ENUM('email', 'phone');--> statement-breakpoint
CREATE TYPE "public"."user_contact_source" AS ENUM('migration');--> statement-breakpoint
ALTER TYPE "public"."doctor_specialty_role" ADD VALUE 'additional';--> statement-breakpoint
CREATE TABLE "user_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "user_contact_kind" NOT NULL,
	"value" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"source" "user_contact_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_contacts_user_id_kind_value_unique" UNIQUE("user_id","kind","value")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "surname" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "first_name" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "patronymic" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gender" "user_gender";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "settlement_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "settlement_source_text" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "social_links" jsonb;--> statement-breakpoint
ALTER TABLE "user_contacts" ADD CONSTRAINT "user_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- ── feature-010 PD registry (010 EARS-7, ADR-0009 §2.4) ─────────────────────
-- The ADR-0016 design §2.1 profile columns, the 046 birth date and the value of
-- an additional contact are personal data: masked in audit diffs. Mirrors
-- `AUDIT_PD_COLUMNS` (packages/db/src/audit.ts); the parity e2e asserts both.
CREATE OR REPLACE FUNCTION audit_pd_columns(p_table text) RETURNS text[] AS $$
  SELECT CASE p_table
    WHEN 'users' THEN ARRAY['email', 'phone', 'display_name', 'birth_date', 'surname', 'first_name', 'patronymic', 'gender', 'settlement_id', 'settlement_source_text', 'social_links']
    WHEN 'user_contacts' THEN ARRAY['value']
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
-- ── feature-010 audit attachment (010 EARS-8) ──────────────────────────────
CREATE TRIGGER user_contacts_audit AFTER INSERT OR UPDATE OR DELETE
  ON "user_contacts" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
