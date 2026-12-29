CREATE TABLE "event_specialties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	"status" "relationship_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_specialties_retired_iff_deleted" CHECK (("event_specialties"."status" = 'retired') = ("event_specialties"."deleted_at" IS NOT NULL)),
	CONSTRAINT "event_specialties_position_nonnegative" CHECK ("event_specialties"."position" >= 0),
	CONSTRAINT "event_specialties_version_positive" CHECK ("event_specialties"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "event_specialties" ADD CONSTRAINT "event_specialties_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_specialties" ADD CONSTRAINT "event_specialties_specialty_id_specialties_minzdrav_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties_minzdrav"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_specialties_pair_key" ON "event_specialties" USING btree ("event_id","specialty_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_specialties_event_primary_active_uniq" ON "event_specialties" USING btree ("event_id") WHERE "event_specialties"."status" = 'active' AND "event_specialties"."is_primary";--> statement-breakpoint
CREATE INDEX "event_specialties_specialty_active_idx" ON "event_specialties" USING btree ("specialty_id","event_id") WHERE "event_specialties"."status" = 'active';--> statement-breakpoint

-- ── carry: events.specialties → event_specialties (ADR-0016 design §2.17, #2612) ──
-- Only events of the audience `doctors`; the texts of the other events stay
-- where they are (#5130). A value is matched to the book by its name, case and
-- outer spaces ignored, or by its code; `Orthobiology` is carried as
-- «Травматология и ортопедия» (recorded on #2612). «Другое» is not a specialty
-- an event can name, so it does not match. The list order becomes the position,
-- the first matched value is primary, a repeated specialty counts once.
-- A value with no match adds no link and stops nothing: the event id is
-- reported by a WARNING and the text stays. `events.specialties` is only read.
-- Re-running adds nothing: an event that already has a link is left alone.
DO $carry$
DECLARE
  ev record;
BEGIN
  FOR ev IN
    SELECT e."id", e."specialties" FROM "events" e
    WHERE e."audience" = 'doctors' AND cardinality(e."specialties") > 0
      AND NOT EXISTS (
        SELECT 1 FROM "event_specialties" l WHERE l."event_id" = e."id"
      )
    ORDER BY e."id"
  LOOP
    WITH named AS (
      SELECT u.ord,
        CASE WHEN lower(btrim(u.value)) = 'orthobiology'
          THEN 'Травматология и ортопедия' ELSE btrim(u.value) END AS value
      FROM unnest(ev."specialties") WITH ORDINALITY AS u(value, ord)
    ),
    matched AS (
      SELECT s."id" AS specialty_id, min(n.ord) AS ord
      FROM named n
      JOIN "specialties_minzdrav" s
        ON NOT s."is_other"
       AND (lower(s."name" COLLATE "ru-x-icu") = lower(n.value COLLATE "ru-x-icu")
            OR s."code" = lower(n.value))
      GROUP BY s."id"
    )
    INSERT INTO "event_specialties" ("event_id", "specialty_id", "is_primary", "position")
    SELECT ev."id", m.specialty_id, row_number() OVER w = 1, row_number() OVER w - 1
    FROM matched m
    WINDOW w AS (ORDER BY m.ord, m.specialty_id);

    IF EXISTS (
      SELECT 1 FROM unnest(ev."specialties") AS u(value)
      WHERE lower(btrim(u.value)) <> 'orthobiology'
        AND NOT EXISTS (
          SELECT 1 FROM "specialties_minzdrav" s
          WHERE NOT s."is_other"
            AND (lower(s."name" COLLATE "ru-x-icu") = lower(btrim(u.value) COLLATE "ru-x-icu")
                 OR s."code" = lower(btrim(u.value)))
        )
    ) THEN
      RAISE WARNING 'event % has a specialty text that is not in the book; it stays in events.specialties without a link', ev."id";
    END IF;
  END LOOP;
END $carry$;--> statement-breakpoint

-- Abort rather than leave a broken carry: links only on `doctors` events, and
-- exactly one primary on every event that has a link.
DO $carry_check$
DECLARE
  wrong bigint;
BEGIN
  SELECT count(*) INTO wrong FROM (
    SELECT l."event_id"
    FROM "event_specialties" l JOIN "events" e ON e."id" = l."event_id"
    WHERE l."status" = 'active'
    GROUP BY l."event_id"
    HAVING count(*) FILTER (WHERE l."is_primary") <> 1
      OR bool_or(e."audience" <> 'doctors')
  ) c;
  IF wrong > 0 THEN
    RAISE EXCEPTION 'event specialty carry mismatch'
      USING DETAIL = format('%s events with links but not one primary, or not for doctors', wrong);
  END IF;
END $carry_check$;--> statement-breakpoint

-- ── feature-010 audit attachment ────────────────────────────────────────────
-- Attached after the carry, so the migration itself writes no ledger rows.
CREATE TRIGGER event_specialties_audit AFTER INSERT OR UPDATE OR DELETE
  ON "event_specialties" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
