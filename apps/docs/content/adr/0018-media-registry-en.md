---
title: "ADR-0018 — Media registry: one DB inventory of every media file, its storage location, its external copies and its usages [EN]"
description: "Every media file DS knows about gets one row in the platform DB: where its bytes are stored, their size and SHA-256, where it came from, who uploaded it and for which field. Its copies on external hosts (Kinescope) and the domain fields that use it are rows of their own, written in the same transaction as the domain change. The 024 lesson-video and Kinescope folder tables fold into the registry; a read-only Kinescope sweep records hand-uploaded videos as external; the migration track imports into the same registry. The registry never deletes a Kinescope folder, an external copy or anything outside the environment's own project."
lang: en
---

> **EN (this)** · **RU:** [`0018-media-registry-ru.md`](./0018-media-registry-ru.md)

# ADR-0018 — Media registry: one DB inventory of every media file, its storage location, its external copies and its usages

**Date:** 2026-12-08
**Status:** Accepted
**Related to:** [#4592](https://github.com/doctor-school/ds-platform/issues/4592) (the owner's request, 2026-12-08); the lesson-video tables of [#4574](https://github.com/doctor-school/ds-platform/issues/4574) (PR #4581, migration 0087); the Kinescope folder layout of [#4591](https://github.com/doctor-school/ds-platform/issues/4591) (PR #4597)
**Inherits:** ADR-0002 §8 (object storage), ADR-0009 (PD lifecycle and erasure), ADR-0013 A1 (one canonical shared core), ADR-0016 (core domain model; document records), ADR-0017 (Kinescope serves, DS storage keeps the masters); feature specs 010 (edit audit), 012 (media contract, `media_cleanup_jobs`), 024 (lesson video, Kinescope folder layout), 043 (old-platform import)

---

## Context

The owner (chat, 2026-12-08): «важно вести реестр медиафайлов в нашей базе, чтобы мы всегда могли знать идентификаторов файлов и как они сопоставляются с нашим хранилищем и т. д.» — the DB must always say which files exist, what their ids are and how they map onto storage.

What the platform holds today:

- **Lesson video (024, PR #4581, migration 0087).** `learning_video_masters` records each master: object key, original file name, content type, declared and actual size, storage ETag, state, the step or series part it was uploaded for, the uploader's subject id and timestamps. `learning_video_handoffs` records each handoff to Kinescope: the Kinescope video id, state, duration, errors and the worker lease. Together they answer «this lesson's video = this object = this Kinescope video».
- **Kinescope folder layout (024, PR #4597).** `learning_kinescope_folders` maps each DS content node (branch, school, course, module, lesson) to its Kinescope folder in the environment's project, and the handoff gains `sent_folder_id`, `applied_title` and `applied_folder_id`: what DS last wrote to Kinescope. The layout run compares DS's expectation with those columns only (no listing) and writes the differences. #4597 leaves the long-term home of folder ids to this registry.
- **Pictures and programme PDFs linked to a file row (ADR-0016 design §2.21).** `files` has one row per stored object: key, kind, content type, size, SHA-256 and, for a file of the old platform, its source address. `users.avatar_file_id`, `experts.photo_file_id`, `organisations.logo_file_id`, `projects.cover_file_id`, `event_recordings.poster_file_id`, `event_programme_files.file_id` and `event_photos.file_id` link to it.
- **Every other medium is a bare reference column on its domain row:** `cover_ref` (materials), `image_ref` (feed entries), `media_ref` (download steps and image-choice questions), `poster_ref` (the typed poster of an event recording) and document records (ADR-0016). Video sources are provider + `embed_ref` pairs: on `learning_steps`, in the parts of a series step's payload, on `event_recordings` and in the event stream config. No table lists these files, their size, a checksum, their origin or who uses them.
- **`media_cleanup_jobs`** (012-design §5.1) holds deletion obligations for released references. It is a technical table, an explicit audit exclusion, and its completed rows are cleared of keys — it is not an inventory.
- **Hand uploads in Kinescope** (for example the 13 landing videos in the workspace project «My project») are unknown to the DB. ADR-0017 requirement 3 — the platform can leave the host without losing a file — does not hold for them.
- **The migration track** will move the old platform's media (avatars first, 043 EARS-12; content media later) into DS storage.
- **Kinescope projects** exist per environment (production, stage, dev), created 2026-12-08. Every stage slot has its own DB but all slots share the one stage project; local dev stands share the dev project. Folders nest. A live check by the lead (2026-12-08, PR #4597): `DELETE` of a non-empty folder succeeds and deletes the videos inside it, with no refusal and no trash.

## Decision

### 1. One registry: three tables and a folder map

The registry is one canonical core (ADR-0013 A1): the tables below in `packages/db` and one API module that is the only writer of them. Every upload path, the Kinescope integration, the 024 layout run, the inventory sweep and the migration import go through that module.

**`media_assets`** — one row per file: one set of bytes DS stores or knows of.

- `id` (uuid), `origin`: `upload` (staff or user upload through DS), `import` (a migration run), `external` (found on an external host, no bytes in DS storage).
- `class`: `content` (editorial and partner media) or `person` (a person's own media: an avatar, a document scan of ADR-0016). The class decides the PD rules of §6.
- Storage location: `store` — a logical store from a closed list (the private uploads bucket, the public media bucket), resolved to the environment's bucket by configuration, never a URL or an endpoint — and `object_key`, unique per store. Both are null for an `external` asset.
- **Upload target** — `target_entity_kind`, `target_entity_id`, `target_slot`, `target_part_id`: the field the file was uploaded or imported for, set once when the row is created and never changed, except that erasure clears it on a `person`-class asset (§6). Every upload keeps it whatever happens next: in flight, failed, abandoned, the current source or superseded. «The latest upload for this step or part» (024 EARS-46, the admin's upload state and resend; #4597 EARS-55) is read from it. Null for an `external` asset.
- `content_type`, `size_bytes`, `sha256` (§4), `storage_etag` (the storage's identity of the stored object; not a content hash), `original_name` (`content` class only).
- `state`: `uploading` → `stored` → `deleted`, or `uploading` → `abandoned`; an `external` asset is `external` until it is linked to a master (§7). The storage-side multipart upload id lives on the row while `uploading` and is cleared after.
- `source_system` + `source_ref` for an imported file (§8), unique together.
- `created_by_sub` (the uploader's IdP subject id, null for a system writer), `created_at`, `stored_at`, `deleted_at`.

**`media_copies`** — one row per copy of an asset on an external host.

- `asset_id`, `provider` (`kinescope`; the 006 enum value of ADR-0017 §1), `provider_project_id`, `provider_object_id` (the Kinescope video id, unique per provider; null until learnt).
- `origin`: `sent` (DS handed the asset over) or `found` (the sweep found it on the host). Set once, never changed.
- `state`: `sending` → `processing` → `done`, `error`, plus `external` (a `found` copy) and `missing` (recorded, no longer found on the host).
- The handoff mechanics of ADR-0017 §3 move here unchanged: the copy row is written before the POST, its `id` is the handoff id, and `outcome_unknown`, the error reason and detail, `duration_sec`, the lease and `finished_at` are its columns. One row is one attempt, as today; a resend is a new row.
- The #4597 layout columns move here unchanged: `sent_folder_id` (→ `media_provider_folders`, the folder the POST went into), `applied_title` and `applied_folder_id` (what DS last wrote to the host). Only the handoff worker and the layout run write them.
- The sweep's observation is kept apart: `observed_folder_id` and `last_seen_at`, written only by the sweep (§7).

**`media_provider_folders`** — `learning_kinescope_folders` of #4597 under its registry name, with the same columns and rules: one row per DS content node that has a folder in the environment's project (`provider`, `provider_project_id`, `node_kind`, `node_id`, `parent_id`, `provider_folder_id`, `applied_name`, `state`, timestamps). The 024 layout run stays its only writer; the registry only gives it its long-term home, so a provider folder id lives in one place. Folders the sweep sees but DS did not create get no row; their id is visible on the copies (`observed_folder_id`).

**`media_usages`** — one row per domain field that currently uses an asset.

- `asset_id`, `entity_kind`, `entity_id`, `slot`, and `part_id` for a slot that holds several assets (the parts of an `interactive-series` step). They extend the existing enums of 012: `media_entity_kind` gains `event`, `event_recording`, `user` and `document_record`; `media_slot` gains `video`, `poster`, `program_pdf`, `avatar` and `document`. Cleanup and registry share one vocabulary.
- Unique on (`entity_kind`, `entity_id`, `slot`, `part_id`) `NULLS NOT DISTINCT`: a slot uses one asset at a time, single-asset slots included.
- Only current usages are rows. History is the domain row's own audit trail (010). A usage says «in use now»; the upload target on the asset says «uploaded for»; the two are never conflated.

The domain reference columns stay what they are (an object key, or provider + `embed_ref` for a video source); no read path changes. The registry is reached from a key through `(store, object_key)` and from a Kinescope source through `media_copies.provider_object_id`.

### 2. Usages are written in the transaction that changes the reference

A set, replace or clear of a domain media reference calls the registry module inside the same database transaction: it upserts the usage row to the new asset and deletes the usage row of the released asset. The `media_cleanup_jobs` obligation is inserted in that same transaction exactly where 012 and 024 insert it today (§9). Either the reference, the usage and any cleanup obligation all commit, or none does.

Two checks keep it honest:

- **Coverage guard (CI).** The registry module declares the map of every media reference: table, column or jsonb path, `entity_kind`, `slot`. A schema test fails when a column or step payload field that holds an object key or a provider source is not in the map — the pattern of the 010 audit coverage guard (EARS-8). Until every upload path is registered (§10), the map carries an explicit pending list that each path's change removes its entries from.
- **Reconciliation (read-only, scheduled; slice 3, §10).** A job recomputes the usages from the domain rows through the same map and compares them with `media_usages`. A difference is reported as an alert with counts and ids; the job never repairs. A difference is a defect in a write path, fixed there.

### 3. The 024 tables fold into the registry

`learning_video_masters` becomes `media_assets` rows, `learning_video_handoffs` becomes `media_copies` rows and `learning_kinescope_folders` becomes `media_provider_folders`. They are not kept beside the registry: they would be a second inventory of the same files and folders (A1).

- **Ids are preserved.** A master's `id` becomes its asset's `id`, so the admin's `uploadId` keeps working; a handoff's `id` becomes its copy's `id`, so the title search of ADR-0017 §3 still finds the videos titled with it; a folder row keeps its `id`, so `sent_folder_id` keeps pointing at it.
- **`step_id` / `part_id` become the upload target of every master** — in flight, failed, abandoned, current or superseded alike. In addition, the master whose Kinescope video is the step's or part's current source (`embed_ref`) gets a usage row.
- **The backfill creates no cleanup obligations.** It copies state; it releases nothing. Superseded masters stay stored, as they are today; whether unused masters are ever deleted is not decided here.
- **One path whether or not 0087 has reached production.** Migrations are never edited once merged, so the path is expand → backfill → switch → contract in every environment: (1) a migration adds the registry tables; (2) a data migration copies the 024 rows into them, keyed by the preserved ids; (3) in the same release the 024 module writes only through the registry module; (4) a later release re-runs the backfill and drops the three 024 tables. The re-run merges by state order — `uploading` < `stored` | `abandoned` for a master, `sending` < `processing` < `done` | `error` for a handoff — and a registry row never moves back: a 024 row that old code advanced during the rolling deploy carries its later state, its recorded video id and its applied layout columns over; a registry row the new code already advanced keeps its own. In an environment where 0087 or the folder-layout migration of #4591 never ran with data, step 2 copies nothing and the result is the same.
- Every Kinescope write the folded-in 024 code makes — the handoff worker's and the layout run's — is bound by the write invariant of §9.
- The audit treatment carries over: the asset row is audited as the master row was; the copy row is excluded as the handoff row was (§5); the folder row keeps the audit treatment #4597 gives it.

### 4. Checksum: SHA-256 of the stored bytes, computed by DS

- `sha256` is the SHA-256 of the bytes as stored — for an image, the normalized output the 012 pipeline writes, not the uploaded input.
- When the API writes the bytes itself (the 012 image path, the migration import), it computes the hash while writing. When the browser uploads straight to storage (the multipart video path of ADR-0017 §2), a verifier job streams the stored object once after `stored` and writes the hash (slice 3, §10); `sha256` is null until then and the gap is a visible state.
- Uses: an integrity check before a master is re-sent to a host or restored; detection of identical files. Import idempotency does not depend on it (§8).

### 5. Audit (feature 010)

- `media_assets` carries the audit trigger: uploads, imports and deletions are actor writes and are recorded.
- `media_usages` joins the capture allowlist: it is a projection of the domain reference, written in the transaction of an already-audited domain change and rebuildable from it (the `learning_node_status` argument).
- `media_copies` joins the capture allowlist: its rows are advanced by the handoff worker, the layout run and the sweep, with no principal behind each lease, status read or observation (the `learning_video_handoffs` rationale, which it inherits). The copy's identity (asset ↔ Kinescope video) is durable on the row and is never deleted.
- No registry column enters `AUDIT_PD_COLUMNS`: the registry holds no PD (§6).

### 6. Personal data

- The registry holds no PD beyond the uploader's IdP subject id (`created_by_sub`), which is not PD under the 010 ledger contract.
- A `person`-class asset (an avatar, a document scan) has no `original_name` — a file name is the most likely place for a person's name — and its `source_ref` is never a file name (§8).
- External copies keep no provider title, description or uploader of the host: an admin view reads them from the host when it shows the row. `applied_title` is DS's own title, written from DS content (#4597).
- **Erasure (ADR-0009).** Erasing a person releases every usage on their entities through the ordinary path (§2), so the cleanup obligation deletes the objects. When the object is gone, a `person`-class asset row is cleared to `deleted` with `object_key`, `sha256`, `storage_etag`, `source_ref` and the upload target set to null: the row keeps that a file existed, never what or whose. A `content`-class asset keeps its row in full after deletion.

### 7. The Kinescope inventory sweep

- A scheduled, **read-only** job lists the videos of a Kinescope project (`GET /v1/videos?project_id=` includes nested folders, live check 2026-12-08). A video with a `media_copies` row updates only that row's `observed_folder_id`, `last_seen_at` and duration. A video with no row is recorded as an `external` asset plus an `external` copy with its project, observed folder and video id. A recorded copy not found for two consecutive runs becomes `missing` and raises an alert.
- **The sweep never writes to Kinescope** (no delete, move, rename or description; the write invariant of §9) **and never writes the layout state**: `applied_title`, `applied_folder_id`, `sent_folder_id` and `media_provider_folders` belong to the handoff worker and the #4597 layout run. The layout run stays a DB-only comparison against its applied columns. A difference between `observed_folder_id` and `applied_folder_id` (someone moved a video by hand) is reported, not corrected by the sweep.
- **Only the DB that owns a project records `external` copies and raises `missing`.** A Kinescope project is shared by several DBs outside production, so «unknown to my DB» does not mean «unknown to DS» there:
  - **Production** sweeps its own project and the other projects of the workspace — for example «My project» with the hand-uploaded landing videos — except the projects configured as stage and dev. The production DB is the map of the workspace outside stage and dev.
  - **Stage**: only the main slot's DB owns the stage project and runs the full sweep; its `external` rows include the PR slots' test videos, which is the truth from the stage project's side. A PR slot runs only the own-row update (it never records `external` and never raises `missing`).
  - **Dev**: local stands share the dev project and none of them owns it; the sweep runs there only as the own-row update.
  - Matching by title prefix (treat a video titled like a handoff id as another DB's) was rejected: after the #4597 layout run a video carries a readable title, not the handoff id, and a hand upload's title is arbitrary.
- **No collision with the handoff reconciliation.** A video whose title is the id of one of this DB's copy rows is the handoff reconciliation's (ADR-0017 §3: adopt or delete duplicates), never recorded as `external`.
- **Linking an external asset to a master** is an explicit admin action: the editor uploads the master through DS and picks the `external` asset it belongs to (Kinescope exposes no content hash to match on). The existing copy then belongs to the new stored asset and no second copy is sent. Linking is allowed only for a copy in the environment's own project. A video in another project (for example «My project») is never linked: it reaches a step through a one-off import of its original into DS storage and a fresh send, which makes a new `sent` copy in the environment's own project.
- **A linked copy is left exactly as found.** It keeps `origin = found`, so the write invariant of §9 applies: the layout run never retitles, moves or describes it and never deletes it, and the step plays it from where it is. 024 EARS-55 and 024 design §10.6 (#4597) carry this: the layout run keeps the title and folder only of a video DS sent itself.

### 8. The migration-track import

The old-platform import (043 and the later content imports) writes through the registry module like any upload: an `import`-origin asset with its store, key, size, SHA-256 and upload target, and the usage in the transaction that fills the domain field. `source_system` names the old system (`bubble` or `directual`), and `source_ref` is that system's own file id where it has one, otherwise the SHA-256 of the source URL — never the file name in it. The unique (`source_system`, `source_ref`) makes a re-run idempotent: a file already imported is linked, not fetched again.

### 9. Deletion: `media_cleanup_jobs` and the limits on Kinescope

`media_cleanup_jobs` stays the deletion obligation for objects in DS storage, with its shape, lease protocol, terminal clearing and audit exclusion unchanged (012-design §5.1/§6). The registry creates no obligation of its own: obligations are created where 012 and 024 create them today. It adds to the job the released `asset_id`; «still referenced» becomes «the asset has a usage row», so the recheck reads one table instead of every reference column; on confirmed absence the worker sets the asset to `deleted` (§6 clearing for `person`).

On Kinescope, the registry is bound by three invariants, which every component that writes to Kinescope (the handoff worker, the 024 layout run, the sweep, any later spec) inherits:

- **The write invariant: only copies DS sent, only in the environment's own project.** Every Kinescope write on a video — rename or title, description, move, delete — applies only to a copy with `origin = sent` in the environment's own project. A copy with `origin = found` — in `external` state or linked to a master (§7) — is never written; releasing such an asset only drops its usage. Nothing in another project is ever written, also from production.
- **Never a folder.** A non-empty Kinescope folder is deleted together with the videos inside it (Context), so an emptiness check followed by a delete races a hand upload and can lose it irreversibly. The registry never deletes a Kinescope folder; a folder DS no longer uses is renamed once with « (не используется)» appended and kept (024 EARS-54).
- **The only Kinescope deletion in force** is the ADR-0017 §3 duplicate cleanup of a handoff. Releasing a usage does not delete the Kinescope copy in the first slices; when a later spec adds that, it is bound by the two rules above.

### 10. Delivery in slices

1. **Registry and lesson video** — answers the owner's request: the four tables, the registry module, the 024 fold-in (§3, master/handoff/folder backfill and switch), the Kinescope sweep (§7), the coverage guard with its pending list.
2. **The other upload paths and the import**, one Issue per path: 012 covers/photos/logos, 048 feed images, 024 download files and question images, 014 posters and programme PDFs, the provider sources of `event_recordings` and the stream config, 043 avatars, ADR-0016 document records — each backfills its existing references and removes its entries from the pending list.
3. **Assurance**: the SHA-256 verifier for directly uploaded files (§4) and the usage reconciliation (§2). The `sha256` column exists from slice 1 and is filled inline where the API writes the bytes.

The contract step of §3 (dropping the 024 tables) is the release after slice 1.

## Alternatives considered

- **A foreign key from every domain column to `media_assets` instead of a usage table.** Rejected: the parts of an `interactive-series` step live in the step's jsonb payload, where no foreign key reaches, and moving every reference column from a key to an asset id rewrites every read path for no gain the transactional usage row and the coverage guard do not already give.
- **The upload target as a usage kind (`pending` / `current`) instead of an asset attribute.** Rejected: a slot has many uploads but one current use; mixing them breaks the one-per-slot key and makes «in use» a filtered question. The target is fixed at upload, so it belongs to the asset.
- **Keep the 024 tables and add a registry beside them (or a view over them).** Rejected: two tables would record the same master, the same Kinescope video and the same folder, the parallel copy ADR-0013 A1 forbids, and every other medium would still need the registry.
- **Extend `media_cleanup_jobs` into the registry.** Rejected: it is a technical, audit-excluded table whose completed rows are deliberately cleared; an inventory has to be durable and audited.
- **Usages derived only by a periodic scan of the domain rows.** Rejected as the source of truth: between scans the registry would be wrong. The scan is kept as the read-only reconciliation (§2).
- **The sweep writes the observed folder into `applied_folder_id`.** Rejected: the layout run's applied columns record what DS wrote; a listing that overwrote them would make the layout run and the sweep fight over every hand move.
- **S3 ETag or MD5 as the checksum.** Rejected: a multipart ETag is not a hash of the content, and MD5 is collision-prone. The storage's own additional SHA-256 checksum for multipart uploads is a composite of parts, not the hash of the file, and its support on Timeweb is unverified; it can replace the verifier later without changing the column.
- **A hash computed in the browser.** Rejected as the record: the client is not trusted for the stored bytes. It may serve later as an early duplicate hint.
- **Store Kinescope titles of external videos.** Rejected: titles are free text that can name people; the admin view reads them live.
- **Every DB records unknown videos of its project as external.** Rejected: stage slots and dev stands share one project each, so each DB would list every other slot's videos and alert on them (§7).

## Consequences

### Positive

- One query answers which files exist, where their bytes are, which Kinescope video is which file, which folder it sits in, which field it was uploaded for and which page, step or profile uses it now.
- Unused files are visible as assets without usages instead of being guessed from storage listings.
- Hand-uploaded Kinescope videos are known to the production DB, and ADR-0017 requirement 3 becomes checkable: an `external` asset is exactly a file DS could lose by leaving the host.
- The migration import gets one idempotent target.

### Negative / costs

- Every upload path gains a registry call, and the 024 module changes its write path once more after #4581 and #4591.
- Backfilling the existing reference columns needs a HEAD per object (size, ETag) and, in slice 3, the verifier pass for hashes.
- The verifier reads every directly uploaded video once from storage.
- Two more technical tables join the audit capture allowlist, each with its stated rationale.

### Downstream

- **ADR-0017 §7 is rewritten inline** by the change that accepted this ADR: production also lists, read-only, the workspace projects other than the stage and dev projects (the sweep of §7 here); every write stays in the environment's own project.
- **024 EARS-55 carries the write invariant** (#4597): the layout run keeps the title and folder only of a video DS sent itself; a linked `found` copy is left as found (§7, §9; 024 design §10.6).
- A design spec (registry module API, enum extensions, the reference map, the backfill and contract migrations) and the Issues of §10.
- `packages/db/src/audit.ts` gains the two allowlist entries; the 024 handoff entry is removed with its table.

## Cross-references

- ADR-0002 §8 — object storage.
- ADR-0009 — PD lifecycle and erasure (§6 here).
- ADR-0013 A1 — one canonical core (§1, §3).
- ADR-0016 — document records (`person` class).
- ADR-0017 §2, §3, §5, §7 — masters, handoff, the shared stage project, per-environment projects.
- `specs/features/010-universal-edit-audit/` — the audit trigger and its allowlist.
- `specs/features/012-content-taxonomy/012-design.md` §5.1, §6 — the media contract and `media_cleanup_jobs`.
- `specs/features/024-learning-module-path/024-design.md` §10 — the lesson-video tables and the Kinescope folder layout this ADR folds in.
- `specs/features/043-old-platform-audience-migration/043-design.md` — the avatar import.
- `tools/staging/README.md` — one DB per stage slot.
