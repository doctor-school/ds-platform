-- ADR-0016 design §2.1 (#4604) contract step: old_platform_people keeps the
-- account, its consent source and the old registration date. The old ids, the
-- source modification date and the run times live in migration_crosswalk
-- (§2.20), where 0089 copied every value these five columns held.
ALTER TABLE "old_platform_people" DROP CONSTRAINT "old_platform_people_webuser_id_unique";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP CONSTRAINT "old_platform_people_bubble_user_id_unique";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP COLUMN "webuser_id";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP COLUMN "bubble_user_id";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP COLUMN "source_modified_at";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP COLUMN "first_imported_at";--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP COLUMN "last_imported_at";
