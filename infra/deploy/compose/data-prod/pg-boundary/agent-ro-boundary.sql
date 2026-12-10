-- The database half of the `agent_ro` boundary and its activation state (#4400;
-- release-pipeline spec A1 «Network and database boundary — both», «Activation
-- order, enforced by the box»). One statement, run as the cluster superuser `ds`
-- by the data-prod `converge` and `data-up` unit of infra/deploy/bin/ds-deploy-entrypoint and by
-- `pnpm dev:up` (tools/dev/run.mjs) on the dev stand. The caller replaces
-- @LOGIN@ with LOGIN (the activation marker exists) or NOLOGIN (anywhere else).
--
-- zitadel: no PUBLIC CONNECT, so `agent_ro` cannot open it even if a pg_hba line
-- drifts; zitadel's own role `ds` keeps an explicit grant. Only where the
-- database exists (a cluster without Zitadel skips it).
-- agent_ro: created NOLOGIN by migration 0082; until that migration has run on
-- this cluster there is no role to alter. NOLOGIN also ends its open sessions.
DO $boundary$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'zitadel') THEN
    REVOKE CONNECT ON DATABASE zitadel FROM PUBLIC;
    GRANT CONNECT ON DATABASE zitadel TO ds;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent_ro') THEN
    ALTER ROLE agent_ro @LOGIN@;
    IF '@LOGIN@' = 'NOLOGIN' THEN
      PERFORM pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'agent_ro';
    END IF;
  END IF;
END
$boundary$;
