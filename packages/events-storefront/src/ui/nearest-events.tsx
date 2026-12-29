import type { ReactNode } from "react";
import type { MyEventItem, RawQueryRecord } from "@ds/schemas";

import type { EventsStorefrontHostConfig } from "../host-config";
import type { KindTitle, SpecialtyChoice } from "../model/facets";
import {
  type BlockRead,
  type EventsFeedPage,
  type FeedTense,
  feedReadsEmpty,
} from "../model/feed";
import { type ReadRequest, fetchEventsFeed } from "../server";
import type { EventsBlockRetryAction } from "./events-block-retry";
import { FeedBlock } from "./feed-sections";
import { NearestEventsScope } from "./nearest-events-title";

/** The nearest-events read in the tense it shows. */
export type NearestEventsRead = BlockRead<{
  readonly tense: FeedTense;
  readonly page: EventsFeedPage;
}>;

/** The feed query of each tense the block reads — no facet. */
export const NEAREST_QUERY: Readonly<Record<FeedTense, RawQueryRecord>> = {
  upcoming: {},
  past: { tense: "past" },
};

/**
 * The nearest events (017 EARS-9, 029 EARS-7, 019 EARS-9; #4411): the upcoming
 * feed read; when it succeeds with nothing upcoming, the same read in the past
 * tense — the latest ended events, newest first. A failed upcoming read is the
 * block's failure (no fallback on a failure); a failed past read is too, never
 * an empty block. A cancelled card (004 EARS-21) is not an upcoming event the
 * capped block shows — it skips it — so an upcoming read holding only cancelled
 * cards falls back too. With neither upcoming nor ended events the upcoming
 * read's answer stands.
 */
export async function readNearestEvents(
  config: EventsStorefrontHostConfig,
  request: ReadRequest,
  /** 023 EARS-15 — read these events only, in both tenses. */
  clubs?: readonly string[],
): Promise<NearestEventsRead> {
  const read = (query: RawQueryRecord) =>
    clubs === undefined
      ? fetchEventsFeed(config, query, request)
      : fetchEventsFeed(config, query, request, undefined, clubs);
  const upcoming = await read(NEAREST_QUERY.upcoming);
  if (!upcoming.ok) return upcoming;
  const running = upcoming.value.cards.filter(
    (card) => card.state !== "cancelled",
  );
  if (
    !feedReadsEmpty({ cards: running, remaining: upcoming.value.remaining })
  ) {
    return { ok: true, value: { tense: "upcoming", page: upcoming.value } };
  }
  const past = await read(NEAREST_QUERY.past);
  if (!past.ok) return past;
  return past.value.cards.length > 0
    ? { ok: true, value: { tense: "past", page: past.value } }
    : { ok: true, value: { tense: "upcoming", page: upcoming.value } };
}

/** The nearest-events block from its read: the tense it shows, its heading scope and its capped feed. */
export async function NearestEventsBlock({
  config,
  read,
  registeredSlugs,
  specialties,
  kinds,
  request,
  retry,
  limit,
  clubs,
}: {
  config: EventsStorefrontHostConfig;
  read: NearestEventsRead;
  registeredSlugs: readonly string[];
  specialties: () => Promise<readonly SpecialtyChoice[]>;
  kinds: () => Promise<readonly KindTitle[]>;
  request: ReadRequest;
  retry: EventsBlockRetryAction;
  limit: number;
  /** The filter of `read`, for its «Повторить» (023 EARS-15). */
  clubs?: readonly string[];
}): Promise<ReactNode> {
  const tense: FeedTense = read.ok ? read.value.tense : "upcoming";
  return FeedBlock({
    config,
    query: NEAREST_QUERY[tense],
    read: read.ok ? { ok: true, value: read.value.page } : { ok: false },
    registeredSlugs,
    specialties,
    kinds,
    request,
    retry,
    limit,
    nearest: true,
    ...(clubs === undefined ? {} : { clubs }),
  });
}

/**
 * The home's nearest-events section (017 EARS-9, 029 EARS-7): the host heading
 * over the block, both under the tense the block shows.
 */
export async function NearestEventsSection({
  config,
  nearest,
  mine,
  specialties,
  kinds,
  request,
  retry,
  limit,
  heading,
  clubs,
}: {
  config: EventsStorefrontHostConfig;
  nearest: Promise<NearestEventsRead>;
  mine: Promise<BlockRead<readonly MyEventItem[] | null>>;
  specialties: Promise<readonly SpecialtyChoice[]>;
  kinds: Promise<readonly KindTitle[]>;
  request: ReadRequest;
  retry: EventsBlockRetryAction;
  limit: number;
  heading: ReactNode;
  clubs?: readonly string[];
}) {
  const [read, registered] = await Promise.all([nearest, mine]);
  const block = await NearestEventsBlock({
    config,
    read,
    registeredSlugs:
      registered.ok && registered.value
        ? registered.value.map((event) => event.slug)
        : [],
    specialties: () => specialties,
    kinds: () => kinds,
    request,
    retry,
    limit,
    ...(clubs === undefined ? {} : { clubs }),
  });
  return (
    <NearestEventsScope tense={read.ok ? read.value.tense : "upcoming"}>
      {heading}
      {block}
    </NearestEventsScope>
  );
}
