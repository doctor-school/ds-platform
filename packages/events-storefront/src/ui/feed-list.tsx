"use client";

import { useRef } from "react";
import Link from "next/link";
import { Button } from "@ds/design-system/button";
import { EmptyState, EventList } from "@ds/design-system/blocks";
import { HorizonMore, ListLink, useListNavigation } from "@ds/listing";

import { FEED_COPY } from "../copy/feed-copy";
import type { EventsStorefrontHostConfig } from "../host-config";
import {
  type EmptyFeedAction,
  type EmptyFeedState,
  type EventsFeedCard,
  type FeedTense,
  buildFeedItems,
  feedReadsEmpty,
} from "../model/feed";
import { useViewerZone } from "./use-viewer-zone";

/**
 * The day feed (019 EARS-3; gate rows 30–40): the read's cards in the
 * design-system `EventList`, grouped by the day of the shown time («Будущие») or
 * by month newest first («Прошедшие»), with the module's «Показать ещё» over the
 * horizon of the read (019 LD-2, D2; 050 EARS-23), or with the one link of a
 * capped feed to the full listing. Times re-format to the
 * viewer zone after hydration (004 «Amendment — 2026-10-02»).
 */
export function FeedList({
  cards,
  tense,
  registeredSlugs,
  routes,
  remaining,
  showMore,
  capped = false,
  empty,
}: {
  cards: readonly EventsFeedCard[];
  /** Matching events beyond the extent — with any, the reading is not empty (#1973). */
  remaining: number;
  tense: FeedTense;
  registeredSlugs: readonly string[];
  routes: Pick<EventsStorefrontHostConfig["routes"], "eventPage">;
  showMore: { href: string; label: string } | null;
  /** The link leads to the full listing instead of widening this one. */
  capped?: boolean;
  empty: EmptyFeedState;
}) {
  const viewerZone = useViewerZone();
  const { pending } = useListNavigation();
  const feed = useRef<HTMLElement | null>(null);

  if (feedReadsEmpty({ cards, remaining })) {
    return <EmptyFeedBlock empty={empty} testId="events-feed-empty" />;
  }
  const more =
    capped && showMore !== null ? (
      <Button asChild className="mt-8" size="lg" variant="outline">
        <Link data-testid="events-feed-show-more" href={showMore.href}>
          {showMore.label}
        </Link>
      </Button>
    ) : (
      <HorizonMore
        more={showMore}
        shown={cards.length}
        recordAt={(index) =>
          feed.current?.querySelectorAll("[data-webinar-card]")[index]
        }
        testId="events-feed-show-more"
      />
    );
  if (cards.length === 0) {
    // The extent is short of the matches beyond it: only the way to them.
    return (
      <section data-feed-block="feed" data-testid="events-feed">
        {more}
      </section>
    );
  }

  const items = buildFeedItems(cards, {
    tense,
    viewerZone,
    registeredSlugs: new Set(registeredSlugs),
    routes,
    copy: FEED_COPY,
  });
  return (
    <section
      ref={feed}
      aria-busy={pending || undefined}
      data-feed-block="feed"
      data-testid="events-feed"
    >
      <EventList
        items={items}
        selectedTab={tense}
        tenseControl="none"
        paginationMode="none"
        labels={{
          emptyTitle: empty.title,
          pagination: FEED_COPY.feed.pagination,
        }}
        footer={more}
      />
    </section>
  );
}

/**
 * An empty reading (019 EARS-9, LD-9; canvas `emptyOf`): the cause, the
 * widening as the primary action when one removal finds events, and the
 * outline «Сбросить фильтры» beside it whenever a facet is applied. The action
 * row wraps, and a long action label wraps inside its frame (390 px). Shared by
 * the feed and the month view (row 55 «пусто по фильтрам»).
 */
export function EmptyFeedBlock({
  empty,
  testId,
}: {
  empty: EmptyFeedState;
  testId: string;
}) {
  const { pending } = useListNavigation();
  return (
    <section
      aria-busy={pending || undefined}
      className="border-2 border-dashed border-border"
      data-feed-block="feed"
      data-testid={testId}
    >
      <EmptyState
        variant="no-records"
        title={empty.title}
        {...(empty.description ? { description: empty.description } : {})}
        {...(empty.widen || empty.reset
          ? {
              action: (
                <div className="flex flex-wrap justify-center gap-3">
                  {empty.widen ? (
                    <Button
                      asChild
                      className="max-w-full whitespace-normal text-center"
                    >
                      <EmptyFeedLink {...empty.widen} />
                    </Button>
                  ) : null}
                  {empty.reset ? (
                    <Button
                      asChild
                      variant="outline"
                      className="max-w-full whitespace-normal text-center"
                    >
                      <EmptyFeedLink {...empty.reset} />
                    </Button>
                  ) : null}
                </div>
              ),
            }
          : {})}
      />
    </section>
  );
}

/** An action of the empty state: a change of the list, as one of the panel. */
function EmptyFeedLink({ href, label, ...props }: EmptyFeedAction) {
  const { go } = useListNavigation();
  return (
    <ListLink {...props} href={href} onFollow={() => go(href)}>
      {label}
    </ListLink>
  );
}
