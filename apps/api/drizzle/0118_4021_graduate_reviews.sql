CREATE TYPE "public"."learning_review_state" AS ENUM('pending', 'published', 'rejected');--> statement-breakpoint
CREATE TABLE "learning_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"stars" integer NOT NULL,
	"text" text NOT NULL,
	"state" "learning_review_state" DEFAULT 'pending' NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"moderated_by_sub" text,
	"moderated_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "learning_reviews_person_course_key" UNIQUE("person_id","course_id"),
	CONSTRAINT "learning_reviews_stars" CHECK ("learning_reviews"."stars" BETWEEN 1 AND 5),
	CONSTRAINT "learning_reviews_moderated" CHECK (("learning_reviews"."state" = 'pending') = ("learning_reviews"."moderated_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "learning_reviews" ADD CONSTRAINT "learning_reviews_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_reviews" ADD CONSTRAINT "learning_reviews_course_id_learning_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."learning_courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_reviews_course_state_idx" ON "learning_reviews" USING btree ("course_id","state","moderated_at");--> statement-breakpoint
CREATE INDEX "learning_reviews_state_submitted_idx" ON "learning_reviews" USING btree ("state","submitted_at");--> statement-breakpoint
-- 010 EARS-1, EARS-7: every write of a review is in the ledger; its free text is
-- masked there. Mirrors `AUDIT_PD_COLUMNS` (packages/db/src/audit.ts); the parity
-- e2e asserts both.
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
    WHEN 'learning_reviews' THEN ARRAY['text']
    WHEN 'applications' THEN ARRAY['payload', 'contact', 'subject_line']
    WHEN 'application_notes' THEN ARRAY['body']
    ELSE ARRAY[]::text[]
  END;
$$ LANGUAGE sql IMMUTABLE;--> statement-breakpoint
CREATE TRIGGER learning_reviews_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_reviews" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
