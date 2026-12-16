-- No row value and no bind parameter in the server log (#4865). Run as the cluster
-- superuser `ds` by pg_boundary of infra/deploy/bin/ds-deploy-entrypoint (the data-prod
-- `converge`, every release, and the `data-up` unit), which then reloads the server and
-- reads the settings back.
--
-- ALTER SYSTEM writes postgresql.auto.conf in PGDATA, which is read after
-- postgresql.conf, so the settings hold for every database and survive a restart. All
-- three take effect on a reload. They are not in ../postgres/postgresql.conf because that
-- file is an input of the certified image: changing it recreates the database container.
-- ALTER SYSTEM cannot run in a transaction block: feed this file to `psql -f -`, never
-- to one `-c`.

-- The log drops DETAIL (the key of a unique violation), HINT, QUERY and CONTEXT. The
-- client still receives all of them, with the SQLSTATE and the constraint name.
ALTER SYSTEM SET log_error_verbosity = terse;
-- No bind parameters beside a slow statement (log_min_duration_statement).
ALTER SYSTEM SET log_parameter_max_length = 0;
-- No bind parameters beside a failed statement (the server default, made explicit).
ALTER SYSTEM SET log_parameter_max_length_on_error = 0;

-- GlitchTip before v6.2 writes the values into the statement text itself (psycopg
-- client-side binding), which no setting above removes, so its database logs no
-- statement text. Applies to new sessions. Absent on a cluster without GlitchTip.
DO $glitchtip$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'glitchtip') THEN
    ALTER DATABASE glitchtip SET log_min_error_statement = panic;
    ALTER DATABASE glitchtip SET log_min_duration_statement = -1;
  END IF;
END
$glitchtip$;
