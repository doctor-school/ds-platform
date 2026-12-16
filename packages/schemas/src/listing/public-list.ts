import { z } from "zod";
import {
  createListQueryCodec,
  type ListQueryCodec,
  type ListQueryEntry,
  type ListQueryField,
  type RawQueryRecord,
} from "./list-query.js";

/** 050 EARS-19 — the longest visible extent of a list, in the URL and in a read. */
export const PUBLIC_LIST_LIMIT_MAX = 1000;
/** 050 EARS-19 — the longest search text, after normalisation and trimming. */
export const PUBLIC_LIST_QUERY_MAX = 160;
/** 050 EARS-19 — the most options one facet answers; the picked ones are among them. */
export const PUBLIC_LIST_FACET_OPTIONS_MAX = 500;

/** The search text: NFKC, trimmed; an empty one is an absent one. */
export const PublicListSearchSchema = z
  .string()
  .transform((text) => text.normalize("NFKC").trim())
  .pipe(
    z
      .string()
      .max(PUBLIC_LIST_QUERY_MAX)
      .refine((text) => !text.includes("\u0000"), "q must be text"),
  )
  .transform((text) => (text === "" ? undefined : text))
  .optional();

/** The picked values of one facet, each once, in the order they were picked. */
function facetValues<V extends z.ZodType<string>>(value: V) {
  return z
    .array(value)
    .transform((values) => [...new Set(values)])
    .default([]);
}

/** One option of a facet: `count` — the matches it would give under the other facets and the search. */
function facetOptions<V extends z.ZodType<string>>(value: V) {
  return z
    .array(
      z.object({
        value,
        label: z.string().min(1),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(PUBLIC_LIST_FACET_OPTIONS_MAX);
}

/** Facet key → the schema of one value: a slug, or a closed set. The key order is the URL's. */
export type PublicListFacets = Record<string, z.ZodType<string>>;

type PickedValues<F extends PublicListFacets> = {
  [K in keyof F]: z.infer<F[K]>[];
};
/** What a list read takes: the picked values of each facet, the search, the visible extent. */
export type PublicListQuery<F extends PublicListFacets> = PickedValues<F> & {
  q?: string | undefined;
  limit: number;
};
/** What a list page's URL says; `count` is the visible extent the read takes as `limit`. */
export type PublicListState<F extends PublicListFacets> = PickedValues<F> & {
  q?: string | undefined;
  count: number;
};

type FacetValuesShape<F extends PublicListFacets> = {
  [K in keyof F]: ReturnType<typeof facetValues<F[K]>>;
};
type FacetOptionsShape<F extends PublicListFacets> = {
  [K in keyof F]: ReturnType<typeof facetOptions<F[K]>>;
};

function mapFacets<T>(
  facets: PublicListFacets,
  build: (value: z.ZodType<string>) => T,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(facets).map(([key, value]) => [key, build(value)]),
  );
}

/**
 * The contract of one public list (050 «Read contract»), from ONE description
 * of its facets:
 *
 * - `parseQuery` / `querySchema` — the API read's `?<facet>&q&limit`; a
 *   malformed or undeclared parameter refuses the query (`400`);
 * - `answerSchema` — `{ data, total, listTotal, facets }`;
 * - `url` — the page's `?<facet>&q&count`: a bad value is dropped alone, a
 *   default is not written;
 * - `readEntries` — the read's query of a URL state.
 *
 * `first` is the list's first size: the default of `limit`, and the shortest
 * `count`.
 */
export function createPublicListContract<
  Item extends z.ZodType,
  const Facets extends PublicListFacets,
>(input: {
  readonly item: Item;
  readonly facets: Facets;
  readonly first: number;
}) {
  const { item, facets, first } = input;
  const values = mapFacets(facets, facetValues) as FacetValuesShape<Facets>;
  const facetFields = Object.keys(facets).map((key): ListQueryField => ({
    key,
    kind: "list",
  }));

  const querySchema = z
    .object({
      ...values,
      q: PublicListSearchSchema,
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(PUBLIC_LIST_LIMIT_MAX)
        .default(first),
    })
    .strict();

  const urlSchema = z
    .object({
      ...values,
      q: PublicListSearchSchema,
      count: z.coerce
        .number()
        .refine(Number.isInteger)
        .transform((count) =>
          Math.min(Math.max(count, first), PUBLIC_LIST_LIMIT_MAX),
        )
        .default(first),
    })
    .strict();

  const answerSchema = z.object({
    data: z.array(item),
    /** The records that match the search and the facets. */
    total: z.number().int().nonnegative(),
    /** Every public record of the list, before the search and the facets. */
    listTotal: z.number().int().nonnegative(),
    facets: z.object(
      mapFacets(facets, facetOptions) as FacetOptionsShape<Facets>,
    ),
  });

  const readCodec = createListQueryCodec({
    schema: querySchema,
    fields: [
      ...facetFields,
      { key: "q", kind: "scalar" },
      { key: "limit", kind: "scalar" },
    ],
  });
  const url = createListQueryCodec({
    schema: urlSchema,
    fields: [
      ...facetFields,
      { key: "q", kind: "scalar" },
      { key: "count", kind: "scalar" },
    ],
    defaults: { count: String(first) },
  }) as unknown as ListQueryCodec<PublicListState<Facets>>;

  return {
    first,
    querySchema,
    answerSchema,
    url,
    parseQuery(
      raw: RawQueryRecord,
    ): z.ZodSafeParseResult<PublicListQuery<Facets>> {
      // `raw` first: an undeclared key stays, for the strict schema to refuse.
      return querySchema.safeParse({
        ...raw,
        ...readCodec.decode(raw),
      }) as z.ZodSafeParseResult<PublicListQuery<Facets>>;
    },
    readEntries(state: PublicListState<Facets>): ListQueryEntry[] {
      return [
        ...url.encode(state).filter(([key]) => key !== "count"),
        ["limit", String(state.count)],
      ];
    },
  };
}
