---
title: "031 — Experts: the catalogue and the expert page (Design)"
description: "How the expert page and the catalogue of the Academy are built from what exists: two new public reads and one added field, the selection of an expert's broadcasts across both audiences, the routes and the 404, the settings passed to the list module, where each block lives, metadata without the photo, and the two slices with their blockers, key journeys and register rows."
slug: 031-experts-catalog-and-page
lang: en
---

# 031 — Experts: the catalogue and the expert page (Design)

Requirements: [`031-requirements-en.md`](./031-requirements-en.md) · Builds on: [`050-design.md`](../050-list-module/050-design.md) (list module), [`012-design.md`](../012-content-taxonomy/012-design.md) §5.2 (public reads), [`030-design.md`](../030-projects-catalog-and-page/030-design.md) (public project, outputs), ADR-0013 §A1.

## Lead decisions (2026-12-15)

| #   | Decision                                                                                                                                                                                                                         | Reason                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The expert page ships first and draws no link to the catalogue; the catalogue slice adds the breadcrumb, «Все эксперты», «Все N экспертов», the menu and footer items                                                            | a link never leads to a page that is not there, and the page is useful without the catalogue                                                                                                                                                                        |
| D2  | A new read for an expert's broadcasts in three groups, not two calls of the events list                                                                                                                                          | the events list has the storefront's audience built into its condition; three groups from one read agree with each other                                                                                                                                            |
| D3  | Running broadcasts are chosen by state, not by the rule «started less than 6 hours ago»                                                                                                                                          | that rule drops a long broadcast, such as a congress, while it is still on air                                                                                                                                                                                      |
| D4  | The item of `GET /v1/public/experts/{slug}/projects` gains `outputs`                                                                                                                                                             | the canvas draws the outputs line, and one request per project would be the N+1 that 012 forbids                                                                                                                                                                    |
| D5  | The photo is in neither Open Graph nor the structured data                                                                                                                                                                       | the photo address is signed when it is read and expires, while networks and search engines keep the address they saw; a stable public photo address is a separate decision                                                                                          |
| D6  | The numbers in the header of the catalogue and in «Все N экспертов» are `listTotal` of the list read (050 EARS-19)                                                                                                               | `total` counts the matches, while these name the whole community; one answer keeps the header, the cards and the empty state consistent, with no second call                                                                                                        |
| D7  | Past broadcasts are paged by the module's part, with its note beside the button                                                                                                                                                  | one paging on both sites (050 EARS-21); therefore this slice too waits for #4821                                                                                                                                                                                    |
| D8  | Public pages wait for retiring and restoring in the admin                                                                                                                                                                        | every merge ships by itself, and a page about a person must not be public while the operator cannot take it down                                                                                                                                                    |
| D9  | Three texts differ from the canvas or the shared card: no recording line without a recording; «роль в каждом своя» only with several projects; the closing block names projects only once there are public projects with experts | recorded on #1801, 2026-12-15: a page neither promises nor states an absence, and does not speak of projects nobody can open                                                                                                                                        |
| D10 | `live` and `upcoming` have no paging, only a technical cap of 100 each on the server                                                                                                                                             | one person takes part in a few announced broadcasts at a time (nobody had one on 2026-12-15, and the most past ones is five), and cutting them would hide what can still be attended; the cap only bounds an anonymous read, and reaching it is logged as a warning |

## Public reads

| Read                                              | State                                       | Answer                                                                                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/public/experts/{slug}`                   | new, S1                                     | `PublicExpert` of 012 as it is                                                                                                                                                                |
| `GET /v1/public/experts/{slug}/broadcasts?limit=` | new, S1                                     | `{ live: Upcoming[], upcoming: Upcoming[], past: { data: Past[], total } }`; `limit` is the visible extent of `past`, 1–1000 (050 EARS-19), default 5; `live` and `upcoming` come whole (D10) |
| `GET /v1/public/experts/{slug}/projects`          | exists                                      | the item gains `outputs: string[]` (S1)                                                                                                                                                       |
| `GET /v1/public/experts`                          | exists, moved to the list contract by #4821 | `{ data, total, listTotal, facets }` of 050; its facet is `project`; `listTotal` gives the number in the header and in «Все N экспертов», and `listTotal = 0` the empty state                 |

- All are anonymous and follow the pattern of `experts.public.controller.ts`: `@Public()`, `@Authz({ access: "public" })`, the same cache header. Contracts are Zod in `packages/schemas/src/taxonomy/`.
- **One eligibility check** stands in front of the three `{slug}` reads: published, not retired, not removed. Everything else is the same `404 RESOURCE_NOT_FOUND`, so no read tells a draft from a slug that never existed.
- **`/broadcasts`, not `/events`.** 012-design §5.2 reserves `/experts/:key/events` for the cursor-paged relationship read, not built and tracked in #1880. 031 neither builds nor needs it.
- **Projects** come a cursor page at a time. The page follows the cursor to the end: the section has no «Показать ещё», so a cut would hide projects silently.

### Which broadcasts

The items are the listing cards the Academy feed already serves, each with `audience: "doctors" | "experts"` added:

- `Upcoming` = `UpcomingBroadcastCard` + `audience`;
- `Past` = `PastBroadcastCard` (the same fields and `recording`) + `audience`.

The Academy adapter in `packages/events-storefront/src/adapters.ts` maps them onto `EventsFeedCard`, the input of the shared card; its per-card mapping is taken out of `adaptPublicEventListing` and used by both reads. The strict `PublicEventSummary` of 012 is not used and not widened: it has no format, speakers or recording, and other reads answer with it. `signUpCount` is `null` while the operator hides the number (019 EARS-19): it is neither counted nor sent. The programme role is not in the item: the page does not say who spoke and who moderated.

| Group      | Condition                                                                                                  | Order             |
| ---------- | ---------------------------------------------------------------------------------------------------------- | ----------------- |
| `live`     | the state is live, whatever the start time                                                                 | start, ascending  |
| `upcoming` | published and still to come (`still-to-come.ts`), or cancelled from published with the start in the future | start, ascending  |
| `past`     | ended or in the archive (`PAST_BROADCAST_STATES`)                                                          | start, descending |

A broadcast still `published` more than 6 hours after its start is in no group: `still-to-come.ts` drops it, and `past` needs an ended state. The lists of both sites behave the same way.

Equal start times are ordered by id. The groups do not overlap, because `upcoming` leaves the live state out. The person is joined through the active event–expert links of any programme role, with distinct events: a person has one link and one role per broadcast, so a broadcast with other people on its programme still gives one item. The audience condition of `listingWhere` is not touched: the new query does not call it, and the test of V-2 proves that the lists of both sites still hold one audience.

### Query plan

The bounded plan 012 LD-9 asks for. The number of queries does not depend on the number of broadcasts:

1. the expert by slug with the eligibility check;
2. four queries over the expert's event links: `live` and `upcoming` (each `LIMIT 100`), `past` (`LIMIT limit`), and the count of `past`;
3. one batch for all the cards of the three groups together: speakers, kinds and sign-up counts, as `toUpcomingCards` of `events.service.ts` does today, leaving out the events whose count is hidden;
4. one batch of recordings for the past ones (`resolveRecordingProjections`).

Steps 3 and 4 reuse the methods of the events service, so a card is the same here and in the feed. An API test counts the queries for 1 and for 12 broadcasts and expects the same number.

## Pages

```mermaid
flowchart LR
  H["Academy home<br/>card"] --> E["/experts/{slug}"]
  V["Academy event page<br/>speaker name"] --> E
  M["menu, footer (S2)"] --> C["/experts (S2)"]
  N["home: «Все N экспертов» (S2)"] --> C
  C --> E
  E -.->|"breadcrumb, «Все эксперты» (S2)"| C
  E --> A["Academy event page"]
  E --> D["doctor.school event page"]
  E --> P["/projects/{slug}"]
  C --> J["/apply"]
```

- **Route and 404.** `apps/portal/app/experts/[slug]/page.tsx` follows `projects/[slug]/page.tsx`: rendered per request, the expert is read first, `notFound()` on `404`. No `loading.tsx` may stand above it: one in `experts/` would wrap `[slug]` too and send status `200` before the read answers. So the catalogue's page and its skeleton live in the route group `experts/(catalog)/`, as in `projects/(catalog)/`. A failed read of the expert is the site's error page, not a `404`.
- **Sections.** Broadcasts and projects are read independently; each has its own skeleton, failure text and retry. A retry reads that section only.
- **Closing block** (S2). It reads `facets.project` of `GET /v1/public/experts?limit=1`: an option there means that a public project has a published expert, so the text names projects. When that read fails, the shorter text stands.
- **Links to events.** The path comes from the event route of the item's audience. The doctor.school origin is `readSiblingOrigin` of `@ds/storefront-shell`, read at request time. The link opens in the same tab, as other links between the sites.
- **Speaker names.** The mechanism exists: `AroundEventRoutes.expertPath` in `around-event.resolver.ts`. The Academy route table returns `/experts/{slug}`, the doctor one keeps `null`. Speakers are already only public experts (012 EARS-8).
- **Menu and footer** take one added entry of `portalTopNav` in `apps/portal/lib/navigation-model.ts`.
- **doctor.school** gets no route: its catch-all answers `404`.

## Where the blocks live

| Block                                       | Owner                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page header of the expert, projects section | `packages/design-system/src/blocks/` — registry row «Expert page blocks (031)», built from `design-source/academy-expert.dc.html`                                                                                                                                                                                                                                          |
| Broadcast groups                            | the shared event list and card. `buildFeedItems` of `@ds/events-storefront` takes one event route and always writes a recording line today; it gains a route per item, the three groups of this page in place of the day and month labels, and an option that leaves the line out when there is nothing to play. The two sites' feeds keep their present settings and look |
| Expert card                                 | `ExpertCard` in `packages/design-system/src/blocks/expert-card.tsx`, brought together in #4815. 031 adds `href`: the whole card is one link named by the person                                                                                                                                                                                                            |
| Equal role and credentials                  | one helper beside the card, used by the card and by the header; compared after trimming                                                                                                                                                                                                                                                                                    |
| Search, facet, chips, count, paging, states | `@ds/listing` (050)                                                                                                                                                                                                                                                                                                                                                        |
| Invitation and the empty list               | the cell and the panel of the home block, with the catalogue's copy                                                                                                                                                                                                                                                                                                        |

## The catalogue's settings

| Setting          | Value                                                                              |
| ---------------- | ---------------------------------------------------------------------------------- |
| `path`, `layout` | `/experts`, `top`                                                                  |
| `search`         | «Имя», «Поиск по имени»; surname, first name, patronymic                           |
| `facets`         | `project`, kind `pick`: «Проект», «Все проекты», «Добавить проект», «Найти проект» |
| `size`           | 24 first, 24 more                                                                  |
| `renderItem`     | the expert card, four, three or two in a row                                       |
| Order            | 029 EARS-16: first publication, then slug                                          |

**The project on the card** (EARS-13). The item carries `firstProject`. When `project` is in the query, the read answers in that field the first of the expert's projects that is among the picked ones, in the same order. So the card has one rule, and the choice is made where the links are known. The read and this rule are delivered by #4821.

## Metadata

| Field           | Expert page                                                                       | Catalogue                |
| --------------- | --------------------------------------------------------------------------------- | ------------------------ |
| Title           | the name                                                                          | «Эксперты»               |
| Description     | role, else credentials, then affiliation; with none of them the field is left out | the lead of the page     |
| Canonical       | `/experts/{slug}`, without `count`                                                | `/experts` (050 EARS-11) |
| Open Graph      | type `profile`, title, description, address                                       | type `website`, the same |
| Structured data | `Person`: `name`, `url`, and when filled `jobTitle`, `affiliation`, `description` | none                     |

The Academy has no sitemap today, so there is nothing to add to. When one appears, it takes the published experts from the same list read. Text inside the structured data is serialised with `<` escaped: the biography is typed by a person.

## Slices

|                                          | S1 — the expert page                                                                                                                                                                           | S2 — the catalogue                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| EARS                                     | 1–8, 16; 10, 18–20 for the page; the cards of 15                                                                                                                                               | 9, 11–14, 17; 10, 18–20 for the catalogue; «Все N экспертов» of 15                      |
| API                                      | `/experts/{slug}`, `/broadcasts`, `outputs`                                                                                                                                                    | none: the list read, its facet and the picked project in `firstProject` come with #4821 |
| UI                                       | the route, header, sections, metadata; links from the home cards and speaker names                                                                                                             | the route, settings, invitation; every link to the catalogue                            |
| Blocked by                               | #1295, #1296 (expert part), #1977: the operator can take a page down; #4821: the paging part; #4815: one expert card with equal role and credentials shown once, which this slice makes a link | S1: the cards need a page to open; #4821: the module and the read                       |
| Key journey (`@journey`)                 | «A visitor goes from a speaker's name to another recording of the same person»                                                                                                                 | «A visitor finds an expert by project and name»                                         |
| Register row (tech spec 2026-09-08 §6.7) | A8 — open an expert from the home or an event page and reach a past broadcast of theirs on its site                                                                                            | A9 — find an expert in the catalogue and open their page                                |

The register rows enter §6.7 in the pull request of their slice, with the test that drives them. Row numbers are the next free ones on 2026-12-15.

Golden seed: experts with a name only, with equal role and credentials, with broadcasts on both sites, with 12 past ones, with a past one without a recording, with one project and with several, with one live, one upcoming and one cancelled; 62 published experts and 200 projects for the catalogue.

## Risks

- **The home link differs by screen.** The block shows up to 7, 5 or 4 people by width, so with 6 experts a phone has «Все N экспертов» and a desktop does not. This is intended: the link is there when somebody is not shown.
- **Crossing to doctor.school** leaves the Academy's session behind. The visitor signs in there as today; 031 changes nothing in it.
