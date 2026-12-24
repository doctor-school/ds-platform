"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useCustom } from "@refinedev/core";
import type {
  EventAdminDetail,
  EventPollAdmin,
  EventPollAdminList,
} from "@ds/schemas";
import { pollsRefetchInterval } from "@/lib/event-polls";
import { eventPollsUrl } from "@/providers/data-provider";

export interface EventPollsRead {
  polls: EventPollAdmin[];
  /** The last read failed; `polls` is what the one before it answered. */
  stale: boolean;
  /** The server's time now, in ms: its last answer plus the time since. */
  serverNow: () => number;
  /** Read again; settles when the answer (or the failure) is in. */
  refresh: () => Promise<void>;
}

/**
 * 052 EARS-12 — the polls of the event card, or `null` where the card offers
 * none: a legacy event, the switch off (EARS-14), no answer yet or a refused
 * one. The card itself does not depend on this read.
 *
 * `refetchInterval` pauses in a hidden tab, and TanStack Query never starts an
 * interval read while another is in flight.
 */
export function useEventPolls(
  eventId: string,
  event: EventAdminDetail | undefined,
  onEventEnded: () => void,
): EventPollsRead | null {
  const { query } = useCustom<EventPollAdminList>({
    url: eventPollsUrl.collection(eventId),
    method: "get",
    queryOptions: {
      enabled: event?.origin === "platform",
      // The numbers of an earlier visit are never the current ones.
      staleTime: 0,
      gcTime: 0,
      refetchInterval: ({ state }) => pollsRefetchInterval(state.data?.data),
    },
  });
  const list = query.data?.data;

  // The device's clock may be wrong or be set while the poll runs, so only the
  // monotonic time since the answer is added to the server's own time.
  const answered = useMemo(
    () => list && { at: performance.now(), server: Date.parse(list.serverNow) },
    [list],
  );
  const serverNow = useCallback(
    () => (answered ? answered.server + performance.now() - answered.at : 0),
    [answered],
  );

  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  // A command of the lifecycle bar may have closed the open poll (EARS-4).
  const state = event?.state;
  const known = list !== undefined;
  useEffect(() => {
    if (known) void refresh();
    // Only a change of the event's state asks for this read.
  }, [state]);

  // The other way round: somebody else ended the event, and the polls know first.
  const endedAt =
    state === "live"
      ? list?.polls.find((poll) => poll.closedBy === "event_end")?.closedAt
      : undefined;
  useEffect(() => {
    if (endedAt) onEventEnded();
    // Once for each such closing.
  }, [endedAt]);

  if (!list?.enabled) return null;
  return { polls: list.polls, stale: query.isError, serverNow, refresh };
}
