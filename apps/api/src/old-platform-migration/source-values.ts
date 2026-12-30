import { caseFold, whitespace } from "./cleansing/value-rules.js";
import { ImportRefusal } from "./import-run.js";
import type { RawCells } from "./raw-layer.js";

/** A source value as DS can hold it, or why it cannot. */
export type OldValue =
  | { readonly value: string }
  | { readonly value: null; readonly reason: "empty" | "too-long" | "not-url" };

export interface Dated {
  /** Null: the source has no readable date. */
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}

export const cell = (r: RawCells, column: string) => (r[column] ?? "").trim();

/** Case does not part two titles, and nothing else is folded (lead decision, 2026-12-29). */
export const titleKey = (title: string) =>
  caseFold(whitespace(title).result).result;

interface Bound {
  safeParse(value: string): { success: boolean };
}
export const within = (
  bound: Bound,
  value: string,
  reason: "too-long" | "not-url" = "too-long",
): OldValue =>
  value === ""
    ? { value: null, reason: "empty" }
    : bound.safeParse(value).success
      ? { value }
      : { value: null, reason };

/** Undefined: the source has a value that DS cannot hold. */
export const valueOf = (v: OldValue) =>
  v.value ?? (v.reason === "empty" ? null : undefined);

export const isTooLong = (v: OldValue) =>
  v.value === null && v.reason === "too-long";

export const TITLE_REFUSED = ["title-missing", "title-too-long"] as const;
export type TitleRefused = (typeof TITLE_REFUSED)[number];
export const titleRefused = (title: OldValue): TitleRefused | null =>
  title.value !== null
    ? null
    : title.reason === "empty"
      ? "title-missing"
      : "title-too-long";

/** Bubble writes «да» / «нет», Directual `true` / `false`. */
const FLAGS: ReadonlyMap<string, boolean> = new Map([
  ["", false],
  ["нет", false],
  ["false", false],
  ["да", true],
  ["true", true],
]);

/** A flag column of the rows of a table, empty for «no»; a value it does not know refuses the run. */
export function flagColumn(
  table: string,
  rows: readonly RawCells[],
  column: string,
): (r: RawCells) => boolean {
  const read = (r: RawCells) => FLAGS.get(cell(r, column).toLowerCase());
  const unknown = rows.filter((r) => read(r) === undefined).length;
  if (unknown > 0)
    throw new ImportRefusal(
      `${unknown} row(s) of ${table} have an unknown ${column} flag`,
    );
  return (r) => read(r)!;
}
export const archiveFlags = (table: string, rows: readonly RawCells[]) =>
  flagColumn(table, rows, "archive");

/** The ids of a list cell, each once, in the order of the source. */
export const idList = (text: string) => [
  ...new Set(text.split(/[\s,;|"'[\]]+/).filter((id) => id !== "")),
];

/** The creation instant inside an old id. */
export function idInstant(id: string): Date | null {
  const m = /^(\d{13})x/.exec(id);
  return m === null ? null : new Date(Number(m[1]));
}
