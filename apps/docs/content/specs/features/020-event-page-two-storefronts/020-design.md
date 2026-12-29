---
title: "020 — Design"
description: "Design companion to the 020 event-page-two-storefronts requirements: the route topology of one shared event-page core under two thin storefront routes, the checked-in cross-front ownership and extraction matrix, the guest round-trip through feature 021 back to this exact URL, room entry on the doctor host, the lifecycle machine extended with cancelled-or-moved, the entity fragment behind the page, the format-block union with its URL codec, the core → policy → composition → hosts build sequence and what release 3 deliberately does not draw."
slug: 020-event-page-two-storefronts-design
status: In dev
lang: en
---

> Companion to [`020-requirements-en.md`](./020-requirements-en.md). Engineer-facing, EN-only per ADR-0006 §4. Composition source of truth is the vendored canvas [`design-source/archive/archive-event-page-variant-a.dc.html`](../../../../../../design-source/archive/archive-event-page-variant-a.dc.html) over its base [`design-source/event-page.dc.html`](../../../../../../design-source/event-page.dc.html); where this document and the canvas disagree on geometry, the canvas wins, and where they disagree on behaviour, the requirements win.

# 020 — The event page for both storefronts (Design)

## 1. Route topology and screen composition

Two thin host routes over one core (LD-1). The doctor route is the release-3 primary surface; the Academy route is a projection of the same core under the Academy header and ships in the same slice (LD-10).

```mermaid
graph TD
  DShell["017 shell — doctor header / nav / footer"] --> DEvent["#d-event — apps/doctor route on doctor.school"]
  AShell["Academy header — apps/portal layout"] --> AEvent["#a-event — apps/portal route on academy.doctor.school"]
  DEvent --> Core["shared event-page core: EventPageView + lifecycle + ParticipationCta + composed page unit"]
  AEvent --> Core
  Feed019["019 feed / WebinarCard — #d-events"] --> DEvent
  Core --> Open["open part: kicker, МСК time, description, programme, teaser, speakers, school, chips, НМО badge, «Вокруг события»"]
  Core --> Sticky["F-020-1 А right column: sticky sign-up card ONLY — conditions line + one CTA + sign-up proof"]
  Core --> Vedet["«Ведёт» speaker card — left flow, scrolls away"]
  Core --> Fmt["format block — the only format-varying part (LD-4)"]
  Sticky --> CTA021["cta.action = register → feature 021 registration on the SAME host"]
  CTA021 --> Back["return to this exact URL incl. mode tab, intent resumed (LD-9)"]
  Sticky --> Room["cta.action = enter-room → /events/[slug]/room — thin apps/doctor route mounting @ds/room-page"]
  Sticky --> Mine["registered state → «Вы записаны» statement only; cancel / calendar / reminder / «Мои события» link deferred to wave 2 (#2040)"]
  Fmt --> Online["kind = online: room block + when the room opens"]
  Fmt --> Offline["kind = offline: address, map, «как добраться», seats"]
  Fmt --> Hybrid["kind = hybrid: two tabs «очно / онлайн», mode=... in the URL (F-020-2 Б)"]
```

**[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) — the open part's «МСК time» reads by 004 EARS-12 as amended (the viewer's timezone with an explicit zone label for an online or hybrid event, МСК for an offline one, through the shared event-time formatter, #2543), and the registered state carries «Вы записаны» plus feature 005 EARS-14's add-to-calendar control (#2545); cancel, reminder and «Мои события» stay deferred under #2040. See [020 «Amendment — 2026-10-02»](./020-requirements-en.md).]**

020 owns the two route compositions, the page core they mount and the way **into** the room. It owns no room, no registration form, no listing and no recording projection: those stay at features 006, 021 / 005, 019 and 014.

### 1.1 Cross-front ownership and extraction matrix (EARS-21)

This checked-in matrix is the required pre-implementation inventory. An implementation Issue verifies its row against repository reality and updates it before writing product code; a row that has moved is corrected in this file, not worked around in the app.

| Capability                       | Current owner / precedent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Canonical owner or extraction target                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Host boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public event read                | **Widened in place (slice 1, #1764).** `packages/schemas/src/events/public-page.schema.ts` now exports `EventPageViewSchema`, carrying `format` (`online`/`offline`/`hybrid`), `seatsLeft` and — since slice 1 of EARS-2 (#1765) — `links: AroundEvent`, the per-host «Вокруг события» set resolved by `apps/api/src/events/around-event.resolver.ts` from a route table each storefront controller owns (both hosts state the speaker pages, 031 EARS-16; the school and the community keys are absent on both), beside the existing allow-list and `recording`; `PublicEventPageSchema`/`PublicEventPage` remain aliases of it, so feature 004's consumers are untouched. Storage: `participation_format` + `seats_left` on `events` (`packages/db/src/schema/events.ts`, additive migration, back-fill safe). | Same owner, further widening as its own EARS lands: the `FormatBlock` sub-block union (EARS-8, #1771), sign-up proof (#1767), med gate (#1774). Still no 020-local read model and no second projection.                                                                                                                                                                                                                                                                                                                                                                                                                   | **Realised.** `GET /v1/storefront/doctor/events/:idOrSlug` delegates to the one `EventsService.publicEventPage`; `020 EARS-1` in `apps/api/test/events/event-page-view.e2e-spec.ts` pins deep-equal bodies across both hosts, and no-auth reachability per state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Page composition                 | `packages/event-page` (`@ds/event-page`) — one `EventPage` both hosts mount with their host config (`apps/portal/app/webinars/[slug]/(event-page)/page.tsx`, `apps/doctor/app/(storefront)/events/[slug]/page.tsx`; #2072 wave 3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **Realised (slice 2, #1764).** The composed page is now four shared blocks at `packages/design-system/src/blocks/` — `EventPageShell`/`EventPageHero`, `EventSignupCard`, `EventSpeakerCard`, `EventFormatBlock` (online only; offline and hybrid arrive with EARS-8, [#1771](https://github.com/doctor-school/ds-platform/issues/1771)) — built to the variant-А canvas and exported from `blocks/index.ts`. This is the one canonical composition both hosts mount (LD-1, LD-10); Hosts re-mounted (slice 3, #1764): `apps/portal/app/webinars/[slug]/page.tsx`, `apps/doctor/app/(storefront)/events/[slug]/page.tsx`. | `apps/doctor` and `apps/portal` supply route, header, envelope and copy defaults only. A second page composition in either app, or an `apps/doctor` → `apps/portal` import, fails EARS-1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Participation CTA policy         | **Server-resolved (slice 1, #1764).** One pure resolver `apps/api/src/events/participation-cta.resolver.ts` over lifecycle × registration × format × seats; portable contract `ParticipationCtaSchema` in `packages/schemas/src/events/participation.schema.ts` (LD-2) — `register` · `registered` · `enter-room` · `switch-to-online` · `sold-out` · `unavailable`, with RU label/reason defaults carried by the server.                                                                                                                                                                                                                                                                                                                                                                                        | Same owner. **Transport:** a per-viewer SIBLING read on each host — `GET /v1/public/events/:idOrSlug/participation` and `GET /v1/storefront/doctor/events/:idOrSlug/participation`, both `@Public()` with an OPTIONAL principal and `Cache-Control: private, no-store`. Not a field of the page body (that would break 004 EARS-1's guest/principal byte-identity and poison its shared cache), and not an extension of 005's authenticated `GET /v1/events/:idOrSlug/registration` (a guest there gets 401 instead of «Участвовать»).                                                                                    | The client renders the given policy object and computes no eligibility. Each host contributes only its route table (`eventPath` / `registrationEntry` / `roomPath`); on the doctor host `roomPath` resolves to `/events/[slug]/room` (the route mounting `@ds/room-page`), on the Academy host to `/webinars/[slug]/room`; a `null` `roomPath` yields `enter-room` with `href: null` — absent, never dead (EARS-4). Any host-side branch on lifecycle, registration, format or seats is a defect. The portal no longer builds a register href (its `registration-handoff.ts` is deleted; the carry helpers are `withReturnTarget` in `packages/schemas/src/auth/return-target-href.ts` and `withReturnContext` in `packages/auth-flow/src/return-context-href.ts`) — the portal-local `buildRegistrationHref`/`resolvePrimaryCta` pair was deleted in slice 3 and both hosts consume this policy. |
| Registration and cancellation    | `apps/api/src/registration/registration.service.ts`, `registration.controller.ts`, `my-events.controller.ts`, `return-target.guard.spec.ts`; `packages/schemas/src/events/registration.schema.ts`, `registration-intent.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Unchanged canonical owner (features 005 / 021). 020 consumes the registration fact for `cta.action` and hands the return target over the existing intent/return-target contract (LD-9).                                                                                                                                                                                                                                                                                                                                                                                                                                   | The CTA enters 021 on the host the doctor is already on and returns there. 020 renders no form, no consent control and no attribution element.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Room state and room entry        | `apps/api/src/room/room.service.ts`, `room.repository.ts`, `presence-*.ts`; `packages/schemas/src/events/room.schema.ts`; composed room UI `packages/room-page` (`@ds/room-page`) over the shared room unit `packages/room` (`@ds/room`) and the primitive `packages/design-system/src/primitives/webinar-room.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Room truth, presence and entry policy stay at feature 006. The composed room **UI** is the shared cross-front package `@ds/room-page`; both hosts mount it from thin routes — `/events/[slug]/room` on the doctor host, `/webinars/[slug]/room` on the Academy host.                                                                                                                                                                                                                                                                                                                                                      | The doctor enters on `doctor.school` through the `apps/doctor` thin route `/events/[slug]/room`, mounted at `apps/doctor/app/(room)/events/[slug]/room/` — a sibling root route group OUTSIDE 017's `(storefront)` shell, because the room is viewport-bounded (006 EARS-11) (LD-3); an Academy-host doctor through the equivalent `apps/portal` route `/webinars/[slug]/room`. 020 builds no room, presence mechanism or live-state machine.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Lifecycle vocabulary             | `EventLifecycleState` at feature 004's owner in `packages/schemas/src/events/` + `apps/api/src/events/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Extended **at that owner** with the cancelled-or-moved value (LD-6). Never a 020-local enum, mapping table or parallel resolver.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Feed, card, calendar and page read the same machine, so they cannot contradict each other about one event.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Event card and list (consumed)   | `packages/design-system/src/primitives/webinar-card.tsx`, `blocks/event-list.tsx`, `day-agenda.tsx`, `events-filter.tsx`, `month-calendar-grid.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Already canonical in `@ds/design-system` (features 004 / 014 / 019). 020 consumes them as the entry point and widens nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 020 is the destination of the card action and builds no listing, facet or calendar surface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Recording and archive projection | `apps/api/src/recordings/` + `packages/schemas/src/recordings/` (feature 014), surfaced through `recording: RecordingProjectionSchema` on the public page read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Unchanged at feature 014. The ended and archived renders show whatever that projection carries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 020 models no recording state and no playback policy; the archived render is 004 EARS-5's notice, not a 020 variant.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Med-status gate (CON-11)         | 004 EARS-10's response-body gating on the public read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `MedGate` on `EventPageView` at the same owner; the verification-status line is a shared unit whose full anatomy `#d-lk` (feature 022) will own, and this page realigns to it then.                                                                                                                                                                                                                                                                                                                                                                                                                                       | Closed material is absent from the response body on both hosts. No host hides a delivered payload in the client.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Format block and URL codec       | No precedent — 004's page has no format vocabulary beyond online                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | New `FormatBlock` union in `packages/schemas/src/events/` plus one shared block in `@ds/design-system`; the `mode` codec lives beside 019's query vocabulary rather than in a route file (LD-4).                                                                                                                                                                                                                                                                                                                                                                                                                          | Both hosts read and write the same `mode` parameter; neither owns a tab-state store.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Thin host projections are intentional and bounded: the two storefronts differ in header, envelope and copy defaults, and in nothing else. A second read model, a second CTA resolver, a second page composition, a rival room or a forked format block fails EARS-1 and the ADR-0013 A1 reuse rule.

## 2. The guest round-trip: open → CTA → 021 → return → room entry (EARS-5, EARS-7, LD-9)

```mermaid
sequenceDiagram
  participant G as Doctor (guest, doctor.school)
  participant R as #d-event route (apps/doctor)
  participant API as event-page read (apps/api)
  participant P as ParticipationCta resolver
  participant F021 as feature 021 registration (same host)
  participant R006 as feature 006 room state
  participant RM as room route (apps/doctor /events/:slug/room mounting @ds/room-page)

  G->>R: GET /events/:slug?mode=online
  R->>API: read EventPageView(slug, host, session=none)
  API->>P: resolve(lifecycle, registration=none, format, seatsLeft)
  P-->>API: cta { action: 'register', label: «Участвовать» }
  API-->>R: EventPageView — open part + sticky card + format block
  R-->>G: full decision set, no account required (EARS-2)
  G->>R: activates «Участвовать»
  R->>F021: enter with { eventId, returnUrl = this URL incl. mode }
  Note over F021: 021 owns the form, the consents and the attribution element (ADR-0009)
  F021-->>R: registration created → return to returnUrl, intent resumed
  R->>API: re-read with the session
  API->>P: resolve(lifecycle, registration=held, format, seatsLeft)
  P-->>API: cta { action: 'registered' }
  R-->>G: «Вы записаны» statement only — no other control; cancel / calendar / «Мои события» wave 2, #2040 (EARS-6)

  Note over R006: эфир starts — RoomOpened
  R->>API: re-read
  API->>R006: is the room open for this event?
  R006-->>API: open { presenceCount }
  API->>P: resolve(lifecycle='live', registration=held, …)
  P-->>API: cta { action: 'enter-room', href: /events/:slug/room on doctor.school, presenceCount }
  R-->>G: room entry with the presence count
  G->>RM: enters /events/:slug/room on doctor.school — never academy.doctor.school (LD-3)
```

**[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) — the `registered` step renders «Вы записаны» together with feature 005 EARS-14's shared add-to-calendar control (`.ics` + Google Calendar link, #2545) and no other control; cancel and «Мои события» stay wave 2 under #2040. See [020 «Amendment — 2026-10-02»](./020-requirements-en.md).]**

**[Amended 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the hop into 021 enters the doctor storefront's `/register` entry, which redirects to the sign-in host; `returnUrl` is the return path stored in the storefront's server-side sign-in transaction (path and query, at most 2048 characters), and the callback's `303` is the return. See Amendment — 2026-10-21 at the end of this file.]**

Two properties of this trace are contract rather than convenience. The return target is **carried**, never re-derived from a referrer or a session breadcrumb, so the doctor lands on the same URL including the active hybrid tab. And `enter-room` is resolved by the server only for a viewer holding a registration: an unregistered or anonymous reader on a live event receives `register`, and no room URL is ever present in their response body or DOM.

## 3. Lifecycle (EARS-10, LD-6)

One machine — feature 004's `EventLifecycleState`, extended at its canonical owner with `cancelled-or-moved`. The page renders a state; it never computes one from `startsAt`. **[Amended 2026-12-01 ([#4412](https://github.com/doctor-school/ds-platform/issues/4412)) — the value is `cancelled`, reached only from `Published`; there is no `Live → CancelledOrMoved` and no «moved» state. Corrected diagram: «Amendment — 2026-12-01» below.]**

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Published: EventPublished
  Published --> Live: RoomOpened (006)
  Live --> Ended: RoomClosed / end time passed
  Published --> Ended: no room ever opened
  Ended --> Hidden: hidden by 004 / 007
  Published --> CancelledOrMoved: cancelled or rescheduled
  Live --> CancelledOrMoved: cancelled mid-flight
  Hidden --> [*]

  state Draft {
    [*] --> NotFound: not publicly reachable on either host (004 EARS-6)
  }
  state Published {
    [*] --> Register: seats available or online
    Register --> Registered: registration held (005 / 021)
    Register --> SwitchToOnline: hybrid, offline seats exhausted (F-020-3 Б)
    Register --> SoldOut: pure offline, seats exhausted — no CTA at all
    Registered --> Register: registration cancelled — wave 2 (005 cancellation, #2040)
  }
  state Live {
    [*] --> EnterRoom: registration held → doctor-host room route /events/[slug]/room
    [*] --> RegisterLive: no registration → participation path, never a room URL
  }
  state Ended {
    [*] --> WithRecording: 014 published
    [*] --> WithoutRecording: nothing published — no dead player
  }
  state Hidden {
    [*] --> HiddenNotice: 004 EARS-5 public notice, not a 404 and not a redirect
  }
  state CancelledOrMoved {
    [*] --> Statement: «отменено / перенесено, новая дата будет объявлена» — no CTA
    Statement --> NoPointsStatement: release 3 renders no points statement (LD-7)
  }
```

`NotFound` and `HiddenNotice` are deliberately different renders: a draft is indistinguishable from a non-existent event, a hidden event is a readable public notice. `WithoutRecording` renders no player and no «скоро» marker. `CancelledOrMoved` carries no statement about the doctor's points in release 3, because such a statement would be a ledger fact and feature 025 asserts none yet (LD-7).

## 4. Entity fragment

The page reads across these entities; it writes none of them.

```mermaid
erDiagram
  PROJECT ||--o{ EVENT : "produces (ADR-0016 §4)"
  SCHOOL ||--o{ EVENT : "is the doctor-facing source"
  EVENT ||--o{ REGISTRATION : "004 / 005 — the registration fact behind cta.action"
  EVENT ||--o| ROOM : "006 — one room, live truth and presence"
  ROOM ||--o{ PRESENCE : "presence count on the live CTA"
  EVENT ||--o| RECORDING : "014 — projection on the ended / archived render"
  EVENT ||--o{ SPEAKER_LINK : "«Ведёт» + expert pages"
  EVENT ||--o{ SPECIALTY_TAG : "chips and the 019 targeting"
  DOCTOR ||--o{ REGISTRATION : "one account across both hosts (ADR-0015 §4)"
  DOCTOR ||--o| VERIFICATION : "009 — the CON-11 med gate right"
  EVENT ||--o{ EVENT_ORGANISATION : "EARS-17 — the event's partners"
  ORGANISATION ||--o{ EVENT_ORGANISATION : "032 — picked from «Организации»"

  EVENT {
    string slug "stable public URL on both hosts"
    string lifecycleState "004's one machine, + cancelled-or-moved (LD-6)"
    string format "online | offline | hybrid"
    int seatsTotal "offline / hybrid only"
    int seatsLeft "drives switch-to-online vs sold-out (LD-5)"
    int pulCost "0 reads «бесплатно для врача» (EARS-12)"
    string storefrontOwnership "both — ADR-0016 §8, the model-level D-4"
  }
  EVENT_ORGANISATION {
    uuid roleId "the 032 role the organisation plays"
    uuid partnershipLevelId "optional; its display is feature 030"
    string note "optional; admin only"
    bool isPrimary "at most one active per event; named first"
  }
  REGISTRATION {
    string state "held | cancelled — the only input to registered / enter-room"
  }
```

An event's partners are its active `event_organisations` links (ADR-0016 design §2.17, EARS-17). The public read projects them to `partners: { label }[]` — the title of each organisation that is published and shows its name, the primary first, then by title — and `@ds/event-page` names them in the partner plate on both hosts, joined with « · »; an empty list renders no plate. Role, level, note and the primary mark stay in the admin. No copy says who pays for the event (CON-8). An event has no free-text partner: the `events.partner_ref` column is dropped ([#4609](https://github.com/doctor-school/ds-platform/issues/4609)).

## 5. The format block and its URL codec (EARS-8, EARS-9, LD-4, LD-5)

`FormatBlock` is a discriminated union over `EventFormat`, and it is the only part of the page whose composition varies:

| `kind`    | Carries                                                         | CTA resolution                                                            | URL                                                        |
| --------- | --------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `online`  | room block, when the room opens relative to the start           | `register` → `registered` → `enter-room`                                  | no `mode` parameter                                        |
| `offline` | address, map reference, «как добраться», `seatsTotal/seatsLeft` | `register`; `sold-out` (no CTA at all) when `seatsLeft = 0`               | no `mode` parameter                                        |
| `hybrid`  | both sub-blocks behind two tabs «очно / онлайн»                 | `register`; `switch-to-online` with the reason when offline seats run out | `mode=online \| offline`, the default resolved server-side |

The tab is URL state, not component state: a shared link reproduces the tab, the back button moves between tabs rather than off the page, and a reload keeps it. `switch-to-online` therefore lands the doctor on the «онлайн» tab from the server's resolution, with no client-side redirect and no flash of the offline tab. No waiting list exists in the model, so none can be half-built in the UI.

`seatsLeft` is the one stored seat figure, kept on the event and counted down by the registration write itself (LD-5); it is `null` (no limit) unless set, and the admin field that sets and corrects it is #3918: the first registration on an `offline` event, or on a `hybrid` event while offline seats remain, locks the event row and takes one seat in the same transaction as the registration insert and the points reserve; a pure offline event with no seat left refuses that transaction as `sold-out`, a hybrid one registers the online half and takes nothing. `seatsLeft = null` (no limit) and an `online` event are never counted and take no lock on the event row, and an idempotent repeat takes no second seat. Interim rule: the registration carries no participation mode, so on a hybrid event every registration made while offline seats remain takes one — the order the CTA offers them in (`register`, then `switch-to-online`); the per-registration mode replaces it (#1771). No path ends a registration today, so none returns a seat; the cancel command returns it in its own transaction when it lands (#2040, and #1773 for a cancelled-or-moved event).

## 6. Build sequence — core → policy → composition → hosts

1. **Core.** Widen `PublicEventPageSchema` into `EventPageView` and extend `EventLifecycleState` with `cancelled-or-moved` at their canonical owners (`packages/schemas/src/events/`, `apps/api/src/events/`), with the `FormatBlock` union and the `mode` codec. Proved by Vitest e2e on the read; no route publishes.
2. **Policy.** The server-side `ParticipationCta` resolver over lifecycle × registration × format × seats, including the F-020-3 Б `switch-to-online` / `sold-out` split and the `enter-room` registration condition. Proved by Vitest e2e; still no route.
3. **Composition.** Extract the portal page composition into the shared `@ds/design-system` blocks built from the variant-А canvas — page shell, sticky sign-up card, «Ведёт» card, format block with its tabs — with the state matrix proved in the showcase at both breakpoints and in both themes.
4. **Hosts, in one slice (LD-10).** Publish `#d-event` in `apps/doctor` inside 017's shell **and** re-mount `#a-event` in `apps/portal` on the same unit, replacing the host-local composition. Only here do the route-level Playwright obligations of EARS-2, EARS-4, EARS-5, EARS-8, EARS-9, EARS-10, EARS-11, EARS-19 and EARS-20 run, plus the cross-host identity row of EARS-1 / EARS-18.
5. **Room entry**: the doctor-host thin route `/events/[slug]/room` (`apps/doctor/app/(room)/events/[slug]/room/`, outside 017's shell) mounts the shared room page `@ds/room-page` with the doctor host config — the same package the Academy route `/webinars/[slug]/room` mounts, composed over the shared room unit `packages/room` (`@ds/room`) — so neither host carries a room composition of its own.

Before step 1, §1.1 is verified against repository reality and the `build-ui-from-design-system` gate runs against the vendored canvas set (EARS-21). Steps 1–3 expose no partial public route: there is no intermediate build in which a reader can reach a half-composed event page.

### 6.1 Room-entry resolution and the doctor auth/unregistered branch

Room entry is decided by ONE pure function shared by both hosts, `resolveRoomEntry(access, routes)`, exported from `packages/room` (`@ds/room`) on its `./server` subpath. Its outcome set is closed — `render` · `redirect(href)` · `not-found` — and it is table-driven: each host supplies only its own `{ auth, register, notLive }` route table, so neither host carries a branch of its own.

| Outcome                      | Academy host (`apps/portal`, `/webinars/[slug]/room`)       | Doctor host (`apps/doctor`, `/events/[slug]/room`)        |
| ---------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| Registered viewer, room open | `render`                                                    | `render`                                                  |
| Not signed in (`auth`)       | `redirect` `/login?returnTo=<encoded /webinars/:slug/room>` | `redirect` `/login?returnTo=<encoded /events/:slug/room>` |
| Signed in, not registered    | `redirect` `/webinars/:slug?from=room`                      | `redirect` `/events/:slug?from=room`                      |
| Event not live (`notLive`)   | `redirect` `/webinars/:slug`                                | `redirect` `/events/:slug`                                |
| Unknown slug                 | `not-found`                                                 | `not-found`                                               |

The two hosts differ only in their paths. A caller who is not signed in is sent to **that host's own** `/login` with a same-origin `returnTo` to the room URL, built by the shared `buildRoomReturnHref` from the host's room template (`@ds/room`); the shared auth door completes that return back to the room without registering anyone, and the room gate re-runs. The doctor host never bounces to the Academy login: ADR-0015 §4 REQ-24 caps `doctor.school` at exactly one Academy trace, and a cross-origin `returnTo` pointing at `doctor.school` would be rejected by the Academy's same-origin guard regardless. A signed-in caller without a registration is the one the event page's participation card serves, so that branch lands there with `?from=room`.

**[Amended 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the host's `/login` is now an entry that renders no form: it stores the room URL as the return path of a server-side sign-in transaction and redirects to the sign-in host, whose callback lands back on the room with a `303`; and a doctor already signed in on the other storefront never reaches the `auth` outcome, because the storefront's silent check signs the room request in before the gate runs. The outcome table is unchanged. See Amendment — 2026-10-21 at the end of this file.]**

## 7. What release 3 deliberately does not draw (LD-8)

Six product surfaces are postponed, and each renders **nothing at all** — no disabled control, no empty labelled box, no «скоро» marker. Their release-3 proof is an absence assertion in `020-scenarios.feature`, and each carries its own tracked Issue on the 020 parent.

| Deferred                                                                           | Clause  | Waits on                                                                                 | Release-3 render                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Points balance, shortfall paths, silent advance, accrual                           | EARS-12 | feature 025 (no spec, no Issues yet)                                                     | the Pul cost parameter only; zero reads «бесплатно для врача»                                                                                                                                                                                                                                                                                                                                                                                                    |
| Live-эфир interaction — questions, polls, vote, reminders                          | EARS-13 | feature 006 channel + 040 / 024 marking                                                  | nothing in any live render                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| НМО check-in surface and outcome statement                                         | EARS-14 | feature 038                                                                              | НМО as a badge and a conditions-line value only                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Ticket and its QR                                                                  | EARS-15 | features 022 and 038                                                                     | address, map, «как добраться», seats — nothing else                                                                                                                                                                                                                                                                                                                                                                                                              |
| Post-event rating, review and F-020-4 А mini-survey                                | EARS-16 | wave 2 in the decided F-020-4 А shape                                                    | the 014 recording and materials only                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Registered-card cancel, add-to-calendar, pre-start reminder and «Мои события» link | EARS-6  | feature 005's wave-2 cancellation and its notifications, a calendar Stage A, feature 022 | the «Вы записаны» statement only — no other control **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) — add to calendar leaves this deferral: the registered card carries «Вы записаны» plus feature 005 EARS-14's shared add-to-calendar control (an `.ics` download and a Google Calendar link, #2545); cancel, reminder and «Мои события» stay here. See [020 «Amendment — 2026-10-02»](./020-requirements-en.md).]** |

The EARS-6 row is the deepest cut of the six: release 3 ships the registered card at parity with what the Academy renders today (D-4) — the «Вы записаны» statement and nothing else. Cancellation waits on feature 005's wave-2 cancellation vertical and its notifications, the calendar affordance owes its own Stage A, no scheduling capability exists in the platform to back a reminder, and «Мои события» waits on feature 022; all four are tracked under [#2040](https://github.com/doctor-school/ds-platform/issues/2040) and promised nowhere on the page. **[Amended 2026-10-02 ([#2537](https://github.com/doctor-school/ds-platform/issues/2537)) — add to calendar leaves this deferral: the registered card carries «Вы записаны» plus feature 005 EARS-14's shared add-to-calendar control (an `.ics` download and a Google Calendar link, #2545); cancel, reminder and «Мои события» stay here. See [020 «Amendment — 2026-10-02»](./020-requirements-en.md).]**

## Amendment — 2026-10-21 — signed in on both storefronts through the sign-in host, one sign-out on both ([#3006](https://github.com/doctor-school/ds-platform/issues/3006))

> **Status:** the event page is live in production on both storefronts; this is recorded as an amendment rather than an inline rewrite of §2 and §6.1 (AGENTS.md §6). The requirements-side counterpart is [`020-requirements-en.md`](./020-requirements-en.md) / [`020-requirements-ru.md`](./020-requirements-ru.md) → «Amendment — 2026-10-21» (EARS-18 amended, EARS-22, EARS-23). The mechanism is feature 003's design amendment of the same date ([`003-design.md`](../003-user-authentication/003-design.md) → «Production amendment — the sign-in host and one sign-out on both storefronts») over ADR-0015 §4; nothing below restates or varies it.

**What 020 consumes, and where.**

- **The open page on the other storefront (EARS-18, EARS-22).** Both event routes (`/events/:slug` on the doctor storefront, `/webinars/:slug` on the Academy) and the room routes are top-level document `GET`s, so a signed-out request to them is checkable: the storefront middleware / proxy answers it with the silent-check redirect before the route renders and before the page cache answers (003 EARS-63). The route itself has no new branch — it renders for whatever session the request resolves to. A guest render of a public event page keeps its static / ISR caching; a page rendered for a session is `private, no-store` (ADR-0015 §4 step 4, «Caching»).
- **The guest round trip of §2.** «Участвовать» on a guest page enters the doctor storefront's `/register` entry with `returnTo` = this page's URL including the mode tab; the entry stores it as the return path of an interactive transaction (003 EARS-61: same-origin path and query, at most 2048 characters, else cut to the path or `/`) and redirects to the sign-in host, which renders 021's form (003 EARS-24 amended). The storefront callback answers `303` to that stored path (003 EARS-62), and the page re-reads with the new session. LD-9's carried target is that stored return path; nothing is re-derived from a referrer.
- **Room entry (§6.1).** The `auth` outcome still redirects to the host's own `/login?returnTo=<room URL>`; that `/login` is an entry that redirects to the sign-in host and returns to the room through the callback (003 EARS-43 amended). A doctor signed in on the other storefront is signed in by the silent check before the room gate runs and goes straight to `render` or the participation card.
- **Sign-out (EARS-23).** Sign-out on either storefront revokes the linked session on the other one synchronously (003 EARS-10 amended); the other event page's next request resolves no session, and its silent check finds no shared session (the sign-in-host record was deleted), ends in `login_required` and renders the guest page — one round trip, no form.

## Amendment — 2026-10-28 — the room-entry presence count follows the event's setting ([#2911](https://github.com/doctor-school/ds-platform/issues/2911))

> **Status:** the event page is live in production on both storefronts; this is recorded as an amendment rather than an inline rewrite of the room-entry sequence of §2 (`open { presenceCount }` → `cta { …, presenceCount }`) (AGENTS.md §6). The requirements-side counterpart is [`020-requirements-en.md`](./020-requirements-en.md) / [`020-requirements-ru.md`](./020-requirements-ru.md) → «Amendment — 2026-10-28» (EARS-7 amended, EARS-24). The rule and its emission points are [`006-design.md`](../006-webinar-room/006-design.md) → «Amendment — 2026-10-28».

- **The read.** `apps/api/src/events/participation.service.ts` resolves `presenceCount` through the one 006 visibility rule: `null` while the event's `show_presence_count` is `false` and the caller's session carries no role in `STAFF_ROLES`, the live aggregate otherwise. The participation schema's `presenceCount` is nullable already; nothing new is added to the contract.
- **The card.** `packages/design-system/src/blocks/event-signup-card.tsx` renders the room entry with no count line on `null` — no «0», no placeholder — on both storefronts; the hosts pass the read through unchanged.

## Amendment — 2026-11-09 — the post-live page: timecodes and seek, the bottom CTA, «К записи ↓», the end line ([#3014](https://github.com/doctor-school/ds-platform/issues/3014))

> **Status:** the event page is live in production on both storefronts; this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`020-requirements-en.md`](./020-requirements-en.md) / [`020-requirements-ru.md`](./020-requirements-ru.md) → «Amendment — 2026-11-09» (EARS-3 amended, EARS-25…EARS-29); the chapter data is [`014-design.md`](../014-event-recordings/014-design.md) → «Amendment — 2026-11-09». All of it lives in the one core `packages/event-page` and is mounted unchanged by both host routes (ADR-0013 §A1); the hosts differ only in the route of «Записаться ↗» (their own event route).

**The read.** The public event read (`PublicEventPage`, feature 004) gains, for the post-live page only:

- `recording.chapters: { startSec, title, description? }[] | null` — the main-player recording's chapters (014 EARS-30); `null` for `preparing` and for an empty list.
- `nextSchoolEvent: { slug, startsAt } | null` — one bounded query: events joined to the same school record as this event (the target of EARS-2's school link), state `published`, not live, inside this storefront's content set (004 «Amendment — 2026-10-01» for the Academy, the doctor storefront's own set), `id <> this`, ordered by `starts_at` ascending, `LIMIT 1`. The storefront is the read's existing host context, never a client parameter.
- `signUps` is `null` on the post-live page (EARS-3 amended), so the hide rule and the past rule share one absent shape.
- `endedAt: string | null` — the new nullable `events.ended_at` (EARS-29), copied as is.

**The end instant (EARS-29).** One additive migration adds `events.ended_at timestamptz NULL` beside `live_at` (`packages/db/src/schema/events.ts`). `EventsService.closeRoom` (`apps/api/src/events/events.service.ts`, the `live → ended` named transition that writes `EVENT_ENDED_AUDIT_TYPE`) sets it to the transition instant inside the same transaction as that audit row, exactly as `OpenRoom` sets `live_at`; the closed lifecycle map allows `live → ended` once, so it is never overwritten. No back-fill: the audit ledger is not read on the public path, and a row closed before the column (or a legacy `in_archive` event, which has no transition at all) keeps `null` and renders the date-only line. Reading the instant from `audit_ledger.created_at` at request time was rejected — it would put the audit ledger on the public read path for one display field.

No expiry or availability field is added anywhere (owner decision 2026-11-09).

**The seek adapter (EARS-26).** `packages/room/src/model/room-player.ts` already keys the embed src on `StreamProvider`; a sibling table keys the seek on the same enum:

```ts
type SeekAdapter = (iframe: HTMLIFrameElement, sec: number) => void;
const SEEK: Record<StreamProvider, SeekAdapter | null> = {
  youtube: (f, s) => youTubeCommand(f, "seekTo", [s, true]), // IFrame Player API; src carries enablejsapi=1
  vk: (f, s) => VK.VideoPlayer(f).seek(s), // over js_api=1
  rutube: null, // → player:setCurrentTime postMessage once proven on a live embed
  cdnvideo: null, // Aloha embed: no public player API
};
```

`@ds/event-page`'s `recording-player.tsx` exposes `seek(sec)` only when `SEEK[provider]` is non-null; the chapter list reads that to choose buttons or a plain list. The YouTube recording src gains `enablejsapi=1` in `EMBED_SRC` (harmless for the room, which ignores it). CDNvideo reload-with-start-offset was rejected: no documented start parameter for the Aloha player was found, and a reload would drop the doctor's playback state; the plain list is the honest render.

```mermaid
sequenceDiagram
  participant D as Signed-in doctor
  participant L as Chapter list (@ds/event-page)
  participant P as Recording player
  participant A as SEEK[provider]
  D->>L: press «Перейти к 25:10 — …»
  L->>P: seek(1510)
  P->>A: adapter(iframe, 1510)
  A-->>P: provider API / postMessage
  L->>L: mark row current, scroll player into view
```

**The page state (post-live only).**

| Element         | Shown when                                                                          | Source                                               |
| --------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| «К записи ↓»    | `montage` · `raw-only` · `preparing` (every post-live state)                        | fixed; scroll + focus to `#player`                   |
| Timecode list   | main-player recording has chapters                                                  | `recording.chapters`                                 |
| Rows as buttons | guest (scroll to gate, any provider) · signed in ∧ `SEEK[provider]` non-null (seek) | session + provider                                   |
| End line        | always; with time when `endedAt` non-null, date-only else                           | `endedAt` (EARS-19 time rule) · else `startsAt` date |
| Bottom CTA      | guest ∧ ready → always; otherwise `nextSchoolEvent` non-null                        | recording state + session + `nextSchoolEvent`        |
| Social proof    | never                                                                               | `signUps: null`                                      |

**Canvas differences carried by this amendment.** The canvas draws chapter marks on its own mock progress bar (`chapterMarks`); the real player is a provider iframe whose timeline cannot be drawn on, so no marks render and the list is the only seek control. The canvas draws a description under every chapter title (`c.desc`, `design-source/event-page.dc.html` :351, :357; `chapDefs` :1050-1052), so the chapter carries an optional description beside the owner's time + title. The canvas `range` line per chapter («19:00–19:25 МСК», :356) is not rendered: it appears only on the canvas's non-seekable rows (`fixed`), and it is the broadcast's wall-clock span of the chapter, which is redundant with the start offsets plus the broadcast start and is not a position in a recording — the seekable rows of the canvas show the recording offset instead (:350), and that offset is what EARS-25 renders. In `preparing` the canvas still draws the chapter list as those fixed rows with clock ranges (`fixed: !recPlayer`, :354-358); EARS-25 renders no list there, because no recording is published and so no chapters exist on the read. «К записи ↓» is drawn whenever the past page has a recording or one in preparation (`pastHasRec: recPlayer || recPrep`, :1120), so EARS-28 keeps it in `preparing`. The «нет записи» variants have no source state. «Доступна ещё 30 дней» leaves the canvas through a vendoring change.

## Amendment — 2026-11-10 — no zero-cost row and the partner-material mark on the plate (source: [#2534](https://github.com/doctor-school/ds-platform/issues/2534), owner decision 2026-11-10)

> **Status:** the event page is live in production, so this is recorded as an amendment rather than an inline rewrite of the `pulCost` note of the read model and the feature-025 row of the deferrals table (AGENTS.md §6). The requirements-side counterpart is [`020-requirements-en.md`](./020-requirements-en.md) / [`020-requirements-ru.md`](./020-requirements-ru.md) → «Amendment — 2026-11-10».

**The amendment.** `pulCost === 0` renders no «Участие» row: `eventSignupCardProps` (`@ds/design-system`) omits the row, and the copy key `priceFree` and the conditions row's `success` tone are removed; a positive cost renders «N Pul» in the default tone. The partner plate's eyebrow (`@ds/event-page` copy `page.sponsorEyebrow`) reads «Партнёрский материал». The eyebrow now matches the partner mark `design-source/event-page.dc.html` already draws («Партнёрский материал · Партнёр А»). The current canvas draws no «Бесплатно для врача» string (only the archived `design-source/archive/archive-event-page-variant-a.dc.html` did), so removing the zero-cost row needs no canvas change.

## Amendment — 2026-12-01 — the cancelled page and the cancelled «Мои события» row ([#4412](https://github.com/doctor-school/ds-platform/issues/4412), [#1814](https://github.com/doctor-school/ds-platform/issues/1814))

Read with 020 requirements «Amendment — 2026-12-01», EARS-30 and EARS-31. The page is live in production, so this is recorded as an amendment; §3's diagram is read under it. The state and its data are 007's ([`007-design.md`](../007-event-admin-minimal/007-design.md) → «Amendment — 2026-12-01»), the `cancellation` field of the public read and its visibility are 004's ([`004-design.md`](../004-event-page-listing/004-design.md) → «Amendment — 2026-12-01»).

**Corrected lifecycle.** `CancelledOrMoved` becomes `Cancelled`, reached only from `Published`. There is no `Live → Cancelled` (a started broadcast ends by `CloseRoom`, 007 EARS-17) and no «moved» state (a date change is an in-place edit, 007 EARS-19). A draft cancelled before publication is `NotFound`, as a draft is.

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Published: EventPublished
  Draft --> NotFound: cancelled as a draft (004 EARS-20)
  Published --> Live: RoomOpened (006)
  Published --> Cancelled: EventCancelled (007 EARS-17)
  Live --> Ended: RoomClosed
  Ended --> Hidden: hidden by 007
  Hidden --> [*]

  state Cancelled {
    [*] --> Notice: cancellation notice + public text, no CTA / room / «Вы записаны» / calendar / points
    Notice --> MovedLink: replacement is published, live or ended → «перенесено →»
  }
```

**Core.** `@ds/event-page` (`packages/event-page`) resolves the lifecycle render from the projection's `state`: `cancelled` selects the cancelled render, which replaces the participation area of the sticky card and the mobile bar with the notice block and suppresses the participation policy entirely (no CTA resolution runs, so a registration held by the viewer changes nothing on the page). The block reads `cancellation.publicText` and `cancellation.replacement`; the replacement link is built by the host's event-route helper, so it stays on the host the visitor is on. Every time on the page — the hero, the struck start, the sentence of the notice and the replacement's start — is the page's viewer-zone island under 004 EARS-12: online and hybrid events in the viewer's zone with its label, offline ones in МСК. The replacement's start follows the replacement's own `format`, which the public read carries (`cancellation.replacement.format`). The rest of the decision set renders as on an upcoming page. Both hosts mount the same core unchanged (ADR-0013 A1); copy («Мероприятие отменено», «перенесено →») lives in the core's copy module.

**«Мои события».** `my-events-items.ts` in `@ds/events-storefront` maps a registration whose event is `cancelled` to a «Предстоящие» item with a `cancelled` flag while its start is future, never to a «Записи» item; `my-events-list.tsx` renders the flag as the «Отменено» mark through the shared list unit and drops the room and calendar affordances on that row. The «Мои события» cut above the feed (019 EARS-11, `myEventsCut` in `feed.ts`) reads the same items and drops a `cancelled` one, as teasers do (004 EARS-21). The server change is the tab membership predicate `tabMembership` in `apps/api/src/registration/registration.repository.ts` — the one predicate of the 005-owned «Мои события» read (005 EARS-6, 014 EARS-9, both amended 2026-12-01) that serves the row query and the `MyEventsCounts` query alike: its `upcoming` branch admits `REGISTRABLE_EVENT_STATES` within the 004 air window (`starts_at ≥ now − AIR_WINDOW_MS`) and `state = 'cancelled' AND cancelled_from = 'published'` only while `starts_at ≥ now` — a cancelled event never airs, so it leaves at its start — and its `recordings` branch stays `ended`. The row and the count are therefore one set, so the «Предстоящие» count includes the cancelled row while it is listed. `MyEventItem.state` is on the read already, and `MY_EVENT_STATES` (`packages/schemas/src/events/registration.schema.ts`) gains `cancelled` so the row carries it; `isRegistrable` stays an allow-list, so sign-up on the row stays refused.

**Stage A.** New states on `event-page.dc.html` (cancelled, with and without a replacement link) and `account-my-events.dc.html` (cancelled row) are the owner's picks before implementation, as are the two letters on `design-source/email-event-change.dc.html` (007).

**Tests.** Core unit tests for the cancelled render (guest and registered viewer, with and without a public replacement); Playwright on both hosts for the cancelled page; the «Мои события» item mapping and row render.

## Amendment — 2026-12-22 — the signed-in partners read (source: [#4985](https://github.com/doctor-school/ds-platform/issues/4985), owner decision 2026-12-22)

**Read.** `GET /v1/events/:idOrSlug/partners` → `{ partners: { label }[] }` (`EventPartnersSchema`), served by `events.partners.controller.ts` in the events module. It has the shape of the 014 playback read: `access: authenticated`, role `doctor_guest`, `check: fast-path`, `Cache-Control: no-store`, no registration check. The query and its display predicate are the ones described above for the public read, which has no `partners` field. A draft and an unknown key are the same 404, through the public read's own reachability gate.

**Page.** `@ds/event-page` calls `fetchEventPartners` (`src/server/event-partners.ts`) on the server for both hosts, beside the registration read. No session cookie means no request; a 401, a network failure or a malformed body means no plate.

## Amendment — 2026-12-25 — where a partner's name leads (source: [#5009](https://github.com/doctor-school/ds-platform/issues/5009), 032 EARS-34)

The read of «Amendment — 2026-12-22» answers `{ partners: { label, slug }[] }`: `slug` is `organisationPageSlug`, the address of the partner page or `null` without one. The host config of `@ds/event-page` says whether the site serves partner pages (`partnerPages`): the Academy does and the name is a link to `partnerPath(slug)`; doctor.school does not and the name stays plain text (032 design, «The link from the event page (S2.4)»).

## Amendment — 2026-12-29 — the «Партнёры» block with logos (source: [#4310](https://github.com/doctor-school/ds-platform/issues/4310))

**Read.** The answer of «Amendment — 2026-12-25» becomes `{ partners: { label, slug, logoUrl }[] }` (`PublicPartnerSchema`). `logoUrl` is the signed, short-lived address of the organisation's logo file, made at read time as in the public organisation reads (032), and `null` without a file or when `public_logo_visible` is off. The answer stays `no-store`, so no cache outlives a signature.

**Block.** The block is one component of `@ds/design-system`, next to the other sections of the event page; `@ds/event-page` renders it on both hosts in place of the plate, last in the main column. The canvas draws the block at full width below both columns, because its sign-up card stands on top; on the page the sticky card keeps the right column, so the block takes the width of the main one, and the tiles wrap to it. A logo stands on a white tile in both themes. `ImageFallback` puts the name in the tile when the picture does not load: a file can be missing from storage while its row exists ([#3578](https://github.com/doctor-school/ds-platform/issues/3578)). Whether a tile is a link stays the host config's `partnerPages`, with the address from `partnerPath(slug)`.
