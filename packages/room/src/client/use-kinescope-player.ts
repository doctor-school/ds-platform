"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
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
import { streamIsOver } from "./hls-playlist";
import type { StreamForNewPlayer } from "./use-room-stream";

export interface KinescopePlayerControl {
  readonly state: KinescopePlayerState;
  /** What the current player is created from; null while there is no player. */
  readonly source: RoomStream | null;
  /** The current player named the HLS address of its media. */
  readonly heardSource: (player: number, masterSource: string | null) => void;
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
  const { status, player, phase, playing, paused, attempt, waitFrom, fresh } =
    state;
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

  // EARS-24 — a finished stream looks like a viewer's pause, so its playlist is
  // read: at the pause and then again and again while nothing plays.
  const media = useRef<{ player: number; masterSource: string } | null>(null);
  const heardSource = useCallback(
    (from: number, masterSource: string | null) => {
      if (masterSource) media.current = { player: from, masterSource };
    },
    [],
  );
  const still = status === "playing" && !playing;
  useEffect(() => {
    if (!still) return;
    const gone = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      const source = media.current;
      const over =
        source?.player === player &&
        (await streamIsOver(source.masterSource, gone.signal));
      if (gone.signal.aborted) return;
      if (over) dispatch({ type: "ended", player });
      else lookLater();
    };
    const lookLater = (): void => {
      timer = setTimeout(
        () => void look(),
        KINESCOPE_WAITING_RECREATE_MS +
          Math.random() * KINESCOPE_WAITING_RECREATE_SPREAD_MS,
      );
    };
    // A start is still for a moment too: only a pause is looked at at once.
    if (paused) void look();
    else lookLater();
    return () => {
      gone.abort();
      clearTimeout(timer);
    };
  }, [still, paused, player]);

  useEffect(() => {
    if (status !== "retrying") return;
    const timer = setTimeout(
      () => dispatch({ type: "retry" }),
      PLAYER_RETRY_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [status, attempt]);

  const restart = useCallback(() => dispatch({ type: "restart" }), []);
  return { state, source, heardSource, dispatch, restart };
}
