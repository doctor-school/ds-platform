"use client";

import type { RawQueryRecord } from "@ds/schemas";
import type { EventListItem } from "@ds/design-system/blocks";
import { WebinarCard } from "@ds/design-system/webinar-card";
import { type ListCard, PagedSection } from "@ds/listing";

import { FEED_COPY } from "../copy/feed-copy";
import {
  type EventPagesByAudience,
  type ExpertBroadcastsPage,
  expertBroadcastGroups,
} from "../model/expert-broadcasts";
import { useViewerZone } from "./use-viewer-zone";

/** 031 EARS-6 — the past broadcasts one press adds. */
const PAST_STEP = 10;

/** Flush with the screen edge on a phone, apart above it, as on the canvas. */
const LIST =
  "isolate m-0 -mx-4 flex list-none flex-col border-t-2 border-border p-0 layout:mx-0 layout:gap-6 layout:border-t-0";

function cardOf({
  id,
  groupKey: _groupKey,
  groupLabel: _groupLabel,
  ...card
}: EventListItem): ListCard {
  return { key: id, card: <WebinarCard {...card} singleTabStop /> };
}

/**
 * 031 EARS-4 / EARS-6 — «Сейчас», «Предстоящие» and «Прошедшие» on the shared
 * event card. Only the past ones are paged; their length is in the URL, under
 * `name` on a page with other paged sections (032 EARS-30, the partner page).
 */
export function ExpertBroadcastGroups({
  page,
  path,
  raw,
  name,
  count,
  eventPages,
}: {
  page: ExpertBroadcastsPage;
  path: string;
  raw: RawQueryRecord;
  name?: string;
  count: number;
  eventPages: EventPagesByAudience;
}) {
  const viewerZone = useViewerZone();
  const groups = expertBroadcastGroups(page, {
    viewerZone,
    eventPages,
    copy: FEED_COPY,
  });
  return (
    <div className="flex flex-col gap-7 layout:gap-10">
      {groups.map(({ key, label, items }) => (
        <div key={key} data-expert-broadcasts={key}>
          <div className="mb-3 flex layout:mb-5">
            <h3 className="m-0 border-b-2 border-border pb-2 text-base font-extrabold tracking-title text-foreground">
              {label}
            </h3>
          </div>
          {key === "past" ? (
            <PagedSection
              path={path}
              raw={raw}
              {...(name === undefined ? {} : { name })}
              count={count}
              step={PAST_STEP}
              total={page.pastTotal}
              items={items.map(cardOf)}
              className={LIST}
              note={
                items.length < page.pastTotal
                  ? `Показаны ${items.length} из ${page.pastTotal}`
                  : undefined
              }
            />
          ) : (
            <ul role="list" className={LIST}>
              {items.map(cardOf).map(({ key: id, card }) => (
                <li key={id} className="grid min-w-0">
                  {card}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
