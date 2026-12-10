-- The `agent_ro` read views, step 1 of 2: drop every view of the schema `agent_ro`
-- and every privilege of their owner `agent_ro_owner` on `public`
-- (release-pipeline spec A1 «Column manifest»). The views are a derived layer,
-- never something a schema migration has to work around: Postgres refuses
-- DROP TABLE / DROP COLUMN / ALTER COLUMN TYPE on anything a view reads, so every
-- migrate path runs this file BEFORE the pending migrations and `drop.sql` +
-- `views.sql` in one transaction AFTER them — `packages/db/scripts/migrate.mjs`
-- (the `drizzle:migrate` / `drizzle:migrate:ci` scripts of `apps/api`) and the
-- migration rehearsal of ds-data-prod (`infra/deploy/bin/rehearse-migration.py`).
--
-- Idempotent; a no-op before migration 0082 creates the schema and the roles.
-- The roles `agent_ro` / `agent_ro_owner` and the schema stay as 0082 made them.
DO $agent_ro$
DECLARE v record;
BEGIN
  FOR v IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'agent_ro' AND c.relkind = 'v'
  LOOP
    EXECUTE format('DROP VIEW agent_ro.%I', v.relname);
  END LOOP;
  -- Revoking a table privilege revokes its column privileges too: `views.sql`
  -- grants back exactly the source columns its views read.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_ro_owner') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agent_ro_owner;
  END IF;
END
$agent_ro$;
