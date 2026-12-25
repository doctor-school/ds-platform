import { createHash } from "node:crypto";
import type pg from "pg";
import type { StoredFile } from "@ds/db";

/**
 * The id of the `files` row of `key`, for a fixture that links a picture with
 * raw SQL. One key gives one row, so a fixture with a fixed key can run again.
 * No object is stored; the row describes the bytes of the key itself.
 */
export async function mediaFile(
  db: Pick<pg.Pool | pg.PoolClient, "query">,
  kind: StoredFile["kind"],
  key: string,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO files (storage_key, kind, mime_type, size_bytes, checksum)
     VALUES ($1, $2, 'image/webp', $3, $4)
     ON CONFLICT (storage_key) DO UPDATE SET kind = excluded.kind RETURNING id`,
    [
      key,
      kind,
      Buffer.byteLength(key),
      createHash("sha256").update(key).digest("hex"),
    ],
  );
  return rows[0]!.id;
}

/** The object key of the file a row links to. */
export async function linkedKey(
  db: Pick<pg.Pool | pg.PoolClient, "query">,
  link:
    | "experts.photo_file_id"
    | "organisations.logo_file_id"
    | "projects.cover_file_id",
  id: string,
): Promise<string | null> {
  const [table, column] = link.split(".");
  const { rows } = await db.query<{ key: string | null }>(
    `SELECT f.storage_key AS key
       FROM ${table} o LEFT JOIN files f ON f.id = o.${column} WHERE o.id = $1`,
    [id],
  );
  return rows[0]!.key;
}

/** The object keys of every file the rows of a table link to. */
export async function linkedKeys(
  db: Pick<pg.Pool | pg.PoolClient, "query">,
  link:
    | "experts.photo_file_id"
    | "organisations.logo_file_id"
    | "projects.cover_file_id",
): Promise<string[]> {
  const [table, column] = link.split(".");
  const { rows } = await db.query<{ key: string }>(
    `SELECT f.storage_key AS key FROM ${table} o JOIN files f ON f.id = o.${column}`,
  );
  return rows.map((row) => row.key);
}
