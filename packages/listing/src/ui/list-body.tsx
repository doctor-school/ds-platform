"use client";

import type { ReactNode } from "react";

import { type ListCard, ListItems } from "./list-items";
import { useListScope } from "./list-scope";

/**
 * What stands under the bar: the records, or the no-match message. The live
 * region is mounted before the message, so a screen reader hears it (050
 * EARS-18).
 */
export function ListBody({
  noMatch,
  more,
  ...list
}: {
  items: readonly ListCard[];
  className: string;
  /** The label of «Показать ещё»; `null` when the answer is the whole list. */
  more: string | null;
  noMatch: ReactNode;
}) {
  const { pending, moreHref, showMore } = useListScope();
  return (
    <>
      <div role="status" aria-busy={noMatch ? pending : undefined}>
        {noMatch}
      </div>
      {noMatch ? null : (
        <ListItems
          {...list}
          more={more === null ? null : { href: moreHref, label: more }}
          busy={pending}
          onFollow={showMore}
        />
      )}
    </>
  );
}
