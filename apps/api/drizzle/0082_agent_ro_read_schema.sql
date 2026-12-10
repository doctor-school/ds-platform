-- Release-pipeline spec A1 «The role is the boundary» / «Column manifest» (#4399):
-- the read schema `agent_ro`, the role `agent_ro` (NOLOGIN — LOGIN is per-box
-- converge state, never a migration) and the non-login owner role
-- `agent_ro_owner` of its views. Every view column is declared with its class in
-- `packages/db/src/agent-ro/manifest.ts`; `apps/api/test/db/agent-ro.e2e-spec.ts`
-- holds the two together and checks the role's effective privileges.
--
-- Idempotent: roles are cluster-wide, so on a cluster where another database
-- already ran this file (or on a prod-shaped cluster where the role exists) the
-- roles are kept and only their attributes re-asserted; LOGIN is never touched
-- on an existing role. Views are CREATE OR REPLACE.
DO $$
BEGIN
  BEGIN
    CREATE ROLE agent_ro NOLOGIN;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    CREATE ROLE agent_ro_owner NOLOGIN;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END
$$;--> statement-breakpoint
ALTER ROLE agent_ro NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;--> statement-breakpoint
ALTER ROLE agent_ro_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS agent_ro;--> statement-breakpoint
REVOKE ALL ON SCHEMA agent_ro FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA agent_ro TO agent_ro;--> statement-breakpoint
-- The view owner reads exactly the source columns the views name: a view is
-- checked with its owner's privileges, so a column outside these grants cannot
-- be read through a view even if one named it.
GRANT SELECT (id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at, updated_at) ON public.users TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, kind_id, state, origin, participation_format, audience, starts_at, duration_min, seats_left, hide_sign_up_count, show_presence_count, version, live_at, recording_expected_by, record_status, deleted_at, created_at, updated_at) ON public.events TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (event_id, provider, record_status, deleted_at) ON public.stream_config TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at, version, created_at, updated_at) ON public.event_recordings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, created_at) ON public.event_role_grants TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at, account_created_by_intake, record_status, deleted_at) ON public.registrations TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (registration_id, day, present) ON public.registration_attendance TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, beat_at) ON public.presence_beats TO agent_ro_owner;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.users AS
  SELECT id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at, updated_at
  FROM public.users;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.events AS
  SELECT id, kind_id, state, origin, participation_format, audience, starts_at, duration_min, seats_left,
         hide_sign_up_count, show_presence_count, version, live_at, recording_expected_by,
         record_status, deleted_at, created_at, updated_at
  FROM public.events;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.stream_config AS
  SELECT event_id, provider, record_status, deleted_at
  FROM public.stream_config;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_recordings AS
  SELECT id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at, version, created_at, updated_at
  FROM public.event_recordings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_role_grants AS
  SELECT id, user_id, event_id, created_at
  FROM public.event_role_grants;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.registrations AS
  SELECT id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at,
         account_created_by_intake, record_status, deleted_at
  FROM public.registrations;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.registration_attendance AS
  SELECT registration_id, day, present
  FROM public.registration_attendance;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.presence_beats AS
  SELECT id, user_id, event_id, beat_at
  FROM public.presence_beats;--> statement-breakpoint
DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'agent_ro' AND c.relkind = 'v'
  LOOP
    EXECUTE format('ALTER VIEW agent_ro.%I OWNER TO agent_ro_owner', v.relname);
    EXECUTE format('REVOKE ALL ON agent_ro.%I FROM PUBLIC', v.relname);
    EXECUTE format('GRANT SELECT ON agent_ro.%I TO agent_ro', v.relname);
  END LOOP;
END
$$;--> statement-breakpoint
-- A1: «the migrations keep every SECURITY DEFINER function non-executable by
-- PUBLIC» — `agent_ro` holds EXECUTE only through PUBLIC, so this closes every
-- definer-rights path for it. Superuser callers are unaffected.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
  END LOOP;
END
$$;
