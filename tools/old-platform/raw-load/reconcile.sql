-- Old-platform raw landing (#4420): reconciliation, counts only.
-- The newest load per target; a row where rows_loaded <> rows_in_file is a defect.
-- `raw-load.mjs reconcile` adds the live count(*) of every target table.
WITH latest AS (
  SELECT DISTINCT ON (source, file_name, coalesce(source_object, ''))
         source, file_name, source_object, target_table, outcome,
         rows_in_file, rows_loaded, loaded_at
    FROM raw_meta.loads
   ORDER BY source, file_name, coalesce(source_object, ''), id DESC
)
SELECT source,
       count(*) FILTER (WHERE outcome = 'loaded') AS tables_loaded,
       count(*) FILTER (WHERE outcome = 'skipped') AS objects_skipped,
       sum(rows_in_file) FILTER (WHERE outcome = 'loaded') AS rows_in_files,
       sum(rows_loaded) FILTER (WHERE outcome = 'loaded') AS rows_loaded,
       sum(rows_in_file) FILTER (WHERE outcome = 'skipped') AS rows_skipped,
       count(*) FILTER (WHERE rows_loaded <> rows_in_file AND outcome = 'loaded') AS mismatches
  FROM latest
 GROUP BY source
 ORDER BY source;
