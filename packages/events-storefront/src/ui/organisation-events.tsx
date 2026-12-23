import { headers } from "next/headers";
import type { ReactNode } from "react";
import {
  EXPERT_PAST_BROADCASTS_FIRST,
  type RawQueryRecord,
  forwardedSessionFrom,
} from "@ds/schemas";
import { ExpertSection } from "@ds/design-system/blocks";
import { readShownCount } from "@ds/listing/server";

import type { EventPagesByAudience } from "../model/expert-broadcasts";
import {
  type OrganisationEventsRead,
  fetchOrganisationEvents,
} from "../server/organisation-events";
import { BlockFailed, EmptiedBlock, RecoveredBlock } from "./block-failed";
import { BlockRetry } from "./block-retry";
import { ExpertBroadcastGroups } from "./expert-broadcast-groups";

const HEADING_ID = "organisation-events";
/** The key of the section's length in the URL (050 EARS-21). */
const LENGTH = "events";

export interface OrganisationEventsProps {
  slug: string;
  /** The page the section stands on. */
  path: string;
  raw: RawQueryRecord;
  eventPages: EventPagesByAudience;
  /** The host's server action answering {@link retryOrganisationEvents}. */
  retry: () => Promise<ReactNode>;
}

const shown = (raw: RawQueryRecord) =>
  readShownCount(raw, EXPERT_PAST_BROADCASTS_FIRST, LENGTH);

/**
 * The read of the section. The host waits for it before it draws the page: a
 * refused session (`guest`) means the page of a guest, without this section, its
 * skeleton or its failure (032 EARS-29).
 */
export async function readOrganisationEvents({
  slug,
  raw,
}: Pick<
  OrganisationEventsProps,
  "slug" | "raw"
>): Promise<OrganisationEventsRead> {
  return fetchOrganisationEvents(
    slug,
    shown(raw),
    forwardedSessionFrom(await headers()),
  );
}

/**
 * 032 EARS-30 (#5006) — the section «Мероприятия» of the partner page for a
 * signed-in visitor, on the groups of an expert's broadcasts: nothing without an
 * event, and its own failure with «Повторить» when the read failed.
 */
export function OrganisationEventsSection({
  path,
  raw,
  eventPages,
  retry,
  read,
}: OrganisationEventsProps & {
  read: Exclude<OrganisationEventsRead, "guest">;
}) {
  if (read.ok && isEmpty(read)) return null;
  const section = (
    <ExpertSection heading="Мероприятия" headingId={HEADING_ID}>
      {read.ok ? (
        <ExpertBroadcastGroups
          page={read.value}
          path={path}
          raw={raw}
          name={LENGTH}
          count={shown(raw)}
          eventPages={eventPages}
        />
      ) : (
        <BlockFailed title="Не удалось загрузить мероприятия" />
      )}
    </ExpertSection>
  );
  return read.ok ? section : <BlockRetry retry={retry}>{section}</BlockRetry>;
}

/**
 * The section read again by «Повторить». The host confirms the session before it
 * calls this, as before the first read: a failed read does not tell a guest from
 * a signed-in visitor. `guest` — what stands for a session the read refuses.
 */
export async function retryOrganisationEvents(
  props: OrganisationEventsProps & { guest: ReactNode },
): Promise<ReactNode> {
  const { guest, ...section } = props;
  const read = await readOrganisationEvents(props);
  if (read === "guest") return guest;
  if (!read.ok) return <OrganisationEventsSection {...section} read={read} />;
  if (isEmpty(read)) return <EmptiedBlock message="Мероприятий нет" />;
  return (
    <RecoveredBlock labelledBy={HEADING_ID}>
      <OrganisationEventsSection {...section} read={read} />
    </RecoveredBlock>
  );
}

function isEmpty({
  value: { live, upcoming, past },
}: Extract<OrganisationEventsRead, { ok: true }>): boolean {
  return live.length + upcoming.length + past.length === 0;
}
