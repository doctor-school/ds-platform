# Old-platform migration — the partners and projects import

Issue #4612, PR 1 of 3. The partners of the old Doctor.School platform → `organisations`, its projects → `projects`, the partners of projects → `project_organisations`. Rules: ADR-0016 design §2.3, §2.5, §2.17 and §2.20; the mapping register `tools/old-platform/mapping/register/` (`raw_bubble.partners`, `projects`, `partners_projects`, `partnertypes`; `raw_directual.project`, `partners_projects`).

It needs no other import. Run `old-platform:files` after it: that one sets the logos and covers. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an editor changes a row the run writes, the run fails with a serialization error and is run again. An organisation an editor adds during the run is not seen, so start a run when nobody edits organisations or projects. The same input a second time writes nothing.

## Files

| File                                      | What                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `project-records.ts`                      | Which raw columns are read (a missing one refuses the run), and raw rows → cleansed partners, projects, links and partnership types. |
| `joined-partners.ts`                      | The closed list of companies that stand under several old titles, and the title that stays.                                          |
| `partnership-level.ts`                    | The label of an old partner link → its level.                                                                                        |
| `projects-plan.ts`                        | Pure: records + the DS state → the rows to make and to change. The result does not depend on the order of the rows.                  |
| `projects-state.ts`                       | The stored rows, what earlier runs carried, and who wrote what (the audit ledger).                                                   |
| `projects.service.ts`                     | `OldPlatformProjects`: the run and its writes, through the repositories of `../../taxonomy/`.                                        |
| `projects-report.ts`                      | `ProjectsReport`, the one JSON line.                                                                                                 |
| `projects.main.ts` / `projects.module.ts` | The operator command and its process: the database alone.                                                                            |

## Partners → organisations

- Titles are compared without case, and nothing else is folded. Two old partners of one title are one organisation with two crosswalk rows; the newer row gives each field, the older one fills its gaps.
- One company under several old titles is joined only by the closed list of `joined-partners.ts` (#5331), written by hand. Its old partners are one organisation with a crosswalk row for each, found in DS or made under the title that stays. The row whose own title stays gives each field first, whatever the dates; the others fill its gaps. An organisation that an earlier run carried from another title of the company keeps its title.
- The list does not merge organisations that stand already. When earlier runs led the old partners of one company to two, each stays with its own, and the report names the company (`joined.twoOrganisations`).
- An organisation already in DS with the title is reused: a published one before a draft, a draft before a retired one. The texts of a published one do not change; a draft gets its empty ones, in the run that first reaches it. A retired one is not touched and gets no role; the report counts it apart (`reusedRetired`).
- Titles that differ only in quotes, dashes, spaces or ё/е make two organisations. The report lists them as possible doubles (`similarTitles`) until an editor retires one.
- Any other partner is a new `draft`: title, description, website, the source dates.
- Each organisation the run first reaches gets the investor role beside the roles it has, unless it is retired: every link of an old partner has that role (register), and a link may only have a role its organisation holds (030 EARS-4).
- `http://` becomes `https://`. A website that is no URL and a description over 1000 characters stay raw; the report names them.

## Projects

- One old project gives one row. Repeated titles are different projects; the report lists the groups for the editors, and in `titlesInDs` the old projects whose title a project of DS's own has.
- Every project arrives as a `draft`, for doctors, not on the home page, last in the display order, the newest first. The stage is `completed` with the archive flag and `running` without.
- The address is `legacy-` and the old code, for a project only Directual has `legacy-` and its id.
- `desc`, else `short_desc`. A description over 2000 characters stays raw; the report names it.
- A project both systems have is Bubble's row. A project without a title (empty drafts of Directual) cannot be stored and is named.

## Partners of projects

The list `partners` of the project says which rows of `partners_projects` are its links; a row that only names the project was removed from it and stays raw, named. The first link of a project that has none yet is the primary one. A pair already linked in DS keeps its link as it is, a retired one too.

Several rows of one organisation on one project are one link: a row with a level gives it its level and note before one with a label, and that before one with none; of equal ones, the row of the title that stays (`joined-partners.ts`), then the first of the list. The events import does the same.

The label gives the level; case and ё/е do not matter. A label outside the level list leaves the level empty and stands in `note`, which the public project page shows. «не подтвержен» gives no link.

| Not carried            | Meaning                                                 |
| ---------------------- | ------------------------------------------------------- |
| `link-missing`         | The list names a row that raw does not hold.            |
| `listed-twice`         | Another project lists the same row and has it.          |
| `project-not-carried`  | The project has no title, or one over 160 characters.   |
| `project-retired`      | An editor retired the project.                          |
| `not-confirmed`        | The partnership was never confirmed.                    |
| `partner-unknown`      | No old partner has the title or the id.                 |
| `partner-not-carried`  | The partner has no title, or one over 160 characters.   |
| `organisation-retired` | The organisation is retired.                            |
| `role-not-held`        | An editor took the investor role from the organisation. |
| `label-too-long`       | The label is over 160 characters.                       |

## A later run

A record is found through its crosswalk row. When its source date moved, a new value replaces the stored one only if the import made the row, nobody else changed that field (the audit ledger) and the row is still a draft, or for a link active. Otherwise the value stays and `kept` names the row and its fields for an editor, in the run that sees the change. The page address and the primary flag never change. `source_modified_at` follows the source in either case.

The import never takes a link away. An active link whose label became «не подтвержен», or whose row another project lists now, is in `kept` (`not-confirmed`, `projectId`) on every run until an editor retires it; one that no project lists any more is in `noLongerListed`.

## What is written to `migration_crosswalk`, and how the next imports use it

| `source_system` / `source_entity`                                 | `target_table`                                     |
| ----------------------------------------------------------------- | -------------------------------------------------- |
| `bubble` / `partners`                                             | `organisations`                                    |
| `bubble` / `projects`, `directual` / `project`                    | `projects`                                         |
| `bubble` / `partners_projects`, `directual` / `partners_projects` | `project_organisations`, for the links of projects |
| `bubble` / `partnertypes`                                         | `partnership_levels`                               |

The files import finds the owner of a logo or a cover through the first two (`../files/file-columns.ts`).

The events import (`../events/`) finds its rows the same way:

```ts
const organisations = await readCarried(client, "organisations");
const projects = await readCarried(client, "projects");
organisations.get(traceKey({ system: "bubble", entity: "partners", id }))
  ?.targetId;
projects.get(traceKey({ system: "bubble", entity: "projects", id })) ??
  projects.get(traceKey({ system: "directual", entity: "project", id }));
```

A partner link of Bubble names its partner by title: `partnerFinder` of `project-records.ts` finds it. `partnershipOf` gives the level of its label. A source record has one crosswalk row, so a link row that a project list has already used keeps the target it has here.

## The report

It holds counts, reasons and ids, never a title or a text; `partners.joined` names a company of `joined-partners.ts` by its key, and one title of it as `key/n`, n from 1. `joined.partners` counts the old partners the list joined, on every run; `joined.notMet` names the companies and titles no old partner has. The sums are named on the fields of `ProjectsReport`: each kind of row adds up to its `read`, the number of raw rows, and the links to `listed`. A sum that does not close refuses the run, and nothing is written. `writes` is what the run wrote; in a dry run, what it would write.

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/projects/projects.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:projects -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written.
