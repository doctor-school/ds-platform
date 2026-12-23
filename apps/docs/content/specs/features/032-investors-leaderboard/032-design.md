---
title: "032 — Organization registry, partners catalogue and partner page (Design, slices 1 and 2)"
description: "Where the organization registry lives, the absorbing migration of feature-012 partners into organisations, the role reference book and the role-set storage, the display rules on the existing public partner reads, the public partner count, the duplicate hint, the organization and role lifecycles, the endpoints, the capability owner, the approved-non-canvas admin composition and the delivery slices. Slice 2: the public reads of the partner page and the catalogue, addresses, block placement, list settings, metadata and slices."
slug: 032-organization-registry
lang: en
---

# 032 — Organization registry, partners catalogue and partner page (Design, slices 1 and 2)

Requirements: [`032-requirements-en.md`](./032-requirements-en.md) · PRD: [`032-product.md`](./032-product.md) · Domain: ADR-0016 §2 / design §2.3 (organisation), §8 (storefront ownership), §9 (absorb, never rewrite) · Absorbed vertical: [`012-design.md`](../012-content-taxonomy/012-design.md) (partners, lifecycle, impact preview, media) · Access: [`047-design.md`](../047-staff-access/047-design.md) (`platform_admin`, admin session).

## Placement

- **Schema** `packages/db/src/schema/taxonomy.ts` — `partners` becomes `organisations`, `project_partners` becomes `project_organisations`; new `organisation_roles` and `organisation_role_assignments` tables in the same file. One forward migration in `apps/api/drizzle/` (EARS-11).
- **API** `apps/api/src/taxonomy/` — `partners.*` become `organisations.*` (controller, service, repository); new `organisation-roles.*`; `project-partners.*` read `project_organisations`. The module keeps its problem filter, idempotency service and `lifecycle-impact.service.ts`.
- **Contract** `packages/schemas/src/taxonomy/` — `organisation.ts` (admin create/update/detail/list item, similar-organisations response, public count) and `organisation-role.ts`. The public `PublicPartner` DTO and the relationship DTOs keep their names and shapes (EARS-5).
- **Admin** `apps/admin/app/organisations/` (list, `create`, `[id]`) replaces `apps/admin/app/partners/`; `apps/admin/app/organisation-roles/` (list, `create`, `[id]`). `ADMIN_SECTION_NAV` in `apps/admin/lib/admin-access.ts` replaces «Партнёры» with «Организации» and adds «Роли организаций»; both are `full`-access (`platform_admin`) entries.
- **Storefront ownership** (ADR-0016 §8): `organisations`, `organisation_roles` and `organisation_role_assignments` are one platform registry over one schema and one database, shown on `both` storefronts: the leaderboard and the cabinets are on the Academy, and `apps/doctor` reads the same organisation contract only where it shows an organisation (the 021 EARS-8 registration attribution, #1544). `project_organisations` is the project ↔ organisation link, a project-contract table, and stays `academy`: the doctor storefront imports no project contract (030 EARS-19, `030-design.md` storefront ownership). The admin is the only writer of all four.

### Capability owner (ADR-0013 §A1)

`apps/docs/content/specs/product/two-site-ia/capability-ownership.md` has no organisation row today. Slice 1 has no cross-front UI — the admin is one app, and the Academy home renders a number — so the owner is the backend contract: **`packages/schemas` (`taxonomy/organisation*.ts`) + `apps/api/src/taxonomy/organisations*`**. The first implementation PR adds the row «Organisation registry» naming that owner, `academy` as the only storefront, and the doctor column «none (ADR-0016 §8)». Slice 2 adds the row of its page blocks («Slice 2» below).

No stub package is graduated.

## Data model

```mermaid
erDiagram
  ORGANISATIONS ||--o{ ORGANISATION_ROLE_ASSIGNMENTS : holds
  ORGANISATION_ROLES ||--o{ ORGANISATION_ROLE_ASSIGNMENTS : assigned_as
  PROJECTS ||--o{ PROJECT_ORGANISATIONS : funded_by
  ORGANISATIONS ||--o{ PROJECT_ORGANISATIONS : funds
  ORGANISATIONS {
    uuid id PK "kept from partners"
    text slug UK "kept, permanent"
    text title "1-160"
    text logo_ref "nullable"
    text website_url "nullable, https"
    text description "new, nullable, 0-1000"
    bool public_name_visible "new, default true"
    bool public_logo_visible "new, default true"
    enum status "draft|published|retired"
    timestamptz first_published_at
    timestamptz deleted_at
    int version
  }
  ORGANISATION_ROLES {
    uuid id PK
    text slug UK "system-generated"
    text title "1-80, unique among active, ci"
    enum status "active|retired"
    timestamptz deleted_at
    int version
  }
  ORGANISATION_ROLE_ASSIGNMENTS {
    uuid organisation_id FK
    uuid role_id FK
    timestamptz created_at
  }
  PROJECT_ORGANISATIONS {
    uuid id PK "kept from project_partners"
    uuid project_id FK
    uuid organisation_id FK "renamed from partner_id"
    bool is_primary
    enum status "active|retired"
    int version
  }
```

- **The role set is a reference table plus a join**, not a Postgres enum and not a `uuid[]` column. ADR-0016 design §2.3 holds the kinds as this set of links to the `organisation_roles` reference book: an enum cannot be extended by an operator without a migration, which Q-40 / US-3 require, and an array cannot carry foreign keys. The join keeps the ADR's point — one row per organisation, the kinds a set on it, no table per kind — and makes the set referentially sound. Primary key `(organisation_id, role_id)`; replacing the set is delete-missing + insert-new in the organisation's version-checked transaction, so `organisations.version` is the one ETag of the form.
- `organisation_roles` title uniqueness: a partial unique index on `lower(title)` where `status = 'active'` (EARS-3); retired roles keep their title for the history.
- The CHECK family of `partners` (slug pattern, bounds, HTTPS, `retired iff deleted_at`, `published ⇒ first_published_at`) is renamed with the table, never re-declared.
- «A published organisation holds an active role» (EARS-6) is a service check under the organisation row lock, not a constraint: it spans two tables, and role retirement (EARS-4) takes the role row lock then checks holders, so the two never interleave into a published organisation with only retired roles.

## Absorbing migration (EARS-11)

```mermaid
sequenceDiagram
  participant M as forward migration
  participant DB as Postgres
  M->>DB: CREATE organisation_roles; INSERT investor, clinical-base, educational-licensee (active)
  M->>DB: ALTER TABLE partners RENAME TO organisations (+ indexes, checks)
  M->>DB: ADD description NULL, public_name_visible DEFAULT true, public_logo_visible DEFAULT true
  M->>DB: ALTER TABLE project_partners RENAME TO project_organisations; RENAME partner_id TO organisation_id
  M->>DB: CREATE organisation_role_assignments
  M->>DB: INSERT (id, investor) for every organisations row
  M->>DB: assert count(organisations) = count(assignments) and project_organisations unchanged
```

- One transaction; rename, not copy, so ids, slugs, versions, timestamps and every `project_organisations` FK survive by construction. The final assertion aborts the migration on any mismatch rather than leaving a partially absorbed registry.
- Display rules start on: every absorbed partner was publicly shown before, so the migration changes nothing a visitor sees.
- The 010 audit ledger is append-only (`audit_ledger_append_only()`, ADR-0003 §2.7), so the migration touches no ledger row: the former partners' rows keep their `data.partners.*` event type and `metadata.table` untouched, exactly as migration 0026 left the topics→directions rows. The history read finds one organisation's rows by its unchanged id (`pk`) under both entity names, so its edit history reads as one history.
- Dependent objects the migration also handles: the `partners_audit` trigger is re-created as `organisations_audit` and `project_organisations_audit` for the audit-coverage guard (0026 pattern); the new `organisation_roles` and `organisation_role_assignments` get `audit_row_change()` triggers (EARS-13 depends on them); the `media_entity_kind` value `partner` and the `partner` slug base in `taxonomySlugBase` are kept as stored identifiers (renaming an enum value of retained media rows buys nothing a visitor sees), recorded as a lead decision.

## Endpoints

The shapes, headers (`Idempotency-Key`, `If-Match`, `Lifecycle-Impact-Token`), problem codes and multipart media contract of today's `admin/partners` controller are kept; the paths move.

| Method + path                                                                                 | Purpose                                          | EARS         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------ |
| `GET /v1/admin/organisations?q&roleId&status&page&pageSize`                                   | list, search, filters                            | EARS-9       |
| `POST /v1/admin/organisations` · `PATCH /v1/admin/organisations/{id}`                         | create / edit fields, `roleIds[]`, display rules | EARS-1, 2, 6 |
| `GET /v1/admin/organisations/{id}`                                                            | detail                                           | EARS-1       |
| `POST /v1/admin/organisations/{id}/publish`                                                   | publish                                          | EARS-6       |
| `…/{id}/lifecycle-impact` + `…/{id}/retire` / `…/{id}/restore`                                | 012 EARS-13 / EARS-14 impact, retire, restore    | EARS-7, 8    |
| `GET /v1/admin/organisations/similar?title&websiteUrl&excludeId`                              | duplicate hint                                   | EARS-10      |
| `GET`/`POST /v1/admin/organisation-roles` · `PATCH …/{id}`                                    | role list (with holder counts), create, rename   | EARS-3       |
| `POST /v1/admin/organisation-roles/{id}/retire` / `…/restore`                                 | role retire (refused while held) / restore       | EARS-4       |
| `GET /v1/public/organisations/count`                                                          | `{ count }` for the Academy home                 | EARS-12      |
| `GET /v1/public/projects/{idOrSlug}/partners` · `GET /v1/public/partners/{idOrSlug}/projects` | unchanged paths and DTOs, display-filtered       | EARS-5       |

Every admin route: `roles: [platform_admin]`, the dedicated MFA admin session, CSRF, `revalidate: "live"` on writes (EARS-13), as the taxonomy routes of 012 EARS-16. The `endpoint-authz` and `route-mount` guards see the moved routes as new rows of their matrices.

## Display rules on public reads (EARS-5)

One predicate in its own module (`organisation-public-display.ts`), shared by every partner projection: `status = 'published' AND deleted_at IS NULL AND public_name_visible`, and `logoUrl` resolved only when `public_logo_visible`. A name-hidden organisation is omitted rather than returned without a title: `PublicPartner.title` is required, and its logo alone would still identify it. The embedded primary partner of a project summary therefore becomes `null` when its organisation is name-hidden — a state the DTO already allows (012 EARS-10).

## Partner count (EARS-12)

`SELECT count(*) FROM organisations WHERE status = 'published'` — no role filter, no display filter, no cache table. The Academy home (029) reads it server-side per request; a short HTTP cache, if 029 wants one, is its own decision and never a stored figure here.

## Duplicate hint (EARS-10)

The create form calls `…/similar` debounced on title and website blur. Match rules: `lower(trim(title))` equality, or the website host lower-cased with one leading `www.` stripped. All retained rows are searched (a retired match is the likeliest real duplicate). The answer is advisory: `POST` never consults it, so «Всё равно создать» is simply the ordinary save.

## Lifecycles

```mermaid
stateDiagram-v2
  [*] --> draft: create
  draft --> published: publish [≥1 active role]
  published --> retired: retire (impact preview)
  draft --> retired: retire (impact preview)
  retired --> draft: restore
```

```mermaid
stateDiagram-v2
  [*] --> active: create / seed
  active --> retired: retire [held by no draft or published organisation]
  retired --> active: restore [title unique among active]
```

- Retiring an organisation keeps its `project_organisations` rows (status untouched); the public reads drop it by the EARS-5 predicate, and the impact preview lists the projects whose display it leaves (012 `LifecycleImpact`).
- Retiring a role keeps its assignment rows. A retired organisation that holds a retired role is restorable; publishing it again needs an active role (EARS-6).

## UI composition

Route **approved-non-canvas**: owner decision «1» of 2026-10-29 on Issue #1823 ([decision](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-6490439540)) for the states of [comment 6490331448](https://github.com/doctor-school/ds-platform/issues/1823#issuecomment-6490331448), which is the `approvalProvenance` anchor of their ui-approved-sources entries. No canvas, no further Stage-A question.

| State                | Composition                                                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `org-nav`            | «Организации» in `ADMIN_SECTION_NAV`, in place of «Партнёры»; «Роли организаций» beside it                                                                     |
| `org-list`           | `AdminDataList` (`admin-list-block-tier-v1`): «Название», «Роли», «Статус», «Обновлено»; search by name; role and status filters as chips with Reset all       |
| `org-form`           | full-page form: «Название», «Логотип» (012 media slot), «Сайт», «Описание», roles as checkboxes, «Показывать название публично», «Показывать логотип публично» |
| `org-duplicate-hint` | inline notice under the title/site fields: «Похожая организация уже есть: <название>» + «Открыть» + «Всё равно создать»                                        |
| `org-lifecycle`      | «Опубликовать»; «Снять с публикации» with `lifecycle-impact-dialog` (`feature-012-publish-lifecycle-v1`); «Вернуть» → draft                                    |
| `org-roles`          | `AdminDataList` of roles with holder counts + «Добавить роль»; a refused retire shows the holding organisations                                                |

Narrow-screen behaviour and axe come from the same kit compositions; EARS-14 verifies them, it adds no bespoke layout.

## Delivery slices

```mermaid
flowchart LR
  A[Registry and roles<br/>EARS-1,2,3,11,13,14] --> B[Lifecycle<br/>EARS-4,6,7,8]
  A --> C[Public projections<br/>EARS-5,12]
  A --> D[Find and dedupe<br/>EARS-9,10]
  B --> E[Admin browser journey<br/>V-8]
  D --> E
```

- **Registry and roles** goes first: the migration, the renamed module and the replaced admin section must ship together — a release with the rename but without the admin section would leave the operator with no way to edit partners.
- The other three depend only on it and can run in parallel; the **Admin browser journey** (V-8) closes the slice and waits on Registry and roles, Lifecycle and Find and dedupe. 030 slice 1 (project ↔ organisation panel) and 029 (home count line) depend on «Registry and roles» and «Public projections» respectively.

# Slice 2 — the partners catalogue and the partner page

Builds on [`050-design.md`](../050-list-module/050-design.md) (list module), [`030-design.md`](../030-projects-catalog-and-page/030-design.md) (public project, project card) and, as the pattern to follow, [`031-design.md`](../031-experts-catalog-and-page/031-design.md).

**On hold until [#4985](https://github.com/doctor-school/ds-platform/issues/4985):** the events of the partner page, its experts (they come from the events too), the event number on a card, the link on the event page. The design below names no read, field or block for them.

## Lead decisions (2026-12-23)

| #   | Decision                                                                                     | Reason                                                                                                                |
| --- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| P1  | The page ships first; the catalogue and the links from projects follow, in either order      | a link never leads to a page that is not there                                                                        |
| P2  | The catalogue counts what it lists; the header has no number; the home keeps EARS-12         | the number says how many cards there are to look through, and a larger one would give away that hidden partners exist |
| P3  | The name is always written, with a logo too                                                  | a logo alone does not tell a stranger what the company is called                                                      |
| P4  | No link to the organization's own site; both pages end with «Стать инвестором»               | the pages lead on inside the Academy                                                                                  |
| P5  | One display condition for the page, the catalogue and every name on a project                | a name that is shown always has a page, so a link needs no check of its own                                           |
| P6  | Projects on the partner page are paged, 6 and then 12, and their cards carry no partner line | as on the approved canvas                                                                                             |

## Addresses

No migration. `organisations.slug` exists, is unique over every retained row, system-generated and permanent (slice 1, 012 authoring contract), so hiding, retiring and restoring an organization keeps its address. `description`, `public_name_visible` and `public_logo_visible` exist too, and the links are indexed by organization and by role.

The public reads stand under `/v1/public/organisations`, where the static route `count` (EARS-12) already is. It wins over `{slug}`, so the slug generator refuses `count` for an organization from the first slice on.

## Public reads

| Read                                                  | State     | Answer                                                                                                                                                                                     |
| ----------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/public/organisations/{slug}`                 | new, S2.1 | `{ slug, title, logoUrl, roles: string[], description }`                                                                                                                                   |
| `GET /v1/public/organisations/{slug}/projects?limit=` | new, S2.1 | `{ data: PublicProjectCatalogItem[], total }`; `limit` 1–1000, default 6                                                                                                                   |
| `GET /v1/public/organisations`                        | new, S2.2 | `{ data, total, listTotal, facets }` of 050 EARS-19; the item is the organization above plus `projectCount`; the facet is `role`, its value the role's slug and its label the role's title |

- All are anonymous, follow `experts.public.controller.ts` (`@Public()`, `@Authz({ access: "public" })`, `Cache-Control: public, max-age=30`) and have Zod contracts in `packages/schemas/src/taxonomy/`. `max-age=30` is the delay EARS-26 allows between a change and the next read.
- **One condition.** `organisationPubliclyDisplayed` and `publicOrganisationColumns` of `organisation-public-display.ts` serve all three; both `{slug}` reads check it first and answer everything else with the same `404 RESOURCE_NOT_FOUND`. `websiteUrl`, the display rules and the id are not in any answer.
- **Roles** are the active ones, by title.
- **Projects.** `projectPubliclyVisible` (`project-public-visibility.ts`) and an active `project_organisations` link in any role, distinct by project, in the catalogue's order. The card items are built by the method of `public-projects.service.ts` that builds the catalogue's. `projectCount` is the same condition counted in one grouped query for the organizations on the screen, so the number of queries does not depend on the number of cards.
- **Order of the list:** `first_published_at`, then title, then id.
- The older `GET /v1/public/partners/{idOrSlug}/projects` and `GET /v1/public/projects/{idOrSlug}/partners` (EARS-5) keep their shapes. They answer cursor pages of summaries, not cards, and slice 2 does not read them.

## Pages

```mermaid
flowchart LR
  K["project card<br/>partner name (S2.3)"] --> E["/partners/{slug}"]
  P["project page<br/>organization names (S2.3)"] --> E
  M["menu, footer (S2.2)"] --> C["/partners (S2.2)"]
  C --> E
  E -.->|"breadcrumb, «Все партнёры» (S2.2)"| C
  E --> J["/projects/{slug}"]
  E --> I["/investors"]
  C --> I
```

- **Routes and 404.** `apps/portal/app/partners/[slug]/page.tsx` and `apps/portal/app/partners/(catalog)/page.tsx`, as in `experts/`: rendered per request, the organization is read first, `notFound()` on `404`; no `loading.tsx` stands above `[slug]`, or it would send `200` before the read answers. A failed read of the organization is the site's error page, not a `404`.
- **Section.** Projects are read on their own, with their own skeleton, failure text and retry.
- **Page length in the address.** The page is to hold several sections that page on their own once the hold is lifted. `PagedSection` and `readShownCount` know one `count` per page today; they gain a key per section (050 EARS-21 as amended on 2026-12-23), and this section takes `projects`.
- **Menu and footer** take one added entry of `ITEMS` in `apps/portal/lib/navigation-model.ts`, after «Эксперты», as on `design-source/ds-shell.dc.html`.
- **doctor.school** gets no route: its catch-all answers `404`.

## Where the blocks live

| Block                                               | Owner                                                                                                                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header of the partner page, card of an organization | `packages/design-system/src/blocks/` — a new registry row «Partner page blocks (032)», built from `design-source/academy-partner.dc.html` and `design-source/academy-partners.dc.html` |
| Logo or two-letter mark                             | one unit beside the card, used by the card and the header; the logo has an empty `alt`, because the name stands next to it                                                             |
| Project card                                        | `FeedCard`, `kind: "project"`; `projectFeedCard` leaves the partner line out on the partner page                                                                                       |
| Section frame, skeleton, retry                      | `ExpertSection` family of `expert-sections.tsx`, taken as it is or renamed to a neutral name, never copied                                                                             |
| Closing block, invitation, empty list               | `ActionPlate` in `action-plate.tsx`                                                                                                                                                    |
| Search, facet, chips, count, paging, states         | `@ds/listing` (050)                                                                                                                                                                    |

## The catalogue's settings

| Setting          | Value                                                                  |
| ---------------- | ---------------------------------------------------------------------- |
| `path`, `layout` | `/partners`, `top`                                                     |
| `search`         | «Название», «Поиск по названию»; the name                              |
| `facets`         | `role`, kind `pick`: «Роль», «Все роли», «Добавить роль», «Найти роль» |
| `size`           | 24 first, 24 more                                                      |
| `renderItem`     | the organization card, three, two or one in a row                      |
| Count line       | «Всего: 62 партнёра», «Найдено: 3 партнёра»                            |

## Links from projects (S2.3)

`investor` of the catalogue item and every entry of `organisations` of the project read gain `slug` (030 «Amendment — 2026-12-23»). They are projected by the condition of the page itself, so a name in the answer always has a page.

The project card stops being one `<a>`: the card is a container, the project's title is the link whose hit area covers the card, and the partner's name is a second link lying above that area, never inside the first. The resting look does not change. Where the card shows no partner, it has one link, as today. The card is drawn in the projects catalogue, on the Academy home, on `/apply` (033 EARS-21) and on the partner page; the first three carry the link.

The response schemas are strict: a storefront that does not know `slug` refuses the whole answer. The field and its readers therefore ship in one pull request, and the API and the storefront in one release.

## Metadata

| Field           | Partner page                                                                | Catalogue                 |
| --------------- | --------------------------------------------------------------------------- | ------------------------- |
| Title           | the name                                                                    | «Партнёры»                |
| Description     | the description; without one, the roles; with neither the field is left out | the lead of the page      |
| Canonical       | `/partners/{slug}`, without the lengths                                     | `/partners` (050 EARS-11) |
| Open Graph      | type `website`, title, description, address                                 | the same                  |
| Structured data | `Organization`: `name`, and `description` when filled                       | none                      |

The logo is in none of them: its address is signed when it is read and expires (031 D5). Structured data has no `url`: there it means the organization's own site, which the page does not name. Its text is serialised with `<` escaped.

## Slices

|                          | S2.1 — the partner page                                                     | S2.2 — the catalogue                                                                         | S2.3 — the links                               |
| ------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| EARS                     | 15–18; «Стать инвестором» of 19; 20, 26–28 for the page                     | 21–23, 25; the rest of 19; 20, 26–28 for the catalogue                                       | 24; 030 as amended                             |
| API                      | the two `{slug}` reads, the refused slug                                    | the list read                                                                                | `slug` in two answers of 030                   |
| UI                       | route, header, projects, closing block, metadata; the key of `PagedSection` | route, settings, card, closing block, menu, footer, the links from the page to the catalogue | project card, «Организации в проекте»          |
| Blocked by               | —                                                                           | S2.1                                                                                         | S2.1                                           |
| Key journey (`@journey`) | —                                                                           | «A visitor finds a partner by role and name»                                                 | «A visitor goes from a project to its partner» |

A key action enters the regression register (tech spec 2026-09-08 §6.7) under the next free Academy number in the pull request of its slice.

**Not a blocker: #3493.** Retiring and restoring an organization in the admin is not built yet. The operator can already take a page down by switching off «Показывать название публично» (EARS-1), so the pages do not wait for it, as 031 had to wait for its own. The retire half of EARS-26 is proved in #3493 if it lands later.

Golden seed: organizations with a name and a role only, with two roles, with a hidden logo, with a hidden name, with a name of 160 characters, with 0, 1 and 14 public projects; 62 published organizations for the catalogue.
