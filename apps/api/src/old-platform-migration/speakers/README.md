# Old-platform migration — the speakers import

Issue #4611. The speakers of the old Doctor.School platform (`raw_bubble.speakers`) → DS `experts` and their account links. Rules: ADR-0016 design §2.10 and §2.20; the mapping register `tools/old-platform/mapping/register/raw_bubble.speakers.csv`.

Run it after `old-platform:people`: the account of a speaker is found through the crosswalk rows that import writes. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an editor changes an expert or an account meanwhile, the run fails with a serialization error and is run again. The same input a second time writes nothing.

## Files

| File                                                          | What                                                                                                                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `speaker-records.ts`                                          | Which raw columns are read (a missing one refuses the run), and raw rows → cleansed speakers: name, regalia, dates, the Bubble user.           |
| `speakers-plan.ts`                                            | Pure: speakers + experts + accounts → drafts, empty fields, links, crosswalk rows, pairs. The result does not depend on the order of the rows. |
| `speakers.service.ts`                                         | `OldPlatformSpeakers`: reads the DS state, runs the plan, writes it. Slugs and the account lock are those of `ExpertsRepository`.              |
| `speakers-report.ts`                                          | `SpeakersReport`, the one JSON line.                                                                                                           |
| `speakers.cli.ts` / `speakers.main.ts` / `speakers.module.ts` | The operator command and its process: the database alone, no IdP, no mail.                                                                     |

## Who a speaker is

1. A speaker an earlier run carried stays with its expert (through `migration_crosswalk` and any expert merge).
2. Speakers of one old user with the same name are one person; a missing patronymic does not part them.
3. The expert linked to the speaker's account, unless it bears another name.
4. The only expert with the same surname, given name and patronymic. An expert known to belong to another account or old user is not it, and neither is one that two such speakers could claim. A retired expert counts only when there is no other.
5. Otherwise a new `draft`. Its possible doubles go to `merge_candidates` (entity `expert`): the same full name, or the same name with a patronymic missing. Two experts of one old user are a pair as well.

The name is the title: surname, given name, the rest. When the account holds the first two exchanged, its order is used. A title with no given name, or a part over 80 characters, is not carried.

## What is written

| Target                | What                                                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `experts`, new        | `draft`, name, slug, `credentials`, the source dates.                                                                                                                                                     |
| `experts`, reused     | A draft gets `patronymic` and `credentials` where empty, in the run that first carries the speaker. The text of a published card never changes; a retired expert is not touched.                          |
| `experts.credentials` | The speaker's `description`, else the old user's `regalia`, else the newest of WebUser's. Over 500 characters: not written, counted.                                                                      |
| `experts.user_id`     | The link, when the expert never had one (read from the audit ledger) and nothing contradicts. A later run sets it when the account appears later. The ledger row of the write has the source «migration». |
| `migration_crosswalk` | `bubble` / `speakers` / id → `experts`; `source_modified_at` follows the source.                                                                                                                          |
| `merge_candidates`    | The pairs. One already there, whatever was decided on it, stays as it is.                                                                                                                                 |

## The report

`speakers.created + reused + carried + notCarried = speakers.read`; `links.confirmed + conflicts + withoutAccount + notCarried = speakers.read`. `writes` is what the run wrote (in a dry run: would write). `conflicts` lists every speaker link an editor has to decide, by reason, expert id and account id; a draft that a dry run did not make has no id.

| Conflict                   | Meaning                                                       |
| -------------------------- | ------------------------------------------------------------- |
| `expert-retired`           | The expert is retired.                                        |
| `expert-linked-elsewhere`  | The expert is linked to another account.                      |
| `link-cleared`             | The expert had a link and it was taken away.                  |
| `account-linked-elsewhere` | Another expert holds the account; the two are a pair.         |
| `account-shared`           | Speakers of different names name one account; they are pairs. |
| `several-accounts`         | The speakers of one expert name different accounts.           |
| `surname-differs`          | The account has another surname. An empty one is no conflict. |

Roles in events and projects (`event_experts`, `project_experts`) are #4612, photos #4606; contacts are written by the people import.

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/speakers/speakers.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:speakers -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written.
