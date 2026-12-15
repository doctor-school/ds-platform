---
title: "048 — Materials feed: own materials, the reading page, the rail on the Academy home and the Telegram and VK connectors (Design, slices 1–3)"
description: "Where the materials feed lives, what exists today, the material and feed-entry model and why the feed is one store of entries that later connectors also write, the read-time expert and partner projection, the rich-text body document and its allowlist, the publish / edit / unpublish cascades, the public feed and material reads with their keyset cursor, the endpoints, the capability owner of the shared feed card and rail, the canvas, Stage-A and approved-non-canvas UI composition, the room left for network connectors, retention, the dependencies, the delivery slices and the lead decisions; slice 2 adds the source list, the Telegram Bot API long poll of `getUpdates` with its stored offset and single-instance lock, the post and album mapping onto the common card, edits in place, the preview copy, the hourly source check, the one-off history import, hiding one post, the ADR-0011 egress channel with no ingress, retention of Telegram card data, its rollout and its lead decisions; slice 3 adds the VK Callback API route with its body-secret check and confirmation, the wall post and VK Видео mapping with one card per publication, the hourly wall reconcile for edits and removals, referenced previews, the VK source check and call budget, the one-off wall import, the ADR-0011 channel #11 and its ingress, retention of VK card data, its rollout and its lead decisions."
slug: 048-materials-feed
lang: en
---

# 048 — Materials feed: own materials, the reading page, the rail on the Academy home and the Telegram and VK connectors (Design, slices 1–3)

Requirements: [`048-requirements-en.md`](./048-requirements-en.md) · PRD: [`048-product.md`](./048-product.md) · Connector research: [`048-platform-access-research.md`](./048-platform-access-research.md) · Domain: ADR-0016 §4 (project container), §8 (storefront ownership) · Experts directory and media: [`012-design.md`](../012-content-taxonomy/012-design.md) · Partner (organisation registry): [`032-design.md`](../032-investors-leaderboard/032-design.md) «Data model» · Access: [`047-design.md`](../047-staff-access/047-design.md) · Admin kit precedent: [`030-design.md`](../030-projects-catalog-and-page/030-design.md).

## Current behaviour → replacement delta

There is **no running counterpart**: no table, contract, endpoint, admin section or storefront route for news, blog posts, articles or a feed exists (`packages/db/src/schema/`, `packages/schemas/src/`, `apps/api/src/`, `apps/admin/app/`, `apps/portal/app/` — inventory of 2026-10-29; PR #3500 found the home blocks unbuilt too).

| Exists today                                                                                                                                                                                                  | Slice 1                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/portal/app/academy-home-view.tsx` — sections `EventsSection`, `WhatSection`, `WhySection`, `ProjectsSection`, `ExpertsSection`, …; **no** «Новости и блог» or «Рилсы и видео» block                     | a `MaterialsFeedSection` after `EventsSection` mounts the shared rail over the public feed read (EARS-14)                                                                 |
| `packages/db/src/schema/taxonomy.ts` `experts` (retained-row lifecycle `draft                                                                                                                                 | published                                                                                                                                                                 | retired`, public display name composed by the 012 public projection) | read-only source of a column's author; no change |
| `organisations` of the 032 registry (`packages/db/src/schema/taxonomy.ts`, specified by [`032-design.md`](../032-investors-leaderboard/032-design.md) «Data model», built by #3492 — not on `main` yet)       | read-only source of a material's partner (EARS-19); no change                                                                                                             |
| 012 cover media: `apps/api/src/taxonomy/media/still-image-normalizer.ts`, `upload-reconcile.service.ts`, `media-cleanup.service.ts` + `packages/db/src/schema/media-cleanup-jobs.ts`; `apps/api/src/storage/` | reused for the material cover (normalized WebP, server-generated storage key, cleanup on replace)                                                                         |
| `packages/design-system/src/primitives/media-dropzone.tsx`                                                                                                                                                    | the cover slot of the material form                                                                                                                                       |
| `packages/design-system/src/lib/markdown-document.ts` — a hand-written mdast → React walker with no `dangerouslySetInnerHTML` (028 legal pages)                                                               | precedent for the rich-text renderer: same «walk the tree into design-system typography, drop what is not allowed» contract, over a ProseMirror document instead of mdast |
| No TipTap, ProseMirror or HTML sanitiser in any `package.json`                                                                                                                                                | TipTap enters `@ds/design-system` as the rich-text editor primitive (ADR-0004 design); no HTML sanitiser is added because no HTML is ever stored                          |
| `apps/admin/lib/admin-access.ts` `ADMIN_SECTION_NAV` (full-access items «События», «Проекты», «Эксперты», …)                                                                                                  | gains «Материалы» → `/materials` as a `full`-access (`platform_admin`) entry (EARS-8)                                                                                     |
| `apps/api/src/taxonomy/public-event-cursor.ts` — the exact (microsecond) keyset cursor rule of the public event reads                                                                                         | the feed cursor follows the same rule on `(published_at, id)` (EARS-9)                                                                                                    |

**Slice 2 (Telegram).** The legacy Doctor.School system has no repository-traceable automation that loaded its social posts onto the site: a scout of the sanctioned legacy sources (the legacy BBM repository, the Bubble and Directual exports, the knowledge base) found only a Directual support / chat bot `ds_fk_bot` with no channel-post ingestion, dormant Zapier / WebFlow settings stubs, and RuTube as a per-event video embed. The owner's remark of 2026-11-11 «мы делали разные автоматизации для подгрузки наших постов из соцсетей, но почему-то это у нас потерялось» refers to automations that lived outside these sources. Nothing is migrated: the Telegram connector is new. In this repository no Telegram client, webhook, `feed_sources` table or Bot API configuration exists; `apps/doctor/lib/contacts.ts` only links the Doctor.School channel and is untouched.

**Slice 3 (VK).** The legacy system has no VK ingestion either: the slice-2 scout of the sanctioned legacy sources found no VK automation, and in this repository nothing calls `api.vk.com` — no VK client, Callback route, `vk_group_id` column or VK configuration exists. Nothing is migrated: the VK connector is new and reuses the slice-2 `feed_sources`, «Источники», «Публикации», `hidden_at`, `source_off` and the `post` card.

## Placement

- **Schema** `packages/db/src/schema/materials.ts` — `materials`, `feed_entries`, enums `material_kind`, `material_status`, `feed_entry_kind`, `feed_source_platform`. One forward migration in `apps/api/drizzle/` with the 010 audit triggers.
- **API** new module `apps/api/src/materials/` — `materials.admin.controller.ts` + `materials.service.ts` + `materials.repository.ts` (authoring, EARS-1…EARS-8), `feed-entries.repository.ts` (the only reader and writer of `feed_entries`), `own-materials.feed-source.ts` (the own-materials writer, EARS-10), `public-feed.controller.ts` and `public-materials.controller.ts` (EARS-9, EARS-11, EARS-19). The idempotency service, problem filter and media services of `apps/api/src/taxonomy/` are reused, not copied. Nothing in `apps/api/src/taxonomy/` is changed: the 012 expert and the 032 organisation are read, never written, by this module (Lead decision 11).
- **Contract** `packages/schemas/src/materials/` — `material.ts` (admin form, list, detail), `material-body.ts` (the allowlisted body document, shared by the API validator, the editor and the renderer), `feed.ts` (card, page, cursor), `public-material.ts`.
- **Admin** `apps/admin/app/materials/` (list `page.tsx`, `create/`, `[id]/`), `apps/admin/components/material-form.tsx`; the editor loads through `next/dynamic` (ADR-0004 bundle rule, TipTap ≈ 80 KB).
- **Design system** primitive `packages/design-system/src/primitives/rich-text-editor.tsx` (`RichTextEditor`, TipTap with exactly the extensions of the allowlist); blocks `rich-text-content.tsx` (`RichTextContent`, the renderer), `feed-card.tsx` (`FeedCard`), `feed-rail.tsx` (`FeedRail`: layout, arrows, keyboard, drag, paging trigger, live region, states), `material-article.tsx` (`MaterialArticle`, the reading-page body shared with the admin preview).
- **Academy routes** `apps/portal/app/materials/[slug]/page.tsx` — a route-file-registry row `— host-only surface (Academy materials; ADR-0016 §8 — no doctor projection)`, `permanent`; the route only fetches through `@ds/api-client` and composes `MaterialArticle`. The home section lives in `academy-home-view.tsx` and fetches the next pages through `@ds/api-client` handed to `FeedRail` as its loader.
- **Storefront ownership** (ADR-0016 §8): `materials` and `feed_entries` are `academy`; the admin is the only writer of `materials`. `apps/doctor` imports none of the feed or material contract and has no `/materials` route (EARS-17).

### Capability owner (ADR-0013 §A1)

The feed card and the rail serve every source — own materials now, each network later — and must not fork per source or per page (PRD «one common card shape»). The PRD registers the row when the design spec is written, so this spec adds it to [`capability-ownership.md`](../../product/two-site-ia/capability-ownership.md) «Registry»: «Materials feed (feed card + home rail + reading page, 048)», canonical location `@ds/design-system` `FeedCard` / `FeedRail` / `MaterialArticle` / `RichTextContent` + `apps/api/src/materials/public-{feed,materials}*` + `packages/schemas/src/materials/`, kind shared package, Academy consumer `apps/portal` (home section, `/materials/{slug}`), doctor consumer none (ADR-0016 §8, Lead decision 4), status «Spec 048 slice 1; implementation Issues to follow». The implementation PRs keep the row in step with the tree as they land each file. No cross-host projection exists, so no boundary line is written. No stub package is graduated.

## Data model

```mermaid
erDiagram
  MATERIALS ||--o| FEED_ENTRIES : "is shown as"
  EXPERTS |o--o{ MATERIALS : "writes (column)"
  ORGANISATIONS |o--o{ MATERIALS : "partners"
  EXPERTS |o--o{ FEED_ENTRIES : "authors (read-time name, status)"
  ORGANISATIONS |o--o{ FEED_ENTRIES : "partners (read-time name, rule)"
  MATERIALS {
    uuid id PK
    text slug UK "system-generated, permanent after first publish"
    enum kind "news|column"
    text title "1-160"
    text author_line "0-120, news only"
    uuid expert_id FK "column only, experts(id)"
    uuid partner_organisation_id FK "nullable, 032 organisations(id)"
    text cover_ref "nullable, 012 media contract"
    jsonb body "allowlisted ProseMirror document"
    enum status "draft|published"
    timestamptz first_published_at "set once"
    int version
    timestamptz updated_at
  }
  FEED_ENTRIES {
    uuid id PK
    enum source_platform "academy (slice 1)"
    text source_ref "source record key; UK with platform"
    uuid material_id FK "nullable; set for academy entries"
    enum kind "news|column (slice 1)"
    text title "card title or first lines"
    text image_ref "nullable, 012 media key; an academy card's cover_ref"
    text image_url "nullable, absolute; network cards only"
    text source_name "nullable; Академия for news, null when the name comes from the author"
    uuid author_expert_id FK "nullable, experts(id); set for a column"
    uuid partner_organisation_id FK "nullable, organisations(id)"
    text href "/materials/{slug}"
    timestamptz published_at "the card date"
    timestamptz updated_at
  }
```

- **`feed_entries` is the feed.** Every card the rail shows is one row; the public read joins it only to the directory rows the row references — `experts` through `author_expert_id`, `organisations` through `partner_organisation_id` — and never to `materials` (EARS-10). An own material's row is written by `own-materials.feed-source.ts` in the transaction of its publish, edit or unpublish (EARS-4…EARS-6), keyed `(source_platform = 'academy', source_ref = material id)` unique. Each network slice adds one `source_platform` value, its `kind` values (`post`, `video`) and its own nullable card columns (`duration_seconds` for video), may fill the same `partner_organisation_id`, and its connector writes rows of its platform; the read, the cursor, the rail and the materials of slice 1 are unchanged (US-10).
- **The card image is a durable reference, signed at the read.** An own material's card stores the cover's 012 media key in `image_ref` (the same key as `materials.cover_ref`) and leaves `image_url` null; a network card whose preview is copied into our storage (Telegram, slice 2) stores its media key in `image_ref` too, and a network card whose platform forbids copying stores an absolute `image_url` and no `image_ref`. CHECK `image_ref IS NULL OR image_url IS NULL` and `source_platform <> 'academy' OR image_url IS NULL`; a card without a cover holds neither. A stored URL is never a signed one: object storage serves the private bucket through short-lived presigned GETs (`ObjectStorage.urlFor`), which expire, so the public feed read signs `image_ref` at read time into the card's `image.url`. `feed_entries.image_ref` is registered in the 012 media-slot registry next to `materials.cover_ref`, so neither media sweep deletes a cover a card still references.
- **The card is denormalized on purpose, except for directory records.** Writing `title`, the image reference, `source_name` and `href` at the write side makes every card render from its row, which a network card must do anyway (its source lives on another platform); an own material's card is rewritten on each edit of a published material. What another feature owns and changes on its own — the expert's name and status (012), the organisation's title, status and name rule (032) — is referenced by id and evaluated at the read, so no write path of 012 or 032 ever touches the feed.
- **Column expert's name and status at read time.** A column's entry carries `author_expert_id`; the feed read joins `experts` and keeps an entry only while `author_expert_id IS NULL OR experts.status = 'published'`, and the card's `source.name` is `coalesce(source_name, expertShortName(experts))` composed at the read: `expertShortName` — a shared formatter added next to `expertDisplayName` in `packages/schemas/src/taxonomy/taxonomy.schema.ts` — builds «Фамилия И. О.» («Страхов М. А.») from the 012 name parts `family_name`, `given_name`, `patronymic` (the patronymic initial only when there is one), the form every column card of the vendored canvases shows (Lead decision 21). The material read's author keeps the full 012 display name (`expertDisplayName`). A column leaves the feed while its expert is not public and returns when the expert is published again, with no write into 012 (`apps/api/src/taxonomy/experts.service.ts` is untouched). The material read applies the same join (Lead decision 11).
- **Partner at read time** (EARS-19). `materials.partner_organisation_id` is set or cleared on the form; the writer copies it onto the entry. The reads left-join `organisations` and project `partner = { name: organisations.title }` only when `organisations.status = 'published' AND organisations.public_name_visible`, else `null` — the 032 EARS-5 name rule, so a hidden organisation is never named. A retired or unknown organisation is refused on write (field `partner`); one that later retires or hides its name simply loses the mark. Both FKs are `ON DELETE RESTRICT` (organisations are retained rows).
- **Body** `jsonb` NOT NULL, a ProseMirror document (`{ type: "doc", content: [...] }`) validated by `material-body.ts` on every write; a draft may hold an empty document, publish requires at least one text character (EARS-4).
- **Kind-dependent author**: CHECK `(kind = 'column') = (expert_id IS NOT NULL)` and `(kind = 'news' OR author_line = '')`. A column's expert must be non-retired on write and `published` at publish (EARS-1, EARS-4); `expert_id` is `ON DELETE RESTRICT` (experts are retained rows anyway).
- **Status** is a two-value enum: an unpublished material is a draft again (Lead decision 3). `first_published_at` is trigger-pinned once set (012 pattern), so a re-publish restores the card at its first date (EARS-6).
- **Slug** from the title through `apps/api/src/taxonomy/taxonomy-slug.ts` (Cyrillic transliteration, collision suffix), editable by nobody, frozen at the first publish. `feed` and other route words are reserved.
- **Indexes**: `feed_entries (published_at DESC, id DESC)` for the read, `feed_entries (author_expert_id)` and `(partner_organisation_id)` for the joins; unique `(source_platform, source_ref)`; `materials (updated_at DESC)` for the admin list; trigram on `materials.title` for admin search if the 012 list search uses one, else `ILIKE` as 012 does.

### Public predicate

A feed entry exists only while its source record is published (it is deleted on unpublish) and is public while its author, if any, is published, judged at the read: `feed_entries LEFT JOIN experts ON experts.id = author_expert_id WHERE author_expert_id IS NULL OR experts.status = 'published'` (EARS-9, EARS-10). The material read (EARS-11) states the same rule on `materials`: `status = 'published' AND (kind = 'news' OR experts.status = 'published')`. The partner never decides whether a material is public (EARS-19).

## Rich-text body (EARS-2, EARS-12)

| Allowed node / mark         | Attributes                                                                 |
| --------------------------- | -------------------------------------------------------------------------- |
| `doc`, `paragraph`, `text`  | —                                                                          |
| `heading`                   | `level` ∈ {2, 3} (the page title is the only level 1)                      |
| `bulletList`, `orderedList` | `orderedList.start` integer ≥ 1                                            |
| `listItem`, `blockquote`    | —                                                                          |
| `hardBreak`                 | —                                                                          |
| marks `bold`, `italic`      | —                                                                          |
| mark `link`                 | `href` absolute `https:` / `http:` / `mailto:`, ≤ 2048 chars; nothing else |

- **One allowlist, three consumers.** `material-body.ts` exports the node/mark set and a Zod schema; `RichTextEditor` registers exactly the TipTap extensions of that set (StarterKit trimmed to it + Link with `protocols` limited and `autolink` on), so paste from Word or a browser drops images, tables, colours and fonts by schema; the API refuses any document the schema rejects (`400` with the field `body`); `RichTextContent` walks only that set and drops any node or mark outside the allowlist (the renderer tests assert the drop).
- **Limits**: 60 000 characters of text (a long column is ≈ 20 000), nesting depth 6 (block levels below `doc`), 2 000 nodes — bounds on the JSON a request can make the renderer walk.
- **No HTML anywhere**: nothing stored is HTML, nothing rendered uses `dangerouslySetInnerHTML`, so no sanitiser exists to be wrong (Lead decision 5). A link to another host renders `target="_blank" rel="noopener noreferrer"`; a link to `academy.doctor.school` renders in the same tab.
- **Plain-text projection** for length checks and the admin list search comes from the same walk (`bodyText(doc)`).

## Cascades

```mermaid
sequenceDiagram
  participant A as admin (platform_admin, MFA)
  participant API as materials.service
  participant DB as Postgres
  participant F as own-materials.feed-source
  A->>API: POST /v1/admin/materials/{id}/publish (Idempotency-Key, If-Match)
  API->>DB: BEGIN; lock material; check title, body text, column expert published
  alt requirement missing
    API-->>A: 409 PUBLISH_REQUIREMENTS_NOT_MET + field errors
  else ok
    API->>DB: status = published, first_published_at = coalesce(first_published_at, now()), version++
    API->>F: write(material)
    F->>DB: UPSERT feed_entries (academy, id) — title, image_ref = cover_ref (image_url null), source_name, author_expert_id, partner_organisation_id, href, published_at = first_published_at
    API->>DB: COMMIT (010 audit rows by trigger)
    API-->>A: 200 + ETag
  end
```

- **Edit of a published material** (EARS-5): the same transaction re-checks the title and the body text of the publish set and calls `write(material)`; `published_at` of the entry is never rewritten. The column expert's published state is not re-checked on edit: a column whose expert is unpublished stays editable and stays hidden by the read-time predicate until the expert returns (Lead decision 11).
- **Unpublish** (EARS-6): `status = draft`, `version++`, `F.remove(material)` deletes the entry. The admin confirms in an `AlertDialog` naming the consequence («Материал уйдёт с главной Академии, его страница станет недоступна»).
- **Draft edits** touch no entry.
- The home and the reading page read per request (no cache table), so a change shows on the next read without a release (US-2). The home's rail reads the feed in the browser on every visit (uncached `no-store` reads of `GET /v1/public/feed`), so its first-page placeholders and «Повторить» (EARS-16) never hold up the rest of the home; the reading page is rendered dynamically with an uncached (`no-store`) material read, because the partner mark is judged on every read (EARS-19).

## Public reads (EARS-9, EARS-11, EARS-19)

- `GET /v1/public/feed?cursor=&limit=` — `ORDER BY published_at DESC, id DESC`, keyset `(published_at, id) < (cursor)`; the cursor encodes `published_at` as Postgres renders it to the microsecond (the `public-event-cursor.ts` rule: a millisecond-truncated cursor would repeat a row forever) plus the id, base64url; a malformed cursor → `400`. `limit` 1–24, default 12; the rail asks 12 first and then 8 (desktop) / 6 (phone), the canvas page sizes (`FEED_FIRST`, `FEED_PAGE`).
- Card shape (`packages/schemas/src/materials/feed.ts`): a discriminated union on `kind`; slice 1 defines the `news` and `column` members, each `{ id, kind, title, publishedAt, image: { url } | null, source: { platform: "academy", name }, partner: { name } | null, href }`; `partner` is common to every member, since a network card can carry a partner too. A later member adds its own fields (`duration`, `text`, `external: true`) without changing these two.
- `GET /v1/public/materials/{slug}` — `{ slug, kind, title, publishedAt, cover: { url } | null, author: { name } | null, partner: { name } | null, body }`; `404` for draft, unknown and non-public alike. The column's author carries no slug or URL, so nothing can link to an expert page before 031.
- Both anonymous; `feed` is a literal path segment, not a parameter. The `endpoint-authz` and `route-mount` guards see the new routes as rows of their matrices.

## Endpoints

Headers (`Idempotency-Key`, `If-Match`), problem codes and the multipart cover contract follow today's `admin/projects` controller.

| Method + path                                                 | Purpose                                            | EARS             |
| ------------------------------------------------------------- | -------------------------------------------------- | ---------------- |
| `GET /v1/admin/materials`                                     | list with search and kind / status filters         | EARS-7           |
| `POST /v1/admin/materials` · `PATCH /v1/admin/materials/{id}` | create / edit fields, author, partner, cover, body | EARS-1, 2, 5, 19 |
| `GET /v1/admin/materials/{id}`                                | detail + ETag                                      | EARS-1           |
| `POST /v1/admin/materials/{id}/publish`                       | publish with the requirement set                   | EARS-4           |
| `POST /v1/admin/materials/{id}/unpublish`                     | back to draft, remove the feed entry               | EARS-6           |
| `GET /v1/public/feed`                                         | feed page                                          | EARS-9           |
| `GET /v1/public/materials/{slug}`                             | reading page                                       | EARS-11          |

Every admin route: `roles: [platform_admin]`, the MFA admin session, CSRF, `revalidate: "live"` on writes (EARS-8). No admin endpoint writes `feed_entries` directly.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: create
  draft --> published: publish [title, body text, column expert published] / write feed entry
  published --> published: edit [title, body text kept] / rewrite feed entry
  published --> draft: unpublish / remove feed entry
```

## UI composition

### Academy — rail and card (canvases, approved by the owner at Stage A on 2026-11-11, #3516 comment 6796895267)

| Surface                | Canvas → state                                                                                                                                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Feed card              | `unit-feed-card.dc.html` — `source` = «академия» (news) / «колонка» (column), `media` = «картинка» / «нет», `partnerMark` = «нет» / «есть» («Партнёрский материал · <партнёр>», EARS-19), `skeleton` | The other `source` values (telegram, vk, rutube, vk-видео, дзен) and `media` = «видео» with duration are later slices. Hover presses the shadow `--shadow-lg` → `--shadow-md`, focus shows `--shadow-focus`; the `data-link` text underline is a canvas-runtime artefact and is **not** built (design-source README row). Own cards link in the same tab; the date is day + month in Moscow time, year appended when not current (Lead decision 10).                                                                                                                                                                                                                                                                                                                                                                           |
| Home rail              | `academy-home.dc.html` section «Новости, блог и видео», `scope` = «срез 1», `railPosition` start / scrolled, `data` norm / load / empty / err                                                        | Desktop slot `clamp(260px, …/4.5, 340px)`; the cards take one row in feed order and two rows filled by column only when even the two-row grid overflows the rail's measured content box (the canvas draws no few-items state; first-page placeholders keep two rows); phone one row, slot ≈ 1/1.25 of the viewport; ← / → move one page of whole visible columns snapped to a column start, the last page ending with the last column at the right gutter (arrow keys move one card); ← / → are `Button variant="outline" size="icon"` with the canvas `aria-label`s and `aria-controls="feed-rail"`; the rail is `role="region"` `aria-roledescription="лента"` with the canvas label; drag only for a mouse; live region texts from the canvas. Placement after the events block follows the canvas order (Lead decision 9). |
| Rail next-page failure | **not drawn** — the trailing «Повторить» slot of EARS-15                                                                                                                                             | Composed from the error block of the rail's first-page error (canvas `data = err`) sized as one slot; a Stage-A item of the rail package.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Academy — reading page (canvas, Stage A approved)

`design-source/academy-material.dc.html` was drawn by the owner on 2026-10-29 from its Claude Design prompt [#3403 comment 6487221951](https://github.com/doctor-school/ds-platform/issues/3403#issuecomment-6487221951) (prompt 2) and vendored into `design-source/` (#3403); the owner approved it at Stage A on 2026-11-04 ([#3514 comment 6624381206](https://github.com/doctor-school/ds-platform/issues/3514#issuecomment-6624381206)). `MaterialArticle` (`packages/design-system`) is built from it and mounted by `/materials/{slug}` and by the admin preview; the body goes through `RichTextContent` from the Rich-text body package. The canvas switches: `state` обычное / загрузка / ошибка (the read error with «Повторить»), `kind` новость / колонка эксперта (the column's byline is the expert's full name), `cover` есть / нет (the cover is the only image of the page), `length` длинный / короткий (the long body carries every allowlisted node), `partnerMark` нет / есть («Партнёрский материал · <партнёр>» under the byline — EARS-19 projects the partner on the material read, EARS-12 renders the mark on the page), with `signedIn` and `dark`. The quote's attribution line on the canvas is sample content; slice 1 builds no attribution node — an editor writes the attribution as an ordinary paragraph (EARS-2, Lead decision 23). Not drawn: the not-found state — an unknown or unpublished address renders the existing Academy not-found page, so the page has no not-found state of its own (EARS-12) — and the admin preview banner «Предпросмотр — материал не опубликован» (EARS-3), approved-non-canvas (lead decision 2026-10-29): an info `Alert` above the same `MaterialArticle`. The route has no route-level loading state: a loading boundary would start the streamed response with 200 before the read decides, so a draft, unknown or non-public address could no longer answer 404 (EARS-12). The canvas `state` = загрузка is built in `MaterialArticle` (a busy status with the skeleton) and is not mounted by the route; the page renders once the read has answered.

### Admin (approved-non-canvas; the editor at Stage A)

| State                | Composition                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `material-list`      | «Материалы»: `AdminDataList` (title, kind, status, first published, author) with search, kind and status filters, «Новый материал»; `EmptyState` when none; the mark «Не на сайте: эксперт не опубликован» on a published column with an unpublished expert                                                                                                              |
| `material-form`      | full-page form: «Вид» (radio «Новость» / «Колонка эксперта»), «Заголовок», «Автор» (text, news) or «Эксперт» (`Combobox` over non-retired experts, column), «Партнёр» (optional `Combobox` over non-retired 032 organisations, clearable; EARS-19), «Обложка» (012 media slot on `MediaDropzone`), «Текст» (`RichTextEditor`); «Сохранить»; field errors at their fields |
| `material-editor`    | `RichTextEditor` toolbar: H2, H3, bold, italic, bulleted list, numbered list, quote, link (dialog with URL field), undo / redo; keyboard shortcuts; **the one element outside the admin Stage-A baseline (012 EARS-18) — its look goes to the owner at Stage A as that element alone** (PRD Flows step 1)                                                                |
| `material-preview`   | «Предпросмотр» opens a full-screen `Sheet` rendering `MaterialArticle` from the form state with the banner «Предпросмотр — материал не опубликован»                                                                                                                                                                                                                      |
| `material-lifecycle` | «Опубликовать» (refusal lists the missing items at their fields); «Снять с публикации» with an `AlertDialog`; status badge «Черновик» / «Опубликован» with the first-publish date                                                                                                                                                                                        |
| `material-conflict`  | a stale `If-Match` save shows the reload notice of the 012 forms                                                                                                                                                                                                                                                                                                         |

## Room for network connectors (US-10)

Slice 1 builds no connector and no source list, and nothing in it waits for one. Slice 2 builds the shared parts every network slice reuses — the `feed_sources` table and the admin source list (US-3), the `hidden_at` hide action (US-5), the switched-off mark on entries and the external `post` card opening in a new tab (US-7) — together with the first connector, Telegram («Slice 2 — Telegram channel connector» below); slice 3 adds VK the same way («Slice 3 — VK connector» below), with a referenced preview and the first new card kind since slice 1 (`video`). Each later network slice adds, extending the shared parts only where its platform needs it (a `Select` option, an address rule, a card source), one `feed_source_platform` value, a `<platform>.feed-source.ts` writing `feed_entries` rows of its platform from the platform's documented push or read path (research §§2–4: VK Callback API, RuTube channel list after written confirmation, Dzen only with permission or by the reverse RSS path), its card fields, and a copied preview where the platform's links expire or a referenced one where storing is forbidden (VK Rules §1.6). The rail and the card render by `kind`, so a new kind is a new card variant in `FeedCard` and nothing else.

## Retention

Materials and their feed entries are editorial content, not personal data (an expert's name is a published directory field, an author line is a byline): they are retained rows kept for as long as the platform exists, with no time limit — the 012 «nothing is physically deleted» convention; an unpublished material stays a draft in the admin. A replaced cover is removed from storage by the 012 `media_cleanup_jobs` path. No row in the ADR-0009 retention matrix is needed (no PD table). The retention of network card data is set by each network slice together with its storage (PRD); Telegram: «Retention (slice 2)»; VK: «Retention (slice 3)».

## Dependencies

- **012 experts directory and media** — on `main`; columns reference `experts` and read their status and name at read time, covers reuse the media services; nothing is written into 012. No edge.
- **047 `platform_admin` and the admin session with the second factor** — on `main`. No edge.
- **Canvas `academy-material.dc.html`** — drawn by the owner and vendored 2026-10-29 (#3403); the owner approved it at Stage A on 2026-11-04 (#3514), so it gates no package.
- **031 expert page** — the author link waits for it; slice 1 has no link, so no edge.
- **032 slice 1, organisation registry (#3492, its head EARS Issue)** — the partner of EARS-19 references `organisations` and reads its status and name rule. External `blocked_by` #3492 on **Materials authoring** (the FK and the form field), **Public reads** (the projection) and **Feed card and home rail** (the mark renders a projected partner); Rich-text body and Reading page carry no edge — the Reading page renders the partner that Public reads project.
- **Own materials stay** — slice 1 proceeds on the owner's preliminary yes («Предварительно да») recorded in the PRD «Open questions»; a later reversal would remove own materials, not change this design.
- **029 home re-layout** — consumes the rail section as built; 048 places it in today's home (EARS-14), so 029 moves it, never re-implements it.

## Delivery slices

```mermaid
flowchart LR
  O[032 registry #3492<br/>external] --> A
  O --> R
  O --> H
  B[Rich-text body<br/>EARS-2] --> A[Materials authoring<br/>EARS-1,4,5,6,7,8,19]
  A --> R[Public reads<br/>EARS-9,10,11,19]
  R --> P[Reading page<br/>EARS-3,12,17]
  B --> P
  C[canvas academy-material<br/>Stage A approved] -.-> P
  R --> H[Feed card and home rail<br/>EARS-13,14,15,16,19]
  A --> J[Browser journeys<br/>EARS-18, V-9, V-10]
  P --> J
  H --> J
```

- **Rich-text body** first: the form, the API validator and the renderer all consume its contract.
- **Materials authoring** carries the migration, the admin endpoints and the admin screens together, so no release has tables without their writer.
- **Materials authoring**, **Public reads** and **Feed card and home rail** also wait for the 032 registry (#3492), whose `organisations` table the partner references.
- **Public reads** depend only on the tables; **Feed card and home rail** and **Reading page** depend on the reads; the reading page is built from its Stage-A-approved canvas; the journeys close the slice.

The PRD's later slices (2 Telegram, 3 VK / VK Видео, 4 RuTube, 5 Dzen) follow this one, each adding its connector per «Room for network connectors»; slice 2: «Delivery slices (slice 2)»; slice 3: «Delivery slices (slice 3)».

## Lead decisions

The PRD's _agent-proposed — UNCONFIRMED_ items, specified as the PRD writes them (030 / 032 precedent), plus the design choices made here:

1. **Field set** (PRD Flows step 1, UNCONFIRMED): kind (news / expert column), title, text, optional cover, author line; a column's author is an expert chosen from the 012 directory, a news item's author line is optional free text (EARS-1).
2. **Empty-rail copy** (PRD branch, UNCONFIRMED): the canvas `academy-home.dc.html` `data = empty` text «Записей пока нет.» / «Здесь появятся новости Академии и публикации из наших соцсетей.» replaces the copy the PRD carried from the old «Новости и блог» block — the rail canvas is now drawn, and a canvas default is the decision (EARS-16).
3. **Error copy** (PRD branch, UNCONFIRMED): «Не удалось загрузить новости.» with «Повторить», as in the canvas `data = err` (EARS-16).
4. **No feed on the doctor storefront and no «all news» archive** (PRD out of scope, UNCONFIRMED): the doctor host has no route, no rail and no contract import (EARS-17); the rail is the only list of materials.
5. **Unpublish returns to draft**: no separate «retired» state for a material; a re-published material keeps its first date (EARS-6).
6. **Body is an allowlisted ProseMirror document, never HTML**: one allowlist shared by editor, API and renderer; no sanitiser, no `dangerouslySetInnerHTML` (EARS-2, EARS-12).
7. **No images or embeds inside the body in slice 1**: the cover is the only image; inline images would need the media pipeline per image and are not in the PRD's field set.
8. **The feed is one store of entries (`feed_entries`) from slice 1**, written by the own-materials source in the change's transaction and read by the public feed read with only the directory records it references, so a network slice adds rows of its platform and changes nothing here (EARS-10, US-10).
9. **The rail sits after the events block of today's Academy home**, the canvas order; 029 owns its final placement (EARS-14).
10. **Card date** = first publication instant, day + month in Moscow time, year added when not the current year (EARS-13).
11. **No write into 012; a column is public only while its expert is published, judged at the read.** The feed and material reads join the column's expert and exclude it while the expert is not published, and the card's author line is the expert's current «Фамилия И. О.» composed at the read (Lead decision 21); the column is marked in the admin list and returns when the expert is published again. The edit re-check of EARS-5 therefore leaves out the expert's published state: an edit of a published column whose expert is unpublished is accepted, and the column stays hidden by the read-time rule until the expert returns — otherwise every edit of such a column would be refused with 409 and the only exit would be to unpublish it. No `shown` flag exists and `apps/api/src/taxonomy/experts.service.ts` is untouched (EARS-7, EARS-9, EARS-10, EARS-11).
12. **Partner mark is in slice 1**: the vendored canvas and the PRD acceptance line carry it — the canvas `design-source/unit-feed-card.dc.html` prop `partnerMark` («Партнёрский материал · <партнёр>») and the PRD acceptance line «Every card has the common card shape (…, partner mark)» — so leaving it out would contradict them. The partner is an optional reference to the 032 registry, marked only while the organisation is published with its name rule on (EARS-19); the packages carrying it are `blocked_by` #3492.
13. **Next-page failure** keeps the loaded cards and offers «Повторить» in a trailing slot — not drawn on the canvas, a Stage-A item of the rail package (EARS-15).
14. **Reading-page canvas is the look**, not invented from prose: the page's behaviour is in EARS-12, its look is the vendored `academy-material.dc.html`, approved by the owner at Stage A on 2026-11-04.
15. **Capability row is registered with this design spec**, as the PRD says: «Materials feed (feed card + home rail + reading page, 048)» in `capability-ownership.md`, status «Spec 048 slice 1; implementation Issues to follow»; each implementation PR keeps it in step with the files it lands.
16. **Body bounds**: 60 000 characters of text, nesting depth 6 (block levels below `doc`), 2 000 nodes, links ≤ 2048 characters (EARS-2).
17. **Page sizes from the canvas**: first page 12, then 8 on a desktop and 6 on a phone; placeholders 10 / 3 for the first load (EARS-15, EARS-16).
18. **Retention**: materials and entries are retained editorial rows with no time limit; no PD retention-matrix row (Retention).
19. **US-1 field set gains the partner**: partner — optional, from the 032 registry; the PRD's acceptance line requires the mark (EARS-19).
20. **Partner is never a publish requirement and never hides a material**: a material without a visible partner stays public and simply shows no mark (EARS-19).
21. **Column source line is «Фамилия И. О.»**: every column card of `unit-feed-card.dc.html` and `academy-home.dc.html` shows the abbreviated form («Страхов М. А.»), and a canvas is the decision; 012 stores the name parts (`family_name`, `given_name`, `patronymic`), so the feed read builds the form from them at the read through the shared formatter `expertShortName` in `packages/schemas/src/taxonomy/taxonomy.schema.ts`, beside `expertDisplayName`; the reading page keeps the full display name (EARS-9, EARS-11, EARS-13).
22. **Partner mark on the reading page is built**: the owner drew it under the byline of `design-source/academy-material.dc.html` (`partnerMark`), so the reading page shows «Партнёрский материал · <name>» while the material read carries `partner` and no mark otherwise — EARS-19 projects the partner, EARS-12 renders it, in the **Reading page** package (EARS-12, EARS-19).
23. **No quote attribution node in slice 1**: the canvas `<footer>` cite inside the long body's quote is sample content; the EARS-2 allowlist keeps block quotes without a citation node or attribute, and an editor writes the attribution as an ordinary paragraph (EARS-2, EARS-12).

## Slice 2 — Telegram channel connector

Requirements: [`048-requirements-en.md`](./048-requirements-en.md) «Slice 2 — Telegram channel connector» (EARS-20…EARS-37) · PRD «Delivery slices» item 2, US-3, US-4, US-5, US-7, US-10 · Research [`048-platform-access-research.md`](./048-platform-access-research.md) §1 · Egress: ADR-0011 §2.2 channel #10. The slice-2 delta from today is in «Current behaviour → replacement delta» above.

### Placement (slice 2)

- **Schema** `packages/db/src/schema/materials.ts` gains `feed_sources`, `feed_entry_messages`, the enum values `feed_source_platform = telegram`, `feed_entry_kind = post`, the enum `feed_source_status` and the slice-2 columns of `feed_entries`; one forward migration in `apps/api/drizzle/` with the 010 audit triggers on `feed_sources` and on the hide columns of `feed_entries`.
- **API** in `apps/api/src/materials/`: `feed-sources.admin.controller.ts` + `feed-sources.service.ts` + `feed-sources.repository.ts` (EARS-20…EARS-23, EARS-32); `telegram/telegram-bot-api.client.ts` — the only code that calls `api.telegram.org` (ADR-0011 channel #10), with its types `telegram-bot-api.types.ts` and the test double `telegram-bot-api.fake.ts`; `telegram/telegram-config.ts` (the bot token); `telegram/telegram-update-poller.service.ts` — the long poll of `getUpdates`, its single-instance lock and its backoff — with `telegram/telegram-update-cursor.repository.ts` over the `telegram_update_cursor` offset table, and `telegram/telegram-update.schema.ts` (EARS-24, EARS-25); `telegram/telegram-post-mapping.ts` — the mapping (EARS-26…EARS-28) — and `telegram/telegram.feed-source.ts` — the writer of Telegram entries, the only writer of Telegram rows of `feed_entries` through `feed-entries.repository.ts`; `telegram/telegram-preview.service.ts` with its `@Cron` retry (EARS-29); `telegram/telegram-source-check.service.ts` with its hourly `@Cron` (EARS-31); and `telegram/telegram-history-import.command.ts` (EARS-30) — a committed one-off operator command (AGENTS.md §6: a one-off action needs no new subsystem) whose entry `telegram/telegram-import-history.main.ts` (arguments in `telegram/telegram-import-history-cli.ts`) compiles into the api image's `dist/` and runs in a one-off container of the api service with the export folder mounted read-only: `docker compose run --rm --no-deps -v <export folder>:/export:ro api node dist/materials/telegram/telegram-import-history.main.js --source t.me/<address> --export /export/result.json` (on a workstation `pnpm --filter @ds/api telegram:import-history -- …`). The public feed read gains the `post` member and the two row-local predicates; `public-materials.controller.ts` is unchanged.
- **Contract** `packages/schemas/src/materials/feed.ts` gains `FeedPostCardSchema` in the `FeedCardSchema` union (the `news` and `column` members untouched); `feed-source.ts` (admin source list, address normalization, status reasons, the posts list).
- **Admin** `apps/admin/app/materials/sources/page.tsx` («Источники») and `apps/admin/app/materials/sources/[id]/page.tsx` («Публикации»), reached from the «Материалы» section; no new navigation entry beyond the section (EARS-23).
- **Design system** the `post` variant of `FeedCard` (`packages/design-system/src/blocks/feed-card.tsx`); `FeedRail` is unchanged.
- **Storefront ownership** (ADR-0016 §8): `feed_sources` and `feed_entry_messages` are admin-only; Telegram rows of `feed_entries` are `academy`. `apps/doctor` stays without any of it (EARS-17).

### Data model (slice 2)

```mermaid
erDiagram
  FEED_SOURCES ||--o{ FEED_ENTRIES : "brings in"
  FEED_ENTRIES ||--|{ FEED_ENTRY_MESSAGES : "is made of (Telegram)"
  FEED_SOURCES {
    uuid id PK
    enum platform "telegram (slice 2)"
    text address "lowercase public username; UK with platform"
    bool enabled
    bigint telegram_chat_id UK "nullable; bound by the source check or the first matching update"
    enum status "unchecked|ok|failing"
    text status_reason "nullable; one of the fixed reason codes"
    timestamptz checked_at "nullable"
    int version
    timestamptz updated_at
  }
  FEED_ENTRIES {
    uuid feed_source_id FK "nullable; set for network entries"
    text media_group_id "nullable; UK with feed_source_id"
    int duration_seconds "nullable; video posts"
    text preview_file_id "nullable; Telegram file_id awaiting a copy"
    text preview_file_unique_id "nullable; detects a changed medium on edit"
    enum preview_state "nullable: pending|done|failed"
    int preview_attempts
    bool source_off "mirror of the source's enabled = false"
    timestamptz hidden_at "nullable"
  }
  FEED_ENTRY_MESSAGES {
    uuid feed_source_id PK
    bigint message_id PK
    uuid feed_entry_id FK "ON DELETE CASCADE"
  }
```

- **A Telegram entry** is a `feed_entries` row with `source_platform = telegram`, `kind = post`, `feed_source_id` set, `title` holding the post text of EARS-26 (the column the ER of slice 1 already describes as «card title or first lines»), `image_ref` the copied preview (EARS-29), `image_url` null, `source_name` «BBM Academy · Telegram», `partner_organisation_id` null, `href` `https://t.me/<address>/<smallest message id>`, `published_at` the post's `date`. `source_ref` is `<feed_source_id>:<smallest message id>`, keeping slice 1's unique `(source_platform, source_ref)`.
- **`feed_entry_messages` is the dedup key.** Every Telegram message id that went into an entry — one for a single post, each part of an album — is a row keyed `(feed_source_id, message_id)`. The poller upserts through it, an edit finds its entry through it, and the import skips any message id it already holds (`ON CONFLICT DO NOTHING`), so a re-run, a refetched update and a polled post can never meet as two entries (EARS-25, EARS-27, EARS-28, EARS-30). An album is found by `(feed_source_id, media_group_id)` unique.
- **Row-local public predicate.** The feed read adds `hidden_at IS NULL AND NOT source_off` to the slice-1 predicate. `source_off` is written onto every entry of the source in the transaction of «Выключить» / «Включить» and `href` is rewritten in the transaction of an address change, so the read joins nothing beyond what EARS-10 names and never touches `feed_sources` — the same write-side denormalization slice 1 applies to own materials (EARS-10, EARS-22, EARS-33). Index `feed_entries (feed_source_id, published_at DESC)` serves «Публикации» and the bulk mark.
- **CHECKs**: `(source_platform = 'academy') = (feed_source_id IS NULL)`; `kind = 'post'` only for a network platform; `duration_seconds IS NULL OR duration_seconds >= 0`. Every FK is `ON DELETE RESTRICT` except `feed_entry_messages.feed_entry_id`. `feed_entries.image_ref` of a Telegram entry uses the slot already registered in the 012 media-slot registry by slice 1, so no sweep deletes a preview a card still references; a preview replaced on edit is queued on `media_cleanup_jobs`.
- **Address** is the normalized public username (EARS-21). The channel's Telegram id is bound by the source check — `getChat(@<address>)`, run at once on add and hourly after, binds the returned `id` when the returned `username` equals the address ignoring case — or else on the first update whose `chat.username` equals it; the import refuses a source with no bound id (EARS-30, EARS-31); from then on the id decides, so a channel rename keeps delivering and the source check reports «Адрес канала изменился на t.me/<имя>» until the administrator edits the address, which rewrites `href` (EARS-21, EARS-31). An address edit clears the bound id in the same transaction while the source has no entries, hidden ones included, so a mistyped address that named another real channel is corrected by the edit and the check run at once binds the right one; a source with entries keeps its bound id.

### Long poll (EARS-24, EARS-25)

The production and stage hosts sit in the RF hosting network, which Telegram cannot open a connection to (a webhook delivery never arrives, #4165), while the reverse direction — the API calling `api.telegram.org` — works. So the API fetches the updates itself with `getUpdates`; there is no inbound Telegram route.

```mermaid
sequenceDiagram
  participant L as telegram-update-poller
  participant DB as Postgres
  participant TG as Telegram Bot API
  participant S as telegram.feed-source
  participant P as telegram-preview.service
  L->>DB: pg_try_advisory_lock (dedicated session); not taken → wait 30 s, retry
  L->>TG: getMe (bot id), deleteWebhook(drop_pending_updates=false) — first poll only
  loop while the token is set and the module runs
    L->>DB: next_offset of the bot (telegram_update_cursor)
    L->>TG: getUpdates(offset, timeout=50, allowed_updates=[channel_post, edited_channel_post])
    alt timeout / network error / Telegram error
      L->>L: wait 1 s, 2 s, 4 s … capped at 60 s; retry from the same offset
    else 409 (a webhook is set)
      L->>TG: deleteWebhook; retry
    else updates (in update_id order)
      L->>DB: polled_at = now
      L->>S: receive(update)
      alt database failure
        S-->>L: throw → offset not advanced, backoff, refetch (the writes are idempotent)
      else written / dropped (logged: update_id, chat id, message_id, reason)
        L->>DB: next_offset = update_id + 1
        L->>P: copy preview when pending (bounded 10 s)
        P->>TG: getFile(file_id) → GET /file/bot‹token›/‹path›
      end
    end
  end
```

- **One poller at a time.** Only the HTTP server process polls: `listenApiServer` (`apps/api/src/api-application.ts`, called by `main.ts`) starts the loop, so a one-off command that boots the same module graph with `NestFactory.createApplicationContext` (the history import, the reconcile, break-glass, superadmin and presence-export commands) never calls Telegram. The poller takes a session-level Postgres advisory lock (`pg_try_advisory_lock(hashtextextended('telegram-update-poller', 0))`) on its own `pg.Client` connection outside the request pool, so polling takes none of the `DATABASE_POOL_MAX` request connections; a second API instance does not get it and retries every 30 seconds, so it takes over when the holder stops or its connection is lost (a lost connection releases the lock with it). On module destroy the loop is aborted, cutting the pending long poll short (its log line reads `aborted` at info level, not a timeout warning); a stop is honoured between two updates of a batch, so shutdown waits for the update in hand only; then the lock connection is closed. Every query on that connection is also bounded on the client, 5 seconds past `statement_timeout`, and both ends probe it with TCP keep-alive, and the server gives up unacknowledged data on it after 60 seconds (`tcp_user_timeout`), so a lock connection that died without a reset cannot stall the poller (the request pool its other queries use has no such bound). When a query on the held lock hangs or fails, the poller writes one `telegram_poller_lock_lost` line, closes the connection within 2 seconds and takes the lock again; a query that hangs or fails while taking the lock is logged as `telegram_poll_failed` and retried after the backoff.
- **Offset.** `telegram_update_cursor` (`bot_id` primary key, `next_offset`, `polled_at`, `failing_update_id`, `failing_since`) keeps one row per bot, so a restart resumes where the last processed update ended, and a token of another bot starts its own row. The offset passes an update only after `receive` returns — written or deliberately dropped — so a crash or a database failure leaves the update to be fetched again; Telegram confirms the updates below the offset and keeps the rest for 24 hours ([getUpdates](https://core.telegram.org/bots/api#getupdates)). `polled_at` is the time of the last answered `getUpdates`. A processing failure records the update id and, on its first failure only, `failing_since`; the offset passing that update clears both. The update is never skipped — a failure that does not clear (a poison update) holds the channel, and the source check reports it after an hour (EARS-31) so an administrator sees it before Telegram's 24-hour retention runs out. The source check reads `polled_at` and `failing_since`.
- **Timeouts and retries.** The long poll asks Telegram to wait up to 50 seconds and gives the HTTP call 65 seconds; the file download gives each attempt the 10-second timeout of the client and makes up to 3 attempts. The idempotent reads (`getMe`, `getChat`, `getChatMember`, `getFile`, `deleteWebhook`) give each attempt 1.5 seconds and make up to 8 attempts. Only a timeout or network error is repeated, after a pause of at most 250 ms taken from the failed attempt's unused time, and each attempt is logged as its own call. From the RF hosting about 43 % of short calls to `api.telegram.org` get no answer, while a fresh connection usually does, in about 150 ms (#4472, #4173). Once the attempts are used up (12 seconds at most for a read), the failure stands. An answer, a redirect included, is never retried. A failed or timed-out call is retried from the same offset after 1, 2, 4 … seconds, capped at 60 seconds, and the backoff resets on the first answered call — egress from the RF hosting to `api.telegram.org` drops a share of connections (#4159), so a lost call is routine, not an incident.
- **Webhook exclusion.** `getUpdates` and a webhook are mutually exclusive (`getUpdates` answers `409` while a webhook is set), so the poller calls `deleteWebhook` with `drop_pending_updates` = false before its first poll and again on a `409`; the updates Telegram queued for a webhook stay and are fetched.
- The source match, the binding of `telegram_chat_id` and the entry write run in one transaction under the lock of the source row, so a concurrent switch-off, re-address or source check cannot interleave with a processed update.
- Each environment has its own bot (production: the BBM Academy bot; stage: a test bot in a test channel), so no two environments compete for one bot's updates.

### Post mapping (EARS-26…EARS-28)

| Telegram content                                                                                                    | Card                                                                                                                     | Reason                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `text` (with or without a link preview)                                                                             | `post`, text from `text`, no image                                                                                       | the canvas post card                                                                                                     |
| `photo` (+ `caption`)                                                                                               | `post`, text from `caption`, preview = largest `PhotoSize` ≤ 1280 px wide                                                | the canvas `media` = «картинка»                                                                                          |
| `video` (+ `caption`)                                                                                               | `post`, text from `caption`, preview = `video.thumbnail`, `duration` = `video.duration`; the video file is never fetched | the canvas `media` = «видео»; ToS §4.3, PRD «no video files»                                                             |
| album (`media_group_id`, photos / videos)                                                                           | one `post`: text from the captioned part, preview / duration / permalink from the smallest message id                    | Telegram shows an album as one post; one card per post                                                                   |
| forward (`forward_origin` set)                                                                                      | dropped                                                                                                                  | the card would attribute another author's post to «BBM Academy · Telegram»; only the official account's own posts appear |
| poll, sticker, animation, audio, voice, document, location, venue, contact, dice, game, story, paid media, giveaway | dropped                                                                                                                  | no card field carries them, and none is a material of the feed                                                           |
| service message (pinned, title / photo change, …)                                                                   | dropped                                                                                                                  | not a publication                                                                                                        |
| no text and no image                                                                                                | dropped                                                                                                                  | nothing to show                                                                                                          |

- **Text**: `text` / `caption` with its entities ignored (bold, links and custom emoji degrade to their plain text), whitespace collapsed, cut at the last word boundary within 500 characters plus «…». The card clamps it to the lines it holds; the full post is one tap away on `t.me`.
- **Date**: `date` (unix seconds) → `published_at`; `edit_date` never moves it. **Permalink**: `https://t.me/<address>/<message_id>` — the documented post-widget form `data-telegram-post="<channel>/<id>"` ([Post widget](https://core.telegram.org/widgets/post)); the Bot API returns no URL field.
- **Not stored**: `author_signature` (a staff member's name — personal data under ADR-0009, not needed by the card), `from` / `sender_chat`, entities, reactions, views and the raw update.
- **Edits** (`edited_channel_post`, «a new version of a channel post that is known to the bot and was edited», [Update](https://core.telegram.org/bots/api#update)) rewrite text and, when `file_unique_id` of the edited part's medium changed, the preview; `published_at`, `hidden_at` and `source_off` are kept. An album part whose caption is edited to empty keeps the entry's text.
- **Deletions** have no update for channels (the Update object carries no channel deletion field; `deleted_business_messages` concerns business accounts only), so a deleted post is hidden by the administrator (EARS-32) — the known limit of the requirements.

### Preview (EARS-29)

- `getFile(file_id)` → `https://api.telegram.org/file/bot<token>/<file_path>`; «bots can download files of up to 20MB in size» and «the link will be valid for at least 1 hour» ([getFile](https://core.telegram.org/bots/api#getfile)) — so the image is copied, never linked. The 20 MB cap is read from the `file_size` that `getFile` returns, and a file over it is refused before the download; the download itself also caps the body at 20 MB, since `file_size` is optional.
- The download goes through the 012 `still-image-normalizer` (WebP, bounded dimensions) into object storage under a server-generated key; `image_ref` is signed at the read like an own cover.
- A failure leaves `preview_state = pending`; a `@Cron` every 10 minutes retries pending previews (a fresh `getFile` each time, since `file_id` stays valid). After the n-th failed attempt (counted in `preview_attempts`) the next one waits `min(10·2^(n-1), 240)` minutes from the row's `updated_at` — no separate backoff column; after 11 attempts (at least 25 hours of retries) the entry is set `failed`. The card shows its no-image layout meanwhile.

### Source check (EARS-31)

Hourly (`@Cron`) and on add / edit / switch-on, for each switched-on Telegram source:

| Check (Bot API)                                                                                                       | Failing reason                                |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| token not configured                                                                                                  | «Telegram не подключён на сервере»            |
| `getChat` (bound id, else `@address`) errors                                                                          | «Канал не найден или бот не добавлен в канал» |
| `getChatMember(chat, getMe().id).status` ∉ {administrator, member}                                                    | «Бот не состоит в канале»                     |
| `getChat.username` ≠ address                                                                                          | «Адрес канала изменился на t.me/<имя>»        |
| no `getUpdates` answered within the last hour (`polled_at`), or one update failing for over an hour (`failing_since`) | «Telegram не может доставить новые посты»     |
| timeout / network error                                                                                               | «Telegram недоступен»                         |

The check writes `status`, `status_reason` and `checked_at` of the source and, while `telegram_chat_id` is null, binds it from `getChat(@<address>)` when the returned `username` equals the address ignoring case (EARS-31), so a source added under EARS-21, which runs the check at once, is bound before any import; Telegram's own error text goes to the log, not to the admin. The rows are checked in the table's order and the first failing one is the reason, except «timeout / network error», which is the reason as soon as any call has failed that way in every attempt or was answered with a redirect. Cases the table does not name map as follows: `getMe` refused by Telegram (the token is not accepted) → «Telegram не подключён на сервере»; `getChatMember` refused → «Бот не состоит в канале»; the channel has no public username any more → «Канал не найден или бот не добавлен в канал». The admin-requirement question is answered in «Lead decisions (slice 2)» item 5.

### One-off history import (EARS-30)

```mermaid
sequenceDiagram
  participant O as operator
  participant C as telegram-history-import.command
  participant DB as Postgres
  participant ST as object storage
  O->>C: run --source t.me/bbmacademy --export <dir>/result.json
  C->>C: parse whole file (Zod over the fields used); type is a channel; source has a bound id; export id matches it
  alt invalid, unlisted or unbound source, or another channel
    C-->>O: exit 1 with the reason, nothing written
  else valid
    loop each message (date order)
      C->>C: map (EARS-26): skip service, forward, no-text, other content
      C->>DB: BEGIN, lock the source row (as the poller does), skip if the message id is held
      C->>DB: INSERT feed_entries (source_off from the source, hidden_at null) and its feed_entry_messages row, COMMIT
      C->>ST: after the commit, normalize and store the exported photo / thumbnail file (when present)
    end
    C-->>O: read / written / skipped-existing / skipped-media-no-text / dropped-by-reason / previews-failed
    Note over C,O: a source deleted mid-run stops the run: exit 1 with the reason, entries already committed stay
  end
```

- **Input**: the official Telegram Desktop «Export chat history» in the machine-readable JSON format, with photos (and video thumbnails) selected, made by a channel administrator. No official document describes the export schema, so the shape is fixed from the open-source writer itself, Telegram Desktop v7.4.4 (commit `bf4f714`): a single-chat export is one object whose `name`, `type` and `id` precede `messages` ([`JsonWriter::writeDialogStart`](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L2956-L3001)); a channel's `type` is `public_channel` or `private_channel` (`TypeString`, same lines); `id` is written as `PeerToBareId(peerId)`, the 48-bit bare channel id with no Bot API `-100` prefix ([`export_data_types.cpp` L227-L229](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/data/export_data_types.cpp#L227-L229), mask `kChatTypeMask = 0xFFFFFFFFFFFF` in [`data_peer_id.h` L110](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/data/data_peer_id.h#L110)), so the import compares `-(10^12 + id)` with the source's bound Bot API id. Per message ([`SerializeMessage`](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L1527-L1567)): `id`; `type` is `message`, `service` (any service action) or `unsupported` (then only `id` and `type` are written); `date_unixtime` is the Unix time as a **string** of digits ([`SerializeDateRaw`](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L86-L88)); `text` is a string or an array of plain strings and `{ type, text, … }` pieces, with `text_entities` beside it ([`SerializeText`](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L161-L230), [L2334-L2337](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L2334-L2337)); `photo` is the photo's path relative to `result.json`, or a «(File not included…)» / «(File unavailable…)» note when the file was not exported ([`pushPath` / `pushPhoto`](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L1655-L1686)); a document writes `file`, `thumbnail` (only when the document has a thumbnail), `media_type` (`video_file` for a video; `sticker`, `video_message`, `voice_message`, `animation`, `audio_file` otherwise; none for a plain file) and `duration_seconds` as a number ([L2128-L2166](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L2128-L2166)); `forwarded_from` is written on every forward — the source's name, or `null` for a hidden sender ([L2099-L2112](https://github.com/telegramdesktop/tdesktop/blob/bf4f714036f21c750d535dab199c811b3f9bfdd4/Telegram/SourceFiles/export/output/export_output_json.cpp#L2099-L2112)); polls, contacts, locations, venues, games, invoices, giveaways, to-do lists and paid media write their own fields (`poll`, `contact_information`, `location_information`, `place_name`, `game_title`, `invoice_information`, `giveaway_information`, `giveaway_results`, `todo_list`, `paid_stars_amount`) and a rich message writes `rich_message` instead of `text`. The import validates exactly these fields (Zod) over the whole file and maps a forward, a service or `unsupported` message, any `media_type` but `video_file`, a plain file and any of those content fields onto the drop reasons of EARS-26. What code cannot settle is the content of a given channel's real export; the export made at rollout is therefore validated fail-closed by the command itself — a file that does not match this shape exits non-zero with its reason and nothing written.
- **Albums**: the export carries no `media_group_id` — the writer serializes no grouped id for a message (`SerializeMessage`, above: no such field is written); the import keeps only messages that carry text, so an album imports as its captioned message with that message's own medium as the preview. A media-only message — an album part or a single photo or video with no caption — is skipped and counted on its own line of the totals (requirements Constraints, known limit).
- **Previews**: the exported photo, or a video's exported `thumbnail`, is read from the export folder (a path leaving that folder, also through a link inside it, is refused), held to the 20 MB bound of EARS-29 and normalized and stored like a Bot API preview, with no Bot API call. With no `file_id` to fetch again there is no retry: a missing, unreadable or non-image file leaves the entry in its no-image layout and is counted as a failed preview.
- **Unbound source**: the channel comparison needs the source's bound id; a source whose check has not yet bound it (Telegram was unreachable at the add) is refused with «the source has no bound Telegram id; run the source check (EARS-31)», never imported unchecked. Each write re-reads the bound id under the source row lock, so a run during which an address edit changed it stops.
- **Idempotency**: every write goes through `feed_entry_messages`; a held message id is skipped, so a re-run, an overlap with polled posts and a hidden entry are never touched. The command writes each message — the entry and its `feed_entry_messages` row — in its own transaction under the source-row lock the poller takes, so the two never interleave and an interrupted run is completed by running it again.
- **Gap recovery**: posts published while a source was off, or during a poller outage longer than Telegram's 24-hour window, are brought back by a fresh export and a re-run.

### Card contract and UI composition (slice 2)

`FeedPostCardSchema` = `{ id, kind: "post", text, publishedAt, image: { url } | null, duration: number | null, source: { platform: "telegram", name: "BBM Academy · Telegram" }, partner: null, href: <absolute https://t.me/… URL>, external: true }`, a member of the slice-1 discriminated union; `FeedCardSourceSchema` of `news` / `column` stays `platform: "academy"`.

| Surface               | Canvas → state / composition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telegram card         | `unit-feed-card.dc.html` `source` = «telegram», `media` = «картинка» / «видео» / «нет»: source «BBM Academy · Telegram» with the logo avatar and the chip «TG» (`aria-label` «Telegram»), no kind badge, the post text in body type clamped by the canvas line rule, the no-image field mark «Telegram», play mark and duration for a video, «Telegram ↗» plus the hidden «, откроется в новой вкладке на площадке Telegram», `target="_blank" rel="noopener noreferrer"`. Stage A approved 2026-11-17 (#3997 comment 6941007863) with four corrections to the canvas: the source line wraps, never truncates; never a partner line; a video with no copied preview takes the plain no-image layout, not the hatched «Превью видео» placeholder; ▶ and ↗ render as text glyphs (U+FE0E), not colour emoji. |
| Rail                  | unchanged slice-1 `FeedRail`; a Telegram card is one more card in it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Admin `sources-list`  | «Источники»: `AdminDataList` (platform, `t.me/<имя>`, «Включён» / «Выключен», status badge «Работает» / «Ошибка: <причина>» / «Не проверен» with the check time, posts in the feed), «Добавить источник»; `EmptyState` «Источников пока нет.»                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Admin `source-form`   | «Добавить источник» is a full-page form at `/materials/sources/create` (the admin create convention: `AdminDataList` offers create only as a link), «Изменить адрес» a `Dialog` with the same form; the form: «Площадка» (`Select`, «Telegram» only), «Адрес канала» (text, hint «Например, t.me/bbmacademy»), submit «Добавить источник» on the page and «Сохранить» in the dialog; field errors «Укажите адрес публичного канала в виде t.me/имя», «Этот канал уже есть в списке»                                                                                                                                                                                                                                                                                                                        |
| Admin `source-toggle` | «Выключить» with an `AlertDialog` naming the platform's object — Telegram «Посты этого канала уйдут из ленты Академии и перестанут поступать. Сами посты сохранятся.», VK «Посты этого сообщества уйдут из ленты Академии и перестанут поступать. Сами посты сохранятся.»; «Включить» without a dialog                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Admin `source-posts`  | «Публикации»: `AdminDataList` (first line, date, «В ленте» / «Скрыт» / «Источник выключен», «Открыть в Telegram ↗»), «Скрыть из ленты» with an `AlertDialog` «Пост уйдёт из ленты Академии. В Telegram он останется.», «Вернуть в ленту»; the note «Пост, удалённый в Telegram, остаётся в ленте, пока его не скрыть.»                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

The admin screens are approved-non-canvas (the admin-screen default, slice 1 «Admin»); their copy is the lead's.

### Endpoints (slice 2)

| Method + path                                                       | Purpose                                                 | EARS    |
| ------------------------------------------------------------------- | ------------------------------------------------------- | ------- |
| `GET /v1/admin/feed-sources`                                        | source list with status and post counts                 | EARS-20 |
| `POST /v1/admin/feed-sources` · `PATCH /v1/admin/feed-sources/{id}` | add / edit the address (with the `href` rewrite)        | EARS-21 |
| `POST /v1/admin/feed-sources/{id}/disable` · `/enable`              | switch off / on with the entry marks                    | EARS-22 |
| `GET /v1/admin/feed-sources/{id}/entries`                           | the source's posts, newest first, cursor                | EARS-32 |
| `POST /v1/admin/feed-entries/{id}/hide` · `/unhide`                 | hide / return one network entry (own materials refused) | EARS-32 |
| `GET /v1/public/feed`                                               | unchanged route; gains the `post` member                | EARS-33 |

Every admin route: `roles: [platform_admin]`, the MFA admin session, CSRF, `Idempotency-Key` and `If-Match` on writes (EARS-23). Hide and unhide refuse an `academy` entry with `409` — an own material leaves the feed by unpublish (EARS-6). The `If-Match` of a hide or unhide is the entry's `updated_at` in microseconds — every writer of `feed_entries` moves it, so a hide issued against a row that an edit or a switch-off moved since the list was read is refused with `412`, and the page reloads; a hide on a hidden entry and an unhide on a shown one are `409`. «Публикации» shows the stored post text (one line after EARS-26's whitespace collapse) cut to the row width.

### Egress, ingress and configuration (ADR-0011)

- **Egress** — ADR-0011 §2.2 channel #10 «Telegram Bot API»: only `telegram-bot-api.client.ts` calls `https://api.telegram.org`, with the methods `getUpdates`, `deleteWebhook`, `getMe`, `getChat`, `getChatMember`, `getFile` and the file download. What is sent: the bot token (in the URL path), the poll offset and the update types, the channel username or id, the bot's id, a `file_id`. No personal data is sent. Sanitizer: the client exposes only these typed methods with Zod-validated parameters built from server config and the source list, validates every response with Zod, refuses a redirect (`redirect: "error"`, outcome `redirect_refused`) and redacts the token from every URL it logs or throws. Audit: one structured log line per call (method, HTTP status, duration, outcome). Kill switch: unset `TELEGRAM_BOT_TOKEN` (environment-level — no poller runs, nothing is called and the check reports «Telegram не подключён на сервере») or switch the source off (per channel).
- **Ingress** — none: Telegram never connects to the platform; the updates arrive as answers to the API's own `getUpdates` calls over channel #10.
- **Configuration** — `TELEGRAM_BOT_TOKEN` is a server-side runtime secret of `apps/api`, absent from every client bundle, response and log (EARS-36). It is optional at boot: its absence turns the connector off rather than failing the API. One token is polled by one environment only (Lead decisions item 18).
- **Reachability** of `api.telegram.org` from the production network (Timeweb ru-3) is not established by a primary source; the rollout checks it from `api-prod` before the token is set (Rollout step 1). Stage evidence (#4159) shows the outbound direction working with a share of connect timeouts, which the poller's retry absorbs, and the inbound direction closed — the reason for the long poll.

### Retention (slice 2)

Telegram entries are BBM Academy's own public editorial posts, kept as card data only (text ≤ 500 characters, date, permalink, the copied preview, duration, message ids) for as long as their source row exists — switched on or off, hidden or not —, because US-3 keeps what a switched-off account brought in and the Bot Developer ToS §4.3 allows what is essential to the service. Nothing personal is stored (no `author_signature`, no `from`), so no ADR-0009 retention-matrix row is needed. Raw updates live only in the request that processes them, logs carry ids and outcomes only, and Telegram file links are never stored. A preview replaced on edit is removed through `media_cleanup_jobs`. Retiring the Telegram connector altogether — the end of operations under ToS §4.2(c) — deletes its entries, message rows and previews; that is a separate decision taken when it arises.

### Dependencies (slice 2)

- **Slice 1 on `main`** — `feed_entries`, the feed read, `FeedCard` and `FeedRail`: **Source list** waits for Materials authoring (#3512, the table); **Telegram card on the Academy** waits for Public reads (#3513) and Feed card and home rail (#3516).
- **ADR-0011 channel #10** — revised with this spec, so it gates nothing further.
- **Stage A of the Telegram card variant** (owner) — the variant is drawn on `unit-feed-card.dc.html` but outside the 2026-11-11 approval; it gates **Telegram card on the Academy**.
- **Production rollout** — owner-side steps (below) gate only the rollout row, never the code packages; CI and the stage use a Telegram double and a test bot.
- **VK slice (#3944)** — reuses `feed_sources`, `hidden_at`, `source_off` and the `post` card built here; its edges: «Dependencies (slice 3)».

### Delivery slices (slice 2)

```mermaid
flowchart LR
  S1[slice 1 #3512 / #3513 / #3516<br/>on main] --> SL
  S1 --> TC
  SL[Source list<br/>EARS-20..23] --> CN[Telegram connector<br/>EARS-24..29,31,36]
  SL --> HP[Hide one post<br/>EARS-32]
  CN --> IM[History import<br/>EARS-30]
  CN --> TC[Telegram card on the Academy<br/>EARS-33..35]
  SA[Stage A Telegram card<br/>owner] -.-> TC
  SL --> BJ[Browser journeys slice 2<br/>EARS-37, V-21, V-22]
  HP --> BJ
  TC --> BJ
  CN --> RO[Rollout in production<br/>deferred prod action]
  IM --> RO
  TC --> RO
```

- **Source list** first: the connector matches updates to its rows and every Telegram entry references one.
- **Telegram connector** carries the egress client, the poller, the mapping, the preview and the check together, so no release accepts updates it cannot map.
- **Telegram card on the Academy** ships the `post` member of the read and its card together, so the read never serves a kind the card cannot render.
- **Rollout in production** last: it turns the built connector on for `t.me/bbmacademy`.

### Rollout (slice 2) — deferred production action

Its own Issue (repo-conventions «Deferred prod action»), executed after the code packages are released; the PR that releases the connector links it in prose. Steps and owners:

1. The lead checks from `api-prod` that `https://api.telegram.org` answers (`getMe` with the production token) — evidence: the redacted response.
2. Owner / marketing (a Telegram account that administers `t.me/bbmacademy`): create the production bot with @BotFather and hand the token to the lead through the secret channel; add the bot to `t.me/bbmacademy` as an administrator with no posting rights needed; make the Telegram Desktop JSON export of the channel with photos and video thumbnails.
3. The lead puts `TELEGRAM_BOT_TOKEN` into the production runtime config (an env change, redeployed on the owner's word); the poller starts with it and deletes any webhook the bot had — evidence: `telegram_bot_api_call` log lines of `deleteWebhook` and answered `getUpdates` calls (token redacted).
4. A platform administrator adds `t.me/bbmacademy` in «Источники»; the check run at the add binds the channel id (EARS-21, EARS-31) — evidence: status «Работает».
5. Only after step 4 shows «Работает», the lead copies the export folder to `api-prod` (world-readable: the image runs as `node`) and runs the history import once from the production compose directory — `sudo docker compose run --rm --no-deps -v <export folder>:/export:ro api node dist/materials/telegram/telegram-import-history.main.js --source t.me/bbmacademy --export /export/result.json` (an unbound source is refused, EARS-30) — evidence: the printed counts; a second run printing `written: 0`.
6. Post-release acceptance: a fresh channel post appears in the Academy rail and opens `t.me` in a new tab — evidence: a capture.

### Lead decisions (slice 2)

1. **Mechanism — Bot API long polling** of `getUpdates` with `allowed_updates` limited to `channel_post` and `edited_channel_post`, one poller per environment under an advisory lock, the offset stored in the database; a webhook is not used because Telegram cannot open a connection to the RF hosting network (#4165), while the API's outbound calls reach it, and a long poll still delivers in seconds. Only posts of an enabled listed channel are accepted; others are dropped and logged (EARS-24, EARS-25).
2. **Edited posts** update the existing entry in place, keeping its date and hidden state (EARS-28).
3. **Deleted posts** — no deletion update exists for channels ([Update](https://core.telegram.org/bots/api#update): only `deleted_business_messages`, for business accounts); a deleted post leaves the rail only when the administrator hides it. A known limit, stated in the requirements Constraints (EARS-32).
4. **Media size** — `getFile` serves files up to 20 MB and its link is valid for at least one hour ([getFile](https://core.telegram.org/bots/api#getfile)); previews are therefore copied into our storage, videos are never fetched, and a preview over 20 MB is not taken (EARS-29).
5. **Must a channel bot be an admin?** — **UNCONFIRMED** in the primary sources: the Bots FAQ says «All bots, regardless of settings, will receive: … All messages from channels where they are a member» ([Bots FAQ](https://core.telegram.org/bots/faq)), and neither the Bot API reference nor [Bot features](https://core.telegram.org/bots/features) states that receiving `channel_post` requires administrator rights (the reference requires admin only for `chat_member`, reactions and boosts updates). In-app fact: the Telegram app adds a bot to a channel only as an administrator. The rollout adds the bot as an administrator (no posting rights needed), and the source check accepts the membership status `administrator` or `member`, so the check never reports a false failure whichever rule holds. It changes nothing the user sees, so it is not an owner question.
6. **History** — the PRD's one-off import, because the Bot API cannot read channel history; the import reads the official Telegram Desktop JSON export, runs as a committed operator command, is idempotent on `(source, message_id)` and is a deferred production action with its own rollout row (EARS-30).
7. **Card shape** — a Telegram post is the common card's kind «network post» (`post`): its first lines, the platform's date, the copied preview, the video duration, the `t.me` permalink, the source «BBM Academy · Telegram» (the PRD's source line, drawn on the canvas), no partner (EARS-26, EARS-33).
8. **Post types** — text, photo, video and albums become cards; an album is one card; forwards, polls and every other content type, service messages and empty posts are dropped (mapping table; EARS-26, EARS-27).
9. **Stored data** — card data only (ToS §4.3); no raw update, no `author_signature`, no video file, no Telegram file link (EARS-36); retention as «Retention (slice 2)».
10. **Secrets** — the bot token is server-side config only, redacted from every logged URL, never in the admin UI (EARS-36).
11. **Switched-off and hidden are row-local marks** written in the change's transaction, so the feed read keeps the EARS-10 join set and never reads `feed_sources` (EARS-22, EARS-33).
12. **Failing source** — an hourly check with the fixed reasons of EARS-31; a failed preview is a per-post matter and never fails the source.
13. **Egress** — the Telegram Bot API is ADR-0011 §2.2 channel #10 with its sanitizer, audit and kill switch, with no ingress — the long poll is outbound only; ADR-0011 is revised inline with this spec.
14. **Admin** — «Источники» and «Публикации» under «Материалы», `platform_admin` with the second factor, approved-non-canvas, copy by the lead (EARS-20…EARS-23, EARS-32).
15. **Academy** — the `post` variant renders inside the slice-1 `FeedCard` and rail (ADR-0013 §A1), built from `unit-feed-card.dc.html` per its Stage-A approval of 2026-11-17 (#3997 comment 6941007863, the Telegram card row above).
16. **Storefronts** — `academy-only`: the doctor storefront shows nothing of the feed (EARS-17 holds).
17. **Text length** — 500 characters cut at a word boundary: enough for every line the card holds at any width, short enough to keep card data minimal (ToS §4.3).
18. **One bot per environment** — production and stage each run their own bot and channel, so no environment polls another's updates; within stage, one slot holds the token at a time (`tools/staging/README.md` «Telegram connector on a slot»).
19. **Add is a page, edit is a dialog** — «Добавить источник» opens the full-page form `/materials/sources/create`, as every admin create does (`AdminDataList` offers create only as a link); «Изменить адрес» changes one field in place, so it stays a `Dialog` (EARS-20, EARS-21).

## Slice 3 — VK connector (wall posts and VK Видео)

Requirements: [`048-requirements-en.md`](./048-requirements-en.md) «Slice 3 — VK connector (wall posts and VK Видео)» (EARS-38…EARS-52) · PRD «Delivery slices» item 3, «Open questions» «VK clips», US-3, US-4, US-5, US-7, US-10 · Research [`048-platform-access-research.md`](./048-platform-access-research.md) §2 (with the 2026-11-12 findings) · Egress: ADR-0011 §2.2 channel #11. The slice-3 delta from today is in «Current behaviour → replacement delta» above. VK documentation is cited by its `dev.vk.com/ru/…` paths; the 2026-11-12 quotes were read from the official mirror `dev.vk.ru` under the same paths.

### Placement (slice 3)

- **Schema** `packages/db/src/schema/materials.ts` gains the enum values `feed_source_platform = vk` and `feed_entry_kind = video`, the column `feed_sources.vk_group_id` (nullable `bigint`, unique, bound like `telegram_chat_id`), `feed_sources.vk_last_event_at` (nullable), the column `feed_entries.removed_at` (nullable), the table `feed_entry_vk_objects` and the table `feed_vk_call_months`; one forward migration in `apps/api/drizzle/` with the 010 audit trigger extended to `removed_at`.
- **API** in `apps/api/src/materials/vk/`: `vk-api.client.ts` — the only code that calls `api.vk.com` (ADR-0011 channel #11); `vk-callback.controller.ts` (EARS-39, EARS-40); `vk.feed-source.ts` — the mapping, the dedup and the writer of VK entries (EARS-41…EARS-43), the only writer of VK rows of `feed_entries` through `feed-entries.repository.ts`; `vk-wall-reconcile.scheduler.ts` (`@Cron` hourly, EARS-45); `vk-source-check.scheduler.ts` (`@Cron` hourly, EARS-44); `vk-history-import.command.ts` — a committed one-off operator command run with the API image (EARS-46). The slice-2 `feed-sources.service.ts` dispatches the add / edit check by platform and gains the VK address rule; the public feed read gains the VK `post` source, the `video` member and `removed_at IS NULL`.
- **Contract** `packages/schemas/src/materials/feed.ts`: `FeedPostCardSchema.source.platform` becomes `"telegram" | "vk"` with the name fixed per platform; a new `FeedVideoCardSchema` joins the `FeedCardSchema` union (the `news`, `column` and Telegram `post` members untouched); `feed-source.ts` gains the VK platform, the VK address normalization, the VK status reasons, the state «Удалён в VK» and the month's call count.
- **Admin** no new page: the slice-2 «Источники» gains the `Select` option «VK», the VK address hint, the VK reasons and the call count; «Публикации» gains «Удалён в VK» and the VK note (EARS-38, EARS-44, EARS-47).
- **Design system** the VK forms of the `post` variant and the new `video` variant of `FeedCard` (`packages/design-system/src/blocks/feed-card.tsx`), including the image-error fallback; `FeedRail` is unchanged.
- **Storefront ownership** (ADR-0016 §8): `feed_entry_vk_objects` and `feed_vk_call_months` are admin-only like `feed_sources`; VK rows of `feed_entries` are `academy`. `apps/doctor` stays without any of it (EARS-17).

### Data model (slice 3)

```mermaid
erDiagram
  FEED_SOURCES ||--o{ FEED_ENTRIES : "brings in"
  FEED_ENTRIES ||--|{ FEED_ENTRY_VK_OBJECTS : "is made of (VK)"
  FEED_SOURCES ||--o{ FEED_VK_CALL_MONTHS : "counts calls"
  FEED_SOURCES {
    enum platform "telegram|vk"
    bigint vk_group_id UK "nullable; bound by the source check"
    timestamptz vk_last_event_at "nullable; last accepted Callback event, set to the binding time on bind"
  }
  FEED_ENTRIES {
    enum kind "news|column|post|video"
    text image_url "VK preview URL, referenced (image_ref null)"
    timestamptz removed_at "nullable; set by the reconcile"
  }
  FEED_ENTRY_VK_OBJECTS {
    uuid feed_source_id PK
    bigint vk_group_id PK "community the object came from"
    enum object_kind PK "post|video"
    bigint vk_object_id PK
    uuid feed_entry_id FK "ON DELETE CASCADE"
  }
  FEED_VK_CALL_MONTHS {
    date month PK "first day, Moscow time; one row per month"
    int calls "all VK API calls of the VK ID account"
  }
```

- **A VK post entry** is a `feed_entries` row with `source_platform = vk`, `kind = post`, `feed_source_id` set, `title` holding the post text of EARS-41, `image_url` the referenced VK preview URL, `image_ref` null, `duration_seconds` when the preview comes from a video, `source_name` «BBM Academy · VK», `partner_organisation_id` null, `href` `https://vk.com/wall-<group_id>_<post_id>`, `published_at` the post's `date`, `source_ref` `<feed_source_id>:<group_id>:post:<post_id>`.
- **A VK video entry** is a row with `kind = video`, `title` the video title of EARS-42, `image_url` the chosen `image[]` URL, `duration_seconds`, `source_name` «BBM Academy · VK Видео», `href` `https://vk.com/video-<group_id>_<video_id>`, `source_ref` `<feed_source_id>:<group_id>:video:<video_id>`.
- **`feed_entry_vk_objects` is the dedup key**, mirroring `feed_entry_messages`: the post id of a post entry, every own-community video attached to it and the video id of a video entry are rows keyed `(feed_source_id, vk_group_id, object_kind, vk_object_id)` — `vk_group_id` the community the event or wall item came from (Lead decision 17). The Callback, the reconcile and the import write through it (`ON CONFLICT DO NOTHING`), so no publication becomes two entries (EARS-40, EARS-43, EARS-45, EARS-46).
- **Absorption** (EARS-43): writing a post entry with a video attachment whose `(source, community, video, id)` key points at a `video` entry re-points that key to the post entry and deletes the video entry in the same transaction, copying its `hidden_at` onto the post entry when the post's is null; a `video_new` whose key is held writes nothing. The only physical deletion of a VK entry is this fold of a duplicate.
- **Row-local public predicate** gains `removed_at IS NULL` beside the slice-2 `hidden_at IS NULL AND NOT source_off`, so the read still joins nothing beyond EARS-10 (EARS-48).
- **CHECKs**: `kind = 'video'` only for `source_platform = 'vk'`; `image_ref IS NULL` for a VK row; `removed_at IS NULL` for an `academy` row.
- **Address** is the lowercase screen name (EARS-38); a community without a short name has the screen name `club<id>` / `public<id>`, so those forms are screen names too. `vk_group_id` is bound by the source check, run at once on add (EARS-44); from then on the id decides and the permalinks are built from it, so a rename keeps every `href` valid and the check reports «Адрес сообщества изменился на vk.com/<имя>» until the administrator edits the address.

### Callback (EARS-39, EARS-40)

```mermaid
sequenceDiagram
  participant VK as VK Callback API
  participant N as nginx (api host, 443)
  participant C as vk-callback.controller
  participant S as vk.feed-source
  participant DB as Postgres
  VK->>N: POST /v1/integrations/vk/callback (JSON with type, group_id, secret, object)
  N->>C: proxy (body limit 1 MB)
  alt connector not configured
    C-->>VK: 404
  else body unparsable, secret wrong, or absent on a non-confirmation (constant-time compare)
    C-->>VK: 401
  else confirmation
    C->>DB: group_id bound to a listed source?
    C-->>VK: 200 VK_CALLBACK_CONFIRMATION (or ok + log when not)
  else event
    C->>DB: find source by vk_group_id
    alt unlisted, unbound, switched off, other type, malformed object
      C-->>VK: 200 ok (log: event_id, type, group_id, object id, X-Retry-Counter, reason)
    else wall_post_new / video_new of an enabled source
      C->>S: map(object)
      alt dropped (repost, postpone, suggest, live, other type, empty)
        S-->>C: dropped(reason) → log, 200 ok
      else card
        S->>DB: BEGIN; upsert via feed_entry_vk_objects; absorb; vk_last_event_at = now(); COMMIT
        C-->>VK: 200 ok
      end
    end
  end
  Note over C,VK: a database failure answers 500 → VK retries at 10 s, 3 min, 10 min, 30 min, 1 h; the writes are idempotent
```

- The secret is in the body («В поле Секретный ключ вы можете указать произвольную строку, которая будет передаваться» in the `secret` field — [Callback API](https://dev.vk.com/ru/api/callback/getting-started)), so the route parses the body first, bounded by nginx's 1 MB limit, and compares `secret` in constant time before any database read. It is `access: public` in the `endpoint-authz` matrix with the secret as its credential, with no CSRF or session.
- **Confirmation**: «Ваш сервер должен вернуть заданную строку» — the string shown in the community's Callback settings, held as `VK_CALLBACK_CONFIRMATION`. Whether VK sends `secret` with the `confirmation` event is **UNCONFIRMED**; the route therefore accepts a confirmation with no `secret` or the right one, and answers the string only for a `group_id` bound to a listed source, so it never confirms a server for another community. VK changes the string «время от времени»; a changed string means editing the config (Rollout).
- **Answers**: «должен возвращать строку `ok` и статус HTTP 200»; anything else is retried, and repeated errors make VK pause sending, so every accepted or dropped event answers `ok` and only our own failure answers `500`. `event_id` has no documented dedup semantics (**UNCONFIRMED**): it is logged, and dedup is by object key.
- **API version** is set in the community's Callback settings («Поддерживается версия 5.81 и более поздние») to the same pinned version as `vk-api.client.ts`, so the Callback and `wall.get` objects validate against one schema.
- **No community key** is held: the Callback server is configured by a community administrator in the settings UI (URL, secret key, the events `wall_post_new` and `video_new`, the API version), and `groups.setCallbackSettings` / `groups.getCallbackConfirmationCode` need a community or user key we do not keep. One secret fewer.

### Post and video mapping (EARS-41…EARS-43)

| VK object                                                                                 | Card                                                                                     | Reason                                                                                                            |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| wall post, `post_type = post`, empty `copy_history`, text only                            | `post`, text from `text`, no image                                                       | the canvas VK post card                                                                                           |
| … with a photo attachment                                                                 | `post`, preview = the first photo's largest `sizes[]` entry ≤ 1280 px wide               | canvas `media` = «картинка»                                                                                       |
| … with a video attachment and no photo                                                    | `post`, preview = the first video's largest `image[]` ≤ 1280 px wide, `duration` from it | canvas `media` = «видео»; the video file is never fetched                                                         |
| repost (`copy_history` not empty, `post_type = copy`)                                     | dropped                                                                                  | another author's post under «BBM Academy · VK» — the slice-2 forward precedent                                    |
| `post_type` `postpone`, `suggest`, `reply`                                                | dropped                                                                                  | not published on the wall; a scheduled post, once published, is a `post` (reconcile catches it if no event fires) |
| `video_new`, own community, `type = video`, not `live`                                    | `video`, title from `title`, preview from `image[]`, `duration`                          | canvas `source` = «vk-видео»                                                                                      |
| `video_new`, `type` `music_video` / `movie` / `story`, a live stream, another owner       | dropped                                                                                  | not a BBM Academy video publication of the feed                                                                   |
| a video held as an attachment of a held post, in either order                             | one card, the post                                                                       | one VK publication = one card                                                                                     |
| `wall_repost`, `wall_schedule_*`, `wall_reply_*`, `video_comment_*` and every other event | not subscribed; dropped if delivered                                                     | only the two events are configured                                                                                |
| no text and no photo or video                                                             | dropped                                                                                  | nothing to show                                                                                                   |

- **Text**: `text` with VK's inline mention markup `[id…|name]` / `[club…|name]` reduced to its name, whitespace collapsed, cut at the last word boundary within 500 characters plus «…» — the slice-2 rule. **Title** of a video: cut at 160 like a material title.
- **Date**: `date` (unix seconds) → `published_at`; never moved. **Permalinks** `https://vk.com/wall-<gid>_<pid>` and `https://vk.com/video-<gid>_<vid>`: VK documents the id form `{owner_id}_{video_id}` with negative community ids ([video.get](https://dev.vk.com/ru/method/video.get)) but no URL form — **UNCONFIRMED**; the rollout capture verifies both open the publication.
- **Not stored**: `created_by` (the admin who posted — personal data), `signer_id`, `from_id`, `views`, `likes`, `reposts`, the video `player` URL and the raw object.
- **Edits and deletions** have no event ([community events](https://dev.vk.com/ru/api/community-events/json-schema)); wall posts are re-read by the reconcile, videos are not (`video.get` gated) — the known limit of the requirements.
- **Clips**: VK documents no clips method and only the `type` values `video`, `music_video`, `movie`, `story` ([video object](https://dev.vk.com/ru/reference/objects/video)); slice 3 reads no clips. If a clip arrives as a `video_new` of `type = video`, it is a video like any other.

### Preview (slice 3)

- **Referenced, not copied.** VK Rules §1.6 forbids downloads from VK servers «с целью… создания автономных хранилищ», §2.1 allows caching for speed ([Rules](https://dev.vk.com/ru/rules)); «Room for network connectors» above already names VK as the referenced case. The entry stores the VK image URL in `image_url` (the slice-1 column; `image_ref` null), and the read returns it unsigned.
- **Stability**: VK states nothing about the lifetime of photo `sizes[]` or video `image[]` URLs — **UNCONFIRMED** — so it is never relied on: the hourly reconcile rewrites the preview URL of every returned post. A video preview comes only from `video_new` and is not refreshable; if it fails to load, the card renders its no-image layout (EARS-49).
- **No CSP to widen**: the Academy (`apps/portal`) serves no Content-Security-Policy today — its `next.config.ts` `headers()` sets only `Referrer-Policy` on `/login`, and the only `img-src` in the repository is the login host's (`apps/login/lib/host-headers.ts`). There is no `img-src` to widen, so referenced VK previews load under the Academy's current headers. Introducing a CSP for the Academy is out of scope of slice 3: it is a separate decision, not tracked here.
- **Visitor-side consequence** (lead security trade-off): a visitor's browser loads the preview image from VK's servers, so VK sees the visitor's IP address and the Academy page as referrer for that image request. Accepted, because VK is an RF operator, the image is public content of our own post, and the card sends `referrerpolicy="no-referrer"` on the image; the alternative — copying — is what §1.6 rules out.

### Reconcile (EARS-45)

Hourly (`@Cron`) per switched-on VK source with a bound `vk_group_id`: `wall.get(owner_id = −gid, filter = owner, count = 100)`.

| Observation                                                                                                              | Action                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| a held post whose mapped text or preview URL differs                                                                     | rewrite `title`, `image_url`, `duration_seconds`; keep `published_at`, `hidden_at`, `source_off` |
| a post with no entry that EARS-41 maps                                                                                   | insert under EARS-41 / EARS-43 (gap recovery after VK stops retrying, scheduled posts)           |
| a held post entry dated inside the span of the returned non-pinned posts (the whole wall below 100) and absent from them | `removed_at = now()`                                                                             |
| a held entry with `removed_at` whose post is returned again                                                              | `removed_at = null`                                                                              |
| a held post dated before the span                                                                                        | untouched                                                                                        |
| VK error or timeout                                                                                                      | nothing changed; the source check reports                                                        |

- The pinned post (`is_pinned`) is counted as present but does not widen the span, so an old pinned post never marks the posts between it and the newest page as removed.
- One reconcile is one call per source and needs no community key. It is better than Telegram's known limit at no new egress: the same client, the same service key.

### Source check (EARS-44)

Hourly (`@Cron`) and on add / edit / switch-on, for each switched-on VK source:

| Check                                                                                         | Failing reason                               |
| --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `VK_SERVICE_KEY`, `VK_CALLBACK_SECRET` or `VK_CALLBACK_CONFIRMATION` not configured           | «VK не подключён на сервере»                 |
| `groups.getById(group_id = bound id, else address)` errors or returns a deactivated community | «Сообщество не найдено»                      |
| returned `screen_name` ≠ address                                                              | «Адрес сообщества изменился на vk.com/<имя>» |
| the last reconcile wrote a post newer than `vk_last_event_at` and older than one hour         | «VK не присылает новые записи»               |
| the month's calls ≥ 8 000                                                                     | «Лимит вызовов VK почти исчерпан»            |
| timeout / network error                                                                       | «VK недоступен»                              |

The «VK не присылает новые записи» rule detects a Callback server that is down or unconfirmed without any community key: the reconcile sees what the Callback should have delivered. The write that binds `vk_group_id` also sets `vk_last_event_at` to the binding time, so the posts the first reconcile copies from before the binding never raise the reason, while a post published after the binding and before the Callback server is confirmed does (the expected pre-confirmation reason, Rollout step 5). The rule can also show falsely for up to one hour — until the next reconcile writes no such post — when the reconcile writes a published scheduled post or an accepted suggested post, because whether VK sends `wall_post_new` for those is **UNCONFIRMED** (research); the administrator reads it as a warning, not as proof that the Callback is down. The binding rule and VK's own error text follow slice 2 (EARS-44; the error goes to the log, not to the admin).

### Call budget (slice 3)

Per source per month: about 720 `wall.get` (reconcile) and about 720 `groups.getById` (check), plus the one-off import of ⌈posts / 100⌉ calls — about 1.5 k against the 10 000 unverified cap per VK ID business-cabinet account ([Rules](https://dev.vk.com/ru/rules): «без верификации бизнес-профиля — 10 000», after verification 100 000 000). Incoming Callback deliveries are not «вызовы методов» on the wording; that the cap does not count them is **UNCONFIRMED**. `vk-api.client.ts` increments the current month's single `feed_vk_call_months` row per call (the cap is per account, so the counter is too); «Источники» shows the month's total; the check warns at 8 000 and the import stops before it. Business-profile verification is therefore not needed; it becomes a named trigger only if a later connector multiplies the calls (PRD «Delivery slices» item 3).

### One-off history import (EARS-46)

```mermaid
sequenceDiagram
  participant O as operator
  participant C as vk-history-import.command
  participant VK as api.vk.com
  participant DB as Postgres
  O->>C: run --source vk.com/bbm.academy
  C->>DB: source is VK, bound vk_group_id?
  alt unbound
    C-->>O: exit 1 «the source has no bound VK community id; run the source check (EARS-44)»
  else bound
    loop offset = 0, 100, … until a short page or the call budget
      C->>VK: wall.get(owner_id = −gid, filter = owner, count = 100, offset)
      C->>C: map (EARS-41)
      C->>DB: per post: INSERT feed_entry_vk_objects ON CONFLICT DO NOTHING → skip if held; INSERT feed_entries (source_off from the source); absorb (EARS-43)
    end
    C-->>O: read / written / skipped-existing / dropped-by-reason / calls-used
  end
```

- Idempotent on the dedup table, one transaction per post, so an interrupted run is completed by running it again; a re-run prints `written: 0`.
- **Not imported**: standalone videos that were never attached to a post (`video.get` is gated) — the known limit.

### Card contract and UI composition (slice 3)

- `FeedPostCardSchema` (slice 2) widens to `source: { platform: "telegram", name: "BBM Academy · Telegram" } | { platform: "vk", name: "BBM Academy · VK" }`; the image of a VK card is the referenced VK URL.
- `FeedVideoCardSchema` = `{ id, kind: "video", title, publishedAt, image: { url } | null, duration: number, source: { platform: "vk", name: "BBM Academy · VK Видео" }, partner: null, href: <absolute https://vk.com/video-… URL>, external: true }`, a new member of the `FeedCardSchema` union in `packages/schemas/src/materials/feed.ts`.

| Surface              | Canvas → state / composition                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| VK post card         | `unit-feed-card.dc.html` `source` = «vk», `media` = «картинка» / «видео» / «нет»: source «BBM Academy · VK» with the logo avatar and the chip «VK» (`aria-label` «VK»), no kind badge, the post text clamped, the no-image field mark «VK», play mark and duration for a video, «VK ↗» plus the hidden «, откроется в новой вкладке на площадке VK», `target="_blank" rel="noopener noreferrer"`, the image with `referrerpolicy="no-referrer"` and the no-image fallback on a load error. |
| VK Видео card        | `unit-feed-card.dc.html` `source` = «vk-видео»: source «BBM Academy · VK Видео» with the chip «VK▶» (`aria-label` «VK Видео»), the video title clamped, the cover with the play mark and duration, the no-image field mark «VK Видео», «VK Видео ↗» plus the hidden «, откроется в новой вкладке на площадке VK Видео», the same link and image rules.                                                                                                                                     |
| Both                 | **Approved**: the owner approved both VK variants as drawn on the canvas at Stage A on 2026-11-26 in chat («Утверждаю как на канвасе»); the 2026-11-11 approval (#3516 comment 6796895267) covers `source` = «академия» / «колонка».                                                                                                                                                                                                                                                       |
| Rail                 | unchanged slice-1 `FeedRail`                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Admin `sources-list` | slice-2 «Источники»: platform «VK», `vk.com/<имя>`, the VK reasons of EARS-44, and the line «Вызовов VK в этом месяце: N из 10 000» above the list when a VK source exists, in the warning look with «Лимит почти исчерпан.» from 8 000                                                                                                                                                                                                                                                    |
| Admin `source-form`  | `Select` «Площадка» gains «VK»; for VK the field «Адрес сообщества» with the hint «Например, vk.com/bbm.academy» and the errors «Укажите адрес сообщества в виде vk.com/имя», «Это сообщество уже есть в списке»                                                                                                                                                                                                                                                                           |
| Admin `source-posts` | slice-2 «Публикации»: the column «Вид» («Пост» / «Видео»), the state «Удалён в VK», «Открыть в VK ↗», and for a VK source the note «Видео, удалённое в VK, остаётся в ленте, пока его не скрыть.»                                                                                                                                                                                                                                                                                          |

The admin screens are approved-non-canvas; their copy is the lead's.

### Endpoints (slice 3)

| Method + path                             | Purpose                                                                                 | EARS             |
| ----------------------------------------- | --------------------------------------------------------------------------------------- | ---------------- |
| `POST /v1/integrations/vk/callback`       | VK Callback events (secret in the body), confirmation                                   | EARS-39, EARS-40 |
| slice-2 `…/feed-sources` routes           | unchanged routes; accept the platform `vk`, return the VK reasons and the month's calls | EARS-38, EARS-44 |
| `GET /v1/admin/feed-sources/{id}/entries` | unchanged route; gains the state `removed`                                              | EARS-47          |
| `GET /v1/public/feed`                     | unchanged route; gains the VK `post` source and the `video` member                      | EARS-48          |

### Egress, ingress and configuration (ADR-0011, slice 3)

- **Egress** — ADR-0011 §2.2 channel #11 «VK API» (`api.vk.com`, in RF): only `vk-api.client.ts` calls `https://api.vk.com/method/*`, with `wall.get` and `groups.getById` only and a pinned `v`. What is sent: the service key (`access_token` parameter), the version, the community id or screen name, `count` / `offset` / `filter`. No personal data. Sanitizer: typed methods with Zod-validated parameters from server config and the source list, Zod-validated responses (VK `error` objects included), the key redacted from every URL and body it logs or throws. Audit: one structured log line per call (method, HTTP status, VK error code, duration, outcome) and the monthly counter. Kill switch: unset any of the three VK variables (environment-level — the Callback route answers `404`, nothing is called, the check reports «VK не подключён на сервере») or switch the source off (per community).
- **Ingress** — the Callback route is a public route on the API host behind the existing nginx TLS termination (ADR-0012), authenticated by the body secret.
- **Configuration** — `VK_SERVICE_KEY` (the service key of the VK ID business-cabinet app: no expiry, server-side only — [service key](https://dev.vk.com/ru/api/access-token/service-token)), `VK_CALLBACK_SECRET` and `VK_CALLBACK_CONFIRMATION` are server-side runtime secrets of `apps/api`, absent from every client bundle, response and log (EARS-51); all are optional at boot, and their absence turns the connector off.
- **Reachability**: `api.vk.com` is an RF service; the rollout still checks it from `api-prod` (Rollout step 3).

### Retention (slice 3)

As slice 2: VK entries are BBM Academy's own public posts and videos, kept as card data only (text ≤ 500 characters or a title ≤ 160, date, permalink, the preview URL, duration, the dedup keys, `removed_at`) for as long as their source row exists — switched on or off, hidden, removed or not. Nothing personal is stored (`created_by`, `signer_id`, `from_id` are never written), so no ADR-0009 retention-matrix row is needed. Raw events live only in the request that processes them; no VK image or video file is ever stored. The monthly call counters are operational counts with no personal data.

### Dependencies (slice 3)

- **Slice 2** — **VK connector** waits for Source list (#3993: `feed_sources`, `source_off`, `hidden_at`, «Источники») and Hide one post (#3996: «Публикации», which gains «Удалён в VK»); **VK cards on the Academy** waits for Telegram card on the Academy (#3997: the `post` member and variant it widens). The Telegram connector itself (#3994) is not a prerequisite: the VK connector shares no code path with it.
- **Slice 1 on `main`** — **VK cards on the Academy** waits for Public reads (#3513) and Feed card and home rail (#3516).
- **ADR-0011 channel #11** — revised with this spec, so it gates nothing further.
- **Stage A of the two VK card variants** (owner) — approved on 2026-11-26 in chat («Утверждаю как на канвасе»), so it gates nothing further.
- **Production rollout** — owner-side steps gate only the rollout row; CI and the stage use a VK double and a test community.
- **Serving order**: the feed read serves a platform's rows only once that platform's card member exists, so the connector can land before the cards without the read serving a kind the card cannot render.

### Delivery slices (slice 3)

```mermaid
flowchart LR
  SL[slice-2 Source list #3993] --> VC
  HP[slice-2 Hide one post #3996] --> VC
  VC[VK connector<br/>EARS-38..45,47,51] --> IM[VK history import<br/>EARS-46]
  VC --> CA[VK cards on the Academy<br/>EARS-48..50]
  TC[slice-2 Telegram card #3997] --> CA
  S1[slice 1 #3513 / #3516] --> CA
  SA[Stage A VK card variants<br/>owner] -.-> CA
  VC --> BJ[Browser journeys slice 3<br/>EARS-52, V-33..V-35]
  CA --> BJ
  VC --> RO[VK rollout in production<br/>deferred prod action]
  IM --> RO
  CA --> RO
```

- **VK connector** carries the migration, the egress client, the Callback, the mapping with the dedup, the reconcile, the check and the admin deltas together, so no release accepts events it cannot map or reconcile.
- **VK cards on the Academy** ship the read members and the card variants together.
- **Rollout in production** last: it turns the built connector on for `vk.ru/bbm.academy`.

### Rollout (slice 3) — deferred production action

Its own Issue (repo-conventions «Deferred prod action»), executed after the code packages are released; the PR that releases the connector links it in prose. Steps and owners:

The order follows the route's own rules: the route answers `404` until all three VK variables are configured (EARS-39), the source check binds the community id only once they are (EARS-44), and a `confirmation` is answered with the string only for a bound community (EARS-39) — so the variables come first, the binding second, the confirmation third.

1. Owner / marketing: create the app in the VK ID business cabinet and hand its service key to the lead through the secret channel.
2. A community administrator of `vk.ru/bbm.academy` opens the community settings → Работа с API → Callback API, reads the confirmation string shown there without saving or confirming a server, and passes it to the lead; the lead generates `VK_CALLBACK_SECRET` and passes it to the community administrator — evidence: both handed over through the secret channel (values not recorded).
3. The lead puts `VK_SERVICE_KEY`, `VK_CALLBACK_SECRET` and `VK_CALLBACK_CONFIRMATION` into the production runtime config (an env change, redeployed on the owner's word), then checks from `api-prod` that `https://api.vk.com/method/groups.getById` answers with the production key — evidence: the redeploy record and the redacted response.
4. A platform administrator adds `vk.ru/bbm.academy` in «Источники»; the check run at the add binds `vk_group_id` — evidence: the source listed with its bound community id and status «Работает» (or, if a post was published after the binding and an hourly check ran before step 5, «VK не присылает новые записи», the expected pre-confirmation reason); never «VK не подключён на сервере» or «Сообщество не найдено».
5. The community administrator enters the URL of the production API host's `/v1/integrations/vk/callback`, the secret key from the lead, the pinned API version and the events `wall_post_new` and `video_new` only, saves, and presses «Подтвердить»; the confirmation succeeds because the community is now bound — evidence: the server shown as confirmed in the settings and a log line `confirmation answered`.
6. The lead runs the import once from the production compose directory — `sudo docker compose run --rm --no-deps api node dist/materials/vk/vk-history-import.main.js --source vk.ru/bbm.academy` (an unbound source is refused; a stop before 8 000 calls of the month exits 1 and is completed by a run next month, EARS-46) — evidence: the printed counts; a second run printing `written: 0`.
7. Post-release acceptance: a fresh wall post and a fresh VK Видео video appear in the Academy rail and open `vk.com/wall-…` and `vk.com/video-…` in a new tab (this verifies the permalink forms) — evidence: a capture.

### Lead decisions (slice 3)

1. **Delivery — Callback API push**, events `wall_post_new` and `video_new` only, to `POST /v1/integrations/vk/callback` on the existing API host (nginx TLS, ADR-0012). The body `secret` is compared in constant time with `VK_CALLBACK_SECRET` and `group_id` checked against a listed, enabled, bound source before acting; the `confirmation` of a bound group answers `VK_CALLBACK_CONFIRMATION`; every accepted or dropped event answers `ok` 200, a database failure 5xx so VK retries (10 s / 3 min / 10 min / 30 min / 1 h), the writes idempotent; unconfigured → 404, wrong secret → 401 (the Telegram matrix). The Callback server is configured by a community administrator in the settings UI; we hold **no community key** (EARS-39, EARS-40).
2. **Hourly reconcile by `wall.get`** (service key, `owner_id` = −group_id, `filter=owner`, `count=100`), because VK sends no edit or delete event (CONFIRMED absent): it rewrites edited posts keeping `published_at`, `hidden_at` and `source_off`, inserts posts the Callback missed, and sets `removed_at` on a held post dated inside the span of the returned posts and absent from them, cleared when the post reappears; the public predicate gains `removed_at IS NULL` and «Публикации» shows «Удалён в VK». Better than Telegram's known limit, at the cost of the same egress client (EARS-45, EARS-47).
3. **Call budget → no business-profile verification**: about 1.5 k calls per source a month against the 10 000 unverified cap; Callback deliveries are incoming, not «вызовы методов» (their exclusion UNCONFIRMED); «Источники» shows the month's count, the check warns at 8 000. Verification becomes a named trigger if a future connector multiplies calls (EARS-44, PRD «Delivery slices» item 3).
4. **Keys and config**: `VK_SERVICE_KEY` (VK ID business-cabinet app, no expiry, server-only), `VK_CALLBACK_SECRET`, `VK_CALLBACK_CONFIRMATION`; all optional at boot, absence = connector off; never in a client bundle, response or log. `vk/vk-api.client.ts` is the only caller of `https://api.vk.com/method/*`, `wall.get` and `groups.getById` only, a pinned API version, Zod-validated responses, the key redacted (EARS-51).
5. **One VK publication = one card**: a wall post (`post_type = post`, empty `copy_history`) → `post` with text, the first photo's largest size ≤ 1280 px or else the first video's cover, `duration` for a video medium, «BBM Academy · VK»; a `video_new` (`type = video`, not live) → the new `video` member, title, `image[]`, `duration`, «BBM Academy · VK Видео»; a video held as an attachment of a held post, or arriving later as one, shows once as the post — the post absorbs the video entry through `feed_entry_vk_objects` keyed `(feed_source_id, vk_group_id, object_kind, vk_object_id)`. Dropped and logged: reposts (the slice-2 forward precedent), `postpone` / `suggest` / `reply`, `wall_repost`, `wall_schedule_*`, live streams, other video types, empty posts. Video edits and deletions are not observable (`video.get` gated): the administrator hides the video, a known limit (EARS-41…EARS-43).
6. **VK clips**: no documented read route (no clips method; `type` documents only video / music_video / movie / story); slice 3 reads no clips, and a clip posted on the wall as a post is a post — the answer to the PRD open question.
7. **Previews are referenced, not copied** (VK Rules §1.6 «автономных хранилищ»; «Room for network connectors»): `image_url` holds the VK URL, `image_ref` null; the reconcile refreshes post preview URLs so their stability (UNCONFIRMED) is never relied on; a video preview is not refreshable and a load failure renders the no-image layout; the Academy serves no Content-Security-Policy today, so there is no `img-src` to widen and the previews load under its current headers — an Academy CSP is a separate decision outside slice 3. The visitor's browser loading the image from VK is accepted as a lead security trade-off: VK is an RF operator, the image is public content of our own post, and the image is requested with no referrer (Preview).
8. **Address and binding**: `vk.com/<screen_name>`, `vk.ru/<screen_name>`, `club<id>`, `public<id>`, normalized to the lowercase screen name; `groups.getById` on add and hourly binds `vk_group_id`, from then on the id decides; a rename shows «Адрес сообщества изменился на vk.com/<имя>»; the reasons mirror slice 2: not configured / not found / address changed / no Callback event while newer posts exist (a Callback-down signal needing no community key) / VK unreachable / call budget near the cap (EARS-38, EARS-44).
9. **Permalinks** `https://vk.com/wall-<gid>_<pid>` and `https://vk.com/video-<gid>_<vid>`, UNCONFIRMED by an official doc, verified by the rollout capture.
10. **Backfill**: the one-off `vk/vk-history-import.command.ts` pages `wall.get` by offset over the whole wall, is idempotent on the dedup table and refuses an unbound source; standalone videos uploaded before the Callback existed are not backfilled (`video.get` gated), a known limit (EARS-46).
11. **Retention** as slice 2: card data only, nothing personal (`created_by`, `signer_id`, `from_id` not stored), kept while the source row exists.
12. **Rollout** is its own deferred-prod-action Issue with steps and owners (owner / marketing: the VK ID app and its service key; a community administrator: the Callback server and the confirmation string; the lead: production config on the owner's word, the `api-prod` reachability check, the import twice, the capture; a platform administrator: the source — in the order config → binding → confirmation). CI and stage use a VK double and a test community.
13. **Admin** — no new page: «Источники» and «Публикации» of slice 2 gain the VK platform, reasons, call count and «Удалён в VK», approved-non-canvas, copy by the lead.
14. **Academy** — the two VK variants render inside the slice-1 `FeedCard` and rail (ADR-0013 §A1); drawn on `unit-feed-card.dc.html` but outside the 2026-11-11 Stage-A approval, so their package waits for the owner's Stage-A pick of those two variants.
15. **Storefronts** — `academy-only`: the doctor storefront shows nothing of the feed (EARS-17 holds).
16. **One community, one source**: on add and address edit the server resolves the address through `groups.getById` before storing; a community whose id is already bound to another source (`club<id>` and its screen name are one community) is refused with the «already listed» field error «Это сообщество уже есть в списке», storing nothing — never «Сообщество не найдено». An address edit clears `vk_group_id` and `vk_last_event_at` in the same write, so the previous community's events are dropped from then on and the at-once check binds the new id; a check writes its verdict only over the bound id it judged, so a bound id is never overwritten or kept for another community — a bound community answering another screen name shows «Адрес сообщества изменился на vk.com/<имя>» (EARS-38, EARS-44).
17. **A VK object is its community, kind and id**: VK numbers posts and videos per community, so the dedup key is `(feed_source_id, vk_group_id, object_kind, vk_object_id)` with `vk_group_id` the community the event or wall item came from, and every lookup — the Callback write, absorption, the reconcile's held posts — reads it with that id. After an address edit to another community its post with the id of a held post of the previous one is a new entry; the hourly reconcile touches only entries of the community the source is bound to now, and entries of a previously bound community stay as they are (the administrator can hide them) (EARS-38, EARS-43, EARS-45).
