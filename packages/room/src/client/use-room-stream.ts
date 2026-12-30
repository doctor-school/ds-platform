"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomConfig, RoomStream } from "@ds/schemas";

import { KINESCOPE_TOKEN_MIN_LEFT_MS } from "../model/kinescope-player-state";
import { provesRoomClosed, RoomApiError } from "./room-api";

/**
 * What a player about to be created gets: the stream with a token to use, or
 * why there is none — `failed` (try again later) or `none` (the room is leaving,
 * or another player takes this one's place).
 */
export type StreamForNewPlayer = RoomStream | "failed" | "none";

export interface RoomStreamState {
  /** The stream the room plays. Its token may be an old one: ask for a new player's. */
  readonly stream: RoomStream | null;
  readonly streamForNewPlayer: () => Promise<StreamForNewPlayer>;
}

interface HeldStream {
  readonly stream: RoomStream | null;
  /** On the monotonic clock of the page, so the viewer's own clock has no say. */
  readonly usableUntil: number;
  /** A token just read is used as it is, or one shorter than the margin would be read for ever. */
  used: boolean;
}

function hold(stream: RoomStream | null): HeldStream {
  const token = stream?.viewerToken;
  return {
    stream,
    usableUntil: token
      ? performance.now() +
        token.expiresInSec * 1000 -
        KINESCOPE_TOKEN_MIN_LEFT_MS
      : Infinity,
    used: false,
  };
}

/**
 * 006 EARS-22 — the stream of the room and the token its next player is created
 * with. There is no timer: the time left is looked at only when a player is about
 * to be created, so a token that ends never touches a player that plays.
 */
export function useRoomStream({
  stream: granted,
  readRoom,
  onRoomClosed,
  onAccessRefused,
}: {
  stream: RoomStream | null;
  readRoom: () => Promise<RoomConfig>;
  /** The refusal proved the event over (EARS-7). */
  onRoomClosed: () => void;
  /** Any other refusal of the gate (EARS-6). */
  onAccessRefused: () => void;
}): RoomStreamState {
  const [first] = useState(() => hold(granted));
  const held = useRef(first);
  const [stream, setStream] = useState(granted);
  const inputs = useRef({ readRoom, onRoomClosed, onAccessRefused });
  useEffect(() => {
    inputs.current = { readRoom, onRoomClosed, onAccessRefused };
  }, [readRoom, onRoomClosed, onAccessRefused]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const streamForNewPlayer =
    useCallback(async (): Promise<StreamForNewPlayer> => {
      const now = held.current;
      if (now.stream && (!now.used || performance.now() <= now.usableUntil)) {
        now.used = true;
        return now.stream;
      }
      try {
        const { stream: read } = await inputs.current.readRoom();
        const fresh = hold(read);
        held.current = fresh;
        if (
          !read ||
          read.provider !== now.stream?.provider ||
          read.embedRef !== now.stream.embedRef
        ) {
          setStream(read);
          return "none";
        }
        fresh.used = true;
        return read;
      } catch (error) {
        if (provesRoomClosed(error)) {
          if (mounted.current) inputs.current.onRoomClosed();
          return "none";
        }
        if (
          error instanceof RoomApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          if (mounted.current) inputs.current.onAccessRefused();
          return "none";
        }
        return "failed";
      }
    }, []);

  return { stream, streamForNewPlayer };
}
