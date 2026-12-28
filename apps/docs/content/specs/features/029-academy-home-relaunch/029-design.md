---
title: "029 — Academy home relaunch (Design)"
description: "Design of feature 029: how the Academy home composes the mounted owner blocks (030 projects block, 019 EventsFeed, 048 FeedRail), the count lines over three public reads with per-segment failure isolation, the new public expert count read, the experts block «Кто стоит за Doctor.School» over the new public experts list read (delta 2026-12-03), the retirement of the 013 fixture sections, the reuse table against the capability-ownership registry, and the one delivery slice, shipped with 034 slice 1, and its work packages with their technical blockers."
slug: 029-academy-home-relaunch-design
status: Draft
lang: en
---

# 029 — Academy home relaunch (Design)

Requirements: [`029-requirements-en.md`](./029-requirements-en.md) · PRD: [`029-product.md`](./029-product.md) · Canvas: `design-source/academy-home.dc.html` (switch defaults; rail `scope` = «срез 1»).

## 1. Composition

`apps/portal/app/page.tsx` keeps mounting `AcademyHomeView` (`apps/portal/app/academy-home-view.tsx`, host-only surface row of the registry). The view becomes a server composition of owner blocks plus the host-only hero, «Кто мы» and persona entries:

```mermaid
flowchart TD
  P["/ (apps/portal page.tsx)"] --> V[AcademyHomeView]
  V --> H["Hero — host-only: «Экспертам» / «Партнёрам» + count lines (EARS-2/3/5)"]
  V --> W["«Кто мы» — host-only copy (EARS-6)"]
  V --> EX["«Кто стоит за Doctor.School» — experts block (EARS-12…15): grid of @ds/design-system ExpertCard + invite cell"]
  V --> PR["«Что мы делаем» — 030 EARS-12 home block (shared project card)"]
  V --> EV["«Ближайшие эфиры» — @ds/events-storefront/feed EventsFeed, limit 3 (EARS-7)"]
  V --> MF["«Новости, блог и видео» — materials-feed-section.tsx → FeedRail (048 EARS-14)"]
  V --> PE["Persona entries — host-only (EARS-8, EARS-9)"]
  H --> C1["GET /v1/public/projects (030 EARS-8) → count stage=running"]
  H --> C2["GET /v1/public/experts/count (EARS-4, new)"]
  H --> C3["GET /v1/public/organisations/count (032 EARS-12)"]
  PR --> P1["GET /v1/public/projects?onHome=true (030 EARS-12, EARS-22)"]
  EX --> L1["GET /v1/public/experts?limit=7 (EARS-16, new)"]
```

The canvas hero actions point at in-page anchors (`#apply`, `#invest`); 033 EARS-2 already fixes that every «Экспертам → Подать заявку» entry leads to `/apply`, so the hero actions link to the pages directly (EARS-2, EARS-8); `#invest` maps to `/investors`, the 034 page route (`apps/portal/app/investors/page.tsx`, PR #4232). The canvas text «Все события и эфиры →» and its empty-state wording are not carried: the shared block's own link and states are the copy (registry, «Existing block before a new one», #3616).

## 2. Count lines

```mermaid
sequenceDiagram
  participant V as AcademyHomeView (server)
  participant API as apps/api
  par
    V->>API: GET /v1/public/projects
    V->>API: GET /v1/public/experts/count
    V->>API: GET /v1/public/organisations/count
  end
  API-->>V: items[] / {count} / {count} (each may fail)
  V->>V: segments = [running>0 ? plural(running,"проект")+" в производстве", experts>0 ? plural(experts,"эксперт")]
  V->>V: drop failed / zero segments; no line if none
```

- The three reads run in parallel with the page's other reads; each is settled on its own (`Promise.allSettled`-shaped), so a rejected read drops only its segment (EARS-3, EARS-5) and never fails the page.
- The hero's projects read is the full catalog `GET /v1/public/projects` (030 EARS-8); the running count is the number of its items with `stage === "running"` (EARS-3). The 030 home block makes its own read of the home selection `GET /v1/public/projects?onHome=true` (030 EARS-12, EARS-22), so a project an administrator keeps off the home still counts in the hero. Both reads go through the one existing portal helper; no new projects endpoint. **[Amended 2026-12-24 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824))]** — the read answers a part of the catalog, so the hero reads it with `limit=1` and takes the `count` of the option `running` of `facets.stage`; the home block reads `?onHome=true&limit=3` (029 «Amendment — 2026-12-24»).
- Plural forms come from one Russian plural helper (one/few/many by the last two digits); the helper is a host-local pure function unless the design system already exports one — the implementer checks `@ds/design-system` first.
- Caching: the reads follow the home's current fetch policy (no `revalidate` beyond what 048 / 030 use), so a publish shows on the next request (US-9).

## 3. Expert count read (EARS-4)

- `GET /v1/public/experts/count` → `{ count: number }`, contract `PublicExpertCount` in `packages/schemas/src/taxonomy/` next to `PublicOrganisationCount`; controller beside the existing `public/experts` controller in `apps/api/src/taxonomy/project-experts.public.controller.ts` (or its own file, per the module's layout); a `count(*) where status = 'published'` over the 012 `experts` table. Public, unauthenticated, like 032 EARS-12.
- No migration: `experts.status` exists (`packages/db/src/schema/taxonomy.ts`).
- The route is registered before `:idOrSlug` routes so `count` is never read as a slug (the 032 controller precedent).

## 3a. Experts list read and experts block (EARS-12…EARS-16, delta 2026-12-03)

Owner Stage A 2026-12-03 («Вот так, го», [#1799](https://github.com/doctor-school/ds-platform/issues/1799#issuecomment-7367816067)) on the ES95 canvas artboard `academy-home` v`1796272254-82df` (`expertsCopy` = «кто стоит за», `expertsAt` = «после «Кто мы»», `expertsLayout` = «сетка»). Vendoring the artboard into `design-source/` is a separate PR; the card's look is the already vendored `design-source/unit-expert-card.dc.html`.

**Contract** — `packages/schemas/src/taxonomy/` (next to `PublicExpertCountSchema` in `taxonomy.schema.ts`):

```ts
export const PublicExpertListItemSchema = PublicExpertSummarySchema.extend({
  initials: z.string(), // 012 expertInitials(name), computed server-side
  firstProject: z
    .object({ slug: SlugSchema, title: z.string() })
    .strict()
    .nullable(),
}).strict();
export const PUBLIC_EXPERT_LIST = createPublicListContract({
  item: PublicExpertListItemSchema,
  facets: { project: SlugSchema },
  first: 24,
}); // 050 «Read contract», delta 2026-12-16
export const PublicExpertListSchema = PUBLIC_EXPERT_LIST.answerSchema;
export type PublicExpertList = z.infer<typeof PublicExpertListSchema>;
```

The item is the existing 012 §5.2 `PublicExpertSummary` (id, slug, name, `professionalRole`, `credentials`, `affiliation`, `photoUrl`) made strict, so no admin field (`photoFileId`, `userId`, `bio`, `status`, `version`, timestamps) can be spread in. The query and the envelope are those of the list contract of 050 (`packages/schemas/src/listing/`): `q`, `project`, `limit` (default 24, at most 1000) and `{ data, total, listTotal, facets }`; the home asks for `limit=7` and reads `data`.

**Read** — `GET /v1/public/experts`, `@Public()`, `@Authz({ access: "public", check: "none", audit: "none" })`, `Cache-Control: public, max-age=30` like the sibling public taxonomy routes; a `list` handler on the existing `ExpertsPublicController` (`apps/api/src/taxonomy/experts.public.controller.ts`, the `count` route's controller), declared so that `count` and `:idOrSlug/projects` keep resolving. Service: `ExpertsService.publicList(query)` →

- rows: `experts where status = 'published' order by first_published_at asc, slug asc`, under the search and the picked projects, the first `limit` — `listTotal` counts them without the search and the projects, by the same predicate as EARS-4's `countPublished`, so the list and the count always agree; an editorially removed expert (012 §2.4) is `retired` by the `experts_content_removed_shape` check and never appears;
- `firstProject`: one batched query over the 012 project–expert links of the page's experts, with exactly the filters and order `ProjectExpertsRepository.listProjectsForExpert` uses for `GET /v1/public/experts/:idOrSlug/projects` (active, non-deleted link; `projectPubliclyVisible`; `order by title, id`), taking the first per expert (`distinct on (expert_id)`), under the facet `project` the first of the picked ones; without the facet the two reads therefore always agree, and there is no N+1;
- `photoUrl` signed by `FilesService` for the file `photoFileId` links to, as in `toDetail`, all items of the page in one query; `initials` from `expertInitials`.

No migration: every column exists (`packages/db/src/schema/taxonomy.ts` `experts`, 012 project–expert links). No new column, no stored counter.

**Experts block** — composed inside the allow-listed `apps/portal/app/academy-home-view.tsx` (host-only row, design §5): a server read `GET /v1/public/experts?limit=7` settled on its own like the count reads (§2) — rejected → the block is not rendered (EARS-15); `data: []` → the dashed empty panel; otherwise the grid. The grid is CSS-only responsive: all ≤7 cards are rendered once, and per-breakpoint visibility of the trailing cards implements EARS-13 (desktop 4 cols: 3 or 7; medium 3 cols: 2 or 5; phone 2 cols: an even count ≤4, a single expert as one card, and the invite always at `col-span-full` under the cards; the same-row fallback for 1–2 experts applies to desktop and medium only), so no client JS and no layout shift. The count rule is one pure host function (`shownExperts(available, columns)`) tested by V-10; if it is extracted to its own file it takes a host-allowlist row in the same PR. Skeleton cells: the block's `loading` state in the server-streamed Suspense boundary.

**Expert card** — a new shared unit `ExpertCard` in `@ds/design-system` (blocks), built from `design-source/unit-expert-card.dc.html`: 3:4 photo or initials, name, optional role (a sentence line, no uppercase eyebrow), credentials and affiliation lines, optional participation line «Проект «<title>»» (EARS-14). With `href` the whole card is one link named by the person and that line is underlined in the accent colour, as on the canvas; without it the card and the line are plain. The home passes `/experts/{slug}` (031 EARS-15). The 031 catalog and the project team mount the same unit (capability-ownership registry, row «Expert card and public experts list»).

## 4. Retirement of the 013 sections (EARS-1)

| Today (`academy-home-view.tsx`)                                              | 029                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AcademyHero`                                                                | replaced by the split hero (EARS-2, EARS-3, EARS-5)                                                                                                                                                                                                                       |
| `WhatSection`, `WhySection`, `PartnerValueSection`, `FormatsSection`         | removed                                                                                                                                                                                                                                                                   |
| `ExpertsSection` (fixture `EXPERTS`)                                         | removed                                                                                                                                                                                                                                                                   |
| `EventsSection` (fixture `WebinarCard`s)                                     | replaced by `EventsFeed` (EARS-7)                                                                                                                                                                                                                                         |
| `ProjectsSection` (fixtures)                                                 | replaced by the 030 EARS-12 block (#3506 lands it)                                                                                                                                                                                                                        |
| `MaterialsFeedSection`                                                       | kept (048 EARS-14)                                                                                                                                                                                                                                                        |
| `LeadDemoSection` + `lead-demo-fields.tsx` + `academy-partnership-action.ts` | removed; the partner entries lead to `/investors` (EARS-8), and the stored records are in the queue by 033 EARS-18 / EARS-19                                                                                                                                              |
| `fixtures.ts`                                                                | deleted; its host-allowlist row removed in the same PR                                                                                                                                                                                                                    |
| `AcademyHomeFooter`                                                          | removed; `/` closes with the shared storefront footer (`StorefrontFooter`, 008 EARS-14) like every Academy page — the root layout's `@footer` slot and the `/` stand-down in `academyShellConfig` and the shell's `footer.hiddenOnPaths` field that carried it go with it |

## 5. Reuse (ADR-0013 §A1, capability-ownership registry)

| Home part                      | Owner (registry row)                                                                                                  | 029 adds                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| «Что мы делаем»                | Project card (030) + 030 EARS-12 home block — `packages/design-system`                                                | placement only                                                                            |
| «Ближайшие эфиры»              | Events feed block — `packages/events-storefront` `./feed` `EventsFeed` (#1485)                                        | `limit: 3`, Academy host config, heading                                                  |
| «Новости, блог и видео»        | Materials feed — `packages/design-system` `FeedRail`, host binding `materials-feed-section.tsx` (048)                 | nothing                                                                                   |
| Partner count                  | Organisation registry — `apps/api/src/taxonomy` (032 EARS-12)                                                         | the line                                                                                  |
| Expert count                   | 012 expert registry — `apps/api/src/taxonomy`                                                                         | `GET /v1/public/experts/count` (EARS-4)                                                   |
| «Кто стоит за Doctor.School»   | Expert card and public experts list (registry row, new) — `@ds/design-system` `ExpertCard` + `GET /v1/public/experts` | the read (EARS-16), the card unit, the block's copy / grid / invite / states (EARS-12…15) |
| Expert entries                 | Application queue / `@ds/applications` (033) — route `/apply`                                                         | links                                                                                     |
| Partner entries                | 034 investor page `/investors` (034 slice 1, #4238)                                                                   | links                                                                                     |
| Hero, «Кто мы», persona blocks | host-only surface (`academy-home-view.tsx` row)                                                                       | the copy and layout from `@ds/design-system` primitives (Button, Container, Link)         |

No new shared package and no new host file beyond what these rows hold; if the count-line formatting is extracted to its own module it takes a host-allowlist row in the same PR.

## 6. UI composition and states

From the canvas at its defaults (goal А — «Миссия | Эволюционная цель» row inside «Кто мы»; the wide goal plaque of variants Б/В is not used). States per part:

- Hero count lines — data / segment dropped / line absent (EARS-3, EARS-5).
- «Кто стоит за Doctor.School» — skeleton / data (grid + invite) / empty (dashed panel + «Присоединиться») / read failed (block absent) (EARS-12…EARS-15).
- «Что мы делаем» — data / absent (030 EARS-12).
- «Ближайшие эфиры» — the block's skeleton / data / empty / error with «Повторить» (019).
- Rail — the 048 states (EARS-16).
- Persona row — «Экспертам» + «Инвесторам» side by side, stacked on a phone (EARS-8, EARS-9).

Copy deviation from the canvas: «бесплатное» / «бесплатным» removed from the goal, «Кто мы» and the mission (owner 2026-11-10). Addition to the canvas: the link «Посмотреть Doctor.School на объёмном макете →» under the text of «Кто мы» (EARS-6, owner 2026-12-28, [#5072](https://github.com/doctor-school/ds-platform/issues/5072)). The canvas switch panel («Панель развилок и состояний») is a canvas tool, not page content.

## 7. Delivery slices

The home ships as **one delivery slice, together with 034 slice 1**: owner decision 2026-11-25 in chat, answer «Б» — the home ships with the first slice of 034 («Как это работает», #4238), with no interim home state before 034 (recorded on [#1799](https://github.com/doctor-school/ds-platform/issues/1799#issuecomment-7152648887)). The slice is cut into three work packages:

| Work package                                       | EARS                                          | `blocked_by` (technical dependency → why)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expert count read (#4242)                          | EARS-4                                        | none — the 012 `experts.status` column exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Home composition (#4243)                           | EARS-1…EARS-3, EARS-5…EARS-9                  | **#4242** (the «Экспертам» line reads it); **#3506** (030 home block + shared project card — «Что мы делаем» mounts it); **#4031** (033 `/apply` page — both «Экспертам» entries lead there, a link to a missing route is a dead end); **#4238** (034 slice 1 page `/investors` — both «Как это работает» actions lead there); **#4032** (033 EARS-18 / EARS-19 — the composition removes the interim partnership form and its server action, whose stored records 033 imports into the shared queue before their file storage is retired). Satisfied: #3492 / #3494 (032 count), #3505 (030 catalog read), #3516 / #3517 (048 rail), #1485 (`EventsFeed`). |
| Home browser journeys (#4244)                      | EARS-11 (V-4…V-8)                             | **#4243** (the journeys drive the composed page).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Public experts list read (#4512, delta 2026-12-03) | EARS-16 (V-9)                                 | none — the 012 `experts` columns and the project–expert links exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Experts block (#4513, delta 2026-12-03)            | EARS-1 (amended), EARS-12…EARS-15 (V-10…V-12) | **#4512** (the block renders the list read's items and its `firstProject`). The `/apply` target is already live (033).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Order is the owner's: the home is first on the Academy track queue and its prerequisites run in parallel (owner 2026-11-25); the work packages may be built in parallel with 034 slice 1, and the home release waits for it. The PR that ships 029 at `/` also updates the 013 docs (status and pointer to 029, the replaced sections and the lead-form requirements).
