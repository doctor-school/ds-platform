-- ADR-0016 design §2.20 (#4604) expand step: the merge-candidate register. A new
-- enum and a new table only; nothing existing changes.
CREATE TYPE "public"."merge_candidate_status" AS ENUM('queued', 'confirmed', 'rejected');--> statement-breakpoint
CREATE TABLE "merge_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" "merge_log_entity" NOT NULL,
	"left_id" uuid NOT NULL,
	"right_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"confidence" numeric(4, 3) NOT NULL,
	"hold_reason" text NOT NULL,
	"status" "merge_candidate_status" DEFAULT 'queued' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_by_run" text,
	"merge_log_id" uuid,
	"first_seen_run" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merge_candidates_ordered" CHECK ("merge_candidates"."left_id" < "merge_candidates"."right_id"),
	CONSTRAINT "merge_candidates_confidence_range" CHECK ("merge_candidates"."confidence" >= 0 AND "merge_candidates"."confidence" <= 1),
	CONSTRAINT "merge_candidates_decided_by_one" CHECK (("merge_candidates"."status" = 'queued' AND "merge_candidates"."decided_at" IS NULL AND "merge_candidates"."decided_by_user_id" IS NULL AND "merge_candidates"."decided_by_run" IS NULL) OR ("merge_candidates"."status" <> 'queued' AND "merge_candidates"."decided_at" IS NOT NULL AND ("merge_candidates"."decided_by_user_id" IS NULL) <> ("merge_candidates"."decided_by_run" IS NULL))),
	CONSTRAINT "merge_candidates_merge_log_confirmed" CHECK ("merge_candidates"."merge_log_id" IS NULL OR "merge_candidates"."status" = 'confirmed')
);
--> statement-breakpoint
ALTER TABLE "merge_candidates" ADD CONSTRAINT "merge_candidates_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_candidates" ADD CONSTRAINT "merge_candidates_merge_log_id_merge_log_id_fk" FOREIGN KEY ("merge_log_id") REFERENCES "public"."merge_log"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merge_candidates_pair_key" ON "merge_candidates" USING btree ("entity","left_id","right_id");--> statement-breakpoint
CREATE INDEX "merge_candidates_right_idx" ON "merge_candidates" USING btree ("entity","right_id");--> statement-breakpoint
CREATE INDEX "merge_candidates_status_idx" ON "merge_candidates" USING btree ("entity","status");--> statement-breakpoint
CREATE TRIGGER merge_candidates_audit AFTER INSERT OR UPDATE OR DELETE
  ON "merge_candidates" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
