# `@ds/room` — the shared webinar-room unit

The ONE canonical implementation of the live webinar room (feature 006), hosted by
both storefronts: the Academy (`apps/portal`, `/webinars/[slug]/room`) and the
doctor storefront (`apps/doctor`, `/events/[slug]/room`). Cross-front capability
reuse is a hard rule (AGENTS.md §6, ADR-0013 A1) — an app-to-app import or a second
room composition is a defect, not an optimisation. Registry row: «Live room UI
(composition)» in `apps/docs/content/specs/product/two-site-ia/capability-ownership.md`.

## Layering

One direction of dependency, `ui → client → model`; nothing points back.

| Stratum         | Holds                                                | May import            |
| --------------- | ---------------------------------------------------- | --------------------- |
| `src/model/**`  | pure functions and state machines — no I/O, no React | `@ds/schemas` only    |
| `src/client/**` | `"use client"` hooks and the browser transport       | `src/model/**`, React |
| `src/server/**` | parameterised server reads, JSX-free                 | `src/model/**`        |
| `src/ui/**`     | composition over `@ds/design-system` primitives      | everything above      |

## Host-free by construction

The package imports no host and no framework catalogue: no `next`, no `next/*`, no
`next-intl`, nothing from `apps/portal` or `apps/doctor` — not even as a type
import. `apps/doctor` carries no `next-intl` and no messages catalogue, so every
string and every route is INJECTED by the host (the `copy`, `routes`,
`linkComponent`, `userCluster` and callback seams). `src/purity.test.ts` enforces
this on every push; the host-side rewrite-parity assertions deliberately live in
each app (`apps/portal/lib/next-config-rewrite.test.ts` and its doctor twin), never
here.

## Where the pixels live

Off-scale room geometry lands in `packages/design-system/src/primitives/webinar-room.tsx`, never here — `packages/room` is inside the `no-arbitrary-tailwind-value` gate (the exemption is the DS layer only).

`@ds/room` owns the ENGINE (state machines, transport, entry resolution,
composition); `@ds/design-system` owns the PIXELS. A room layout that needs an
arbitrary Tailwind value belongs in the DS primitive, which is the single layer
exempt from that gate.

## The poll

Feature 052 (`apps/docs/content/specs/features/052-room-polls/`), one path for both
storefronts:

- `src/model/room-poll-model.ts` — what the room knows of its polls: a reducer over
  reads, messages and the answers to votes, and the rule of when only a read can
  tell. `src/model/room-poll.ts` — the states of the view and the words for them.
- `src/ui/room-poll-provider.tsx` — holds that model for the whole life of the room,
  makes the reads and sends the votes. A tab or a fold unmounts the block, never the
  choice or a vote on its way.
- `src/ui/room-poll.tsx` — the block, drawn from props, and the one live region,
  mounted by the shell with or without a poll.

The room has ONE live connection, and `RoomChat` owns it: a publication of the room
channel that is neither the presence count nor a chat message goes to
`useRoomPoll().receive`. `RoomChat` also reports each subscription to that channel
(`channelSubscribed`) and each loss of it (`channelLost`), and `PresenceHeartbeat`
the poll version of each answer (`versionHeard`). With `config.chat === null` the poll
works by reads alone.

The provider reads the poll when only a read can tell. The causes and their delays are
the table «When the room reads» of the design; `roomPollReadCause` and
`roomPollReadDelay` hold them, and the provider only sets the timers.

A vote without an answer keeps its choice and its key. The room repeats it once by
itself at each closing of the poll and once at the end of the broadcast
(`roomPollOwnRepeats`); the viewer may repeat it at any time. After the end the poll is
gone, and `useRoomPoll().lateVote` is the line beside the end card, only for a viewer
whose vote was not settled when the broadcast ended.

A poll read that is refused with the proof that the event is over ends the room, as a
refused heartbeat does (`provesRoomClosed`); any other failed read changes nothing
outside the poll.

## A change of the stream

006 EARS-25. `RoomShell` holds the room's stream (`use-room-stream.ts`). `RoomChat`
hands it the version of a `stream-changed` publication and `PresenceHeartbeat` the one of
each accepted beat (`versionHeard`). A version newer than the held one leads to one read
of the room after a random 0–3 s; a hidden tab waits until it is visible, a failed read is
repeated later and later, and an answer overtaken by a newer one is dropped. `RoomView`
keys the player by provider and reference, so the same config leaves the player alone.
A stream that took the place of another one is marked `replaced`, and its player asks the
provider to start playing at once (`resolveEmbed` `autoplay`); the player of the entry
does not.

## A broadcast on Kinescope

006 EARS-20…EARS-24. The other providers keep the EARS-18 machine
(`room-player-state.ts`, `use-player-failure-state.ts`); Kinescope has its own:

- `src/model/kinescope-player-state.ts` — the states, one of which, waiting for the
  studio's signal, is not a failure, and the constants of the design. Every event names
  the player that says it, so a replaced player is not heard.
- `src/client/use-kinescope-player.ts` — the timers of that machine and the stream of
  each new player. While nothing plays it reads the playlist of the player
  (`src/client/hls-playlist.ts`): Kinescope reports the end of a stream only as a pause,
  and the end mark of the playlist tells it from the viewer's own.
- `src/client/use-room-stream.ts` — the one place that holds the room's stream. It reads
  the room again to ask whether it is still open, after a lost picture and after a
  failure, and before it creates a player: with a token that has under two minutes left
  by the page's monotonic clock, for «Перезапустить плеер», or in a room mounted again
  with the data of an earlier mount. Every read brings a fresh token for the next player.
  A refusal ends the room or loads its address again, where the server's gate names the
  branch (EARS-6).
- `src/client/use-room-status-hold.ts` — what replaces a picture (a failure, waiting) is
  held until the room's status is known, for every provider (EARS-7). Four providers ask
  by a heartbeat; Kinescope asks by a read of the room (`askRoomStatus`), because a beat
  could add a minute of attendance (EARS-26).

`src/testing/fake-kinescope.ts` is the player factory of the tests.

## Exports

| Subpath              | Contract                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                  | client barrel — the room parts, hooks and types                                                                                                                                                                            |
| `./server`           | JSX-free server reads and entry resolution; the reads take the one `ForwardedSession` and send `forwardedHeaders` from `@ds/schemas` (session surface + `x-forwarded-for` relay, #2054)                                    |
| `./embed`            | the pure `resolveEmbed` provider→embed-URL resolver (also feeds the 014 recording player)                                                                                                                                  |
| `./kinescope-player` | `KinescopeFrame` — the one Kinescope player (006 EARS-20), built through the IFrame API: the 014/024 recording player and the live room mount it; it reports the events, the owner decides what a failure means            |
| `./display-name`     | `setDisplayName`, `DisplayNameError`, `initialsFromDisplayName` — no room UI, so a non-room route importing it never pulls the chat transport into its module graph                                                        |
| `./copy`             | `ROOM_COPY_RU` (the default RU room copy; a host overrides only `brandHome`), `ROOM_FORMATTERS_RU` (the four parameterised values, Academy ICU output), `roomCopyRu` — pure data and functions (#2073, wave-4 gate row 24) |
| `./route-table`      | `buildRoomRouteTable` — the refusal targets and in-room links built from a host's route values (#2073, wave-4 gate row 22)                                                                                                 |

The route that mounts the room — the server page and the `"use client"` wrapper
that need `next` and the sibling packages this one may not import — is
`@ds/room-page` (`packages/room-page`, wave-4 gate D9).

## Tests

`pnpm --filter @ds/room test` — vitest, jsdom, co-located `src/**/*.test.ts{,x}`.
Test titles open with `006 EARS-N:` (or `006:` for a non-EARS invariant; `052 EARS-N:` for the poll) per
ADR-0006 §4 and the `ears-naming` guard.
