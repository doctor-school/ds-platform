# Old-platform migration — the cleansing step

ADR-0016 design §2.20 «The cleansing step»; migration brief (`apps/docs/content/specs/product/old-platform-migration/brief.md`) pipeline step 4; Issue #4604.

The mandatory step between the raw layer (`raw_bubble` / `raw_directual`, `tools/old-platform/raw-load/`) and the DS model. Raw is only read, never changed. Every correction is a named rule that returns its trace — source value, rule id, result — and every run prints a reconciliation report. The domain transforms import the rules from here; the people level (matching, survivorship, merge with `merge_log`, undo, the resolver) is below.

## Files

| File                                                             | What                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value-rules.ts`                                                 | The value level. Text: `whitespace` → `quotes-dashes` → `look-alike` → `service-junk` (`cleanseText`); comparison: `case` → `yo` (`comparisonKey`). Rules of their own: `email` (the 043 person key calls it), `phone` (E.164, RU default), `fullName` / `fullNameFields`, `sourceDate`. `SERVICE_JUNK` is the junk list. |
| `source-dates.ts`                                                | The two exports' system-date formats (Bubble, Directual), read as UTC; `sourceDate` and the 043 import read them from here.                                                                                                                                                                                               |
| `reference-level.ts`                                             | The reference level: `listDictionary` / `splitList` (list cells, dictionary-guided), `domainKey` (the `normalised_key` per domain), the thresholds, `decideReference` / `decideNoReferenceBook`, `pickByRegion`, `positionValue`, `planRow`.                                                                              |
| `feeds.ts`                                                       | Which raw columns feed which `value_crosswalk` domain, and the named exclusions — derived from the mapping register; `test/old-platform-migration/cleansing-feeds.spec.ts` re-derives it and fails on drift.                                                                                                              |
| `cleansing.service.ts`                                           | `OldPlatformCleansing.run` — reads the feeds, applies the rules, matches, upserts `value_crosswalk`, returns the report. One transaction; a dry run rolls it back.                                                                                                                                                        |
| `people-level.ts`                                                | The people level, pure: `matchPeople` (pairs + auto groups), `survive` / `personSurvivorship`, the thresholds, `SOURCE_PRIORITY`, `matchCounts`.                                                                                                                                                                          |
| `people-merge.service.ts`                                        | `PeopleMerge` — `merge`, `undo`, `resolvePerson`, `applyAutoMerges` (the people section of the report).                                                                                                                                                                                                                   |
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

## People level

The people transform hands the matcher one `PersonCandidate` per DS person row — its cleansed attributes (normalised e-mails, E.164 phones, full-name parts, birth date, settlement and specialty ids from `value_crosswalk`, source identity keys), its source and source modified time, whether it has an IdP subject and which of its e-mails and phones are verified at the IdP, and which of its field values are confirmed. `matchPeople` is pure and deterministic: the input is sorted by id, so any input order gives the same output.

**Rules.** Rows become candidate pairs only through a shared block (an old id, an e-mail, a phone, or surname + given name); each pair gets its best firing rule (an auto result over a held one, then the score, then the rule order below). Names compare on their comparison key (case + ё fold), e-mails on `emailKey`. Scores are integer thousandths; a probable rule at or above its threshold is `auto`, below it the rows are no pair.

| Rule                             | Fires on                                                                         | Score                                                                                          | Threshold → decision |
| -------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------- |
| `same-old-id`                    | a shared source identity key (two rows of one source record set)                 | 1                                                                                              | exact → `auto`       |
| `same-email`                     | a shared normalised e-mail                                                       | 1                                                                                              | exact → `auto`       |
| `phone-surname`                  | a shared E.164 phone + an equal surname                                          | 0.80 + 0.10 given equal + 0.05 patronymic equal − 0.40 given differs − 0.20 patronymic differs | ≥ 0.90 → `auto`      |
| `full-name-birth-date`           | equal surname + given name + an equal birth date                                 | 0.90 + 0.05 patronymic equal − 0.30 patronymic differs                                         | ≥ 0.90 → `auto`      |
| `full-name-settlement-specialty` | equal surname + given name + one settlement + ≥ 1 shared specialty               | 0.75 + 0.10 patronymic equal − 0.30 patronymic differs + 0.05 the same specialty set           | ≥ 0.85 → `auto`      |
| `bare-full-name`                 | equal surname + given name (patronymic not differing), no second attribute equal | 0.5                                                                                            | always `queued`      |

**Never auto** — the pair is `queued` with its `held` reason, whatever the score:

- `shared-phone` — the phone-surname rule on a phone held by more than two rows, or by rows of two or more different surnames. A shared phone holds back only the phone rule; an exact key or a name rule of the same pair still applies.
- `bare-full-name` — a full name with nothing else equal.
- `two-idp-subjects` — both rows have an IdP subject (two real accounts), on any rule, exact keys included.
- `unverified-identifier` — a pair into a row with an IdP subject (a live account) that is not joined on a contact verified on that row at the IdP: `same-email` is `auto` only when the matched e-mail is the row's `users.email` with `email_verified`, `phone-surname` only when the matched (not shared) phone is its `users.phone` with `phone_verified` (`PersonCandidate.verifiedEmails` / `verifiedPhones`); `same-old-id` and the name rules into a live account are never `auto`. A live account is only ever joined automatically on a verified contact.
- `group-conflict` — see grouping.

**Grouping.** Groups are built from the `auto` pairs only, strongest first (confidence, rule order, ids), by a constrained union: a pair whose join would put two rows that have a `queued` relation, or two rows that both have an IdP subject, into one group is demoted to `queued` / `group-conflict`, so a queued relation is never merged transitively. **Survivor** of a group: the row with an IdP subject (at most one per group), then the higher source priority, then the newer source record, then the smaller id — so an auto merge's merged row never has an IdP subject. Each merged row carries the strongest accepted auto pair that brought it into the group (its `merge_log` rule and confidence).

**Survivorship** (`survive`, per field): confirmed > newer (source modified time) > more complete (filled name parts) > source priority (`SOURCE_PRIORITY`: `bubble` > `directual` > `intake-2024` > every other source) > the smaller row id. Empty values never win; the losing distinct values are returned, not dropped — the people transform writes the losing e-mails and phones as the person's further contacts. Specialties are a set and are united.

**Queued pairs** are returned (`applyAutoMerges(...).queued`, the `PersonPair` shape), not persisted: where review keeps them is open. The shape carries everything a review row needs, so persisting it is a write, not a rewrite.

**Merge** (`PeopleMerge.merge`, one transaction): the survivor stays; the merged row → `record_status = 'retired'`, `deleted_at = now()` and nothing else on it changes; one `merge_log` row (`entity person`, rule, confidence, actor = the run id or the reviewer's user id). A merge refuses with a typed `PersonMergeRefusal` and writes nothing: `same-row`, `missing` (either side), `merged-retired`, `survivor-retired`, `has-dependents` — any row of another table references the merged row through a foreign key to `users.id`. Merges run in the people transform before contacts, specialties, registrations and the other dependents are attached; the dependents of a source record attach to the row the resolver returns, so a merged row has none.

**Resolver** (`resolvePerson(source key)`): `migration_crosswalk` is not re-pointed — it keeps the row the source record became — and the resolver follows the active (not undone) person merges from that row to the live survivor. A re-run and every later domain transform find the person through it.

**Undo** (`PeopleMerge.undo(merge_log id, actor)`, one transaction): the merged row → `active`, `deleted_at` null; `undone_at` + the actor set. Both rows and their crosswalk resolution are then exactly as before the merge. Refuses: `missing`, `already-undone`, `merged-active`.

**Report** (`PeopleLevelReport`, the people section; counts only): `candidates`; `pairs.<rule>.auto` / `.queued`; `held.<reason>`; `groups`; `merges.written` (this run), `merges.refused.<reason>` (this run), `merges.undone` (person merges undone so far).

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
