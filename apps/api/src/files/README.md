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

The columns `experts.photo_ref`, `organisations.logo_ref` and
`projects.cover_ref` still stand in the database, because the previous release
names them in its queries until the switch and after a rollback. The code of this
release does not name them: it writes and reads only the link.

**Triggers** (`link_file_of_media_key`, migration 0110, replaced by 0111) keep
key and link equal in both directions:

- a write that changes only the link sets the key to the storage key of the
  linked file, or to NULL;
- a write that changes only the key moves the link, and makes a `files` row when
  the key has none;
- a write that changes both passes as it is.

A `files` row made from an old key, by the backfill of 0110 or by a trigger, has
no size or checksum. **`FilesService.describeFiles`** fills them: once an hour it
goes through all such rows in pages by id, reads each object and writes its size
and SHA-256. A row is tried once per run. A missing object is logged by file id
and its row stays as it is.

All this is temporary. A later pull request of #4606, shipped when no release
that names the keys is live or a rollback target, ends it:

- it refuses to run while a row has a key and no link;
- it removes the three columns, the triggers, their function and
  `describeFiles`;
- it makes `size_bytes` and `checksum` required, so a row `describeFiles` could
  not fill has to be settled before;
- it deletes the `files` rows no link points at only where `source_url` is
  empty: a release older than 0110 left those. An unlinked row with a
  `source_url` came from the old platform
  (`../old-platform-migration/files/README.md`) and waits for its owner, a
  recording or an event, which #4612 brings.

## The recording poster

`event_recordings.poster_ref` is a value the editor types, not a storage key. A
linked poster file wins over it on every read; an edit that changes the typed
value unlinks the file. The typed field goes when the poster becomes an upload
(014 EARS-20, #1611).
