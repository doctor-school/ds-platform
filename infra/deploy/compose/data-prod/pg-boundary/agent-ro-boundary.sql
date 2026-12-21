-- The database half of the `agent_ro` boundary and its activation state (#4400;
-- release-pipeline spec A1 «Network and database boundary — both», «Activation
-- order, enforced by the box»). One statement, run as the cluster superuser `ds`
-- by the data-prod `converge` and `data-up` unit of infra/deploy/bin/ds-deploy-entrypoint and by
-- `pnpm dev:up` (tools/dev/run.mjs) on the dev stand. The caller replaces
-- @LOGIN@ with LOGIN (the activation marker exists) or NOLOGIN (anywhere else).
--
-- zitadel, and every restored zitadel_r<N> (#4932): no PUBLIC CONNECT, so `agent_ro` cannot open it even if a pg_hba line
-- drifts; zitadel's own role `ds` keeps an explicit grant. Only where the
-- database exists (a cluster without Zitadel skips it).
-- agent_ro: created NOLOGIN by migration 0082; until that migration has run on
-- this cluster there is no role to alter. NOLOGIN also ends its open sessions.
DO $boundary$
DECLARE
  idp name;
BEGIN
  FOR idp IN SELECT datname FROM pg_database WHERE datname ~ '^zitadel(_r[1-9][0-9]{0,3})?$' LOOP
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', idp);
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ds', idp);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_ro') THEN
    ALTER ROLE agent_ro @LOGIN@;
    IF '@LOGIN@' = 'NOLOGIN' THEN
      PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'agent_ro';
    END IF;
  END IF;
END
$boundary$;
