# `files` — stored files and the links to them

Spec: ADR-0016 design §2.21 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4606.

## What it owns

- The table `files` (`packages/db/src/schema/files.ts`): one row per object in
  object storage — key, kind, content type, size, SHA-256, source address. Every
  upload and import writes size and SHA-256; both are empty only on a row made
  from an old key whose object was never read.
- `FILE_LINKS`, the list of every column that links to a file:
  `users.avatar_file_id`, `experts.photo_file_id`, `organisations.logo_file_id`,
  `projects.cover_file_id`, `event_recordings.poster_file_id`,
  `event_programme_files.file_id`, `event_photos.file_id`.
  `test/files/files.e2e-spec.ts` compares it with the schema.
- `FilesService`:
  - `store(tx, upload)` records an uploaded object in the transaction that links
    it.
  - `release(tx, previousLink, currentLink)` runs after the owner's write. It
    deletes the previous file's row when no link points at it any more and
    returns its storage key; the caller enqueues the cleanup job for that key
    only. `null` means the object stays.
  - `urlOf` / `urlsOf` answer signed URLs. A query that already reads the owner
    row takes the key with `storageKeyOf(link)` from `@ds/db` instead.

## Files of an event

`event_programme_files` and `event_photos` (`packages/db/src/schema/event-programme.ts`)
link several files to one event, in order. Their rows are links only: one goes with its
file, so `release` never meets a retired link that would hold the file.

`events.program_pdf_ref` still stands in the database and in no code: a release rolled back
to before #4610 knows only it. Two triggers keep it equal to the storage key of the event's
first programme file, whichever side a write changes; such a release deletes the replaced
object itself, so the trigger deletes its `files` row, unless a link still holds it. A
transaction that writes links locks the event row first, as an event edit does; the trigger
locks it too, and the opposite order can deadlock. The
column and the triggers go together in the second PR of #4610.

## What it does not own

- The upload itself, the retained cleanup jobs and the two object sweeps:
  `../taxonomy/README.md`. `MediaSlotRegistry` counts a `files` row as a
  reference only while a `FILE_LINKS` column points at it. A sweep that is handed
  the key of a row without links deletes the row first, then the object.
- The keys of materials, feed cards and learning content, which are still text
  columns of their tables.

## Rows without a link

A row and its last link go in one transaction (`release`), so an unlinked row is
one of two things:

- a file of the old platform, with its `source_url`, that waits for its owner, a
  recording or an event, which #4612 brings, or is an `attachment` and has none
  (`../old-platform-migration/files/README.md`). Nothing sweeps it;
- a row somebody unlinked by hand. Its object goes only when a cleanup job is
  enqueued for the key.

## The recording poster

`event_recordings.poster_ref` is a value the editor types, not a storage key. A
linked poster file wins over it on every read. An edit that changes the typed
value or carries `posterAction: "clear"` unlinks the file; any other edit keeps
the link. The admin read gives the signed URL of the file as `posterFileUrl`. The
typed field goes when the poster becomes an upload (014 EARS-20, #1611).
