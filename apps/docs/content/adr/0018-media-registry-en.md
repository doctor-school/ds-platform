---
title: "ADR-0018 — Media registry: one DB inventory of every media file, its storage location, its external copies and its usages [EN]"
description: "Every media file DS knows about gets one row in the platform DB: where its bytes are stored, their size and SHA-256, where it came from and who uploaded it. Its copies on external hosts (Kinescope) and the domain fields that use it are rows of their own, written in the same transaction as the domain change. The 024 lesson-video tables fold into the registry; a read-only Kinescope sweep records hand-uploaded videos as external; the migration track imports into the same registry."
lang: en
---

> **EN (this)** · **RU:** [`0018-media-registry-ru.md`](./0018-media-registry-ru.md)

# ADR-0018 — Media registry: one DB inventory of every media file, its storage location, its external copies and its usages

**Date:** 2026-12-08
**Status:** Proposed
**Related to:** [#4592](https://github.com/doctor-school/ds-platform/issues/4592) (the owner's request, 2026-12-08); the lesson-video tables of [#4574](https://github.com/doctor-school/ds-platform/issues/4574) (PR #4581, migration 0087); the Kinescope folder taxonomy, [#4591](https://github.com/doctor-school/ds-platform/issues/4591)
**Inherits:** ADR-0002 §8 (object storage), ADR-0009 (PD lifecycle and erasure), ADR-0013 A1 (one canonical shared core), ADR-0016 (core domain model; document records), ADR-0017 (Kinescope serves, DS storage keeps the masters); feature specs 010 (edit audit), 012 (media contract, `media_cleanup_jobs`), 024 (lesson video), 043 (old-platform import)

---

## Context

The owner (chat, 2026-12-08): «важно вести реестр медиафайлов в нашей базе, чтобы мы всегда могли знать идентификаторов файлов и как они сопоставляются с нашим хранилищем и т. д.» — the DB must always say which files exist, what their ids are and how they map onto storage.

What the platform holds today:

- **Lesson video (024, PR #4581, migration 0087).** `learning_video_masters` records each master: object key, original file name, content type, declared and actual size, storage ETag, state, the step or series part it belongs to, the uploader's subject id and timestamps. `learning_video_handoffs` records each handoff to Kinescope: the Kinescope video id, state, duration, errors and the worker lease. Together they answer «this lesson's video = this object = this Kinescope video», but the Kinescope project is implicit (one per environment, from configuration) and there is no folder.
- **Every other medium is a bare reference column on its domain row:** `cover_ref` (projects, materials), `photo_ref` (experts), `logo_ref` (partners), `image_ref` (feed entries), `media_ref` (download steps and image-choice questions), `poster_ref` (event recordings), `program_pdf_ref` (events), and the coming `users.avatar_key` (043) and document records (ADR-0016). No table lists the files, their size, a checksum, their origin or who uses them.
- **`media_cleanup_jobs`** (012-design §5.1) holds deletion obligations for released references. It is a technical table, an explicit audit exclusion, and its completed rows are cleared of keys — it is not an inventory.
- **Hand uploads in Kinescope** (for example the 13 landing videos in the workspace project «My project») are unknown to the DB. ADR-0017 requirement 3 — the platform can leave the host without losing a file — does not hold for them.
- **The migration track** will move the old platform's media (avatars first, 043 EARS-12; content media later) into DS storage.

Kinescope has one project per environment (production, stage, dev), created 2026-12-08; folders nest inside a project (#4591).

## Decision

### 1. One registry, three tables

The registry is one canonical core (ADR-0013 A1): the tables below in `packages/db` and one API module that is the only writer of them. Every upload path, the Kinescope integration, the inventory sweep and the migration import go through that module.

**`media_assets`** — one row per file: one set of bytes DS stores or knows of.

- `id` (uuid), `origin`: `upload` (staff or user upload through DS), `import` (a migration run), `external` (found on an external host, no bytes in DS storage).
- `class`: `content` (editorial and partner media) or `person` (a person's own media: an avatar, a document scan of ADR-0016). The class decides the PD rules of §6.
- Storage location: `store` — a logical store from a closed list (the private uploads bucket, the public media bucket), resolved to the environment's bucket by configuration, never a URL or an endpoint — and `object_key`, unique per store. Both are null for an `external` asset.
- `content_type`, `size_bytes`, `sha256` (§4), `storage_etag` (the storage's identity of the stored object; not a content hash), `original_name` (`content` class only).
- `state`: `uploading` → `stored` → `deleted`, or `uploading` → `abandoned`; an `external` asset is `external` until it gets a master (§7). The storage-side multipart upload id lives on the row while `uploading` and is cleared after.
- `source_system` + `source_ref` for an imported file (§8), unique together.
- `created_by_sub` (the uploader's IdP subject id, null for a system writer), `created_at`, `stored_at`, `deleted_at`.

**`media_copies`** — one row per copy of an asset on an external host.

- `asset_id`, `provider` (`kinescope`; the 006 enum value of ADR-0017 §1), `provider_project_id`, `provider_folder_id` (#4591, nullable), `provider_object_id` (the Kinescope video id, unique per provider; null until learnt).
- `state`: `sending` → `processing` → `done`, `error`, plus `external` (found by the sweep, not sent by DS) and `missing` (recorded, no longer found on the host).
- The handoff mechanics of ADR-0017 §3 move here unchanged: the copy row is written before the POST, its `id` is the handoff id sent as `X-Video-Title`, and `outcome_unknown`, the error reason and detail, `duration_sec`, the lease and `finished_at` are its columns. One row is one attempt, as today; a resend is a new row.
- `last_seen_at` — the last sweep that saw the object on the host.

**`media_usages`** — one row per domain field that currently uses an asset.

- `asset_id`, `entity_kind`, `entity_id`, `slot`, and `part_id` for a slot that holds several assets (the parts of an `interactive-series` step). `entity_kind` and `slot` extend the existing `media_entity_kind` / `media_slot` enums of 012 (adding `video`, `poster`, `program_pdf`, `avatar`, `document`), so cleanup and registry share one vocabulary.
- Unique on (`entity_kind`, `entity_id`, `slot`, `part_id`): a slot uses one asset at a time.
- Only current usages are rows. History is the domain row's own audit trail (010).

The domain reference columns stay what they are (an object key, or provider + `embed_ref` for a video source); no read path changes. The registry is reached from a key through `(store, object_key)` and from a Kinescope source through `media_copies.provider_object_id`.

### 2. Usages are written in the transaction that changes the reference

A set, replace or clear of a domain media reference calls the registry module inside the same database transaction: it upserts the usage row to the new asset, and for the released asset it deletes the usage row and inserts the `media_cleanup_jobs` obligation (012-design §5.1), exactly where that insert happens today. Either the reference, the usage and the cleanup obligation all commit, or none does. A storage failure cannot leave a usage pointing at nothing, and a committed reference cannot lack its usage.

Two checks keep it honest:

- **Coverage guard (CI).** The registry module declares the map of every media reference: table, column or jsonb path, `entity_kind`, `slot`. A schema test fails when a column or step payload field that holds an object key or a Kinescope source is not in the map — the pattern of the 010 audit coverage guard (EARS-8).
- **Reconciliation (read-only, scheduled).** A job recomputes the usages from the domain rows through the same map and compares them with `media_usages`. A difference is reported as an alert with counts and ids; the job never repairs. A difference is a defect in a write path, fixed there.

### 3. The 024 lesson-video tables fold into the registry

`learning_video_masters` becomes `media_assets` rows and `learning_video_handoffs` becomes `media_copies` rows. They are not kept beside the registry: they would be a second inventory of the same files (A1).

- **Ids are preserved.** A master's `id` becomes its asset's `id`, so the admin's `uploadId` keeps working; a handoff's `id` becomes its copy's `id`, so the title search of ADR-0017 §3 still finds the videos titled with it.
- **`step_id` / `part_id` become a usage**, but only for the master whose Kinescope video is the step's current source (`embed_ref`). Older masters of the same step become assets with no usage — visible as such, and released through the cleanup obligation like any other unused file.
- **One path whether or not 0087 has reached production.** Migrations are never edited once merged, so the path is expand → backfill → switch → contract in every environment: (1) a migration adds the registry tables; (2) a data migration copies the 024 rows into them, idempotent on the preserved ids; (3) in the same release the 024 module writes only through the registry module; (4) a later release re-runs the backfill (catching rows written by the old code during the rolling deploy) and drops the two 024 tables. In an environment where 0087 never ran with data, step 2 copies nothing and the result is the same.
- The audit treatment carries over: the asset row is audited as the master row was; the copy row is excluded as the handoff row was (§5).

### 4. Checksum: SHA-256 of the stored bytes, computed by DS

- `sha256` is the SHA-256 of the bytes as stored — for an image, the normalized output the 012 pipeline writes, not the uploaded input.
- When the API writes the bytes itself (the 012 image path, the migration import), it computes the hash while writing. When the browser uploads straight to storage (the multipart video path of ADR-0017 §2), a verifier job streams the stored object once after `stored` and writes the hash; `sha256` is null until then and the gap is a visible state.
- Uses: an integrity check before a master is re-sent to a host or restored; detection of identical files; idempotent re-import (§8).

### 5. Audit (feature 010)

- `media_assets` carries the audit trigger: uploads, imports and deletions are actor writes and are recorded.
- `media_usages` joins the capture allowlist: it is a projection of the domain reference, written in the transaction of an already-audited domain change and rebuildable from it (the `learning_node_status` argument).
- `media_copies` joins the capture allowlist: its rows are advanced by the handoff worker and the sweep, with no principal behind each lease and status read (the `learning_video_handoffs` rationale, which it inherits). The copy's identity (asset ↔ Kinescope video) is durable on the row and is never deleted.
- No registry column enters `AUDIT_PD_COLUMNS`: the registry holds no PD (§6).

### 6. Personal data

- The registry holds no PD beyond the uploader's IdP subject id (`created_by_sub`), which is not PD under the 010 ledger contract.
- A `person`-class asset (an avatar, a document scan) has no `original_name` — a file name is the most likely place for a person's name — and its `source_ref` is never a file name (§8).
- External copies keep no provider title, description or uploader of the host: an admin view reads them from the host when it shows the row.
- **Erasure (ADR-0009).** Erasing a person releases every usage on their entities through the ordinary path (§2), so the cleanup obligation deletes the objects. When the object is gone, a `person`-class asset row is cleared to `deleted` with `object_key`, `sha256`, `storage_etag` and `source_ref` set to null: the row keeps that a file existed, never what or whose. A `content`-class asset keeps its row in full after deletion.

### 7. The Kinescope inventory sweep

- A scheduled, **read-only** job lists the videos of the environment's own Kinescope project and of its folders. A video with a `media_copies` row updates that row's `last_seen_at`, folder and duration. A video with no row is recorded as an `external` asset plus an `external` copy with its project, folder and video id. A recorded copy not found for two consecutive runs becomes `missing` and raises an alert.
- **Production also lists the other projects of the workspace** — for example «My project» with the hand-uploaded landing videos — except the projects configured as another environment's (stage, dev), which belong to those environments' DBs. The production DB is then a complete map of the workspace outside stage and dev; each non-production DB maps its own project.
- **The sweep never writes to Kinescope**: no delete, move or rename. Deletion of a copy happens only through a released usage and its cleanup obligation.
- **No collision with the handoff reconciliation.** A video whose title is the id of a copy row is the handoff reconciliation's (ADR-0017 §3: adopt or delete duplicates), never recorded as `external`.
- An `external` asset becomes a full asset when its master is uploaded through DS: the upload links the existing copy to the new stored asset instead of creating a second copy.

### 8. The migration-track import

The old-platform import (043 and the later content imports) writes through the registry module like any upload: an `import`-origin asset with its store, key, size and SHA-256, and the usage in the transaction that fills the domain field. `source_system` names the old system (`bubble` or `directual`), and `source_ref` is that system's own file id where it has one, otherwise the SHA-256 of the source URL — never the file name in it. The unique (`source_system`, `source_ref`) makes a re-run idempotent: a file already imported is linked, not fetched again.

### 9. Relation to `media_cleanup_jobs`

`media_cleanup_jobs` stays the deletion obligation, with its shape, lease protocol, terminal clearing and audit exclusion unchanged (012-design §5.1/§6). The registry adds to it: the job carries the released `asset_id`; «still referenced» becomes «the asset has a usage row», so the recheck reads one table instead of every reference column; on confirmed absence the worker sets the asset to `deleted` (§6 clearing for `person`). A released asset that has Kinescope copies gets their deletion as part of the same obligation, with the target kind and its idempotency fixed in the implementing spec.

## Alternatives considered

- **A foreign key from every domain column to `media_assets` instead of a usage table.** Rejected: the parts of an `interactive-series` step live in the step's jsonb payload, where no foreign key reaches, and moving every reference column from a key to an asset id rewrites every read path for no gain the transactional usage row and the coverage guard do not already give.
- **Keep the 024 tables and add a registry beside them (or a view over them).** Rejected: two tables would record the same master and the same Kinescope video, the parallel copy ADR-0013 A1 forbids, and every other medium would still need the registry.
- **Extend `media_cleanup_jobs` into the registry.** Rejected: it is a technical, audit-excluded table whose completed rows are deliberately cleared; an inventory has to be durable and audited.
- **Usages derived only by a periodic scan of the domain rows.** Rejected as the source of truth: between scans the registry would be wrong. The scan is kept as the read-only reconciliation (§2).
- **S3 ETag or MD5 as the checksum.** Rejected: a multipart ETag is not a hash of the content, and MD5 is collision-prone. The storage's own additional SHA-256 checksum for multipart uploads is a composite of parts, not the hash of the file, and its support on Timeweb is unverified; it can replace the verifier later without changing the column.
- **A hash computed in the browser.** Rejected as the record: the client is not trusted for the stored bytes. It may serve later as an early duplicate hint.
- **Store Kinescope titles of external videos.** Rejected: titles are free text that can name people; the admin view reads them live.
- **One sweep per environment over the whole workspace.** Rejected: stage and dev test videos would enter the production inventory, and ADR-0017 §7 keeps each environment's writes in its own project.

## Consequences

### Positive

- One query answers which files exist, where their bytes are, which Kinescope video is which file, and which page, step or profile uses them.
- Unused files are visible as assets without usages instead of being guessed from storage listings.
- Hand-uploaded Kinescope videos are known to the DB, and ADR-0017 requirement 3 becomes checkable: an `external` asset is exactly a file DS could lose by leaving the host.
- The migration import gets one idempotent target.

### Negative / costs

- Every upload path gains a registry call, and the 024 module changes its write path once more after #4581.
- Backfilling the existing reference columns needs a HEAD per object (size, ETag) and the verifier pass for hashes.
- The verifier reads every directly uploaded video once from storage.
- Two more technical tables join the audit capture allowlist, each with its stated rationale.

### Downstream

- **On acceptance, ADR-0017 §7 is rewritten inline**: production lists, read-only, the workspace projects other than the stage and dev projects; every write stays in the environment's own project.
- A design spec (registry module API, enum extensions, the reference map, the backfill and contract migrations) and Issues per upload path: 012 covers/photos/logos, 048 feed images, 024 download files, question images and video, 014 posters and programme PDFs, 043 avatars, ADR-0016 document records, the sweep, the reconciliation.
- `packages/db/src/audit.ts` gains the two allowlist entries; the 024 handoff entry is removed with its table.

## Cross-references

- ADR-0002 §8 — object storage.
- ADR-0009 — PD lifecycle and erasure (§6 here).
- ADR-0013 A1 — one canonical core (§1, §3).
- ADR-0016 — document records (`person` class).
- ADR-0017 §2, §3, §7 — masters, handoff, per-environment projects.
- `specs/features/010-universal-edit-audit/` — the audit trigger and its allowlist.
- `specs/features/012-content-taxonomy/012-design.md` §5.1, §6 — the media contract and `media_cleanup_jobs`.
- `specs/features/024-learning-module-path/024-design.md` §10 — the lesson-video tables this ADR folds in.
- `specs/features/043-old-platform-audience-migration/043-design.md` — the avatar import.
