ALTER TABLE "learning_attempts" DROP CONSTRAINT "learning_attempts_test_id_learning_tests_step_id_fk";
--> statement-breakpoint
ALTER TABLE "learning_questions" DROP CONSTRAINT "learning_questions_test_id_learning_tests_step_id_fk";
--> statement-breakpoint
-- 024 EARS-20 — a test gets its own identity: "id" is generated from what the
-- test belongs to, so every stored test keeps its step's id, the test_id of
-- stored questions and attempts stays valid, and the previous release, which
-- inserts a test by step_id alone, still gets id = step_id.
ALTER TABLE "learning_tests" DROP CONSTRAINT "learning_tests_pkey";--> statement-breakpoint
ALTER TABLE "learning_tests" ALTER COLUMN "step_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_tests" ADD COLUMN "id" uuid PRIMARY KEY GENERATED ALWAYS AS (COALESCE("step_id", "scope_item")) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "learning_attempts" ADD CONSTRAINT "learning_attempts_test_id_learning_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learning_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_questions" ADD CONSTRAINT "learning_questions_test_id_learning_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."learning_tests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_tests" ADD CONSTRAINT "learning_tests_scope_item_learning_lessons_id_fk" FOREIGN KEY ("scope_item") REFERENCES "public"."learning_lessons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_tests" ADD CONSTRAINT "learning_tests_step_id_unique" UNIQUE("step_id");--> statement-breakpoint
ALTER TABLE "learning_tests" ADD CONSTRAINT "learning_tests_scope_item_unique" UNIQUE("scope_item");--> statement-breakpoint
ALTER TABLE "learning_tests" ADD CONSTRAINT "learning_tests_owner" CHECK (CASE WHEN "learning_tests"."kind" = 'test-out' THEN "learning_tests"."scope_item" IS NOT NULL AND "learning_tests"."step_id" IS NULL ELSE "learning_tests"."step_id" IS NOT NULL AND "learning_tests"."scope_item" IS NULL END);
