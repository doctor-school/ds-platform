import { Injectable } from "@nestjs/common";
import { eq, getTableName, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { files } from "@ds/db";
import { isFileLinked } from "../../files/index.js";

// The ONE list of media slots: the `files` rows an entity links to (ADR-0016
// design §2.21, the project cover, the expert photo and the organisation logo
// among them), every other column whose value is an object-storage key the two
// media sweeps may be handed, and every json document that holds such keys
// inside. `MediaCleanupService` (a released key from a `media_cleanup_jobs` row)
// and `UploadReconcileService` (an upload locator on `idempotency_keys`) both ask
// `MediaCleanupService.claimUnreferenced`, and its reference check iterates THIS
// registry — so a slot is taught to both sweeps at once or to neither. A slot
// missing here is a live object a sweep deletes after its window.
//
// A module outside taxonomy that writes a slot through the same upload pipeline
// registers its column from its own module (`onModuleInit`), injecting the
// registry `TaxonomyModule` exports — it never edits this file. The schema
// coverage e2e (`test/taxonomy/media-slots.e2e-spec.ts`) reads the booted app's
// registry, so a `*_ref` media column in `packages/db/src/schema/` that nobody
// registered fails CI.

/** `table.column` — the identity a slot is registered and compared under. */
export function mediaSlotName(column: AnyPgColumn): string {
  return `${getTableName(column.table)}.${column.name}`;
}

/** Where a live object key may be held: a table and the condition «this row holds the key». */
export interface MediaSlotReference {
  table: PgTable;
  holds(objectKey: string): SQL;
}

@Injectable()
export class MediaSlotRegistry {
  private readonly slots = new Map<string, MediaSlotReference>();

  constructor() {
    // An object is in use through its `files` row only while an entity links to it.
    this.registerReference(mediaSlotName(files.storageKey), {
      table: files,
      holds: (objectKey) =>
        sql`${eq(files.storageKey, objectKey)} AND ${isFileLinked()}`,
    });
  }

  /** Register media-slot columns. Idempotent per `table.column`. */
  register(...columns: AnyPgColumn[]): void {
    for (const column of columns)
      this.slots.set(mediaSlotName(column), {
        table: column.table,
        holds: (objectKey) => eq(column, objectKey),
      });
  }

  /** Register keys held INSIDE a column (a json document) under a name of its own. Idempotent per name. */
  registerReference(name: string, reference: MediaSlotReference): void {
    this.slots.set(name, reference);
  }

  /** Every registered slot, in registration order. */
  references(): readonly MediaSlotReference[] {
    return [...this.slots.values()];
  }

  /** Registered slot names (`table.column`, or a reference's own), in registration order. */
  names(): readonly string[] {
    return [...this.slots.keys()];
  }
}
