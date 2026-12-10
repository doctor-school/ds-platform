CREATE TYPE "public"."merge_log_entity" AS ENUM('person', 'expert');--> statement-breakpoint
CREATE TYPE "public"."migration_source_system" AS ENUM('bubble', 'directual', 'intake-2024', 'shared-folder-2026-12-08', 'getcourse', 'external');--> statement-breakpoint
CREATE TYPE "public"."value_crosswalk_domain" AS ENUM('settlement', 'med-organisation', 'specialty', 'position', 'association');--> statement-breakpoint
CREATE TYPE "public"."value_crosswalk_method" AS ENUM('exact', 'normalised-key', 'similarity', 'reference-lookup', 'manual');--> statement-breakpoint
CREATE TYPE "public"."value_crosswalk_review_status" AS ENUM('auto-applied', 'queued', 'confirmed', 'rejected');--> statement-breakpoint
CREATE TABLE "merge_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity" "merge_log_entity" NOT NULL,
	"survivor_id" uuid NOT NULL,
	"merged_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"confidence" numeric(4, 3) NOT NULL,
	"merged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"merged_by_user_id" uuid,
	"merged_by_run" text,
	"undone_at" timestamp with time zone,
	"undone_by_user_id" uuid,
	"undone_by_run" text,
	CONSTRAINT "merge_log_not_self" CHECK ("merge_log"."survivor_id" <> "merge_log"."merged_id"),
	CONSTRAINT "merge_log_confidence_range" CHECK ("merge_log"."confidence" >= 0 AND "merge_log"."confidence" <= 1),
	CONSTRAINT "merge_log_merged_by_one" CHECK (("merge_log"."merged_by_user_id" IS NULL) <> ("merge_log"."merged_by_run" IS NULL)),
	CONSTRAINT "merge_log_undone_by_one" CHECK (("merge_log"."undone_at" IS NULL AND "merge_log"."undone_by_user_id" IS NULL AND "merge_log"."undone_by_run" IS NULL) OR ("merge_log"."undone_at" IS NOT NULL AND ("merge_log"."undone_by_user_id" IS NULL) <> ("merge_log"."undone_by_run" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "migration_crosswalk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_system" "migration_source_system" NOT NULL,
	"source_entity" text NOT NULL,
	"source_id" text NOT NULL,
	"target_table" text NOT NULL,
	"target_id" uuid NOT NULL,
	"source_modified_at" timestamp with time zone,
	"first_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "value_crosswalk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain" "value_crosswalk_domain" NOT NULL,
	"source_value" text NOT NULL,
	"normalised_key" text NOT NULL,
	"target_id" uuid,
	"target_value" text,
	"method" "value_crosswalk_method",
	"confidence" numeric(4, 3),
	"review_status" "value_crosswalk_review_status" DEFAULT 'queued' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "value_crosswalk_confidence_range" CHECK ("value_crosswalk"."confidence" IS NULL OR ("value_crosswalk"."confidence" >= 0 AND "value_crosswalk"."confidence" <= 1)),
	CONSTRAINT "value_crosswalk_reviewed_together" CHECK (("value_crosswalk"."reviewed_by_user_id" IS NULL) = ("value_crosswalk"."reviewed_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "old_platform_people" DROP CONSTRAINT "old_platform_people_old_id_present";--> statement-breakpoint
-- ADR-0016 §2.1 (#4604): the values name the kind of consent evidence; renamed
-- in place, so every stored row keeps its meaning (the generated drop/recreate
-- through text is replaced by these two statements).
ALTER TYPE "public"."old_platform_consent_source" RENAME VALUE 'form-registrant' TO 'form-checkbox';--> statement-breakpoint
ALTER TYPE "public"."old_platform_consent_source" RENAME VALUE 'bulk-2023' TO 'no-evidence';--> statement-breakpoint
ALTER TABLE "old_platform_people" ALTER COLUMN "first_imported_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "old_platform_people" ALTER COLUMN "last_imported_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "merge_log" ADD CONSTRAINT "merge_log_merged_by_user_id_users_id_fk" FOREIGN KEY ("merged_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_log" ADD CONSTRAINT "merge_log_undone_by_user_id_users_id_fk" FOREIGN KEY ("undone_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_crosswalk" ADD CONSTRAINT "value_crosswalk_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merge_log_survivor_idx" ON "merge_log" USING btree ("entity","survivor_id");--> statement-breakpoint
CREATE INDEX "merge_log_merged_idx" ON "merge_log" USING btree ("entity","merged_id");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_crosswalk_source_key" ON "migration_crosswalk" USING btree ("source_system","source_entity","source_id");--> statement-breakpoint
CREATE INDEX "migration_crosswalk_target_idx" ON "migration_crosswalk" USING btree ("target_table","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "value_crosswalk_source_key" ON "value_crosswalk" USING btree ("domain","source_value");--> statement-breakpoint
CREATE INDEX "value_crosswalk_normalised_idx" ON "value_crosswalk" USING btree ("domain","normalised_key");--> statement-breakpoint
CREATE INDEX "value_crosswalk_review_status_idx" ON "value_crosswalk" USING btree ("review_status");--> statement-breakpoint
CREATE TRIGGER migration_crosswalk_audit AFTER INSERT OR UPDATE OR DELETE
  ON "migration_crosswalk" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER merge_log_audit AFTER INSERT OR UPDATE OR DELETE
  ON "merge_log" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
CREATE TRIGGER value_crosswalk_audit AFTER INSERT OR UPDATE OR DELETE
  ON "value_crosswalk" FOR EACH ROW EXECUTE FUNCTION audit_row_change();--> statement-breakpoint
-- ADR-0016 §2.20 (#4604) expand step: the shipped old ids of old_platform_people
-- move into the provenance crosswalk, one row per id, with the person's source
-- date and run times. The old columns stay until the contract migration of a
-- following release drops them; a re-run of this copy adds nothing.
INSERT INTO "migration_crosswalk"
  ("source_system", "source_entity", "source_id", "target_table", "target_id",
   "source_modified_at", "first_run_at", "last_run_at")
SELECT 'directual', 'webuser', "webuser_id", 'users', "user_id",
       "source_modified_at", "first_imported_at", "last_imported_at"
  FROM "old_platform_people"
 WHERE "webuser_id" IS NOT NULL
ON CONFLICT ("source_system", "source_entity", "source_id") DO NOTHING;--> statement-breakpoint
INSERT INTO "migration_crosswalk"
  ("source_system", "source_entity", "source_id", "target_table", "target_id",
   "source_modified_at", "first_run_at", "last_run_at")
SELECT 'bubble', 'users', "bubble_user_id", 'users', "user_id",
       "source_modified_at", "first_imported_at", "last_imported_at"
  FROM "old_platform_people"
 WHERE "bubble_user_id" IS NOT NULL
ON CONFLICT ("source_system", "source_entity", "source_id") DO NOTHING;
