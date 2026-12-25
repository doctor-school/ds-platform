import type pg from "pg";

import type { FileKind } from "./file-columns.js";

/** `migration_crosswalk.source_entity` of an address; its `target_table` is `files`. */
export const FILE_ENTITY = "files";

/**
 * The one form an address is compared and kept in: no spaces around it and
 * `https:`. Raw cells start with `//`, the manifest with `https:`. Nothing else
 * is changed and the host says nothing: some files are on the site's own.
 */
export const normalizeAddress = (address: string): string =>
  address.trim().replace(/^(?:https?:)?\/\//i, "https://");

/**
 * Every address of a raw cell, normalized, each once, in the order of the cell.
 * A cell is one address or a list; an address can hold a space, never a comma.
 */
export function addressesIn(cell: string): string[] {
  const found = cell
    .split(/[,;|"'[\]\r\n]+|\s+(?=(?:https?:)?\/\/)/i)
    .map((part) => part.trim())
    .filter((part) => /^(?:https?:)?\/\/[^/\s]/i.test(part))
    .map(normalizeAddress);
  return [...new Set(found)];
}

/** What the import made of an address. */
export interface OldFile {
  readonly fileId: string;
  /** `null`: the `files` row is gone, an editor replaced or removed the picture. */
  readonly held: {
    readonly kind: FileKind;
    readonly storageKey: string;
    /** Only a `CANONICAL_IMAGE_MIME` file is a picture every browser shows. */
    readonly mimeType: string;
  } | null;
}

/**
 * The lookup of a later import (#4612): normalized address → the file it
 * became. Take the addresses of a raw cell with `addressesIn`.
 */
export async function readOldFiles(
  client: Pick<pg.ClientBase, "query">,
): Promise<Map<string, OldFile>> {
  const { rows } = await client.query<{
    address: string;
    fileId: string;
    kind: FileKind | null;
    storageKey: string | null;
    mimeType: string | null;
  }>(
    `SELECT c.source_id AS address, c.target_id AS "fileId",
            f.kind, f.storage_key AS "storageKey", f.mime_type AS "mimeType"
       FROM migration_crosswalk c LEFT JOIN files f ON f.id = c.target_id
      WHERE c.source_entity = $1 AND c.target_table = 'files'`,
    [FILE_ENTITY],
  );
  return new Map(
    rows.map(({ address, fileId, kind, storageKey, mimeType }) => [
      address,
      {
        fileId,
        held:
          kind === null || storageKey === null || mimeType === null
            ? null
            : { kind, storageKey, mimeType },
      },
    ]),
  );
}
