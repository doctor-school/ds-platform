"use client";

import type { ReactNode } from "react";
import { Button } from "@ds/design-system/button";

import type { ListMessageCopy } from "../model/settings";
import { useListScope } from "./list-scope";
import { ListLink, useListNavigation } from "./navigation";
import { useRetryPressed } from "./retry-focus";

/** The dashed plate of a list with nothing to show (the experts canvas). */
function MessagePlate({
  title,
  description,
  action,
  role,
}: ListMessageCopy & { action: ReactNode; role?: "alert" }) {
  return (
    <div
      role={role}
      className="flex flex-col items-center border-2 border-dashed border-border p-8 text-center sm:p-12"
    >
      <p className="text-lg font-extrabold tracking-tight text-foreground wrap-anywhere">
        {title}
      </p>
      {description ? (
        <p className="mt-2.5 max-w-search text-sm leading-assurance text-muted-foreground">
          {description}
        </p>
      ) : null}
      <div className="mt-5">{action}</div>
    </div>
  );
}

/** No match (050 EARS-14): what was searched for, and the way to the whole list. */
export function ListNoMatch(copy: ListMessageCopy) {
  const { resetHref, reset } = useListScope();
  return (
    <MessagePlate
      {...copy}
      action={
        <Button asChild variant="outline">
          <ListLink href={resetHref} onFollow={reset}>
            Сбросить всё
          </ListLink>
        </Button>
      }
    />
  );
}

/**
 * A failed read (050 EARS-15): the cause and «Повторить», which reads the same
 * address again. A retry in flight is marked busy and ignores a second press;
 * the native `disabled` would dim the one control of the plate. A section that
 * reads on its own passes its `retry`, which then runs in place of the page's.
 */
export function ListFailed({
  retry: own,
  ...copy
}: ListMessageCopy & {
  retry?: { readonly retry: () => void; readonly pending: boolean };
}) {
  const page = useListNavigation();
  const pending = own?.pending ?? page.pending;
  const pressed = useRetryPressed();
  const retry =
    own?.retry ??
    (() => {
      pressed();
      page.refresh();
    });
  return (
    <MessagePlate
      {...copy}
      role="alert"
      action={
        <Button
          variant="outline"
          aria-busy={pending || undefined}
          aria-disabled={pending || undefined}
          onClick={pending ? undefined : retry}
        >
          Повторить
        </Button>
      }
    />
  );
}
