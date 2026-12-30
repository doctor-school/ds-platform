"use client";

import { useCallback, useEffect, useReducer, useState } from "react";
import type { RoomStream } from "@ds/schemas";

import {
  INITIAL_KINESCOPE_STATE,
  KINESCOPE_RETRIES_BACK_MS,
  KINESCOPE_WAITING_AFTER_MS,
  KINESCOPE_WAITING_RECREATE_MS,
  KINESCOPE_WAITING_RECREATE_SPREAD_MS,
  kinescopeReducer,
  type KinescopeAction,
  type KinescopePlayerState,
} from "../model/kinescope-player-state";
import { PLAYER_RETRY_DELAY_MS } from "../model/room-player-state";
import type { StreamForNewPlayer } from "./use-room-stream";

export interface KinescopePlayerControl {
  readonly state: KinescopePlayerState;
  /** What the current player is created from; null while there is no player. */
  readonly source: RoomStream | null;
  readonly dispatch: (action: KinescopeAction) => void;
  readonly restart: () => void;
}

/**
 * 006 EARS-22…EARS-24 — the timers of {@link kinescopeReducer} and the stream of
 * every new player. `createBudgetMs` is the time a mounted player has to answer:
 * the API's own budget starts only after its script has loaded.
 */
export function useKinescopePlayer({
  streamForNewPlayer,
  createBudgetMs,
}: {
  streamForNewPlayer: (fresh: boolean) => Promise<StreamForNewPlayer>;
  createBudgetMs: number;
}): KinescopePlayerControl {
  const [state, dispatch] = useReducer(
    kinescopeReducer,
    INITIAL_KINESCOPE_STATE,
  );
  const { status, player, phase, playing, attempt, waitFrom, fresh } = state;
  const [mounted, setMounted] = useState<{
    player: number;
    stream: RoomStream;
  } | null>(null);

  const creating = phase === "creating";
  useEffect(() => {
    if (!creating) return;
    let gone = false;
    void streamForNewPlayer(fresh).then((stream) => {
      // `none`: the room itself is changing, and this player with it.
      if (gone || stream === "none") return;
      if (stream === "failed") dispatch({ type: "failed", player });
      else setMounted({ player, stream });
    });
    return () => {
      gone = true;
    };
  }, [creating, player, fresh, streamForNewPlayer]);

  const source =
    phase !== "none" && mounted?.player === player ? mounted.stream : null;

  const unanswered = creating && source !== null;
  useEffect(() => {
    if (!unanswered) return;
    const timer = setTimeout(
      () => dispatch({ type: "failed", player }),
      createBudgetMs,
    );
    return () => clearTimeout(timer);
  }, [unanswered, player, createBudgetMs]);

  useEffect(() => {
    if (status !== "answered") return;
    const timer = setTimeout(
      () => dispatch({ type: "unsettled" }),
      KINESCOPE_WAITING_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [status, player]);

  // Armed at the answer, not at the plate: the interval counts from the answer.
  const nextDue = !creating && (status === "answered" || status === "waiting");
  useEffect(() => {
    if (!nextDue) return;
    const timer = setTimeout(
      () => dispatch({ type: "recreate" }),
      // So that a full room does not create its players at the same moment.
      KINESCOPE_WAITING_RECREATE_MS +
        Math.random() * KINESCOPE_WAITING_RECREATE_SPREAD_MS,
    );
    return () => clearTimeout(timer);
  }, [nextDue, waitFrom]);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(
      () => dispatch({ type: "steady" }),
      KINESCOPE_RETRIES_BACK_MS,
    );
    return () => clearTimeout(timer);
  }, [playing, player]);

  useEffect(() => {
    if (status !== "retrying") return;
    const timer = setTimeout(
      () => dispatch({ type: "retry" }),
      PLAYER_RETRY_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [status, attempt]);

  const restart = useCallback(() => dispatch({ type: "restart" }), []);
  return { state, source, dispatch, restart };
}
