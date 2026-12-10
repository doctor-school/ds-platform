/**
 * 030 EARS-5 — the «Порядок показа» editing state, kept pure so the screen holds
 * no ordering arithmetic of its own.
 *
 * The screen edits a LOCAL copy of the order the server answered and sends the
 * whole list back in one `PUT` under the order's `ETag`. Nothing here talks to
 * the server: a move never saves, and an unchanged order has nothing to send.
 */

export type ProjectOrderDirection = "up" | "down";

/**
 * The list with the item at `index` swapped with its neighbour. A move past
 * either end returns the SAME array: the first row has no «выше», the last row
 * has no «ниже», and the screen disables those controls rather than relying on
 * this guard.
 */
export function moveProjectOrderItem<T>(
  items: readonly T[],
  index: number,
  direction: ProjectOrderDirection,
): readonly T[] {
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || index >= items.length) return items;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  const moved = next[index] as T;
  next[index] = next[target] as T;
  next[target] = moved;
  return next;
}

/** Whether the local order differs from the one the server answered. */
export function isProjectOrderChanged(
  saved: readonly { id: string }[],
  current: readonly { id: string }[],
): boolean {
  if (saved.length !== current.length) return true;
  return saved.some((item, index) => item.id !== current[index]?.id);
}

/**
 * What a refused save means for the operator. A `412` (another operator saved,
 * or a project was created, retired or restored since the read) and a `400` on
 * `ids` (the set itself changed) both say the same thing: the list on screen is
 * no longer the list the server holds. Neither is retried — the operator
 * re-reads with «Обновить» and makes the moves again on the fresh list.
 */
export function projectOrderSaveRefusal(error: unknown): "stale" | "failed" {
  const refusal = error as
    | {
        statusCode?: number;
        errorCode?: string;
        fieldErrors?: { path: string }[];
      }
    | undefined;
  if (
    refusal?.errorCode === "PRECONDITION_FAILED" ||
    refusal?.errorCode === "PRECONDITION_REQUIRED" ||
    refusal?.statusCode === 412
  ) {
    return "stale";
  }
  if (
    refusal?.errorCode === "VALIDATION_FAILED" &&
    (refusal.fieldErrors ?? []).some((e) => e.path.split(".")[0] === "ids")
  ) {
    return "stale";
  }
  return "failed";
}
