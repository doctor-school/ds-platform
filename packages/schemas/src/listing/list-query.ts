import { z } from "zod";

/**
 * The URL grammar of every list (050 «URL state», 019 EARS-8): decode and
 * encode are two halves of one round-trip, so they live in one unit. A host
 * that reads with the shared rules and writes with its own makes links that
 * silently drop state.
 *
 * - **Here:** how a repeatable parameter is spelled (`?project=a&project=b` and
 *   `?project=a,b` both decode, only the repeated form is written), how a
 *   boolean is spelled (`true/1`, `false/0`), that an undeclared parameter is
 *   dropped, that a value its key refuses is dropped ALONE (050 EARS-10), and
 *   that the field table fixes the key order, so one state has one URL.
 * - **Not here:** which keys exist, what they take and what a missing key
 *   means. The list supplies those as a Zod schema plus the field table; this
 *   file owns no field name.
 */

/** A raw querystring value as Fastify / Next.js hand it over. */
export type RawQueryValue = string | string[] | undefined;

/** The raw querystring bag a host receives before any decoding. */
export type RawQueryRecord = Record<string, RawQueryValue>;

/**
 * One declared query key and how its wire form maps to its parsed form.
 *
 * `mode-or-list` is the shape a facet takes when a small closed set of MODE
 * words shares the key with an open list of ids (`specialty=all` vs
 * `specialty=cardiology&specialty=neurology`): a single value that is one of
 * `modes` collapses to that scalar, anything else stays a list.
 */
export type ListQueryField =
  | { readonly key: string; readonly kind: "scalar" }
  | { readonly key: string; readonly kind: "boolean" }
  | { readonly key: string; readonly kind: "list" }
  | {
      readonly key: string;
      readonly kind: "mode-or-list";
      readonly modes: readonly string[];
    };

/** The first non-empty value of a key, or `undefined` — repeats are ignored. */
export function rawQueryScalar(value: RawQueryValue): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first.length === 0 ? undefined : first;
}

/**
 * The values of a repeatable key. Both spellings decode: repeated keys
 * (`?city=a&city=b`) and the comma form (`?city=a,b`), including a mix of the
 * two. An all-blank value decodes to `undefined` rather than `[]`, so the host
 * schema's own default (which may be «unset», not «empty») decides.
 */
export function rawQueryList(value: RawQueryValue): string[] | undefined {
  if (value === undefined) return undefined;
  const parts = (Array.isArray(value) ? value : [value])
    .flatMap((entry) => entry.split(","))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return parts.length > 0 ? parts : undefined;
}

/**
 * `true`/`1` and `false`/`0`. Anything else is `undefined` — an unreadable
 * boolean is an ABSENT facet, not a `false` one: a typo in a shared link must
 * not silently narrow the feed for the reader who opened it.
 */
export function rawQueryBoolean(value: RawQueryValue): boolean | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  if (first === undefined) return undefined;
  if (first === "true" || first === "1") return true;
  if (first === "false" || first === "0") return false;
  return undefined;
}

/**
 * One `key=value` pair of the encoded wire form. A repeatable key appears once
 * per value, in the order it was written.
 *
 * The encoded form is an ORDERED ENTRY LIST rather than a `URLSearchParams`
 * because this package is framework- and platform-agnostic by contract (it
 * depends on `zod` and nothing else, ADR-0002 §3): `URLSearchParams` is a
 * host global, and the codec must be readable from a Node service, a Next
 * server component and a React Native client alike. Every host builds its own
 * `new URLSearchParams(entries)` in one line — that line IS the host adapter.
 */
export type ListQueryEntry = [key: string, value: string];

/**
 * Entries → the raw bag the codec decodes, keeping repeats as arrays. This is
 * the seam that closes the round-trip: `parse(rawQueryFromEntries(encode(q)))`
 * is the property every host link must satisfy. It accepts anything iterable
 * over pairs, so a host may hand it a `URLSearchParams` directly.
 */
export function rawQueryFromEntries(
  entries: Iterable<readonly [string, string]>,
): RawQueryRecord {
  const raw: RawQueryRecord = {};
  for (const [key, value] of entries) {
    const current = raw[key];
    if (current === undefined) {
      raw[key] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      raw[key] = [current, value];
    }
  }
  return raw;
}

/** Entries → a `key=value&…` query string, percent-encoded, order preserved. */
export function encodeQueryString(entries: readonly ListQueryEntry[]): string {
  return entries
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");
}

/** The decode + encode pair a host mounts over its own query schema. */
export interface ListQueryCodec<T> {
  /** The declared keys, in the order `encode` writes them. */
  readonly keys: readonly string[];
  /** Raw bag → the pre-validation object, unknown keys dropped. */
  decode(raw: RawQueryRecord): Record<string, unknown>;
  /** Raw bag → the query, or a refusal of the whole bag: an API read's `400`. */
  parse(raw: RawQueryRecord): z.ZodSafeParseResult<T>;
  /**
   * Raw bag → the state a page's link means (050 EARS-10): each key is checked
   * by its own schema, a value that fails is dropped alone — from a list, that
   * value only — and the rest applies.
   */
  read(raw: RawQueryRecord): T;
  /** Validated query → its canonical, deterministically ordered wire form. */
  encode(query: T): ListQueryEntry[];
  /**
   * Raw bag → the wire form of what {@link read} understood, so a hand-edited
   * URL cannot smuggle a parameter or a malformed value downstream.
   */
  reencode(raw: RawQueryRecord): ListQueryEntry[];
}

/**
 * Build the codec of one list.
 *
 * `fields` is an ORDERED table: its order is the encoded key order. Every key
 * of `schema` must accept absence (optional or defaulted) — that is what makes
 * {@link ListQueryCodec.read} total. A value equal to its key's entry in
 * `defaults` is not written (050 EARS-8).
 */
export function createListQueryCodec<S extends z.ZodObject>(input: {
  readonly schema: S;
  readonly fields: readonly ListQueryField[];
  readonly defaults?: Readonly<Record<string, string>>;
}): ListQueryCodec<z.infer<S>> {
  const { schema, fields, defaults = {} } = input;
  const keys = fields.map((field) => field.key);

  const decode = (raw: RawQueryRecord): Record<string, unknown> => {
    const decoded: Record<string, unknown> = {};
    for (const field of fields) {
      const value = raw[field.key];
      switch (field.kind) {
        case "scalar":
          decoded[field.key] = rawQueryScalar(value);
          break;
        case "boolean":
          decoded[field.key] = rawQueryBoolean(value);
          break;
        case "list":
          decoded[field.key] = rawQueryList(value);
          break;
        case "mode-or-list": {
          const list = rawQueryList(value);
          decoded[field.key] =
            list !== undefined &&
            list.length === 1 &&
            field.modes.includes(list[0]!)
              ? list[0]
              : list;
          break;
        }
      }
    }
    return decoded;
  };

  const encode = (query: z.infer<S>): ListQueryEntry[] => {
    const entries: ListQueryEntry[] = [];
    const source = query as Record<string, unknown>;
    for (const field of fields) {
      const value = source[field.key];
      if (value === undefined || value === null) continue;
      switch (field.kind) {
        case "scalar":
          if (typeof value === "string" && value.length > 0) {
            entries.push([field.key, value]);
          } else if (typeof value === "number" && Number.isFinite(value)) {
            entries.push([field.key, String(value)]);
          }
          break;
        case "boolean":
          if (typeof value === "boolean") {
            entries.push([field.key, String(value)]);
          }
          break;
        case "list":
          if (Array.isArray(value)) {
            for (const entry of value) {
              entries.push([field.key, String(entry)]);
            }
          }
          break;
        case "mode-or-list":
          if (typeof value === "string") {
            entries.push([field.key, value]);
          } else if (Array.isArray(value)) {
            for (const entry of value) {
              entries.push([field.key, String(entry)]);
            }
          }
          break;
      }
    }
    return entries.filter(([key, value]) => defaults[key] !== value);
  };

  const parse = (raw: RawQueryRecord) =>
    schema.safeParse(decode(raw)) as z.ZodSafeParseResult<z.infer<S>>;

  const read = (raw: RawQueryRecord): z.infer<S> => {
    const kept: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(decode(raw))) {
      const accepts = (candidate: unknown) =>
        z.safeParse(schema.shape[key]!, candidate).success;
      if (Array.isArray(value)) {
        const valid = value.filter((entry) => accepts([entry]));
        if (valid.length > 0) kept[key] = valid;
      } else if (value !== undefined && accepts(value)) {
        kept[key] = value;
      }
    }
    return schema.parse(kept) as z.infer<S>;
  };

  return {
    keys,
    decode,
    parse,
    read,
    encode,
    reencode: (raw: RawQueryRecord) => encode(read(raw)),
  };
}
