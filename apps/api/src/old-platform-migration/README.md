# Old-platform migration

The transforms that carry the old Doctor.School platform's data from the raw layer (`tools/old-platform/raw-load/`) into the DS model — ADR-0016 design §2.20 and the migration brief (`apps/docs/content/specs/product/old-platform-migration/brief.md`).

| Directory    | What                                                                                                                                                                                                                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cleansing/` | The cleansing step (brief step 4): the value rules, the reference level (`value_crosswalk`) and the `old-platform:cleanse` CLI with its reconciliation report. Exports `OldPlatformCleansingModule`, `OldPlatformCleansing`, the rules in `value-rules.ts` and `reference-level.ts`. See `cleansing/README.md`. |
| `people/`    | The people import (#4490): raw person rows → source records → one plan per person → the accounts, with the `old-platform:people` CLI and its report. See `people/README.md`.                                                                                                                                    |
| `speakers/`  | The speakers import (#4611): old speakers → experts and their account links, with the `old-platform:speakers` CLI; run after `people/`. See `speakers/README.md`.                                                                                                                                               |

`raw-layer.ts` reads the raw tables and `merge-survivors.ts` leads from a merged row to the one that stands; both imports use them.

After every import, on stage and in production, the next step is the read-only audit queries in `tools/old-platform/audit/` (completeness, sense, joins, links, integrity); how to run and read them: its `README.md`.
