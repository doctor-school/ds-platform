"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCustom, useCustomMutation } from "@refinedev/core";
import type { EventAdminDetail, KinescopeBroadcastRead } from "@ds/schemas";
import {
  kinescopeBroadcastUrl,
  kinescopeRefetchInterval,
} from "@/lib/kinescope-broadcast";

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
 * 007 EARS-30 — the record of the event's broadcast. `onReady` runs when it became
 * `ready` under this card, by a command of this tab or by the sweep: the stream of
 * the event may have changed with it.
 */
export function useKinescopeBroadcast(
  detail: EventAdminDetail,
  onReady: () => void,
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

  const state = read && (read.broadcast?.state ?? "none");
  const before = useRef(state);
  useEffect(() => {
    // A card that opened on a ready broadcast has no news.
    if (state === "ready" && before.current && before.current !== "ready")
      onReady();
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
    setPending(kind);
    try {
      await mutateAsync({
        url: kinescopeBroadcastUrl(detail.id, path),
        method: "post",
        values: {},
        meta: version === undefined ? {} : { version },
      });
    } finally {
      await refresh();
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
