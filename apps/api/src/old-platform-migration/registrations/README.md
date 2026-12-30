# Old-platform migration — the registrations import

Issue #4491, PR 1 of 2. The registrations of the old Doctor.School platform (`raw_bubble.user_events`, `raw_directual.userevent`) → `registrations`, each with its `participation_outcomes` row of the basis `migrated`. Rules: ADR-0016 design §2.19 and §2.20; the mapping register `tools/old-platform/mapping/register/raw_bubble.user_events.csv` and `raw_directual.userevent.csv`; the lead decisions of 2026-12-30 on the Issue.

Run `old-platform:people` to its end and `old-platform:events` before it: the run refuses while a Bubble event with a title and a start is not carried, or no old user of a system whose rows name one is. A people import that stopped halfway is not noticed: its missing persons are counted as `account-unknown`, and the next run carries their rows.

One transaction reads, plans and writes everything: a run is whole or leaves nothing. If somebody changes a row the run writes, or registers for the same event meanwhile, the run fails and is run again. The same input a second time writes nothing.

It writes `registrations`, `participation_outcomes` and `migration_crosswalk`, and nothing else: no attention points, no learning facts, no letters, no `presence_beats`. The outcomes of the platform's own events are written by `../../room/participation-outcomes.service.ts`; the sponsor export reads both. No screen shows an outcome yet.

## Files

| File                                                | What                                                                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registration-records.ts`                           | Which raw columns are read (a missing one refuses the run), and raw rows → cleansed registrations. The presence log `raw_supabase.views_logs` is read as sums. |
| `registrations-plan.ts`                             | Pure: registrations + the DS state → the rows to make and to change, and one outcome per raw row. The result does not depend on the order of the rows.         |
| `registrations-state.ts`                            | The stored events, registrations, outcomes and accounts, what earlier runs carried, and who wrote what (the audit ledger, one scan).                           |
| `registrations.service.ts`                          | `OldPlatformRegistrations`: the run and its writes, in batches.                                                                                                |
| `registrations-report.ts`                           | `RegistrationsReport`, the one JSON line; every field is described there.                                                                                      |
| `registrations.main.ts` / `registrations.module.ts` | The operator command and its process: the database alone.                                                                                                      |

## A row

- **Which rows.** Every row of Bubble, and the rows only Directual has. A row of Directual with the id of one of Bubble is its mirror: it fills an empty `event` and nothing else.
- **Event:** through the crosswalk, hidden events included. A retired one gets no registration.
- **Person.** Bubble: `user`, and `emailUser` only when `user` is empty; an address or the id of a user. First the account that user became; if there is none, the open account with the address (`../account-match.ts`). Directual: the `WebUser`. A closed account gets nothing.
- **Date:** `Creation Date` in the zone of the export, which at least 95% of the rows must give, because the ids are made on the doctor's device. A row only Directual has: `@dateCreated`, or the instant in its Bubble id when that is earlier, because `@dateCreated` can be the time of the sync. `datesFarApart` names the rows where the two differ by more than a day.
- **Verdict:** «Зарегистрирован» — not attended; «Присутствовал» — attended; «Прошел» — attended and completed. «Зарегистрирован» with `offlinePresence` «да» is attended. Another status or mark refuses the run.
- **Minutes** as they are, also when they are longer than the event. An empty cell is `NULL`, a `0` is `0`. What is no whole number is `NULL` and named in `minutesUnread`.

## Several rows of one person and event

The registration has the date of the earliest row. The outcome is that of all rows: attended if any says so, completed if any says so, the largest number of minutes. Each row has a crosswalk row to the one registration.

A registration DS has already for the pair is used as it is, and gets an outcome only when it has none. `intake_origin` keeps its default and `answers` stay empty.

## A later run

A row is found through its crosswalk row and stays with its registration, whatever person or event it names now; `moved` names it. The date and the outcome follow the source while nobody else changed them (the audit ledger); the outcome is taken as one whole. `kept` names on every run what the source says otherwise. Never touched: an outcome of another basis, and anything of a registration somebody retired; that one is not made again either.

A carried row that a newer export no longer has takes nothing away: attended, completed, the minutes and the date of its registration do not fall to those of the rows left, and `kept` names what would have.

A row that was not carried is tried again on every run.

## The presence log

`beats` in the report compares the log with the outcomes: `withBeats` by the verdict and by whether the minutes with a beat are the same as the stored minutes, `withoutBeats` for the events that started while the log was written. It changes nothing (§2.19).

## People who are merged later

A merge refuses an account that a registration refers to (`../cleansing/people-merge.service.ts`, `has-dependents`). So after this import two accounts of one person can no longer be merged when the one to be retired has a registration. Merge first, or extend the merge.

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/registrations/registrations.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:registrations -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written. The report holds counts, reasons and ids, never a name or an address; a sum that does not close refuses the run. 49,063 rows, 2.67 million beats and a ledger of 4.6 million rows take about 40 seconds dry and 3 minutes writing on stage, where the audit trigger reads the unique indexes of the ledger from disk.
