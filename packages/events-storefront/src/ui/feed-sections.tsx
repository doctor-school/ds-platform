import { Skeleton } from "@ds/design-system/skeleton";
import {
  type ForwardedSession,
  type MyEventItem,
  type RawQueryRecord,
  rawQueryList,
  rawQueryScalar,
} from "@ds/schemas";

import { FEED_COPY } from "../copy/feed-copy";
import { eventNounOf } from "../copy/listing-copy";
import type { PluralNoun } from "../model/event-count";
import type { EventsStorefrontHostConfig } from "../host-config";
import {
  type BlockRead,
  type EmptyFeedState,
  type EventsFeedPage,
  type FeedFacetOptions,
  emptyFeedState,
  feedReadsEmpty,
  plainEmptyFeedState,
  showMoreLabel,
} from "../model/feed";
import {
  type KindTitle,
  type SpecialtyChoice,
  type SpecialtyScopeKind,
  specialtyScopeKindOf,
  withOfferedValues,
} from "../model/facets";
import { feedTenseOf, liveReadHref, showMoreHref } from "../model/feed-url";
import {
  type ReadRequest,
  fetchEventsFeed,
  fetchEventsLive,
  fetchMyEvents,
} from "../server";
import { BlockError } from "./block-error";
import { BlockRetry } from "./block-retry";
import type { EventsBlockRetryAction } from "./events-block-retry";
import { DayAnchorScroll } from "./day-anchor-scroll";
import {
  RecoveredScopedSubline,
  RecoveredSubline,
  SublineCounts,
} from "./feed-read-scope";
import { FeedList } from "./feed-list";
import { LiveBlock } from "./live-block";
import { MyEventsCut } from "./my-events-cut";
import { NearestEventsTense } from "./nearest-events-title";

/** The viewer's upcoming registrations; `null` for a guest. */
export async function readMyEvents(
  path: string,
  session: ForwardedSession,
): Promise<BlockRead<readonly MyEventItem[] | null>> {
  try {
    const result = await fetchMyEvents(path, session);
    return {
      ok: true,
      value: result.authenticated ? result.events.data : null,
    };
  } catch {
    return { ok: false };
  }
}

/**
 * The specialty book, read on demand: only an empty state that names a picked
 * specialty reads it, so a block's retry re-reads it only then.
 */
export type SpecialtyBook = () => Promise<readonly SpecialtyChoice[]>;

/**
 * The kind dictionary, read on demand: only an empty state under an applied
 * kind reads it — it names a kind the read does not offer (019 EARS-7).
 */
export type KindBook = () => Promise<readonly KindTitle[]>;

/**
 * The empty state of either view (019 EARS-9, #2786): each applied condition in
 * the canvas order is counted by a feed read of the same tense without it —
 * one read at a time, stopping at the first that finds events; a failed read
 * counts nothing for its condition. A picked specialty is named from the
 * specialty book, an applied kind the read does not offer from the kind
 * dictionary (019 EARS-7). Made only for an empty reading.
 */
export async function readEmptyFeedState(
  config: EventsStorefrontHostConfig,
  query: RawQueryRecord,
  titles: FeedFacetOptions,
  specialties: SpecialtyBook,
  kinds: KindBook,
  request: ReadRequest,
  /** The page read's 019 LD-9 fact — this visitor's default scope. */
  defaultScopeEmpty = false,
): Promise<EmptyFeedState> {
  // A value the read ignored narrowed nothing, so it is no condition to drop.
  query = withOfferedValues(query, titles);
  const book = await specialties();
  const kindBook =
    (rawQueryList(query.kind) ?? []).length > 0 ? await kinds() : [];
  return emptyFeedState(query, {
    defaultScopeEmpty,
    listing: config.routes.listing,
    noun: eventNounOf(config.copy),
    copy: FEED_COPY,
    filterSet: config.filterSet,
    titles,
    kinds: kindBook,
    specialtyName: (code) => book.find((choice) => choice.code === code)?.name,
    matching: async (without) => {
      const read = await fetchEventsFeed(config, without, request);
      return read.ok
        ? {
            matching: read.value.matching,
            defaultScopeEmpty: read.value.defaultScopeEmpty === true,
          }
        : null;
    },
  });
}

/**
 * A skeleton in a sized slot: the slot is layout (where the placeholder sits
 * and how much room it reserves, the canvas `sk(height, width)` boxes); the
 * primitive keeps its own fill and pulse.
 */
export function SkeletonSlot({ className }: { className: string }) {
  return (
    <div className={className}>
      <Skeleton className="h-full w-full" />
    </div>
  );
}

export function LiveSkeleton() {
  return (
    <div data-testid="events-live-skeleton">
      <SkeletonSlot className="h-24 w-full" />
    </div>
  );
}

export function MyEventsSkeleton() {
  return (
    <div
      className="flex flex-col gap-3"
      data-testid="events-my-events-skeleton"
    >
      <SkeletonSlot className="h-3.5 w-40" />
      <SkeletonSlot className="h-18 w-full" />
      <SkeletonSlot className="h-18 w-full" />
    </div>
  );
}

function FeedSkeletonCard() {
  return (
    <div className="flex flex-col border-2 border-hairline bg-card layout:flex-row">
      <div className="flex shrink-0 flex-col gap-3 bg-section px-6 py-7 layout:w-52">
        <SkeletonSlot className="h-9 w-26" />
        <SkeletonSlot className="h-3 w-22" />
      </div>
      <div className="flex flex-1 flex-col gap-3.5 p-7">
        <SkeletonSlot className="h-3 w-2/5" />
        <SkeletonSlot className="h-5.5 w-5/6" />
        <SkeletonSlot className="h-5.5 w-7/12" />
        <SkeletonSlot className="h-3 w-2/5" />
      </div>
    </div>
  );
}

export function FeedSkeleton() {
  return (
    <div className="flex flex-col gap-10" data-testid="events-feed-skeleton">
      {[2, 1].map((cards, day) => (
        <div className="flex flex-col gap-6" key={day}>
          <SkeletonSlot className="h-4 w-60" />
          {Array.from({ length: cards }, (_, i) => (
            <FeedSkeletonCard key={i} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * «Идёт сейчас» under the page's APPLIED filter set — the specialty scope and
 * the facets (019 EARS-6, #2907): the server read and the browser's refresh
 * read the one `liveReadHref`, and the block is keyed by it, so a filter change
 * re-mounts it on the new set rather than keeping the old set's answer and
 * refresh.
 */
export async function LiveSection({
  config,
  raw,
  session,
  request,
}: {
  config: EventsStorefrontHostConfig;
  raw: RawQueryRecord;
  session: ForwardedSession;
  request: ReadRequest;
}) {
  const liveHref = liveReadHref(
    config.contentSet.livePath,
    raw,
    config.filterSet,
  );
  const initial = await fetchEventsLive(liveHref, config, session, request);
  return (
    <LiveBlock
      key={liveHref}
      initial={initial}
      livePath={liveHref}
      routes={config.routes}
    />
  );
}

export async function MyEventsSection({
  config,
  mine,
  retry,
}: {
  config: EventsStorefrontHostConfig;
  mine: Promise<BlockRead<readonly MyEventItem[] | null>>;
  retry: EventsBlockRetryAction;
}) {
  return MyEventsBlock({ config, read: await mine, retry });
}

/**
 * «Мои события» from its read — the block its «Повторить» re-renders (019
 * EARS-9, #2832): a failure retries the viewer's registrations read alone.
 */
export function MyEventsBlock({
  config,
  read,
  retry,
}: {
  config: EventsStorefrontHostConfig;
  read: BlockRead<readonly MyEventItem[] | null>;
  retry: EventsBlockRetryAction;
}) {
  if (!read.ok) {
    return (
      <BlockRetry retry={retry.bind(null, { block: "my-events" })}>
        <BlockError
          title={FEED_COPY.my.errorTitle}
          description={FEED_COPY.my.errorBody}
          testId="events-my-events-error"
        />
      </BlockRetry>
    );
  }
  if (read.value === null) return null;
  return <MyEventsCut events={read.value} routes={config.routes} />;
}

/**
 * The counted head subline «N эфиров · M школ» (gate row 19, the canvas
 * `headCount`), off the same feed read the day feed renders. A failed read
 * states nothing here — the feed block below carries the cause — until the
 * feed's «Повторить» recovers that read (#2832).
 */
export async function CountedSubline({
  feed,
  eventNoun,
  schoolNoun,
}: {
  feed: Promise<BlockRead<EventsFeedPage>>;
  eventNoun: PluralNoun;
  schoolNoun: PluralNoun;
}) {
  const read = await feed;
  if (!read.ok) {
    return <RecoveredSubline eventNoun={eventNoun} schoolNoun={schoolNoun} />;
  }
  if (read.value.summary === undefined) return null;
  return (
    <SublineCounts
      summary={read.value.summary}
      eventNoun={eventNoun}
      schoolNoun={schoolNoun}
    />
  );
}

/**
 * The head subline stated per specialty scope (019 LD-9, #2871): the line of
 * the scope the page applies — the URL's, or with none the visitor's default,
 * which the feed read reports (`defaultScopeEmpty`).
 */
export async function ScopedSubline({
  feed,
  raw,
  byScope,
}: {
  feed: Promise<BlockRead<EventsFeedPage>>;
  raw: RawQueryRecord;
  byScope: Record<SpecialtyScopeKind, string>;
}) {
  const read = await feed;
  if (!read.ok) return <RecoveredScopedSubline raw={raw} byScope={byScope} />;
  const scope = specialtyScopeKindOf(raw, {
    defaultScopeEmpty: read.value.defaultScopeEmpty === true,
  });
  return <span data-testid="events-feed-subline-scope">{byScope[scope]}</span>;
}

export async function FeedSection({
  config,
  query,
  feed,
  mine,
  specialties,
  kinds,
  request,
  retry,
  limit,
}: {
  config: EventsStorefrontHostConfig;
  query: RawQueryRecord;
  feed: Promise<BlockRead<EventsFeedPage>>;
  mine: Promise<BlockRead<readonly MyEventItem[] | null>>;
  /** The specialty book — read only to name a picked specialty in the empty state. */
  specialties: Promise<readonly SpecialtyChoice[]>;
  /** The kind dictionary — names an applied kind the read does not offer in the empty state (019 EARS-7). */
  kinds: Promise<readonly KindTitle[]>;
  request: ReadRequest;
  /** The host's block retry: the failed feed's «Повторить» re-runs the feed read alone. */
  retry: EventsBlockRetryAction;
  /** A cap on the shown cards — a home's nearest events (017 EARS-9); none on the events page. */
  limit?: number;
}) {
  const [read, registered] = await Promise.all([feed, mine]);
  return FeedBlock({
    config,
    query,
    read,
    registeredSlugs:
      registered.ok && registered.value
        ? registered.value.map((event) => event.slug)
        : [],
    specialties: () => specialties,
    kinds: () => kinds,
    request,
    retry,
    ...(limit === undefined ? {} : { limit }),
  });
}

/**
 * The day feed from its read — the block its «Повторить» re-renders (019
 * EARS-9, #2832). The viewer's registered marks arrive as data from the
 * page's «Мои события» read, so a retry re-runs the feed read alone.
 *
 * With a `limit` (017 EARS-9, #1485) the same read renders its first `limit`
 * cards and, in place of the forward «Показать ещё», one «Все события» link to
 * the full listing; the retry it binds carries the cap, so a recovered block
 * stays capped. A home's nearest-events block (`nearest`, #4411) binds a retry
 * that re-runs the nearest read — upcoming, else the latest ended — and hands
 * the tense it shows to the host heading.
 */
export async function FeedBlock({
  config,
  query,
  read,
  registeredSlugs,
  specialties,
  kinds,
  request,
  retry,
  limit,
  nearest = false,
  clubs,
}: {
  config: EventsStorefrontHostConfig;
  query: RawQueryRecord;
  read: BlockRead<EventsFeedPage>;
  registeredSlugs: readonly string[];
  specialties: SpecialtyBook;
  kinds: KindBook;
  request: ReadRequest;
  retry: EventsBlockRetryAction;
  limit?: number;
  /** A home's nearest-events block (017 EARS-9, #4411). */
  nearest?: boolean;
  /** 023 EARS-15 — the nearest read's club filter: its retry keeps it. */
  clubs?: readonly string[];
}) {
  const tense = feedTenseOf(query);
  if (!read.ok) {
    return (
      <BlockRetry
        retry={retry.bind(null, {
          block: "feed",
          raw: query,
          registeredSlugs: [...registeredSlugs],
          ...(limit === undefined ? {} : { limit }),
          ...(nearest ? { nearest: true } : {}),
          ...(clubs === undefined ? {} : { clubs: [...clubs] }),
        })}
      >
        <BlockError
          title={FEED_COPY.feed.errorTitle}
          description={FEED_COPY.feed.errorBody}
          testId="events-feed-error"
        />
      </BlockRetry>
    );
  }
  const page = read.value;
  // 004 EARS-21 — a capped block is a teaser (017 EARS-9, 029 EARS-7): it
  // skips a cancelled card before the cut, so the cap is filled from the
  // events that run; the full listing one click away keeps it in its slot.
  const cards =
    limit === undefined
      ? page.cards
      : page.cards.filter((card) => card.state !== "cancelled").slice(0, limit);
  const more =
    limit === undefined
      ? showMoreHref(
          config.routes.listing,
          withOfferedValues(query, page.facetOptions),
          page.horizon,
        )
      : config.routes.listing;
  const empty = feedReadsEmpty(page)
    ? await readEmptyFeedState(
        config,
        query,
        page.facetOptions,
        specialties,
        kinds,
        request,
        page.defaultScopeEmpty === true,
      )
    : plainEmptyFeedState(eventNounOf(config.copy), FEED_COPY);
  return (
    <>
      {nearest ? <NearestEventsTense tense={tense} /> : null}
      <DayAnchorScroll day={rawQueryScalar(query.day) ?? null} />
      <FeedList
        cards={cards}
        tense={tense}
        registeredSlugs={registeredSlugs}
        routes={config.routes}
        remaining={page.remaining + page.cards.length - cards.length}
        capped={limit !== undefined}
        showMore={
          more === null
            ? null
            : {
                href: more,
                label:
                  limit === undefined
                    ? showMoreLabel(page.nextBatch, page.remaining, FEED_COPY)
                    : FEED_COPY.feed.allEvents,
              }
        }
        empty={empty}
      />
    </>
  );
}
