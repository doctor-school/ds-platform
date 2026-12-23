import {
  type ListQueryEntry,
  type RawQueryRecord,
  createPublicListContract,
  encodeQueryString,
} from "@ds/schemas";
import { z } from "zod";

import type { ListSettings } from "./model/settings";
import type { ListAnswer, ListRead } from "./ui/public-list";

/** The part of a list contract (`createPublicListContract`) a page read needs. */
interface ListContract<State, Item> {
  readonly first: number;
  readonly url: { read(raw: RawQueryRecord): State };
  readEntries(state: State): ListQueryEntry[];
  readonly answerSchema: z.ZodType<ListAnswer<Item>>;
}

/**
 * The one server read behind a list page (050 D3): the page's query understood
 * value by value, and the whole visible extent in one request. A refused, an
 * unreachable and an unreadable answer are the same failed read — never an
 * empty list (EARS-15). A list without a search ignores `q` of the link: it
 * would narrow the records with no field or chip to show it.
 */
export async function readPublicList<State, Item>(
  contract: ListContract<State, Item>,
  settings: Pick<ListSettings<Item>, "search">,
  raw: RawQueryRecord,
  /** The absolute address of the list read. */
  url: string,
  init: RequestInit = { cache: "no-store" },
): Promise<{
  raw: RawQueryRecord;
  state: State;
  first: number;
  read: ListRead<Item>;
}> {
  const state = contract.url.read(
    settings.search ? raw : { ...raw, q: undefined },
  );
  const page = { raw, state, first: contract.first };
  try {
    const response = await fetch(
      `${url}?${encodeQueryString(contract.readEntries(state))}`,
      init,
    );
    if (!response.ok) return { ...page, read: { ok: false } };
    const value = contract.answerSchema.parse(await response.json());
    return { ...page, read: { ok: true, value } };
  } catch {
    return { ...page, read: { ok: false } };
  }
}

/** The page without its list keys as the canonical address (050 EARS-11). */
export function listMetadata({ path }: { readonly path: string }) {
  return { alternates: { canonical: path } };
}

/**
 * The shown length of a section that only pages (050 EARS-21), in its bounds;
 * `name` is the key of the section (`PagedSection`).
 */
export function readShownCount(
  raw: RawQueryRecord,
  first: number,
  name = "count",
): number {
  return createPublicListContract({
    item: z.unknown(),
    facets: {},
    first,
  }).url.read({ count: raw[name] }).count;
}
