---
"@ds/db": minor
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
---

ADR-0016 design §2.16 (#4605): the medical organisation reference book. New table `med_organisations` (`frmo_id` unique, `title`, `short_title`, `ogrn`, `inn`, `settlement_id`, `address`, `type`, `parent_id`, `retired_at`; generated search columns with pg_trgm GIN indexes) and `organisations.med_organisation_id`, migration 0096. `pnpm frmo:load <csv>` loads it from FRMO's CSV, idempotent by `frmo_id`, and prints a run report; an organisation closed in FRMO or gone from it is stamped retired, never deleted, and a partial or defective file changes nothing. `GET /v1/public/med-organisations/search?q=…&limit=…&settlementId=…&regionId=…` (public) returns organisations by word prefix of the short or full name and by similar spelling of the short one, each with its settlement and region; retired ones are not offered.
