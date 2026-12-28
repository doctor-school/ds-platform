---
"@ds/api": patch
"@ds/db": minor
"@ds/schemas": minor
---

#4610 (ADR-0016 design §2.18): the database holds an event's programme (days, sections, talks, ordered moderators and speakers, each of them an expert), its programme files and the pictures of its photo report. The programme PDF of an event is a `files` row linked through `event_programme_files`; create, edit, copy and read use the link, and a replaced PDF is deleted by the retained cleanup job. The code no longer names `events.program_pdf_ref`; the column stays until a later migration drops it, and the triggers of this one keep it equal to the storage key of the event's first programme file. `@ds/schemas` gains the read contract `EventProgramme`. No API response changes.
