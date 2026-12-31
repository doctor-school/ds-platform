---
"@ds/api": minor
---

#4498: `old-platform:publish`, an operator command of the old-platform migration. It publishes the experts and the organisations the import made as drafts, by the same rule as the admin's «Опубликовать», so the pages of the old events name their speakers and partners. Drafts an editor has to decide on stay and are counted by reason. It runs after `old-platform:programmes`, takes `--dry-run`, prints one JSON report of counts and writes nothing on a second run.
