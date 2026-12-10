CREATE TYPE "public"."old_platform_consent_source" AS ENUM('form-registrant', 'bulk-2023');--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD COLUMN "consent_source" "old_platform_consent_source" NOT NULL;--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD COLUMN "old_registered_at" timestamp with time zone;