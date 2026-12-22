CREATE TYPE "public"."partnership_level_status" AS ENUM('active', 'retired');--> statement-breakpoint
CREATE TABLE "event_organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"partnership_level_id" uuid,
	"note" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"status" "relationship_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_organisations_retired_iff_deleted" CHECK (("event_organisations"."status" = 'retired') = ("event_organisations"."deleted_at" IS NOT NULL)),
	CONSTRAINT "event_organisations_version_positive" CHECK ("event_organisations"."version" >= 1),
	CONSTRAINT "event_organisations_note_bounds" CHECK ("event_organisations"."note" IS NULL OR char_length("event_organisations"."note") <= 160)
);
--> statement-breakpoint
CREATE TABLE "partnership_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"position" integer NOT NULL,
	"status" "partnership_level_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partnership_levels_retired_iff_deleted" CHECK (("partnership_levels"."status" = 'retired') = ("partnership_levels"."deleted_at" IS NOT NULL)),
	CONSTRAINT "partnership_levels_slug_pattern" CHECK ("partnership_levels"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "partnership_levels_slug_bounds" CHECK (char_length("partnership_levels"."slug") BETWEEN 1 AND 80),
	CONSTRAINT "partnership_levels_title_bounds" CHECK (char_length("partnership_levels"."title") BETWEEN 1 AND 80),
	CONSTRAINT "partnership_levels_position_nonnegative" CHECK ("partnership_levels"."position" >= 0),
	CONSTRAINT "partnership_levels_version_positive" CHECK ("partnership_levels"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "project_organisations" ADD COLUMN "partnership_level_id" uuid;--> statement-breakpoint
ALTER TABLE "event_organisations" ADD CONSTRAINT "event_organisations_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_organisations" ADD CONSTRAINT "event_organisations_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_organisations" ADD CONSTRAINT "event_organisations_role_id_organisation_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."organisation_roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_organisations" ADD CONSTRAINT "event_organisations_partnership_level_id_partnership_levels_id_fk" FOREIGN KEY ("partnership_level_id") REFERENCES "public"."partnership_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_organisations_pair_key" ON "event_organisations" USING btree ("event_id","organisation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_organisations_event_primary_active_uniq" ON "event_organisations" USING btree ("event_id") WHERE "event_organisations"."status" = 'active' AND "event_organisations"."is_primary";--> statement-breakpoint
CREATE INDEX "event_organisations_organisation_id_idx" ON "event_organisations" USING btree ("organisation_id");--> statement-breakpoint
CREATE INDEX "event_organisations_role_id_idx" ON "event_organisations" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX "event_organisations_partnership_level_id_idx" ON "event_organisations" USING btree ("partnership_level_id");--> statement-breakpoint
CREATE UNIQUE INDEX "partnership_levels_slug_key" ON "partnership_levels" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "partnership_levels_active_title_key" ON "partnership_levels" USING btree (lower("title")) WHERE "partnership_levels"."status" = 'active';--> statement-breakpoint
ALTER TABLE "project_organisations" ADD CONSTRAINT "project_organisations_partnership_level_id_partnership_levels_id_fk" FOREIGN KEY ("partnership_level_id") REFERENCES "public"."partnership_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- ── ADR-0016 design §2.17 (#4609) — the partnership level reference book ────
-- Stable ids so a later migration, a test and the golden seed can name a level.
INSERT INTO "partnership_levels" ("id", "slug", "title", "position") VALUES
  ('46090000-0000-4000-8000-000000000001', 'strategic', 'Стратегический партнёр', 10),
  ('46090000-0000-4000-8000-000000000002', 'general', 'Генеральный партнёр', 20),
  ('46090000-0000-4000-8000-000000000003', 'event', 'Партнёр мероприятия', 30),
  ('46090000-0000-4000-8000-000000000004', 'single-broadcast', 'Партнёр трансляции', 40),
  ('46090000-0000-4000-8000-000000000005', 'scientific-programme', 'Партнёр научной программы', 50),
  ('46090000-0000-4000-8000-000000000006', 'exhibition', 'Партнёр выставки', 60),
  ('46090000-0000-4000-8000-000000000007', 'organiser', 'Организатор', 70),
  ('46090000-0000-4000-8000-000000000008', 'information', 'Информационный партнёр', 80)
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint

-- ── carry: events.partner_ref → event_organisations (#4609 «Scope») ─────────
-- The text is split into names on commas and trimmed; a name repeated in one
-- event (case ignored) counts once. Each name is matched to a published
-- organisation by its title, case and surrounding spaces ignored (the oldest
-- first); a draft or retired organisation with that title is not matched, so
-- a name with no published match becomes a new published
-- organisation with that title, its name and logo shown publicly. Its slug is
-- the name in NFKC and lower case, Cyrillic transliterated, every run of
-- characters outside a-z and 0-9 (accented Latin letters included) one hyphen,
-- cut to 80 characters, `partner` when nothing is left, `partner-` put before
-- a UUID-shaped one, `-2`, `-3`… on a collision with any retained row. An
-- accented letter is where it differs from the admin's `slugifyTaxonomyTitle`,
-- which keeps the base letter. The organisation holds the
-- investor role (added when a matched one lacks it), and the event gets one
-- link per name with the investor role and no level, the first name primary.
-- Re-running creates nothing new: the names then match the organisations the
-- first run created and every link pair already exists. `partner_ref` is only
-- read, never written; it is dropped by its own later migration.
DO $carry$
DECLARE
  investor constant uuid := '03200000-0000-4000-8000-000000000001';
  ev record;
  names text[];
  partner_name text;
  org_id uuid;
  base text;
  candidate text;
  attempt int;
  first_name boolean;
BEGIN
  FOR ev IN
    SELECT "id", "partner_ref" FROM "events"
    WHERE "partner_ref" IS NOT NULL AND btrim("partner_ref") <> ''
    ORDER BY "id"
  LOOP
    names := ARRAY(
      SELECT s.n FROM (
        SELECT btrim(u.part) AS n, u.ord,
          row_number() OVER (PARTITION BY lower(btrim(u.part)) ORDER BY u.ord) AS rn
        FROM unnest(string_to_array(ev."partner_ref", ',')) WITH ORDINALITY AS u(part, ord)
        WHERE btrim(u.part) <> ''
      ) s
      WHERE s.rn = 1
      ORDER BY s.ord
    );
    first_name := true;
    FOREACH partner_name IN ARRAY names LOOP
      IF char_length(partner_name) > 160 THEN
        RAISE EXCEPTION 'event % partner name is longer than an organisation title allows', ev."id";
      END IF;
      org_id := NULL;
      SELECT o."id" INTO org_id FROM "organisations" o
      WHERE lower(btrim(o."title")) = lower(partner_name) AND o."status" = 'published'
      ORDER BY o."created_at", o."id"
      LIMIT 1;
      IF org_id IS NULL THEN
        base := lower(normalize(partner_name, NFKC));
        base := replace(replace(replace(replace(replace(replace(replace(replace(
          base, 'щ', 'shch'), 'ж', 'zh'), 'ц', 'ts'), 'ч', 'ch'), 'ш', 'sh'),
          'ю', 'yu'), 'я', 'ya'), 'є', 'ye');
        base := translate(base, 'абвгдеёзийклмнопрстуфхыэіїґўъь', 'abvgdeeziyklmnoprstufhyeiigu');
        base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
        base := regexp_replace(left(btrim(base, '-'), 80), '-+$', '');
        IF base = '' THEN
          base := 'partner';
        ELSIF base ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          base := regexp_replace(left('partner-' || base, 80), '-+$', '');
        END IF;
        candidate := base;
        attempt := 1;
        WHILE EXISTS (SELECT 1 FROM "organisations" WHERE "slug" = candidate) LOOP
          attempt := attempt + 1;
          candidate := regexp_replace(left(base, 80 - char_length('-' || attempt)), '-+$', '') || '-' || attempt;
        END LOOP;
        INSERT INTO "organisations"
          ("slug", "title", "public_name_visible", "public_logo_visible", "status", "first_published_at")
        VALUES (candidate, partner_name, true, true, 'published', now())
        RETURNING "id" INTO org_id;
      END IF;
      INSERT INTO "organisation_role_assignments" ("organisation_id", "role_id")
      VALUES (org_id, investor)
      ON CONFLICT DO NOTHING;
      INSERT INTO "event_organisations" ("event_id", "organisation_id", "role_id", "is_primary")
      SELECT ev."id", org_id, investor,
        first_name AND NOT EXISTS (
          SELECT 1 FROM "event_organisations" p
          WHERE p."event_id" = ev."id" AND p."status" = 'active' AND p."is_primary"
        )
      ON CONFLICT ("event_id", "organisation_id") DO NOTHING;
      first_name := false;
    END LOOP;
  END LOOP;
END $carry$;--> statement-breakpoint

-- Abort rather than leave a partial carry: every event's distinct names are
-- exactly its links.
DO $carry_check$
DECLARE
  short bigint;
BEGIN
  SELECT count(*) INTO short FROM (
    SELECT e."id",
      (SELECT count(DISTINCT lower(btrim(u.part)))
       FROM unnest(string_to_array(e."partner_ref", ',')) AS u(part)
       WHERE btrim(u.part) <> '') AS names,
      (SELECT count(*) FROM "event_organisations" l WHERE l."event_id" = e."id") AS links
    FROM "events" e
    WHERE e."partner_ref" IS NOT NULL AND btrim(e."partner_ref") <> ''
  ) c
  WHERE c.names <> c.links;
  IF short > 0 THEN
    RAISE EXCEPTION 'event partner carry mismatch'
      USING DETAIL = format('%s events whose names are not their links', short);
  END IF;
END $carry_check$;--> statement-breakpoint

-- ── feature-010 audit attachment ────────────────────────────────────────────
-- Attached after the seed and the carry, so the migration itself writes no
-- ledger rows for the two new tables.
CREATE TRIGGER partnership_levels_audit AFTER INSERT OR UPDATE OR DELETE
  ON "partnership_levels" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER event_organisations_audit AFTER INSERT OR UPDATE OR DELETE
  ON "event_organisations" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
