-- `message_log` — one row per message sent to a person (ADR-0016 design §2.22,
-- #4613; ADR-0003 §2.7). drizzle-kit emitted the table, the FK and the index;
-- the partitioning is hand-written by the precedent of `points_postings` (0058):
-- RANGE by month on `sent_at` with a fixed buffer 2026-01 .. 2027-12, a DEFAULT
-- partition — it also holds the old platform's mail history, which is older than
-- the buffer — and pg_partman auto-creation from 2028-01 onward.
-- New table only: no existing row is touched.
CREATE TABLE "message_log" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"template" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"delivery_status" text NOT NULL,
	"status_at" timestamp with time zone NOT NULL,
	"provider" text,
	"failure_class" text,
	"provider_message_id" text,
	"source" text NOT NULL,
	CONSTRAINT "message_log_pkey" PRIMARY KEY("id","sent_at"),
	CONSTRAINT "message_log_channel_check" CHECK ("message_log"."channel" IN ('email', 'sms', 'telegram', 'push')),
	CONSTRAINT "message_log_delivery_status_check" CHECK ("message_log"."delivery_status" IN ('queued', 'sent', 'delivered', 'bounced', 'failed')),
	CONSTRAINT "message_log_provider_check" CHECK ("message_log"."provider" IS NULL OR "message_log"."provider" IN ('postbox', 'mail.ru', 'resend', 'mailpit')),
	CONSTRAINT "message_log_failure_class_check" CHECK ("message_log"."failure_class" IS NULL OR "message_log"."failure_class" IN ('recipient-permanent', 'ambiguous', 'budget', 'exhausted', 'configuration')),
	CONSTRAINT "message_log_failure_only_when_failed_check" CHECK ("message_log"."failure_class" IS NULL OR "message_log"."delivery_status" = 'failed'),
	CONSTRAINT "message_log_source_check" CHECK ("message_log"."source" IN ('ds', 'migration'))
) PARTITION BY RANGE ("sent_at");
--> statement-breakpoint
ALTER TABLE "message_log" ADD CONSTRAINT "message_log_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_log_person_sent_idx" ON "message_log" USING btree ("person_id","sent_at" DESC NULLS FIRST);
--> statement-breakpoint
-- Monthly partitions, [start, nextMonth) UTC bounds.
CREATE TABLE "message_log_y2026_m01" PARTITION OF "message_log" FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2026-02-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m02" PARTITION OF "message_log" FOR VALUES FROM ('2026-02-01 00:00:00+00') TO ('2026-03-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m03" PARTITION OF "message_log" FOR VALUES FROM ('2026-03-01 00:00:00+00') TO ('2026-04-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m04" PARTITION OF "message_log" FOR VALUES FROM ('2026-04-01 00:00:00+00') TO ('2026-05-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m05" PARTITION OF "message_log" FOR VALUES FROM ('2026-05-01 00:00:00+00') TO ('2026-06-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m06" PARTITION OF "message_log" FOR VALUES FROM ('2026-06-01 00:00:00+00') TO ('2026-07-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m07" PARTITION OF "message_log" FOR VALUES FROM ('2026-07-01 00:00:00+00') TO ('2026-08-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m08" PARTITION OF "message_log" FOR VALUES FROM ('2026-08-01 00:00:00+00') TO ('2026-09-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m09" PARTITION OF "message_log" FOR VALUES FROM ('2026-09-01 00:00:00+00') TO ('2026-10-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m10" PARTITION OF "message_log" FOR VALUES FROM ('2026-10-01 00:00:00+00') TO ('2026-11-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m11" PARTITION OF "message_log" FOR VALUES FROM ('2026-11-01 00:00:00+00') TO ('2026-12-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2026_m12" PARTITION OF "message_log" FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m01" PARTITION OF "message_log" FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m02" PARTITION OF "message_log" FOR VALUES FROM ('2027-02-01 00:00:00+00') TO ('2027-03-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m03" PARTITION OF "message_log" FOR VALUES FROM ('2027-03-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m04" PARTITION OF "message_log" FOR VALUES FROM ('2027-04-01 00:00:00+00') TO ('2027-05-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m05" PARTITION OF "message_log" FOR VALUES FROM ('2027-05-01 00:00:00+00') TO ('2027-06-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m06" PARTITION OF "message_log" FOR VALUES FROM ('2027-06-01 00:00:00+00') TO ('2027-07-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m07" PARTITION OF "message_log" FOR VALUES FROM ('2027-07-01 00:00:00+00') TO ('2027-08-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m08" PARTITION OF "message_log" FOR VALUES FROM ('2027-08-01 00:00:00+00') TO ('2027-09-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m09" PARTITION OF "message_log" FOR VALUES FROM ('2027-09-01 00:00:00+00') TO ('2027-10-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m10" PARTITION OF "message_log" FOR VALUES FROM ('2027-10-01 00:00:00+00') TO ('2027-11-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m11" PARTITION OF "message_log" FOR VALUES FROM ('2027-11-01 00:00:00+00') TO ('2027-12-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_y2027_m12" PARTITION OF "message_log" FOR VALUES FROM ('2027-12-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');
--> statement-breakpoint
CREATE TABLE "message_log_default" PARTITION OF "message_log" DEFAULT;
--> statement-breakpoint
-- Auto-creation after the buffer: partman owns 2028-01 onward, keeps the manual
-- DEFAULT, never drops a partition (ADR-0003 design §3.6: rows are retained).
SELECT partman.create_parent(
	p_parent_table := 'public.message_log',
	p_control := 'sent_at',
	p_interval := '1 month',
	p_type := 'range',
	p_premake := 3,
	p_start_partition := '2028-01-01 00:00:00+00',
	p_default_table := false,
	p_automatic_maintenance := 'on'
);
--> statement-breakpoint
UPDATE partman.part_config
SET infinite_time_partitions = true
WHERE parent_table = 'public.message_log';
