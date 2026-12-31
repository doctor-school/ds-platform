# Old-platform migration — the publication of speakers and partners

Issue #4498. `old-platform:speakers`, `old-platform:programmes` and `old-platform:projects` make every expert and every organisation a draft, and a draft is named on no public page. This command publishes them in one step, so the pages of the old events name their speakers and partners. By the owner's decision of 2026-12-31 the old speakers and partners also stand in the Academy lists, the counts and the home block like every other published expert and partner; there is no switch.

Run it after `old-platform:programmes`, as the last command that writes experts and organisations: the imports fill the empty fields of a draft, never those of a published record. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an editor changes a record the run writes, the run fails with a serialization error and is run again. An expert an editor publishes during the run is not seen as a namesake, so start a run when nobody edits experts. A second run writes nothing.

## Files

| File                                    | What                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `publish-plan.ts`                       | Pure: the stored records → which of them are published, and one reason for each of the others.                              |
| `publish-state.ts`                      | The stored experts and organisations, what the imports carried, the undecided pairs, who moved a status (the audit ledger). |
| `publish.service.ts`                    | `OldPlatformPublish`: the run, its locks and its writes.                                                                    |
| `publish-report.ts`                     | `PublishReport`, the one JSON line.                                                                                         |
| `publish.main.ts` / `publish.module.ts` | The operator command and its process: the database alone.                                                                   |

## The rule

A record is published by the function the admin's «Опубликовать» uses: `publishExpert` of `../../taxonomy/expert-publication.ts` (012 EARS-5) and `publishOrganisation` of `../../taxonomy/organisation-publication.ts` (032 EARS-6). The requirements, `first_published_at` (set once), the version and the audit row come from there; the audit row has the source «migration».

`first_published_at` is one moment for the whole run, so the experts published earlier stay in front of the list (029 EARS-16) and the old ones follow by their address.

## Which records

- **Experts:** those the migration made, with a crosswalk row (old speakers) or without one (the people of programmes, `../draft-expert.ts`). The audit ledger says who made a row.
- **Organisations:** those of the crosswalk that the migration made.
- A record that was in DS before the import and was reused by it is an editor's: `inDsBefore`.
- Projects are not touched: a public project needs a curator and a result (030 EARS-6), and an editor completes them one by one.

A draft that stays is counted under the first reason that holds:

| `leftDraft`                   | Meaning                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `published-or-retired-before` | It has a first publication date, or somebody else changed its status: a run never undoes an editor.                    |
| `content-removed`             | The person asked to be taken off the site.                                                                             |
| `no-name`                     | An expert without a family name or a given name.                                                                       |
| `no-role-or-regalia`          | An expert without both.                                                                                                |
| `undecided-double`            | An expert of a `queued` pair of `merge_candidates`.                                                                    |
| `same-name-published`         | An expert published before the run has the same family name, given name and patronymic, without case and outer spaces. |
| `no-active-role`              | An organisation without an active role.                                                                                |

Two drafts of one full name that no undecided pair holds are both published: a pair decided as two people says they are two. The speakers import queues a pair for every such name it meets.

## The report

`published + alreadyPublished + retired + inDsBefore + leftDraft = read`, for the experts and for the organisations; a sum that does not close refuses the run. `writes` is what the run wrote; in a dry run, what it would write. The report holds counts only, no name and no id.

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/publish/publish.main.js --dry-run
# on a workstation, against the dev stand
pnpm --filter @ds/api old-platform:publish -- --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written. The command reads no raw table, so the common option `--raw-prefix` changes nothing.
