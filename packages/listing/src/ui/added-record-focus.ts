import { useLayoutEffect, useRef } from "react";

/**
 * Focus after «Показать ещё» (050 EARS-18): the link keeps it, and once the last
 * records are in and the link is gone, focus goes to the first added record.
 * Answers what the link calls on a press, with the number of records shown.
 */
export function useAddedRecordFocus({
  gone,
  busy,
  recordAt,
}: {
  gone: boolean;
  busy: boolean;
  recordAt: (index: number) => Element | null | undefined;
}): (shown: number) => void {
  const shownBefore = useRef<number | null>(null);
  useLayoutEffect(() => {
    const before = shownBefore.current;
    if (before === null || busy) return;
    shownBefore.current = null;
    const active = document.activeElement;
    if (!gone || (active !== null && active !== document.body)) return;
    const record = recordAt(before);
    const link = record?.matches("a[href], button")
      ? (record as HTMLElement)
      : record?.querySelector<HTMLElement>("a[href], button");
    link?.focus();
  });
  return (shown) => {
    shownBefore.current = shown;
  };
}
