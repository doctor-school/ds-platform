"use client";

import type { ReactNode } from "react";
import type { RawQueryRecord } from "@ds/schemas";

import { listHref, listUrlKeys, nextCount } from "../model/list-url";
import { type ListCard, ListItems } from "./list-items";
import { useListNavigation } from "./navigation";

const KEYS = listUrlKeys([]);

/**
 * A section of another page that only pages its records (050 EARS-21): «Показать
 * ещё» with the length in the URL — no search, facets or count line. The page
 * reads the length with `readShownCount` (`@ds/listing/server`).
 */
export function PagedSection({
  path,
  raw,
  count,
  step,
  total,
  items,
  className,
  showMore = "Показать ещё",
  note,
}: {
  /** The page the section stands on. */
  path: string;
  raw: RawQueryRecord;
  /** The shown length the URL states. */
  count: number;
  step: number;
  total: number;
  items: readonly ListCard[];
  className: string;
  showMore?: string;
  note?: ReactNode;
}) {
  const { pending, go } = useListNavigation();
  const next = nextCount({ count, step, total });
  return (
    <ListItems
      items={items}
      className={className}
      note={note}
      busy={pending}
      onFollow={(href) => go(href)}
      more={
        next === null
          ? null
          : {
              href: listHref(path, { ...raw, count: String(next) }, KEYS),
              label: showMore,
            }
      }
    />
  );
}
