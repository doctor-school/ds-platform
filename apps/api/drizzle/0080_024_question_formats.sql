ALTER TYPE "public"."media_entity_kind" ADD VALUE 'learning_question';--> statement-breakpoint
ALTER TYPE "public"."media_slot" ADD VALUE 'image';--> statement-breakpoint
CREATE TABLE "learning_question_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learning_question_pairs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"left_text" text NOT NULL,
	"right_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learning_attempts" ADD COLUMN "presented" jsonb;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD COLUMN "format" text;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD COLUMN "context" text;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD COLUMN "statement_true" boolean;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD COLUMN "media_ref" text;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD COLUMN "media_alt" text;--> statement-breakpoint
ALTER TABLE "learning_question_items" ADD CONSTRAINT "learning_question_items_question_id_learning_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."learning_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_question_pairs" ADD CONSTRAINT "learning_question_pairs_question_id_learning_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."learning_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_question_items_question_idx" ON "learning_question_items" USING btree ("question_id","position");--> statement-breakpoint
CREATE INDEX "learning_question_pairs_question_idx" ON "learning_question_pairs" USING btree ("question_id","position");--> statement-breakpoint
CREATE TRIGGER learning_question_items_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_question_items" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER learning_question_pairs_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_question_pairs" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
