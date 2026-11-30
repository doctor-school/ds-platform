---
"@ds/api": minor
"@ds/schemas": minor
---

043 EARS-1 (#4358): the operator CLI `pnpm --filter @ds/api old-platform:import -- --source <dir> [--dry-run]` reads the old platform's exports — Bubble `Users`, Directual `WebUser`, Bubble `additionalUserEmails` and `additionalUserPhones`, and the Bubble and Directual specialty dictionaries — from the source directory, and refuses to start, exit 1, writing nothing, when a required file is missing, ambiguous or lacks a required column. It prints one counts-only JSON line, `OldPlatformImportReport` (new in `@ds/schemas`), with the rows read per export; the join, write and reconciliation counters fill as the sibling EARS slices land.
