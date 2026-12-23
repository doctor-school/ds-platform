import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, notExists, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { DrizzleHandle, NewStoredFile } from "@ds/db";
import {
  eventRecordings,
  experts,
  files,
  organisations,
  projects,
  users,
} from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../storage/index.js";

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Every column that links to `files.id`; `test/files/files.e2e-spec.ts`
 * compares the list with the schema. A link missing here makes `release` fail
 * on the `RESTRICT` foreign key — it never loses a file that is in use.
 */
export const FILE_LINKS: readonly AnyPgColumn[] = [
  users.avatarFileId,
  experts.photoFileId,
  organisations.logoFileId,
  projects.coverFileId,
  eventRecordings.posterFileId,
];

/** The storage key behind a file link, as a column of a query that selects single columns. */
export function storageKeyOf(link: AnyPgColumn): SQL<string | null> {
  return sql<
    string | null
  >`(SELECT ${files.storageKey} FROM ${files} WHERE ${files.id} = ${link})`;
}

/** An object already in the store, as its row describes it. */
export interface StoredUpload {
  storageKey: string;
  kind: NewStoredFile["kind"];
  mimeType: string;
  sizeBytes: number;
  /** SHA-256 of the stored bytes, lowercase hex. */
  checksum: string;
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Record an uploaded object in the transaction that links it; returns the file id. */
  async store(tx: Tx, upload: StoredUpload): Promise<string> {
    const { storageKey, ...described } = upload;
    const [row] = await tx
      .insert(files)
      .values(upload)
      // Two runs of one request upload under one key. The later one must reach
      // the idempotency fence that refuses it, not a unique violation here.
      .onConflictDoUpdate({ target: files.storageKey, set: described })
      .returning({ id: files.id });
    if (!row) throw new Error(`no files row for ${storageKey}`);
    return row.id;
  }

  /**
   * Drop a file its entity no longer links to, in the same transaction, after
   * the link was moved. Returns the storage key whose object must now be
   * cleaned up, or `null` while another entity still links to the file.
   */
  async release(tx: Tx, fileId: string): Promise<string | null> {
    // Two entities releasing one shared file queue here. The delete below then
    // starts after the first commit and sees its link gone.
    await tx
      .select({ id: files.id })
      .from(files)
      .where(eq(files.id, fileId))
      .for("update");
    const [freed] = await tx
      .delete(files)
      .where(
        and(
          eq(files.id, fileId),
          ...FILE_LINKS.map((link) =>
            notExists(
              tx
                .select({ hit: sql`1` })
                .from(link.table)
                .where(eq(link, fileId)),
            ),
          ),
        ),
      )
      .returning({ storageKey: files.storageKey });
    return freed?.storageKey ?? null;
  }

  /** The signed URL of one linked file. Pass `tx` to read a file it has just stored. */
  async urlOf(fileId: string | null, tx?: Tx): Promise<string | null> {
    if (!fileId) return null;
    return (await this.urlsOf([fileId], tx)).get(fileId) ?? null;
  }

  /** The signed URLs of the linked files of one page of rows, in one query. */
  async urlsOf(
    fileIds: readonly (string | null)[],
    tx?: Tx,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(fileIds.filter((id) => id !== null))];
    if (ids.length === 0) return new Map();
    const rows = await (tx ?? this.db)
      .select({ id: files.id, storageKey: files.storageKey })
      .from(files)
      .where(inArray(files.id, ids));
    return new Map(
      await Promise.all(
        rows.map(
          async (row): Promise<[string, string]> => [
            row.id,
            await this.storage.urlFor(row.storageKey),
          ],
        ),
      ),
    );
  }
}
