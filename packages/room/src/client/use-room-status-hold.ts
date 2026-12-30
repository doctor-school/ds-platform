"use client";

import { useEffect, useRef, useState } from "react";

import { ROOM_QUESTION_SPREAD_MS } from "../model/kinescope-player-state";
import {
  ROOM_STATUS_PROBE_WAIT_MS,
  type RoomStatusProbeAnswer,
} from "../model/room-player-state";

/** What the player region is about to say in place of a picture. */
export type PlayerEpisode = "failure" | "waiting";

/**
 * 006 EARS-7 (#1974), EARS-23 — what would replace the picture is HELD until the
 * room's status probe answers: the close of the event stops the stream too, and a
 * closed room shows the end card. `closed` keeps it held into the end card,
 * `not-closed` releases it, and so does the bounded wait of a failure. While the tab is hidden the status
 * cannot be asked (`unknown`), so it stays held with no bounded wait running, and
 * the visible resume asks. Without a probe nothing is held.
 *
 * Derived during render, never set from an effect, so the FIRST frame of an
 * episode is already held and nothing flashes for one probe round trip.
 */
export function useRoomStatusHold({
  episode,
  status,
  ended,
  probeRoomClosed,
}: {
  episode: PlayerEpisode | null;
  /** The player's status: each change of it within an episode asks again. */
  status: string;
  ended: boolean;
  probeRoomClosed?: (() => Promise<RoomStatusProbeAnswer>) | undefined;
}): boolean {
  const probeRef = useRef(probeRoomClosed);
  useEffect(() => {
    probeRef.current = probeRoomClosed;
  }, [probeRoomClosed]);
  const holds = probeRoomClosed !== undefined;
  // The episode whose status is known. A hidden tab never releases one: there is
  // nobody to show it to and no beat to ask with, so the resume decides.
  const [released, setReleased] = useState<PlayerEpisode | null>(null);
  const plateShown = useRef(false);
  useEffect(() => {
    plateShown.current = episode === "waiting" && released === "waiting";
  }, [episode, released]);
  const [resumes, setResumes] = useState(0);
  useEffect(() => {
    if (!holds) return;
    // The tab-return path: a visible resume re-asks before showing a stale
    // failure. A waiting plate stays: it never blinks (EARS-23), and the resume
    // beat brings the end card by itself.
    const onVisibilityChange = (): void => {
      if (document.hidden || plateShown.current) return;
      setReleased(null);
      setResumes((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [holds]);
  useEffect(() => {
    if (ended) return;
    if (!episode) {
      setReleased(null);
      return;
    }
    const probe = probeRef.current;
    if (!probe) return;
    // Hidden: nothing can be asked (EARS-4) — stay held until the visible resume
    // re-runs this effect, and run no bounded wait that would release it unseen.
    if (document.hidden) return;
    let cancelled = false;
    const release = (): void => {
      if (!cancelled && !document.hidden) setReleased(episode);
    };
    const ask = (): Promise<void> =>
      probe().then((answer) => {
        if (answer === "not-closed") release();
        else if (answer === "unknown") clearTimeout(timer);
      }, release);
    // A lost signal is lost for the whole room at once, so each viewer asks after
    // a random pause. Its question ends by itself, so no bound cuts it short.
    const timer =
      episode === "waiting"
        ? setTimeout(() => void ask(), Math.random() * ROOM_QUESTION_SPREAD_MS)
        : setTimeout(release, ROOM_STATUS_PROBE_WAIT_MS);
    if (episode !== "waiting") void ask();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status, episode, ended, resumes]);
  return holds && episode !== null && released !== episode;
}
