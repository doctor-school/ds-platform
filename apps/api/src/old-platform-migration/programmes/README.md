# Old-platform migration — the programmes import

Issue #4612, PR 3 of 3. What hangs on the old events of the Doctor.School platform: their people (`event_experts`), the people of the projects (`project_experts`), the programmes (`programme_days`, `programme_sections`, `programme_talks` with their moderators and speakers), the programme files (`event_programme_files`), the photo reports (`event_photos`) and the posters (`event_recordings.poster_file_id`). Rules: ADR-0016 design §2.10, §2.18, §2.20, §2.21; the mapping register `tools/old-platform/mapping/register/` (`event_people`, `blocks`, `programms`, `time_blocks`, `eventprogramfiles` and the list cells of `events` and `projects` of both systems); the owner decision of 2026-12-28 on #4610; the lead decisions of 2026-12-30 on #4612.

Run `old-platform:people`, `speakers`, `projects`, `events` and `files` before it. The run refuses while an old event of Bubble with a title and a start is not carried, no old speaker is, or no old file is stored. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an editor changes a row the run writes, the run fails with a serialization error and is run again. The same input a second time writes nothing.

Not here: a programme editor or a programme on the event page, how a draft expert is published (`../publish/`), registrations (#4491).

## Files

| File                                          | What                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `programme-records.ts`                        | Which raw columns are read (a missing one refuses the run), and raw rows → cleansed records.                                      |
| `person-roles.ts`                             | The labels of `event_people.role` → programme role, caption, curator.                                                             |
| `programme-people.ts`                         | From a source cell (speaker, e-mail, account id) to an expert, and the drafts for people without a card.                          |
| `programmes-plan.ts`                          | Pure: records + offsets + the DS state → the rows to make and to change. The result does not depend on the order of the raw rows. |
| `programmes-state.ts`                         | The stored rows, what earlier runs carried, and who wrote what: two scans of the audit ledger.                                    |
| `programmes.service.ts`                       | `OldPlatformProgrammes`: the run and its writes, in batches.                                                                      |
| `programmes-report.ts`                        | `ProgrammesReport`, the one JSON line.                                                                                            |
| `programmes.main.ts` / `programmes.module.ts` | The operator command and its process: the database alone.                                                                         |

## People of events and projects

- A row with an event is a person of that event, one without is a person of its project. The project is the one whose list names the row; its title or id is asked only when no list does.
- **Order:** the list `speakers` of the event, then the rows it does not name by age. Several rows of one person are one link; the first gives the role. New links go after the ones DS has.
- **Role:** a moderator or a chair is `moderator`, everybody else `speaker`. A label that says more than that is the caption of the link. A label no rule knows is such a caption too and is named (`labelsUnknown`); a caption over 80 characters stays raw (`captionsTooLong`).
- **Curators:** «Научный руководитель проекта» on a row of a project makes the person its curator. That label or «Куратор школы» on a row of an event does so in every project of the event. A project has one curator: the person of the latest such row; the others are members. A curator an editor chose stays, and so does the one of a published project and the one whose place the latest cannot take, because an editor added, changed or retired that person's row.
- An event of Directual that repeats an event of Bubble has Bubble's people and programme; its own stay raw (`event-repeats`).

## Whom a cell names

A speaker id leads to its expert through the crosswalk and any merge. An e-mail or an account id leads to the account, then to the expert linked to it, else to the only speaker card of that account.

A moderator or a speaker of a programme without a card gets a **draft expert linked to the account**, with the name of the account. It has no crosswalk row: a later run finds it through the account, or through the ledger when an editor took the account from it. `draftExperts` names the account and the experts of the same surname and given name, which may be the same person. A role without a card gets no draft and stays raw (`no-speaker-card`), unless the programme has made one.

## Programmes

- **Clock:** a section and a talk hold a time of day on a placeholder date. It is read from the text, as Moscow time, and is local time at the place of the event: it is joined with the offset of the event in `../events/old-event-starts.csv`, and an event without a line is in Moscow time.
- **Dates:** when no day of a programme is the local day its event starts on, the whole programme moves so that its first day is that day. `moved` names the event with both dates.
- Sections stand in the order of `itemNumber`, then of the list. A section without a time takes the one of its first talk, else that of the event (`startsTaken`).
- An end that is not after its start is left out (`endsLeftOut`), and so is a partner nobody can find (`partnersUnknown`).
- Directual gives the days and talks of the events only it has; their sections are rows of Bubble. It also fills the speakers of a talk that Bubble leaves empty.

## Files and pictures

- **Programme files:** the rows of `eventprogramfiles` in their order, then each address of the older cell `program_file` that no row has. The event page offers the first file as a link that opens it, so a stored picture is linked like a PDF and named (`pictures`); any other type is not.
- **Photos:** every stored picture, HEIC too. Whoever shows them has to show `image/webp` only.
- **Posters:** only a stored `image/webp`, only on the recording the events import made, and never over an address an editor typed. An event without a recording keeps its picture raw.
- The first programme file sets `events.program_pdf_ref` through the trigger of #4610 while that column stands.
- A cell that Bubble leaves empty and its mirror in Directual fills stays raw: `onlyInMirror`.

## A later run

A value of a stored row follows the source, the committed offsets and the start of its event while nobody else changed that field (the audit ledger). Otherwise it stays, and `kept` names the row in the run that sees the source change. Positions are set once: a new row goes after the stored ones.

A row an editor retired is not made again, and nothing is added under it. A file, a photo or a poster an editor took away is not linked again (`taken-away`). A link whose person or file changed in the source keeps what it has and is named. So does a row of `event_people` that moved to another event or project, or from one to the other, and `kept` names it on every run (`eventId`, `projectId`), because a list may have moved it without a change of the row. A day, a section or a talk that moved to another parent stays where it is with all that hangs under it; `kept` names it on every run (`parentId`). A stored day, section or talk whose date, title or start can no longer be read stays as it is: nothing below it is updated or added. A partner or an end that can no longer be read clears nothing. An end that is not after a start an editor moved is not taken, and `kept` names the talk on every run (`endsAt`). The import takes nothing away: `noLongerNamed` lists the active rows the source no longer names. The people of a section or a talk are not listed while an entry of its list leads to nobody, for example to an account closed since: the entry may mean one of them.

The locks follow `link-parent-claim.ts`: experts, events, projects, organisations, and the child rows last.

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/programmes/programmes.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:programmes -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written. The report holds counts, reasons, dates and ids, never a name, a text or an address; a sum that does not close refuses the run.
