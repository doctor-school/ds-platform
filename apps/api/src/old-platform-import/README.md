# old-platform-import

043 — the one-off import of the old Doctor.School platform's people (spec: `apps/docs/content/specs/features/043-old-platform-audience-migration/`). A shared-API capability with no HTTP surface; the operator runs it as a CLI.

```bash
# on the API host — a one-off api container, the export mounted read-only:
sudo docker compose run --rm --no-deps -v /srv/old-platform-export:/import:ro api \
  node dist/old-platform-import/old-platform-import.main.js --source /import [--dry-run]
# on a workstation, against the dev stand (synthetic fixtures only):
pnpm --filter @ds/api old-platform:import -- --source <dir> [--dry-run]
```

| File                                          | Role                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `export-sources.ts`                           | The required exports: file-name pattern, delimiter, required columns                                                                                                                                                                                                                                                                                                |
| `csv.ts`, `export-reader.ts`                  | EARS-1 — find, parse and validate the exports; a refusal (`missing-file`, `ambiguous-file`, `missing-column`, `unreadable-source`) carries no row value                                                                                                                                                                                                             |
| `join.ts`, `person-key.ts`, `source-dates.ts` | EARS-2 — the join of `WebUser` to Bubble `Users` (by `bubble_id`, then by the person key), the `WebUser`-first per-field rule over the shared fields, the fold of two `WebUser` rows on one Bubble user; the person key, the EARS-4 skip (`no-email`, `invalid-email`) and the EARS-3 fold of the people sharing a key (`keyPeople`); the two exports' date formats |
| `old-platform-import.service.ts`              | `OldPlatformImport.run(exports, { dryRun })` → `OldPlatformImportReport` (`@ds/schemas`); the plan by the `users` mirror e-mail and EARS-5 — a key no account holds is created through `AuthService.createPasswordlessAccount` (4 people at a time), its `old_platform_people` row (`@ds/db`) written by the callback in the account transaction; no consent row    |
| `old-platform-import.cli.ts`                  | Arguments, exit codes, stdout; the exports validate before the application context opens, so a refused run writes nothing                                                                                                                                                                                                                                           |
| `old-platform-import.main.ts`                 | The entry: boots an HTTP-less Nest context; stdout carries the report line only, every other line goes to stderr                                                                                                                                                                                                                                                    |

Exit code 0 prints one JSON report line; 1 prints a reason code on stderr. The pipeline after reading lands per EARS slice (join: #4359; key + merge, skip: #4360, #4361; create: #4362; #4363…#4371 follow); until a slice lands its counters stay at zero. Until #4363 (EARS-6) lands, a person whose key an account already holds is neither written nor counted. The exports never enter git, CI or an image — fixtures under `apps/api/test/old-platform-import/fixtures/` are synthetic.
