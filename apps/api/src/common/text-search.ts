import { and, type SQL, type SQLWrapper, sql } from "drizzle-orm";

/** How many words of a search take part: a pasted title works, a flood of words does not. */
const MAX_WORDS = 20;

/** Escape the LIKE wildcards, so `100%` is searched as typed. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 050 EARS-5 — the one text search of the public lists: every typed word occurs
 * somewhere in the joined `columns`, in any order, with letter case, extra
 * spaces and «ё»/«е» making no difference. `undefined` when there is nothing to
 * search for, which drizzle's `and(...)` skips.
 */
export function textSearchCondition(
  columns: readonly SQLWrapper[],
  q: string | undefined,
): SQL | undefined {
  const words = (q ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .split(/\s+/)
    .filter((word) => word !== "")
    .slice(0, MAX_WORDS);
  if (words.length === 0) return undefined;
  const text = sql`replace(lower(concat_ws(' ', ${sql.join([...columns], sql`, `)})), 'ё', 'е')`;
  return and(
    ...words.map(
      (word) => sql`${text} LIKE ${`%${escapeLike(word)}%`} ESCAPE '\\'`,
    ),
  );
}
