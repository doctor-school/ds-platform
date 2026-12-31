---
title: "006 — Webinar room: embed player, live chat, heartbeat presence (Design)"
description: "Design: the room vertical — a registration-and-live-gated RoomConfig read (provider enum rutube|youtube|vk|cdnvideo, embed ref, Centrifugo chat token, heartbeat interval N), the PostChatMessage command publishing to a Centrifugo room channel, the RecordPresenceHeartbeat command appending to a durable append-only Postgres presence table, the concurrent-tab-coalesced per-doctor presence-minute derivation parameterized over N, the three denied-access branches (auth 003 / register 005 / not-live 004), room-close stopping capture, and the seams to 003 (auth), 004 (event page/join), 005 (roster admission basis), 007 (director open/close + stream config). The room header carries the portal's first light/dark theme toggle (portal-wide .dark mechanism, FOUC-guarded, localStorage-persisted) and an initials avatar from a just-in-time collected display name (users-mirror column, self-only exposure). Built to the archive/archive-room-v1.dc.html canvas from @ds/design-system tokens."
slug: 006-webinar-room
status: In dev
tracker: https://github.com/doctor-school/ds-platform/milestone/7
lang: en
---

# 006 — Webinar room: embed player, live chat, heartbeat presence (Design)

## Production amendment — staff accounts on the self-profile and presence (2026-09-30, #2456)

The display-name endpoints and the presence reads are running in production. This amendment changes two statements only. First, the `required_roles: doctor_guest` classification of `PUT`/`GET /v1/me/display-name` (§11) now reads `doctor_guest | platform_admin`; it stays self-only by the session `sub` and `fast-path`. Second, `countLivePresence`, its expiry query and the sponsor export (`ParticipationOutcomesService.attendees`) apply the shared `isParticipant` predicate (`apps/api/src/auth/staff-role.ts`), so a staff account is never counted in the room population or the presence minutes. Mechanics of the `users.role` staff marker: 003 design, production amendment of the same date.

## 1. Architecture overview

Feature 006 is the **room vertical**: one registration-and-live-gated read (`RoomConfig`) and two gated commands (`PostChatMessage`, `RecordPresenceHeartbeat`) in `apps/api`, plus the room surface in `apps/portal`. It owns **no** auth primitive (reuses shipped 003), **no** registration (reads the 005 `EventRoster` as the admission basis), and **no** event authoring / room open-close (reads the 007-owned `EventLifecycleState` + stream config). It **produces** the durable presence beats the sponsor report draws from.

```mermaid
flowchart LR
  subgraph Browser
    RM[Portal /webinars/:slug/room — player + chat + visibility-gated heartbeat]
  end
  subgraph apps_api[apps/api]
    Q1[GET /v1/events/:idOrSlug/room — RoomConfig  authenticated·doctor_guest·policy]
    C1[POST /v1/events/:idOrSlug/chat — PostChatMessage  policy]
    C2[POST /v1/events/:idOrSlug/heartbeat — RecordPresenceHeartbeat  policy]
    GATE[Gate policy: authenticated ∧ registered ∧ live]
  end
  PG[(Postgres — append-only presence table)]
  CF[[Centrifugo — room channel / realtime fan-out]]
  AUTH[feature 003 — BFF session]
  P004[feature 004 — event page / join path / lifecycle state]
  P005[feature 005 — EventRoster registration record]
  W007[feature 007 — open/close room + stream config]

  RM -->|read room config| Q1 --> GATE
  RM -->|post message| C1 --> GATE --> CF
  RM -->|heartbeat immediate + every N s while visible| C2 --> GATE --> PG
  GATE -. reads roster .-> P005
  GATE -. reads lifecycle state .-> P004
  Q1 -. reads provider enum + embed ref .-> W007
  RM -. subscribe room channel .-> CF
  RM -. unauth → auth .-> AUTH
  PG -. per-doctor minutes (manual export) .-> RPT[sponsor report — wave 1 manual / wave 2 auto]
```

The gate is **server-side and singular** — the same policy (`authenticated ∧ registered ∧ live`) guards the config read, the chat publish, and the heartbeat append. There is **no** soft UI wall: an ungated caller never receives player config, a chat credential, or a recorded beat (§2). The only durable write 006 owns is the append-only presence beat; the only surface it owns is the room.

## 2. The gate — one policy, three protected operations

Admission is a **policy** evaluation (ADR-0001 §2, `auth_check: policy`), not a role fast-path: role alone (`doctor_guest`) is necessary but not sufficient. The three conditions:

1. **Authenticated** — a valid 003 BFF session (else EARS-6 routes through auth).
2. **Registered** — `(user_id, event_id)` is present in the 005 `EventRoster` (else EARS-6 guides to register).
3. **Live** — the single `EventLifecycleState` is `live` (else EARS-6 shows the 004 lifecycle state; and EARS-7 closes an open room when it leaves `live`).

```mermaid
sequenceDiagram
  participant B as Browser (doctor)
  participant API as apps/api (gate policy)
  participant R as 005 EventRoster
  participant L as 004/007 EventLifecycleState
  B->>API: GET /v1/events/:slug/room  (session cookie)
  API->>API: authenticated? (003 session)
  alt not authenticated
    API-->>B: 401 → portal routes through 003 auth (EARS-6)
  else authenticated
    API->>R: registered(user, event)?
    alt not registered
      API-->>B: 403 → portal guides to register (005) (EARS-6)
    else registered
      API->>L: state == live?
      alt not live
        API-->>B: 409 → portal shows 004 lifecycle state (EARS-6)
      else live
        API-->>B: 200 RoomConfig { provider, embedRef, chatToken, heartbeatIntervalSeconds }
      end
    end
  end
```

- The **same gate** wraps `PostChatMessage` and `RecordPresenceHeartbeat` — a message or beat from an ungated caller is refused server-side (EARS-1, EARS-8). The gate is enforced in the backend before any Centrifugo publish or Postgres append.
- **No soft wall.** The portal never renders the player, subscribes to the chat channel, or starts the heartbeat loop before a `200 RoomConfig` — a denied read routes (EARS-6), it does not hide a rendered player behind a modal.
- The distinction from earlier slices: 004's reads are `public`, 005's writes/reads are `fast-path` `doctor_guest`; 006 is the **first `policy` auth_check** in the webinar domain, because registration+live is a resource-scoped decision the role alone cannot make.

## 3. The embed player — explicit provider enum, never URL-sniffing

`RoomConfig.provider` is a **closed enum** authored in the event stream config (007): `rutube | youtube | vk | cdnvideo` — the RU-reachable, embeddable providers. The shared enum (`StreamProviderSchema` / the `stream_provider` DB enum) also carries **`kinescope`** (ADR-0017 §1), the video host of recorded lesson video: its `embedRef` is the opaque Kinescope video id, and a Kinescope source enters only through 024's upload-and-handoff (024 EARS-44, EARS-47), never by hand. **024 is its first consumer** — the `video` step and the `interactive-series` parts; live rooms keep the four live providers above, and neither the 007 stream config nor the 014 recording form offers `kinescope` until their own specs choose it (ADR-0017 §1). **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — a live room also plays `kinescope`; its source is the Kinescope event that 007 creates, still never typed by hand. See «Amendment — 2026-12-30».]**

```mermaid
erDiagram
    event ||--o| stream_config : "has (authored in 007)"
    stream_config {
      uuid event_id "FK event.id"
      text provider "enum: rutube | youtube | vk | cdnvideo | kinescope (a live broadcast; also recorded lesson video, 024)"
      text embed_ref "provider-scoped stream reference (never URL-sniffed)"
    }
```

- The portal instantiates the embed by **switching on `provider`**, using `embedRef` as the provider-scoped stream reference — an iframe to each provider's own published embed endpoint. It **never** parses the URL string to guess the provider (the legacy mistake, recon §5). The per-provider `embedRef` shape is validated at the 007 SSOT boundary (`@ds/schemas` `EMBED_REF_SHAPES`):
  - `rutube` / `youtube` — an opaque provider id (`rutube.ru/play/embed/<id>`, `youtube.com/embed/<id>`).
  - `vk` — `oid_id` with an **optional** `_hash` suffix. VK's current «Встроить» dialog for a **public** video emits `video_ext.php?oid&id&hd` with **no hash** and the player renders from oid+id alone (live-verified 2026-07-24), so a bare `oid_id` is valid; **private/unlisted** embeds carry the extra server-minted `hash`. Either way the reference stays an opaque id (not a link), so the no-URL-sniffing invariant holds unchanged: the portal re-composes `vk.com/video_ext.php?oid&id` and appends `&hash` only when the ref carried one. Live broadcasts use the same shape.
  - `kinescope` — an opaque Kinescope video id (024 EARS-44); the player is built through the Kinescope IFrame API with the step read's `drmAuthToken` (024 EARS-50, EARS-52), never from a URL. **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — in a live room the reference is the id of a Kinescope event and the token comes from the room read. See «Amendment — 2026-12-30».]**
  - `cdnvideo` — the **stored-URL exception**. CDNVideo provisions a whole hosted Aloha-player page per stream and hands the customer that URL; there is no bare stream id, so `embedRef` **is** the full player URL and the room embeds it verbatim. Because that value flows straight into the `<iframe src>`, its `EMBED_REF_SHAPES` entry is a strict **https + host + path allowlist** pinned to `playercdn.cdnvideo.ru/aloha/players/` — the **SSRF guard** that keeps a mis-authored 007 config from pointing the frame at an arbitrary origin. This is the one provider whose reference is a URL; the id-style providers still reject a URL-shaped paste.
- **No off-platform / direct link in the room.** The room renders the embed **only** — there is deliberately no "watch on the provider's site" affordance. The platform must not invite viewers off-platform: heartbeat-covered in-room time is the sponsor value — a browser-observed record, not proof of physical attention; an off-platform link moves viewing outside that evidence and directs the audience away (owner decision 2026-07-24). A refused embed degrades to the truthful "stream unavailable" state, not an escape hatch.
- **Operational default — RU audience → RU-reachable, embedding-enabled provider (Rutube the standing default).** RU-audience events broadcast on a **RU-reachable provider with embedding enabled**, and **Rutube is the standing default**; the provider per event stays an **owner call** authored in 007. This is an operational broadcasting default (which provider a given эфир uses), **not** a code constraint — the enum and the embed switch are provider-neutral. The four enum values (`rutube | youtube | vk | cdnvideo`) are exactly the RU-reachable, embeddable providers vetted for the audience (#1154); the admin surface (007) warns when a chosen provider risks embedding restrictions for the RU audience (#1135).
- **Unknown/absent provider** → a truthful "stream unavailable" room state (EARS-2), never a guessed embed. This is the fail-closed default when 007's stream config is incomplete.
- **Extending the enum is a migration.** Adding a further provider is an additive change to the enum (`ALTER TYPE … ADD VALUE`) + a new embed branch + its `EMBED_REF_SHAPES` entry, not a shape 006 pre-builds. The enum lives in `packages/schemas/` (Zod), the single SSOT the API, the DB enum, and the portal share.

### 3.1 Player failure states — watchdog + truthful status + in-room retry (EARS-18)

`resolveEmbed()` historically knew only two states — «config present → iframe» and «config absent → unavailable», decided **solely by config presence**. A failure **inside** the iframe (the 2026-07-22 case: a Rutube CDN-edge timeout, an endless spinner) is invisible to the room: a cross-origin iframe is opaque to the parent, and `iframe.onload` **fires even on a provider error page**. So the room needs an explicit **runtime player-state machine**, distinct from the config-absent EARS-2 "stream unavailable" state.

**Two failure grades keep the status truthful.** The watchdog alone cannot distinguish a genuinely-stalled stream from a healthy-but-unobservable one (an embed whose handshake never arrived — youtube, rutube, or a vk src built without `js_api=1` — is opaque to the parent). Covering a possibly-healthy video with a "stream not loading" overlay + auto-retry would itself be untruthful (and an auto re-create would interrupt working playback). So a watchdog stall is **graded** by whether any positive signal was ever observed (`everReady`):

- **CONFIRMED** — an observed provider error (`onError` / `player:error`), OR a watchdog stall **after** the handshake was established (a real signal loss). The room COVERS the embed with a specific truthful overlay and runs the bounded auto-retry.
- **SUSPECTED** — a watchdog stall with **no** positive signal ever seen on a provider that COULD have spoken (youtube, rutube, or a vk src built without `js_api=1`). The room CANNOT prove failure, so it shows a **non-covering advisory banner** beside the still-visible, still-interactive embed and does **not** auto-retry (manual «Перезапустить плеер» only).

**A structurally silent provider is graded by neither.** cdnvideo exposes no parent API at all, so a watchdog stall on it carries **no information**: the banner would appear on _every_ cdnvideo эфир regardless of whether the stream is healthy, which makes it a guess rather than a status. cdnvideo therefore mounts straight into **`Unverified`** — the watchdog does not run for it, no grade is ever assigned, nothing covers or annotates the embed, and the room offers **no remedy of its own** — the provider's own in-iframe controls are the only affordance. A permanently visible room-owned control is the same intrusion as a permanently visible banner, so the room renders **nothing of its own** over a cdnvideo embed (owner decision 2026-09-06).

```mermaid
stateDiagram-v2
  [*] --> Loading: observable provider mounted (config present)
  [*] --> Unverified: cdnvideo mounted — structurally silent, never graded
  Loading --> Playing: playing signal observed (provider event)
  Loading --> Ready: ready/buffering signal (handshake established, everReady:=true)
  Ready --> Playing: playing signal observed
  Loading --> Suspected: watchdog elapsed, no handshake ever (everReady=false)

  Ready --> Confirmed: watchdog elapsed after handshake (real stall)
  Loading --> Confirmed: provider onError / player:error
  Ready --> Confirmed: provider onError / player:error
  Confirmed --> Retrying: auto-retry (bounded)
  Confirmed --> Playing: «Перезапустить плеер» OR provider recovery
  Suspected --> Playing: «Перезапустить плеер» OR playing signal (recovery)
  Retrying --> Playing: playing signal observed (recovery)
  Retrying --> Confirmed: retry exhausted / still no signal
  note right of Confirmed
    COVERING truthful overlay
    (canvas-styled, typed catalog)
    + bounded auto-retry.
  end note
  note right of Unverified
    cdnvideo ONLY, from mount.
    Bare provider iframe: NO banner,
    no overlay, no room-owned control
    — the room claims nothing and
    offers nothing. No playing signal
    can ever arrive, so the state
    never changes.
  end note
  note right of Suspected
    NON-COVERING advisory banner;
    embed stays visible; manual only.
    NEVER a silent black frame,
    a full page reload, or an
    off-platform link.
  end note
```

- **Watchdog is the detection floor (parent-observable providers only).** A named portal design constant `PLAYER_WATCHDOG_MS` (default **~20 s**) bounds the time from embed mount to the first observed playing signal; elapsing with no signal grades to `Suspected` (no handshake) or `Confirmed` (post-handshake stall) (EARS-18.1). It is armed **only for a parent-observable provider**: on a structurally silent one an elapsed watchdog proves nothing, so it never runs there (see `Unverified` below). Where it does run it is the detection floor an opaque cross-origin iframe otherwise denies — but on its own it can only ever raise the SUSPECTED grade (it cannot prove a failure it cannot observe). **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — `kinescope` has its own budget and no SUSPECTED grade. See «Amendment — 2026-12-30».]**
- **Provider events layer on top where they exist (EARS-18.2).** A `ready`/`buffering`/`playing` signal establishes the handshake (`everReady`); an `onError`/`player:error` is a CONFIRMED failure. Observed from official provider docs (design facts, cited):

  | Provider      | Parent-observable API                                                        | ready / playing / buffering                                                                                                                                                                                                                                                                                                                        | Errors (codes)                                                                                  | In-place reload (no iframe re-create)                                                                |
  | ------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
  | **youtube**   | IFrame Player API (`enablejsapi=1` + `origin`)                               | yes / yes / yes                                                                                                                                                                                                                                                                                                                                    | **yes, with codes** — 100 = unavailable; 101 / 150 = embedding disabled by owner; 153 = referer | yes (`loadVideoById`)                                                                                |
  | **rutube**    | postMessage JSON API                                                         | yes (`player:ready`) / yes / yes (`player:changeState`)                                                                                                                                                                                                                                                                                            | yes (`player:error`) — **message only, no cause codes**                                         | yes (`player:changeVideo`)                                                                           |
  | **vk**        | postMessage JS API — **only with `js_api=1` in the embed src**               | yes (`inited` handshake) / yes (`started`, `timeupdate` `state: "playing"`) / yes (`timeupdate` `state: "unstarted"`)                                                                                                                                                                                                                              | no error event observed — a stall shows as an absent/non-advancing `timeupdate`                 | no — iframe re-create only                                                                           |
  | **kinescope** | Kinescope IFrame API (a live broadcast, EARS-20; recorded lesson video, 024) | yes (the IFrame API handshake — `create` resolving; `Loaded` follows once the media and its DRM licence are up) / yes (`Play`, `Playing`; **`TimeUpdate {currentTime, percent}` — it has a clock**; `DurationChange`; `Pause`; `Ended` for a recording — the end of a live broadcast is `Pause` with an ended playlist, EARS-24) / yes (`Waiting`) | yes (`Error {error}`) — **payload shape undocumented → generic CONFIRMED copy**                 | no — no reload or load-media method (`switchTo` is documented only for playlists) → iframe re-create |
  | **cdnvideo**  | none — the served bundles emit **no** parent-directed message                | nothing from a cross-origin iframe                                                                                                                                                                                                                                                                                                                 | nothing (its error UI renders inside the iframe only)                                           | no (in iframe mode)                                                                                  |

  **kinescope** is parent-observable and has a playback clock: its `TimeUpdate` drives the position the 024 `video` step reports (024 EARS-10, EARS-52) and its reported duration the media length, so it follows the observable-provider path of this machine (the handshake when the IFrame API's `create` resolves — the player inside the frame connected — then `Loaded` and `Playing`; `Error` → `Confirmed`; a retry re-creates the iframe). It is used by 024 for recorded lesson video, not in the live room. **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — the live room uses it too, with a waiting state between the handshake and `Loaded` and a time budget of its own. See «Amendment — 2026-12-30».]**

  So for **youtube** the room establishes the handshake on `onReady`/`onStateChange`, clears the watchdog on `PLAYING`, and maps `onError` to distinct CONFIRMED copy — **101/150 → «встраивание запрещено владельцем трансляции»** vs **100 → «видео недоступно»**; for **rutube** it establishes on `player:ready`, clears on `player:changeState(playing)`, and shows a generic CONFIRMED failure on `player:error` (no code to distinguish).

  **vk is observable — conditional on the embed src (`js_api=1`).** A live probe of a real VK live embed (2026-08-20) established that VK Video **does** emit parent `postMessage` traffic, but **only when the src carries `js_api=1`**: an `inited` handshake at roughly `t+4.5 s`, a `started` message when playback begins, and a recurring `timeupdate` (~every 265 ms) carrying a `state` of `"playing"` / `"unstarted"` plus an advancing `time`. The URL shape the portal builds today omits `js_api`, which is exactly why the parent observes **zero** events. Therefore:

  - `EMBED_REF_SHAPES` / the vk embed branch **must build the src with `js_api=1`** — `PROVIDER_EMBED_SRC.vk` appends it, and this parameter is a **contract of the design, not an optional tweak**: without it vk is unobservable and degrades to SUSPECTED-only.
  - `PROVIDER_HAS_PARENT_API.vk` is **true**. The room establishes the handshake on `inited`, clears the watchdog on `started` or a `timeupdate` whose `state` is `"playing"`, and — since VK exposes no error event — treats a post-handshake absence of advancing `timeupdate` beyond the watchdog as the CONFIRMED post-handshake stall, exactly like any other provider.
  - A vk embed whose `inited` never arrives is a **failed handshake** ⇒ SUSPECTED, never covered.

  **cdnvideo is structurally silent — never graded, it rests in `Unverified`.** A byte-identical probe of the served clappr bundle (60+ s of decoded playback → **zero** parent messages) plus a static scan of all three served bundles (no parent-directed `postMessage`; the clappr hits found are hls.js **worker** traffic, not parent traffic) establishes that no parent-observable signal exists to layer on. Its own error UI renders **inside** the iframe. So cdnvideo can never be observed at all — and an advisory the room would raise on every эфир regardless of the stream health is a guess, not a truthful status. cdnvideo therefore mounts directly in **`Unverified`**: no watchdog, no grade, no banner, no overlay, no auto-retry and no room-owned control of any kind — a bare provider iframe. This is a structural capability constraint verified by probe, not a TODO and not a deferral.

- **Bounded retry (CONFIRMED); manual-only (SUSPECTED), in-room always (EARS-18.3).** On `Confirmed`, the room **auto-retries up to `PLAYER_MAX_AUTO_RETRIES` (default 2)** with a delay (`PLAYER_RETRY_DELAY_MS`), re-creating the embed each attempt (or an in-place provider reload where supported); exhausted → the manual **«Перезапустить плеер»** affordance in the covering overlay. On `Suspected` there is **no** auto-retry (re-creating a possibly-healthy embed would interrupt it) — the advisory banner offers the same manual **«Перезапустить плеер»** from the start. For the permanently-unobservable **cdnvideo** the room offers **no remedy of its own**: no advisory, no overlay and no restart control — the provider's own in-iframe controls are the only affordance. The room has nothing truthful to say about a stream it cannot see, and a control it hangs over that stream permanently is an intrusion rather than a repair — the same intrusion as a permanent banner, in another shape. Every SUSPECTED case — a failed youtube/rutube/vk handshake — keeps its advisory banner until a playing signal or a manual restart clears it, because for those providers a signal genuinely can still arrive and a self-withdrawing banner would hide a real, observable failure. Both grades re-create the embed on the manual control and clear the status. **Never** `window.location.reload()` (a full page reload tears down the room, the chat connection, and resets the heartbeat context), and **never** a "watch on the provider's site" / off-platform link — heartbeat-covered in-room time is the browser-observed sponsor evidence, not proof of physical attention; an off-platform link moves viewing outside that evidence and directs the audience away (owner decision 2026-07-22; §3 no-off-platform bullet).
- **Recovery clears the status (EARS-18.4).** A playing signal observed after `Confirmed`/`Retrying`/`Suspected` — from an auto-retry, the manual restart, or the provider self-recovering — transitions back to `Playing` and clears the covering overlay or the advisory banner. The 2026-07-22 Rutube CDN edge self-recovered after ~22 s failover; with the watchdog + retry the doctor sees a truthful status and can restart rather than stare at a black frame while the CDN heals.
- **Presence is decoupled from player state (EARS-18.5).** The visibility-gated heartbeat loop (§5) runs from the room mount and is **not** wired to player state — a failed/retrying/unavailable player neither pauses nor resets the heartbeat, and the in-room presence count (§5) is unaffected. The doctor stays counted present while the room tab is visible, exactly as before. `room-presence.tsx` is already structurally independent of the player (EARS-4/EARS-5); this invariant records that the failure-state work must keep it so.
- **Rationale / evidence trail (#1125).** The defect is real and re-confirmed live 2026-07-22: a Rutube CDN edge (`river-*.rtbcdn.ru`) timed out on the HLS manifest → endless spinner in the embed; the player self-recovered only after ~22 s CDN failover, and on one browser never did. The always-present direct-watch link (PR #1133) was **NO-GO'd** by the owner (2026-07-22) because it routes doctors off-platform and in-room presence control is a key platform function; the on-platform truthful-status-and-retry remedy (Stage-A Вариант 1, owner pick 2026-07-24) is this section.

## 4. Live chat over Centrifugo

Chat rides **Centrifugo** (already in the stack — dev stand + engineering-readiness spec); 006 adds a room channel and a gate-scoped connection token, not a new transport.

```mermaid
sequenceDiagram
  participant B1 as Doctor A (browser)
  participant B2 as Doctor B (browser)
  participant API as apps/api
  participant CF as Centrifugo (room channel)
  B1->>API: GET /v1/events/:slug/room → RoomConfig.chatToken (gate-scoped)
  B1->>CF: subscribe channel room:event:<id>  (with chatToken)
  B2->>CF: subscribe channel room:event:<id>
  B1->>API: POST /v1/events/:slug/chat { text }   (gated)
  API->>CF: publish room:event:<id> { author, text, at }
  CF-->>B2: message pushed in real time (no reload)
  CF-->>B1: message echoed
```

- **Posting is server-mediated.** A message is posted through the gated `PostChatMessage` command; the backend authorizes the gate, then publishes to the channel. The `chatToken` grants **subscribe** to the room channel only — a client **cannot** publish directly to the channel without going through the gated command (EARS-3, EARS-8). This keeps the post path behind the same server-side gate as everything else.
- **Real-time fan-out, no reload** — subscribers receive each published message over the live connection (EARS-3).
- **History retention spans the session, not a window.** The `room` namespace keeps bounded history (`history_size: 100`, `history_ttl` = a full webinar + margin, 12 h) so a doctor reloading or (re)subscribing at any point in the эфир hydrates the recent conversation — the pane never states «Пока нет сообщений» over a live room after a quiet stretch. Retention is a config contract kept longer than the longest product session; `history_size` stays bounded so the buffer is capped regardless of TTL.
- **A dropped connection is truthful, never silent.** The connection token has a finite TTL and a long-lived websocket can drop and re-handshake, so the pane tracks the Centrifugo connection state across the whole session: a transient drop shows a reconnecting banner while the SDK retries with backoff; a terminal disconnect (the gate no longer admits — `getToken` threw `UnauthorizedError`, so the SDK stopped) prompts a reload. An established conversation is never left silently stale, and is never replaced by the empty-state (EARS-3). Copy resolves through the typed catalog (EARS-10).
- **Chat is not the presence record.** Centrifugo per-channel presence is ephemeral; it is not relied on for the sponsor minutes (§5). Chat availability tracks the room's open window: once the room closes (EARS-7), posting is refused.

## 5. Presence — server-authoritative heartbeat + durable append-only table

Presence is the **B2B deliverable** (per-doctor minutes for the sponsor). It is captured server-authoritatively and stored durably — never a client-trusted count, never the exposed-service-key client pings the legacy used (recon §6).

```mermaid
erDiagram
    users ||--o{ presence_beat : "emits (gated doctor)"
    event ||--o{ presence_beat : "captures presence for"
    presence_beat {
      uuid id
      uuid user_id "FK users.id (003 UserMirror)"
      uuid event_id "FK event.id"
      timestamptz beat_at "canonical instant (UTC), append-only"
    }
```

- **Append-only.** Each accepted heartbeat is one immutable row `(user_id, event_id, beat_at)` — no in-place update, no client-supplied minute count (ADR-0003 §3). The room open/close and first-entry facts are appended to `audit_ledger` (§6, ADR-0003 §6).
- **Cadence N is server config, default 60 s.** `RoomConfig.heartbeatIntervalSeconds` carries N to the client, which posts on that interval. The presence-minute derivation is **parameterized over N** — an operator-confirmed different cadence changes the config value, not the spec or the code (owner decision 2026-07-06). Legacy evidence was 60 s (recon §10-3), the default.
- **Visibility-gated client loop.** The client posts beats **only while the room tab is the visible, active tab** (Page Visibility API — `document.hidden` false): an immediate beat on entry/re-entry, then the N-second grid. A backgrounded tab emits no beats, so its minutes never count toward the sponsor report; returning visible emits an immediate beat and restarts the grid (EARS-4, owner decision 2026-07-07). A still-visible foreground tab keeps beating even if the person physically walks away — there is no truthful signal to distinguish that case without the deferred interactive confirmation. This is a **client-side capture gate** — the server still refuses any beat from an ungated caller or a closed room (§2, §6), and tab-coalescing is unchanged: two _visible_ sessions in the same interval still count once (concurrent-tabs bullet, EARS-5). NMO thresholds and interactive presence confirmations remain wave 2.
- **Concurrent tabs never inflate.** Per-doctor minutes are computed from the **distinct covered time**, not the raw beat count: beats from a doctor's parallel sessions for the same event **coalesce into one presence timeline** (e.g. bucket beats to the N-second grid and count distinct buckets, or union the covered intervals). Two tabs open in the same minute count as **one** minute (EARS-5). This is asserted in the presence-minutes e2e.
- **Minutes formula (illustrative).** `minutes ≈ (distinct N-second buckets a doctor emitted a beat in during the open window) × N / 60`, clamped to the room-open window (EARS-7). The exact aggregation is an implementation detail of the derivation, but it MUST be (a) parameterized over N and (b) tab-coalesced.
- **Wave-1 export is manual.** No report UI: the derivation yields a per-doctor `{ doctor, event, minutes }` set the operator exports manually for the first webinar's sponsor (EARS-5). The wave-2 auto-report «Отчёт партнёра V2» and auto-NMO consume this same data — 006 only captures it; the exact V2 columns/joins are a wave-2 owner call (PRD open question).
- **Realtime presence-count push (server-authoritative).** One durable accepted-beat source feeds two separate derivations: the live in-room counter (« · N» in the chat-column header, §8.1) counts distinct doctors whose latest beat remains fresh; sponsor minutes count accepted-beat N-buckets and receive no trailing grace. The live count is **never** Centrifugo native channel presence: native presence counts connections/tabs and would make the distinct-doctor count wrong. Sponsor reporting reads neither Centrifugo presence nor the `2 × N` count grace. On the beat/expiry path — when an accepted heartbeat, or a presence-window expiry, **changes** the distinct-doctor count — the api **publishes the recomputed count** to the room's realtime channel; the portal `RoomPresenceProvider` consumes the published value and renders it instantly, without waiting on the observer's own next beat. **Channel:** the count rides the **existing** room channel (`room:event:<id>`, §7) as a typed `RoomPresenceCountMessage` (a `type: "presence-count"` discriminant, so it never cross-parses a chat message) — reusing the already-provisioned Centrifugo AND the subscribe-only credential the `RoomConfig` grant already carried, so there is **no** dedicated presence channel, **no** second credential, and **no** new endpoint (the room's single Centrifugo connection, owned by the always-mounted chat panel, routes both). The api publishes only on a **change** (a per-room `lastPublished` latch). An accepted beat from a doctor **not already inside** the freshness window publishes the +1 within ~1 s; a concurrent-tab beat or quick re-entry while still fresh changes nothing and emits nothing. A **per-room timer**, armed for exactly the next `last accepted beat + 2 × N` freshness expiry and re-armed on each beat, catches stopped beats (a WebSocket close is irrelevant) and publishes the decrease within ~1 s **after** that expiry. This `2 × N` window is live-counter grace only: sponsor minutes are still derived from accepted-beat buckets over N and receive no trailing `2 × N` award. **Truthful degradation:** while the realtime channel is unavailable, `RoomPresenceProvider` falls back to the heartbeat-ack refresh path (#1136) — the count returned on each accepted beat — so the counter is beat-paced but **never silently frozen** on a stale value (EARS-5). Runtime/unit tests assert the timer-path causality. The #1139 low-N behavioral harness observes the end-to-end result with a fresh synthetic participant: +1 publication ≤~1 s after the accepted beat; stopped-beat age-out at `2 × N`, then decrease publication ≤~1 s.
- **No PII on public surfaces.** The presence data joins to the `users` mirror (003) at read/export time; no registrant PII is ever copied onto a public 004 surface (EARS-8; recon §6).

## 6. Room lifecycle & close (the 007 seam)

The room's **open window** is the event's `live` state, owned + driven by 007's director controls.

```mermaid
stateDiagram-v2
  [*] --> Upcoming: published (004)
  Upcoming --> Open: director opens room → live (007)
  Open --> Closed: director closes room → ended (007)
  Closed --> [*]
  note right of Open
    Room open: gate admits;
    beats + chat posts accepted;
    heartbeat loop runs
  end note
  note right of Closed
    Room closed: beats + posts refused;
    room degrades to truthful ended state;
    minutes computed over the open window
  end note
```

- **Open** = `live`: the gate admits registered doctors, beats and posts are accepted, the client heartbeat loop runs (EARS-1, EARS-3, EARS-4).
- **Close** = leaving `live` (→ `ended`): the server **stops accepting** heartbeats and chat posts for the event; a late beat/post is refused; the room degrades to the truthful ended state — the **end card** of §8.3 (EARS-7). Per-doctor minutes are computed over the beats captured **while open**.
- **Publishing the close to an open room is a 006↔007 seam.** A doctor sitting in the room learns the room closed only when their next gated request is refused; there is no realtime `room-closed` publication yet, because the close transition is 007's write. That publication (007 emits on `live → ended`, 006 subscribes on the room channel and swaps in the end card without a reload) is a **tracked seam**, not a silent gap — until it lands the room must never guess closure from the clock or the schedule, only from a server answer.
- **006 does not drive the transition** — it reads the state 007 writes. Until 007 lands, the open/close is simulated by transitioning **seeded** events (Dependencies); the "done against the real dependency" criterion is _the room opens/closes via 007 director controls and reads 007-authored stream config_ (§8).

## 7. Room endpoints

Three endpoints, all classified **`access: authenticated`, `required_roles: doctor_guest`, `auth_check: policy`** in the endpoint-authz matrix (ADR-0001 §2) — the registration-and-live gate is a policy eval (§2). DTOs are Zod schemas in `packages/schemas/` (ADR-0002 SSOT), shared by the API and the portal via the generated SDK.

- **`GET /v1/events/:idOrSlug/room`** → `RoomConfig` for the gated caller: `{ provider ∈ {rutube, youtube, vk, cdnvideo}, embedRef, chatToken, heartbeatIntervalSeconds }`. `200` only when authenticated ∧ registered ∧ live; `401`/`403`/`409` respectively drive the three EARS-6 branches. Per-caller (the `chatToken` is caller-scoped) ⇒ not a shared-cacheable resource. **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — the read also carries the viewer token and the stream version. See «Amendment — 2026-12-30».]**
- **`POST /v1/events/:idOrSlug/chat`** → `PostChatMessage`. Gate → publish to Centrifugo `room:event:<id>`; refused if the room is not open or the caller is ungated (EARS-3, EARS-7). Emits `ChatMessagePosted` (transient, not the presence record).
- **`POST /v1/events/:idOrSlug/heartbeat`** → `RecordPresenceHeartbeat`. Gate → append one immutable raw `presence_beat` row for every accepted call; refused once the room is closed (EARS-4, EARS-7). Concurrent tabs are not suppressed at write time. Only the EARS-5 derivations coalesce: the live count by distinct doctor within the freshness window, and sponsor minutes by distinct doctor/N bucket (§5). Emits `PresenceHeartbeatRecorded`. **[Amended 2026-12-23 ([#4995](https://github.com/doctor-school/ds-platform/issues/4995)) — the answer also carries `pollVersion`; polls and their two room endpoints: [052](../052-room-polls/052-design.md). In force with the third slice of 052.]** **[Amended 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)) — the answer also carries `streamVersion`. See «Amendment — 2026-12-30».]**

## 8. Portal surface (canvas-faithful)

Built from `@ds/design-system` tokens to the vendored `archive/archive-room-v1.dc.html` (ADR-0013; canvas = fidelity spec). The room's net-new units (the embed player frame, the chat panel) run the `build-ui-from-design-system` registry gate first (shadcn chat primitives / react-player + thin Rutube iframe per the epic adopt-vs-build), recorded in the PR.

### 8.1 The room — `/webinars/:slug/room`

- **Desktop** (Twitch-model, `unit-room-frame.dc.html` + `unit-chat-column.dc.html`): a **viewport-bounded flex shell** — the room fills the viewport height under the app header (`h-dvh`, `overflow-hidden`) and **nothing but the chat ledger scrolls**; the page never scrolls. A flex row: the **maximized player region** (`flex-1`, a dark letterbox filling the region — the embed iframe pinned `inset-0`, EARS-9: **no custom player chrome**, the provider owns its own controls; the live overlay badge + the canvas-styled unavailable state ride on top) on the left, with a **one-line context strip** under it (school/series eyebrow · title · speakers). The chat is a fixed **340px aside** (2px left border) that **collapses to a 44px rail** — a vertical «Чат эфира» label + a red unread badge that accumulates while folded (client state, no persistence); collapsing hides the chat panel but keeps it **mounted** so the Centrifugo connection never tears down on a UI fold. The chat column carries a header (heading + live presence count « · N» from the same aggregate the room header reads), the moderator pin, the **message ledger**, and the composer pinned at the bottom.
- **Chat ledger anatomy** (`unit-chat-column.dc.html`): a `flex-col-reverse` **stick-to-bottom** ledger — while pinned to the newest message (|scrollTop| < 32), arrivals autoscroll in; scrolled up, autoscroll pauses and a **«Новые сообщения ↓» chip** surfaces on each new message (cleared by a jump-to-newest or by re-sticking). Rows are **borderless single paragraphs** — a bold name slot inline with the text, **no timestamp, no avatar** (own message → «Вы» in the accent colour; others → the participant label + tag; the real-name + Спикер/Мод badge slot presumes #1121, out of scope — no dead placeholder).
- **Mobile**: **height-bounded** — a full-bleed `16/9` player (fixed), a one-line "what's on air" strip (red kicker · ellipsized title), then a tab strip. **Wave-1 tab set = Чат / О эфире** (the canvas's **Вопросы** tab is the named wave-2 deferral, §requirements Out of scope) — the active pane owns the remaining height, the chat ledger scrolls inside it, and the composer is pinned at the bottom of the Чат tab; О эфире is the read-only event context (title, speakers, program).
- **The «Задать вопрос» / «Вопросы» affordances are not built** in wave 1 (question-to-lecturer is wave 2) — the desktop aside is a single chat pane, and the mobile tab strip omits Вопросы. This is the exact analogue of 005 shipping only the `my-events` Предстоящие tab.
- **"Stream unavailable" state** (EARS-2): when the provider is unknown/absent (no stream configured), the player region renders a truthful, canvas-styled unavailable state (dark region) — no guessed embed, keeping the room chrome. This is the **config-absent** dead-end (pending 007 config); it is distinct from the **runtime failure** state below (a configured embed that fails to play).
- **Player failure state** (EARS-18, §3.1): a configured embed that mounts but never starts playing (watchdog elapsed, or a provider `onError`) renders the truthful in-frame status overlay (canvas-styled, «Трансляция не загружается» / for YouTube the distinct «встраивание запрещено владельцем трансляции» vs «видео недоступно») over the dark player region — the room auto-retries (bounded) and then surfaces the **«Перезапустить плеер»** outline button that **re-creates the embed** (never a full page reload, never an off-platform link), clearing on recovery. A SUSPECTED grade instead renders the non-covering advisory beside the live embed; the structurally silent cdnvideo shows nothing of its own at all — it rests in `Unverified` from mount as a bare provider iframe (no advisory, no overlay, no restart control). The room chrome, chat, and heartbeat keep running throughout.
- **Ended state — the end card** (EARS-7, §8.3): distinct from both of the above. Once the room is closed the player region carries the calm end card, chat history stays readable, and the composer is replaced by the truthful ended line.
- **Visibility-gated heartbeat** (EARS-4): no visible affordance — room entry sends an immediate beat, then the heartbeat loop runs on the `RoomConfig.heartbeatIntervalSeconds` cadence **while the room tab is the visible, active tab** (Page Visibility API — `document.hidden`), with **no** doctor-facing "prove you're here" control; when the tab is backgrounded the loop pauses (its minutes do not count toward the sponsor report), and returning it to visible sends an immediate beat before restarting the N-second cadence.
- **Room header (canvas):** alongside the room chrome the header carries two doctor-facing controls from the canvas — the light/dark **theme toggle** (the canvas **44×44 icon-button** in the header's icon-button family, the portal's only visible theme control until #510; mechanism + look in §10) and the **initials avatar** derived from the doctor's real display name (JIT-collected; §11). The avatar is the shipped DS `avatar.tsx` primitive; the theme toggle is the canvas icon-button built from tokens — the DS `switch.tsx` stays the FORM switch primitive and is **not** the room-header theme control (owner Stage-B decision 2026-07-12; ADR-0013 canvas-wins).

### 8.2 Time, copy & i18n

- **МСК (EARS-10).** Any **absolute** time in the room (the «О эфире» program schedule) is formatted in `Europe/Moscow` labeled **МСК** via the shared 004/005 formatter — never the viewer's local timezone (Playwright asserts no drift by overriding `timezoneId`). The live-elapsed indicator («В эфире · N мин») derives from the event's canonical `startsAt`. Before that instant the same header pill is the neutral `label` badge with the start time («Начало в 19:00 МСК»; «В 19:00 МСК» on a narrow header, where the full wording does not fit; a long zone label such as «МСК+2:30» wraps there to a second line, never clipped), visible at every width, while the minutes stay desktop-only. The rule covers every live claim of the room: before the start the player badge is not rendered, the mobile eyebrow reads «Эфир не начался», and the «О эфире» text reads «Эфир начнётся в 19:00 МСК. …» with the pill's own time label; after the close that text reads «Эфир завершён». The phase is derived once, in `RoomShell` (`useBroadcastMinutes`), and handed to the header and the view, so all of them change on one 15 s clock tick of the open page; the pill stays one `role="status"` element, so the switch is announced politely. The server passes the instant it rendered at, and the first client render repeats it, so a clock that crosses the start in between raises no hydration mismatch. **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) and 2026-12-29 ([#2547](https://github.com/doctor-school/ds-platform/issues/2547)) — the zone, its label and the range of days are shown by the one rule, 004 EARS-12 read under [004 «Amendment — 2026-12-29»](../004-event-page-listing/004-requirements-en.md).]**
- **Copy & i18n (EARS-10).** All user-facing copy (the live badge, room chrome, chat placeholder/labels/empty-state, the access-branch guidance, the "stream unavailable"/ended states) resolves through the typed message catalog established in 003 (EARS-21) and reused in 004/005. RU ships now; no hardcoded string survives the `apps/portal` ESLint gate.

### 8.3 The ended state — the end card (EARS-7)

The closed room is a **product surface**, not a dead page. Owner decision 2026-08-20 (verbatim): «Вариант 2 по #1238».

- **Composition.** The player region — the whole area the embed occupied — is replaced by a calm, full-area **end card**: the эфир has ended, the **recording will appear in «Мои события»** (the 005 surface; the recording hand-off itself is the tracked #1188 obligation, so the card promises the destination, never a link that does not yet resolve), and a pointer to the **nearest upcoming эфиры**. Room chrome (header, theme toggle, avatar) stays.
- **Chat degrades, it does not vanish.** The ledger stays mounted and **readable/scrollable** — the transcript is the value the doctor came back for. Only the **composer** is swapped for a truthful ended line from the typed catalog; a silently disabled input, or one that accepts text and then fails, is banned (EARS-10 copy rules apply).
- **Option 1 is the first step, not a competing design.** The minimal «ТВ-заставка» (the plain "broadcast has ended" placard) is the card's **first increment** — the same component, the same slot; the recording pointer and the upcoming-эфиры block layer into it afterwards without a rewrite. Shipping the placard first is planned sequencing, not a stub.
- **Entering the ended state.** Today: on the next gated request being refused (the room never infers closure from the clock). With the §6 006↔007 realtime `room-closed` publication: immediately, without a reload.
- **The look is a product decision, not a lead call.** The card's visual design goes through the ADR-0013 cycle — vendored canvas → Stage-A option choice by the product owner → Stage-B live re-confirmation — **before** it is built.

## 9. Seams (consumed by / consumed from other verticals)

Each seam is a **tracked** dependency, not a silent stub (AGENTS.md §6 F-22; wired by `open-ears-issues` step 4).

| Seam                                | Owner              | 006's relationship                                                                                            | "Done against the real dependency" criterion                                                          |
| ----------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Auth session                        | 003                | Reused verbatim; an unauthenticated visitor routes through 003. 006 adds no auth primitive.                   | The room gate reads the live stand's real 003 session (verified here).                                |
| Event page / join path / lifecycle  | 004                | The room is entered from the 004 page/join path; a non-`live` event falls back to the 004 lifecycle state.    | The room is entered from the real 004 page (sequenced after 004 on `main`).                           |
| Registration record / `EventRoster` | 005                | Admission reads the 005 roster; an unregistered doctor routes to 005. 006 creates no registration.            | Admission gates on real 005 registrations (sequenced after 005 on `main`; the 005↔006 blocking link). |
| Director open/close + stream config | 007                | 006 reads the `live` window + provider enum/embed ref; built on seeded live events + stream config until 007. | The room opens/closes via 007 director controls and instantiates the player from 007-authored config. |
| Realtime transport                  | Centrifugo (stack) | Chat + a gate-scoped connection token on a room channel; no new infra decision.                               | Chat fans out over the dev-stand Centrifugo (verified on the live stand).                             |
| Sponsor report / auto-NMO           | wave 2             | 006 **produces** the durable presence beats; wave-2 verticals derive the auto-report + NMO from them.         | The wave-2 report/NMO draws exactly the captured beats (verified in the report vertical).             |

006 is completable end-to-end **as its own vertical** on seeds + real 003/004/005: a registered doctor opens a seeded live event's room → the player renders from the seeded provider enum → chat posts fan out over Centrifugo → the heartbeat loop appends beats → per-doctor minutes derive (tab-coalesced, over N) → the room closes and capture stops. That is the F-22 "vertical slice is completable" bar for 006; the 007 open/close, the wave-2 report, and auto-NMO are the boundaries of _other_ slices, not unfinished parts of this one.

## 10. Theme — portal-wide mechanism, room-header control (EARS-12, EARS-13)

The portal gains its first **runtime theme mechanism**; the `@ds/design-system` dark tokens have been shipping unused (`packages/design-system/tokens/semantic.dark.json` + `.dark`-scoped CSS in `packages/design-system/src/styles/tokens.css`) — 006 wires the class application they wait on.

- **Application.** The theme is the `.dark` class on `<html>` (`document.documentElement`), matching the `.dark` scope the DS token CSS already targets. Light = class absent, dark = class present.
- **Resolution order.** `localStorage` key **`ds-theme`** (`"light" | "dark"`; key absent = no explicit choice) → system `prefers-color-scheme`. A stored explicit choice always wins; with no stored choice the portal follows the system value live (a media-query change re-resolves).
- **FOUC guard.** An inline `<script>` in the portal root layout `<head>` (`apps/portal/app/layout.tsx`), executed synchronously **before first paint and hydration**, reads `localStorage` + the media query and sets the class — the page never flashes the wrong theme on load or reload.
- **The control.** The room-header toggle is the **canvas 44×44 icon-button** (`archive/archive-room-v1.dc.html` line 25, sitting in the header's icon-button family alongside the 44px mobile ✕): a `<button>` with a transparent background, a 2px border at half-strength header-foreground (the `header-hairline` token, next bullet), a full-strength `header-foreground` glyph — **☾ in the light theme / ☀ in the dark** (the canvas `themeIcon`) — and hover raising the border to full-strength header-foreground. Accessibility: `aria-pressed` reflects the dark state, the accessible name is «Переключить тему» from the typed message catalog, and focus-visible uses the DS focus ring. Activating it flips the class and writes `ds-theme`. The DS `switch.tsx` primitive remains the FORM switch — it is **not** the room-header theme control (owner Stage-B decision 2026-07-12; ADR-0013 canvas-wins). The toggle is the **only** visible theme control in the portal; rolling the control out across portal chrome is the tracked **#510** unified-portal-chrome deferral (owner decision 2026-07-11) — the mechanism itself (class, guard, storage) is portal-wide from day one, so #510 adds placement, not plumbing.
- **The `header-hairline` token.** The half-strength on-header border is a dedicated semantic token — tokens-only styling, never an opacity-dimmed foreground (ADR-0013 §7): **`header-hairline`** (on-header muted border — white at 50% over the blue header band, the canvas `rgba(255,255,255,.5)`), added to `packages/design-system/tokens/semantic.json` **and** `semantic.dark.json` with the **same value in both sets** (white at 50% reads on both header fills — now the same navy `#114D9E` in both themes since owner verdict #4, #1085) by the code PR.
- **A11y gate.** The portal axe e2e (`apps/portal/e2e/a11y/a11y-axe.e2e.spec.ts`) extends its `THEMES` matrix to `["light", "dark"]` — dark must introduce no new violations (EARS-13).
- **No backend footprint.** No endpoint, no column, no event — client-only (`<html>` class + `localStorage`).

## 11. Display name & avatar — JIT collection, self-only exposure (EARS-14…16)

No display name exists server-side today: `users` has no name column, registration collects email+password only, and the Zitadel profile is an explicit never-read placeholder — that stays true. 006 adds the SSOT column and the one-time room-entry collection.

```mermaid
erDiagram
    users {
      uuid id
      text display_name "nullable; set once via the JIT room-entry prompt (US-7)"
    }
```

```mermaid
sequenceDiagram
  participant B as Browser (gated doctor)
  participant API as apps/api
  B->>API: GET /v1/events/:slug/room (admission gate, §2)
  API-->>B: 200 RoomConfig
  B->>API: read own profile → displayName?
  alt displayName unset (first room entry)
    B->>B: one-time «Имя и фамилия» prompt (before the room renders)
    B->>API: PUT /v1/me/display-name { displayName }
    alt empty / whitespace-only
      API-->>B: 400 → truthful rendered error, room not rendered yet
    else valid
      API-->>B: 200 → users.display_name written
      B->>B: room renders, header avatar = initials of the real name
    end
  else displayName set
    B->>B: room renders immediately — the prompt never reappears
  end
```

- **Endpoint.** `PUT /v1/me/display-name` → `SetDisplayName`. Classified `access: authenticated`, `required_roles: doctor_guest`, `auth_check: fast-path` (self-scoped — no room policy gate) in the endpoint-authz matrix. Zod schema in `packages/schemas/`: trimmed, non-empty after trim (whitespace-only rejected), bounded length. The caller's own profile read returns `displayName` (nullable) — never another user's.
- **Ordering.** The JIT prompt is a **portal pre-render step after admission** (§2's server gate is unchanged — `authenticated ∧ registered ∧ live`); the name is not a fourth admission condition. The prompt fires only when the gated doctor's own `displayName` is unset, exactly once per user lifetime.
- **Avatar initials.** Derived client-side from the saved name: the first letters of the first and last words, uppercased (a single-word name yields one initial), rendered in the DS `avatar.tsx` primitive. **Forbidden fallbacks:** initials from the email, the never-read Zitadel placeholder, or any stand-in — with no saved name, no fabricated avatar renders (EARS-15).
- **Identity stance.** `users.display_name` has two surfaces: (1) the **self-profile read/write** (`GET`/`PUT /v1/me/display-name`) is served only to its owner's session (EARS-16) and never returns another user's name; (2) the doctor's **own live-chat authorship** — every chat message the doctor posts carries their own `display_name` in the `authorName` field, shown to all participants (EARS-17, owner decision 2026-07-23, Option A — a reversal of the earlier «visible only to you» stance). The name never appears on a **public** surface, and the Zitadel profile placeholder stays never-read. Registration is untouched (owner decision 2026-07-11 — zero added funnel friction on live prod).
- **Named chat authorship (EARS-17).** The `PostChatMessage` path (§4) resolves the poster's own `display_name` alongside their `authorTag` and stamps the fanned-out `RoomChatMessage` with `authorName: string | null`. When the poster has no name set — and for **legacy history** minted before the field existed — `authorName` is `null` and the portal renders the non-PII «Участник <tag>» participant label; the stable `authorTag` still rides every payload as the self-identity key the client matches its `selfTag` against. The JIT prompt copy discloses the participant-visibility up front («Ваше имя будут видеть участники чата эфира»), replacing the old «видно только вам» promise; names collected under the old promise are shown immediately with no re-consent round (owner decision, recorded against the lead recommendation).
- **Migration.** One nullable column on the `users` mirror (Drizzle; snapshot-first per dev-stand rules; already shipped for EARS-14). The `RoomChatMessage` `authorName` is a **nullable** payload field — no schema migration and no backfill: legacy messages simply carry no name and fall back to the tag; every existing user without a name hits the JIT prompt on their next room entry.

## 12. Test strategy

- **API gate + write/read side (Vitest e2e + unit, `apps/api`):** the three-condition gate (EARS-1, EARS-8), the provider-enum-not-URL-sniff read (EARS-2), the chat publish gate (EARS-3), the heartbeat append + append-only shape (EARS-4), the presence-minute derivation parameterized over N + concurrent-tab coalescing (EARS-5), room-close refusal (EARS-7), and the embed-boundary contract (EARS-9) — against dev-stand Postgres + Zitadel + Centrifugo, `skipIf(!DATABASE_URL || !IDP_ISSUER || !CENTRIFUGO_URL)`.
- **Portal browser E2E (Playwright, `apps/portal`):** the required user-journey deliverable (requirements Verification, `all` row) — a registered doctor enters a live room → the player renders from the provider enum → a message posts and fans out to a second doctor **without reload** (real Centrifugo) → the heartbeat network call fires on the N-second cadence with no doctor action → the three access branches (guest → 003, unregistered → 005, not-live → 004) → room close stops capture. Owned + tracked by the 006 portal-integration + E2E child Issue (`open-ears-issues` step 3a), never a bare footnote.
- **Fidelity (EARS-11):** eyes-on full-page screenshots, both breakpoints × both themes, verified element-by-element against the vendored Twitch-model canvases `unit-room-frame.dc.html` + `unit-chat-column.dc.html` (desktop viewport-bounded maximized player + collapsible 340px/44px chat rail; mobile full-bleed player + Чат / О эфире tabs) before Stage-B (AGENTS.md §6 canvas-derived-UI rule); token-lint green (no arbitrary Tailwind in `apps/*`).
- **Player failure states (EARS-18, `apps/portal`):** a Vitest unit test drives the player state machine on a **fake clock**, TWO-GRADE — a watchdog stall with **no handshake** (a failed youtube/rutube/vk handshake) raises the **SUSPECTED** non-covering advisory banner beside the still-visible embed and **never** auto-retries (asserted: no covering overlay, no embed re-create); a watchdog stall **after** a handshake, and any `onError`/`player:error`, is **CONFIRMED** — the covering overlay + bounded auto-retry; a YouTube `onError` 101/150 vs 100 renders the distinct "embedding disabled" vs "video unavailable" copy; a rutube/youtube `playing` event clears the status; a CONFIRMED auto-retry runs the bounded attempts then surfaces «Перезапустить плеер», which re-creates the embed (asserted: **no** `window.location.reload`, **no** off-platform anchor in the DOM); a playing signal after failure clears the overlay/banner; the heartbeat keeps firing across a player failure (presence decoupled, EARS-18.5); **vk** asserts the parent-observable path (every built src carries `js_api=1`; `inited` establishes the handshake; `started` / `timeupdate` with `state: "playing"` clears the watchdog; a src without `js_api=1` degrades to SUSPECTED-only); **cdnvideo** asserts it mounts in `Unverified`, is **never graded** and the room renders **nothing of its own** over it — no advisory, no overlay, no restart control and no embed re-create however far the fake clock is advanced. A Playwright spec drives the visible overlay + banner + restart affordance in the live room.
- **Theme + display name + chat authorship (EARS-12…17):** Playwright drives the header icon-button toggle (`.dark` class flip + glyph swap ☾/☀ with `aria-pressed`, `localStorage` persistence across reload, the system default via emulated `prefers-color-scheme` — both directions, followed live while no explicit choice is stored — stored-choice precedence, resolved-theme first paint) and the both-theme axe sweep (`THEMES = ["light", "dark"]`); Vitest e2e covers `SetDisplayName` (reject empty/whitespace-only + unauthenticated, accept trimmed real name, self-only profile authz) and the chat authorship (EARS-17: a publish payload carries the poster's own `authorName` when set, `null` → tag-only fallback when unset, never a fabricated name); a Vitest unit test covers the portal render (author's real name for others, «Вы» for self, «Участник <tag>» for the null/legacy fallback); the browser run drives the JIT prompt (appears once before the first room render, reject + accept with rendered error language, the participant-visibility disclosure copy, never re-prompts) and the avatar initials (two-word + single-word names; no fabricated avatar when unset).

## Amendment — 2026-10-28 — presence-count visibility ([#2911](https://github.com/doctor-school/ds-platform/issues/2911))

> **Status:** feature 006 is live in production; this is recorded as an amendment rather than an inline rewrite of §5 «Realtime presence-count push» and §7 (AGENTS.md §6). The requirements-side counterpart is [`006-requirements-en.md`](./006-requirements-en.md) / [`006-requirements-ru.md`](./006-requirements-ru.md) → «Amendment — 2026-10-28» (EARS-19). Capture, the aggregate, the freshness window, the minutes and the export of §5 are unchanged.

- **The setting.** `events.show_presence_count boolean not null default false`, authored through `CreateEvent` / `UpdateEvent` ([`007-design.md`](../007-event-admin-minimal/007-design.md) → «Amendment — 2026-10-28»). The additive migration leaves every existing event at `false`, as the owner decided («по умолчанию скрыто»).
- **One rule, at the source.** The API decides once per read whether the caller may receive the count: `showPresenceCount || the caller's session claims carry a role in STAFF_ROLES` (`apps/api/src/auth/staff-role.ts`). When it is false the count is `null` — never `0`, never a stale value — at every emission point: the `RoomConfig` read and the heartbeat ack (`apps/api/src/room/room.service.ts`), the participation CTA (`apps/api/src/events/participation.service.ts`, 020 EARS-24) and the live strip (`apps/api/src/events/events-live.service.ts`, 019 EARS-30). The `RoomConfig`, heartbeat-ack and `LiveStrip` schemas in `packages/schemas` make the field nullable; the participation CTA's is nullable already. A staff account enters the room through the existing gate (§2); no new admission path.
- **Realtime push — two channels, one connection.** The shared `room:event:<id>` channel keeps carrying chat to every admitted connection (§5, §7). A second, staff-only channel `room:staff:<id>` in the same `room` namespace (same Centrifugo config: no client publish, no client subscribe) is listed in the connection token's `channels` claim **only** when the `RoomConfig` caller's session claims carry a staff role, and the credential names it as `chat.staffChannel` (`null` for a viewer). The realtime publisher (`apps/api/src/room/presence-publisher.service.ts` via `apps/api/src/room-channel/chat.gateway.ts`) reads the setting at each publication: on → the `presence-count` message rides `room:event:<id>`, which staff hold too; off → it rides `room:staff:<id>` only. Delivery is therefore **server-enforced** — a viewer's connection is never subscribed to the staff channel, so it never receives the message rather than receiving and discarding it — and stays inside the existing Centrifugo connection and the existing `RoomConfig` credential grant. Every count publication is sent with `skip_history`, because the `room` namespace allows client history reads: no count is stored where a connection could read it back. Why this shape over a per-subscriber filter or a re-grant: the audience switch is a server-side choice of channel at publication time, so neither direction of a toggle needs a viewer's credential to change.
- **A setting change while live.** No re-grant is needed: every viewer connection already holds `room:event:<id>`, and staff connections hold both channels. `UpdateEvent` (`apps/api/src/events/events.service.ts`) that changes the setting on a `live` event calls the publisher's `refresh`, which recomputes the live count and publishes it to the audience the new value names even when the count is unchanged. **Off → on** therefore reaches every open viewer room at once on the shared channel, not only at the next heartbeat; the next ack carries the count as the guarantee. **On → off** moves every later publication to the staff channel, and a viewer's room drops the count at its next accepted heartbeat, whose ack carries `null`. The publish is best-effort, like every presence publication: a Centrifugo failure leaves the ack as the guarantee and never fails the edit.
- **Clients (shared owners, no host fork).** `packages/room` renders the count only when a number is present: `null` from `RoomConfig` or an ack means «hidden» — the header « · N» and every placeholder are absent, and `RoomPresenceProvider` drops any count already shown rather than holding it (this is not the EARS-5 channel-down degradation, which still refreshes from acks). `packages/design-system/src/blocks/event-signup-card.tsx` renders no count line on a `null` CTA count; `packages/events-storefront/src/model/feed.ts` renders the «Идёт сейчас» block without a count. Both storefront hosts mount these units unchanged.
- **Staff.** Staff see the participants' count — the 2026-09-30 population rule still excludes staff accounts from it. No admin-app surface gains a count (lead decision: the 2026-10-28 owner decision names the room).
- **Tests.** `apps/api/test/room/presence-count-visibility.e2e-spec.ts` (both settings × viewer and staff sessions, all three room paths — the realtime path read from the publisher's channel and each caller's token `channels` claim — the mid-live toggle in both directions, unchanged minutes), `apps/api/src/room/presence-publisher.service.spec.ts` (channel per setting, the toggle refresh), the `packages/room` component test for the absent slot, and the portal browser spec (requirements verification row 19).

## Amendment — 2026-12-30 — broadcasts run on Kinescope ([#4987](https://github.com/doctor-school/ds-platform/issues/4987))

> **Status:** feature 006 is live in production; this is recorded as an amendment rather than an inline rewrite of §2, §3, §3.1 and §7 (AGENTS.md §6). The requirements side is [`006-requirements-en.md`](./006-requirements-en.md) / [`006-requirements-ru.md`](./006-requirements-ru.md) → «Amendment — 2026-12-30» (EARS-20…EARS-26). How the Kinescope event comes to be is [`007-design.md`](../007-event-admin-minimal/007-design.md) → «Amendment — 2026-12-30».

### What the room reads (EARS-20)

`RoomConfig` gains two things (`packages/schemas/src/events/room.schema.ts`):

| Field                | Value                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `stream.viewerToken` | `{ value, expiresInSec }` for `kinescope`, `null` for every other provider and where the environment has no signing key |
| `streamVersion`      | a whole number; `0` for an event whose stream was never set                                                             |

- The token's lifetime is `KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC`, 43 200 (12 hours) by default; `KINESCOPE_DRM_TOKEN_TTL_SEC` stays for lessons. The answer gives the seconds left, not an instant: the room counts them on its own monotonic clock from the moment of the read, so a wrong clock on the viewer's device changes nothing.
- The token is the one of 024 §10.4: HS256 with `KINESCOPE_DRM_JWT_KEY`, `vid` = the Kinescope event id, a random `pid`, `iat`, `exp`. The same signer signs it (`apps/api/src/integrations/kinescope/drm-token.ts`), after `RoomService.admit` has let the caller in. No new claim is needed: Kinescope events, their recordings and lesson videos have different ids, so `vid` alone separates them.
- The event id is in no public read: `StreamConfig` leaves the API only through `RoomConfig` and the admin reads.
- `drm-auth` gains one condition for every `type` except `vod` (Kinescope sends `live` for a broadcast), a missing one included: after the checks of 024 §10.4 it reads whether an event in `live` has an active stream config `kinescope` with this id. It is one indexed read (an index on `stream_config.embed_ref`), by the Kinescope event id. A «yes» is held in the memory of the process for 5 s from the start of its read (`KINESCOPE_LIVE_STATE_HOLD_MS`), and questions that arrive together share one read; a «no» is not held, so a room that has just opened plays at once. When the 5 s are over and the read fails or takes longer than 2 s, the answer is `403`, inside the 5 s Kinescope waits: an expired copy is never used. Only the state of the event is held. The credentials, the signature, the expiry and the event id of the token are checked on every question. So a 12-hour token stops working at most 5 s after the room is closed, the stream is switched or the event is cancelled. For lessons the route stays a pure function of the request. A registration withdrawn during the broadcast is not checked here; the gate refuses the next room read.
- **Stage.** Kinescope calls the main slot only, and the read goes to that slot's database, so on stage a broadcast plays under DRM only in the main slot. A PR slot proves the contract of the route through API e2e. This differs from lessons, where a token of any slot is accepted.
- Kinescope asks about a live broadcast with `type: live` and the event id, and about its recording with `type: vod` and the recording's own video id, so the token of a broadcast never opens its recording.
- No new route. The room repeats `GET /v1/events/:idOrSlug/room`, as the chat already does to renew its token.

### One player (EARS-20)

The Kinescope code of the lesson player, `kinescope-iframe-api.ts` and `KinescopeFrame` in `packages/event-page`, moves to `packages/room`, beside `./embed` and `./player-signals`, which `packages/event-page` already imports from there. `RecordingPlayer` and the room's `PlayerFrame` mount the same component. The dependency keeps its direction (`event-page` → `room`), and the behaviour of lessons (024 EARS-52) does not change. The shared part gains the events the room needs: `Ready`, `Playing`, `Pause`, and `liveState` in `Ready` and `Loaded`. What a failure means stays with each owner: a recording keeps its single failed state with a manual retry, the room keeps the machine of §3.1.

### The states of a Kinescope player (EARS-23, EARS-24)

```mermaid
stateDiagram-v2
  [*] --> Loading: player is being created
  Loading --> Answered: create resolved (the handshake)
  Loading --> Confirmed: create refused, or its budget ran out (no answer yet)
  Answered --> Playing: Loaded, live true
  Answered --> Waiting: no Loaded within the settle time
  Answered --> Confirmed: Error
  Waiting --> Playing: Loaded, live true
  Waiting --> Waiting: re-created at the interval, failed or not, no retry spent
  Waiting --> Confirmed: Error
  Playing --> Waiting: Ended or the end of the playlist, and the room is not closed
  Playing --> Confirmed: Error
  Confirmed --> Loading: automatic retry (bounded) or «Перезапустить плеер»
  note right of Playing
    The stream is there. A pause, or a
    start blocked by the browser, stays
    here: the room draws nothing.
  end note
  note right of Waiting
    Not a failure: no overlay, no
    banner, no restart control.
  end note
```

`live: false` in `Ready` or `Loaded`, from any state, removes the player and leads to `Waiting`. A short loss of signal is not in the diagram because the player keeps reporting `Playing`.

| Constant                           | Default                    | Why                                                                                                                                                                                                             |
| ---------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KINESCOPE_PLAYER_LOAD_TIMEOUT_MS` | 45 s (as for lessons)      | The whole budget of `create`. The 20 s of `PLAYER_WATCHDOG_MS` do not fit: the answer was measured at up to 13.8 s on healthy pages of the stage slot, and later where the page itself was slow (#4631, #4658)  |
| `KINESCOPE_WAITING_AFTER_MS`       | 8 s after the answer       | Under DRM `Loaded` comes seconds after the answer. Without the pause every healthy start would flash «waiting»                                                                                                  |
| `KINESCOPE_WAITING_RECREATE_MS`    | 30 s, plus a random 0–10 s | The next attempt, counted from the answer; after the end of the stream, a recording or an attempt that failed, from that moment. The random part keeps a full room from creating its players at the same moment |
| the same interval                  | as above                   | Between two looks at the playlist while nothing plays                                                                                                                                                           |
| `KINESCOPE_TOKEN_MIN_LEFT_MS`      | 2 minutes                  | Longer than the 45 s budget plus the licence request, so a token does not expire while its player is being created                                                                                              |

- **How the room learns that a stream is over.** Measured on 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)): when Kinescope finishes a stream, its player says `Pause {ended: false}`, the same as for a viewer's pause, and no `Ended`. The sure sign is `#EXT-X-ENDLIST` in the media playlist. Its address is `masterSource` of `Ready` and `Loaded`: an HLS master playlist, of which the room reads the first variant. `masterSource` is not in the published types of the IFrame API. The room looks at `Pause` and then every 30–40 s while nothing plays, also behind a start blocked by the browser. The address belongs to the player that named it. A playlist that cannot be read says nothing. `Ended` keeps its path. The reads go from the browser to the CDN of Kinescope; the platform hears nothing of them, and lessons do not read playlists.
- **Why the player is created again.** After the end of the stream a player that was already open did not come back by itself within the 18 seconds it was watched, although the same link was live again. Whether a player opened before the first signal starts by itself was not measured. Creating it again works in both cases. If the trial shows that it starts by itself, the interval before the first signal can grow; the requirement stays.
- **Why the room does not ask the platform whether there is a signal.** With `auto_start` the status of the stream in the Kinescope API read `on-air` before anything was sent, so it proves nothing. The player is the only one that knows.
- **Waiting does not blink.** The settle time of 8 s belongs to the first player only. While the room waits, a new player is created under the same plate, which leaves the screen only for a live picture, a confirmed failure (`Error`) or the end card. An attempt that fails to create a player, for example because the network is down for a moment, keeps the room waiting until the next one.
- **The retry budget comes back.** `playerReducer` keeps `attempt` after `playing`, so the third break of a long broadcast would end in «Перезапустить плеер». For `kinescope` 60 seconds of uninterrupted `Playing` set it to 0; not at once, so that a player that starts and fails at once does not retry for ever. The other providers keep their rule.
- **SUSPECTED does not arise.** That grade is for an embed that is silent and may still be healthy. Here `create` always ends within its budget, with a player or with a refusal, so a silent player and a missing one are told apart.
- **Automatic start.** The room asks for it, so that a picture that appears after waiting plays by itself. A browser that forbids it leaves the player loaded with its own start button; that is `Playing` in this machine, and nothing covers the button.
- **The end of a broadcast.** The studio usually stops the encoder a little before the director closes the room. In between the room waits, which is true: the room is open and there is no signal. The close then brings the end card through the status question of EARS-7.

### A broadcast longer than the token (EARS-22)

```mermaid
sequenceDiagram
  participant R as Room
  participant A as API
  participant K as Kinescope
  R->>A: GET /room
  A-->>R: event id, token T1 (12 h)
  R->>K: create the player with T1
  K->>A: drm-auth (live, id, T1)
  A-->>K: 200
  Note over R,K: the encryption key changes during the broadcast
  K->>A: drm-auth (live, id, T1)
  A->>A: T1 valid, and the event is live with this stream
  A-->>K: 200
  K-->>R: Pause, and the playlist has ended (signal lost beyond the window)
  R->>A: GET /room after 0–3 s: is the room still open?
  A-->>R: open, token T2
  R->>K: create the player with T2, again at the interval
  K-->>R: Loaded, live true
```

A token that came with the page is trusted for the first mount of that page load only: a room mounted again with the same data (Back inside the site) reads itself before it creates a player, and so does «Перезапустить плеер». The room keeps no timer for the token: it looks at the time left only when it is about to create a player. A read that fails for network reasons is repeated at the next interval. After any other refusal than the end of the event (`401`, `403`, `404`) the room loads its own address again, and the server page sends the viewer to the branch of EARS-6.

### A change of the stream (EARS-25)

- `stream_config.version integer not null default 0` rises by one in the transaction of every change of the stream: a typed config, a switch to Kinescope, a new Kinescope event becoming the stream. `events.version` does not serve here, because it also rises when somebody corrects the title.
- After the commit the API publishes `{ type: "stream-changed", streamVersion }` to `room:event:<id>` through the existing gateway, with `skip_history`, only while the event is `live`. The heartbeat answer gains `streamVersion`, as it has `pollVersion` (052).
- Everybody in the channel is an admitted caller, but a token belongs to one read, so the message carries neither the reference nor a token.
- `packages/room` holds the current stream in one place (`use-room-stream`): it hears the version, repeats the read after a random 0–3 s, and hands `PlayerFrame` the new stream. The player is keyed by provider and reference, so the same config does not restart a playing video.
- The player that replaces another one carries the provider's own start parameter in its address (`resolveEmbed` with `autoplay`), so the viewer does not press «Play» again; the player of the entry carries none. Kinescope starts through its own API, and CDNvideo has no such parameter.
- A page opened before this release ignores a message type it does not know and keeps its player until it is reloaded.

**Load.** 1 000 viewers read the room within 3 seconds after a change, about 330 reads a second; the poll of 052 spreads its reads the same way. While 1 000 viewers wait, Kinescope gets about 30 new players a second and our API gets no repeated read, because the token lasts. When the signal appears, about 30 `drm-auth` questions a second arrive; the signature is checked for each, and the state of the event is read about once in 5 s per API process. When the encryption key changes, all 1 000 questions come close together and share that read, which matters because Kinescope repeats none of them. A picture that ends or a player that fails makes the room ask whether it is still open. A Kinescope room asks by reading itself, not by a beat, which could add a minute of attendance (EARS-26). A signal ends for all viewers at once, so after a lost picture each room asks after a random 0–3 s: 1 000 viewers make about 330 reads a second, like a change of the stream. Nothing covers the player until the answer or a failed read.

### Seams

| Seam                           | Owner                                                             | «Done» means                                                          |
| ------------------------------ | ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| The Kinescope event and its id | 007                                                               | the room plays an event created from the stream card, not a seeded id |
| Viewer token and `drm-auth`    | 024                                                               | the signer and the route of lessons serve a broadcast without a copy  |
| The recording after the close  | [#4988](https://github.com/doctor-school/ds-platform/issues/4988) | outside this amendment; the room never shows a recording              |

### What is still open

| Open                                                                                                                                                                                                                                                                                                                                                                    | The step that closes it                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| That Kinescope asks `drm-auth` again when the encryption key changes, as its documentation says. Closed by the measurements of 2026-12-30 on [#4987](https://github.com/doctor-school/ds-platform/issues/4987): it asks with `type: live`, a refusal gives no licence, and an expired token does not stop a player that already plays. No key change came in 30 minutes | A broadcast on the stage main slot, watched through at least one key change, then once more with a token lifetime set short on purpose, which shows the way back of EARS-22 |
| Whether 8 s and 30 s hold on a slow connection, and whether a player opened before the signal starts by itself                                                                                                                                                                                                                                                          | The trial broadcast from the studio, watched on a computer, on a phone and on a slow connection, before the first real broadcast                                            |
| The live projects on stage and production and their settings                                                                                                                                                                                                                                                                                                            | Created before the release that needs them (007 design, «Environments»)                                                                                                     |

**Tests.** The rows EARS-20…EARS-26 of the requirements verification table. The state machine is driven on a fake clock with a fake player, one test per arrow of the diagram. The browser journey runs against a fake Kinescope factory in CI; real playback under DRM is a check on the stage main slot, because CI has no Kinescope.

## Amendment — 2026-12-30 — the sponsor export reads the outcomes ([#4491](https://github.com/doctor-school/ds-platform/issues/4491))

> **Status:** the manual export of §5 is live in production, so this is an amendment. The requirements-side counterpart is [`006-requirements-en.md`](./006-requirements-en.md) / [`006-requirements-ru.md`](./006-requirements-ru.md) → «Amendment — 2026-12-30 — the sponsor export reads the outcomes» (EARS-5). It replaces the bullets «Minutes formula» and «Wave-1 export is manual» of §5.

- **One place of the rule.** `ParticipationOutcomesService` (`apps/api/src/room/participation-outcomes.service.ts`) holds the rule of ADR-0016 design §2.19 as one SQL select. The end of an event inserts from it for all registrations at once, inside the transaction of the end; a desk mark after the end applies it to its one registration. The minutes are the distinct N-second buckets × N / 60, rounded down.
- **The end and a mark never miss each other.** The end updates the event row; a mark holds that row `FOR SHARE`. So a mark commits before the end, which then reads it, or waits and finds the event over.
- **The export.** `PresenceExportService` (`presence:export -- <event-id-or-slug>`) returns `{ eventId, doctors: [{ userId, eventId, minutes, attended, completed, basis }] }` of the participants who attended; `minutes` may be `null`. It has no `intervalSeconds`, neither as an argument nor in the answer.
- **The facts of the end** (025 EARS-9, 024 EARS-63) are made from the outcomes just written, those with minutes above 0.
- **The past.** Migration `4491_computed_outcomes` gave the events that ended before their outcomes, at N = 60 and the presence share in force; a test compares its SQL with the service on the same data.
- **Tests.** `apps/api/test/room/computed-outcomes.e2e-spec.ts`, `presence-minutes.e2e-spec.ts`, `presence-export-consent.e2e-spec.ts`.
