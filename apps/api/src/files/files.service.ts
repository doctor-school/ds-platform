import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  not,
  type SQL,
  sql,
} from "drizzle-orm";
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
export type FilesTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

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

/** The condition «some entity links to this file», for a query over `files`. */
export function isFileLinked(): SQL {
  return sql`(${sql.join(
    FILE_LINKS.map(
      (link) =>
        sql`EXISTS (SELECT 1 FROM ${link.table} WHERE ${link} = ${files.id})`,
    ),
    sql` OR `,
  )})`;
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
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Record an uploaded object in the transaction that links it; returns the file id. */
  async store(tx: FilesTx, upload: StoredUpload): Promise<string> {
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
   * Drop the file an entity linked to before a write of its link, in the same
   * transaction and after that write. Returns the storage key whose object must
   * now be cleaned up, or `null`: the link did not move, or another entity still
   * links to the file.
   */
  async release(
    tx: FilesTx,
    fileId: string | null,
    current: string | null,
  ): Promise<string | null> {
    if (!fileId || fileId === current) return null;
    // Two entities releasing one shared file queue here. The delete below then
    // starts after the first commit and sees its link gone.
    await tx
      .select({ id: files.id })
      .from(files)
      .where(eq(files.id, fileId))
      .for("update");
    const [freed] = await tx
      .delete(files) // retained-data-ok: the row describes an object the cleanup job deletes (ADR-0016 design §2.21); the owner row is retained and its link change is a feature-010 ledger row
      .where(and(eq(files.id, fileId), not(isFileLinked())))
      .returning({ storageKey: files.storageKey });
    return freed?.storageKey ?? null;
  }

  /** The signed URL of one linked file. Pass `tx` to read a file it has just stored. */
  async urlOf(fileId: string | null, tx?: FilesTx): Promise<string | null> {
    return (await this.urlsOf([fileId], tx)).get(fileId) ?? null;
  }

  /** The signed URLs of the linked files of one page of rows, in one query; look a link up as it is. */
  async urlsOf(
    fileIds: readonly (string | null)[],
    tx?: FilesTx,
  ): Promise<Map<string | null, string>> {
    const ids = [...new Set(fileIds.filter((id) => id !== null))];
    if (ids.length === 0) return new Map();
    const rows = await (tx ?? this.db)
      .select({ id: files.id, storageKey: files.storageKey })
      .from(files)
      .where(inArray(files.id, ids));
    return new Map(
      await Promise.all(
        rows.map(async (row): Promise<[string | null, string]> => [
          row.id,
          await this.storage.urlFor(row.storageKey),
        ]),
      ),
    );
  }

  /**
   * Fill size and checksum of the rows made from an old key: a migration cannot
   * read the object. Temporary, removed with those keys (#4606). Each row is tried
   * once per run, in pages by id, so a row that never succeeds holds up no other.
   */
  async describeFiles(pageSize = 50): Promise<void> {
    let after: string | undefined;
    for (;;) {
      const page = await this.db
        .select({ id: files.id, storageKey: files.storageKey })
        .from(files)
        .where(
          and(isNull(files.checksum), after ? gt(files.id, after) : undefined),
        )
        .orderBy(asc(files.id))
        .limit(pageSize);
      for (const row of page) await this.describeFile(row);
      if (page.length < pageSize) return;
      after = page.at(-1)!.id;
    }
  }

  /** The log names the row only: an error of the store may quote the key. */
  private async describeFile(row: {
    id: string;
    storageKey: string;
  }): Promise<void> {
    try {
      const body = await this.storage.getBytes(row.storageKey);
      if (!body?.length) {
        this.logger.warn(`file ${row.id}: its object is missing or empty`);
        return;
      }
      await this.db
        .update(files)
        .set({
          sizeBytes: body.length,
          checksum: createHash("sha256").update(body).digest("hex"),
        })
        .where(and(eq(files.id, row.id), isNull(files.checksum)));
    } catch (err) {
      this.logger.warn(
        `file ${row.id}: not described (${err instanceof Error ? err.name : "unknown error"})`,
      );
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async describeSweep(): Promise<void> {
    try {
      await this.describeFiles();
    } catch (err) {
      this.logger.error(
        "describing the stored files failed",
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
