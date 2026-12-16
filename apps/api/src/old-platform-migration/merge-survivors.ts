import type pg from "pg";

/**
 * The crosswalk keeps the row a record became; an active (not undone) merge
 * leads from it to the row that stands now, through any chain of merges.
 */
export async function mergeSurvivors(
  client: Pick<pg.ClientBase, "query">,
  entity: "person" | "expert",
): Promise<(id: string) => string> {
  const { rows } = await client.query<{ merged: string; survivor: string }>(
    `SELECT merged_id AS merged, survivor_id AS survivor
       FROM merge_log
      WHERE entity = $1 AND undone_at IS NULL`,
    [entity],
  );
  const survivorOf = new Map(rows.map((r) => [r.merged, r.survivor]));
  return (start) => {
    const seen = new Set<string>();
    let id = start;
    while (survivorOf.has(id) && !seen.has(id)) {
      seen.add(id);
      id = survivorOf.get(id)!;
    }
    return id;
  };
}
