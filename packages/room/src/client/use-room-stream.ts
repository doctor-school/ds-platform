"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RoomConfig, RoomStream } from "@ds/schemas";

import {
  KINESCOPE_TOKEN_MIN_LEFT_MS,
  ROOM_QUESTION_SPREAD_MS,
} from "../model/kinescope-player-state";
import type { RoomStatusProbeAnswer } from "../model/room-player-state";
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
  /**
   * 006 EARS-25 — `stream` took the place of another one, or of none, while the
   * room was open. `false` for the stream of the entry.
   */
  readonly replaced: boolean;
  /** `fresh` — read the room whatever token is held. */
  readonly streamForNewPlayer: (fresh?: boolean) => Promise<StreamForNewPlayer>;
  /**
   * 006 EARS-26 — is the room still open? Asked by a read of it, not by a beat: a
   * beat sent for the player's sake may add a minute of attendance.
   */
  readonly askRoomStatus: () => Promise<RoomStatusProbeAnswer>;
  /** 006 EARS-25 — the version a message or a heartbeat answer named. Stable. */
  readonly versionHeard: (version: number) => void;
}

/** The longest wait before a failed catch-up is tried again, without the spread. */
const CATCH_UP_BACKOFF_MAX_MS = 30_000;

interface HeldStream {
  readonly stream: RoomStream | null;
  /** 006 EARS-25 — the version of `stream`. */
  readonly version: number;
  /** On the monotonic clock of the page, so the viewer's own clock has no say. */
  readonly usableUntil: number;
  /** A token just read is used as it is, or one shorter than the margin would be read for ever. */
  used: boolean;
}

function hold(stream: RoomStream | null, version: number): HeldStream {
  const token = stream?.viewerToken;
  return {
    stream,
    version,
    usableUntil: token
      ? performance.now() +
        token.expiresInSec * 1000 -
        KINESCOPE_TOKEN_MIN_LEFT_MS
      : Infinity,
    used: false,
  };
}

/**
 * The tokens that came with this page load and have had their room. A room
 * mounted again with the same props (Back inside the site) got its token nobody
 * knows how long ago, so it is not trusted.
 */
const pageTokens = new Set<string>();

/** For tests: each is a page load of its own. */
export const forgetPageTokens = () => pageTokens.clear();

function holdGranted(stream: RoomStream | null, version: number): HeldStream {
  const token = stream?.viewerToken?.value;
  return token !== undefined && pageTokens.has(token)
    ? { stream, version, usableUntil: -Infinity, used: true }
    : hold(stream, version);
}

/**
 * 006 EARS-22 — the stream of the room and the token its next player is created
 * with. There is no timer: the time left is looked at only when a player is about
 * to be created, so a token that ends never touches a player that plays.
 *
 * 006 EARS-25 — it also follows a change of the stream: `stream` changes only when
 * the provider or the reference does.
 */
export function useRoomStream({
  stream: granted,
  streamVersion: grantedVersion,
  readRoom,
  onRoomClosed,
  onAccessRefused,
}: {
  stream: RoomStream | null;
  streamVersion: number;
  readRoom: () => Promise<RoomConfig>;
  /** The refusal proved the event over (EARS-7). */
  onRoomClosed: () => void;
  /** Any other refusal of the gate (EARS-6). */
  onAccessRefused: () => void;
}): RoomStreamState {
  const [first] = useState(() => holdGranted(granted, grantedVersion));
  const held = useRef(first);
  const [stream, setStream] = useState(granted);
  const [replaced, setReplaced] = useState(false);
  const inputs = useRef({ readRoom, onRoomClosed, onAccessRefused });
  useEffect(() => {
    inputs.current = { readRoom, onRoomClosed, onAccessRefused };
  }, [readRoom, onRoomClosed, onAccessRefused]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const token = first.stream?.viewerToken?.value;
    if (token !== undefined) pageTokens.add(token);
    return () => {
      mounted.current = false;
    };
  }, [first]);

  /** Reads the room once more and holds what it brings; throws a refusal. */
  const read = useCallback(async (): Promise<HeldStream> => {
    const { stream: now, streamVersion } = await inputs.current.readRoom();
    // Overtaken by a later read: the stream it names is gone.
    if (streamVersion < held.current.version) return held.current;
    const before = held.current.stream;
    held.current = hold(now, streamVersion);
    if (
      now?.provider !== before?.provider ||
      now?.embedRef !== before?.embedRef
    ) {
      setStream(now);
      setReplaced(true);
    }
    return held.current;
  }, []);

  /** What a refusal does to the room; `null` when it was none. */
  const refused = useCallback((error: unknown): "closed" | "leaving" | null => {
    if (provesRoomClosed(error)) {
      if (mounted.current) inputs.current.onRoomClosed();
      return "closed";
    }
    if (
      error instanceof RoomApiError &&
      [401, 403, 404].includes(error.status)
    ) {
      if (mounted.current) inputs.current.onAccessRefused();
      return "leaving";
    }
    return null;
  }, []);

  const streamForNewPlayer = useCallback(
    async (mustBeFresh = false): Promise<StreamForNewPlayer> => {
      const now = held.current;
      if (
        !mustBeFresh &&
        now.stream &&
        (!now.used || performance.now() <= now.usableUntil)
      ) {
        now.used = true;
        return now.stream;
      }
      try {
        const fresh = await read();
        if (
          !fresh.stream ||
          fresh.stream.provider !== now.stream?.provider ||
          fresh.stream.embedRef !== now.stream.embedRef
        )
          return "none";
        fresh.used = true;
        return fresh.stream;
      } catch (error) {
        return refused(error) ? "none" : "failed";
      }
    },
    [read, refused],
  );

  const askRoomStatus =
    useCallback(async (): Promise<RoomStatusProbeAnswer> => {
      if (document.hidden) return "unknown";
      try {
        await read();
        return "not-closed";
      } catch (error) {
        const why = refused(error);
        if (why === "closed") return "closed";
        // Leaving: nothing may take the picture's place meanwhile.
        return why === "leaving" ? "unknown" : "not-closed";
      }
    }, [read, refused]);

  const newest = useRef(grantedVersion);
  const catchUp = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    reading: boolean;
    failures: number;
  }>({ timer: null, reading: false, failures: 0 });

  const planCatchUp = useCallback(() => {
    const plan = catchUp.current;
    const behind = () => held.current.version < newest.current;
    if (plan.timer || plan.reading || !behind() || document.hidden) return;
    const run = async () => {
      plan.timer = null;
      // Hidden meanwhile: the visible resume plans it again.
      if (!behind() || document.hidden) return;
      const asked = newest.current;
      plan.reading = true;
      try {
        await read();
        plan.failures = 0;
      } catch (error) {
        if (refused(error)) return;
        plan.failures += 1;
      } finally {
        plan.reading = false;
      }
      if (mounted.current && (plan.failures > 0 || newest.current > asked))
        planCatchUp();
    };
    const backoff =
      plan.failures === 0
        ? 0
        : Math.min(
            ROOM_QUESTION_SPREAD_MS * 2 ** (plan.failures - 1),
            CATCH_UP_BACKOFF_MAX_MS,
          );
    plan.timer = setTimeout(
      () => void run(),
      backoff + Math.random() * ROOM_QUESTION_SPREAD_MS,
    );
  }, [read, refused]);

  const versionHeard = useCallback(
    (version: number) => {
      newest.current = Math.max(newest.current, version);
      planCatchUp();
    },
    [planCatchUp],
  );

  useEffect(() => {
    const plan = catchUp.current;
    document.addEventListener("visibilitychange", planCatchUp);
    return () => {
      document.removeEventListener("visibilitychange", planCatchUp);
      if (plan.timer) clearTimeout(plan.timer);
      plan.timer = null;
    };
  }, [planCatchUp]);

  return { stream, replaced, streamForNewPlayer, askRoomStatus, versionHeard };
}
