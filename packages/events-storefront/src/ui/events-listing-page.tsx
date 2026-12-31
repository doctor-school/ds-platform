import { Suspense, type ComponentType } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { Link as DsLink } from "@ds/design-system/link";
import {
  type RawQueryRecord,
  forwardedSessionFrom,
  rawQueryList,
  rawQueryScalar,
} from "@ds/schemas";

import { LISTING_COPY, eventNounOf } from "../copy/listing-copy";
import type { EventsStorefrontHostConfig } from "../host-config";
import {
  type KindTitle,
  type SpecialtyChoice,
  filterOptionsOf,
  picksSpecialty,
  withKnownKinds,
  withKnownSpecialties,
} from "../model/facets";
import {
  type BlockRead,
  type EventsFeedPage,
  pageTodayOf,
} from "../model/feed";
import {
  canonicalFeedRedirect,
  canonicalHref,
  dayHref,
  feedTenseOf,
  monthHref,
  pageMonthOf,
  pageQueryOf,
  pageViewOf,
  tenseHref,
  viewHref,
} from "../model/feed-url";
import {
  buildMonthGrid,
  formatMonthTitle,
  shiftMonth,
  weekdayShortLabels,
} from "../model/month-grid";
import { dotWeeksOf } from "../model/month-view";
import {
  type ReadRequest,
  fetchEventKindTitles,
  fetchEventsFeed,
  fetchMonthEntries,
  fetchSpecialtyChoices,
  readRequestFrom,
} from "../server";
import { CompactMonth } from "./compact-month";
import { EventListPanel, EventListSheet } from "./event-list-panel";
import { FeedFrame } from "./feed-frame";
import { FeedReadScope } from "./feed-read-scope";
import {
  CountedSubline,
  FeedSection,
  FeedSkeleton,
  LiveSection,
  LiveSkeleton,
  MyEventsSection,
  MyEventsSkeleton,
  ScopedSubline,
  SkeletonSlot,
  readMyEvents,
} from "./feed-sections";
import type { EventsBlockRetryAction } from "./events-block-retry";
import { MonthView } from "./month-view";

type FeedRead = Promise<BlockRead<EventsFeedPage>>;

interface PanelInput {
  config: EventsStorefrontHostConfig;
  raw: RawQueryRecord;
  feed: FeedRead;
  specialties: Promise<SpecialtyChoice[]>;
  /** The kind dictionary — read only while the URL applies a kind. */
  kinds: Promise<KindTitle[]>;
}

/**
 * What the panel is drawn from: the feed read's option block, the specialty
 * book and the kind dictionary.
 */
async function panelProps({
  config,
  raw,
  feed,
  specialties,
  kinds,
}: PanelInput) {
  const [read, book, kindBook] = await Promise.all([feed, specialties, kinds]);
  const block = read.ok ? read.value.facetOptions : {};
  return {
    options: filterOptionsOf(config.filterSet, block, book, kindBook),
    optionBlock: block,
    specialties: book,
    // 019 LD-9: the read fell back to every specialty, and the panel shows it.
    defaultScopeEmpty: read.ok && read.value.defaultScopeEmpty === true,
    matching: read.ok ? read.value.matching : null,
    filterSet: config.filterSet,
    listing: config.routes.listing,
    raw,
    noun: eventNounOf(config.copy),
  };
}

/** The column's facet panel (≥1024 px, row 56). */
export async function FacetColumn(input: PanelInput) {
  return <EventListPanel {...await panelProps(input)} />;
}

/** «Фильтры (N)» and its sheet (below 1024 px, row 60). */
export async function FacetSheetSection(input: PanelInput) {
  return <EventListSheet {...await panelProps(input)} />;
}

/**
 * The compact month above the facet panel in the feed view (row 56): the
 * displayed month's dots under the page's facets; a day click moves the feed
 * to that day, widening the served extent when the day lies beyond it (row
 * 57). A failed month read drops the compact month, never the feed.
 */
export async function CompactMonthSection({
  config,
  raw,
  feed,
  request,
}: {
  config: EventsStorefrontHostConfig;
  raw: RawQueryRecord;
  feed: FeedRead;
  request: ReadRequest;
}) {
  // D10 — the page's one today is the feed read's; with no month in the URL
  // it also picks the month shown.
  const read = await feed;
  const today = pageTodayOf(read);
  const month = pageMonthOf(raw) ?? today.slice(0, 7);
  const entries = await fetchMonthEntries(config, raw, month, request);
  if (!entries.ok) return null;
  const listing = config.routes.listing;
  const horizon = read.ok ? read.value.horizon : undefined;
  const grid = buildMonthGrid({ month, entries: entries.value, today });
  const day = rawQueryScalar(raw.day);
  const dayHrefs: Record<number, string> = {};
  for (const cell of grid.weeks.flat()) {
    if (cell.inMonth && cell.isoDay !== null) {
      dayHrefs[cell.day] = dayHref(listing, raw, cell.isoDay, horizon, today);
    }
  }
  return (
    <CompactMonth
      month={month}
      title={formatMonthTitle(month)}
      weekdays={weekdayShortLabels()}
      weeks={dotWeeksOf(grid, eventNounOf(config.copy))}
      selectedDay={
        day !== undefined && day.startsWith(month)
          ? Number(day.slice(8, 10))
          : grid.todayDom
      }
      prevHref={monthHref(listing, raw, shiftMonth(month, -1))}
      nextHref={monthHref(listing, raw, shiftMonth(month, 1))}
      dayHrefs={dayHrefs}
    />
  );
}

/** The month view's grid skeleton (row 49, the canvas «месяц · загрузка»). */
export function MonthSkeleton() {
  return (
    <div
      className="grid grid-cols-7 gap-0.5 border-2 border-hairline p-0.5"
      data-testid="events-month-skeleton"
    >
      {Array.from({ length: 35 }, (_, i) => (
        <SkeletonSlot key={i} className="h-12 w-full lg:h-28" />
      ))}
    </div>
  );
}

/**
 * THE events page of both storefronts (wave-2 entry gate §2.4–§2.5, the #2076
 * canvas `design-source/events-feed.dc.html`): a host route file mounts it
 * with its host config only (gate §5). One page, two views in one URL codec
 * (row 51): the feed («Идёт сейчас» → «Мои события» → the day feed) and the
 * month (`view=month`). At ≥1024 px a sticky left column holds the compact
 * month (feed view) above the host's facet panel; below it «Фильтры (N)»
 * opens the panel as a sheet (rows 52, 56, 60). The view switch «Календарь на
 * месяц →» / «← Лента событий» keeps the tense and the facets.
 *
 * A legacy Academy URL (`tab`, `cursor`, `cursorTrail`, `page`) answers a
 * permanent redirect to its canonical form (§4.3 D1). Every read is uncached
 * and lifecycle-sensitive, so the mounting route declares
 * `dynamic = "force-dynamic"` (segment config cannot live here).
 */
export async function EventsListingPage({
  config,
  searchParams,
  retry,
  leading: Leading,
}: {
  config: EventsStorefrontHostConfig;
  searchParams: Promise<RawQueryRecord>;
  /**
   * The host's block-retry server action (019 EARS-9, #2832): the host's
   * `"use server"` module answers `renderEventsBlock(<its config>, <itself>, input)`.
   * A failed block's «Повторить» calls it for that block alone.
   */
  retry: EventsBlockRetryAction;
  /**
   * An element another capability renders first in this page's content
   * column (below the brand band, in the column's width), from the same
   * query — the Academy listing is its default landing, so it mounts the
   * auth-flow event-gone notice here (021 EARS-10, amendment 2026-11-11). A
   * component, not an element: a mounted route passes bare identifiers only.
   */
  leading?: ComponentType<{ searchParams: RawQueryRecord }> | undefined;
}) {
  const requested = await searchParams;
  const listing = config.routes.listing;
  const canonical = canonicalFeedRedirect(listing, requested);
  if (canonical !== null) permanentRedirect(canonical);
  // The kind dictionary (published and retired kinds) is read only while the
  // URL applies a kind: it names an applied kind the read does not offer, and
  // a slug it does not carry is dropped before any read, like a format outside
  // the fixed set (019 EARS-7, 012 Amendment — 2026-10-13).
  const kindBook =
    config.filterSet === "doctor" &&
    (rawQueryList(requested.kind) ?? []).length > 0
      ? await fetchEventKindTitles()
      : null;
  // The specialty book names a picked specialty; a code it does not carry is
  // dropped the same way, so the reads wait for it only then.
  const specialties: Promise<SpecialtyChoice[]> =
    config.filterSet === "doctor"
      ? fetchSpecialtyChoices()
      : Promise.resolve([]);
  const known = withKnownKinds(pageQueryOf(requested), kindBook);
  const raw = picksSpecialty(known)
    ? withKnownSpecialties(known, await specialties)
    : known;

  const view = pageViewOf(raw);
  const tense = feedTenseOf(raw);
  const requestHeaders = await headers();
  const session = forwardedSessionFrom(requestHeaders);
  const request = readRequestFrom(requestHeaders);
  // One feed read serves the day feed, the counted subline, the facet
  // options and the sheet's «Показать N» — in either view.
  const feed = fetchEventsFeed(config, raw, request);
  const kinds: Promise<KindTitle[]> = Promise.resolve(kindBook ?? []);
  const mine = readMyEvents(config.contentSet.myEventsPath, session);

  const switchHref = viewHref(
    listing,
    raw,
    view === "month" ? "feed" : "month",
  );
  const switchLabel =
    view === "month" ? LISTING_COPY.view.toFeed : LISTING_COPY.view.toMonth;
  const { subline } = config.headerCopy;
  const panel: PanelInput = { config, raw, feed, specialties, kinds };

  // A failed feed read recovered by the day feed's «Повторить» fills what the
  // page derives from it — facets, «Показать N», the subline (EARS-9, #2832).
  return (
    <FeedReadScope>
      <FeedFrame
        title={config.headerCopy.title}
        subline={
          typeof subline === "string" ? (
            subline
          ) : "byScope" in subline ? (
            <Suspense
              fallback={<SkeletonSlot className="inline-block h-4 w-48" />}
            >
              <ScopedSubline feed={feed} raw={raw} byScope={subline.byScope} />
            </Suspense>
          ) : (
            <Suspense
              fallback={<SkeletonSlot className="inline-block h-4 w-48" />}
            >
              <CountedSubline
                feed={feed}
                eventNoun={eventNounOf(config.copy)}
                schoolNoun={subline.schoolNoun}
              />
            </Suspense>
          )
        }
        tense={tense}
        view={view}
        canonical={canonicalHref(listing, raw)}
        hrefs={{
          upcoming: tenseHref(listing, raw, "upcoming"),
          past: tenseHref(listing, raw, "past"),
        }}
        headAction={
          <div className="hidden lg:block">
            <DsLink asChild tone="on-primary" variant="inline">
              <Link data-testid="events-view-switch" href={switchHref}>
                {switchLabel}
              </Link>
            </DsLink>
          </div>
        }
      >
        <div className="flex flex-col gap-10 lg:flex-row lg:items-start">
          <aside
            className="hidden lg:sticky lg:top-4 lg:flex lg:w-75 lg:flex-none lg:flex-col lg:gap-7"
            data-testid="events-column"
          >
            {view === "feed" ? (
              <Suspense fallback={<SkeletonSlot className="h-85 w-full" />}>
                <CompactMonthSection
                  config={config}
                  raw={raw}
                  feed={feed}
                  request={request}
                />
              </Suspense>
            ) : null}
            <Suspense fallback={<SkeletonSlot className="h-96 w-full" />}>
              <FacetColumn {...panel} />
            </Suspense>
          </aside>
          <div
            // A result shorter than the panel stays in view beside a panel the
            // visitor has scrolled to; a longer one has no room to stick.
            className="flex min-w-0 flex-1 flex-col gap-10 lg:sticky lg:top-4"
            data-testid="events-main-column"
          >
            {/* The leading slot opens the content column, below the brand
                band and in the column's own width and rhythm. */}
            {Leading ? <Leading searchParams={requested} /> : null}
            <div className="flex items-center justify-between gap-3 lg:hidden">
              <Suspense fallback={<SkeletonSlot className="h-11 w-36" />}>
                <FacetSheetSection {...panel} />
              </Suspense>
              <DsLink asChild variant="inline">
                <Link data-testid="events-view-switch-narrow" href={switchHref}>
                  {switchLabel}
                </Link>
              </DsLink>
            </div>
            {view === "month" ? (
              <Suspense fallback={<MonthSkeleton />}>
                <MonthView
                  config={config}
                  raw={raw}
                  month={pageMonthOf(raw)}
                  feed={feed}
                  specialties={specialties}
                  kinds={kinds}
                  request={request}
                  retry={retry}
                />
              </Suspense>
            ) : (
              <>
                {tense === "upcoming" ? (
                  <Suspense fallback={<LiveSkeleton />}>
                    <LiveSection
                      config={config}
                      raw={raw}
                      session={session}
                      request={request}
                    />
                  </Suspense>
                ) : null}
                {tense === "upcoming" && session.cookie !== "" ? (
                  <Suspense fallback={<MyEventsSkeleton />}>
                    <MyEventsSection
                      config={config}
                      mine={mine}
                      retry={retry}
                    />
                  </Suspense>
                ) : null}
                <Suspense fallback={<FeedSkeleton />}>
                  <FeedSection
                    config={config}
                    query={raw}
                    feed={feed}
                    mine={mine}
                    specialties={specialties}
                    kinds={kinds}
                    request={request}
                    retry={retry}
                  />
                </Suspense>
              </>
            )}
          </div>
        </div>
      </FeedFrame>
    </FeedReadScope>
  );
}
