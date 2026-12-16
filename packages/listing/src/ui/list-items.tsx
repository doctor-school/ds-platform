"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Button } from "@ds/design-system/button";

import { ListLink } from "./navigation";

/** One record of a list, drawn. */
export interface ListCard {
  readonly key: string;
  readonly card: ReactNode;
}

/**
 * The records of a list and «Показать ещё» under them (050 EARS-12, EARS-18).
 * The link keeps focus after a step; once the last records are in and it is
 * gone, focus goes to the first added card's link.
 */
export function ListItems({
  items,
  className,
  more,
  note,
  busy,
  onFollow,
}: {
  items: readonly ListCard[];
  className: string;
  more: { readonly href: string; readonly label: string } | null;
  /** A line beside the button («Показаны 5 из 12»). */
  note?: ReactNode;
  busy: boolean;
  onFollow: (href: string) => void;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const shownBefore = useRef<number | null>(null);

  useLayoutEffect(() => {
    const before = shownBefore.current;
    if (before === null || busy) return;
    shownBefore.current = null;
    const active = document.activeElement;
    if (more !== null || (active !== null && active !== document.body)) return;
    listRef.current?.children[before]
      ?.querySelector<HTMLElement>("a[href], button")
      ?.focus();
  });

  return (
    <div aria-busy={busy} data-testid="list-region">
      <ul ref={listRef} role="list" className={className}>
        {items.map(({ key, card }) => (
          <li key={key} className="grid min-w-0">
            {card}
          </li>
        ))}
      </ul>
      {more === null && !note ? null : (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-4 sm:mt-8">
          {more === null ? null : (
            <Button asChild variant="outline">
              <ListLink
                href={more.href}
                data-testid="list-show-more"
                onFollow={() => {
                  shownBefore.current = items.length;
                  onFollow(more.href);
                }}
              >
                {more.label}
              </ListLink>
            </Button>
          )}
          {note ? (
            <span className="text-sm font-semibold text-muted-foreground">
              {note}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
