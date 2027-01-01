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
   * This tab asked for a broadcast that may still become the stream. Over once it has,
   * once the create was refused, and once the stream was changed: then the broadcast
   * leaves the stream alone (EARS-29), and the next such step is somebody else's.
   */
  const asked = useRef(false);

  const state = read && (read.broadcast?.state ?? "none");
  const before = useRef(state);
  useEffect(() => {
    // A card that opened on a ready broadcast has no news.
    if (state === "ready" && before.current && before.current !== "ready")
      void card.reload();
    if (state === "failed") asked.current = false;
    before.current = state;
    // Once for each change of the record.
  }, [state]);

  const shown = useRef(detail);
  useEffect(() => {
    const last = shown.current;
    shown.current = detail;
    const sameStream =
      last.streamConfig?.provider === detail.streamConfig?.provider &&
      last.streamConfig?.embedRef === detail.streamConfig?.embedRef;
    if (sameStream) return;
    if (asked.current && isStreamOfBroadcast(last, detail))
      card.wrote(last.version, detail);
    asked.current = false;
    // Whichever read brought the newer event, the page's own included.
  }, [detail]);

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
    } finally {
      const { data } = await refetch();
      if (data?.data.broadcast?.state === "failed") asked.current = false;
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
  };
}
