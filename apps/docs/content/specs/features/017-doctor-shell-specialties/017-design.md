---
title: "017 — Doctor storefront shell and the specialty catalog (Design)"
description: "Design companion to the 017 requirements: the apps/doctor shell composition and its sign-in branch, the specialty reference-book reads, the search-first catalog state machine, the choice-persistence cascade across guest session and profile, the targeting resolution over the managed adjacency books, the home-page block dataState matrix, and the leaderboard consent read."
slug: 017-doctor-shell-specialties-design
status: In dev
lang: en
---

> Requirements: [`017-requirements-en.md`](./017-requirements-en.md) · PRD: [`017-product.md`](./017-product.md) · Scenarios: [`017-scenarios.feature`](./017-scenarios.feature)
>
> Composition source of truth: `design-source/doctor-home.dc.html` (screen `#d-home`) for the home-page body, `design-source/ds-shell.dc.html` (`host=doctor`) for the shell; the nearest-events section is the `/events` day feed block of `design-source/events-feed.dc.html` (019) capped to N cards under the home section heading — the owner's pick of 2026-11-03 (#1485), in place of the home canvas's own events cards.

# 017 — Design

## 1. Application and shell topology

`apps/doctor` is a new Next.js 15 application (ADR-0015 §2). Its route-group layout mounts the **shared storefront-shell package** with a `host: doctor` config object — the host supplies VALUES only, never its own header/footer/theme implementation; every doctor-facing route of 017 and of features 018–021 renders inside it. There is no second header, no per-page footer and no host-local shell re-implementation.

```mermaid
flowchart TD
  subgraph doctor["apps/doctor · doctor.school"]
    L["app/(storefront)/layout.tsx<br/>StorefrontShell"]
    H["Home /"]
    M["Marketing route segments<br/>(moved from apps/promo)"]
    F18["018 specialty feed"]
    F19["019 events feed"]
    F20["020 event page"]
    F21["021 registration"]
  end
  L --> H
  L --> M
  L --> F18
  L --> F19
  L --> F20
  L --> F21
  L -. "one link, footer" .-> A["academy.doctor.school<br/>(apps/portal)"]
```

**Shell composition** (`ds-shell.dc.html`, `host=doctor` host-config map):

| Slot                                           | Guest                                                                                                               | Signed in                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BBM topbar                                     | «BBM: Академия смыслов»                                                                                             | same                            | host-agnostic — renders on both `doctor` and `academy` hosts (owner product decision, 2026-09-10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Logo                                           | present                                                                                                             | present                         | links to `/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Nav                                            | «Эфиры» + «Моя лента»                                                                                               | same                            | release-1 set; grows as further sections ship (owner, 2026-09-10) — no «Проекты» on this host. «Моя лента» opens the remembered specialty's 018 feed `/feed/<code>`, or the home specialty catalog `/#specialties` when nothing is chosen (EARS-1)                                                                                                                                                                                                                                                                                                                                                                                                 |
| Search slot                                    | reserved, **empty**                                                                                                 | reserved, **empty**             | LD-6 — the input lands with the feature that owns the results surface **[Amended 2026-09-30 — the doctor host renders the search field; see Amendment — 2026-09-30.]**                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Theme control                                  | present                                                                                                             | present                         | design-system primitive, ships inside the shell package                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Action cluster (auth-cluster host-config slot) | «Войти» + «Регистрация»                                                                                             | points plate + «Личный кабинет» | EARS-1 — exactly one cluster renders; the branch is server-resolved, not flickered. «Личный кабинет» opens the doctor-host `/account`, which in release 1 is a **projection of the 003 «Account profile v1» surface** through the shared account-profile block — not a doctor-specific cabinet; feature 022 ([#1791](https://github.com/doctor-school/ds-platform/issues/1791), R5) replaces the projection with the full doctor cabinet; #2027 later swaps the slot's filler for the `packages/auth-flow` cluster _[Amended 2026-09-14 — the guest cluster is ONE «Войти / Регистрация» control. See the Amendment at the end of this document.]_ |
| Footer                                         | logo + host foot-note («Бесплатное образование для врачей.» + «© Doctor.School, 2026»), «Разделы» column (from nav) | same                            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Footer col.                                    | «Документы и контакты»                                                                                              | same                            | agreement, PD policy, contacts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Footer cross-link                              | «Экспертам и партнёрам» → «Academy.Doctor.School ↗»                                                                 | same                            | EARS-12 / LD-4 — the single Academy crossing on this surface                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Footer wordmark                                | giant «Doctor.School»                                                                                               | same                            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

The sign-in branch is decided on the server from the host-only session cookie (ADR-0015 §4) so no guest cluster is ever painted for a signed-in doctor and back. **[Cross-reference 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — that server-side branch now runs after the storefront's silent check (003 EARS-63): a doctor signed in on the other storefront is resolved to a session before the branch, so no guest cluster is painted first.]**

## 2. The two reference books and what 017 reads

017 introduces no taxonomy of its own. It reads ADR-0016 §5's two books and the managed links between them.

```mermaid
erDiagram
  SPECIALTIES_MINZDRAV ||--o{ SPECIALTY_DIRECTION : "managed m:n"
  DIRECTIONS ||--o{ SPECIALTY_DIRECTION : "managed m:n"
  DIRECTIONS ||--o{ DIRECTION_ADJACENCY : "self-relation, kind + weight"
  DOCTOR ||--o| DOCTOR_SPECIALTY : "at most one primary (LD-1)"
  SPECIALTIES_MINZDRAV ||--o{ DOCTOR_SPECIALTY : referenced

  SPECIALTIES_MINZDRAV {
    uuid id
    text code
    text name
    bool is_other
  }
  DIRECTIONS {
    uuid id
    text slug
    text name
  }
  DIRECTION_ADJACENCY {
    uuid from_direction_id
    uuid to_direction_id
    text kind
    numeric weight
  }
  DOCTOR_SPECIALTY {
    uuid doctor_id
    uuid specialty_id
    text role
  }
```

- `SPECIALTIES_MINZDRAV` is **closed**: one row per entry of the Минздрав nomenclature order in force at ship time, plus the `is_other` row. The row count is a property of the seed, never a constant in code, spec or copy — the book is re-seeded when the order changes (current provenance: Приказ от 14.05.2026 № 435н, Раздел I, in force from 01.09.2026; it supersedes 700н, which expires 31.08.2026). No 017 path writes it.
- `DIRECTIONS` is the feature-012 `topics` row family extended per ADR-0016 §5 — not a third axis.
- `DOCTOR_SPECIALTY` carries `role = primary` (LD-1). One row per doctor today; the shape leaves room to raise the cap additively without a re-model.

## 3. Catalog state machine (Stage-A variant Б)

```mermaid
stateDiagram-v2
  [*] --> Loading: home page requested
  Loading --> Open: book read succeeded
  Loading --> Open: skeleton while in flight (dataState=загрузка)
  Open --> Filtered: visitor types a fragment
  Filtered --> Open: query cleared
  Filtered --> NoMatch: zero entries match
  NoMatch --> Filtered: query edited
  Open --> Expanded: «Показать весь список — N»
  Expanded --> Filtered: visitor types a fragment
  Open --> Collapsed: specialty chosen
  Filtered --> Collapsed: specialty chosen
  Expanded --> Collapsed: specialty chosen
  Collapsed --> Open: «сменить»
  Collapsed --> Collapsed: another specialty chosen (re-target)
```

- **Open** renders the hero search field, the frequent set and the expand control (canvas `vB` branch).
- **Filtered** narrows over the **whole** book, not the frequent set (EARS-5).
- **NoMatch** keeps the query editable and «Другое» reachable — the canvas line «Ничего не найдено. Проверьте написание или выберите „Другое“.»
- **Collapsed** is the canvas `chosen` row: name + «сменить» + the adjacency explanation line.
- There is no **Blocked** state. Nothing about this machine gates the rest of the page (EARS-4).

## 4. Choice persistence and the sign-in cascade

```mermaid
sequenceDiagram
  participant V as Visitor (guest)
  participant D as apps/doctor
  participant API as NestJS /v1
  participant S as Anonymous session
  participant P as Doctor profile

  V->>D: pick specialty
  D->>API: ChooseSpecialty(specialtyId, actor=guest-session)
  API->>S: store primary specialty
  API-->>D: TargetingSet
  D-->>V: open the specialty's 018 feed /feed/<code> (EARS-6)

  V->>D: return to the home page
  D-->>V: targeted home, catalog collapsed to the chosen row (EARS-7)

  V->>D: register / sign in (feature 021)
  D->>API: first authenticated navigation
  API->>P: read primary specialty
  alt profile has none
    API->>P: AdoptSessionSpecialty() — write session value
    API->>S: discard session value
  else profile already has one
    API->>S: discard session value (profile wins, no prompt, no merge)
  end
  API-->>D: TargetingSet from the profile
```

LD-2 in one line: **adopt if empty, profile wins otherwise, never ask, never merge, never carry across devices.**

## 5. Targeting resolution

`TargetingSet` is resolved on read; there is no per-page targeting configuration and no cached targeting decision that can drift from the books.

```mermaid
flowchart LR
  PS["primary specialty"] --> L{"is_other?"}
  L -- yes --> G["general, non-targeted selection<br/>+ explicit statement (LD-5)"]
  L -- no --> M["SPECIALTY_DIRECTION<br/>managed m:n"]
  M --> DIR["own directions"]
  DIR --> ADJ["DIRECTION_ADJACENCY<br/>kind + weight"]
  ADJ --> ADIR["adjacent directions"]
  DIR --> TS["TargetingSet"]
  ADIR --> TS
  TS --> B["home-page blocks render targeted"]
```

Two rules the review enforces: nothing enters `TargetingSet` without a managed row behind it, and items reached only through `ADJ` are labelled adjacent in the UI — never as the doctor's own specialty (EARS-8).

> **Read under 017 «Amendment — 2026-12-28»** ([requirements](./017-requirements-en.md), #2612): for events the resolved set also carries specialties, so a specialty with no `SPECIALTY_DIRECTION` rows still finds the events that name it. The text below holds for the blocks that read directions only.

**An empty targeted set is honest, not a failure.** A non-«Другое» specialty with no managed `SPECIALTY_DIRECTION` rows resolves to `mode: "targeted"` with empty `directions` — and therefore empty adjacent directions, since adjacency is reachable only through the doctor's own rows. That is the truthful answer: the specialty _is_ targeted, the managed books simply hold no rows behind it yet. Consumers MUST render their documented `пусто` state from the §6 matrix — the leaderboard shows its calm explanation. Silently falling back to general or non-targeted content is forbidden: unmanaged content would enter the doctor's view without a managed row behind it, breaking the first rule above. The nearest events are no such consumer of their own: they are the 019 feed block, so an empty targeted feed answers with 019's documented scope rule (019 EARS-9, LD-9) on the home exactly as on `/events`.

`mode: "general"` with the explicit LD-5 statement is reserved for «Другое» and nothing else. Consumers must never infer generality from emptiness — the two states are distinguished by `mode`, never by the size of `directions`. This contract binds the block consumer #1487 (leaderboard) and the 019 feed read the nearest events render. The nearest-events block is not a doctor-local composition and not a second events block: it is the `/events` day feed block of `@ds/events-storefront` (019 EARS-3/EARS-9) mounted on the home page capped to the host's N cards, with one «Все события» link to the full listing (owner decision 2026-11-03, #1485); the home page supplies only the cap and its section heading, and the targeting scope rides the 019 feed read's relayed specialty cookie.

## 6. Home-page block × `dataState` matrix

Every block resolves to exactly one render per state. An empty labelled box, a bare zero and an unresolving spinner are each defects.

| Block             | `обычно`                                       | `загрузка`                     | `пусто`                                                   | `ошибка`                                                  |
| ----------------- | ---------------------------------------------- | ------------------------------ | --------------------------------------------------------- | --------------------------------------------------------- |
| Hero + statistics | 4 counters + goal verbatim                     | counters as skeleton           | a counter with no source is **omitted**, not zeroed       | counters omitted, hero copy intact                        |
| Specialty catalog | variant Б open, or the collapsed chosen row    | tile skeletons                 | n/a — the book is closed and never empty                  | error with retry; the page stays readable                 |
| Nearest events    | the 019 feed block capped to N + «Все события» | the feed skeleton (019 EARS-9) | the feed's empty render and scope rule (019 EARS-9, LD-9) | the feed's error + «Повторить» (019 EARS-9), still capped |
| «Что исследовать» | **deferred (LD-8)** — nothing renders          | n/a                            | n/a                                                       | n/a                                                       |
| Leaderboard       | consented rows + voluntary note                | row skeletons                  | calm explanation instead of rows                          | error with retry, note still shown                        |

The `loggedIn` × `specialtyChosen` axes multiply this: 4 × 2 × 2 renders per block are the review surface EARS-15 signs off. «Что исследовать» has no row to multiply — the composition reserves its slot between the events block and the leaderboard and 017 renders nothing in it (LD-8): the block has no read contract in §7, no endpoint and no content entity, and it lands with the features that own school, lesson and clinical-case content.

## 7. Read contracts

| Read                      | Access                                               | Shape                                                                    |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| specialty book            | `public`                                             | `SpecialtyBook` — full book + «Другое», `total`, stable ids              |
| frequent specialties      | `public`                                             | `FrequentSpecialties`                                                    |
| specialty search          | `public`                                             | `SpecialtySearchResult` — substring, case- and ё/е-insensitive           |
| scale statistics          | `public`                                             | `ScaleStatistics` with `computedAt` (LD-3)                               |
| nearest events            | `public`                                             | the 019 feed read (`EventsFeedPage`) — general or targeted               |
| leaderboard               | `public`                                             | `Leaderboard` — consented rows only; `viewerHasConsent` null for a guest |
| choose / change specialty | `public` (guest session) / `authenticated` (profile) | idempotent; rejects a non-member specialty                               |

`SpecialtyBook` exposes `total` — the actual number of book entries served by the read — and every surface that shows a specialty count (the expand control «Показать весь список — N», the hero scale counter) binds to it; no surface carries a count literal.

The guest half of «choose / change specialty» is the only unauthenticated WRITE on this surface, and each accepted call mints an `idempotency_keys` row keyed by a caller-chosen header, so it carries the EARS-13 rate limiter (`@RateLimited`, 003 F6) — with its OWN bucket, not the auth surface's. The decorator takes a scope tag (`storefront:specialty-choice`); the limiter keys its source-address windows inside that tag, so this route can neither exhaust nor be exhausted by the ceiling `/v1/auth/register`, login and `password/reset` share. The budget is 20 requests / 15 minutes **per source address as the api resolves it**, and no other dimension engages: the body carries no `identifier`/`email`/`phone`, so there is no per-user window, and the per-ASN ceiling is inert because no infrastructure layer sets `x-asn` in this deployment. The refusal is a generic 429 problem naming neither threshold nor dimension.

What that bounds today is stated plainly, because the deployed topology does not resolve the caller: `trustProxy` is unconfigured and nothing reads `x-forwarded-for` (tracked platform-wide as #1655), while guest calls reach the api through the doctor app's server-side `/v1/:path*` rewrite — so every visitor presents as one source address. Until #1655 lands, the effective production behaviour of this control is therefore a SINGLE shared 20 / 15 min bucket for the route: enough to bound anonymous `idempotency_keys` growth globally, which is what the D2 finding asked for, and explicitly not a per-caller control. Once the real-client-IP chain is established the same keying becomes per caller with no change here.

Every failure is an RFC 7807 Problem Details document with `traceId` and an exact `errorCode` (ADR-0002).

## 8. Sequencing the build

1. **EARS-1** — the shell layout, after `apps/doctor` exists (#1440). Everything else renders inside it.
2. **EARS-3** — the reference-book read; the substrate of 4–8.
3. **EARS-2, EARS-4, EARS-5** — hero and the catalog in variant Б.
4. **EARS-6, EARS-7** — persistence, the collapsed row and re-choice.
5. **EARS-8** — targeting over the managed books; carries a `blocked_by` edge to the ADR-0016 §5 directions extension where that is not yet in place.
6. **EARS-9, EARS-11** — the remaining home-page slices; independent of each other. EARS-9 builds no read and no block: it mounts the 019 feed block capped on the home page, and its mandatory working «Все события» CTA lands on the product-complete `/events` ([#1516](https://github.com/doctor-school/ds-platform/issues/1516)); no blank route, placeholder or «скоро» front door satisfies it. EARS-10 builds nothing here: its block is deferred per LD-8 and only its reserved slot exists.
7. **EARS-13** — inventory, owner confirmation, then the route move.
8. **EARS-14, EARS-15** — the accessibility/mobile bar and the design gate, run against each surface as it lands rather than at the end.

The admin clauses (EARS-16…EARS-20) run on their own track: they touch `apps/admin` and `packages/design-system`, not `apps/doctor`, so they neither wait on #1440 nor block the storefront sequence above.

## 9. Admin maintenance surfaces

017 owns the operator side of the two reference books because the storefront reads them and nothing else does: targeting is only as good as the rows an operator can maintain (EARS-8), and a book with no maintenance surface is maintained by hand in SQL — a workaround AGENTS.md §6 forbids. The surfaces live in `apps/admin`, over the same API the storefront reads.

### 9.1 The block tier is the constitution

Every surface here composes the `@ds/design-system` block tier (`packages/design-system/src/blocks/`) — `DataTable`, `FilterBar`, `Combobox`, `EmptyState`, `Pagination` and the `Field`/`FormSection` family — landed under #1578 and documented in the showcase. This design does not restate the token or interaction-state rules: they are the design-system constitution and ADR-0013, and the showcase page for each block is the reference render. What is spec-level is that an admin section composes those blocks and never hand-assembles a table, a toolbar or a chip of its own — a section-local list is a defect, not a variation.

### 9.2 List surfaces (EARS-16)

| Breakpoint | Render                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| ≥ md       | Two-line record row: title on the first line, wrapping in full; a muted context line beneath. No truncation. |
| < md       | Record card per row — the same fields stacked. **Never** a horizontally scrolled table.                      |

Truncation and horizontal scroll are both refusals of the same kind: a Russian reference title that does not fit is a title the operator must read in full, so the row grows instead of the text shrinking.

The «Действия» column is conditional on cardinality: **one** action per record ⇒ no column, and the whole row is the affordance (a click anywhere opens the record); **two or more** ⇒ the column, with the row click still opening the record. This is why the column is not a `DataTable` default — the block takes the actions it is given, and a section that passes exactly one is rendering a column of identical buttons beside a row that already opens.

Navigation labels follow the entity the section maintains: the link surface is «Связи специальностей», not «Специальности» — the section maintains the link between the two books, and the closed book itself is a separate, read-only entry (§9.4).

### 9.3 Filters (EARS-17) and record surfaces (EARS-18)

Filters apply on change: text search debounced ≈400 ms, every other control immediately. `FilterBar`'s apply-mode is therefore fixed to instant: no «Применить» exists on a surface rebuilt on the block tier, and none anywhere in the admin application once EARS-20 converts the last feature-012 section — until then the unconverted sections keep their mixed apply model, which is what EARS-20 exists to end. The applied set renders as removable chips with «Сбросить всё» beside them, so the current narrowing is always readable off the screen rather than reconstructed from the controls.

Record surfaces:

- **Tabs are conditional.** One tab ⇒ no tab bar at all. A single-tab bar is chrome that states nothing.
- **Ruled sections.** A record form is one framed panel whose sections are separated by hairlines, each led by a statement heading with its explanatory line, composed from the `Field`/`FieldSet`/`FieldGroup` family of the block tier. The section, not the field, is the unit of scanning: an operator reads what a group is for before reading what is in it, and a section that needs its own card is a section that belongs on its own tab.
- **«Вид связи»** is a closed vocabulary rendered through `Combobox`, each option carrying an explanation line — an operator picking an adjacency kind is making a taxonomy decision and needs to know what each kind means at the point of choice. The stored value stays the existing slug; the RU label is presentation. The constraint moves from the `kind` CHECK to an enum in `packages/db` and `packages/schemas` so the vocabulary is closed in one place and the SDK regenerates from it. That is an intended API change, not a compatibility break to route around: the accepted value set is unchanged.
- **«Вес»** is absent from the operator interface. Weight is a tuning parameter of the targeting resolution, not an editorial decision, and a number an operator cannot reason about is a number they will guess at. The declared default applies server-side; changing the weighting model is a code change with a test, not a field.
- **«Адрес страницы»** (the slug) is derived, never authored: transliterated from the Russian title on create, frozen on first publish so no live URL moves, and rendered nowhere — list, record and create form alike. The Stage-A pick is full hiding, so the block tier's `FormDerivedNote` affordance is deliberately **not** used for the address: a note explaining a field the operator never sees re-introduces that field as prose. The affordance stays in the block tier for genuinely visible derived values elsewhere.
- **Status chips** use the semantic tint tokens (`success-tint` / `warning-tint` with `text-foreground`); a bare `bg-tint` badge sits on the same ground as the row hover state and disappears under the cursor. There is no `warning-text` token, and inventing one is out of scope here.

### 9.4 The closed book, read-only (EARS-19 · LD-9)

`specialties_minzdrav` gets a list surface over the public read of EARS-3 — the same one the storefront calls — with the DataTable patterns of §9.2 and no write affordance in any state. The book is re-seeded from the nomenclature order in force (§2); the admin surface exists so the operator can see the other side of the link they maintain, and API write paths against it stay refused whether or not a UI offers them.

### 9.5 Sequencing and fixtures (EARS-20)

The three reference-book sections are rebuilt on the blocks first, on the #1575 branch under #1483. The remaining admin sections — events, experts, partners, projects and topics, delivered by feature 012 — are converted afterwards as a separate PR under #1578 in the same wave; splitting the conversion keeps the reference-book slice reviewable and lets the pattern settle before it is applied eight times.

Fixtures are production-representative wherever a stand is put in front of the product owner, e2e seeds included: real Russian titles that produce real transliterated addresses. A stand seeded with `x` rows cannot answer the questions Stage B asks — whether a long title wraps, whether a derived address reads sensibly, whether the two-line row is legible with real content — so unrealistic fixtures are a defect of the surface, not of the data.

## Amendment — 2026-09-14: one guest control «Войти / Регистрация» → `/login` (source: canvas `ds-shell.dc.html` line 220 `guestCluster.primary`, 017 US-7, owner Stage-B round 1 on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198))

> **Status:** feature 017 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the decision as originally taken. The requirements-side counterpart is [`017-requirements-en.md`](./017-requirements-en.md) → «Amendment — 2026-09-14», with the identical contract.

**The amendment.** The auth-cluster host-config slot's **guest** filling is a single control labelled «Войти / Регистрация», not a «Войти» + «Регистрация» pair — the shape the vendored canvas draws (line 220, `guestCluster.primary`) and the one **US-7** asked for; the pre-amendment EARS-1 pair contradicted US-7 and is retired in its favour. The control routes to `/login`, the shipped sign-in surface, which links on to `/register`; the combined `auth.dc.html` surface is tracked as [#2080](https://github.com/doctor-school/ds-platform/issues/2080).

**What does not change.** «Exactly one cluster renders, server-resolved and never flickered» stands unchanged — this amendment changes what the guest cluster contains, not the branch. The signed-in cluster (points plate plus «Личный кабинет» → the doctor-host `/account`), the release-1 projection of the 003 account surface, feature 022's later replacement ([#1791](https://github.com/doctor-school/ds-platform/issues/1791)) and [#2027](https://github.com/doctor-school/ds-platform/issues/2027)'s swap of the slot filler for the `packages/auth-flow` cluster all stand as written.

## Amendment — 2026-09-30: the doctor storefront ships the header search (source: [#2443](https://github.com/doctor-school/ds-platform/issues/2443), PR [#2482](https://github.com/doctor-school/ds-platform/pull/2482); the `/events` search target shipped with [#2180](https://github.com/doctor-school/ds-platform/issues/2180), owner Stage-B on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198); coverage direction — owner 2026-09-30)

> **Status:** feature 017 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`017-requirements-en.md`](./017-requirements-en.md) / [`017-requirements-ru.md`](./017-requirements-ru.md) → «Amendment — 2026-09-30».

**The amendment.** The search slot is no longer reserved-empty on the doctor host: per the canvas host map (`design-source/ds-shell.dc.html`, `search: true` for `doctor`, `false` for `academy`) the doctor header renders the search field submitting `q` to the events listing (`/events`); the Academy header renders none. The difference is the `search` row of the requirements' «Differences between storefronts». Widening coverage to every platform content format (owner direction 2026-09-30) is tracked by [#1492](https://github.com/doctor-school/ds-platform/issues/1492).

## Amendment — 2026-09-30: the guest control returns to the event page without registering (source: [#2487](https://github.com/doctor-school/ds-platform/issues/2487), owner decision 2026-09-30)

> **Status:** feature 017 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`017-requirements-en.md`](./017-requirements-en.md) / [`017-requirements-ru.md`](./017-requirements-ru.md) → «Amendment — 2026-09-30: on an event page the guest control brings the visitor back to that page and does not register them».

**The amendment.** On an event page the guest control's `/login` link (2026-09-14 amendment) carries that page as a **land-only** return: after sign-in the visitor is brought back to the page and is not registered. The shared chrome owns it: `@ds/storefront-shell` reads the current path on the client (`usePathname`, the chrome is mounted from a layout) and asks `@ds/schemas` `formatLandOnlyReturnTarget` for the value — the event page reconstructed by the return whitelist, followed by the fixed `?intent=land` marker — which it appends to the host's `loginHref`; a page that is no event page (home, a feed, the room, an auth door) keeps the bare route. **[Amended 2026-10-28 ([#3308](https://github.com/doctor-school/ds-platform/issues/3308)) — the chrome also reads the page's `mode` (`useSearchParams`, that one param only) and, when it is `online` or `offline`, hands the codec the page with that tab, so the value is `<page>?mode=…&intent=land`; any other query and an unknown tab are dropped, never the page.]** **[Amended 2026-12-15 ([#4801](https://github.com/doctor-school/ds-platform/issues/4801)) — a learning page is carried as its bare path; see «Amendment — 2026-12-15».]** The doors carry the marked value end-to-end (`@ds/auth-flow` carry and landing resolution, the parking cookie on both hosts — the same-origin guard keeps exactly this marker **[Amended 2026-10-19 — and a validated hybrid tab `mode=offline|online` beside it, normalised to `mode=…&intent=land`; see 014 «Amendment — 2026-10-19» (#3053 / #2072, 020 LD-9)]**), and the shared completion (`@ds/events-storefront` `completeReturnTarget`) lands on the page without `RegisterForEvent`. The bare event page stays the registration intent of the page's own button (014 EARS-6, 021 EARS-10). Hosts supply only `loginHref`. **[Cross-reference 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the guest control's `/login` is an entry that redirects to the sign-in host; the land-only return is the return path of the storefront's server-side sign-in transaction (003 EARS-43 amended, EARS-61).]**

## Amendment — 2026-11-10: the footer note and the hero carry no «бесплатно» (source: [#2534](https://github.com/doctor-school/ds-platform/issues/2534), owner decision 2026-11-10)

> **Status:** feature 017 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`017-requirements-en.md`](./017-requirements-en.md) / [`017-requirements-ru.md`](./017-requirements-ru.md) → «Amendment — 2026-11-10».

**The amendment.** The footer row's host foot-note reads «Образование для врачей.» + «© Doctor.School, 2026» (`apps/doctor/lib/shell-config.ts`). **[Amended 2027-01-01 ([#5359](https://github.com/doctor-school/ds-platform/issues/5359)) — the year is the current one in Moscow time, added by `@ds/storefront-shell` on the server; the host config holds only «© Doctor.School».]** The hero (`apps/doctor/components/storefront-hero.tsx`) drops «бесплатное» from the headline and the goal and drops the sentence «Обучение бесплатно.» from the sub-line. This deliberately departs from `design-source/doctor-home.dc.html` and `design-source/ds-shell.dc.html`, which still draw the old strings; the canvases are not edited (vendored sources), and their next redraw takes the new copy.

## Amendment — 2026-12-15: the guest control returns to a course, step or school page (source: [#4801](https://github.com/doctor-school/ds-platform/issues/4801), owner report 2026-12-15)

> **Status:** feature 017 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`017-requirements-en.md`](./017-requirements-en.md) / [`017-requirements-ru.md`](./017-requirements-ru.md) → «Amendment — 2026-12-15».

**The amendment.** When the current path is no event page, the shared chrome asks `@ds/schemas` `parseLearningReturnTarget` for it: the same-origin guard plus a segment-bounded match against the host's learning roots. The doors (`@ds/auth-flow` `resolveCoursesReturnTarget`) accept a learning page through the same function, so the link and the door cannot disagree. It lives in `@ds/schemas` because `@ds/storefront-shell` may not import `@ds/auth-flow`. The roots are host data on the guest auth state (`learningRoots`), read by `@ds/auth-flow` `learningReturnRoots` from the host's auth route table (`routes.courses`, `routes.schools`); the Academy declares neither. The page rides as its bare path with no `?intent=land` marker, since the doors register nothing for a learning page; only the pathname is read, so `?capture=interest` never rides. The Academy application page (`/apply`), which the doors also accept, is not carried by the header.
