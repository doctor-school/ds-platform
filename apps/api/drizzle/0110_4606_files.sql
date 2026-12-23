CREATE TYPE "public"."file_kind" AS ENUM('person_photo', 'expert_photo', 'logo', 'cover', 'poster', 'programme_file', 'document');--> statement-breakpoint
ALTER TYPE "public"."media_entity_kind" ADD VALUE 'event_recording';--> statement-breakpoint
ALTER TYPE "public"."media_slot" ADD VALUE 'poster';--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" text NOT NULL,
	"kind" "file_kind" NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint,
	"checksum" text,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_size_and_checksum_together" CHECK (("files"."size_bytes" IS NULL) = ("files"."checksum" IS NULL)),
	CONSTRAINT "files_size_bytes_positive" CHECK ("files"."size_bytes" > 0),
	CONSTRAINT "files_checksum_sha256" CHECK ("files"."checksum" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "experts" DROP CONSTRAINT "experts_content_removed_shape";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_file_id" uuid;--> statement-breakpoint
ALTER TABLE "experts" ADD COLUMN "photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "logo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "cover_file_id" uuid;--> statement-breakpoint
ALTER TABLE "event_recordings" ADD COLUMN "poster_file_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "files_storage_key_key" ON "files" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "files_checksum_idx" ON "files" USING btree ("checksum");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_file_id_files_id_fk" FOREIGN KEY ("avatar_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experts" ADD CONSTRAINT "experts_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_logo_file_id_files_id_fk" FOREIGN KEY ("logo_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_recordings" ADD CONSTRAINT "event_recordings_poster_file_id_files_id_fk" FOREIGN KEY ("poster_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "users_avatar_file_id_idx" ON "users" USING btree ("avatar_file_id");--> statement-breakpoint
CREATE INDEX "experts_photo_file_id_idx" ON "experts" USING btree ("photo_file_id");--> statement-breakpoint
CREATE INDEX "organisations_logo_file_id_idx" ON "organisations" USING btree ("logo_file_id");--> statement-breakpoint
CREATE INDEX "projects_cover_file_id_idx" ON "projects" USING btree ("cover_file_id");--> statement-breakpoint
CREATE INDEX "event_recordings_poster_file_id_idx" ON "event_recordings" USING btree ("poster_file_id");--> statement-breakpoint
ALTER TABLE "experts" ADD CONSTRAINT "experts_content_removed_shape" CHECK ("experts"."content_removed_at" IS NULL OR (
        "experts"."status" = 'retired'
        AND "experts"."deleted_at" IS NOT NULL
        AND "experts"."family_name" IS NULL
        AND "experts"."given_name" IS NULL
        AND "experts"."patronymic" IS NULL
        AND "experts"."photo_ref" IS NULL
        AND "experts"."photo_file_id" IS NULL
        AND "experts"."professional_role" IS NULL
        AND "experts"."credentials" IS NULL
        AND "experts"."affiliation" IS NULL
        AND "experts"."bio" IS NULL
      ));--> statement-breakpoint

-- ── ADR-0016 design §2.21 (#4606) — a file row and a link for every existing key ──
-- Every object under these keys is the normalizer's WebP. Its size and checksum
-- stay NULL: SQL cannot read the object store.
INSERT INTO "files" ("storage_key", "kind", "mime_type")
SELECT "photo_ref", 'expert_photo', 'image/webp' FROM "experts" WHERE "photo_ref" IS NOT NULL
ON CONFLICT ("storage_key") DO NOTHING;--> statement-breakpoint
INSERT INTO "files" ("storage_key", "kind", "mime_type")
SELECT "logo_ref", 'logo', 'image/webp' FROM "organisations" WHERE "logo_ref" IS NOT NULL
ON CONFLICT ("storage_key") DO NOTHING;--> statement-breakpoint
INSERT INTO "files" ("storage_key", "kind", "mime_type")
SELECT "cover_ref", 'cover', 'image/webp' FROM "projects" WHERE "cover_ref" IS NOT NULL
ON CONFLICT ("storage_key") DO NOTHING;--> statement-breakpoint
UPDATE "experts" SET "photo_file_id" = f."id" FROM "files" f WHERE f."storage_key" = "experts"."photo_ref";--> statement-breakpoint
UPDATE "organisations" SET "logo_file_id" = f."id" FROM "files" f WHERE f."storage_key" = "organisations"."logo_ref";--> statement-breakpoint
UPDATE "projects" SET "cover_file_id" = f."id" FROM "files" f WHERE f."storage_key" = "projects"."cover_ref";--> statement-breakpoint

-- The previous release writes only the `*_ref` key: between this migration and
-- the switch to the new release, and again after an app rollback. This trigger
-- moves the link with such a write, so the new release never shows the replaced
-- file or misses the new one. A write that sets the link itself passes unchanged.
-- Arguments: key column, link column, file kind. Dropped together with the keys.
CREATE FUNCTION "link_file_of_media_key"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb := '{}';
  new_key text := new_row ->> TG_ARGV[0];
  linked_file uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
  END IF;
  IF new_key IS NOT DISTINCT FROM old_row ->> TG_ARGV[0]
     OR new_row ->> TG_ARGV[1] IS DISTINCT FROM old_row ->> TG_ARGV[1] THEN
    RETURN NEW;
  END IF;
  IF new_key IS NOT NULL THEN
    INSERT INTO "files" ("storage_key", "kind", "mime_type")
    VALUES (new_key, TG_ARGV[2]::"file_kind", 'image/webp')
    ON CONFLICT ("storage_key") DO NOTHING;
    SELECT "id" INTO linked_file FROM "files" WHERE "storage_key" = new_key;
  END IF;
  RETURN jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[1], linked_file));
END;
$$;--> statement-breakpoint
CREATE TRIGGER "experts_photo_file_link" BEFORE INSERT OR UPDATE OF "photo_ref" ON "experts"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('photo_ref', 'photo_file_id', 'expert_photo');--> statement-breakpoint
CREATE TRIGGER "organisations_logo_file_link" BEFORE INSERT OR UPDATE OF "logo_ref" ON "organisations"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('logo_ref', 'logo_file_id', 'logo');--> statement-breakpoint
CREATE TRIGGER "projects_cover_file_link" BEFORE INSERT OR UPDATE OF "cover_ref" ON "projects"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('cover_ref', 'cover_file_id', 'cover');
