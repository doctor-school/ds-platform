"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCustom, useCustomMutation } from "@refinedev/core";
import type { EventAdminDetail, KinescopeBroadcastRead } from "@ds/schemas";
import {
  isStreamOfBroadcast,
  kinescopeBroadcastUrl,
  kinescopeRefetchInterval,
} from "@/lib/kinescope-broadcast";
import type { EventCard } from "@/lib/use-event-card";
import type { TaxonomyHttpError } from "@/providers/data-provider";

export interface KinescopeBroadcastCard {
  /** The record as the api knows it; `undefined` until the first answer. */
  read: KinescopeBroadcastRead | undefined;
  /** The first read failed. */
  failed: boolean;
  /** A command of this tab is under way. */
  pending: "create" | "check" | null;
  /** «Создать трансляцию» and «Повторить»; rejects with the refusal. */
  create: (version: number) => Promise<void>;
  /** «Проверить сейчас»; rejects with the refusal. */
  check: () => Promise<void>;
  refresh: () => Promise<void>;
  /** This tab saved the stream itself: the broadcast it asked for leaves it alone. */
  streamSaved: () => void;
}

/**
 * 007 EARS-30 — the record of the event's broadcast. When it became `ready` under this
 * card, by a command of this tab or by the sweep, the event is read again: its stream
 * may have changed with it. Where this tab asked for the broadcast, that change is its
 * own write (EARS-25), so an unsaved edit of the page stays good.
 */
export function useKinescopeBroadcast(
  detail: EventAdminDetail,
  card: EventCard,
): KinescopeBroadcastCard {
  const { query } = useCustom<KinescopeBroadcastRead>({
    url: kinescopeBroadcastUrl(detail.id),
    method: "get",
    queryOptions: {
      staleTime: 0,
      gcTime: 0,
      refetchInterval: ({ state }) =>
        kinescopeRefetchInterval(state.data?.data),
    },
  });
  const { mutateAsync } = useCustomMutation();
  const read = query.data?.data;
  const [pending, setPending] = useState<"create" | "check" | null>(null);
  const sending = useRef(false);

  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  // The close and the cancellation finish the broadcast (EARS-33).
  const known = read !== undefined;
  useEffect(() => {
    if (known) void refresh();
    // Only a change of the event's state asks for this read.
  }, [detail.state]);

  /**
   * This tab asked for a broadcast that may still become the stream: its create or its
   * check was not refused, it saved no stream since, and the record is `creating`, or
   * `ready` and the event not read since. Past that the broadcast leaves the stream alone (EARS-29), and the next
   * step to Kinescope is somebody else's.
   */
  const asked = useRef(false);
  const shown = useRef(detail);
  function takeOwnStep(after: EventAdminDetail) {
    if (asked.current && isStreamOfBroadcast(shown.current, after))
      card.wrote(shown.current.version, after);
    asked.current = false;
  }
  useEffect(() => {
    const before = shown.current.streamConfig;
    const now = detail.streamConfig;
    // Whichever read brought the newer event, the page's own included.
    if (
      before?.provider !== now?.provider ||
      before?.embedRef !== now?.embedRef
    )
      takeOwnStep(detail);
    shown.current = detail;
  }, [detail]);

  const state = read && (read.broadcast?.state ?? "none");
  const before = useRef(state);
  useEffect(() => {
    // A card that opened on a ready broadcast has no news.
    if (state === "ready" && before.current && before.current !== "ready")
      void card.readAgain().then((after) => {
        if (after) takeOwnStep(after);
      });
    if (state === "failed") asked.current = false;
    before.current = state;
    // Once for each change of the record.
  }, [state]);

  async function command(
    kind: "create" | "check",
    path: string,
    version?: number,
  ): Promise<void> {
    // A ref: two presses can arrive before the button renders as loading.
    if (sending.current) return;
    sending.current = true;
    asked.current = true;
    setPending(kind);
    try {
      await mutateAsync({
        url: kinescopeBroadcastUrl(detail.id, path),
        method: "post",
        values: {},
        meta: version === undefined ? {} : { version },
      });
    } catch (refusal) {
      // A refusal of the api, unlike a lost answer, means that nothing was asked.
      const { statusCode } = refusal as TaxonomyHttpError;
      if (statusCode >= 400 && statusCode < 500) asked.current = false;
      throw refusal;
    } finally {
      const { data } = await refetch();
      const now = data?.data.broadcast?.state;
      if (now !== "creating" && now !== "ready") asked.current = false;
      sending.current = false;
      setPending(null);
    }
  }

  return {
    read,
    failed: query.isError && !read,
    pending,
    create: (version) => command("create", "", version),
    check: () => command("check", "/check"),
    refresh,
    streamSaved: () => {
      asked.current = false;
    },
  };
}
