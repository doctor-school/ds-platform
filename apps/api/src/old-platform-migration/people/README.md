# Old-platform migration — the people import

Issue #4490. The people-domain transform: the raw person rows of the old Doctor.School platform (`raw_bubble` / `raw_directual`) → DS accounts. Rules: ADR-0016 design §2.1 (the target fields) and §2.20 (cleansing, matching, the winning value); the mapping register `tools/old-platform/mapping/register/`.

The run reads one `READ ONLY` snapshot, groups the source records into persons, computes what each account lacks and which settlement link a corrected crosswalk changes, and writes exactly that, one account per transaction. `--dry-run` stops before the writes and reports the same change counts. The same input a second time writes nothing. It replaces the 043 importer.

## Files

| File                                                    | What                                                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `raw-people.ts`                                         | Which raw tables and columns are read; a missing one refuses the run before anything is read.                                                                                                                |
| `source-fields.ts`                                      | One raw cell → one cleansed field (e-mail, phone, name, birth date, gender, social links, contact lists), counting corrections and unparsed cells in a `Tally`. The rules are `../cleansing/value-rules.ts`. |
| `response-entries.ts`                                   | The JSON list of people inside `raw_directual.response`.                                                                                                                                                     |
| `source-records.ts`                                     | `buildSourceRecords` — one `SourceRecord` per person row, id `<system>:<entity>:<source id>`; then the `name-order` rule (`../cleansing/name-order.ts`) over the whole input.                                |
| `consent-source.ts`                                     | 043 EARS-7 — the consent source of a person.                                                                                                                                                                 |
| `people-plan.ts`                                        | `planPeople` — live accounts, grouping (`matchPeople`), one `PersonPlan` per person: target, winning values, contacts.                                                                                       |
| `people-report.ts`                                      | `peopleReport` — the counts, and the identity every source table must satisfy.                                                                                                                               |
| `people-changes.ts`                                     | `changesOf` — pure: a person's plan + the account as it stands → the change set; the counts of it.                                                                                                           |
| `people-pairs.ts`                                       | `accountPairs` — pure: the held pairs of the matcher → pairs of accounts for `merge_candidates`.                                                                                                             |
| `people-state.ts`                                       | The account rows the run reads and writes, and the two conditions of [Interruption](#interruption).                                                                                                          |
| `people-writer.ts`                                      | `PeopleWriter` — one person in one audited transaction; the failure classes.                                                                                                                                 |
| `people.service.ts`                                     | `OldPlatformPeople.run` — the lock, the reads, the order of the work, the report; `.plan` — the plan alone.                                                                                                  |
| `people.cli.ts` / `people.main.ts` / `people.module.ts` | The operator entry `old-platform:people` and its Nest wiring.                                                                                                                                                |

## Which rows are persons

| Source record                          | Keys besides its own id                                | Note                                                                                                                                                                      |
| -------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bubble:users`                         | —                                                      | the supplier cards of the speaker the person is add contacts                                                                                                              |
| `directual:webuser`                    | `bubble:users:<bubble_id>` when that Bubble row exists | any other `bubble_id` is no key (`unparsed.bubble-id`); a row marked `delete` takes part in nothing                                                                       |
| `intake-2024:all_users`                | `bubble:users:<unique_id>` when that Bubble row exists |                                                                                                                                                                           |
| `intake-2024:new_users`                | —                                                      | an e-mail only                                                                                                                                                            |
| `intake-2024:loose_users`              | —                                                      | the e-mails of the `exchange_datawebhookdata` payload with the same `ids` are read into this record, so one person is not two holders of a phone                          |
| `intake-2024:exchange_datawebhookdata` | —                                                      | only a row with no `all_user_link`, no `loose_users` row and no address another base holds as a primary one is a person of its own; the rest are counted in `payloadRows` |
| `intake-2024:response`                 | —                                                      | id `<row id>#<1-based position>`                                                                                                                                          |

Matching keys are the old ids, the primary e-mail, the primary phone, names, the birth date, the settlement and the specialties. Additional e-mails and phones are contacts, never a key.

**The primary e-mail** is the person's own main address. Where a source lists addresses (the intake payload, a `response` entry) it is the one marked main, or the only one; for a `loose_users` row an e-mail-shaped `fail_mail` comes after those. An address another base holds gets no preference: it may belong to a third person. Several candidates and no main → no primary; all of them stay contacts, and the case is counted in `unparsed.main-email`.

**`name-order`.** Surname and given name are exchanged only when the surname is a common given name of this very input (`COMMON_GIVEN_MIN_PEOPLE`, `COMMON_GIVEN_MIN_RATIO`) and the given name is none: at most `RARE_GIVEN_MAX_PEOPLE` people, this one included, carry it as one, or it stands as a surname at least `SURNAME_MIN_RATIO` times more often than as a given name; otherwise the record stays as written. The counts are people, not records: records tied by the same old id or the same primary e-mail are one person (`personByExactKey`, the tie the shared-phone count uses). A row the source marks deleted counts as no evidence.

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

Every field takes its winner by `survive` (§2.20). The name is chosen as one unit; an empty part of it is then filled from the next record in rank order whose name agrees: a patronymic only beside the same surname and given name, a surname or a given name only beside the same other one, and never against a filled part that differs. A name that differs only by the order of surname and given name gives its patronymic and nothing else. Parts of disagreeing names are not combined. The other fields have no parts of their own to fill. The settlement is one unit: the winning record's text with the link of that text, or no link. Links come only from `auto-applied` / `confirmed` rows of `value_crosswalk`. Specialties are united, the winning record's first; the first one is the primary. Losing and additional e-mails and phones are contacts; the account's own e-mail is not repeated as one, and the winning phone is the primary contact. For an existing account the values fill empty fields only; the one value replaced or cleared is the settlement link the import made itself (below). `blocked` is true when a record of the person is blocked by the old platform's staff (`WebUser.isBlocked` → `users.deactivated_at` in the register).

## What is written

A person with the target `create` gets an account through `PasswordlessAccounts.createPasswordlessAccount` with no consent: an IdP user with no credential (no mail is sent), an unverified `doctor_guest`, its role grant and one `Registered` row. Everything else goes in the same account transaction. When the IdP already has the address, the account is finished only if it is «unclaimed» ([Interruption](#interruption)); any other one appeared after the plan, nothing is written to it, the person counts as failed (`AccountClaimed`), and the next run plans it anew. An `existing` account is written by its id; the IdP is called only to finish an interrupted create.

| Table                 | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`               | Only empty columns, the settlement link excepted, of: surname, given name, patronymic, birth date, gender, settlement, social links (per network). Name parts only when every filled part and the display name agree with the plan; otherwise no part is written and the conflict is counted. The settlement link is set only beside the very text it belongs to: where `settlement_source_text` equals the plan's text and the plan has a link, a missing link is added (`settlementLink`) and a different one is replaced (`settlementRelinked`), so a corrected book or crosswalk reaches it; where the crosswalk holds the text but no longer applies it (`queued` / `rejected`), the link is cleared and the text stays (`settlementUnlinked`). Beside another text or none the link is a later choice and stays: whoever chooses a settlement clears `settlement_source_text` in the same write (ADR-0016 design §2.1). A text the crosswalk does not hold (cleansing not run) clears nothing; such accounts are counted as `run.settlementLinksUnsupported`. |
| `user_contacts`       | Every e-mail and phone the account does not hold, `source = migration`; a second primary phone is never made.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `doctor_specialties`  | The specialties with no row, retired rows included; primary only when the account never had a primary one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `old_platform_people` | One row; a recorded consent source never changes, the old registration date is filled only while empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `migration_crosswalk` | One row per source record; a later source date updates both dates. A record traced to another account is never re-pointed: it is counted and the two accounts become a pair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `merge_candidates`    | After the accounts, only by a run that leaves no person: every held pair whose two sides are two active accounts, once. Nothing is merged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Never written: `users.phone`, `email`, the verification flags, `role`, the display name of an account the import did not make, consent rows. A skipped person gets nothing.

**A closed account** — `deactivated_at` set, or retired — gets nothing at all, whether the run meets it in the plan or finds it closed at the write. Its persons are `run.persons.closed`. If an interrupted run left it unfinished, it is also counted in `run.closedUnfinished` and the exit is 1: the run after its reactivation completes it.

## Interruption

A run stopped at any point is finished by the next one: the account ends with one grant and one `Registered` row. Two conditions over stored data, both in `people-state.ts`, tell what is left to finish:

- **Unfinished** (`UNFINISHED_SQL`) — the import made the account and its rows but did not reach the `Registered` row. The crosswalk rows of an account the import made carry `first_run_at = users.created_at`; those of an account it only filled carry the time of the run.

  ```sql
  EXISTS (SELECT 1 FROM migration_crosswalk x
           WHERE x.target_table = 'users' AND x.target_id = u.id
             AND x.first_run_at = u.created_at)
  AND NOT EXISTS (SELECT 1 FROM audit_ledger l
                   WHERE l.subject_id = u.zitadel_sub
                     AND l.event_type = 'auth.register')
  ```

- **Unclaimed** (`UNCLAIMED_SQL`) — the run stopped between the IdP create and its own transaction, and the IdP webhook or the reconcile sweep wrote the bare `users` row. The person whose main address it holds resolves to it. Where no `users` row was written, the create call reports the address as known, and the account is checked by the same condition. Before a write the condition is asked again, after the `users` row is locked: a registration under way has then either committed its consent row or waits for the import.

  ```sql
  u.record_status = 'active' AND u.deactivated_at IS NULL
  AND NOT u.email_verified AND NOT u.phone_verified AND u.role = 'doctor_guest'
  AND NOT EXISTS (SELECT 1 FROM consent_records c WHERE c.user_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM migration_crosswalk x
                   WHERE x.target_table = 'users' AND x.target_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM audit_ledger l
                   WHERE l.subject_id = u.zitadel_sub
                     AND l.event_type LIKE 'auth.%'
                     AND l.event_type NOT LIKE 'auth.reconcile.%')
  ```

**The limit.** A live account the import only filled is never «unfinished», whatever its ledger holds. «Unclaimed» rests on every committed registration leaving a consent row or an `auth.register` row and every sign-in a ledger row. Two other accounts look the same; if one holds the main address of a person, the import takes it for its own, fills it and gives it the `doctor_guest` grant and a `Registered` row:

- an account put into the database by hand (seeded by SQL, unverified, with none of those rows);
- the bare row of a registration that was killed, or is still running, between its IdP create and its transaction. Its IdP user holds a password somebody chose. This is safe: both sides hold the same address, the account stays unverified, and the first code entered from that mailbox replaces any password set before it (003 EARS-41), so only the owner of the mailbox reaches the data.

One failing person is counted by its error class and the run goes on. Persons the IdP refuses as invalid (400, 422) or whose unique value is taken (`BadRequestException`) have nothing written in DS, never stop the run, and neither count nor end a row: they fail again in every run, and the persons behind them are still written. `UNAVAILABLE_FAILURES_TO_STOP` (5) failures in a row of an unreachable IdP or database stop it, and so do `REPEATED_FAILURES_TO_STOP` (25) of any other one class, such as a role grant refused to everyone or a service token the IdP rejects. `AccountClaimed` neither counts nor ends a row. A setting the IdP answers with 400 for everyone, such as a wrong `IDP_ORG_ID`, reads as refused persons: the run goes to the end, writes no account and exits 1. A person with a `blocked` record refuses the run before any write.

## Run

```sh
# a box, one-off api container against its database:
sudo docker compose run --rm --no-deps \
  -e NODE_OPTIONS=--max-old-space-size=1200 api \
  node dist/old-platform-migration/people/people.main.js --dry-run
# a workstation against the dev stand (synthetic raw only):
pnpm --filter @ds/api old-platform:people -- [--raw-prefix <prefix>] --dry-run
```

| Option                  | Meaning                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `--dry-run`             | Report what would be written; write nothing. Without it the command writes.             |
| `--limit <n>`           | Write only the first n persons that need a write; the rest are `run.persons.remaining`. |
| `--concurrency <1..16>` | Persons written at once, 4 by default.                                                  |
| `--raw-prefix <prefix>` | The raw schemas' prefix, `raw_` by default.                                             |

One run at a time: a second one is refused (a Postgres advisory lock). Progress goes to stderr, counts only.

The process boots `OldPlatformPeopleModule` alone — the database, the IdP client without a mailer, the audit ledger. Without `IDP_ISSUER` or `IDP_SERVICE_TOKEN` that client would be the in-memory fake, so a writing run is refused by the missing names before it connects to anything; a dry run needs no IdP. The scheduled jobs, the mail worker and the session hooks of the API are not in it.

The heap cap is required for a full-size run. Measured on a synthetic input of that size (122,241 records + 90,000 accounts, the pure steps without the database reads): about 36 s, peak memory about 1.2 GB; a 1.0 GB heap is too small, and without a cap the process grew to about 2.0 GB.

Run `old-platform:cleanse` first: without its `value_crosswalk` rows every settlement is text only and every specialty unmatched. Exit 0 with one JSON line on stdout. Exit 1 with the same line when a person failed, the run stopped or an unfinished account is closed — run it again. Exit 1 with a reason on stderr only when nothing was written (a refusal names tables, columns and counts; any other failure prints the error class only).

## Report (`PeopleReport`)

Counts, rule ids and field names only.

| Field                                                      | Meaning                                                                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities.<e>`                                             | `rowsRead` = `notPersons` + `ofCreated` + `ofExisting` + `ofSkipped`; a mismatch fails the run, and so does a record id placed in no person or in more than one                |
| `payloadRows.<reason>`                                     | why `exchange_datawebhookdata` rows are no persons                                                                                                                             |
| `persons`                                                  | `total` = `create` + `existing` + the `skipped.<reason>`                                                                                                                       |
| `persons.heldWithFreeEmail`                                | `email-held` persons that hold another primary e-mail nobody owns                                                                                                              |
| `persons.phoneOnlyWithExtraEmail`                          | `phone-only` persons that have a valid additional e-mail; they are skipped all the same                                                                                        |
| `persons.noIdentifierSeveralEmails`                        | `no-identifier` persons that hold several addresses, none of them marked main                                                                                                  |
| `persons.blocked`                                          | persons created or existing with `blocked`                                                                                                                                     |
| `nameParts.filled` / `.leftEmpty`                          | per name part: filled from an agreeing record / left empty although a disagreeing record holds one                                                                             |
| `persons.severalTargets` / `sharedTargets`                 | persons the crosswalk ties to several accounts / accounts several persons resolve to; 0 on a first run                                                                         |
| `liveAccounts`, `match`                                    | accounts passed as live; the matcher's own counts (`matchCounts`)                                                                                                              |
| `settlements`, `contacts`, `specialties`, `consentSources` | over the persons created or existing; `specialties.unmatched` counts distinct titles per person                                                                                |
| `corrections.<rule>` / `unparsed.<field>`                  | over every source record: values a rule changed / filled cells that gave no value (`*-id`: an id cell that names no row; `main-email`: several addresses and none marked main) |
| `blockedRows`, `supplierCardsUnresolved`                   | `WebUser` rows with `isBlocked`; supplier cards that lead to no Bubble user                                                                                                    |
| `run.persons`                                              | `created` + `updated` + `unchanged` + `closed` + `failed` + `remaining` = `persons.create` + `persons.existing`; `closed`: the account is deactivated or retired               |
| `run.finished` / `run.foundAtIdp`                          | accounts completed after an interrupted run; of them, those whose IdP user was met by the create call (a dry run counts these as `created`)                                    |
| `run.closedUnfinished`                                     | accounts an interrupted run left unfinished that are closed now                                                                                                                |
| `run.writes.<kind>`                                        | values and rows written, per kind                                                                                                                                              |
| `run.nameConflicts`                                        | persons whose account holds another name                                                                                                                                       |
| `run.settlementLinksUnsupported`                           | accounts whose stored settlement link stands beside the plan's text, for which the crosswalk holds no row (cleansing not run); the link stays, closed accounts are not counted |
| `run.recordsTracedElsewhere`                               | source records traced to another account than their person's                                                                                                                   |
| `run.pairs`                                                | `queued` now, `registered` before, `sameAccount`, `withoutAccount` (a side skipped, failed or retired), `repeated`; `postponed` when persons remain                            |
| `run.failures.<class>`, `run.stopped`                      | failed persons per error class; why the run ended early (`unavailable`, `repeated:<class>`, `lock-lost`, `pairs`), else `null`                                                 |

The same input gives the same plan and report whatever the row order.
