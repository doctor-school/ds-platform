# Old-platform migration — the cleansing step

ADR-0016 design §2.20 «The cleansing step»; migration brief (`apps/docs/content/specs/product/old-platform-migration/brief.md`) pipeline step 4; Issue #4604.

The mandatory step between the raw layer (`raw_bubble` / `raw_directual`, `tools/old-platform/raw-load/`) and the DS model. Raw is only read, never changed. Every correction is a named rule that returns its trace — source value, rule id, result — and every run prints a reconciliation report. The domain transforms import the rules from here; the people level (matching, `merge_log`, undo) is the next slice of #4604.

## Files

| File                                                             | What                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value-rules.ts`                                                 | The value level. Text: `whitespace` → `quotes-dashes` → `look-alike` → `service-junk` (`cleanseText`); comparison: `case` → `yo` (`comparisonKey`). Rules of their own: `email` (the 043 person key calls it), `phone` (E.164, RU default), `fullName` / `fullNameFields`, `sourceDate`. `SERVICE_JUNK` is the junk list. |
| `source-dates.ts`                                                | The two exports' system-date formats (Bubble, Directual), read as UTC; `sourceDate` and the 043 import read them from here.                                                                                                                                                                                               |
| `reference-level.ts`                                             | The reference level: `listDictionary` / `splitList` (list cells, dictionary-guided), `domainKey` (the `normalised_key` per domain), the thresholds, `decideReference` / `decideNoReferenceBook`, `pickByRegion`, `positionValue`, `planRow`.                                                                              |
| `feeds.ts`                                                       | Which raw columns feed which `value_crosswalk` domain, and the named exclusions — derived from the mapping register; `test/old-platform-migration/cleansing-feeds.spec.ts` re-derives it and fails on drift.                                                                                                              |
| `cleansing.service.ts`                                           | `OldPlatformCleansing.run` — reads the feeds, applies the rules, matches, upserts `value_crosswalk`, returns the report. One transaction; a dry run rolls it back.                                                                                                                                                        |
| `cleansing.cli.ts` / `cleansing.main.ts` / `cleansing.module.ts` | The operator entry (`old-platform:cleanse`) and its Nest wiring.                                                                                                                                                                                                                                                          |

## Reference level

For every feed: its distinct values (a list cell split dictionary-guided, below) → the value rules → the domain's `normalised_key` (typical forms removed) → grouping by key → the match:

| Domain             | Reference book                 | Key also removes                                                                                                                                                          | Match                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settlement`       | GAR `settlements` (active)     | settlement types («г.», «пос.», …), «СПб» / «Мск» expanded; a text after the first comma is a region hint; folded by the settlement-search normalisation (`search_title`) | one row for the key → `auto-applied` (`exact` 1 / `normalised-key` 0.95); several (namesakes) → narrowed by the region hint, else `queued` with no target; none → pg_trgm similarity ≥ 0.6 → `queued` with the candidate, else `queued` empty |
| `specialty`        | `specialties_minzdrav`         | the «врач» prefix                                                                                                                                                         | as settlement, similarity floor 0.4                                                                                                                                                                                                           |
| `position`         | none (never)                   | punctuation                                                                                                                                                               | `target_value` = the group's most frequent cleansed spelling, `normalised-key`, `auto-applied`                                                                                                                                                |
| `med-organisation` | FRMO — not loaded yet          | legal-form words (ГБУЗ, ФГБОУ ВО, ООО, …), quotes, «№», punctuation                                                                                                       | `queued`, no target, grouped by key — until the FRMO book lands with its transform                                                                                                                                                            |
| `association`      | editorial list — not built yet | legal-form words (РОО, АНО, …), quotes, punctuation                                                                                                                       | `queued`, no target, grouped by key — until the list lands with its transform                                                                                                                                                                 |

**List cells.** A title can itself hold a comma (stage, 2026-12-10: 40 of 4,762 `raw_directual.work_place.title`, 2 of 206 `raw_directual.association.title`), so a plain comma split would cut it into fragment rows. `splitList` first takes the domain's known titles — its own title feeds (`raw_directual.work_place.title`, `association.title`, `speciality.title`, `position.title`; for specialty also the `specialties_minzdrav` names), compared on the value-rule form (`cleanseText` + case / ё fold) — the title with the most comma segments first, then left to right, and only as whole items (bounded by the cell start / end or a comma outside quotes, never inside a longer item); what is left is split on commas outside quotes. The feed report counts the items taken whole as `dictionaryItems`.

Writes are upserts on `(domain, source_value)`; a row a reviewer `confirmed` or `rejected` is never overwritten. A source value that is service junk gets no row.

## Run

```sh
# a box, one-off api container against its database:
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/cleansing/cleansing.main.js [--dry-run]
# a workstation against the dev stand (synthetic raw only):
pnpm --filter @ds/api old-platform:cleanse -- [--raw-prefix <prefix>] [--dry-run]
```

`--raw-prefix` (default `raw_`) names the raw schemas (`<prefix>bubble`, `<prefix>directual`). A raw layer missing a feed column is refused before anything is read or written. Exit 0 with one JSON line on stdout; 1 with a reason on stderr (a refusal names the feed columns; any other failure prints the error class only).

## Report (`CleansingReport`)

Counts and rule ids only — no source or personal value.

| Field                                | Meaning                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dryRun`                             | whether the run rolled back                                                                                                                          |
| `feeds[]`                            | per feed: `cells` (non-empty cells read), `values` (values they hold), `dictionaryItems` (of `values`, items a known comma-bearing title kept whole) |
| `rules`                              | per rule id: distinct (domain, source value) pairs the rule changed                                                                                  |
| `domains.<d>.distinct` / `groups`    | distinct source values / distinct normalised keys                                                                                                    |
| `domains.<d>.autoApplied` / `queued` | the run's decisions (reviewed rows excluded)                                                                                                         |
| `domains.<d>.outcomes`               | `exact`, `normalised-key`, `normalised-value`, `similarity`, `ambiguous`, `unmatched`, `no-reference-book`                                           |
| `domains.<d>.dropped.serviceJunk`    | values given no row because they are junk                                                                                                            |
| `domains.<d>.reviewed`               | rows a reviewer `confirmed` / `rejected`, left as they are                                                                                           |
| `rows`                               | `written` (inserted), `updated`, `unchanged`, `keptReviewed`                                                                                         |

A second run over the same raw prints the same numbers with `written` = `updated` = 0: the iteration order is sorted and no clock or random input enters a key or a confidence.
