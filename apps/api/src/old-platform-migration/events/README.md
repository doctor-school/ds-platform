# Old-platform migration — the events import

Issue #4612, PR 2 of 3. The events of the old Doctor.School platform → `events`, with their projects (`event_projects`), partners and associations (`event_organisations`), specialties (`event_specialties`) and recordings (`event_recordings`). Rules: ADR-0016 design §2.8, §2.17, §2.20 and §5; feature 014 for the legacy events; the mapping register `tools/old-platform/mapping/register/` (`raw_bubble.events`, `projects`, `partners_projects`; `raw_directual.event`, `partners_projects`); the lead decisions of 2026-12-29 on the Issue.

Run `old-platform:cleanse` and `old-platform:projects` before it: the run refuses while an old partner or project with a title is not carried, or no old specialty is matched. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an editor changes a row the run writes, the run fails with a serialization error and is run again. The same input a second time writes nothing.

Not here: speakers, the programme and its files, photos and posters (`../programmes/`, run after this one), registrations (`../registrations/`), НМО values.

## Files

| File                                  | What                                                                                                                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `event-records.ts`                    | Which raw columns are read (a missing one refuses the run), and raw rows → cleansed events.                                                                                                                                                |
| `old-event-starts.csv`                | The start of the 52 in-person events outside Moscow time, settled from their programmes. `taken_from`: the stored time was local, was right, or fits neither reading.                                                                      |
| `old-recordings.csv`                  | The length of every recording and whether an embedded player plays it. `video` is the fingerprint of the video that was measured: the first 12 hex digits of the sha256 of `<provider>:<embed_ref>`; the video itself is not written here. |
| `event-tables.ts`                     | Reads both tables and makes the fingerprint. They reach the image as assets of `nest-cli.json`.                                                                                                                                            |
| `events-plan.ts`                      | Pure: records + tables + the DS state → the rows to make and to change. The result does not depend on the order of the rows.                                                                                                               |
| `events-state.ts`                     | The stored rows, what earlier runs carried, and who wrote what (the audit ledger).                                                                                                                                                         |
| `events.service.ts`                   | `OldPlatformEvents`: the run and its writes, in batches.                                                                                                                                                                                   |
| `events-report.ts`                    | `EventsReport`, the one JSON line.                                                                                                                                                                                                         |
| `events.main.ts` / `events.module.ts` | The operator command and its process: the database alone.                                                                                                                                                                                  |

## Which rows become an event

- Every event of Bubble with a title and a readable start, `origin` `legacy`, for doctors. The address is `legacy-` and the old code.
- A row of Directual whose id Bubble has is a mirror: Bubble's row is carried.
- A row only Directual has that repeats the title and the start of one event of Bubble gets a crosswalk row to that event and nothing else.
- Any other row only Directual has is an event of its own, always hidden. Not carried and named: a row without a title, a draft nobody registered for, a start in 1970, and the mirror of an event that an earlier run carried from Bubble and Bubble has deleted since.

## Values

- **Start:** the committed table, else the exported time.
- **Length,** the first that applies: `duration`; the end minus the start, up to one day; for several days the same by the clock of the day; the length of the recording; 90 minutes online, 480 in person. The last ones are named (`usual`), and so is a `duration` that cannot be read or used, and an end that cannot be read or lies before the start (`lengthsUnread`). While the stored recording stays as it is, its length gives the length of the event too: a later run does not put the usual one in its place. When an editor put another video there and it has no length, the length of the event stays.
- **School:** the title of the project in DS; of several projects the one the event names; without one «Doctor.School».
- **Venue:** «city, address». The link to a settlement waits for the column of #4952; the report counts the events (`citiesNotLinked`). A city of Directual that is an id nobody can resolve is left out and named (`citiesUnknown`).
- **Kind:** «Клуб» and «Клубы» are «Встреча клуба». «Практическая школа», «Образовательная школа» and «Слёт» join the book, published and open to every format, when they are missing. A kind that does not allow the format of its event gives way to «Вебинар» online and «Практическая школа» in person, because an editor could not save the event otherwise; `kindsReplaced` names it. A kind that is not published refuses the run.
- A format, a kind or an archive flag outside the known values refuses the run.
- A description over 20,000 characters and a venue over 300 stay raw; the report names them.

## Archive or hidden

A recording is `published` when the table says that it plays, and its fingerprint is that of the very video the event has now; first public at the end of its event; otherwise it is a `draft`. A line that measured another video says nothing of this one, neither that it plays nor its length: such a recording is `recording-not-checked`. An event is `in_archive` when it has the archive flag and a published recording. All others are `hidden`; the report says why. Named are the events whose recording does not play or is not in the table, and the ones from 1970: an editor decides there. A Rutube link with a private key and a cell without a link give no recording.

## Links

- **Projects:** the list `events` of the project says which events are its own.
- **Partners:** the list `partners` of the event, with the investor role and the level of the label (`../projects/partnership-level.ts`). One link per organisation, whatever number of old partners it stands for; the first is primary. A partner row that several events list gives a link to each; its crosswalk row points at the link of the event the row itself names. A row that a project list has used keeps the target it has there.
- **Associations:** the organisation `value_crosswalk` gives the name, with the role of a professional association, never primary. One that is a partner of the event too keeps the one partner link.
- **Specialties:** the main ones first, each once, through `value_crosswalk`. «Другое» is no specialty of an event.

Every entry that gives no link is in `notCarried` under its reason, with the event and the entry (an id, or the place in the list).

## A later run

A record is found through its crosswalk row. When its source date moved, a new value replaces the stored one only if nobody else changed that field (the audit ledger); otherwise it stays, and `kept` names the row and its fields in that run. The start, the length and the recording also follow the committed tables, so a corrected line reaches the event with the next run: a video that plays now is published, and its event goes to the archive. A video the source replaced goes back to a draft until the table knows it, and its event is hidden; a length an editor gave the old video goes with it. A state or a recording an editor set stays; a recording an editor published keeps its video, and `kept` names it.

A link that is new in the source, or that a reviewer's decision made possible, is added. One an editor retired is not made again. The import never takes a link away: `noLongerNamed` lists the active ones the source no longer names, on every run until an editor retires them.

An event of `old-event-starts.csv` that the old platform moves afterwards needs its line corrected too: the table wins.

Every stored event the run touches is locked before any of its child rows (`lockEvents`).

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/events/events.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:events -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written. The report holds counts, reasons and ids, never a title or a text; a sum that does not close refuses the run. 1,330 events with 5,900 child rows take about 3 seconds.
