import { headers } from "next/headers";
import type { ReactNode } from "react";
import { EXPERT_PAST_BROADCASTS_FIRST, type RawQueryRecord } from "@ds/schemas";
import { ExpertSection } from "@ds/design-system/blocks";
import { readShownCount } from "@ds/listing/server";

import type {
  EventPagesByAudience,
  ExpertBroadcastsPage,
} from "../model/expert-broadcasts";
import type { BlockRead } from "../model/feed";
import { readRequestFrom } from "../server";
import { fetchExpertBroadcasts } from "../server/expert-broadcasts";
import { BlockFailed, EmptiedBlock, RecoveredBlock } from "./block-failed";
import { BlockRetry } from "./block-retry";
import { ExpertBroadcastGroups } from "./expert-broadcast-groups";

const HEADING_ID = "expert-broadcasts";

export interface ExpertBroadcastsProps {
  slug: string;
  /** The page the section stands on; the length of the past ones is in its URL. */
  path: string;
  raw: RawQueryRecord;
  eventPages: EventPagesByAudience;
  /** The host's server action answering {@link retryExpertBroadcasts}. */
  retry: () => Promise<ReactNode>;
}

/**
 * 031 EARS-3…EARS-6, EARS-8 (#4827) — the section «Эфиры» of the expert page
 * over its own read: nothing without a broadcast, and its own failure with
 * «Повторить» when the read fails.
 */
export async function ExpertBroadcastsSection(props: ExpertBroadcastsProps) {
  return <Section {...props} read={await read(props)} />;
}

/** The same section read again by «Повторить», with focus kept on it. */
export async function retryExpertBroadcasts(
  props: ExpertBroadcastsProps,
): Promise<ReactNode> {
  const answer = await read(props);
  if (!answer.ok) return <Section {...props} read={answer} />;
  if (isEmpty(answer.value)) return <EmptiedBlock message="Эфиров нет" />;
  return (
    <RecoveredBlock labelledBy={HEADING_ID}>
      <Section {...props} read={answer} />
    </RecoveredBlock>
  );
}

async function read({ slug, raw }: ExpertBroadcastsProps) {
  return fetchExpertBroadcasts(
    slug,
    readShownCount(raw, EXPERT_PAST_BROADCASTS_FIRST),
    readRequestFrom(await headers()),
  );
}

function isEmpty({ live, upcoming, past }: ExpertBroadcastsPage): boolean {
  return live.length + upcoming.length + past.length === 0;
}

function Section({
  path,
  raw,
  eventPages,
  retry,
  read,
}: ExpertBroadcastsProps & { read: BlockRead<ExpertBroadcastsPage> }) {
  if (read.ok && isEmpty(read.value)) return null;
  const section = (
    <ExpertSection kicker="Участие" heading="Эфиры" headingId={HEADING_ID}>
      {read.ok ? (
        <ExpertBroadcastGroups
          page={read.value}
          path={path}
          raw={raw}
          count={readShownCount(raw, EXPERT_PAST_BROADCASTS_FIRST)}
          eventPages={eventPages}
        />
      ) : (
        <BlockFailed title="Не удалось загрузить эфиры" />
      )}
    </ExpertSection>
  );
  return read.ok ? section : <BlockRetry retry={retry}>{section}</BlockRetry>;
}
