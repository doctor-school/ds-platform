# `@ds/events-storefront` — the shared event-storefront unit

The ONE canonical implementation of registering for an event (feature 005),
hosted by both storefronts: the Academy (`apps/portal`, `/webinars/[slug]`) and
the doctor storefront (`apps/doctor`, `/events/[slug]`). Cross-front capability
reuse is a hard rule (AGENTS.md §6, ADR-0013 A1) — an app-to-app import or a
second one-tap control is a defect, not an optimisation. Registry row: «Event
registration one-tap + completion-on-return» in
`apps/docs/content/specs/product/two-site-ia/capability-ownership.md`.

The unit carries the COMMAND and the rules around it: the browser POST, the
progressive-enhancement control, the server action behind it, the per-user
registration read the event page composes, and the completion-on-return decision
rule that resumes a carried intent once a session exists.

Since #2028 PR 2.1 (wave-2 entry gate §2.1, epic #2020) it also owns the
storefront's pure model units and public reads: the projections of the one
event-time formatter (the city's time in person, the viewer's zone otherwise), the month grid and its paging, the lifecycle → canvas
status vocabulary, the recording signal / plaque / player card, the one
past-card playability rule, the one event-count plural rule (`PluralNoun`), the
public listing / month / event-page / participation reads, and the «Мои события»
page whole — read, row→card projection, viewer-zone times and guest door (#1972,
wave-2 PR 2.3), mounted by both storefronts. Since PR 2.4–2.5 it owns the one events
page of both storefronts whole (`./listing`, the #2076 canvas): the feed and
month views in one URL codec, the sticky column (compact month above the host's
facet panel) at ≥1024 px and the «Фильтры (N)» sheet below it, the head with
the tense tabs, «Идёт сейчас», the «Мои события» cut and the day feed, each
streaming behind its own skeleton with its own error and retry — a failed
block's «Повторить» calls the host's block-retry server action (`./retry`),
which re-runs only that block's read and answers that block alone, never a
route refresh (019 EARS-9, #2832); a recovered day feed also hands its read to
the page's client `FeedReadScope`, so the facets, «Показать N» and the subline
the failed read left out are filled from that same answer; the one card
projection; the one feed URL codec with the legacy Academy redirect (D1) and the
horizon «Показать ещё» (D2); and the closed adapter list (`./adapters`) mapping
each host's feed read onto the one page model. Hosts add host-config data only.

**What the feed-page reads forward** (`feedReadHeaders`, 019 EARS-3, 017 LD-2;
#2885). Session forwarding is its own host-config switch,
`contentSet.forwardSession: true` (ADR-0013 A1), set by the doctor host only.
On such a host a signed-in viewer's feed, month and month-counts reads carry the
whole session surface — the `Cookie` header, `user-agent`, `accept-language`
and the client address, the same `forwardedHeaders` hop the «Идёт сейчас» read
uses; a guest's read, and every read on a host without the switch, carries only
`contentSet.relayCookie` (when named) and the client address. The Academy host
names neither field. Every such read is fetched `cache: "no-store"` and every
route that mounts them is `force-dynamic` (the home is dynamic through
`headers()`): no Next data cache or prerender holds one viewer's answer for
another.

## Layering

One direction of dependency, `ui → client → model`; nothing points back.

| Stratum         | Holds                                                         | May import                            |
| --------------- | ------------------------------------------------------------- | ------------------------------------- |
| `src/model/**`  | pure model units — no I/O, no framework                       | `@ds/schemas`                         |
| `src/client/**` | `"use client"` browser transport + the resume decision rule   | `@ds/schemas`                         |
| `src/server/**` | the reads and the `"use server"` action, JSX-free             | `@ds/schemas`, `next`, `src/model/**` |
| `src/copy/**`   | the listing's and «Мои события» default copy (no `next-intl`) | `src/model/**`, `@ds/schemas` types   |
| `src/ui/**`     | composition over `@ds/design-system` primitives               | everything above                      |

## Host-free by construction

The package imports no host: nothing from `apps/portal` or `apps/doctor`, and no
message catalogue. Every string is INJECTED as a prop, and every host-shaped
route fact arrives as data — the control's `returnTo`, and the `ReturnHost`
config (`parseRoomReturn`, `parseIntent`, `defaultLanding`) the resume rule takes.
The return-target GUARDS themselves stay in `@ds/schemas`
(`parseAcademyEventReturnTarget`, `parseDoctorEventReturnTarget`,
`parseReturnTarget`), so what counts as a safe same-origin path is declared once
for the whole platform.

The CARRY side of the round-trip — parking a return target when the visitor
enters the auth flow and consuming it once on the way out (014 EARS-6) — stays in
each host, because the parking store is per-origin. A host resolves and consumes
the target, then hands `completeReturnTarget` the already-resolved value.

## Exports

One entry per layer, so a host — and a host's test — addresses exactly the layer
it projects rather than the whole unit.

| Subpath                 | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                     | `completeReturnTarget`, `currentReturnTarget`, `ReturnHost` — the decision rule; the model units (`formatMsk*`, `msk*Key`, `buildMonthGrid`, `shiftMonth`, `isMonthPast`/`isMonthFuture`, `capDayEntries`, `toCanvasStatus`, `resolveRecordingSignal`/`Plaque`/`PlayerCard`, `isRecordingPlayable`, `formatEventCount`, `PluralNoun`, `buildListingHref` — the listing week/month href builder on the host's `routes.listing`)                                                                                                                                                                                                                                                                                                                                  |
| `./client`              | `registerForEvent`, `RegistrationError` — the browser transport of the command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `./ui`                  | `RegisterOneTap` — the progressive-enhancement one-tap control; `EventListRouter` — the «Мои события» tab router over the design-system `EventList` (whole tab, no paging); `useViewerZone`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `./listing`             | `EventsListingPage` — THE events page of both storefronts (#2028 PR 2.5, gate §2.5 rows 51–61), mounted with the host config only: a legacy Academy URL permanently redirects to its canonical form (D1); `view=month` renders the month view, otherwise the feed; the column / sheet carry the host `filterSet`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `./retry`               | `renderEventsBlock`, `EventsBlockRetryAction`, `EventsBlockRetryInput` — the per-block retry of the events page (019 EARS-9, #2832): a host's `"use server"` module exports `renderEventsBlock(<its config>, <the action itself>, input)` and passes it to `EventsListingPage` as `retry`; the month grid re-runs the month read, the day feed the feed read, «Мои события» the registrations read — each alone. «Идёт сейчас» re-reads its own same-origin path                                                                                                                                                                                                                                                                                                |
| `./feed`                | `EventsFeed` — the events page's day feed block mounted elsewhere with a cap (017 EARS-9, #1485): a home renders `<EventsFeed config={<its config>} limit={N} retry={<its events page retry action>} />` — the same upcoming read with the relayed cookie, marks, empty state, «Повторить» and skeleton, the first `N` cards and one «Все события» link to `routes.listing`; a retried capped block stays capped; with `clubs` (023 EARS-15) it reads only the named events in both tenses, an empty list reads none, and the retry keeps the filter                                                                                                                                                                                                            |
| `./expert-page`         | `ExpertPage`, `expertPageMetadata`, `renderExpertSection`, `ExpertSectionRetryInput` — THE expert page `/experts/{slug}` of both storefronts (031 EARS-1…EARS-10, #3614): the expert read and its `404`, metadata and JSON-LD, the header, «Эфиры» and the projects, each with its own failure, and the closing block on a site with a catalogue. A host mounts it with its `ExpertPageHostConfig`, the origin of the other site and its `"use server"` action, which answers `renderExpertSection({ config, siblingOrigin, retry }, input)`                                                                                                                                                                                                                    |
| `./expert-page-error`   | `ExpertPageError` — the screen of a failed expert read, for the `error.tsx` of each host                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `./record-read-error`   | `RecordReadError` — the same screen with the host's title, for the page of another record (the Academy partner page, 032 EARS-15)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `./expert-broadcasts`   | `ExpertBroadcastsSection`, `retryExpertBroadcasts` — the section «Эфиры» of the expert page (031 EARS-3…EARS-6, EARS-8) over `GET /v1/public/experts/{slug}/broadcasts`: «Сейчас», «Предстоящие», «Прошедшие» on the feed's own cards, the past ones paged by `PagedSection` of `@ds/listing`; each with its year; nothing without a broadcast. The page passes its path, the event route of each audience's site (`eventPages`) and the action that answers `retryExpertBroadcasts`                                                                                                                                                                                                                                                                            |
| `./organisation-events` | `readOrganisationEvents`, `OrganisationEventsSection`, `retryOrganisationEvents` — the section «Мероприятия» of the Academy partner page (032 EARS-30) over the signed-in `GET /v1/organisations/{slug}/events`, on the groups, cards and paging of `./expert-broadcasts`. The host reads first and draws the section only when the answer is not `guest` (`401` and `403`, EARS-29)                                                                                                                                                                                                                                                                                                                                                                            |
| `./block`               | `BlockError` and `BlockRetry` — a failed feed block and its in-place retry; for a section that reads on its own `BlockFailed` (the failure plate of `@ds/listing` with «Повторить») and `RecoveredBlock` (focus on the section a retry brought back)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `./event-cards`         | `useEventCards(cards, { registeredSlugs, routes })` — the feed's card props of doctor event cards another surface carries outside a feed (024 EARS-60, the events of a lesson), by event id: the feed's adapter and projection, in the viewer's zone; a passed event comes back as the past card                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `./adapters`            | `adaptPublicEventListing`, `adaptDoctorEventsFeed` — the closed adapter list of gate §4.5, one pure DTO → feed-page mapping per host read; a host config names one as `contentSet.adapt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `./my-events`           | `MyEventsRoute` — the «Мои события» route mount: reads the host's `contentSet.myEventsPath` with the forwarded session, sends a guest to `withReturnTarget(routes.login, routes.accountEvents)` (`@ds/schemas`), renders the tabs with viewer-zone times (004 EARS-12); a host route file renders it with its host config and `searchParams` and nothing else (#1972)                                                                                                                                                                                                                                                                                                                                                                                           |
| `./host-config`         | `EventsStorefrontHostConfig` (`contentSet.{feedPath,monthPath,countsPath,tenseParam,relayCookie,forwardSession,livePath,myEventsPath,adapt}`, `headerCopy` (title + a fixed subline, or the counted subline «N эфиров · M школ» from the nouns), `copy.eventNoun`, `routes.listing`, `routes.eventPage`, `routes.login`, `routes.accountEvents` — data only), `MyEventsHostConfig` (the `contentSet` + `routes` a «Мои события»-only host states), `eventPageHref`, and `ExpertPageHostConfig` (`routes.{expertPage,catalogue,eventPage,projectPage}`, a route of the other site as `{ sibling: path }`) with `expertPath`, `siteRoute` and `eventPagesOf`                                                                                                      |
| `./server`              | `ForwardedSession`, `forwardedSessionFrom`, `forwardedHeaders`, `hasSessionCookie`, `SESSION_COOKIE_NAME`, `fetchEventRegistrationState`, `registerForEventAction` — the canonical BFF hop (session + `x-forwarded-for` relay, #2054; `@ds/auth-flow/server` re-exports the session half so auth consumers read one address) and the registration reads; the public reads (`fetchEventListing*`, `fetchMonthBroadcasts`, `fetchMonthlyCounts`, `fetchPublicEventPage`, `fetchUpcomingBroadcasts`, `fetchParticipationCta` — the last two at an optional `pagePath`, the `@ds/event-page` host value, default `/v1/public/events`) the «Мои события» read (`fetchMyEvents`); and `requestOrigin`, the address of the site that answers the request, for metadata |

## Hosts

| Host          | Event page                           | Projection                                                                                                                                                                 |
| ------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/portal` | `/webinars/[slug]` (Academy)         | `ReturnHost` = academy intent + room return, default landing `/webinars`; card control; `/webinars` mounts `EventsListingPage` with `lib/events-storefront.host-config.ts` |
| `apps/doctor` | `/events/[slug]` (doctor storefront) | `ReturnHost` = doctor intent, default landing `/events`; card control; `/events` mounts `EventsListingPage` with `lib/events-storefront.host-config.ts`                    |

Both hosts list the package in `transpilePackages` (`next.config.ts`) and depend
on it as `workspace:*`.

The page compositions (`EventsListingPage`, `MyEventsRoute`) render no
`<main>` landmark: the route group's shell on each host owns the page's one
`<main>` (#2664) — the doctor `(storefront)` layout, the Academy root layout.

### Wiring the completion-on-return rule

A host declares its `ReturnHost` once and hands `completeReturnTarget` the target
it has ALREADY resolved and consumed — the parking store is per-host (014 EARS-6),
so the package never reads a cookie or a URL of its own. The doctor storefront
(`apps/doctor/lib/return-completion.ts`):

```ts
import { parseDoctorEventReturnTarget } from "@ds/schemas";
import type { ReturnHost } from "@ds/events-storefront";

export function doctorReturnHost(defaultLanding: string): ReturnHost {
  return {
    // This host mounts a room but routes every EARS-6 refusal to its own event
    // page rather than through auth, so no room url ever rides a `returnTo` here.
    parseRoomReturn: () => null,
    parseIntent: parseDoctorEventReturnTarget,
    defaultLanding,
  };
}
```

and its sign-in door awaits the answer before navigating
(`apps/doctor/components/login-screen.tsx`):

```ts
const target = await completeReturnTarget(
  returnTarget ?? null,
  doctorReturnHost(landing),
);
router.push(target);
router.refresh();
```

A door that does not navigate — the post-confirmation success card in
`apps/doctor/components/registration-screen.tsx` — awaits the same call and
DISCARDS the landing: what it needs is the command the rule fires, and the card
owns where the doctor goes next.

## Tests

`pnpm --filter @ds/events-storefront test` — vitest, jsdom, co-located
`src/**/*.test.ts{,x}`. Test titles open with `005 EARS-N:` (or the clause's own
feature number) per ADR-0006 §4 and the `ears-naming` guard.
