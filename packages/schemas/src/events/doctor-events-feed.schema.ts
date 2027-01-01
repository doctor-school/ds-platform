import { z } from "zod";

import { SlugSchema } from "../taxonomy/taxonomy.schema.js";
import {
  DoctorEventCardSchema,
  DoctorEventFormatSchema,
} from "./doctor-event-card.schema.js";
import { PublicEventFacetOptionSchema } from "./event-facet-option.schema.js";
import { MOSCOW_TIME_ZONE, formatEventTime } from "./event-time.js";
import {
  createListQueryCodec,
  type ListQueryEntry,
  type ListQueryField,
  type RawQueryRecord,
} from "../listing/list-query.js";
import { PublicListSearchSchema } from "../listing/public-list.js";

/**
 * 019 EARS-3 (#1518) — the day-grouped, specialty-targeted feed contract of
 * `GET /v1/storefront/doctor/events`, plus the ONE query codec both the API
 * controller and the `apps/doctor` route read (019-design §3, §7).
 *
 * Two invariants are expressed as types rather than as review etiquette:
 *
 * 1. **No ranking.** Every object here is `.strict()`, so a `score`, `rank`,
 *    `relevance` or `personalised` field added upstream is REJECTED at the
 *    boundary instead of being forwarded to the client. 019's order is the
 *    chronological order of the day groups and nothing else.
 * 2. **Targeting is a managed traversal, never a likeness.** `targeting`
 *    reports the direction ids the read was restricted to — resolved by 017's
 *    `TargetingService` over the managed rows (#1484) and 018's adjacency
 *    edges (#1483). The read is also restricted by specialties — an event
 *    names them by a managed link (#2612) — and `targeting` does not report
 *    that half. A specialty with no adjacency rows yields an EMPTY
 *    `adjacentDirectionIds`, and the feed carries only its own events; there
 *    is no name-similarity path into this contract at all.
 *
 * The horizon (`from`/`to`) is the LD-2 extent of {@link
 * DOCTOR_EVENTS_FEED_STEP_EVENTS}-event steps: «показать ещё» widens `to`
 * («Будущие») or `from` («Прошедшие») in the URL, so the feed stays a pure
 * function of its URL (EARS-8) and no client-local paging engine exists.
 */

/**
 * The calendar years a doctor events read serves — `day`/`from`/`to`, `month`
 * and the counts `year` alike (#2831). A well-shaped value outside them (or an
 * impossible day such as `2026-02-31`) is a 400 at the boundary: the horizon
 * and month arithmetic downstream would otherwise roll into an Invalid Date or
 * a year past 9999 and answer 500 (019 EARS-8.17).
 */
export const DOCTOR_EVENTS_QUERY_YEAR_MIN = 1900;
export const DOCTOR_EVENTS_QUERY_YEAR_MAX = 2999;

/** Whether a calendar year lies in the served range. */
export function isDoctorEventsQueryYear(year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= DOCTOR_EVENTS_QUERY_YEAR_MIN &&
    year <= DOCTOR_EVENTS_QUERY_YEAR_MAX
  );
}

/**
 * The `YYYY-MM-DD` SHAPE alone. The events PAGE URL keeps it — a page whose
 * `from` is a refused day still renders, and the feed block alone reports the
 * read's 400 (019 EARS-9, #1530) — and so does every RESPONSE day: a horizon
 * the api resolves one day past a served edge (`to` after
 * `from=2999-12-31`, `from` before `to=1900-01-01`) is an honest echo, so the
 * refusal stays at the request boundary. Every read REQUEST parses
 * {@link DoctorEventsFeedDaySchema}.
 */
export const DoctorEventsFeedDayShapeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected an ISO calendar day (YYYY-MM-DD)");

/** Whether a well-shaped ISO day is a real calendar day in the served years. */
function isServedCalendarDay(day: string): boolean {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  if (!isDoctorEventsQueryYear(year)) return false;
  const parsed = new Date(Date.UTC(year, month - 1, date));
  // Round-trip: `2026-02-31` rolls into March, so it does not come back equal.
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === date
  );
}

/** `YYYY-MM-DD` — a calendar day in МСК, the unit both the horizon and the grouping use. */
export const DoctorEventsFeedDaySchema = DoctorEventsFeedDayShapeSchema.refine(
  isServedCalendarDay,
  "expected a real calendar day within the served years",
);

export const DoctorEventsFeedTenseSchema = z.enum(["upcoming", "past"]);
export type DoctorEventsFeedTense = z.infer<typeof DoctorEventsFeedTenseSchema>;

/** `specialty` takes a mode or an explicit list of specialty references (019-design §7). */
export const DoctorEventsFeedSpecialtyModeSchema = z.enum([
  "mine-and-adjacent",
  "all",
]);
export type DoctorEventsFeedSpecialtyMode = z.infer<
  typeof DoctorEventsFeedSpecialtyModeSchema
>;

/** A `specialty` value: a mode word or an explicit list of specialty references. */
export const DoctorEventsFeedSpecialtySchema = z.union([
  DoctorEventsFeedSpecialtyModeSchema,
  z.array(z.string().min(1)).min(1),
]);

/**
 * Both tenses page by COUNT, not by days (019 LD-2): the default screen is
 * this many events nearest today — «Будущие» the soonest upcoming ones,
 * however far ahead; «Прошедшие» the most recent past ones, however long ago —
 * and every «показать ещё» adds this many more in the tense's direction (the
 * last step the remainder). «Будущие» counts exactly — its extent is `from`
 * plus the `count` cursor, so a day can continue on the next step, and when
 * one more than this many remain the last step takes them all; «Прошедшие»
 * stays `from`/`to` in whole МСК days, a day the step's last event falls on
 * shown whole. A `from`/`to` outside
 * the served years ({@link DOCTOR_EVENTS_QUERY_YEAR_MIN}–
 * {@link DOCTOR_EVENTS_QUERY_YEAR_MAX}) is a 400 (019 EARS-8.17).
 */
export const DOCTOR_EVENTS_FEED_STEP_EVENTS = 10;

/**
 * «Будущие»'s count cursor (019 LD-2): the extent is the `count` nearest
 * upcoming events from `from`, so «показать ещё» adds exactly the next step
 * even inside a day. A stated `to` is a whole-day extent and wins over it;
 * «Прошедшие» ignores it.
 */
export const DoctorEventsFeedCountSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(100_000);

export const DoctorEventsFeedQuerySchema = z
  .object({
    /** The day the feed body is scrolled to (EARS-4). Never narrows the read. */
    day: DoctorEventsFeedDaySchema.optional(),
    tense: DoctorEventsFeedTenseSchema.default("upcoming"),
    from: DoctorEventsFeedDaySchema.optional(),
    to: DoctorEventsFeedDaySchema.optional(),
    count: DoctorEventsFeedCountSchema.optional(),
    format: z.array(DoctorEventFormatSchema).default([]),
    /**
     * The `kind` FACET is a list of 012 event-kind dictionary SLUGS — the
     * same value the card's `kind.slug` carries, so a card value round-trips
     * (019 «Amendment — 2026-10-01»). The slug grammar is enforced here, so a
     * malformed value is a 400 at the boundary, never a database error.
     */
    kind: z.array(SlugSchema).default([]),
    /**
     * Absent = the DEFAULT scope, which the server resolves (019 LD-9):
     * «Моя и смежные», or every specialty when that default scope (own plus
     * adjacent areas) has no upcoming event. An explicit value — `mine-and-adjacent` included —
     * always wins over that fallback, so the absence is kept, not defaulted.
     */
    specialty: DoctorEventsFeedSpecialtySchema.optional(),
    city: z.array(z.string().min(1)).default([]),
    nmo: z.boolean().optional(),
    free: z.boolean().optional(),
    q: PublicListSearchSchema,
  })
  .strict();
export type DoctorEventsFeedQuery = z.infer<typeof DoctorEventsFeedQuerySchema>;

/** One day heading with the events that fall under it. A day with no events is not emitted. */
export const DoctorEventDayGroupSchema = z
  .object({
    day: DoctorEventsFeedDayShapeSchema,
    /** Pre-formatted Russian heading — one rendering rule for every host. */
    label: z.string().min(1),
    items: z.array(DoctorEventCardSchema).min(1),
  })
  .strict();
export type DoctorEventDayGroup = z.infer<typeof DoctorEventDayGroupSchema>;

/**
 * What the read was targeted on, its directions only: the specialties the read
 * is also restricted by (#2612) are not reported. Reported so a consumer can
 * state the applied targeting honestly (EARS-9) — it is NOT a ranking input and
 * carries no score.
 */
export const DoctorEventsFeedTargetingSchema = z
  .object({
    /** `targeted` — the managed rows of a specialty: the events that name it and the events of its directions; `general` — the «Другое» fallback; `all` — targeting off by request. */
    mode: z.enum(["targeted", "general", "all"]),
    specialtyReference: z.string().nullable(),
    directionIds: z.array(z.string()),
    /** Empty exactly when the specialty has no active adjacency rows (@EARS-3 @failure). */
    adjacentDirectionIds: z.array(z.string()),
    /**
     * 019 LD-9 / EARS-9 — `true` exactly when the viewer's default «Моя и
     * смежные» scope — own plus adjacent areas — has no upcoming event, or the
     * viewer has chosen no specialty and so has no such scope (#2918). It
     * describes the viewer, not the query, so every read reports it whatever
     * scope the URL names: the page's default scope for this viewer is then «Все специальности» (selected, not counted), and an
     * explicit «Моя и смежные» is a counted narrowing. Only a read naming no
     * `specialty` falls back to every specialty on it (`mode: "all"`).
     */
    defaultScopeEmpty: z.boolean().default(false),
  })
  .strict();
export type DoctorEventsFeedTargeting = z.infer<
  typeof DoctorEventsFeedTargetingSchema
>;

/**
 * The doctor facet panel's options beside a feed page (wave-2 gate §4.3 D9) —
 * the Academy's option block mirrored: the same item shape, counted under the
 * OTHER facets' current selection over the tense's reachable range, ordered
 * by title then slug, a zero-yield option kept. `kind` is the 012 kind
 * dictionary (slug + title); `city` the value a card's `city` carries (a city
 * name, hence not slug grammar). `format` and `specialty` need no block — the
 * format set is fixed and specialties come from `/v1/public/specialties`.
 */
export const DoctorEventFacetOptionsSchema = z
  .object({
    city: z.array(
      PublicEventFacetOptionSchema.extend({
        slug: z.string().min(1),
        value: z.string().min(1).optional(),
      }),
    ),
    kind: z.array(PublicEventFacetOptionSchema),
  })
  .strict();
export type DoctorEventFacetOptions = z.infer<
  typeof DoctorEventFacetOptionsSchema
>;

export const DoctorEventsFeedSchema = z
  .object({
    tense: DoctorEventsFeedTenseSchema,
    /**
     * Wave-2 gate §4.3 D10 — the api's «сегодня», the codec-zone (МСК)
     * calendar day the read resolved its horizon against; the month read's
     * `today` field. The page takes its one today from here (month grid,
     * «Сегодня», the day-href tense boundary), never from the device clock or
     * the URL-echoed extent.
     */
    today: DoctorEventsFeedDayShapeSchema,
    /** The applied horizon, echoed so the client never has to re-derive it. */
    from: DoctorEventsFeedDayShapeSchema,
    to: DoctorEventsFeedDayShapeSchema,
    days: z.array(DoctorEventDayGroupSchema),
    /** The events of this answer. */
    totalCount: z.number().int().nonnegative(),
    /**
     * Every event the reading matches: this answer and all further steps (050
     * EARS-19). Optional as `value` of {@link PublicEventFacetOptionSchema}.
     */
    total: z.number().int().nonnegative().optional(),
    /**
     * «Будущие»: the `count` «показать ещё» writes into the URL — the events
     * on screen plus the next step's; `null` when nothing lies past the
     * extent. Always `null` on «Прошедшие», whose extent widens backward
     * ({@link nextFrom}).
     */
    nextCount: z.number().int().positive().nullable(),
    /**
     * «Прошедшие»: the older `from` «показать ещё» writes into the URL — the
     * day of the next step's last event; `null` when nothing older lies
     * beyond the extent. Always `null` on «Будущие», whose extent grows by
     * its `count` ({@link nextCount}).
     */
    nextFrom: DoctorEventsFeedDayShapeSchema.nullable(),
    /**
     * The matching events beyond the current extent that further «показать
     * ещё» steps can still reach — the M of «Показать ещё N (осталось M)»;
     * `0` exactly when both cursors are `null`.
     */
    remaining: z.number().int().nonnegative(),
    /**
     * The matching events the NEXT «показать ещё» step adds — on «Будущие»
     * exactly {@link DOCTOR_EVENTS_FEED_STEP_EVENTS}, or all that remain when
     * they are one more at most; on «Прошедшие» the events in
     * `[nextFrom, from)` — the N of «Показать ещё N (осталось M)»; `0` exactly
     * when both cursors are `null`.
     */
    nextBatch: z.number().int().nonnegative(),
    targeting: DoctorEventsFeedTargetingSchema,
    /** The facet panel's options (D9); additive — an older reader ignores it. */
    facets: DoctorEventFacetOptionsSchema.optional(),
  })
  .strict();
export type DoctorEventsFeed = z.infer<typeof DoctorEventsFeedSchema>;

/**
 * The doctor host's mount of the PORTABLE codec (019-design §8 step 3, #1523).
 *
 * The grammar — repeatable-parameter spelling, boolean spelling, drop-unknown,
 * the deterministic key order — lives in `listing/list-query.ts` and is
 * shared. What stays HERE is only this host's vocabulary and defaults: which
 * keys exist, what each takes, and that a missing `tense` means `upcoming`; a
 * missing `specialty` stays missing — the server resolves the default scope
 * (019 LD-9). The field table below is
 * ordered, and that order IS the URL's key order.
 */
/** The doctor codec's field table — its order IS the URL's key order. */
export const DOCTOR_EVENTS_FEED_QUERY_FIELDS = [
  { key: "day", kind: "scalar" },
  { key: "tense", kind: "scalar" },
  { key: "from", kind: "scalar" },
  { key: "to", kind: "scalar" },
  { key: "count", kind: "scalar" },
  { key: "format", kind: "list" },
  { key: "kind", kind: "list" },
  {
    key: "specialty",
    kind: "mode-or-list",
    modes: DoctorEventsFeedSpecialtyModeSchema.options,
  },
  { key: "city", kind: "list" },
  { key: "nmo", kind: "boolean" },
  { key: "free", kind: "boolean" },
  { key: "q", kind: "scalar" },
] as const satisfies readonly ListQueryField[];

export const DOCTOR_EVENTS_FEED_QUERY_CODEC = createListQueryCodec({
  schema: DoctorEventsFeedQuerySchema,
  fields: DOCTOR_EVENTS_FEED_QUERY_FIELDS,
});

/**
 * The single query codec of 019 (019-design §3). The API controller and the
 * `apps/doctor` route both call THIS — an app-local re-parse would be the
 * EARS-15 «second listing engine» failure in its cheapest form.
 */
export function parseDoctorEventsFeedQuery(
  raw: RawQueryRecord,
): z.ZodSafeParseResult<DoctorEventsFeedQuery> {
  return DOCTOR_EVENTS_FEED_QUERY_CODEC.parse(raw);
}

/**
 * The other half of the same round-trip (EARS-8): re-encode exactly what the
 * codec understood, as ordered wire entries (a host turns them into its own
 * `URLSearchParams` — this package stays platform-free). Anything it did not understand is DROPPED rather than
 * forwarded, so a hand-edited URL can never smuggle an unknown parameter into
 * the api read — and every host link is written by this one serialiser.
 */
export function encodeDoctorEventsFeedQueryEntries(
  raw: RawQueryRecord,
): ListQueryEntry[] {
  return DOCTOR_EVENTS_FEED_QUERY_CODEC.reencode(raw);
}

/** The most clubs one feed read takes: the ids travel in the URL, which every server bounds. */
export const DOCTOR_EVENTS_FEED_CLUBS_MAX = 200;

/** The club filter's parameter — of the READ only, never of the events page's URL. */
const CLUBS_PARAM = "clubs";

const DoctorEventsFeedClubsSchema = z
  .array(z.uuid())
  .max(DOCTOR_EVENTS_FEED_CLUBS_MAX);

/**
 * 023 EARS-15 — the club filter of the feed read: the events it may list, in
 * place of the specialty targeting. `clubs=` with no value is an EMPTY list —
 * no events — and only a missing parameter is no filter; the list codec reads a
 * blank value as an absent one, so the filter is not a field of it.
 */
export function parseDoctorEventsFeedClubs(
  raw: RawQueryRecord,
): z.ZodSafeParseResult<string[] | undefined> {
  const value = raw[CLUBS_PARAM];
  if (value === undefined) return { success: true, data: undefined };
  const joined = Array.isArray(value) ? value.join(",") : value;
  return DoctorEventsFeedClubsSchema.safeParse(
    joined === "" ? [] : joined.split(","),
  );
}

/** The other half: an empty list is written, not left out. */
export function encodeDoctorEventsFeedClubs(
  eventIds: readonly string[],
): ListQueryEntry {
  return [CLUBS_PARAM, eventIds.join(",")];
}

/**
 * The МСК calendar day an instant falls on — the grouping key of the feed. The
 * day comes from the one event-time formatter (004 EARS-12), pinned to Moscow.
 */
export function doctorEventsFeedDayOf(instant: Date): string {
  return formatEventTime({ startsAt: instant, viewerZone: MOSCOW_TIME_ZONE })
    .groupDay;
}

/** «12 сентября 2026, суббота» — the one day-heading rendering rule for every host. */
export function formatDoctorEventsFeedDayLabel(day: string): string {
  // Midday UTC of the key is the same calendar day in Moscow.
  return formatEventTime({
    startsAt: `${day}T12:00:00Z`,
    viewerZone: MOSCOW_TIME_ZONE,
  }).dayLabel;
}

/** Add `days` calendar days to an ISO day, staying in the `YYYY-MM-DD` space. */
export function addDoctorEventsFeedDays(day: string, days: number): string {
  const shifted = new Date(`${day}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/** Whole calendar days between two ISO days (`to - from`). */
export function doctorEventsFeedHorizonWidth(from: string, to: string): number {
  const ms =
    new Date(`${to}T00:00:00Z`).getTime() -
    new Date(`${from}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}
