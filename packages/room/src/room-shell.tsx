"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { createBrowserRoomApi } from "./client/room-api";
import { useRoomStream } from "./client/use-room-stream";
import type { RoomCopy, RoomShellProps } from "./types";
import type { RoomStatusProbeAnswer } from "./model/room-player-state";
import { PresenceHeartbeat } from "./ui/presence-heartbeat";
import { RoomHeaderBar } from "./ui/room-header-bar";
import { RoomPollAnnouncer } from "./ui/room-poll";
import { RoomPollProvider, useRoomPoll } from "./ui/room-poll-provider";
import { RoomPresenceProvider, useBroadcastMinutes } from "./ui/room-presence";
import { RoomView } from "./ui/room-view";

/**
 * 006 EARS-11 — the whole gated room, as ONE host-agnostic composition.
 *
 * The shell is the seam both storefronts mount (ADR-0013 A1 / feature 020): the
 * host's SERVER page resolves entry, fetches its own event envelope and the
 * doctor's saved name, and its thin `"use client"` wrapper (D14) hands this
 * component the copy, the routes, its link component and its chrome cluster.
 * Everything below here is identical on both fronts — one implementation, no fork.
 *
 * The room is VIEWPORT-BOUNDED (#1123): the root fills the viewport height
 * (`h-dvh`) and clips its overflow, so the page itself never scrolls; the header
 * bar is `flex-none` and {@link RoomView} flexes to the remaining height, where the
 * chat ledger is the only scroll container.
 *
 * Composition, in mount order:
 * - {@link RoomPresenceProvider} — the client-shared live presence count (EARS-5),
 *   seeded by the EARS-1 grant, refreshed primarily by Centrifugo fan-out.
 * - {@link RoomPollProvider} — the event's poll, the choice and the vote (052), and
 *   the one region that speaks of them, there from the entry on.
 * - {@link RoomHeaderBar} — the canvas header (EARS-2 / EARS-11 / EARS-12).
 * - {@link PresenceHeartbeat} — the visibility-gated capture loop (EARS-4); it
 *   renders nothing, and its ack is only a fallback for the count.
 * - {@link RoomView} — player + context strip + chat column (EARS-2 / EARS-3 /
 *   EARS-9 / EARS-18).
 *
 * The shell creates the room's ONE browser transport from the slug and passes it
 * down, so every `/v1` call the room makes has a single home (`./client/room-api`).
 */
export function RoomShell({
  slug,
  config,
  context,
  startsAt,
  startTime,
  renderedAt,
  copy,
  routes,
  linkComponent,
  brandMark,
  userCluster,
}: RoomShellProps) {
  const api = useMemo(() => createBrowserRoomApi({ slug }), [slug]);
  // 006 EARS-10 (#4984) — the start side of the phase, read off one clock here for
  // the same reason: the header and the view must turn live on the same tick.
  const minutes = useBroadcastMinutes(startsAt, renderedAt);
  // 006 EARS-7 — the room's LIFECYCLE phase, lifted here because the close is one
  // fact three children must agree on (header pill, player region, chat composer).
  // It flips only on server proof — a gated request refused with the event no
  // longer `live` — never on a timer, and it is one-way: a room that has been told
  // the broadcast ended does not re-open itself (a new broadcast is a new grant).
  const [ended, setEnded] = useState(false);
  const onRoomClosed = useCallback(() => setEnded(true), []);
  // 006 EARS-25 — above the player, the chat and the heartbeat: the last two hear
  // of a newer stream, the first shows it.
  const roomStream = useRoomStream({
    stream: config.stream,
    streamVersion: config.streamVersion,
    readRoom: api.readRoom,
    onRoomClosed,
    onAccessRefused: enterAgain,
  });
  // 006 EARS-7 (#1974) — closing the event stops the stream at once, but the room
  // hears of the close only on its next beat. A player failure is therefore the
  // moment to ask again: the heartbeat loop publishes its probe into this ref and
  // the player awaits it on failure — holding its failure overlay meanwhile — so a
  // closed room shows the end card instead of «Трансляция не загружается».
  const statusProbe = useRef<(() => Promise<RoomStatusProbeAnswer>) | null>(
    null,
  );
  const probeRoomClosed = useCallback(
    (): Promise<RoomStatusProbeAnswer> =>
      statusProbe.current?.() ??
      Promise.resolve<RoomStatusProbeAnswer>("not-closed"),
    [],
  );

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <RoomPresenceProvider initialCount={config.presenceCount}>
        <RoomPollProvider api={api} ended={ended} onRoomClosed={onRoomClosed}>
          <RoomPollVoice copy={copy} />
          <RoomHeaderBar
            routes={routes}
            minutes={minutes}
            startTime={startTime}
            copy={copy}
            linkComponent={linkComponent}
            userCluster={userCluster}
            ended={ended}
          />
          <PresenceHeartbeat
            api={api}
            intervalSeconds={config.heartbeatIntervalSeconds}
            onRoomClosed={onRoomClosed}
            onStreamVersion={roomStream.versionHeard}
            probeRef={statusProbe}
          />
          <RoomView
            api={api}
            config={config}
            context={context}
            copy={copy}
            accountEventsHref={routes.accountEvents}
            linkComponent={linkComponent}
            brandMark={brandMark}
            roomStream={roomStream}
            pendingStart={minutes === null ? startTime : undefined}
            ended={ended}
            probeRoomClosed={probeRoomClosed}
          />
        </RoomPollProvider>
      </RoomPresenceProvider>
    </main>
  );
}

/**
 * 006 EARS-22 — this caller is admitted no more. The server page of this very
 * address knows the branch that the refusal names (EARS-6), so it is asked.
 */
const enterAgain = () => window.location.reload();

function RoomPollVoice({ copy }: { copy: RoomCopy }) {
  const { poll, lateVote } = useRoomPoll();
  return <RoomPollAnnouncer poll={poll} lateVote={lateVote} copy={copy} />;
}
