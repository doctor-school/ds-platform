"use client";

import { Button } from "@ds/design-system/button";

import { ListLink, useListNavigation } from "./navigation";
import { useAddedRecordFocus } from "./added-record-focus";

/**
 * «Показать ещё» of a list whose length is a horizon of dates (050 EARS-12,
 * EARS-23): the read names the next extent and says when nothing lies beyond;
 * there is no stop at 1000. The page keeps it mounted under its records with
 * `more: null`, so that focus can go to the first added record (EARS-18).
 */
export function HorizonMore({
  more,
  shown,
  recordAt,
  testId,
}: {
  more: { readonly href: string; readonly label: string } | null;
  /** How many records are on the screen. */
  shown: number;
  /** The record that stands at `index`, in the order of the screen. */
  recordAt: (index: number) => Element | null | undefined;
  testId: string;
}) {
  const { pending, go } = useListNavigation();
  const stepped = useAddedRecordFocus({
    gone: more === null,
    busy: pending,
    recordAt,
  });
  if (more === null) return null;
  return (
    <Button asChild className="mt-8" size="lg" variant="outline">
      <ListLink
        href={more.href}
        data-testid={testId}
        onFollow={() => {
          // The next extent of a reading still on its way is not known, and this
          // one would bring the old reading back.
          if (pending) return;
          stepped(shown);
          go(more.href);
        }}
      >
        {more.label}
      </ListLink>
    </Button>
  );
}
