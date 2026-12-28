-- #4610, ADR-0016 design §2.18 and §2.21: an event's programme, its programme files
-- and the pictures of its photo report.
--
-- The code no longer declares `events.program_pdf_ref`, so this migration's snapshot
-- has no such column. The column itself stays: the release running between migrate and
-- swap, and an app rolled back to it, still name it in every insert, RETURNING and
-- full-row select of `events` and in each write that changes a programme PDF. Its drop
-- is a separate PR of #4610, shipped once no such release is live or a rollback target.
-- drizzle-kit generated the `DROP COLUMN` here; do not restore it.
ALTER TYPE "public"."media_entity_kind" ADD VALUE 'event';--> statement-breakpoint
CREATE TABLE "event_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_photos_position_bounds" CHECK ("event_photos"."position" BETWEEN 0 AND 32767)
);
--> statement-breakpoint
CREATE TABLE "event_programme_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"title" text,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_programme_files_position_bounds" CHECK ("event_programme_files"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "event_programme_files_title_bounds" CHECK (char_length("event_programme_files"."title") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE TABLE "programme_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"date" date NOT NULL,
	"title" text,
	"position" integer NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_days_retired_iff_deleted" CHECK (("programme_days"."record_status" = 'retired') = ("programme_days"."deleted_at" IS NOT NULL)),
	CONSTRAINT "programme_days_position_bounds" CHECK ("programme_days"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "programme_days_title_bounds" CHECK (char_length("programme_days"."title") BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "programme_section_moderators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"section_id" uuid NOT NULL,
	"expert_id" uuid,
	"source_system" "migration_source_system",
	"source_entity" text,
	"source_id" text,
	"source_name" text,
	"position" integer NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_section_moderators_retired_iff_deleted" CHECK (("programme_section_moderators"."record_status" = 'retired') = ("programme_section_moderators"."deleted_at" IS NOT NULL)),
	CONSTRAINT "programme_section_moderators_position_bounds" CHECK ("programme_section_moderators"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "programme_section_moderators_source_whole" CHECK (num_nonnulls("programme_section_moderators"."source_system", "programme_section_moderators"."source_entity", "programme_section_moderators"."source_id", "programme_section_moderators"."source_name") IN (0, 4)),
	CONSTRAINT "programme_section_moderators_expert_or_source" CHECK ("programme_section_moderators"."expert_id" IS NOT NULL OR "programme_section_moderators"."source_id" IS NOT NULL),
	CONSTRAINT "programme_section_moderators_source_name_bounds" CHECK (char_length("programme_section_moderators"."source_name") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE TABLE "programme_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"title" text NOT NULL,
	"hall" text,
	"position" integer NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_sections_retired_iff_deleted" CHECK (("programme_sections"."record_status" = 'retired') = ("programme_sections"."deleted_at" IS NOT NULL)),
	CONSTRAINT "programme_sections_position_bounds" CHECK ("programme_sections"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "programme_sections_title_bounds" CHECK (char_length("programme_sections"."title") BETWEEN 1 AND 1000),
	CONSTRAINT "programme_sections_hall_bounds" CHECK (char_length("programme_sections"."hall") BETWEEN 1 AND 300),
	CONSTRAINT "programme_sections_ends_after_start" CHECK ("programme_sections"."ends_at" > "programme_sections"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "programme_talk_speakers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"talk_id" uuid NOT NULL,
	"expert_id" uuid,
	"source_system" "migration_source_system",
	"source_entity" text,
	"source_id" text,
	"source_name" text,
	"position" integer NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_talk_speakers_retired_iff_deleted" CHECK (("programme_talk_speakers"."record_status" = 'retired') = ("programme_talk_speakers"."deleted_at" IS NOT NULL)),
	CONSTRAINT "programme_talk_speakers_position_bounds" CHECK ("programme_talk_speakers"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "programme_talk_speakers_source_whole" CHECK (num_nonnulls("programme_talk_speakers"."source_system", "programme_talk_speakers"."source_entity", "programme_talk_speakers"."source_id", "programme_talk_speakers"."source_name") IN (0, 4)),
	CONSTRAINT "programme_talk_speakers_expert_or_source" CHECK ("programme_talk_speakers"."expert_id" IS NOT NULL OR "programme_talk_speakers"."source_id" IS NOT NULL),
	CONSTRAINT "programme_talk_speakers_source_name_bounds" CHECK (char_length("programme_talk_speakers"."source_name") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE TABLE "programme_talks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"section_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"topic" text NOT NULL,
	"organisation_id" uuid,
	"position" integer NOT NULL,
	"record_status" "record_status" DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_talks_retired_iff_deleted" CHECK (("programme_talks"."record_status" = 'retired') = ("programme_talks"."deleted_at" IS NOT NULL)),
	CONSTRAINT "programme_talks_position_bounds" CHECK ("programme_talks"."position" BETWEEN 0 AND 32767),
	CONSTRAINT "programme_talks_topic_bounds" CHECK (char_length("programme_talks"."topic") BETWEEN 1 AND 1000),
	CONSTRAINT "programme_talks_ends_after_start" CHECK ("programme_talks"."ends_at" > "programme_talks"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "event_photos" ADD CONSTRAINT "event_photos_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_photos" ADD CONSTRAINT "event_photos_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_programme_files" ADD CONSTRAINT "event_programme_files_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_programme_files" ADD CONSTRAINT "event_programme_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_days" ADD CONSTRAINT "programme_days_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_section_moderators" ADD CONSTRAINT "programme_section_moderators_expert_id_experts_id_fk" FOREIGN KEY ("expert_id") REFERENCES "public"."experts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_section_moderators" ADD CONSTRAINT "programme_section_moderators_section_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."programme_sections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_sections" ADD CONSTRAINT "programme_sections_day_id_programme_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."programme_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" ADD CONSTRAINT "programme_talk_speakers_talk_id_programme_talks_id_fk" FOREIGN KEY ("talk_id") REFERENCES "public"."programme_talks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" ADD CONSTRAINT "programme_talk_speakers_expert_id_experts_id_fk" FOREIGN KEY ("expert_id") REFERENCES "public"."experts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_talks" ADD CONSTRAINT "programme_talks_section_id_programme_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."programme_sections"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_talks" ADD CONSTRAINT "programme_talks_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_photos_event_position_key" ON "event_photos" USING btree ("event_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "event_photos_event_file_key" ON "event_photos" USING btree ("event_id","file_id");--> statement-breakpoint
CREATE INDEX "event_photos_file_id_idx" ON "event_photos" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_programme_files_event_position_key" ON "event_programme_files" USING btree ("event_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "event_programme_files_event_file_key" ON "event_programme_files" USING btree ("event_id","file_id");--> statement-breakpoint
CREATE INDEX "event_programme_files_file_id_idx" ON "event_programme_files" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_days_event_position_active_uniq" ON "programme_days" USING btree ("event_id","position") WHERE "programme_days"."record_status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "programme_section_moderators_position_active_uniq" ON "programme_section_moderators" USING btree ("section_id","position") WHERE "programme_section_moderators"."record_status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "programme_section_moderators_expert_active_uniq" ON "programme_section_moderators" USING btree ("section_id","expert_id") WHERE "programme_section_moderators"."record_status" = 'active';--> statement-breakpoint
CREATE INDEX "programme_section_moderators_expert_id_idx" ON "programme_section_moderators" USING btree ("expert_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_sections_day_position_active_uniq" ON "programme_sections" USING btree ("day_id","position") WHERE "programme_sections"."record_status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "programme_talk_speakers_position_active_uniq" ON "programme_talk_speakers" USING btree ("talk_id","position") WHERE "programme_talk_speakers"."record_status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "programme_talk_speakers_expert_active_uniq" ON "programme_talk_speakers" USING btree ("talk_id","expert_id") WHERE "programme_talk_speakers"."record_status" = 'active';--> statement-breakpoint
CREATE INDEX "programme_talk_speakers_expert_id_idx" ON "programme_talk_speakers" USING btree ("expert_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programme_talks_section_position_active_uniq" ON "programme_talks" USING btree ("section_id","position") WHERE "programme_talks"."record_status" = 'active';--> statement-breakpoint
CREATE INDEX "programme_talks_organisation_id_idx" ON "programme_talks" USING btree ("organisation_id");--> statement-breakpoint

-- One files row per old key and one link at the first position per event. The size and
-- checksum stay NULL: SQL cannot read the object store. A repeat adds nothing. The
-- foreign keys above already hold off every write of `events` until the commit.
INSERT INTO "files" ("storage_key", "kind", "mime_type")
SELECT "program_pdf_ref", 'programme_file', 'application/pdf' FROM "events" WHERE "program_pdf_ref" IS NOT NULL
ON CONFLICT ("storage_key") DO NOTHING;--> statement-breakpoint
INSERT INTO "event_programme_files" ("event_id", "file_id", "position")
SELECT e."id", f."id", 1 FROM "events" e JOIN "files" f ON f."storage_key" = e."program_pdf_ref"
 WHERE NOT EXISTS (SELECT 1 FROM "event_programme_files" l WHERE l."event_id" = e."id");--> statement-breakpoint

-- This release writes only the links, the older ones only the key. Two triggers keep
-- `events.program_pdf_ref` equal to the storage key of the event's first programme file
-- after a write of either. Each writes the other side only where the two differ, so the
-- write it causes finds them equal and stops. Both go with the column.
--
-- The key was written: the first link follows it. A cleared key takes away the first
-- file; the next one, if any, then gives the event its key. An older release deletes the
-- replaced object itself, so its files row goes too, unless a link still holds it: every
-- link to `files` is ON DELETE RESTRICT.
CREATE FUNCTION "link_programme_file_of_key"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  first_link record;
  new_file uuid;
BEGIN
  SELECT l."id", l."file_id", f."storage_key" INTO first_link
    FROM "event_programme_files" l JOIN "files" f ON f."id" = l."file_id"
   WHERE l."event_id" = NEW."id" ORDER BY l."position" LIMIT 1;
  IF NEW."program_pdf_ref" IS NOT DISTINCT FROM first_link."storage_key" THEN
    RETURN NULL;
  END IF;
  IF NEW."program_pdf_ref" IS NULL THEN
    DELETE FROM "event_programme_files" WHERE "id" = first_link."id";
  ELSE
    INSERT INTO "files" ("storage_key", "kind", "mime_type")
    VALUES (NEW."program_pdf_ref", 'programme_file', 'application/pdf')
    ON CONFLICT ("storage_key") DO NOTHING;
    SELECT "id" INTO new_file FROM "files" WHERE "storage_key" = NEW."program_pdf_ref";
    IF first_link."id" IS NULL THEN
      INSERT INTO "event_programme_files" ("event_id", "file_id", "position")
      VALUES (NEW."id", new_file, 1);
    ELSE
      UPDATE "event_programme_files" SET "file_id" = new_file, "title" = NULL, "updated_at" = now()
       WHERE "id" = first_link."id";
    END IF;
  END IF;
  BEGIN
    DELETE FROM "files" WHERE "id" = first_link."file_id";
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  RETURN NULL;
END;
$$;--> statement-breakpoint
-- A link was written: the key follows the first one. The event row is locked first, so
-- of two transactions that write links of one event the later sees the earlier's.
CREATE FUNCTION "key_of_first_programme_file"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner uuid;
  first_key text;
BEGIN
  FOR owner IN SELECT DISTINCT o FROM unnest(ARRAY[OLD."event_id", NEW."event_id"]) o WHERE o IS NOT NULL ORDER BY o LOOP
    PERFORM 1 FROM "events" WHERE "id" = owner FOR NO KEY UPDATE;
    first_key := (
      SELECT f."storage_key"
        FROM "event_programme_files" l JOIN "files" f ON f."id" = l."file_id"
       WHERE l."event_id" = owner ORDER BY l."position" LIMIT 1
    );
    UPDATE "events" SET "program_pdf_ref" = first_key
     WHERE "id" = owner AND "program_pdf_ref" IS DISTINCT FROM first_key;
  END LOOP;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "events_programme_file_link" AFTER INSERT OR UPDATE OF "program_pdf_ref" ON "events"
FOR EACH ROW EXECUTE FUNCTION "link_programme_file_of_key"();--> statement-breakpoint
CREATE TRIGGER "event_programme_files_key" AFTER INSERT OR UPDATE OR DELETE ON "event_programme_files"
FOR EACH ROW EXECUTE FUNCTION "key_of_first_programme_file"();--> statement-breakpoint

-- 010 EARS-1, EARS-7: from here on every write of the new tables is in the ledger; the
-- links of the backfill above are not, like the keys they repeat. The name and the
-- source record of an unmatched person are masked there. Mirrors `AUDIT_PD_COLUMNS`
-- (packages/db/src/audit.ts); the parity e2e asserts both.
CREATE OR REPLACE FUNCTION audit_pd_columns(p_table text) RETURNS text[] AS $$
  SELECT CASE p_table
    WHEN 'users' THEN ARRAY['email', 'phone', 'display_name', 'birth_date', 'surname', 'first_name', 'patronymic', 'gender', 'settlement_id', 'settlement_source_text', 'social_links']
    WHEN 'user_contacts' THEN ARRAY['value']
    WHEN 'doctor_workplaces' THEN ARRAY['med_organisation_id', 'source_text', 'position']
    WHEN 'memberships' THEN ARRAY['organisation_id', 'source_text']
    WHEN 'consent_records' THEN ARRAY['user_id']
    WHEN 'registrations' THEN ARRAY['answers']
    WHEN 'congress_submissions' THEN ARRAY['authors']
    WHEN 'learning_feedback' THEN ARRAY['text']
    WHEN 'applications' THEN ARRAY['payload', 'contact', 'subject_line']
    WHEN 'application_notes' THEN ARRAY['body']
    WHEN 'programme_section_moderators' THEN ARRAY['source_id', 'source_name']
    WHEN 'programme_talk_speakers' THEN ARRAY['source_id', 'source_name']
    ELSE ARRAY[]::text[]
  END;
$$ LANGUAGE sql IMMUTABLE;--> statement-breakpoint
CREATE TRIGGER "programme_days_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "programme_days" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "programme_sections_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "programme_sections" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "programme_talks_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "programme_talks" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "programme_section_moderators_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "programme_section_moderators" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "programme_talk_speakers_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "programme_talk_speakers" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "event_programme_files_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "event_programme_files" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER "event_photos_audit" AFTER INSERT OR UPDATE OR DELETE
  ON "event_photos" FOR EACH ROW EXECUTE FUNCTION audit_row_change();
