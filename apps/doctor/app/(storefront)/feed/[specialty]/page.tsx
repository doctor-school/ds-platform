import type { ReactNode } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { EventGoneNotice } from "@ds/auth-flow/landing-notice";
import type { FeedBlock, FeedBlockKind } from "@ds/schemas";
import { SpecialtyEventsBlock } from "@ds/events-storefront/feed";

import { SpecialtyFeedAdjacentBlock } from "@/components/specialty-feed-adjacent-block";
import { SpecialtyFeedHeader } from "@/components/specialty-feed-header";
import { SpecialtyFeedLessonsBlock } from "@/components/specialty-feed-lessons-block";
import { SpecialtyFeedSchoolsBlock } from "@/components/specialty-feed-schools-block";
import { SpecialtyFeedValueBlock } from "@/components/specialty-feed-value-block";
import { DOCTOR_AUTH_FLOW } from "@/lib/auth-flow.host-config";
import { DOCTOR_EVENTS_STOREFRONT } from "@/lib/events-storefront.host-config";
import { fetchSpecialtyFeed } from "@/lib/specialty-feed";
import { resolveRememberedSpecialty } from "@/lib/specialty-choice";
import { retryDoctorEventsBlock } from "../../events/retry-block-action";
import { retryDoctorAdjacentBlock } from "./retry-adjacent-action";
import { retryDoctorLessonsBlock } from "./retry-lessons-action";
import { retryDoctorSchoolsBlock } from "./retry-schools-action";

/**
 * 018 EARS-1 (#1496) — `doctor.school/feed/<specialty>`, the specialty feed: a
 * PAGE inside 017's shell layout (`app/(storefront)/layout.tsx`), which renders
 * the header, navigation and footer; the feed defines none of its own.
 *
 * The page renders the breadcrumbs and the specialty heading, then exactly the
 * blocks the api's `SpecialtyFeed` envelope lists, in its order (LD-1): a
 * content type that is not connected is not in the envelope, so there is no
 * heading, placeholder or empty shell for it here. Connected today: the
 * nearest events (EARS-4), the schools and courses (EARS-5, right after the
 * events), the lesson of the day (EARS-6), «Зачем это мне» (EARS-7, carried by
 * the envelope itself) and the adjacent areas (EARS-8, last, read on their
 * own); every further block plugs
 * into {@link BLOCK_RENDERERS} — the record is exhaustive over the connected kinds,
 * so connecting a kind in `@ds/schemas` without its renderer fails the build.
 *
 * The specialty is the PATH: the page is about that specialty whatever this
 * visitor remembers. A path naming no member of the book is the route's
 * not-found state.
 */
export const dynamic = "force-dynamic";

const BLOCK_RENDERERS: Record<
  FeedBlockKind,
  (specialtyCode: string, block: FeedBlock) => ReactNode
> = {
  events: (specialtyCode) => (
    <SpecialtyEventsBlock
      config={DOCTOR_EVENTS_STOREFRONT}
      retry={retryDoctorEventsBlock}
      specialtyCode={specialtyCode}
    />
  ),
  schools: (specialtyCode) => (
    <SpecialtyFeedSchoolsBlock
      retry={retryDoctorSchoolsBlock}
      specialtyCode={specialtyCode}
    />
  ),
  lessons: (specialtyCode) => (
    <SpecialtyFeedLessonsBlock
      retry={retryDoctorLessonsBlock}
      specialtyCode={specialtyCode}
    />
  ),
  value: (_specialtyCode, block) =>
    block.kind === "value" ? <SpecialtyFeedValueBlock block={block} /> : null,
  adjacent: (specialtyCode) => (
    <SpecialtyFeedAdjacentBlock
      retry={retryDoctorAdjacentBlock}
      specialtyCode={specialtyCode}
    />
  ),
};

export default async function SpecialtyFeedPage({
  params,
  searchParams,
}: {
  params: Promise<{ specialty: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { specialty } = await params;
  const query = await searchParams;
  const requestHeaders = await headers();
  const [read, remembered] = await Promise.all([
    fetchSpecialtyFeed(specialty, requestHeaders),
    resolveRememberedSpecialty(requestHeaders),
  ]);
  if (read.kind === "not-found") notFound();
  const { feed } = read;

  return (
    <div
      className="pb-16 layout:pb-24"
      data-surface="specialty-feed"
      data-testid="specialty-feed"
    >
      <SpecialtyFeedHeader
        actor={remembered.actor}
        initialChoice={remembered.choice}
        specialty={feed.specialty}
      />
      {/* 021 EARS-10 (amendment 2026-11-11) — the LD-4 landing of a remembered
          specialty: the one-time event-gone notice is the first element of the
          content column, below the hero band, framed by the blocks' own
          container and rhythm (`SpecialtyEventsBlock`, the value block). */}
      <EventGoneNotice
        config={DOCTOR_AUTH_FLOW}
        landing="specialtyFeed"
        searchParams={query}
        frame={(notice) => (
          <div className="mt-12 px-4 layout:mt-20 layout:px-12">
            <div className="mx-auto w-full max-w-content">{notice}</div>
          </div>
        )}
      />
      {feed.blocks.map((block) => (
        <div data-feed-block-slot={block.kind} key={block.kind}>
          {BLOCK_RENDERERS[block.kind](feed.specialty.code, block)}
        </div>
      ))}
    </div>
  );
}
