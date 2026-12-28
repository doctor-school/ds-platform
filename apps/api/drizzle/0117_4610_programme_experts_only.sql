-- #4610 (ADR-0016 design §2.18): a moderator or a speaker of a programme is always an
-- expert, so the four fields of the old source record go from the two reference tables.
--
-- The golden seed of the previous release writes one speaker with a source record and no
-- expert. Stage, its template database, the PR slots and seeded dev databases keep that
-- row between migrations, and the seed runs after migrate: without this delete the check
-- below would stop them all. The seed then writes the row again, with an expert. The
-- delete comes before the new mask, so the audit ledger still gets the row masked.
-- Production has no row of this namespace (`packages/db/src/seed/golden/ids.ts`).
DO $$
DECLARE
  c_golden_re constant text := '^20630063-[0-9a-f]{4}-4d5b-8b63-[0-9a-f]{12}$';
  moderators bigint;
  speakers bigint;
BEGIN
  DELETE FROM "programme_section_moderators" WHERE "source_id" IS NOT NULL AND "id"::text ~ c_golden_re;
  DELETE FROM "programme_talk_speakers" WHERE "source_id" IS NOT NULL AND "id"::text ~ c_golden_re;

  -- Any other such row would lose a person or the trace of one with the columns.
  SELECT count(*) INTO moderators FROM "programme_section_moderators"
   WHERE "expert_id" IS NULL OR "source_id" IS NOT NULL;
  SELECT count(*) INTO speakers FROM "programme_talk_speakers"
   WHERE "expert_id" IS NULL OR "source_id" IS NOT NULL;
  IF moderators + speakers > 0 THEN
    RAISE EXCEPTION 'programme people with no expert or with a source record — moderators: %, speakers: %. Give each an expert and clear the source record first.',
      moderators, speakers;
  END IF;
END $$;--> statement-breakpoint

ALTER TABLE "programme_section_moderators" DROP CONSTRAINT "programme_section_moderators_source_whole";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP CONSTRAINT "programme_section_moderators_expert_or_source";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP CONSTRAINT "programme_section_moderators_source_name_bounds";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP CONSTRAINT "programme_talk_speakers_source_whole";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP CONSTRAINT "programme_talk_speakers_expert_or_source";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP CONSTRAINT "programme_talk_speakers_source_name_bounds";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" ALTER COLUMN "expert_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" ALTER COLUMN "expert_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP COLUMN "source_system";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP COLUMN "source_entity";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP COLUMN "source_id";--> statement-breakpoint
ALTER TABLE "programme_section_moderators" DROP COLUMN "source_name";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP COLUMN "source_system";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP COLUMN "source_entity";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP COLUMN "source_id";--> statement-breakpoint
ALTER TABLE "programme_talk_speakers" DROP COLUMN "source_name";--> statement-breakpoint

-- 010 EARS-7: the two tables hold no personal data any more. Mirrors `AUDIT_PD_COLUMNS`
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
    ELSE ARRAY[]::text[]
  END;
$$ LANGUAGE sql IMMUTABLE;
