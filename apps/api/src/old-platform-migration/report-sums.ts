import { ImportRefusal } from "./import-run.js";

/** Numbers, and lists that count by their length. */
export type Counts = Readonly<Record<string, number | readonly unknown[]>>;

export const sumOf = (counts: Counts) =>
  Object.values(counts).reduce<number>(
    (total, n) => total + (typeof n === "number" ? n : n.length),
    0,
  );

/** Refuses when a sum of the report does not close, so a writing run is rolled back. */
export function assertSums(
  sums: Readonly<Record<string, readonly [read: number, counts: Counts]>>,
): void {
  const open = Object.entries(sums)
    .filter(([, [read, counts]]) => sumOf(counts) !== read)
    .map(([name]) => name);
  if (open.length > 0)
    throw new ImportRefusal(`the counts do not add up: ${open.join(", ")}`);
}
