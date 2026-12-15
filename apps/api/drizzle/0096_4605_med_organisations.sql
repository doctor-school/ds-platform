-- ADR-0016 design 2.16 (#4605): the medical organisation reference book, and the
-- link of a clinical base to its record (2.3). Filled by the FRMO loader.
CREATE TABLE "med_organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"frmo_id" text NOT NULL,
	"title" text NOT NULL,
	"short_title" text,
	"ogrn" text,
	"inn" text,
	"settlement_id" uuid,
	"address" text,
	"type" text,
	"parent_id" uuid,
	"search_title" text GENERATED ALWAYS AS (' ' || btrim(regexp_replace(translate(replace(lower(title), 'ё', 'е'), '"«»„“”''()[].,;:/\-–—№', '                     '), ' +', ' ', 'g'))) STORED NOT NULL,
	"search_short_title" text GENERATED ALWAYS AS (' ' || btrim(regexp_replace(translate(replace(lower(coalesce(short_title, title)), 'ё', 'е'), '"«»„“”''()[].,;:/\-–—№', '                     '), ' +', ' ', 'g'))) STORED NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "med_organisations_title_nonempty" CHECK (length(btrim("med_organisations"."title")) > 0)
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "med_organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "med_organisations" ADD CONSTRAINT "med_organisations_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "med_organisations" ADD CONSTRAINT "med_organisations_parent_id_med_organisations_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."med_organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "med_organisations_frmo_id_key" ON "med_organisations" USING btree ("frmo_id");--> statement-breakpoint
CREATE INDEX "med_organisations_settlement_id_idx" ON "med_organisations" USING btree ("settlement_id");--> statement-breakpoint
CREATE INDEX "med_organisations_parent_id_idx" ON "med_organisations" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "med_organisations_search_title_trgm_idx" ON "med_organisations" USING gin ("search_title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "med_organisations_search_short_title_trgm_idx" ON "med_organisations" USING gin ("search_short_title" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_med_organisation_id_med_organisations_id_fk" FOREIGN KEY ("med_organisation_id") REFERENCES "public"."med_organisations"("id") ON DELETE restrict ON UPDATE no action;
