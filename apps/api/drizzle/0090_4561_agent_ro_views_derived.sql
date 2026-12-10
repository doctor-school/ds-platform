-- #4561: from here on the `agent_ro` read views are a derived layer, re-created
-- after every migrate from `packages/db/src/agent-ro/views.sql` (release-pipeline
-- spec A1 «Column manifest»). Every migrate path drops them before the pending
-- migrations (`packages/db/src/agent-ro/drop.sql`), but on a database migrated
-- from empty the views 0082 creates exist inside the same run: this drops them,
-- so no later migration has to work around a view reading what it changes.
-- The roles and the schema stay as 0082 made them.
DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'agent_ro' AND c.relkind = 'v'
  LOOP
    EXECUTE format('DROP VIEW agent_ro.%I', v.relname);
  END LOOP;
END
$$;
