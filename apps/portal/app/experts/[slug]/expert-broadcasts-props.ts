import type { ExpertBroadcastsProps } from "@ds/events-storefront/expert-broadcasts";
import type { RawQueryRecord } from "@ds/schemas";
import { readSiblingOrigin } from "@ds/storefront-shell/sibling-origin";

import { ACADEMY_EVENTS_STOREFRONT } from "../../../lib/events-storefront.host-config";
import { expertPath } from "./expert-metadata";

/** Both event routes: an event opens on the site of its audience (031 EARS-5). */
export function eventPages(): ExpertBroadcastsProps["eventPages"] {
  return {
    doctors: `${readSiblingOrigin(process.env, "academy")}/events`,
    experts: ACADEMY_EVENTS_STOREFRONT.routes.eventPage,
  };
}

/** What the Academy passes to the section «Эфиры»: its page and both event routes (031 EARS-5). */
export function broadcastsProps({
  slug,
  raw,
}: {
  slug: string;
  raw: RawQueryRecord;
}): Omit<ExpertBroadcastsProps, "retry"> {
  return {
    slug,
    path: expertPath(slug),
    raw,
    eventPages: eventPages(),
  };
}
