-- Old-platform raw landing (#4420): the schemas and the load log.
--
-- Outside the Drizzle app schema on purpose: drizzle-kit reads the `public`
-- schema only, so neither `drizzle-kit check` nor an app migration ever sees
-- these objects, and no app code reads them. Re-runnable (IF NOT EXISTS only).
CREATE SCHEMA IF NOT EXISTS raw_meta;
CREATE SCHEMA IF NOT EXISTS raw_bubble;
CREATE SCHEMA IF NOT EXISTS raw_directual;
CREATE SCHEMA IF NOT EXISTS raw_supabase;

-- One row per file (or per COPY block of the Supabase dump) per run; a re-run
-- adds rows, the newest per target is the current one.
CREATE TABLE IF NOT EXISTS raw_meta.loads (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL,            -- bubble | directual | supabase
  file_name text NOT NULL,         -- the export file's name
  source_object text,              -- the dump's schema.table; NULL for a CSV
  target_table text,               -- schema.table landed; NULL when skipped
  outcome text NOT NULL CHECK (outcome IN ('loaded', 'skipped')),
  rows_in_file bigint NOT NULL,    -- data rows counted in the file
  rows_loaded bigint NOT NULL,     -- count(*) of the target inside the load transaction
  file_sha256 text NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now()
);

-- The original header of every CSV column: a header longer than Postgres's
-- 63-byte identifier, empty or duplicated is named differently in the table,
-- and its original text stays here.
CREATE TABLE IF NOT EXISTS raw_meta.columns (
  target_table text NOT NULL,
  ordinal integer NOT NULL,
  column_name text NOT NULL,
  header text NOT NULL,
  PRIMARY KEY (target_table, ordinal)
);
