---
"@ds/db": minor
"@ds/api": minor
---

#4561: `agent_ro` carries a read view for every table of `public`, each with every column the A1 boundary allows; a table without a view is named in the new `AGENT_RO_EXCLUDED_TABLES` with its reason, and the api e2e fails a table with neither. New column class `vocabulary`: a `text` column a validated CHECK constraint restricts to a literal list (applications kind/status/outcome/notices, congress kinds and statuses, points and learning vocabularies), proven from the catalogue. The views are a derived layer: `packages/db/src/agent-ro/views.sql` is their one source, and every migrate (`packages/db/scripts/migrate.mjs` behind `drizzle:migrate` / `drizzle:migrate:ci`, and the prod migration rehearsal) drops them before the pending migrations and re-creates them after, so no migration has to work around a view; migration 0090 drops the views 0082 created on a database migrated from empty.
