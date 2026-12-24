-- #4606 (ADR-0016 design §2.21) — `experts.photo_ref`, `organisations.logo_ref` and
-- `projects.cover_ref` go; the `*_file_id` links hold the same pictures. drizzle-kit
-- did not generate the drops: the snapshot of 0111 already has no such columns.
--
-- A key that no link carries would be a picture lost with its column.
DO $$
DECLARE
  lost_photos bigint;
  lost_logos bigint;
  lost_covers bigint;
BEGIN
  SELECT count(*) INTO lost_photos
    FROM "experts" o LEFT JOIN "files" f ON f."id" = o."photo_file_id"
   WHERE o."photo_ref" IS NOT NULL AND o."photo_ref" IS DISTINCT FROM f."storage_key";
  SELECT count(*) INTO lost_logos
    FROM "organisations" o LEFT JOIN "files" f ON f."id" = o."logo_file_id"
   WHERE o."logo_ref" IS NOT NULL AND o."logo_ref" IS DISTINCT FROM f."storage_key";
  SELECT count(*) INTO lost_covers
    FROM "projects" o LEFT JOIN "files" f ON f."id" = o."cover_file_id"
   WHERE o."cover_ref" IS NOT NULL AND o."cover_ref" IS DISTINCT FROM f."storage_key";
  IF lost_photos + lost_logos + lost_covers > 0 THEN
    RAISE EXCEPTION 'rows with an old media key that their file link does not hold — experts: %, organisations: %, projects: %. Link the files first.',
      lost_photos, lost_logos, lost_covers;
  END IF;
END $$;--> statement-breakpoint

-- A release older than 0110 changed only the key, so the row of the file it replaced
-- or cleared stayed. An unlinked row with a `source_url` came from the old platform
-- and waits for its owner (#4612).
-- Such a release also scheduled the cleanup of the object. A row unlinked by hand has
-- no such job, and without its row nothing would ever find the object: it gets one.
-- The worker keeps an object anything still uses, and deleting an absent one is no
-- error. It reads only `object_key`; the owner is unknown, so `entity_id` holds the
-- file's own id. Only these three kinds are ever stored without a `source_url`.
WITH "gone" AS (
  DELETE FROM "files" f
   WHERE f."source_url" IS NULL
     AND NOT EXISTS (SELECT 1 FROM "users" WHERE "avatar_file_id" = f."id")
     AND NOT EXISTS (SELECT 1 FROM "experts" WHERE "photo_file_id" = f."id")
     AND NOT EXISTS (SELECT 1 FROM "organisations" WHERE "logo_file_id" = f."id")
     AND NOT EXISTS (SELECT 1 FROM "projects" WHERE "cover_file_id" = f."id")
     AND NOT EXISTS (SELECT 1 FROM "event_recordings" WHERE "poster_file_id" = f."id")
  RETURNING f."id", f."storage_key", f."kind"
)
INSERT INTO "media_cleanup_jobs" ("cleanup_kind", "entity_kind", "entity_id", "slot", "object_key", "cdn_key")
SELECT 'clear',
       (CASE g."kind" WHEN 'logo' THEN 'partner' WHEN 'cover' THEN 'project' ELSE 'expert' END)::"media_entity_kind",
       g."id",
       (CASE g."kind" WHEN 'logo' THEN 'logo' WHEN 'cover' THEN 'cover' ELSE 'photo' END)::"media_slot",
       g."storage_key", g."storage_key"
  FROM "gone" g
 WHERE NOT EXISTS (
   SELECT 1 FROM "media_cleanup_jobs" j WHERE j."status" = 'active' AND j."object_key" = g."storage_key"
 );--> statement-breakpoint

-- SQL cannot read an object, so a missing size or checksum is settled by hand, never here.
DO $$
DECLARE
  undescribed bigint;
BEGIN
  SELECT count(*) INTO undescribed FROM "files" WHERE "size_bytes" IS NULL OR "checksum" IS NULL;
  IF undescribed > 0 THEN
    RAISE EXCEPTION '% files rows have no size and checksum. The hourly pass of the previous release fills them, except where the object is missing or empty; settle those rows first.',
      undescribed;
  END IF;
END $$;--> statement-breakpoint

DROP TRIGGER "experts_photo_file_link" ON "experts";--> statement-breakpoint
DROP TRIGGER "organisations_logo_file_link" ON "organisations";--> statement-breakpoint
DROP TRIGGER "projects_cover_file_link" ON "projects";--> statement-breakpoint
DROP FUNCTION "link_file_of_media_key"();--> statement-breakpoint
ALTER TABLE "experts" DROP COLUMN "photo_ref";--> statement-breakpoint
ALTER TABLE "organisations" DROP COLUMN "logo_ref";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "cover_ref";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_size_and_checksum_together";--> statement-breakpoint
ALTER TABLE "files" ALTER COLUMN "size_bytes" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "files" ALTER COLUMN "checksum" SET NOT NULL;
