CREATE TYPE "public"."event_cancellation_reason" AS ENUM('moved', 'partner', 'speaker', 'other');--> statement-breakpoint
ALTER TYPE "public"."event_lifecycle_state" ADD VALUE 'cancelled' BEFORE 'in_archive';--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancelled_from" "event_lifecycle_state";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancellation_reason" "event_cancellation_reason";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancellation_public_text" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "replacement_event_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_replacement_event_id_events_id_fk" FOREIGN KEY ("replacement_event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cancelled_from_draft_or_published" CHECK ("events"."cancelled_from" IN ('draft', 'published'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cancellation_iff_cancelled" CHECK (("events"."state"::text = 'cancelled') = ("events"."cancelled_from" IS NOT NULL AND "events"."cancellation_reason" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cancellation_fields_only_when_cancelled" CHECK ("events"."state"::text = 'cancelled' OR ("events"."cancelled_from" IS NULL AND "events"."cancellation_reason" IS NULL AND "events"."cancellation_public_text" IS NULL AND "events"."replacement_event_id" IS NULL));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cancellation_public_text_length" CHECK (char_length("events"."cancellation_public_text") <= 1000);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_replacement_not_self" CHECK ("events"."replacement_event_id" <> "events"."id");