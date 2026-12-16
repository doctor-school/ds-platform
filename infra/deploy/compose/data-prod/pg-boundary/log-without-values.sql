-- What the server log leaves out, so that people's data stays out of it (#4865). Run as
-- the cluster superuser `ds` by pg_boundary of infra/deploy/bin/ds-deploy-entrypoint (the
-- data-prod `converge`, every release, and the `data-up` unit), which then reloads the
-- server and reads the three ALTER SYSTEM settings back.
--
-- Covered: the DETAIL, HINT, QUERY and CONTEXT of an error and the bind parameters of any
-- statement, in every database; the statement text in the database `glitchtip` and of the
-- role `agent_ro`.
-- Not covered: a value inside the error message itself (`invalid input syntax for type
-- uuid: "..."`), and a value written into the statement text by any other session, when
-- the statement fails or is slow. The shipped reads that do that as `ds` turn statement
-- logging off for their own session (NO_STATEMENT_LOG in the entrypoint).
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

-- `pnpm prod:sql` runs free SQL as agent_ro, and its text may name a person. Only a
-- superuser may change these two, so they are set on the role here; they apply at its
-- next login and grant it nothing. Absent until migration 0082 has created the role.
DO $agent_ro$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_ro') THEN
    ALTER ROLE agent_ro SET log_min_error_statement = panic;
    ALTER ROLE agent_ro SET log_min_duration_statement = -1;
  END IF;
END
$agent_ro$;
