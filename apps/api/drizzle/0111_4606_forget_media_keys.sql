-- #4606 — the code no longer declares `experts.photo_ref`, `organisations.logo_ref`
-- and `projects.cover_ref`, so this migration's snapshot has no such columns. The
-- columns themselves stay: the release running between migrate and swap, and an app
-- rolled back to it, still name them in every insert, RETURNING and full-row select
-- of the three tables and in each write that changes a picture.
-- Their drop is a separate PR of #4606, shipped once no such release is live or a
-- rollback target. drizzle-kit generated three `DROP COLUMN` here; do not restore them.
ALTER TABLE "experts" DROP CONSTRAINT "experts_content_removed_shape";--> statement-breakpoint
ALTER TABLE "experts" ADD CONSTRAINT "experts_content_removed_shape" CHECK ("experts"."content_removed_at" IS NULL OR (
        "experts"."status" = 'retired'
        AND "experts"."deleted_at" IS NOT NULL
        AND "experts"."family_name" IS NULL
        AND "experts"."given_name" IS NULL
        AND "experts"."patronymic" IS NULL
        AND "experts"."photo_file_id" IS NULL
        AND "experts"."professional_role" IS NULL
        AND "experts"."credentials" IS NULL
        AND "experts"."affiliation" IS NULL
        AND "experts"."bio" IS NULL
      ));--> statement-breakpoint

-- This release writes only the link, the older ones the old key (0110) or both. The
-- side a write leaves alone follows the other, so the key and the link always agree:
-- a stale key would outlive an expert's content removal, would keep an object
-- «still referenced» after an app rollback, and at the drop would look like a lost
-- link. A write that changes both passes unchanged.
-- Arguments: key column, link column, file kind. Dropped together with the keys.
CREATE OR REPLACE FUNCTION "link_file_of_media_key"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb := '{}';
  new_key text := new_row ->> TG_ARGV[0];
  new_link uuid := new_row ->> TG_ARGV[1];
  key_changed boolean;
  link_changed boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
  END IF;
  key_changed := new_key IS DISTINCT FROM old_row ->> TG_ARGV[0];
  link_changed := new_link IS DISTINCT FROM (old_row ->> TG_ARGV[1])::uuid;
  IF key_changed = link_changed THEN
    RETURN NEW;
  END IF;
  IF link_changed THEN
    new_key := (SELECT "storage_key" FROM "files" WHERE "id" = new_link);
    RETURN jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[0], new_key));
  END IF;
  new_link := NULL;
  IF new_key IS NOT NULL THEN
    INSERT INTO "files" ("storage_key", "kind", "mime_type")
    VALUES (new_key, TG_ARGV[2]::"file_kind", 'image/webp')
    ON CONFLICT ("storage_key") DO NOTHING;
    SELECT "id" INTO new_link FROM "files" WHERE "storage_key" = new_key;
  END IF;
  RETURN jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[1], new_link));
END;
$$;--> statement-breakpoint
CREATE OR REPLACE TRIGGER "experts_photo_file_link" BEFORE INSERT OR UPDATE OF "photo_ref", "photo_file_id" ON "experts"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('photo_ref', 'photo_file_id', 'expert_photo');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "organisations_logo_file_link" BEFORE INSERT OR UPDATE OF "logo_ref", "logo_file_id" ON "organisations"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('logo_ref', 'logo_file_id', 'logo');--> statement-breakpoint
CREATE OR REPLACE TRIGGER "projects_cover_file_link" BEFORE INSERT OR UPDATE OF "cover_ref", "cover_file_id" ON "projects"
FOR EACH ROW EXECUTE FUNCTION "link_file_of_media_key"('cover_ref', 'cover_file_id', 'cover');
