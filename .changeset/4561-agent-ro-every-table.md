---
"@ds/db": minor
"@ds/api": minor
---

#4561: `agent_ro` carries a read view for every table of `public` (migration 0090, a full restatement of the read schema), each with every column the A1 boundary allows; a table without a view is named in the new `AGENT_RO_EXCLUDED_TABLES` with its reason, and the api e2e fails a table with neither. New column class `vocabulary`: a `text` column a validated CHECK constraint restricts to a literal list (applications kind/status/outcome/notices, congress kinds and statuses, points and learning vocabularies), proven from the catalogue.
