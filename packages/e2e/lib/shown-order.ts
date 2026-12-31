import type { Page } from "@playwright/test";

import { shownZoneOf } from "./month-pills.js";

/** What the order of an event list depends on, as the public reads give it. */
export interface ShownCard {
  id: string;
  startsAt: string;
  state: string;
  format: string;
  venueTimeZone: string | null;
}

/** The zone of the browser: the one an online or hybrid time is shown in (004 EARS-12). */
export const viewerZoneOf = (page: Page): Promise<string> =>
  page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);

/** The wall clock a card shows to a viewer (Moscow's on the server), or in its city in person (004 EARS-12). */
export function shownTimeOf(
  card: Pick<ShownCard, "startsAt" | "format" | "venueTimeZone">,
  viewerZone?: string,
): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: shownZoneOf(
      { participationFormat: card.format, venueTimeZone: card.venueTimeZone },
      viewerZone,
    ),
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(card.startsAt));
}

/**
 * The order of the cards on a page. The read orders them as Moscow sees them;
 * the page orders them again by what its viewer sees (004 EARS-12 «Order inside
 * a day»): the shown day, live events first, the shown time, the instant, the
 * id. «Прошедшие» is the exact reverse.
 */
export function orderedForViewer<Card extends ShownCard>(
  cards: readonly Card[],
  viewerZone: string,
  past = false,
): Card[] {
  const ordered = cards
    .map((card) => {
      const [day, time] = shownTimeOf(card, viewerZone).split(" ");
      const live = card.state === "live" ? 0 : 1;
      return { card, key: [day, live, time, card.startsAt, card.id].join(" ") };
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ card }) => card);
  return past ? ordered.reverse() : ordered;
}
