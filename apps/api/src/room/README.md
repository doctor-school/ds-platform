# `room` — webinar room admission gate + embed provider + live chat + heartbeat presence + participation outcomes and sponsor export + room-close (006 EARS-1, EARS-2, EARS-3, EARS-4, EARS-5, EARS-7)

The webinar-room module — the **server-side admission gate** of feature 006
(Webinar room), the foundation the watch side builds on. It hosts the **first
`policy` auth_check** in the webinar domain (004 added the `public` reads, 005
the `fast-path` `doctor_guest` writes/reads).

**EARS-1** lands the gate + the grant vehicle:

- `RoomConfig` read (`GET /v1/events/:idOrSlug/room`) — the server-issued
  **`RoomAccess` grant**, served **only** to a caller the gate admits:
  authenticated **AND** registered for the event (005 `EventRoster`) **AND** the
  event `live`. The grant carries the room identity (`eventId`), the
  server-config heartbeat cadence N (`heartbeatIntervalSeconds`), the actual
  go-live instant (`liveAt` — stamped by 007 `OpenRoom`, `null` on a legacy
  `live` row; the room's «В эфире · N мин» pill counts from it, never the
  scheduled `startsAt`, #690), and the live room-presence count (`presenceCount`
  — distinct doctors whose latest accepted beat is inside the count-only freshness
  window `2 × N`, an **aggregate** integer, never physical-presence proof,
  per-doctor identity, or the roster, #690). This grace awards no trailing sponsor
  minutes; those remain the distinct accepted-beat N-bucket derivation. It is
  `null` — in the grant and every heartbeat ack — while the event's
  `show_presence_count` setting is off and the caller's session carries no staff
  role (006 EARS-19, `presence-visibility.ts`). A guest, an
  unregistered doctor, or a non-`live` event is refused **server-side** (401 /
  403 / 409) and never receives room content — there is no soft UI wall that
  renders the room for an ungated caller (EARS-1, EARS-8). A direct room URL, a
  shared link, or a crafted/forged-cookie request that fails any of the three
  conditions never yields a grant.

**EARS-2** adds the embed player source to the grant (additively):

- The grant carries `stream` — `{ provider, embedRef } | null` — resolved from the
  event's 007-authored stream config by `resolveRoomStream` (`provider-enum.ts`).
  The provider is read from the **closed enum** (`rutube | youtube`), **never**
  sniffed from the embed reference (the legacy mistake). An absent or unknown
  provider fails **closed** to `stream: null` — the truthful "stream unavailable"
  room state the portal renders, still a valid grant (the gate admitted the
  caller). The `RoomRepository` `LEFT JOIN`s the `stream_config` child so an
  unconfigured `live` event resolves with `streamConfig: null`.
- `stream.viewerToken` (006 EARS-20) — `{ value, expiresInSec }` for `kinescope`,
  signed after the gate for this one Kinescope event, `null` for every other
  provider and where the environment has no `KINESCOPE_DRM_JWT_KEY`. Its lifetime is
  `KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC`.
- `streamVersion` (006 EARS-25) — `stream_config.version`, `0` where there is no
  stream; the heartbeat ack carries it too, so a room that missed the
  `stream-changed` message reads its grant again after the next beat.

**EARS-4** adds the gated heartbeat command behind the **same** gate:

- `RecordPresenceHeartbeat` (`POST /v1/events/:idOrSlug/heartbeat`) — appends one
  immutable `(doctor, event, instant)` row to the durable **append-only**
  `presence_beats` table and returns a server-authoritative `PresenceHeartbeatAck`
  (`{ eventId, beatAt, presenceCount, pollVersion, streamVersion }` — the ack refreshes the live «N врачей в
  комнате» count on every beat, #690). It evaluates the identical `authenticated ∧ registered
∧ live` gate as the config read (one gate, reused — `RoomService.admit`): a
  guest (401), an unregistered doctor (403), and a non-`live` / `ended` event
  (409) each append **nothing** (EARS-8). The instant is **server-stamped**, never
  a client-supplied count — presence is server-authoritative and durable. The
  client posts immediately on entry/re-entry and then on the server-config cadence
  N (`heartbeatIntervalSeconds` from the grant), visibility-gated in the portal: a
  backgrounded tab emits none and returning visible emits an immediate beat before
  restarting the N-second grid. A still-visible foreground tab keeps beating even
  if the person physically walks away because the platform has no truthful signal
  for that case. The raw beats are the EARS-5 per-doctor-minute derivation's input
  (coalesced there, not suppressed at write time).

**EARS-3** adds the gated chat command + the subscribe-only credential behind the
**same** gate:

- The `RoomConfig` grant carries `chat` — `{ url, token, channel, selfTag } | null`
  (additively, alongside `stream`). The `token` is a Centrifugo connection JWT
  (HS256, HMAC) whose `channels` claim lists **exactly** the caller's room channel
  (`room:event:<id>`) — Centrifugo subscribes the connection **server-side** on
  connect, so it is **gate-scoped** (this one room, no other) and **subscribe-only**
  (the `room` namespace keeps `allow_publish_for_client` off — a client can never
  publish directly). It fails **closed** to `chat: null` when Centrifugo is
  unconfigured (the truthful "chat unavailable" state).
- `PostChatMessage` (`POST /v1/events/:idOrSlug/chat`) — the **only** publish path.
  It evaluates the identical `admit` gate, then publishes a server-authoritative,
  PII-free `RoomChatMessage` (`{ id, authorTag, text, at }` — server `id`/`at`, a
  non-reversible `authorTag` derived from the doctor's domain id, never their roster
  identity, EARS-8) to the room channel over the Centrifugo HTTP API, credentialed
  with the `http_api` key a browser never holds. It fans out to every subscriber in
  real time (no reload). A guest (401), an unregistered doctor (403), and a
  non-`live` / `ended` room (409) publish **nothing** (EARS-8); a Centrifugo outage
  is a 503, never a phantom post.

**EARS-5** — the sponsor minutes come from those same beats, as part of the
**outcome** of a registration (ADR-0016 design §2.19, `participation_outcomes`):

- `ParticipationOutcomesService` is the one place of the rule, version 1:
  `attended` — a beat, or a standing desk mark (044 EARS-34) on any day; `minutes`
  — `⌊(distinct N-second buckets with a beat) × N / 60⌋`, 0 without a beat, `NULL`
  for an event held only in person; `completed` — at least
  `setting.presence.share` of the scheduled duration.
- **When.** The transaction that ends the event writes the outcome of every active
  registration, and of a retired one whose doctor was in the room, in one
  `INSERT … SELECT`. A mark set or cleared after the end corrects `attended`
  (`RegistrationRepository.setAttendance`). An outcome that is migrated or
  corrected manually, and every event with `origin = legacy`, stay as they are.
- **The same rule in SQL.** Migration `4491_computed_outcomes` gave the events that
  ended before their outcomes. A change of the rule takes the next
  `OUTCOME_RULE_VERSION`.
- **Parameterized over N.** N is the server cadence
  (`ROOM_HEARTBEAT_INTERVAL_SECONDS`) at the end of the event; another cadence is a
  change of config, not of code.
- **Concurrent tabs never inflate.** A doctor's parallel-session beats land in the
  same N-second buckets and count once; every raw beat is still durably appended
  by EARS-4.
- **Live count freshness is separate from sponsor minutes.** A fresh doctor — one
  not already inside `2 × N` — increases the distinct-doctor count and the changed
  aggregate is published within about one second after the accepted beat. If beats
  stop, the latest beat ages out no later than `2 × N`, then the decrease is
  published within about one second. WebSocket close alone is not leave; quick
  re-entry/concurrent tabs while already fresh only refresh the same membership.
  The `2 × N` grace belongs only to this live count and adds zero sponsor minutes.
- **No public surface (EARS-8).** There is **no** report UI and **no** public
  endpoint — the export is never exposed on a public surface, and it
  carries no registrant PII (the per-doctor unit is the opaque domain `userId`
  only, never an email / phone / roster identity). It is a standalone ops read.

### Manual sponsor export (the operator recipe)

The sponsor report is a **manual export** of an ended event (design §5) — run the
`presence:export` CLI (an HTTP-less Nest context, mirroring the #119 reconcile
CLI), with the dev-stand / production env injected:

```sh
set -a; source ~/.ds-platform/.env.local; set +a
pnpm --filter @ds/api presence:export -- <event-id-or-slug>
```

It prints the `EventPresence` JSON to stdout: `{ eventId, doctors: [{ userId,
eventId, minutes, attended, completed, basis }] }`, one entry for each participant
who attended, read from the stored outcomes alone, computed and migrated alike.
`minutes` is `null` where nobody measured them. `<event-id-or-slug>` resolves by
the same `idOrSlug` the room gate uses. An event that has not ended is refused
(exit 1, the message names its state). Stdout holds the JSON alone, so it can be
piped into a parser; the logs and the number of doctors go to stderr. The code is 0
only when the whole JSON was handed over: a reader that closes the pipe before that
gives 1, a wrong call 2 (`pnpm --filter` reports every failure as 1). Staff accounts are left out, and an account
migrated from the old platform (an `old_platform_people` row) until it holds a
`partner-data-sharing` consent row (043 EARS-16).

## The gate — one policy, evaluated server-side

Admission is `authenticated ∧ registered ∧ live` (design §2), evaluated in that
order so the refusal maps to the correct EARS-6 access branch:

1. **Authenticated** — the 003 BFF session. The global `AuthzGuard` refuses an
   unauthenticated caller (401) and any non-`doctor_guest` role (403) before the
   handler runs; a null subject in the handler is defence-in-depth (401).
2. **Registered** — the caller's `(doctor, event)` pair is present in the 005
   `EventRoster`. **Reused, not reimplemented** — the check reads the roster via
   the injected `RegistrationService` (`state()`); 006 adds no registration
   primitive and creates no registration. Absent ⇒ 403 (portal routes to
   register, 005).
3. **Live** — the 004/007-owned `EventLifecycleState` is `live`. Read read-only
   via this module's thin `RoomRepository` view of the `events` aggregate; 006
   reads the state 007 writes, never mutates it. Non-`live` ⇒ 409 (portal shows
   the 004 lifecycle state).

The **`policy`** classification (not `fast-path`) records that the `doctor_guest`
role alone is necessary but **not sufficient** — the registration-and-live gate
is a resource-scoped decision (EARS-8; ADR-0001 §2). There is no object-level
ABAC predicate (`objectAttrs`), so the gate does not depend on the `IPolicyEngine`
(DSO-27): the guard enforces the role precondition and this module's service
evaluates the resource-scoped rule and refuses server-side. See
`authz/README.md` → "Object-level policy engine" for the runtime split.

## Exported symbols

- `RoomModule` — the Nest module (controller + service + repositories + the
  `ROOM_HEARTBEAT_INTERVAL_SECONDS` config binding). Imports `RegistrationModule`
  (the 005 `EventRoster` read), `PointsModule` (025 `PointsEngine.record`),
  `LearningAttendanceModule` (the 024 attendance facts), `EventPollsModule` (052,
  the poll of a viewer) and `RoomChannelModule` (the Centrifugo gateway).
- `AttendanceFactsProducer` — 025 EARS-9 (#3845): `recordEventEnd(tx, event)`
  reports one `attendance.confirmed` per doctor with presence when the event
  ends, inside the end's transaction: it writes the outcomes first and reads those
  with minutes above 0 (`ParticipationOutcomesService.writeAtEnd`,
  `attendanceAtEnd`; the registration is null when it was retired);
  share over the scheduled `duration_min`, floored and clamped 0…100; returns
  the after-COMMIT publish. Run by every move into `ended` — 007 `CloseRoom`
  and the generic admin `transition` alike; it reports facts only, the seeded
  rules decide the award (`accrual.participation`) and the settle of a held
  price (`spend.settle`, 025 EARS-19). From the same rows and share it writes the
  024 learning facts (`LearningAttendanceProducer.recordOnline`: `event-attended`
  and, for the modules whose club the event is, `club-attended`; 024 EARS-63).
- `RoomService` — the admission gate (`admit`; `admitRegistered` is the same gate
  without its live condition, for the vote alone),
  `roomConfig(idOrSlug, sub)` issuing the `RoomConfig` grant, and
  `recordHeartbeat(idOrSlug, sub)` appending one beat + returning the ack. Domain
  errors: `RoomEventNotFoundError` (→ 404), `NotRegisteredError` (→ 403),
  `RoomNotLiveError` (→ 409); the registration layer's `UnknownSubjectError`
  propagates (→ 401).
- `RoomRepository` — the thin read-only `{ id, state, streamConfig }` view of the
  `events` aggregate + its `stream_config` child (the `live` condition + the
  EARS-2 embed source); reads the 004/007 lifecycle state + stream config, never
  writes them.
- `PresenceRepository` — the EARS-4 durable append-only presence write:
  `appendBeat(userId, eventId)` (INSERT-only, server-stamped instant) +
  `findUserIdBySub` (the 003 mirror read, read-only) + the EARS-5
  `countLivePresence(eventId, windowSeconds)` (the distinct-doctor count inside the
  `2 × N` count-only freshness window) and `nextPresenceExpiry(eventId,
windowSeconds)` (the soonest
  instant a latest beat can cease to be fresh — feeds the `PresencePublisher`
  expiry timer). This grace adds no trailing sponsor minutes. No update/delete
  surface — the structural half of the append-only contract.
- `ParticipationOutcomesModule` / `ParticipationOutcomesService` — the outcomes of
  an event's registrations (above): `writeAtEnd`, `applyMark`, and the two reads
  `attendanceAtEnd` and `attendees`. A module of its own, because the 005
  `RegistrationModule`, which this module imports, writes outcomes too; it also
  binds `ROOM_HEARTBEAT_INTERVAL_SECONDS`.
- `PresenceExportService` — the EARS-5 sponsor export: `exportEvent(idOrSlug)` →
  the `EventPresence` read model, or a refusal for an unknown event and for one
  that has not ended. Surfaced by the `presence:export` CLI
  (`presence-export-cli.ts` → `scripts/presence-export.ts`) — NOT a public endpoint
  (EARS-8).
- `resolveRoomStream` (`provider-enum.ts`) — the pure EARS-2 read: the stream
  config → the grant's `stream`, provider from the closed enum, fail-closed to
  `null` on absent/unknown provider (never URL-sniffed).
- `CentrifugoChatGateway` (`../room-channel/chat.gateway.ts`) — the EARS-3 chat gateway:
  `credential(userId, eventId)` (mint the gate-scoped subscribe-only connection
  token, or `null` when unconfigured), `publish(eventId, message)` (the sole
  server-mediated publish over the Centrifugo HTTP API), `authorTag(userId)` (the
  stable, non-reversible, PII-free author tag), and `channelForEvent`. Its config
  (`ROOM_CHAT_CONFIG`) is resolved from `CENTRIFUGO_*` env by `resolveRoomChatConfig`
  (`null` ⇒ chat disabled). Domain error: `ChatUnavailableError` (→ 503). Also
  carries `publishPresenceCount(eventId, count, audience)` — the EARS-5 realtime
  push: publishes the typed `presence-count` message (with `skip_history`) onto
  the shared `room:event:<id>` channel while the event shows the count to
  viewers, otherwise onto the staff-only `room:staff:<id>` channel that only a
  staff caller's credential lists (`credential(userId, eventId, staff)` →
  `staffChannel`, 006 EARS-19); best-effort (failures are swallowed; clients
  degrade to the heartbeat-ack refresh).
- `PresencePublisher` (`presence-publisher.service.ts`) — the EARS-5
  publish-on-change service: recomputes the live distinct-doctor count on each
  accepted beat and when a stopped beat stream reaches its `2 × N` expiry
  (per-room in-memory timer armed at
  `nextPresenceExpiry`, re-armed on beats), publishes via
  `CentrifugoChatGateway.publishPresenceCount` ONLY when the count or its
  audience changed (last-published latch; the event's `show_presence_count` is
  read at each publication — 006 EARS-19). `refresh(eventId)` is the toggle
  hook `UpdateEvent` calls when the setting changes on a `live` event: it
  re-publishes the unchanged count to the new audience at once. Fire-and-forget from `recordHeartbeat`; state is
  in-memory per api instance (Phase-0 scope — see `DEBT.md`).
- `RoomPollsController` — `GET /v1/events/:idOrSlug/poll` + `POST
/v1/events/:idOrSlug/polls/:pollId/vote` (052 EARS-5, EARS-6): the caller is
  admitted here, at most 60 reads and 30 votes a minute per account and no
  ceiling per address, and `event-polls` does the rest. The vote skips the live
  condition because an open poll proves it, and a repeated vote must succeed
  after the broadcast.
- `gated` (`gated.ts`) — the shared shell of every gated handler: the subject of
  the session, and the gate's refusals as 401 / 403 / 404 / 409.
- `RoomController` — `GET /v1/events/:idOrSlug/room` (EARS-1) + `POST
/v1/events/:idOrSlug/heartbeat` (EARS-4) + `POST /v1/events/:idOrSlug/chat`
  (EARS-3), all `doctor_guest`-authenticated with the resource-scoped `policy` gate
  (EARS-8).

## Boundaries & tracked seams

- **Sibling handlers layer onto this gate.** The gated `RecordPresenceHeartbeat`
  command (EARS-4) and `PostChatMessage` (EARS-3) both evaluate the **same** `admit`
  decision before their append / publish, and both extend the `RoomConfig` shape
  **additively** (EARS-4's cadence, EARS-2's `stream`, EARS-3's `chat` credential).
  EARS-5 (`ParticipationOutcomesService`) counts those same beats once, when the
  event ends, and adds no public surface.
- **Room-close stops capture (EARS-7).** Once the event leaves `live` (the director
  closes the room, feature 007) the shared `admit` gate's `live` condition fails, so
  the grant read, the heartbeat, and the chat post are each refused server-side with
  a `409` carrying the truthful `ended` state — a late beat/post lands nothing, and
  the sponsor minutes (EARS-5) are computed over the beats captured while the room
  was open (a refused-after-close beat never exists). EARS-7 adds no new code path;
  it PINS the close semantics as one coherent story
  (`test/room/room-close.e2e-spec.ts` + the portal `e2e/room-close.spec.ts`
  ended-degradation run).
- **Chat rides Centrifugo (already in the stack).** EARS-3 adds a `room:event:<id>`
  channel + a gate-scoped subscribe-only connection token — **no** new transport.
  The `room` namespace (history + presence, client-publish off) is declared in the
  dev-stand `infra/dev-stand/centrifugo/config.json`; the token HMAC secret is
  `CENTRIFUGO_TOKEN_HMAC_SECRET` (must match the Centrifugo config's
  `client.token.hmac_secret_key`). Centrifugo endpoint/keys are read from
  `CENTRIFUGO_*` env, never hardcoded.
- **Seam → feature 007.** The `live` window (room open/close) and the stream
  config are authored/driven by 007; until 007 lands, the gate is built +
  E2E-driven against **seeded live events with a seeded roster** (tracked on
  parent #576). "Done against the real dependency" = the room opens/closes via
  007 director controls and instantiates the player from 007-authored config.
- **Cadence N is config, not code.** `heartbeatIntervalSeconds` is read from
  `ROOM_HEARTBEAT_INTERVAL_SECONDS` (default 60 s); an operator-confirmed
  different cadence changes config, never the spec or code (design §5).
