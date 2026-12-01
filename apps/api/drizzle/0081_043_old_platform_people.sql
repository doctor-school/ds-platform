CREATE TABLE "old_platform_people" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"webuser_id" text,
	"bubble_user_id" text,
	"source_modified_at" timestamp with time zone,
	"first_imported_at" timestamp with time zone NOT NULL,
	"last_imported_at" timestamp with time zone NOT NULL,
	CONSTRAINT "old_platform_people_webuser_id_unique" UNIQUE("webuser_id"),
	CONSTRAINT "old_platform_people_bubble_user_id_unique" UNIQUE("bubble_user_id"),
	CONSTRAINT "old_platform_people_old_id_present" CHECK ("old_platform_people"."webuser_id" IS NOT NULL OR "old_platform_people"."bubble_user_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "old_platform_people" ADD CONSTRAINT "old_platform_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER old_platform_people_audit AFTER INSERT OR UPDATE OR DELETE
  ON "old_platform_people" FOR EACH ROW EXECUTE FUNCTION audit_row_change();