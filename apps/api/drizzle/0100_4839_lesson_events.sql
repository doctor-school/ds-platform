-- 024 EARS-56 (#4839): an existing event as a part of a lesson.
CREATE TYPE "public"."learning_event_participation" AS ENUM('optional', 'required');--> statement-breakpoint
CREATE TABLE "learning_lesson_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lesson_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"participation" "learning_event_participation" DEFAULT 'optional' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_lesson_events_lesson_event_key" UNIQUE("lesson_id","event_id")
);
--> statement-breakpoint
ALTER TABLE "learning_lesson_events" ADD CONSTRAINT "learning_lesson_events_lesson_id_learning_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."learning_lessons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_lesson_events" ADD CONSTRAINT "learning_lesson_events_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_lesson_events_event_idx" ON "learning_lesson_events" USING btree ("event_id");--> statement-breakpoint
-- EARS-30 - every change of a lesson's events is in the 010 ledger.
CREATE TRIGGER learning_lesson_events_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_lesson_events" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
