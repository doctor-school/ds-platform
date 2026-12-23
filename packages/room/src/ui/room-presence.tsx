"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Badge } from "@ds/design-system/badge";
import type { RoomCopy } from "../types";

/**
 * 006 EARS-5 / EARS-10 — the room header's LIVE indicators, realizing the two
 * data-backed canvas header elements deferred by #584 (Issue #690):
 *
 * - **`PresenceCount`** («N врачей в комнате») renders distinct doctors whose
 *   latest accepted beat remains inside the count-only `2 × N` freshness window.
 *   It is a server-side aggregate, never physical-presence proof, per-doctor
 *   identity, or the roster (EARS-8); its grace adds no sponsor minutes. The grant
 *   seeds it, realtime publications update it, and heartbeat acks are the fallback.
 *   Desktop-only per the canvas (mobile is wordmark + pill + compact exit).
 * - **`BroadcastPill`** (the header pill) follows the SCHEDULED start: the start
 *   time before it, «В эфире · N мин» from it (EARS-10, #4984).
 *
 * Neither component reads a catalogue: the room unit is host-agnostic (EARS-10,
 * ADR-0013 A1), so the ICU-parameterised strings arrive as INJECTED `format`
 * callbacks built by the host from its own catalogue — Russian pluralization for
 * «врач/врача/врачей» stays in the host's ICU `plural`, and «мин» stays the
 * invariant abbreviation it interpolates (canvas «· 24 мин»).
 */

const PresenceContext = createContext<{
  count: number | null;
  setCount: (n: number | null) => void;
} | null>(null);

/**
 * Client context holding the live room-presence count. The EARS-1 grant seeds it,
 * Centrifugo room publications are the primary realtime fan-out, and heartbeat
 * acks are the fallback. The header's {@link PresenceCount} renders the shared
 * value without polling.
 *
 * 006 EARS-19 (#2911) — `null` is the WITHHELD count: the event's «Показывать
 * зрителям число участников» is off and the caller is not staff, so the server
 * sent no number. Every count surface then renders nothing in its place.
 */
export function RoomPresenceProvider({
  initialCount,
  children,
}: {
  initialCount: number | null;
  children: ReactNode;
}) {
  const [count, setCount] = useState<number | null>(initialCount);
  return (
    <PresenceContext.Provider value={{ count, setCount }}>
      {children}
    </PresenceContext.Provider>
  );
}

/**
 * Read the live presence count (0 when no provider is mounted — inert; `null`
 * when the server withholds it from this viewer, 006 EARS-19).
 */
export function usePresenceCount(): number | null {
  return useContext(PresenceContext)?.count ?? 0;
}

/** Stable no-op so a provider-less mount keeps a referentially-stable setter (effect deps). */
const NOOP_SETTER = (): void => {};

/** Setter shared by Centrifugo publications and heartbeat-ack fallback (no-op without a provider). */
export function usePresenceCountSetter(): (n: number | null) => void {
  const ctx = useContext(PresenceContext);
  return ctx ? ctx.setCount : NOOP_SETTER;
}

/**
 * The «N врачей в комнате» live count (desktop header cluster, canvas line 21). It
 * renders nothing while the count is 0 — a lone doctor sees it appear as «1 врач…»
 * the moment their own first beat lands, never a «0 врачей» flash. A withheld
 * (`null`) count renders nothing either — no slot, no placeholder (006 EARS-19).
 */
export function PresenceCount({
  className,
  format,
}: {
  className?: string;
  /** Host-built «N врачей в комнате» — `RoomCopy.presenceCount`. */
  format: (count: number) => string;
}) {
  const count = usePresenceCount();
  if (count === null || count <= 0) return null;
  return (
    <span data-testid="room-presence-count" className={className}>
      {format(count)}
    </span>
  );
}

/** A minute counter needs no per-second churn. */
const CLOCK_TICK_MS = 15_000;

/** Whole minutes since the scheduled start; `null` before it. */
function minutesSince(startsAt: string, now: number): number | null {
  const elapsedMs = now - Date.parse(startsAt);
  return elapsedMs < 0 ? null : Math.floor(elapsedMs / 60_000);
}

/**
 * The room's ONE broadcast clock (006 EARS-10, #4984): whole minutes since the
 * scheduled start, `null` before it. The shell calls it once and hands the phase
 * to every part that claims something about the broadcast.
 *
 * It is seeded with the instant the SERVER rendered at, so the hydration pass
 * repeats the served text even when the clock crosses a minute or the start in
 * between; the browser clock takes over on mount. The state holds the minute, not
 * the instant, so a tick inside the same minute re-renders nothing.
 */
export function useBroadcastMinutes(
  startsAt: string,
  /** The instant of the server render. */
  renderedAt: string,
): number | null {
  const [minutes, setMinutes] = useState(() =>
    minutesSince(startsAt, Date.parse(renderedAt)),
  );
  useEffect(() => {
    const tick = () => setMinutes(minutesSince(startsAt, Date.now()));
    tick();
    const timer = setInterval(tick, CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [startsAt]);
  return minutes;
}

export interface BroadcastPillProps {
  /** The room's clock — see {@link useBroadcastMinutes}. */
  minutes: number | null;
  /** The start as the host formatted it — «19:00 МСК» (004 EARS-12 zone rule). */
  startTime: string;
  /** 006 EARS-7 — the server-proven ended phase; it wins over the clock. */
  ended?: boolean;
  copy: Pick<
    RoomCopy,
    "liveBadge" | "endedBadge" | "liveDuration" | "startsAt" | "startsAtShort"
  >;
}

/**
 * The header's one claim about the broadcast (006 EARS-7 / EARS-10), as ONE badge
 * whose look and text change. The element is never replaced: a polite live region
 * is announced only when it was in the document before its text changed.
 */
export function BroadcastPill({
  minutes,
  startTime,
  ended = false,
  copy,
}: BroadcastPillProps) {
  const live = !ended && minutes !== null;
  return (
    <Badge
      data-testid="room-pill"
      variant={live ? "live" : "label"}
      role={ended ? undefined : "status"}
      // «В 21:30 GMT+5:30» is wider than a 390px header leaves: on a narrow header
      // the zone label drops to a second line instead of being clipped.
      className={
        ended || live ? "whitespace-nowrap" : "layout:whitespace-nowrap"
      }
    >
      {/* EARS-7 — no minutes and no pulsing dot once the broadcast is over: the
          close instant is server-side, and design §6 forbids guessing it. */}
      {ended ? copy.endedBadge : null}
      {live ? (
        <>
          {copy.liveBadge}
          {/* Desktop only: wordmark + pill + minutes + toggle + ✕ do not fit 390px. */}
          <span
            data-testid="room-live-duration"
            className="hidden layout:inline"
          >
            {copy.liveDuration(minutes)}
          </span>
        </>
      ) : null}
      {!ended && !live ? (
        <>
          <span className="hidden layout:inline">
            {copy.startsAt(startTime)}
          </span>
          <span className="layout:hidden">{copy.startsAtShort(startTime)}</span>
        </>
      ) : null}
    </Badge>
  );
}
