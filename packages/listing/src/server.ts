import {
  type ListQueryEntry,
  type RawQueryRecord,
  createPublicListContract,
  encodeQueryString,
} from "@ds/schemas";
import { z } from "zod";

import type { ListAnswer, ListRead } from "./ui/public-list";

/** The part of a list contract (`createPublicListContract`) a page read needs. */
interface ListContract<State, Item> {
  readonly url: { read(raw: RawQueryRecord): State };
  readEntries(state: State): ListQueryEntry[];
  readonly answerSchema: z.ZodType<ListAnswer<Item>>;
}

/**
 * The one server read behind a list page (050 D3): the page's query understood
 * value by value, and the whole visible extent in one request. A refused, an
 * unreachable and an unreadable answer are the same failed read — never an
 * empty list (EARS-15).
 */
export async function readPublicList<State, Item>(
  contract: ListContract<State, Item>,
  raw: RawQueryRecord,
  /** The absolute address of the list read. */
  url: string,
  init: RequestInit = { cache: "no-store" },
): Promise<{ raw: RawQueryRecord; state: State; read: ListRead<Item> }> {
  const state = contract.url.read(raw);
  try {
    const response = await fetch(
      `${url}?${encodeQueryString(contract.readEntries(state))}`,
      init,
    );
    if (!response.ok) return { raw, state, read: { ok: false } };
    const value = contract.answerSchema.parse(await response.json());
    return { raw, state, read: { ok: true, value } };
  } catch {
    return { raw, state, read: { ok: false } };
  }
}

/** The page without its list keys as the canonical address (050 EARS-11). */
export function listMetadata({ path }: { readonly path: string }) {
  return { alternates: { canonical: path } };
}

/** The shown length of a section that only pages (050 EARS-21), in its bounds. */
export function readShownCount(raw: RawQueryRecord, first: number): number {
  return createPublicListContract({
    item: z.unknown(),
    facets: {},
    first,
  }).url.read(raw).count;
}
