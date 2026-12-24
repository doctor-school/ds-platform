# `files` — stored files and the links to them

Spec: ADR-0016 design §2.21 (`apps/docs/content/adr/0016-core-domain-model-design-en.md`), #4606.

## What it owns

- The table `files` (`packages/db/src/schema/files.ts`): one row per object in
  object storage — key, kind, content type, size, SHA-256, source address.
- `FILE_LINKS`, the list of every column that links to a file:
  `users.avatar_file_id`, `experts.photo_file_id`, `organisations.logo_file_id`,
  `projects.cover_file_id`, `event_recordings.poster_file_id`.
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

## What it does not own

- The upload itself, the retained cleanup jobs and the two object sweeps:
  `../taxonomy/README.md`. `MediaSlotRegistry` counts a `files` row as a
  reference only while a `FILE_LINKS` column points at it. A sweep that is handed
  the key of a row without links deletes the row first, then the object.
- The keys of materials, feed cards and learning content, which are still text
  columns of their tables.

## The old keys, until they are dropped

`experts.photo_ref`, `organisations.logo_ref` and `projects.cover_ref` stay as
long as a rollback can start a release that knows only them:

- **Writers set both** the link and the old key; readers use the link alone.
- **Triggers** (`link_file_of_media_key`, migration 0110) move the link when a
  write changes the key and leaves the link alone. That is how the older release
  writes, between the migration and the switch to the new release and after a
  rollback. The file row a trigger makes has no size or checksum.

When the older release replaces or clears a file, the trigger unlinks the old
`files` row and that release enqueues the cleanup job. The worker of this release
deletes the row and the object. The worker of the older release deletes only the
object and leaves the row.

This ends with the migration that drops the three keys (#4606), in two releases:
the first no longer names the key columns anywhere, and only when it is live in
production the next one drops them — a release that still reads a dropped column
would fail between the migration and the switch, and after a rollback. The first
one also reads the objects of the rows without a size and checksum and fills
both. The migration also drops the triggers and their function and makes `size_bytes` and
`checksum` required.

It deletes the `files` rows no link points at only where `source_url` is empty:
those the older worker left. An unlinked row with a `source_url` came from the
old platform (`../old-platform-migration/files/README.md`) and waits for its
owner, a recording or an event, which #4612 brings.

## The recording poster

`event_recordings.poster_ref` is a value the editor types, not a storage key. A
linked poster file wins over it on every read; an edit that changes the typed
value unlinks the file. The typed field goes when the poster becomes an upload
(014 EARS-20, #1611).
