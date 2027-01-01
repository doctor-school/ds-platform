# Old-platform migration — the files import

Issue #4606. The files of the old Doctor.School platform, already downloaded → object storage, `files` rows and the links of people, experts, organisations and projects. Rules: ADR-0016 design §2.20 and §2.21; the mapping register `tools/old-platform/mapping/register/`.

Run it after `old-platform:people` and `old-platform:speakers`, and again after the import of partners and projects (#4612): a link whose owner is not in DS yet is set by a later run. Then `old-platform:programmes` links the posters, programme files and event photos. A second run with the same input writes nothing.

## Input

`--files <dir>` holds `files-manifest.csv` (`source_url`, `status`, `file`, `size_bytes`, `sha256`) and `blobs/`, the files it names. On a box the directory is mounted read-only and removed after the run: it holds personal data.

Before any write the run refuses when a manifest or raw column is missing, a downloaded address has no blob, a blob has another size or sha256 than the manifest says, or a writing run has no object storage configured.

## Files

| File                                | What                                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `file-columns.ts`                   | **Which raw column gives which kind and which link**, and the order of the kinds. A new kind of file is one line here. |
| `old-files.ts`                      | The form of an address, the addresses of a raw cell, and the lookup address → file.                                    |
| `files-input.ts`                    | The manifest and the check of the blobs against it.                                                                    |
| `stored-form.ts`                    | Downloaded bytes → the bytes that are stored, or why they cannot be.                                                   |
| `files-plan.ts`                     | Pure: contents, `files` and crosswalk rows, links.                                                                     |
| `files-state.ts`                    | Reads the raw columns, the owners and the ledger; writes the links.                                                    |
| `files.service.ts`                  | `OldPlatformFiles`: the order of the run.                                                                              |
| `files-report.ts`                   | `FilesReport`, the one JSON line.                                                                                      |
| `files.main.ts` / `files.module.ts` | The operator command and its process: the database and the object store.                                               |

## What is stored

- The type is read from the bytes. An image goes through `StillImageNormalizer`, as every upload does; one over its size or pixel limits is scaled down to fit first, and an SVG is rendered. A PDF goes in as it is, and so does a HEIC picture (`image/heic`, `.heic`): the platform has no decoder for it, and the feature that shows these photos converts them. It keeps its metadata, the place of a phone photo included, so the original is never served; the conversion drops the metadata. `mime_type`, `size_bytes` and `checksum` describe the stored bytes.
- The key is `old-platform/<sha256 of the stored bytes>.<ext>`. One stored content is one `files` row, under however many addresses and kinds; `source_url` is its first address in the manifest.
- An image that cannot be read and a type the platform does not know are counted by reason; they stop nothing. Every file is to be carried, so before the final run (#4453) is accepted `contents.undecodable` is 0 or each file in it is explained.
- A file no column of `file-columns.ts` holds is an `attachment`: an old log, a letter or the upload list names it. None is left out for want of a kind.
- `report_photos` of an event gives `event_photo`.

The objects go to the store first, outside a transaction; then one transaction reads the state again and writes the rows. Before it writes, it refuses when an active media cleanup job names one of the objects or when one is no longer in the store; run again then. A run that died in between leaves objects without rows, and the next run finds them in place.

## Every address is kept

Each address gets a `migration_crosswalk` row: `source_entity` `files`, `source_id` the normalized address, `target_table` `files`. `source_system` is the platform whose table holds the address, `bubble` where both do or none does. A later import finds the file of a raw cell like this:

```ts
const files = await readOldFiles(client);
const file = addressesIn(cell).map((a) => files.get(a));
```

A page can show only a file whose `held.mimeType` is `CANONICAL_IMAGE_MIME`: check it before linking a picture. `held` is `null` when the `files` row is gone: an editor or the person replaced or removed the picture. It does not come back, under another address either.

The rows with no link wait for their owner: logos and covers for a later run of this import, posters, programme files and event photos for `../programmes/`. An attachment never gets one. Nothing sweeps them: `../../files/README.md`.

A file that has a link goes with its last one, and an owner who is not in DS yet does not count. So when two source rows share a picture (a speaker's photo is often also the user's) and the first owner's is replaced or removed, the owner that arrives later finds the address `removed` and gets no picture. **Keep the downloaded files until the import of #4612 and the final run (#4453) are reconciled**: such a picture has to be set by hand, from them.

## Links

A link is set only when the DS row stands (through the crosswalk and any merge), is not retired or closed, has no file and never had one (read from the audit ledger, also under `photo_ref`, `logo_ref` and `cover_ref`: a ledger row older than migration 0110 knows the picture only by these names). When several source rows give a photo for one person, the people import's comparison picks it (`survive`, ADR-0016 design §2.20); an address with no file counts as empty, so the next source fills the gap. So does a file no browser shows (HEIC, PDF): it is stored and never linked, and a row that has nothing else is counted as `notAPicture`. Of the old partners of one company (`../projects/joined-partners.ts`) the row whose own title stays goes first, whatever the dates.

Undoing a merge of two people leaves the photo on the survivor, even when it is the other person's: the undo restores only the merged row. It has to be taken off by hand, because no code clears `users.avatar_file_id` yet; account erasure is #816.

## The report

`expected` is the sum of the other counts in `addresses`, `contents` and each target of `links`; a sum that does not close fails the run. `kinds` splits the same `contents` by kind and has to add up to them too. `links` counts a DS row once and a source row without a DS row as `ownerNotCarried`. `notAPicture` counts a DS row that got no link because all its files are stored in a form no browser shows; look at each such case before the final run (#4453) is accepted. `writes` is what the run wrote; in a dry run, what it would write.

`linksToCheck` lists the experts, organisations and projects that are already published and get a picture in this run, by `target` and DS `id`. The picture is public at once, and the speakers import can match an expert by full name alone (`../speakers/README.md`). Look at these cards after the dry run, before the writing run.

## Running

```sh
# on a box, a one-off api container against its database and store
sudo docker compose run --rm --no-deps -v <dir>:/old-files:ro api \
  node dist/old-platform-migration/files/files.main.js --files /old-files --dry-run
# on a workstation, against the dev stand (synthetic raw and files only)
pnpm --filter @ds/api old-platform:files -- --files <dir> --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when no row was written.
