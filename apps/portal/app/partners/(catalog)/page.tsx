import type { Metadata } from "next";

import type { paths } from "@ds/api-client";
import { EVENT_PAGE_READ_TIMEOUT_MS } from "@ds/events-storefront/server";
import { PublicList } from "@ds/listing";
import { listMetadata, readPublicList } from "@ds/listing/server";
import {
  OrganisationEventCountsSchema,
  PUBLIC_ORGANISATION_LIST,
  type RawQueryRecord,
  forwardedHeaders,
} from "@ds/schemas";

import { requestOrigin } from "../../experts/request-origin";
import { confirmedSession } from "../confirmed-session";
import {
  type EventCounts,
  PARTNERS_LEAD,
  PARTNERS_PATH,
  PartnersEmpty,
  PartnersFrame,
  PartnersInvite,
  partnersList,
} from "../partners-list";

/**
 * 032 EARS-20…EARS-23, EARS-29, EARS-32 (#5007) — the partners catalogue
 * `academy.doctor.school/partners`: one public list read per request, drawn by
 * the list module (050) under the settings of `partners-list.tsx`, and for a
 * signed-in visitor one read of the event numbers of the whole catalogue.
 * Academy-only: the doctor storefront has no such route (EARS-28).
 *
 * The page and its `loading.tsx` stand in this route group: in `partners/` the
 * skeleton would wrap `[slug]` too and send `200` before its 404.
 */
export const dynamic = "force-dynamic";

const PARTNERS_READ = "/v1/public/organisations" satisfies keyof paths;
const EVENT_COUNTS_READ =
  "/v1/organisations/event-counts" satisfies keyof paths;

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** EARS-20 — the address without the search, the picks and the length. */
export async function generateMetadata(): Promise<Metadata> {
  const url = new URL(PARTNERS_PATH, await requestOrigin()).href;
  const about = { title: "Партнёры", description: PARTNERS_LEAD };
  return {
    ...about,
    ...listMetadata({ path: url }),
    openGraph: { type: "website", url, ...about },
  };
}

/**
 * EARS-29, EARS-32 — the event numbers of a signed-in visitor. A guest, a
 * session that the read refuses and a failed read all mean the same here: the
 * catalogue without the numbers.
 */
async function readEventCounts(): Promise<EventCounts | undefined> {
  const session = await confirmedSession();
  if (!session) return undefined;
  try {
    const res = await fetch(`${API_BASE}${EVENT_COUNTS_READ}`, {
      headers: forwardedHeaders(session),
      cache: "no-store",
      signal: AbortSignal.timeout(EVENT_PAGE_READ_TIMEOUT_MS),
    });
    if (!res.ok) return undefined;
    const { counts } = OrganisationEventCountsSchema.parse(await res.json());
    return new Map(counts.map(({ slug, eventCount }) => [slug, eventCount]));
  } catch {
    return undefined;
  }
}

export default async function PartnersPage({
  searchParams,
}: {
  searchParams: Promise<RawQueryRecord>;
}) {
  const [list, eventCounts] = await Promise.all([
    readPublicList(
      PUBLIC_ORGANISATION_LIST,
      partnersList(),
      { ...(await searchParams) },
      `${API_BASE}${PARTNERS_READ}`,
    ),
    readEventCounts(),
  ]);
  const nobody = list.read.ok && list.read.value.listTotal === 0;
  return (
    <PartnersFrame>
      <PublicList
        settings={partnersList(eventCounts)}
        {...list}
        empty={<PartnersEmpty />}
      />
      {nobody ? null : <PartnersInvite />}
    </PartnersFrame>
  );
}
