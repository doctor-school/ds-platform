# Old-platform migration — the people import

Issue #4490. The people-domain transform: the raw person rows of the old Doctor.School platform (`raw_bubble` / `raw_directual`) → DS accounts. Rules: ADR-0016 design §2.1 (the target fields) and §2.20 (cleansing, matching, the winning value); the mapping register `tools/old-platform/mapping/register/`.

**State: reading, grouping and the dry-run report.** Nothing here writes: the run reads one `READ ONLY` snapshot, and the CLI refuses without `--dry-run` until the writes land (#4490 PR B2).

## Files

| File                                                    | What                                                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `raw-people.ts`                                         | Which raw tables and columns are read; a missing one refuses the run before anything is read.                                                                                                                |
| `source-fields.ts`                                      | One raw cell → one cleansed field (e-mail, phone, name, birth date, gender, social links, contact lists), counting corrections and unparsed cells in a `Tally`. The rules are `../cleansing/value-rules.ts`. |
| `response-entries.ts`                                   | The JSON list of people inside `raw_directual.response`.                                                                                                                                                     |
| `source-records.ts`                                     | `buildSourceRecords` — one `SourceRecord` per person row, id `<system>:<entity>:<source id>`; then the `name-order` rule (`../cleansing/name-order.ts`) over the whole input.                                |
| `consent-source.ts`                                     | 043 EARS-7 — the consent source of a person; read by `../../old-platform-import/` too.                                                                                                                       |
| `people-plan.ts`                                        | `planPeople` — live accounts, grouping (`matchPeople`), one `PersonPlan` per person: target, winning values, contacts.                                                                                       |
| `people-report.ts`                                      | `peopleReport` — the counts, and the identity every source table must satisfy.                                                                                                                               |
| `people.service.ts`                                     | `OldPlatformPeople.plan` / `.dryRun` — the database reads around the pure steps.                                                                                                                             |
| `people.cli.ts` / `people.main.ts` / `people.module.ts` | The operator entry `old-platform:people` and its Nest wiring.                                                                                                                                                |

## Which rows are persons

| Source record                          | Keys besides its own id                                | Note                                                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bubble:users`                         | —                                                      | the supplier cards of the speaker the person is add contacts                                                                                             |
| `directual:webuser`                    | `bubble:users:<bubble_id>` when that Bubble row exists | any other `bubble_id` is no key (`unparsed.bubble-id`); a row marked `delete` takes part in nothing                                                      |
| `intake-2024:all_users`                | `bubble:users:<unique_id>` when that Bubble row exists |                                                                                                                                                          |
| `intake-2024:new_users`                | —                                                      | an e-mail only                                                                                                                                           |
| `intake-2024:loose_users`              | —                                                      | the e-mails of the `exchange_datawebhookdata` payload with the same `ids` are read into this record, so one person is not two holders of a phone         |
| `intake-2024:exchange_datawebhookdata` | —                                                      | only a row with no `all_user_link`, no `loose_users` row and no address another base knows is a person of its own; the rest are counted in `payloadRows` |
| `intake-2024:response`                 | —                                                      | id `<row id>#<1-based position>`                                                                                                                         |

Matching keys are the old ids, the primary e-mail, the primary phone, names, the birth date, the settlement and the specialties. Additional e-mails and phones are contacts, never a key.

**The primary e-mail** is the person's own main address. Where a source lists addresses (the intake payload, a `response` entry) it is the one marked main, or the only one; for a `loose_users` row an e-mail-shaped `fail_mail` comes after those. An address another base knows gets no preference: it may belong to a third person. Several candidates and no main → no primary; all of them stay contacts, and the case is counted in `unparsed.main-email`.

**`name-order`.** Surname and given name are exchanged only when the surname is a common given name of this very input (`COMMON_GIVEN_MIN_PEOPLE`, `COMMON_GIVEN_MIN_RATIO`) and the given name stands as one in at most `RARE_GIVEN_MAX_PEOPLE` people, this one included; otherwise the record stays as written. The counts are people, not records: records tied by the same old id or the same primary e-mail are one person (`personByExactKey`, the tie the shared-phone count uses).

**Live accounts.** An active `users` row no crosswalk row points to, or any active one with an e-mail or phone verified at the IdP. Only the verified contacts are passed as verified, so nothing joins a live account by another route. A row an earlier run created is no candidate: its source records stand for it and the person resolves to it. Undone merges and pairs rejected in `merge_candidates` hold for the source records of both accounts.

## The plan of a person

`target` is `create`, `existing` (a user id) or `skip` with a reason:

| Reason           | When                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `phone-only`     | a phone and no primary e-mail (#4510)                                                                                                                        |
| `no-identifier`  | neither                                                                                                                                                      |
| `invalid-email`  | the primary e-mail cell holds no address                                                                                                                     |
| `test-record`    | a `response` entry with a test marker that no other base knows                                                                                               |
| `source-deleted` | the source marks the row deleted                                                                                                                             |
| `email-held`     | another account, or a person planned before this one (source priority, then the newer record, then the id), owns the winning e-mail; `users.email` is unique |

Every field takes its winner by `survive` (§2.20). The name is chosen as one unit; an empty part of it is then filled from the next record in rank order whose name agrees: a patronymic only beside the same surname and given name, a surname or a given name only beside the same other one, and never against a filled part that differs. Parts of disagreeing names are not combined. The other fields have no parts of their own to fill. The settlement is one unit: the winning record's text with the link of that text, or no link. Links come only from `auto-applied` / `confirmed` rows of `value_crosswalk`. Specialties are united, the winning record's first; the first one is the primary. Losing and additional e-mails and phones are contacts; the account's own e-mail is not repeated as one, and the winning phone is the primary contact. For an existing account the values fill empty fields only. `blocked` is true when a record of the person is blocked by the old platform's staff (`WebUser.isBlocked` → `users.deactivated_at` in the register).

## Run

```sh
# a box, one-off api container against its database:
sudo docker compose run --rm --no-deps \
  -e NODE_OPTIONS=--max-old-space-size=1200 api \
  node dist/old-platform-migration/people/people.main.js --dry-run
# a workstation against the dev stand (synthetic raw only):
pnpm --filter @ds/api old-platform:people -- [--raw-prefix <prefix>] --dry-run
```

The heap cap is required for a full-size run. Measured on a synthetic input of that size (122,241 records + 90,000 accounts, the pure steps without the database reads): about 36 s, peak memory about 1.2 GB; a 1.0 GB heap is too small, and without a cap the process grew to about 2.0 GB.

Run `old-platform:cleanse` first: without its `value_crosswalk` rows every settlement is text only and every specialty unmatched. Exit 0 with one JSON line on stdout; 1 with a reason on stderr (a refusal names tables, columns and counts; any other failure prints the error class only).

## Report (`PeopleReport`)

Counts, rule ids and field names only.

| Field                                                      | Meaning                                                                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities.<e>`                                             | `rowsRead` = `notPersons` + `ofCreated` + `ofExisting` + `ofSkipped`; a mismatch fails the run, and so does a record id placed in no person or in more than one                |
| `payloadRows.<reason>`                                     | why `exchange_datawebhookdata` rows are no persons                                                                                                                             |
| `persons`                                                  | `total` = `create` + `existing` + the `skipped.<reason>`                                                                                                                       |
| `persons.heldWithFreeEmail`                                | `email-held` persons that hold another primary e-mail nobody owns                                                                                                              |
| `persons.phoneOnlyWithExtraEmail`                          | `phone-only` persons that have a valid additional e-mail; they are skipped all the same                                                                                        |
| `persons.blocked`                                          | persons created or existing with `blocked`                                                                                                                                     |
| `nameParts.filled` / `.leftEmpty`                          | per name part: filled from an agreeing record / left empty although a disagreeing record holds one                                                                             |
| `persons.severalTargets` / `sharedTargets`                 | persons the crosswalk ties to several accounts / accounts several persons resolve to; 0 on a first run                                                                         |
| `liveAccounts`, `match`                                    | accounts passed as live; the matcher's own counts (`matchCounts`)                                                                                                              |
| `settlements`, `contacts`, `specialties`, `consentSources` | over the persons created or existing; `specialties.unmatched` counts distinct titles per person                                                                                |
| `corrections.<rule>` / `unparsed.<field>`                  | over every source record: values a rule changed / filled cells that gave no value (`*-id`: an id cell that names no row; `main-email`: several addresses and none marked main) |
| `blockedRows`, `supplierCardsUnresolved`                   | `WebUser` rows with `isBlocked`; supplier cards that lead to no Bubble user                                                                                                    |

The same input gives the same plan and report whatever the row order.
