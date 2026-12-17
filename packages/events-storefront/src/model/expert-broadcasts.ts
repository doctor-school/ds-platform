import type { EventAudience } from "@ds/schemas";
import type { EventListItem } from "@ds/design-system/blocks";

import type { FeedCopy } from "../copy/feed-copy";
import { type EventsFeedCard, buildFeedItems } from "./feed";

/** 031 EARS-3 — a broadcast of the expert: the feed card and whose it is. */
export interface ExpertBroadcastCard extends EventsFeedCard {
  readonly audience: EventAudience;
}

/** The read `GET /v1/public/experts/{slug}/broadcasts`, mapped. */
export interface ExpertBroadcastsPage {
  readonly live: readonly ExpertBroadcastCard[];
  readonly upcoming: readonly ExpertBroadcastCard[];
  /** The shown extent of the past ones, the most recent first. */
  readonly past: readonly ExpertBroadcastCard[];
  /** The number of all past ones. */
  readonly pastTotal: number;
}

/** The base address of the event pages of each audience's site (031 EARS-5). */
export type EventPagesByAudience = Readonly<Record<EventAudience, string>>;

export interface ExpertBroadcastGroup {
  readonly key: "live" | "upcoming" | "past";
  readonly label: string;
  readonly items: readonly EventListItem[];
}

/** The mark of a broadcast for doctors among those of the Academy. */
const FOR_DOCTORS = "Для врачей";

/**
 * 031 EARS-4 / EARS-5 — the groups of the section «Эфиры», each only when it
 * has a broadcast, on the feed's own card. A past broadcast with nothing to
 * play carries no recording line: the page neither promises nor states an
 * absence (031 design D9).
 */
export function expertBroadcastGroups(
  page: ExpertBroadcastsPage,
  {
    viewerZone,
    eventPages,
    copy,
  }: {
    viewerZone: string;
    eventPages: EventPagesByAudience;
    copy: FeedCopy;
  },
): ExpertBroadcastGroup[] {
  const group = (
    key: ExpertBroadcastGroup["key"],
    label: string,
    cards: readonly ExpertBroadcastCard[],
  ): ExpertBroadcastGroup => ({
    key,
    label,
    items: buildFeedItems(
      cards.map((card) =>
        card.audience === "doctors"
          ? {
              ...card,
              specialties: [FOR_DOCTORS, ...(card.specialties ?? [])],
            }
          : card,
      ),
      {
        tense: key === "past" ? "past" : "upcoming",
        viewerZone,
        registeredSlugs: new Set(),
        routes: (card) => ({ eventPage: eventPages[card.audience] }),
        group: { key, label },
        omitMissingRecording: true,
        dateWithYear: true,
        copy,
      },
    ),
  });
  return [
    group("live", "Сейчас", page.live),
    group("upcoming", "Предстоящие", page.upcoming),
    group("past", "Прошедшие", page.past),
  ].filter(({ items }) => items.length > 0);
}
