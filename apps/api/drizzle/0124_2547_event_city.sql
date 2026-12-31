ALTER TABLE "events" ADD COLUMN "settlement_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "venue_city" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "venue_time_zone" text;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_venue_city_with_zone" CHECK (("events"."venue_city" IS NULL) = ("events"."venue_time_zone" IS NULL));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_settlement_with_city" CHECK ("events"."settlement_id" IS NULL OR "events"."venue_city" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_venue_city_nonempty" CHECK (length(btrim("events"."venue_city")) > 0 AND length("events"."venue_city") <= 256);