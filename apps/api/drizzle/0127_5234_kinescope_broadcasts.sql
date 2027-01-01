CREATE TYPE "public"."kinescope_broadcast_state" AS ENUM('creating', 'ready', 'failed', 'finishing', 'finished');--> statement-breakpoint
CREATE TABLE "event_kinescope_broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"state" "kinescope_broadcast_state" DEFAULT 'creating' NOT NULL,
	"kinescope_event_id" text,
	"outcome_unknown" boolean DEFAULT false NOT NULL,
	"lease_until" timestamp with time zone,
	"stream_version_seen" integer NOT NULL,
	"failure_reason" text,
	"state_since" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "event_kinescope_broadcasts_event_id_unique" UNIQUE("event_id"),
	CONSTRAINT "event_kinescope_broadcasts_kinescope_event_id_unique" UNIQUE("kinescope_event_id"),
	CONSTRAINT "event_kinescope_broadcasts_failure_reason" CHECK ("event_kinescope_broadcasts"."failure_reason" IS NULL OR "event_kinescope_broadcasts"."failure_reason" IN ('refused', 'protection-not-confirmed', 'gave-up', 'not-found')),
	CONSTRAINT "event_kinescope_broadcasts_failed_has_reason" CHECK (("event_kinescope_broadcasts"."state" = 'failed') = ("event_kinescope_broadcasts"."failure_reason" IS NOT NULL)),
	CONSTRAINT "event_kinescope_broadcasts_ready_has_id" CHECK ("event_kinescope_broadcasts"."state" NOT IN ('ready', 'finished') OR "event_kinescope_broadcasts"."kinescope_event_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "event_kinescope_broadcasts" ADD CONSTRAINT "event_kinescope_broadcasts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_kinescope_broadcasts_state_idx" ON "event_kinescope_broadcasts" USING btree ("state","ready_at");