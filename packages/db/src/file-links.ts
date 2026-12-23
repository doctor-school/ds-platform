import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { files } from "./schema/files.js";

/** The storage key behind a `*_file_id` link, as one more column of the linking row's query. */
export function storageKeyOf(link: AnyPgColumn): SQL<string | null> {
  return sql<
    string | null
  >`(SELECT ${files.storageKey} FROM ${files} WHERE ${files.id} = ${link})`;
}
