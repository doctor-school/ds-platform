CREATE TABLE "regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fias_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regions_title_nonempty" CHECK (length(btrim("regions"."title")) > 0 AND length("regions"."title") <= 256)
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fias_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"region_id" uuid NOT NULL,
	"search_title" text GENERATED ALWAYS AS (replace(lower(title), 'ё', 'е')) STORED NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlements_title_nonempty" CHECK (length(btrim("settlements"."title")) > 0 AND length("settlements"."title") <= 256),
	CONSTRAINT "settlements_kind_nonempty" CHECK (length(btrim("settlements"."kind")) > 0)
);
--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "regions_fias_id_key" ON "regions" USING btree ("fias_id");--> statement-breakpoint
CREATE UNIQUE INDEX "settlements_fias_id_key" ON "settlements" USING btree ("fias_id");--> statement-breakpoint
CREATE INDEX "settlements_region_id_idx" ON "settlements" USING btree ("region_id");--> statement-breakpoint
CREATE INDEX "settlements_search_title_trgm_idx" ON "settlements" USING gin ("search_title" gin_trgm_ops);