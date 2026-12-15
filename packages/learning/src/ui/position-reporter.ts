"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ProviderMedia } from "@ds/event-page/recording-player";

import { LearningClientError, createLearningClient, newLearningEventId } from "../client/index";
import { VIDEO_END_WINDOW_SEC } from "../catalog/video-end-window";

/**
 * How much provider playback time passes between two position facts (EARS-10);
 * the end of the media is always reported, so 100 % (D15) is reachable.
 */
export const VIDEO_REPORT_EVERY_SEC = 10;

/**
 * A refused position fact is retried after this wall time, doubling up to
 * {@link REPORT_RETRY_MAX_MS} and back to the start on an accepted one — an API
 * outage meets a bounded trickle of reports, not one per player tick.
 */
export const REPORT_RETRY_FIRST_MS = 10_000;
export const REPORT_RETRY_MAX_MS = 60_000;

export interface PositionProgress {
  partId?: string | undefined;
  positionSec: number;
  watchedPercent: number;
}

export interface PositionReporterInput {
  stepId: string;
  /** EARS-37 — the series part the position is on; absent for a `video` step. */
  partId?: string | undefined;
  /** The typed media length of the step or part. */
  durationSec: number;
  /** Where the player starts: the cadence is measured from it. */
  startSec: number;
  onChanged: (changed: readonly unknown[]) => void;
  /** The progress the server holds after an accepted report (its clamp applied). */
  onProgress: (progress: PositionProgress) => void;
  /** Called once when the player reaches the end of the media (the clock or «ended»). */
  onEnd?: () => void;
  /**
   * EARS-16 — a refused report for a player that shows it (the podcast):
   * `retry` while the newest position waits for its resend, `reload` after a
   * final refusal, null once a report is accepted.
   */
  onTrouble?: (trouble: "retry" | "reload" | null) => void;
  /** EARS-42 — the admin preview: the player runs, no position is reported. */
  silent?: boolean;
  /** EARS-16 — true while nobody knows who listens: a due report waits for `release`. */
  isHeld?: () => boolean;
}

/**
 * EARS-10 — the one position reporter of the doctor's players (the `video`
 * step and every `interactive-series` part, EARS-37): the provider player's
 * own clock (`onClock`) goes out every {@link VIDEO_REPORT_EVERY_SEC} s of
 * playback and at the end; the server clamps it to the media length and to
 * `progress.maxPlaybackRate` / `progress.slackSec`. A provider with no clock
 * (cdnvideo, #4055) plays but reports nothing.
 */
export function usePositionReporter({
  stepId,
  partId,
  durationSec,
  startSec,
  onChanged,
  onProgress,
  onEnd,
  onTrouble,
  silent = false,
  isHeld,
}: PositionReporterInput): {
  onClock: (sec: number) => void;
  onMedia: (m: ProviderMedia) => void;
  /** Send the newest position now instead of waiting for the backoff. */
  retryNow: () => void;
  /** Send the newest position if a report was held (`isHeld`). */
  release: () => void;
} {
  const owed = useRef(false);
  const heldRef = useRef(isHeld);
  heldRef.current = isHeld;
  // The player position last attempted. The cadence is measured on the
  // player's own clock, never on the server's clamped answer: after a forward
  // seek that answer stays below the clock, and measuring from it would send on
  // every tick. A refused attempt does not reset it either.
  const sent = useRef(startSec);
  // #4060 — the longest media length the provider's own player reported
  // (whole seconds), or null: a shorter one reported later — a partial or
  // streaming length, an ad's — never shortens the media. The media ends at the
  // shorter of it and the read's length; the server decides how far it may
  // shorten the target.
  const media = useRef<number | null>(null);
  const endSec = useCallback(
    () => (media.current === null ? durationSec : Math.min(media.current, durationSec)),
    [durationSec],
  );
  // The newest position the player reported: what a retry sends.
  const latest = useRef(startSec);
  const sending = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoff = useRef(REPORT_RETRY_FIRST_MS);
  const alive = useRef(true);
  const ended = useRef(false);
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;
  const troubleRef = useRef(onTrouble);
  troubleRef.current = onTrouble;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (retry.current) clearTimeout(retry.current);
      retry.current = null;
    };
  }, []);

  const reachEnd = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    endRef.current?.();
  }, []);

  // A report is due when the clock moved VIDEO_REPORT_EVERY_SEC since the last
  // attempt (a seek back included), or the end was reached past it. A
  // completion the server allows only later is not polled for: a replay
  // reports it again.
  const due = useCallback(
    (position: number) =>
      Math.abs(position - sent.current) >= VIDEO_REPORT_EVERY_SEC ||
      (position >= endSec() - VIDEO_END_WINDOW_SEC && position > sent.current),
    [endSec],
  );

  const report = useCallback(
    (first: number) => {
      const attempt = (positionSec: number) => {
        if (silent) return;
        if (retry.current) clearTimeout(retry.current);
        retry.current = null;
        owed.current = heldRef.current?.() ?? false;
        if (owed.current) return;
        sent.current = positionSec;
        sending.current = true;
        const at =
          media.current === null || positionSec < media.current - VIDEO_END_WINDOW_SEC
            ? { positionSec }
            : { positionSec, mediaDurationSec: media.current };
        createLearningClient()
          .recordFact({
            eventId: newLearningEventId(stepId),
            stepId,
            source: "web",
            kind: "position",
            clientOccurredAt: new Date().toISOString(),
            // The length goes out only with the end of the media: the server
            // keeps a length only when the position has reached it.
            data: partId ? { ...at, partId } : at,
          })
          // The bar shows what the server accepted after its clamp.
          .then((res) => {
            backoff.current = REPORT_RETRY_FIRST_MS;
            if (alive.current) troubleRef.current?.(null);
            onChanged(res.changed);
            if (res.progress) progressRef.current(res.progress);
          })
          // A failed report changes nothing on screen but what `onTrouble`
          // shows. A network error, a 5xx
          // or a 429 retries the newest position after the backoff, so the end
          // still goes out once the API is back with the player stopped; a
          // tick report meanwhile replaces it. Any other refusal (401/403/422…)
          // is final for that position: retrying it cannot change the answer.
          .catch((e: unknown) => {
            if (!alive.current) return;
            const transient =
              !(e instanceof LearningClientError) || e.status >= 500 || e.status === 429;
            troubleRef.current?.(transient ? "retry" : "reload");
            if (!transient) return;
            const wait = backoff.current;
            backoff.current = Math.min(wait * 2, REPORT_RETRY_MAX_MS);
            retry.current = setTimeout(() => {
              retry.current = null;
              if (alive.current && !sending.current) attempt(latest.current);
            }, wait);
          })
          // A position the player reached while this report was in flight
          // (the end, with the player then stopped) goes out now — no tick
          // may come to carry it.
          .finally(() => {
            sending.current = false;
            if (alive.current && !retry.current && due(latest.current)) attempt(latest.current);
          });
      };
      attempt(first);
    },
    [stepId, partId, onChanged, due, silent],
  );

  const onClock = useCallback(
    (sec: number) => {
      const end = endSec();
      const position = Math.min(Math.floor(sec), end);
      const atEnd = position >= end - VIDEO_END_WINDOW_SEC;
      latest.current = atEnd ? end : position;
      if (!sending.current && due(position)) report(latest.current);
      if (atEnd) reachEnd();
    },
    [endSec, report, due, reachEnd],
  );

  // #4060 — the provider's media length and «ended». Fallback: an «ended»
  // with no length ever reported sends the last clock position as
  // `mediaDurationSec` — a client-derived length, not the provider's; the
  // player is at its end, and the server floors it at half the typed length.
  const onMedia = useCallback(
    (m: ProviderMedia) => {
      if (m.durationSec !== null && Math.floor(m.durationSec) >= 1)
        media.current = Math.max(media.current ?? 0, Math.floor(m.durationSec));
      if (!m.ended) return;
      if (media.current === null && latest.current >= 1) media.current = latest.current;
      const end = endSec();
      latest.current = end;
      if (!sending.current && due(end)) report(end);
      reachEnd();
    },
    [endSec, report, due, reachEnd],
  );

  const retryNow = useCallback(() => {
    if (!sending.current) report(latest.current);
  }, [report]);

  const release = useCallback(() => {
    if (owed.current && !sending.current) report(latest.current);
  }, [report]);

  return { onClock, onMedia, retryNow, release };
}
