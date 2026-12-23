---
title: "Feature 006 — Webinar room: embed player, live chat, presence capture (PRD)"
description: "Product requirements for the authenticated webinar room in the portal app: external-stream embed player behind an explicit provider enum, live chat over Centrifugo, and server-authoritative heartbeat presence capture that drives the sponsor attendance report. Wave 1 of the Webinars epic; source of the 006 EARS triplet (ADR-0014)."
slug: webinars-006-webinar-room-product
epic: ../../product/webinars/brief.md
status: In dev
surface: user-facing
storefronts: both
lang: en
---

> **EN (this)** · **RU:** [`006-product-ru.md`](./006-product-ru.md)

> Epic: [Webinars — product brief](../../product/webinars/brief.md) · Wave 1, approved variant A «thin vertical». **The MVP-critical surface for the 2026-07-17 live webinar.**

## Feature summary

The room where a registered doctor actually watches the webinar: an embedded external stream (Rutube or similar — we build **no** transcoding and **no** media server), a live chat, and invisible-to-the-doctor presence capture. Access is **server-side gated** — authenticated **and** registered only; there is no legacy-style soft UI wall over the player. The player is selected by an **explicit provider enum** (`rutube | youtube | vk | cdnvideo`) configured in admin — never by URL-sniffing. Chat rides Centrifugo (already in our stack). Presence is captured from minute one via a **server-authoritative heartbeat**: the room posts immediately on entry or visible-tab resume, then every N seconds only while visible; a hidden tab pauses. The backend appends accepted beats to a durable Postgres table. Latest-beat freshness supplies the distinct-doctor live count for at most `2 × N`, while separate accepted-beat N-buckets supply sponsor minutes with no trailing grace. A still-visible tab keeps beating even if the doctor physically walks away because the browser has no truthful signal for that distinction. For the first webinar the sponsor report is a manual export from these data.

Room composition for the 2026-07-17 webinar: **embed player + live chat + heartbeat presence**, with the room header carrying the doctor-facing chrome from the canvas: a light/dark **theme toggle** (backed by a portal-wide theme mechanism; the visible toggle ships only here until the unified portal chrome re-skin, #510) and an **initials avatar** built from the doctor's real display name — collected **just-in-time** once, before the first room entry (registration stays untouched). Polls and question-to-lecturer are wave 2.

## User stories

- **US-1** — As a **registered doctor**, when the webinar is live I enter the room from the event page (or «мои события») and watch the stream without any platform-caused obstacle — the legacy "could not join the broadcast" class is retired.
- **US-2** — As a **doctor in the room**, I read and post messages in a live chat alongside the stream, and see others' messages appear without reloading.
- **US-3** — As a **doctor**, my presence is captured automatically while the room tab is visible: immediately on entry or visible resume, then every N seconds; hiding the tab pauses capture. I never click anything to "prove" I'm there, and the platform cannot distinguish physical absence while the tab remains visible (presence-confirmation widgets are a wave-2 NMO mechanic, not a wave-1 requirement).
- **US-4** — As a **pharma sponsor**, after the webinar I receive per-doctor heartbeat-covered, browser-observed minutes (with contacts) for my report — for the first webinar, produced as a manual export from the captured data.
- **US-5** — As an **unauthenticated or unregistered visitor**, I cannot reach the room content; instead I'm guided to log in / register for the event — enforced by the server, not hidden by the UI.
- **US-6** — As a **doctor in the room**, I switch the room between light and dark with the toggle in the room header; until I choose, the portal follows my system preference, and once I choose, my choice sticks across reloads and visits.
- **US-7** — As a **doctor**, before my first webinar room I'm asked **once** for my name («Имя и фамилия»); after that the room header shows an avatar with the initials of my real name, and that same name authors my messages in the live chat — other participants see it (the prompt discloses this up front). Registration stays as short as it is today.

## Flows

**Happy path — watch live (US-1, US-2, US-3):**

1. The director opens the room (feature 007); the event is `live`.
2. Registered doctor follows the join path from the event page / «мои события» → the room renders: embedded player (configured provider) + live chat.
3. On room entry the client sends an authenticated heartbeat immediately, then every N seconds while the tab remains visible. Hidden pauses the schedule; returning visible sends immediately before the N-second grid resumes. Each accepted beat lands in the append-only presence table with doctor, event, and time; a still-visible tab continues even if the doctor has physically walked away.
4. Doctor chats; messages fan out in real time to everyone in the room.

**First entry — display name (US-7):**

1. A registered doctor whose display name is not yet set follows the join path to a live room.
2. Before the room renders, the portal asks **once** for «Имя и фамилия»; the prompt copy discloses that the name is shown to other chat participants («Ваше имя будут видеть участники чата эфира»); an empty or whitespace-only value is rejected with a truthful error.
3. The saved name lands on the doctor's user record via an authenticated endpoint; the room renders with the header avatar showing the initials of the real name.
4. On every later entry the prompt never reappears; the doctor's posted chat messages are authored by that name — every participant sees it (a doctor with no name set falls back to the non-PII «Участник <tag>» participant label).

**Theme (US-6):**

- Until the doctor makes a choice, the room follows the system light/dark preference; the header toggle switches the theme instantly, and the explicit choice persists across reloads and visits, winning over the system preference.

**Access branches (US-5):**

- Unauthenticated visitor hits the room → sent through auth (003), then re-evaluated.
- Authenticated but unregistered doctor hits the room → guided to register (feature 005), then admitted.
- Event not `live` (not yet opened / already closed) → no watchable room; the doctor sees the truthful lifecycle state (feature 004's page states).

**After the broadcast (US-4):**

1. The director closes the room (feature 007) → heartbeats stop being accepted for the event.
2. The captured presence data yields per-doctor minutes; the operator hands the sponsor report over (manual export acceptable for the first webinar).

## Product acceptance criteria

- Room access is **enforced server-side**: only an authenticated, registered doctor receives the room content (player config, chat access, heartbeat acceptance). A direct URL, a shared link, or a crafted request does not bypass the gate.
- The player is instantiated from an **explicit provider enum** stored in the event's stream config; provider values are a closed list (`rutube | youtube | vk | cdnvideo`) — never inferred from the URL string.
- When the embedded stream **fails to start playing** (a provider CDN stall, an embedding-disabled video), the doctor sees a **truthful in-room status** and the room **auto-retries** and offers a **«Перезапустить плеер»** control — never a silent black screen, never a full page reload, and never a link that takes the doctor off the platform (in-room presence control is a key platform function — owner decision 2026-07-22). Presence capture continues throughout the failure while the room tab remains visible; hiding the tab pauses it as above. (US-1)
- Chat is **real-time**: a posted message reaches other room participants without reload (Centrifugo transport); chat is available while the room is open.
- Presence heartbeats are **server-authoritative and durable**: entry and visible-tab resume send immediately, visible tabs continue every N seconds, and hidden tabs pause. A still-visible tab keeps beating even if the doctor physically walks away because no truthful browser signal says otherwise. Every accepted beat remains append-only; only the downstream live-count and sponsor-minute derivations coalesce concurrent tabs per doctor. The latest accepted beat stays fresh for the live distinct count for at most `2 × N`; that count-only grace adds no trailing sponsor minutes, which come separately from accepted-beat N-buckets.
- The captured data is sufficient to hand the first webinar's sponsor a per-doctor presence-minutes report via **manual export** — no report UI required in wave 1.
- The room header carries a light/dark **theme toggle** — the canvas 44×44 icon-button: the default follows the system preference, an explicit choice wins and persists across reloads and visits, and pages render in the resolved theme from first paint — never a flash of the wrong theme. The toggle ships **only** in the webinar-room header; its placement on other portal surfaces is deferred to the unified portal chrome re-skin (#510).
- Before the first webinar-room entry the doctor is asked **once** for «Имя и фамилия»; an empty or whitespace-only value is rejected; registration collects nothing new. The header avatar shows the initials of the real saved name — never initials faked from an email or a placeholder — and the name is served only to the doctor themself.
- On 2026-07-17: real doctors watch live in this room end-to-end with **zero platform-caused "could not join" complaints**.

## Out of scope

- Polls, question-to-lecturer, presence-confirmation widgets / «титровальные объекты» (wave 2). **[Amended 2026-12-23 ([#4995](https://github.com/doctor-school/ds-platform/issues/4995)) — polls: [052](../052-room-polls/052-product.md).]**
- Auto-NMO accrual (90 min + 2 confirmations) and the auto sponsor report «Отчёт партнёра V2» (wave 2) — wave 1 only captures the data they will need.
- Video transcoding, own media server, DRM / signed playback of the external stream, player-level telemetry (out of the epic's embed frame).
- Recordings archive (wave 2).
- Director controls for opening/closing the room and stream config (feature 007).
- Theme toggle placement on portal surfaces other than the webinar-room header — deferred to the unified portal chrome re-skin (#510); the underlying theme mechanism is portal-wide from day one.
- Collecting the doctor's name at registration (the sign-up funnel stays untouched — owner decision, zero added friction on live prod). **No longer out:** showing a doctor's name to other chat participants is now in scope (owner decision 2026-07-23, Option A) — the author's name authors their own live-chat messages, with the non-PII participant tag as the fallback when no name is set.

## Open questions

- **Player discrepancy** (recon §5, §10-1): _resolved._ The provider enum is fixed at the closed list `rutube | youtube | vk | cdnvideo` — the RU-reachable, embeddable providers (Rutube the standing default; #1154). SDN Player is not in the list; extending it later is an additive migration.
- **Heartbeat cadence** (recon §10-3): _resolved._ N is server-configured and defaults to 60 s; the heartbeat schedule, `2 × N` freshness, and accepted-beat N-bucket minutes are parameterized over it. No live cadence confirmation is needed to fix the code or spec. An operator-confirmed cadence change updates the server configuration; all derivations remain parameterized.
- **Certificate artifact** (recon §10-5, wave 2): NMO points only, or a downloadable certificate PDF? Owner call before the wave-2 NMO feature.
- **Sponsor report V2 exact shape** (recon §10-9, wave 2): confirm the exact columns/joins with the owner before building the auto-report; wave 1's manual export only needs the raw minutes.

## Approved mockup

Vendored canvas source (byte-verbatim from the Claude Design project «Doctor.School визуальный язык» — build to these files, see [`design-source/README.md`](../../../../../../design-source/README.md)):

- [`design-source/archive/archive-room-v1.dc.html`](../../../../../../design-source/archive/archive-room-v1.dc.html) — the room (US-1, US-2): desktop `1fr 400px` player + chat aside; mobile full-bleed player + Чат / Вопросы / О эфире tabs. Note: the canvas shows a Вопросы (question-to-lecturer) tab — that mechanic is wave 2; wave 1 builds player + chat + invisible heartbeat (US-3) plus the header's light/dark theme toggle (US-6) and initials avatar (US-7) from this composition.

**Status:** composition authored by the product owner on the Claude Design canvas (project «Doctor.School визуальный язык»); Stage-A re-confirmation at the next owner checkpoint.
