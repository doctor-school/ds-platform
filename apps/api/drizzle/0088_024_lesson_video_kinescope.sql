CREATE TYPE "public"."learning_video_handoff_state" AS ENUM('sending', 'processing', 'done', 'error');--> statement-breakpoint
CREATE TYPE "public"."learning_video_master_state" AS ENUM('uploading', 'stored', 'abandoned');--> statement-breakpoint
ALTER TYPE "public"."stream_provider" ADD VALUE 'kinescope';--> statement-breakpoint
CREATE TABLE "learning_video_handoffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_id" uuid NOT NULL,
	"state" "learning_video_handoff_state" DEFAULT 'sending' NOT NULL,
	"kinescope_video_id" text,
	"outcome_unknown" boolean DEFAULT false NOT NULL,
	"error_reason" text,
	"error_detail" text,
	"duration_sec" integer,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "learning_video_handoffs_kinescope_video_id_unique" UNIQUE("kinescope_video_id"),
	CONSTRAINT "learning_video_handoffs_error_reason" CHECK (("learning_video_handoffs"."state" = 'error') = ("learning_video_handoffs"."error_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "learning_video_masters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"step_id" uuid NOT NULL,
	"part_id" uuid,
	"object_key" text NOT NULL,
	"multipart_upload_id" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"declared_size_bytes" bigint NOT NULL,
	"size_bytes" bigint,
	"etag" text,
	"state" "learning_video_master_state" DEFAULT 'uploading' NOT NULL,
	"created_by_sub" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stored_at" timestamp with time zone,
	CONSTRAINT "learning_video_masters_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
ALTER TABLE "learning_video_handoffs" ADD CONSTRAINT "learning_video_handoffs_master_id_learning_video_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."learning_video_masters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_video_masters" ADD CONSTRAINT "learning_video_masters_step_id_learning_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."learning_steps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_video_handoffs_master_idx" ON "learning_video_handoffs" USING btree ("master_id","created_at");--> statement-breakpoint
CREATE INDEX "learning_video_handoffs_state_idx" ON "learning_video_handoffs" USING btree ("state","finished_at");--> statement-breakpoint
CREATE INDEX "learning_video_masters_target_idx" ON "learning_video_masters" USING btree ("step_id","part_id","created_at");--> statement-breakpoint
CREATE INDEX "learning_video_masters_state_idx" ON "learning_video_masters" USING btree ("state");--> statement-breakpoint
-- 010 EARS-8 universal audit: the staff upload of a master is audited; the
-- handoff rows are allowlisted (packages/db/src/audit.ts, worker state).
CREATE TRIGGER learning_video_masters_audit AFTER INSERT OR UPDATE OR DELETE
  ON "learning_video_masters" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
