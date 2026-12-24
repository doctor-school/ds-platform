---
title: "030 — Projects: the container, its admin, the «Все проекты» catalog and the project page (Design, slice 1)"
description: "Where the project container lives, what exists today and what slice 1 replaces, the stage and declared-results model with the operator-maintained output-kind list, the per-project organisation role over the 032 registry, the display order, the public catalog / scale / project / results reads, the absorbing migration of the feature-012 records, the lifecycles, the endpoints, the capability owner of the shared project card, the canvas and approved-non-canvas UI composition, the dependencies, the delivery slices and the lead decisions."
slug: 030-projects-catalog-and-page
lang: en
---

# 030 — Projects: the container, its admin, the «Все проекты» catalog and the project page (Design, slice 1)

Requirements: [`030-requirements-en.md`](./030-requirements-en.md) · PRD: [`030-product.md`](./030-product.md) · Domain: ADR-0016 §4 / design §2.5–§2.6 (project, outputs), §8 (storefront ownership), §9 (absorb, never rewrite) · Absorbed vertical: [`012-design.md`](../012-content-taxonomy/012-design.md) (projects, lifecycle, impact preview, media) · Registry: [`032-design.md`](../032-investors-leaderboard/032-design.md) · Access: [`047-design.md`](../047-staff-access/047-design.md).

## Current behaviour → replacement delta

There is **no running counterpart** of the catalog or the project page: PRD [015](../015-projects-catalog/015-product.md) was never built, and no storefront route lists or shows projects. What exists today is the 012 project vertical, admin-only plus relationship reads:

| Exists today                                                                                                                                                                                                                                                           | Slice 1                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/db/src/schema/taxonomy.ts` `projects` with the closed `project_kind` enum (`school` / `media` / `program`), `default_audience`, the retained-row lifecycle                                                                                                   | `kind` becomes the nullable read-only `legacy_kind`; new `stage`, `stage_note`, `display_position`; new `project_results`, `project_output_kinds` (EARS-1…3, 5, 17) |
| `project_experts` (role `curator` / `member`; the published-project curator invariant of 012 EARS-5)                                                                                                                                                                   | unchanged; the curator's display name and the expert count are read for the hero (EARS-13)                                                                          |
| `project_partners` (`is_primary`, ≤ 1 active primary) — renamed `project_organisations` by 032 slice 1 (#3492)                                                                                                                                                         | gains `role_id` and `note`; `is_primary` is the «Инвестор проекта» mark (EARS-4)                                                                                    |
| `event_projects` (project ↔ event output)                                                                                                                                                                                                                              | unchanged; the scale line and the since-year read it (EARS-9, EARS-13)                                                                                              |
| `apps/api/src/taxonomy/projects.admin.controller.ts` — list, create, detail, patch, publish, and retire / restore through the 012 lifecycle-impact preview (012 EARS-13 / EARS-14, #4656)                                                                              | form fields change; new results, order, output-kind endpoints; retire / restore follow the 012 protocol (see Dependencies)                                          |
| Public reads `GET /v1/public/projects/{key}/events·experts·partners` and the reverse traversals embedding `PublicProjectSummary { kind, … }` — **no storefront consumer** (no import in `apps/portal`, `apps/doctor` or `packages/*` outside `schemas` / `api-client`) | `PublicProjectSummary` drops `kind`, gains `stage`; new `GET /v1/public/projects`, `/scale`, `/{key}`, `/{key}/results` (EARS-8, 9, 13)                             |
| `apps/admin/app/projects/` (list, `create`, `[id]` with tabs incl. `ProjectPartnersPanel`, `PublishAction`); `apps/admin/components/project-form.tsx` with the kind select                                                                                             | kind select removed; stage + stage note; «Результаты» tab; panel reshaped to «Организации»; new «Порядок показа» and «Виды результатов» (EARS-1…5)                  |
| `apps/portal/app/academy-home-view.tsx` `ProjectsSection` renders the first three items of the full catalog read `GET /v1/public/projects`, shared with the 029 hero's count                                                                                           | the section renders the first three items of the home selection `?onHome=true` with the shared card, «Все проекты →» → `/projects` (EARS-12, EARS-22)               |
| `apps/portal/lib/navigation-model.ts` — one storefront item «Эфиры»                                                                                                                                                                                                    | adds «Проекты» → `/projects` (EARS-10)                                                                                                                              |

## Placement

- **Schema** `packages/db/src/schema/taxonomy.ts` — `projects` extended; new `project_output_kinds`, `project_results`; `project_organisations` (from 032) extended. One absorbing forward migration in `apps/api/drizzle/` (EARS-17); the project-page package adds its own forward migration for the nullable `projects.sought_expert` (EARS-21), so the column ships with its reader and writer. The home-mark package adds its own forward migration for `projects.show_on_home` (EARS-22), so the column ships with its reader and writer.
- **API** `apps/api/src/taxonomy/` — `projects.*` (fields, publish rule), new `project-results.*`, `project-order.*`, `project-output-kinds.*`, `project-partners.*` → per-project role and note, new `public-projects.{controller,service,repository}.ts` for the four public reads. The module's problem filter, idempotency service and `lifecycle-impact.service.ts` are reused.
- **Contract** `packages/schemas/src/taxonomy/` — `project.ts` (admin form, results, order), `project-output-kind.ts`, `public-project.ts` (catalog item, scale, project, results). `PublicProjectSummary` changes in place (EARS-8).
- **Admin** `apps/admin/app/projects/` (form, «Результаты» tab, «Организации» tab), `apps/admin/app/projects/order/`, `apps/admin/app/project-output-kinds/`; `ADMIN_SECTION_NAV` in `apps/admin/lib/admin-access.ts` gains «Порядок показа» (under «Проекты») and «Виды результатов» as `full`-access (`platform_admin`) entries.
- **Shared card** the `kind: "project"` variant of `FeedCard` in `packages/design-system/src/blocks/feed-card.tsx` (`projectFeedCard` maps a catalog item onto it; `FeedCardSkeleton kind="project"` is its placeholder), exported from `./blocks`, built from `design-source/unit-project-card.dc.html`.
- **Academy routes** `apps/portal/app/projects/(catalog)/page.tsx` (a route group, so the catalog's loading state does not wrap the project page and an unknown slug answers 404) and `apps/portal/app/projects/[slug]/page.tsx`, each a route-file-registry row `— host-only surface (Academy projects; ADR-0016 §8 — no doctor projection)`, `permanent`. The page sections (hero, results, organisations, «Войти в проект») are `@ds/design-system` blocks `project-hero.tsx`, `project-results.tsx`, `project-organisations.tsx`, `project-entry.tsx`; the routes only fetch through `@ds/api-client` and compose.
- **Storefront ownership** (ADR-0016 §8): `projects`, `project_results`, `project_output_kinds`, `project_organisations` are `academy`; the admin is their only writer. `apps/doctor` imports none of the project contract and has no `/projects` route (EARS-19).

### Capability owner (ADR-0013 §A1)

`capability-ownership.md` has no project row today. The project card is shared by two Academy surfaces — the catalog and the home block — and must not fork (PRD US-6), so the registry row «Project card (030)» names it: owner **`@ds/design-system` `FeedCard` (`kind: "project"`) + `apps/api/src/taxonomy/public-projects*`**, Academy consumer `apps/portal` (`/projects`, home block), doctor column «none (ADR-0016 §8)». No cross-host projection exists, so no boundary line is written. No stub package is graduated.

## Data model

```mermaid
erDiagram
  PROJECTS ||--o{ PROJECT_RESULTS : declares
  PROJECT_OUTPUT_KINDS ||--o{ PROJECT_RESULTS : kind_of
  PROJECTS ||--o{ PROJECT_ORGANISATIONS : involves
  ORGANISATIONS ||--o{ PROJECT_ORGANISATIONS : takes_part
  ORGANISATION_ROLES ||--o{ PROJECT_ORGANISATIONS : as_role
  PROJECTS ||--o{ PROJECT_EXPERTS : curated_by
  PROJECTS ||--o{ EVENT_PROJECTS : outputs
  PROJECTS {
    uuid id PK "kept"
    text slug UK "kept"
    text title "1-160"
    text description "publish-required"
    uuid cover_file_id FK "nullable"
    enum stage "new: running|soon|completed"
    text stage_note "new: 1-80 iff soon"
    int display_position "new, dense"
    text sought_expert "new, nullable, 1-120"
    bool show_on_home "new, not null, default true"
    enum legacy_kind "renamed from kind, nullable, read-only"
    enum status "draft|published|retired"
    timestamptz first_published_at
    int version
  }
  PROJECT_RESULTS {
    uuid id PK
    uuid project_id FK
    uuid output_kind_id FK
    int position
    text title "1-120"
    text description "0-300"
    text storefront_url "nullable, https on doctor origin"
  }
  PROJECT_OUTPUT_KINDS {
    uuid id PK
    text slug UK "system-generated"
    text title "1-60, unique among active, ci"
    enum status "active|retired"
    int version
  }
  PROJECT_ORGANISATIONS {
    uuid id PK "kept"
    uuid organisation_id FK
    uuid role_id FK "new, a role the organisation holds"
    text note "new, 0-160"
    bool is_primary "the «Инвестор проекта» mark"
    enum status "active|retired"
  }
```

- **Results are child rows replaced as a set** under the project's version (032 role-set pattern): `PUT /v1/admin/projects/{id}/results` deletes missing, inserts new, rewrites `position`, bumps `projects.version`, so the form keeps one ETag. A result has no lifecycle of its own: it is part of the project's description, not an output entity (ADR-0016 design §2.6 outputs arrive with 023 / 024 and will reference the project directly).
- **The output-kind list is a reference table**, not an enum (US-11 «adding one changes no page»): partial unique index on `lower(title)` where `status = 'active'`; retire takes the kind's row lock then checks holders among draft and published projects, so it cannot interleave with a results save that adds the kind (the save locks the project, then reads the kind as active under `FOR SHARE`).
- **Stage** is a closed enum — three values the badge vocabulary depends on; `stage_note` CHECK: `(stage = 'soon') = (stage_note IS NOT NULL)`. A new project defaults to `soon`.
- **Display order** is `display_position` on `projects` — dense over non-retired rows, assigned `max + 1` on create, compacted on retire and on restore (restored project goes last). The order's ETag is a hash of the ordered `(id, version)` pairs of the non-retired rows; `PUT /v1/admin/projects/order` takes the full ordered id list and refuses a stale ETag or a list that is not exactly the current non-retired set (`412 PRECONDITION_FAILED`). Every touched row's `version` is bumped, so a concurrent form save on one of them fails its own `If-Match`.
- **Per-project organisation role**: `role_id` NOT NULL, FK `organisation_roles`; the service refuses a role the organisation does not hold (an assignment-table check under the organisation row lock). The investor of the catalog and the page is the active `is_primary` link — the existing ≤ 1 partial unique index carries the «at most one investor» rule; its role is ordinarily «Инвестор», but the mark, not the role slug, decides attribution, so renaming or retiring the role never removes an investor (the role list is data, 032 EARS-3).
- **Sought expert** (EARS-21): `sought_expert` nullable `text`, CHECK `char_length` 1–120 — the administrator's plain «Кого ищет проект» text, trimmed by the contract, an empty value stored as `null`. It references no book: the Academy's audience is experts and partners, who may hold no doctor-storefront specialty, so the doctor-storefront specialty book is not the vocabulary here. The page renders it verbatim after «Проект ищет», so the administrator writes the object in the form the sentence needs (e.g. «эксперта по регенеративной медицине», the canvas sample). It is not part of the publish-required set.
- **Home mark** (EARS-22): `show_on_home boolean NOT NULL DEFAULT true` — the `ADD COLUMN … DEFAULT true` fills every existing row with `true` in the same statement, so no backfill step; a new project is created with it checked. It rides the project's `version` and `If-Match` like every other form field (`PATCH /v1/admin/projects/{id}` `showOnHome`), is recorded in the 010 change audit with every other project edit (EARS-18), and is not in the publish-required set. It is a display preference of the home only: it never enters the `public_project` predicate.
- **Storefront URL**: absolute `https:`; its origin must equal `DOCTOR_STOREFRONT_ORIGIN` of the API config (the same value the Academy footer's crossing link uses). Validated in the Zod contract with the origin injected server-side.

## Public projection (EARS-8, 9, 13)

One predicate, `public_project`: `status = 'published' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM project_results WHERE project_id = p.id)`. Every public read and the scale line use it, so a published 012 project without results (EARS-17) is invisible everywhere rather than shown half-filled.

- **Catalog order**: `ORDER BY (stage = 'completed'), display_position, id`.
- **Outputs**: the titles of the distinct kinds of the project's results ordered by the first result of each kind, lower-cased by the card, joined « · ».
- **Investor**: the active `is_primary` link whose organisation passes 032's display predicate; `logoUrl` resolved only with `public_logo_visible`. `investorPlaceOpen` = no active `is_primary` link at all — a name-hidden investor closes the place without being disclosed (EARS-15).
- **Scale**: `projects` = count of `public_project`; `partners` = the 032 EARS-12 query (`count(*) FROM organisations WHERE status = 'published'`, shared from the 032 public repository, never re-written); `broadcasts` / `firstBroadcastYear` = `count(DISTINCT e.id)` / `min(extract(year from e.starts_at))` over events in `published | live | ended | in_archive` joined by active `event_projects` to a `public_project`.
- **Hero counts**: results = `count(project_results)`; experts = active `project_experts` whose expert is published; since-year = `min(year of public event start)` else `year(first_published_at)`.
- **Home selection** (EARS-12, EARS-22): `GET /v1/public/projects?onHome=true` adds `AND p.show_on_home` to the `public_project` predicate and keeps the catalog `ORDER BY` and item shape; absent `onHome` is the full catalog; any other value is refused `400` by the Zod query contract. The home makes two reads: the full catalog `GET /v1/public/projects` for the 029 hero's count «N проектов в производстве» (unchanged — the mark never lowers it) and `?onHome=true` for the block, of which it takes the first three; the filter is server-side, so the block never holds the flag. No public item carries `showOnHome`; the scale line and the project reads do not read the column. **[Amended 2026-12-24 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824))]** — the read is the list `PUBLIC_PROJECT_LIST` of 050 with `onHome` beside it, and it answers the first `limit` projects, 12 without one. The home reads `limit=1` for the hero, whose number is the option `running` of `facets.stage`, and `?onHome=true&limit=3` for the block (030 «Amendment — 2026-12-24»).
- **Sought expert**: `soughtExpert`, the administrator's «Кого ищет проект» text, or `null`; only the project read carries it, not the catalog item (EARS-21).
- **Curator**: the expert's public display name as the 012 public expert projection composes it — no slug, no URL, no other field, so the page cannot link to an expert page before 031.
- `404` for draft, retired, non-public and unknown alike; the key resolves by id or slug per 012 (`/:idOrSlug`).
- The reads are anonymous, served by the Academy BFF server-side per request; `revalidate` follows the existing public taxonomy reads. No cache table.

## Absorbing migration (EARS-17)

```mermaid
sequenceDiagram
  participant M as forward migration
  participant DB as Postgres
  M->>DB: CREATE project_output_kinds; INSERT Школа, Курс, Подкаст, Событие, Конгресс, Клуб (active)
  M->>DB: CREATE TYPE project_stage; ADD stage DEFAULT 'running', stage_note NULL, display_position
  M->>DB: UPDATE display_position = row_number() OVER (ORDER BY title, id) for non-retired rows
  M->>DB: RENAME kind TO legacy_kind; DROP NOT NULL
  M->>DB: CREATE project_results (empty)
  M->>DB: ADD project_organisations.role_id, note; SET role_id = investor role for every row; SET NOT NULL
  M->>DB: audit triggers on project_results, project_output_kinds
  M->>DB: assert row counts of projects and every link table unchanged
```

- Runs after 032's absorbing migration (it needs `project_organisations` and the `investor` seed role). One transaction; the final assertion aborts on any mismatch.
- The column default `running` is dropped after the backfill; new rows get `soon` from the service (EARS-1).
- `legacy_kind` is a hint for the operator only — no public read, no form input, no write path; it is dropped by a later slice once every row has results (recorded as a `DEBT.md` line by the first implementation PR, not a seam: nothing reads it as behaviour).
- `default_audience` is untouched (012 EARS-30 prefill for events).
- The append-only 010 ledger is not touched (032 precedent).

## Endpoints

Headers (`Idempotency-Key`, `If-Match`, `Lifecycle-Impact-Token`), problem codes and the multipart media contract of today's `admin/projects` controller are kept.

| Method + path                                                   | Purpose                                        | EARS    |
| --------------------------------------------------------------- | ---------------------------------------------- | ------- |
| `POST /v1/admin/projects` · `PATCH /v1/admin/projects/{id}`     | fields, stage, stage note (no kind)            | EARS-1  |
| `POST`/`PATCH /v1/admin/projects` `soughtExpert` (nullable)     | set / clear «Кого ищет проект»                 | EARS-21 |
| `POST` / `PATCH /v1/admin/projects…` `showOnHome` (boolean)     | set / clear «Показывать на главной»            | EARS-22 |
| `GET` / `PUT /v1/admin/projects/{id}/results`                   | read / replace the ordered result set          | EARS-2  |
| `GET` / `POST /v1/admin/project-output-kinds` · `PATCH …/{id}`  | kind list (with result counts), create, rename | EARS-3  |
| `POST /v1/admin/project-output-kinds/{id}/retire` / `…/restore` | retire (refused while held) / restore          | EARS-3  |
| `POST` / `PATCH /v1/admin/project-partners…` (paths kept)       | link with `roleId`, `note`, `isPrimary`        | EARS-4  |
| `GET` / `PUT /v1/admin/projects/order`                          | ordered ids + order ETag / save the order      | EARS-5  |
| `POST /v1/admin/projects/{id}/publish`                          | publish with the 030 requirement set           | EARS-6  |
| `…/{id}/lifecycle-impact` + `…/{id}/retire` / `…/restore`       | 012 EARS-13 / EARS-14 for projects (#4656)     | EARS-7  |
| `GET /v1/public/projects`                                       | ordered catalog items                          | EARS-8  |
| `GET /v1/public/projects?onHome=true`                           | the home selection: marked public projects     | EARS-22 |
| `GET /v1/public/projects/scale`                                 | scale line                                     | EARS-9  |
| `GET /v1/public/projects/{idOrSlug}` · `…/{idOrSlug}/results`   | project page and its results block             | EARS-13 |
| `GET /v1/public/projects/{idOrSlug}` `soughtExpert`             | «Кого ищет проект» or `null`                   | EARS-21 |

`/scale` and `/order` are literal segments registered before `/:idOrSlug` (a slug can never equal them: `scale` and `order` are added to the reserved-slug list of the slugifier). Every admin route: `roles: [platform_admin]`, the MFA admin session, CSRF, `revalidate: "live"` on writes (EARS-18). The `endpoint-authz` and `route-mount` guards see the new routes as rows of their matrices.

## Lifecycles

```mermaid
stateDiagram-v2
  [*] --> draft: create (stage soon, last in order)
  draft --> published: publish [title, description, ≥1 result, note if soon, curator]
  published --> retired: retire (impact preview)
  draft --> retired: retire (impact preview)
  retired --> draft: restore (last in order)
```

```mermaid
stateDiagram-v2
  [*] --> running
  [*] --> soon
  soon --> running
  running --> completed
  soon --> completed
  completed --> running
```

- The stage is free editorial data: any value may follow any other; only the publish rule reads it (stage note while `soon`).
- Output kinds: `active → retired [held by no result of a draft or published project] → active`.

## UI composition

### Academy (canvases)

| Surface             | Canvas → state                                                                                                                                                                                                                                                                                                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project card        | `unit-project-card.dc.html` (Stage A approved) — props `stage`, `cover`, `outputs`, `stageNote`, `partnerName`; the `skeleton` placeholder                                                                                                                                                                               | The `kind: "project"` variant of `FeedCard` (the content / feed card unit). Kicker fixed «Проект»; badge «Скоро» / «Завершён», none for `running`; outputs line = the kind titles lower-cased and joined with « · », or the stage note for `soon`; «Партнёр · <название>» when an investor is projected. Without a cover: a 16/9 `--color-tint` plate with the two-letter emblem (letters of the title only, first upper-case) in `--color-primary-action`. The project's title is the link to `/projects/{slug}`, its area covering the whole card; the partner's name is a second link beside it, to `/partners/{slug}`, plain text when its `slug` is `null` (EARS-11 as amended on 2026-12-23, 032 slice S2.3; before it the whole card was one link).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Catalog `/projects` | `academy-projects.dc.html` (Stage A approved) — header «Проекты платформы» with the scale line, grid 3 / 2 / 1 columns, «Завершён» cards last, «Показать ещё», closing plate; states loading, empty, error                                                                                                               | Header: «Проекты платформы», «Школы, программы и медиа» and its lead line — no «бесплатно». Scale line from the EARS-9 read, its broadcasts part only above zero; a failed scale read drops the line. «Показать ещё» is a client-side reveal over the ONE full EARS-8 read (12 first, 12 per press; the read has no paging). Plate «Не нашли нужное направление?»: «Предложить проект» → 033 `/apply`, «Стать партнёром» → 034 `/investors`. Empty: `EmptyState` `no-records` «Проекты готовятся» in a dashed frame, no grid and no scale line, the plate kept. Error: `EmptyState` `error` «Не удалось загрузить проекты» with «Повторить» (re-runs the server read). Loading: project-card placeholders, no plate. The «Проекты» item in the Academy top nav and the footer «Разделы». **[Amended 2026-12-24 ([#4824](https://github.com/doctor-school/ds-platform/issues/4824))]** — the list is the module of 050 under the settings of `apps/portal/app/projects/projects-list.tsx`: search, «Стадия», «Результат», the count, «Показать ещё» as a wider read with the state in the URL, the no-match message and the failed read are the module's (`packages/listing`).                                           |
| Project page        | `academy-project.dc.html` (Stage A approved) — states: stage «проект идёт» / «Скоро» / «Завершён»; results normal / loading / error; investor logo / name as text / free place / hidden by its name rule; sought expert set / empty; volumes of 1 / 4 / 12 / 30 results and 0 / 1 / 6 organisations; both colour schemes | Breadcrumb «Проекты / <название>»; hero: kicker, stage badge (with the stage note for «Скоро»), curator as plain text, counts with Russian plurals. «Результаты» — intro «Школы, курсы, конгрессы и подкасты проекта. Врач видит их на витрине doctor.school.», a grid of result cards over its own read with loading / error «Не удалось загрузить результаты проекта» + «Повторить» (reloads the block alone) states, «на doctor.school ↗» only for a result with a storefront page, «в плане» for a «Скоро» project. «Организации в проекте» — the investor as logo or name-as-text (a logo that does not load leaves the name without the compliance line) with the sentence «Партнёр не участвует в отборе тем и спикеров — программа остаётся за экспертами.», the free place «Стать инвестором проекта» → `/investors`, other organisations with role and note; the block is absent when it has nothing to show. «Войти в проект» — the expert card → `/apply` and the investor card → `/investors`; the expert card reads «Проект ищет <text>.» from `soughtExpert` and has no such sentence when it is `null` (EARS-21). The investor card shows neither the contract line nor the period (late slice of 032). |
| Home block          | `academy-home.dc.html` «Что мы делаем» (Stage A approved) — kicker «Проекты», heading, «Все проекты →», three `unit-project-card`                                                                                                                                                                                        | The same `FeedCard` project variant over the home selection `?onHome=true` (EARS-22), first three items; the block is `id="projects"`, between «Кто стоит за Doctor.School» and «Ближайшие эфиры», hidden when the read fails or has no item; the rest of the home is 029.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Admin (approved-non-canvas)

| State                   | Composition                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project-form`          | full-page form: «Название», «Описание», «Обложка» (012 media slot), «Стадия» (radio: «Проект идёт» / «Скоро» / «Завершён»), «Что происходит сейчас» (shown for «Скоро»), «Кого ищет проект» (optional one-line `Input`, up to 120 characters, with a helper naming the page sentence, EARS-21); read-only «Прежний тип (012)» notice when `legacy_kind` is set. «Показывать на главной» (`Checkbox`, checked by default, EARS-22) |
| `project-results`       | «Результаты» tab: ordered repeatable rows («Вид» select of active kinds, «Название», «Описание», «Ссылка на doctor.school»), move up / down, remove, «Добавить результат»; a held retired kind marked «Вид снят»                                                                                                                                                                                                                  |
| `project-organisations` | «Организации» tab: rows (organisation, role, note, «Инвестор проекта» mark); add dialog with a registry `Combobox` and a role select limited to the organisation's roles                                                                                                                                                                                                                                                          |
| `project-order`         | «Порядок показа»: `AdminDataList` of non-retired projects (title, stage, status) with move up / down and «Сохранить порядок»; stale save → reload notice                                                                                                                                                                                                                                                                          |
| `project-list-flags`    | project list adds the stage column and the mark «Не на сайте: нет результатов» for a published project without results                                                                                                                                                                                                                                                                                                            |
| `project-lifecycle`     | «Опубликовать» (field errors linking to the tab of each missing item); «Снять с публикации» with `lifecycle-impact-dialog`; «Вернуть» → draft                                                                                                                                                                                                                                                                                     |
| `output-kinds`          | «Виды результатов»: `AdminDataList` with result counts + «Добавить вид»; a refused retire lists the holding projects                                                                                                                                                                                                                                                                                                              |

## Dependencies

- **032 slice 1 «Registry and roles» (#3492)** — `blocked_by`: `project_organisations`, `organisation_roles` and the investor seed role must exist (EARS-4, EARS-17). **032 «Public projections» (#3494)** — `blocked_by` for EARS-8 / 9 / 13 / 15 (display predicate and the count).
- **012 EARS-13 / EARS-14 for projects (#4656)** — `blocked_by` of the «Organisations, order, lifecycle» package (EARS-4, 5, 7): a project is retired and restored through the 012 signed lifecycle-impact preview (`GET /v1/admin/projects/{id}/lifecycle-impact`, `POST …/retire` / `…/restore`; the admin project page offers «Снять с публикации» / «Вернуть»), and the project↔organisation link's retire / restore require the same preview. EARS-7 of 030 states the catalog consequences; the transitions themselves are 012's protocol, delivered for projects by #4656 (Lead decisions 13, 15).
- **033 slice 1 page (#4031) and 034 slice 1 page (#4238)** — the «Подать заявку» page `/apply` and the «Инвесторам» page `/investors`. The catalog plate and «Войти в проект» lead to both, the free investor place to 034; the «Catalog and home block» package (EARS-10, 11, 12, 19; #3506) and the «Project page» package (EARS-14, 15, 16, 20, 21; #3507) are each `blocked_by` #4031 and #4238 until those pages exist, so no link ships to a missing page (PRD «no link leads to a missing page»; Lead decision 16).
- **029** consumes the shared card and the home selection read (`?onHome=true`) for its relaunched home; 030 already replaces the fixture section (EARS-12), so 029 moves the block, never re-implements it.

## Delivery slices

```mermaid
flowchart LR
  R[032 #3492 / #3494] --> A
  A[Project container<br/>EARS-1,2,3,6,17,18] --> B[Organisations, order, lifecycle<br/>EARS-4,5,7]
  A --> C[Public reads<br/>EARS-8,9,13]
  L[012 EARS-13/14 for projects #4656] --> B
  C --> D[Catalog and home block<br/>EARS-10,11,12,19]
  C --> E[Project page<br/>EARS-14,15,16,20,21]
  P[033 #4031 / 034 #4238 pages] --> D
  P --> E
  B --> J[Browser journeys<br/>V-9, V-10]
  D --> J
  E --> J
  D --> H[Home mark #4564<br/>EARS-22]
```

- **Project container** goes first: the migration, the form without kind and the publish rule must ship together — a release with the migration but the old form would let the operator save a project with no stage note and no results.
- **Public reads** depend only on it; the two Academy UI packages depend on the reads and on the 033 / 034 pages; the journeys close the slice.

## Lead decisions

The PRD's _agent-proposed — UNCONFIRMED_ items, specified as the PRD writes them (032 precedent), plus the design choices made here:

1. **Publish-required set** (US-14): title, description, ≥ 1 result, stage (always set) with its note while «Скоро», plus the existing 012 single-curator rule (EARS-6).
2. **Closing invitation** of the catalog re-pointed from 013's lead form to 033 («Предложить проект») and 034 («Стать партнёром»); the canvas label «Предложить школу» becomes «Предложить проект» under ADR-0016 §4 (EARS-10).
3. **Empty catalog**: says projects are being prepared and keeps the invitation; the home block is hidden (EARS-10, EARS-12).
4. **012 records**: kept with every link, stage `running`, no results; the old kind survives only as the admin hint `legacy_kind`; a published one stays off public reads until the operator states its results (EARS-17 and the `public_project` predicate).
5. **Output kinds are an admin-maintained list** seeded with Школа, Курс, Подкаст, Событие, Конгресс, Клуб (EARS-3).
6. **Outputs = declared results**: the outputs line is derived from the result rows' kinds, so «what a project produces» and «its results» cannot disagree (EARS-2, EARS-8).
7. **Investor = the «Инвестор проекта» mark** (existing `is_primary`), not the role slug; every link carries the organisation's role in the project and an optional note (EARS-4).
8. **Storefront links only to the doctor-storefront origin** (EARS-2).
9. **Since-year** = earliest public event of the project, else the first publish (EARS-13).
10. **Scale-line partners** = 032 EARS-12 count of all published organisations, the counting rule the PRD defers to (EARS-9).
11. **«Проекты» joins the Academy navigation** in slice 1 (canvas nav set А); «Эксперты» joins with 031 and «Партнёры» with 032 (EARS-10, 031 EARS-17, 032 EARS-25).
12. **The home's existing projects section is wired in slice 1** to the real read and the shared card, rather than waiting for 029, so the fixture never coexists with a real catalog (EARS-12).
13. **Project retire / restore are owned by 012** (EARS-13 / EARS-14, delivered for projects by #4656); 030's lifecycle package is `blocked_by` that delivery instead of re-implementing the 012 transition protocol.
14. **Sought expert** (canvas `academy-project.dc.html` «Войти в проект», Stage A approved): an optional plain-text project field «Кого ищет проект» (1–120 characters, empty ⇒ none), edited on the admin project form and projected by the project read; set, the expert card reads «Проект ищет <text>.» with the stored text verbatim; empty, the card shows no such sentence and keeps its heading and action (EARS-21). A free text, not a reference to the doctor-storefront specialty book: the Academy's experts need not have a doctor-storefront specialty.
15. **Retire / restore prerequisites are real**: project retire and restore (012 EARS-13 / EARS-14, #4656) are the `blocked_by` of the «Organisations, order, lifecycle» package (Dependencies).
16. **Application pages first**: the «Catalog and home block» and «Project page» packages are `blocked_by` #4031 (033 slice 1 page) and #4238 (034 slice 1 page) until those pages exist; no link is shipped to a missing page (Dependencies).
17. **Catalog header copy is not pinned by EARS**: the canvas header «Всё для врачей бесплатно» conflicts with ADR-0016 §4 and with the platform rule that the wording «бесплатно» is not used; the header wording is a Stage-A copy item of the catalog-UI Issue (EARS-10 pins only the scale line).
18. **Results are their own read**: `GET /v1/public/projects/{idOrSlug}/results` is separate from the project read, so the «Результаты» block loads, fails and retries alone while the rest of the page works (EARS-13, EARS-14).
19. **A published project without results stays off the site**: the `public_project` predicate requires at least one result, so a migrated 012 project is invisible on every public read until the operator states its results, rather than shown half-filled (EARS-8, EARS-17).
20. **Home mark «Показывать на главной»** (owner decision 2026-12-08, #4564 — «добавить в проект галочку "Отображать на главной" на случай, если мы захотим скрыть какие-то проекты с главной»): a non-null boolean `projects.show_on_home`, `true` by default and for every existing row, set on the admin project form; the home reads `GET /v1/public/projects?onHome=true` — a server-side filter over the same predicate, order and item shape — and takes the first three; the catalog, the scale line and the project page ignore the mark, and no public item exposes it. No Stage A: the home block keeps its approved look and the checkbox is an admin field. Current-system review: the Bubble platform has no Academy projects home block, so there is no legacy counterpart to carry over (EARS-12, EARS-22).
