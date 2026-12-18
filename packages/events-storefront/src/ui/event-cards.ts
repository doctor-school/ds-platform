"use client";

import type { DoctorEventCard } from "@ds/schemas";
import type { WebinarCardProps } from "@ds/design-system";

import { adaptDoctorEventCard } from "../adapters";
import { FEED_COPY } from "../copy/feed-copy";
import type { EventsStorefrontHostConfig } from "../host-config";
import { buildFeedItems } from "../model/feed";
import { useViewerZone } from "./use-viewer-zone";

/**
 * The feed's card props of doctor event cards another surface carries outside a
 * feed (024 EARS-60: the events of a lesson), by event id: the one adapter and
 * the one projection of the events feed, in the viewer's zone, so an event reads
 * the same there as on the events page. A passed card comes back as the past card.
 */
export function useEventCards(
  cards: readonly DoctorEventCard[],
  {
    registeredSlugs,
    routes,
  }: {
    registeredSlugs: readonly string[];
    routes: Pick<EventsStorefrontHostConfig["routes"], "eventPage">;
  },
): ReadonlyMap<string, WebinarCardProps> {
  const viewerZone = useViewerZone();
  return new Map(
    buildFeedItems(cards.map(adaptDoctorEventCard), {
      tense: "upcoming",
      viewerZone,
      registeredSlugs: new Set(registeredSlugs),
      routes,
      copy: FEED_COPY,
    }).map(({ id, groupKey: _key, groupLabel: _label, ...card }) => [id, card]),
  );
}
