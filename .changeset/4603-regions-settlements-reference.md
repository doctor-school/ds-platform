---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
---

ADR-0016 design §2.15 (#4603): the region and settlement reference book. New tables `regions` (`fias_id` unique, `title`) and `settlements` (`fias_id` unique, `title`, `kind`, `region_id`, `retired_at`; a generated `search_title` with a pg_trgm GIN index), migration 0087. `pnpm gar:load <dir>` loads them from an extracted GAR archive (two levels: region and settlement), idempotent by `fias_id`, and prints a run report of rows inserted / updated / retired — a settlement GAR no longer holds as active is stamped retired, never deleted, and only within the regions the archive holds. `GET /v1/public/settlements/search?q=…&limit=…` (public) returns settlements by word prefix and by similar spelling, each with its region; retired settlements are not offered.
