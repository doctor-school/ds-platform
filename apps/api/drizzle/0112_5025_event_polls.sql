CREATE TYPE "public"."event_poll_closed_by" AS ENUM('staff', 'deadline', 'event_end');--> statement-breakpoint
CREATE TYPE "public"."event_poll_kind" AS ENUM('single', 'multiple');--> statement-breakpoint
CREATE TYPE "public"."event_poll_state" AS ENUM('draft', 'open', 'closed');--> statement-breakpoint
CREATE TABLE "event_poll_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"poll_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_poll_options_poll_id_id_key" UNIQUE("poll_id","id"),
	CONSTRAINT "event_poll_options_position_from_zero" CHECK ("event_poll_options"."position" >= 0),
	CONSTRAINT "event_poll_options_retired_iff_deleted" CHECK (("event_poll_options"."record_status" = 'retired') = ("event_poll_options"."deleted_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "event_poll_vote_options" (
	"vote_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"poll_id" uuid NOT NULL,
	CONSTRAINT "event_poll_vote_options_vote_id_option_id_pk" PRIMARY KEY("vote_id","option_id")
);
--> statement-breakpoint
CREATE TABLE "event_poll_votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"poll_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_poll_votes_poll_id_user_id_key" UNIQUE("poll_id","user_id"),
	CONSTRAINT "event_poll_votes_poll_id_id_key" UNIQUE("poll_id","id")
);
--> statement-breakpoint
CREATE TABLE "event_polls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"question" text NOT NULL,
	"kind" "event_poll_kind" DEFAULT 'single' NOT NULL,
	"state" "event_poll_state" DEFAULT 'draft' NOT NULL,
	"opened_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" "event_poll_closed_by",
	"transitions" integer DEFAULT 0 NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_polls_retired_iff_deleted" CHECK (("event_polls"."record_status" = 'retired') = ("event_polls"."deleted_at" IS NOT NULL)),
	CONSTRAINT "event_polls_retired_only_as_draft" CHECK ("event_polls"."record_status" = 'active' OR "event_polls"."state" = 'draft'),
	CONSTRAINT "event_polls_state_shape" CHECK (CASE "event_polls"."state"
        WHEN 'draft' THEN "event_polls"."transitions" = 0 AND "event_polls"."opened_at" IS NULL AND "event_polls"."closes_at" IS NULL AND "event_polls"."closed_at" IS NULL AND "event_polls"."closed_by" IS NULL
        WHEN 'open' THEN "event_polls"."transitions" > 0 AND "event_polls"."opened_at" IS NOT NULL AND "event_polls"."closed_at" IS NULL AND "event_polls"."closed_by" IS NULL
        ELSE "event_polls"."transitions" > 1 AND "event_polls"."opened_at" IS NOT NULL AND "event_polls"."closed_at" IS NOT NULL AND "event_polls"."closed_by" IS NOT NULL
      END)
);
--> statement-breakpoint
ALTER TABLE "event_poll_options" ADD CONSTRAINT "event_poll_options_poll_id_event_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."event_polls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_poll_vote_options" ADD CONSTRAINT "event_poll_vote_options_vote_fk" FOREIGN KEY ("poll_id","vote_id") REFERENCES "public"."event_poll_votes"("poll_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_poll_vote_options" ADD CONSTRAINT "event_poll_vote_options_option_fk" FOREIGN KEY ("poll_id","option_id") REFERENCES "public"."event_poll_options"("poll_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_poll_votes" ADD CONSTRAINT "event_poll_votes_poll_id_event_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."event_polls"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_poll_votes" ADD CONSTRAINT "event_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_polls" ADD CONSTRAINT "event_polls_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_poll_options_active_position" ON "event_poll_options" USING btree ("poll_id","position") WHERE "event_poll_options"."record_status" = 'active';--> statement-breakpoint
CREATE INDEX "event_poll_vote_options_poll_id_option_id_idx" ON "event_poll_vote_options" USING btree ("poll_id","option_id");--> statement-breakpoint
CREATE INDEX "event_poll_votes_user_id_idx" ON "event_poll_votes" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_polls_one_open_per_event" ON "event_polls" USING btree ("event_id") WHERE "event_polls"."state" = 'open';--> statement-breakpoint
CREATE INDEX "event_polls_event_id_idx" ON "event_polls" USING btree ("event_id");--> statement-breakpoint
-- 010 EARS-1/8 — edit capture; the two vote tables are allowlisted instead
-- (packages/db/src/audit.ts).
CREATE TRIGGER "event_polls_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "event_polls" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "event_poll_options_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "event_poll_options" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
