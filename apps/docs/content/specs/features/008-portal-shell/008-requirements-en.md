---
title: "008 — Portal shell & discovery front-door"
description: "Requirements: the persistent portal app-shell header (logo→/, top-nav [Эфиры], theme toggle, a signed-in doctor's auth cluster — avatar-icon→profile plus «Мои события»→/account/events — / «Войти» for a guest) and `/` as the canonical public discovery front-door and post-login landing — both amended 2026-08-17 (feature 013): `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars`; retires the `/` «Каркас приложения» scaffold. Portal surface IA epic (ADR-0014). Amended 2026-09-14: the guest control is one «Войти / Регистрация» button (see the Amendment)."
slug: 008-portal-shell
status: In dev
surface: user-facing
storefronts: academy-only
storefronts_reason: "The Academy (apps/portal) mount of the shared storefront-shell package (packages/storefront-shell, landed by #2180) with its host: academy config; the doctor storefront mounts the same package with host: doctor under feature 017."
tracker: "https://github.com/doctor-school/ds-platform/milestone/9"
issues: [982, 983]
prior_decisions:
  - "ADR-0014 — Two-tier product spec (§2 PRD → EARS `realizes:` traceability; §3 prior-art mining; §4 canvas is source, repo holds the built artifact)"
  - "ADR-0013 — Design system & canvas-derived UI (tokens-only, adopt-before-bespoke, vendor every canvas the surface renders, element-by-element render parity)"
  - "ADR-0004 — Frontend apps (§ four Next.js apps; the portal is `apps/portal`, Next 15 + Refine)"
  - "ADR-0006 — Documentation & SSOT (§4 feature-spec triplet + flat EARS numbering)"
lang: en
---

> **EN (this)** · **RU:** [`008-requirements-ru.md`](./008-requirements-ru.md)

# 008 — Portal shell & discovery front-door (Requirements)

Authored from the PRD [`008-product.md`](./008-product.md) (ADR-0014). Each EARS clause carries a `realizes: US-N` backlink to the PRD story it formalizes. US-6 is _Retired_ in the PRD (sign-out lives on the profile, feature 009) — no EARS is authored for it; the gap is intentional.

## Outcomes

- A **persistent app-shell header** is present across every portal route, carrying the **logo** (→ `/`), the top-nav **[Эфиры]**, a **theme toggle**, and — for a logged-in doctor — an **auth cluster**: an **avatar icon showing initials that navigates directly to the profile `/account`** (an icon, **not** a dropdown menu) plus **«Мои события»** (→ `/account/events`, feature 005); a guest sees a **«Войти»** button instead. There is **no «Выйти»** in the header (sign-out lives on the profile, feature 009). _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **`/` is the canonical public discovery front-door** — the upcoming-broadcasts listing (reusing the feature-004 listing surface, vendored `events-feed.dc.html`), rendered **identically** to a guest and a logged-in doctor. Discovery never branches on auth state; only the header's account affordance does. There is **no separate dashboard**.
- **Post-login landing is `/`.** The auth flow (feature 003) returns the doctor to the discovery front-door, never to a scaffold.
- The header's navigation resolves only to **shipped** surfaces: the nav's «Эфиры» → `/` (this discovery front-door); the signed-in auth cluster's «Мои события» → `/account/events` (feature 005) and avatar icon → `/account` (feature 009, the profile).
- The **`/` scaffold is retired** — the «Каркас приложения» placeholder card (whose only action is a "go to sign in" button) is no longer reachable in the portal.
- The header and `/` are **already designed** in the vendored «Doctor.School визуальный язык» canvas ([`design-source/`](../../../../../../design-source/README.md)); this feature **wires the existing shell**, it does not invent it, and is built from those canvas files (not issue-body prose) per ADR-0013.

## Scope

**In:**

- The **persistent app-shell header** mounted on every portal route: logo (→ `/`), top-nav **[Эфиры]**, theme toggle, and the auth-state account affordance — a logged-in doctor's auth cluster (avatar-icon→`/account` plus **«Мои события»**→`/account/events`) / **«Войти»** for a guest. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **Nav route resolution** to the shipped surfaces (logo & «Эфиры» → `/`) and **auth-cluster route resolution** («Мои события» → `/account/events`, feature 005; avatar icon → `/account`, feature 009).
- **Theme toggle** (light/dark, persisted — the vendored canvas keys `localStorage['ds-theme']`).
- **Auth-state branch** in the header: logged-in → avatar icon (initials, not a dropdown, no «Выйти»); guest → «Войти». The header truthfully reflects the session state read from `GET /v1/auth/session` (feature 003). _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **Post-login landing = `/`** — the feature-003 auth flow returns the authenticated doctor to the discovery front-door.
- **`/` as the public discovery listing**, reusing the feature-004 listing surface (vendored `events-feed.dc.html`), rendered identically for guest and doctor.
- **Retiring the `/` scaffold** — the «Каркас приложения» placeholder card is removed and no longer reachable.
- **Mobile collapse** — the top-nav collapses into a `≡` dropdown carrying the same [Эфиры] plus the signed-in auth cluster («Мои события», the avatar target) or «Войти» for a guest. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **RU-primary header copy** sourced from the message catalog (no hardcoded user-facing strings), consistent with feature-003 EARS-21.

**Explicitly out** (each a documented deferral, not a silent stub):

- **«Школы».** «Школы» is **not rendered in the v1 nav** (owner decision 2026-07-15). It has no feature and no canvas destination yet; rather than shipping a visibly-inert nav item, the nav omits it entirely until its own feature exists. «Школы» re-enters the nav via that feature's own discovery, not as a placeholder here. (PRD → Out of scope.)
- **Discovery listing internals** (cards, ordering, lifecycle signalling, empty/error states of the listing itself) — owned by **feature 004**; `/` reuses that surface, it does not re-specify it.
- **«Мои события» content and the webinar room** — features **005 / 006**. This feature only wires the auth-cluster target.
- **Profile content and sign-out** — the profile at `/account` is **already shipped** (feature 009 superseded by [#770](https://github.com/doctor-school/ds-platform/issues/770); `/account` is a real doctor profile, not a debug dump). The avatar icon only navigates there; this feature does not build the profile screen.
- **Search, facets, notifications, a richer LK home** — future iterations (epic brief).

## Constraints

- **UI from the design system (ADR-0013).** The header and `/` are built from `@ds/design-system`, styled **only** via tokens (arbitrary Tailwind values are lint-blocked). Every canvas the surface renders is vendored under [`design-source/`](../../../../../../design-source/README.md) and built from the files, not from prose. The persistent header and footer are the shared storefront-shell package built from `design-source/ds-shell.dc.html` (`host=academy`), plus the vendored-canvas surfaces present across `events-feed.dc.html`, `account-my-events.dc.html`, and `event-page.dc.html`; where prose and the canvas disagree, the canvas wins.
- **No hardcoded origin / routes-as-config.** Route targets (`/`, `/account`, `/account/events`, the login route) are resolved through the portal's routing layer, not string-duplicated across components. The portal origin is read from configuration (mirrors feature-003 Constraints).
- **Discovery does not branch on auth.** `/` renders one surface for both guest and doctor; the only auth-dependent element is the header's account affordance (EARS-4 / EARS-5). A per-auth-state `/` variant is forbidden.
- **The header owns no sign-out and no dropdown.** The account affordance is an icon-link to `/account`, never a menu; «Выйти» is a feature-009 profile affordance. This is a product decision (PRD acceptance), not an implementation liberty.
- **Session as read-only input.** This feature consumes the feature-003 session state (`GET /v1/auth/session`) to pick the header branch; it introduces **no new backend auth primitive** and mints no session (post-login landing is a redirect target handed to the existing feature-003 flow).
- **Stack (ADR-0004).** `apps/portal` — Next.js 15 + Refine; the shell is composed as the app-level layout so the header is present on every route by construction.

## Prior decisions

- **ADR-0014** Two-tier product spec — the PRD [`008-product.md`](./008-product.md) is the source; every EARS carries `realizes: US-N` (§2). The canvas is _source_, the repo holds the _built artifact_ (§4). Prior art (legacy LK) is mined read-only via the epic brief (§3), never a target layout.
- **ADR-0013** Design system & canvas-derived UI — tokens-only, adopt-before-bespoke, vendor every canvas the surface renders, element-by-element render parity across both breakpoints × both themes (Stage-B).
- **ADR-0004** Frontend apps — the portal is `apps/portal` (Next.js 15 + Refine); the shell mounts as the app-shell layout.
- **ADR-0006 §4** Documentation & SSOT — feature-spec triplet structure + flat EARS numbering.

## Event Model

This is a **UI-composition / IA feature**, not a new backend aggregate. It introduces no command that mutates server state and owns no new persisted read model; it composes shipped surfaces and reads the feature-003 session. The model below is therefore expressed in the frontend's terms.

### Commands (client navigations / UI intents — no server mutation)

`RenderShell` (mount the persistent header on a route) · `NavigateNav` (resolve a top-nav item to its shipped route) · `ToggleTheme` · `OpenProfile` (avatar-icon → `/account`) · `GoToLogin` (guest «Войти») · `LandAfterLogin` (feature-003 auth flow returns to `/`). _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_

### Events

| Event                    | Owner                    | Notes                                                        |
| ------------------------ | ------------------------ | ------------------------------------------------------------ |
| `ShellRendered`          | `apps/portal`            | The app-shell header is present on the current route.        |
| `ThemePreferenceChanged` | `apps/portal`            | Persisted to `localStorage['ds-theme']` (canvas convention). |
| `PostLoginLanded`        | feature 003 → this shell | Auth flow lands the doctor on `/`.                           |

### Read models

- **`AuthState`** — derived from `GET /v1/auth/session` (feature 003): `{ authenticated, initials? }`. Drives the header's account-affordance branch (avatar icon vs «Войти»); the doctor's initials render the avatar. Nothing here is persisted by this feature. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **`DiscoveryListing`** — the feature-004 upcoming-broadcasts listing surface, reused verbatim at `/`; owned by feature 004, consumed here.

### Policies

- **On any portal route render** → the app-shell header is mounted (`ShellRendered`) — the header is a layout invariant, not a per-page opt-in.
- **On a successful feature-003 login** → land the doctor on `/` (`PostLoginLanded`).
- **On `AuthState.authenticated` true/false** → render the avatar-icon→`/account` affordance vs the «Войти» button; never a per-auth `/` content variant. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_

## EARS requirements

> **Numbering convention:** flat (`EARS-1`, `EARS-2`, …) per ADR-0006 §4. Each clause carries a `realizes: US-N` PRD backlink (ADR-0014 §2). EARS-1…9 + EARS-11 are the functional handlers (each a candidate child Issue); EARS-10 is _Retired_ (see below); EARS-12…13 are cross-cutting ubiquitous requirements enforced across the surface.

**Persistent app-shell header**

- **EARS-1** (realizes **US-1**): On every portal route, the system shall mount the shared storefront-shell package with a `host: academy` config object, built from `design-source/ds-shell.dc.html` (`host=academy`) — the shell package, not `apps/portal`, is the source of that composition (Constraints). The shell shall render the host-agnostic BBM topbar («BBM: Академия смыслов»), the logo (a link to `/`), the top-nav **[Эфиры · Проекты]**, and a theme toggle — so the header is present from any page, not only by direct link. The canvas draws the full intended Academy nav (**Эфиры · Проекты · Эксперты · Партнёры**); the `host: academy` config object carries only the targets whose surfaces have shipped, so the nav is «Эфиры» and «Проекты» (the 030 catalog `/projects`, 030 EARS-10); «Эксперты» and «Партнёры» enter the config when their surfaces ship.
- **EARS-2** (realizes **US-1**): When a user activates a header navigation or auth-cluster target, the system shall resolve it to its **shipped** surface: the logo and «Эфиры» → `/` (the discovery front-door); the signed-in auth cluster's «Мои события» → `/account/events` (feature 005). Every nav target resolves to a shipped surface — there is no deferred or inert target. _[Amended 2026-08-17 — the logo and «Эфиры» resolve to `/webinars`; `/` is the Academy landing. See Amendment below.]_
- **EARS-3** (realizes **US-1**): When a user activates the theme toggle, the system shall switch the portal between light and dark and persist the preference (the vendored canvas keys `localStorage['ds-theme']`), so the choice survives navigation and reload; the theme control ships inside the shared shell package (EARS-1), not as an `apps/portal`-local component.

**Auth-state account affordance**

- **EARS-4** (realizes **US-2**): While the caller is a guest (no authenticated session per `GET /v1/auth/session`, feature 003), the system shall render a **«Войти»** button in the header that routes to the login surface — so a guest always has an obvious way in. The header shows no avatar and no «Выйти». This cluster occupies the shell's auth-cluster host-config slot (EARS-1) — filled today by the host's own cluster, swapped to the `packages/auth-flow` cluster by #2027. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **EARS-5** (realizes **US-5**): While the caller is a logged-in doctor, the system shall render in the header an **avatar icon showing the doctor's initials** — an icon, **not** a dropdown menu — and shall render **no «Выйти»** in the header (sign-out lives on the profile, feature 009). Per the `ds-shell.dc.html` (`host=academy`) canvas, the signed-in auth cluster carries **«Мои события»** alongside the primary avatar icon labelled «Личный кабинет» (EARS-2); the avatar icon itself stays a single icon-link, never a dropdown, and «Выйти» stays off the header.
- **EARS-6** (realizes **US-5**): When a logged-in doctor activates the avatar icon, the system shall navigate to the profile `/account` (feature 009) — a single tap, one destination, no intermediate menu.

**Discovery front-door & post-login landing**

- **EARS-7** (realizes **US-3**): When a doctor completes login (feature 003), the system shall return them to **`/`** — the discovery listing of upcoming broadcasts — as the post-login landing, never to a placeholder card or a dead dashboard. _[Amended 2026-08-17 — the post-login landing is the visitor's return target, defaulting to `/webinars`. See Amendment below.]_
- **EARS-8** (realizes **US-4**): The system shall render `/` as the **public** discovery listing of upcoming broadcasts, reusing the feature-004 listing surface (vendored `events-feed.dc.html`), **identically** for a guest and a logged-in doctor; `/` shall not branch its content on auth state — only the header's account affordance differs (EARS-4 / EARS-5). _[Amended 2026-08-17 — the discovery listing is served at `/webinars`; the rendering rule is unchanged. See Amendment below.]_
- **EARS-9** (realizes **US-3**): The system shall retire the `/` «Каркас приложения» scaffold — the placeholder card whose only action is a "go to sign in" button shall no longer be reachable in the portal, `/` serving the discovery listing (EARS-8) in its place. _[Amended 2026-08-17 — the scaffold stays retired; `/` now serves the Academy landing and the listing is at `/webinars`. See Amendment below.]_

**Deferred nav target & mobile**

- **EARS-10** — _Retired._ «Школы» removed from the nav (owner 2026-07-15); no inert target is rendered. The v1 nav is [Эфиры] alone (growing per EARS-1's rule) and every target resolves to a shipped surface (EARS-2). Id kept to preserve flat numbering (repo pattern, cf. US-6); no handler is authored. «Школы» re-enters via its own feature's discovery when it exists (Scope → Out).
- **EARS-11** (realizes **US-1**): While the viewport is at the mobile breakpoint (the canvas `≤900px`), the system shall collapse the top-nav into a `≡` dropdown carrying the same **[Эфиры]** plus the signed-in auth cluster (**«Мои события»**, the avatar target) or «Войти» for a guest, preserving every target's resolution (EARS-2). _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_

**Cross-cutting (ubiquitous)**

- **EARS-12** (realizes **US-1**): The system shall build the persistent header and `/` from the vendored «Doctor.School визуальный язык» canvas via `@ds/design-system` tokens (ADR-0013) — no bespoke element without the registry-research gate, no arbitrary Tailwind values — and the rendered result shall match the canvas element-by-element across **both breakpoints × both themes** (the Stage-B render-parity check).
- **EARS-13** (realizes **US-1**): The header shall carry **no hardcoded user-facing strings** — the nav label («Эфиры»), the auth-cluster labels («Мои события», «Личный кабинет»), the «Войти» button, and the theme-toggle / avatar accessible labels are sourced from the RU-primary message catalog (consistent with feature-003 EARS-21), so a future locale is additive without re-touching the shell components. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_
- **EARS-14** (realizes **US-1**): On every portal route, the system shall render the `ds-shell` footer per `design-source/ds-shell.dc.html` (`host=academy`) — the logo and the host foot-note lines («BBM: Академия смыслов» plus «© Doctor.School, 2026»), the «Разделы» column (from the nav), the «Документы и контакты» column (the `/documents` list link, «Политика персональных данных и согласия», «Контакты»), the «Врачам» cross-link to «Doctor.School ↗», and the giant «Academy.Doctor.School» wordmark — so the persistent shell owns one footer for every route, not a per-page or missing one.

## Invariants

- The app-shell header is present on **every** portal route (EARS-1) — a route without it is a defect.
- The discovery listing renders **one** surface regardless of auth state (EARS-8); the only auth-dependent header element is the account affordance (EARS-4 / EARS-5). No per-auth content variant exists. _[Amended 2026-08-17 — the listing route is `/webinars`; `/` is the Academy landing, itself identical for guest and doctor. See Amendment below.]_
- The header contains **no sign-out affordance and no dropdown menu** (EARS-5) — the account affordance is an icon-link to `/account` only.
- Every header navigation target resolves to a **shipped** surface (EARS-2) — no inert or deferred nav target exists.
- The `/` «Каркас приложения» scaffold is **unreachable** after this feature (EARS-9).
- This feature mints no session and writes no new persisted state; it reads the feature-003 session as its only auth input (Constraints).

## Verification

| EARS | Test type                                        | File (indicative)                                     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | ------------------------------------------------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Playwright (component/route)                     | `apps/portal/e2e/shell/header-present.spec.ts`        | The app-shell header (logo, nav, theme toggle) renders on a sample of routes (`/`, `/account`, `/account/events`).                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2    | Playwright                                       | `apps/portal/e2e/shell/nav-routes.spec.ts`            | Logo & «Эфиры» → `/`; auth-cluster «Мои события» → `/account/events`. Asserts resolved URLs against shipped surfaces.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 3    | Playwright                                       | `apps/portal/e2e/shell/theme-toggle.spec.ts`          | Toggle flips light↔dark; `localStorage['ds-theme']` persists across reload.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 4    | Playwright                                       | `apps/portal/e2e/shell/guest-header.spec.ts`          | Guest (no session) sees «Войти / Регистрация» → login route; no avatar, no «Выйти». _[Re-pointed 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_                                                                                                                                                                                                                                                                                                                                                                |
| 5–6  | Playwright                                       | `apps/portal/e2e/shell/doctor-header.spec.ts`         | Logged-in doctor sees the initials avatar icon (not a dropdown); activating it lands on `/account`; header shows no «Выйти».                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 7    | Playwright                                       | `apps/portal/e2e/shell/post-login-landing.spec.ts`    | Completing feature-003 login with no valid return target lands on `/webinars` (discovery), not on the Academy landing `/` and not on a scaffold; a hostile cross-origin target is rejected in favour of that default. _[Re-pointed 2026-08-17 by the feature-013 EARS-15 Issue — the landing is the visitor's return target, `/webinars` by default. See Amendment below.]_                                                                                                                                                                                |
| 8    | Playwright                                       | `apps/portal/e2e/shell/discovery-parity.spec.ts`      | `/` renders the feature-004 listing identically for guest and doctor; content does not branch on auth.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 9    | Playwright                                       | `apps/portal/e2e/shell/scaffold-retired.spec.ts`      | The «Каркас приложения» placeholder is not reachable; `/` serves the listing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 11   | Playwright (mobile viewport)                     | `apps/portal/e2e/shell/mobile-nav.spec.ts`            | At `≤900px` the nav collapses into a `≡` dropdown carrying [Эфиры] plus the auth cluster («Мои события», the avatar target); targets still resolve. _[Re-pointed 2026-09-14 — the collapsed guest affordance is the single «Войти / Регистрация» button. See Amendment below.]_                                                                                                                                                                                                                                                                            |
| 12   | Manual Stage-B render check                      | (Stage-B live-verify, epic gate)                      | Element-by-element parity with the vendored canvas across both breakpoints × both themes (ADR-0013); tokens-only, no arbitrary Tailwind (lint-gated).                                                                                                                                                                                                                                                                                                                                                                                                      |
| 13   | ESLint + unit                                    | `apps/portal` (no-raw-string gate) + catalog snapshot | Header copy sourced from the RU catalog; no hardcoded user-facing strings (feature-003 EARS-21 precedent). _[Re-pointed 2026-09-14 — the catalog string `shell.login` carries «Войти / Регистрация». See Amendment below.]_                                                                                                                                                                                                                                                                                                                                |
| 14   | Playwright                                       | `apps/portal/e2e/shell/footer-academy.spec.ts`        | On any portal route the `ds-shell` footer (`host=academy`) shows the logo/foot-note, the «Разделы» column, the «Документы и контакты» column, the «Врачам» cross-link, and the giant wordmark. Maps to [`008-scenarios.feature`](./008-scenarios.feature) lines 91–98.                                                                                                                                                                                                                                                                                     |
| all  | **Playwright (browser E2E, end-to-end journey)** | `apps/portal/e2e/shell/journey.spec.ts`               | **Required user-facing deliverable.** Doctor logs in (feature 003) → lands on `/` → uses the auth-cluster «Мои события» (→ `/account/events`) → the avatar icon (→ `/account`); a guest sees «Войти / Регистрация» and the **same** `/`. Maps to [`008-scenarios.feature`](./008-scenarios.feature) via `playwright-bdd`. This is a live-gated E2E owned in this feature's WBS (F-22: a `user-facing` slice owns its browser E2E, not a footnote). _[Re-pointed 2026-09-14 — the guest control is one «Войти / Регистрация» button. See Amendment below.]_ |

## Dependencies & sequencing

- **Depends on shipped surfaces — all already on `main`.** `/` reuses the **feature-004** listing surface (vendored `events-feed.dc.html`); the auth cluster's «Мои события» → **feature 005** (`/account/events`); the avatar icon → the **`/account` profile** (shipped via [#770](https://github.com/doctor-school/ds-platform/issues/770), superseding feature 009). Features 004/005 and the `/account` profile are **all shipped** — every avatar/nav/auth-cluster target this shell wires resolves to a surface that already exists, so 008 has **no unbuilt dependency**. It is a pure UI-composition slice over shipped surfaces; the header owns none of them.
- **Design source (canvas) is vendored.** The shell canvas (`design-source/ds-shell.dc.html`, `host=academy`) and the header + `/` canvases (`events-feed.dc.html`, `account-my-events.dc.html`, `event-page.dc.html`) are already under `design-source/` (ADR-0013). No DesignSync pull is a prerequisite for authoring; Stage-B render-parity (EARS-12) verifies against them.
- **Stage-B live-verify.** As a `user-facing` surface, the branded render is re-confirmed by the product owner on the running stand before merge (or under the epic's batched Stage-B gate, if one is designated). The stand stays up until that verdict.
- **«Школы» is not a seam.** The v1 nav omits «Школы» entirely (EARS-10 _Retired_) — there is no inert placeholder and therefore no decision-debt seam to track. «Школы» becomes a nav target only when its own feature is specced and built, via that feature's discovery.

## Amendment — 2026-08-17: `/` becomes the Academy landing, discovery is `/webinars`, and the post-login landing is the return target (source: feature 013 EARS-1, EARS-15, EARS-16)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Every clause above remains the decision as originally taken; this block re-points two route facts and nothing else. The design-side counterpart is [`008-design.md`](./008-design.md) → «Amendment — 2026-08-17», with the identical contract.

**Source.** Feature 013 (the full Academy home) takes `/` for the public academy landing — the dual-audience page approved as canvas «Главная» — and the platform-wide post-login rule the product owner set on 2026-08-17 ([#1326](https://github.com/doctor-school/ds-platform/issues/1326)) returns a user to the page they tried to consume. Canon: [`013-requirements-en.md`](../013-academy-home/013-requirements-en.md) EARS-1, EARS-15, EARS-16 + [`013-design.md`](../013-academy-home/013-design.md) §6.

**The amendment.** Two route facts change:

1. **`/` is the Academy landing; `/webinars` is the canonical discovery listing.** The listing surface itself is unchanged (feature 004, vendored `events-feed.dc.html`) — only its route is named explicitly, as it already is in production. The header logo and the «Эфиры» nav target resolve to `/webinars`.
2. **The post-login landing is the visitor's return target, and `/webinars` is its default.** Feature 014's platform-wide return-to-origin mechanism (014 EARS-6) carries a signed same-origin target through registration, login and verification; where no valid target exists, the landing is `/webinars`. No flow lands a doctor on `/`, because `/` is now the marketing front door rather than content.

**What does not change.** The persistent header, the theme toggle and its `localStorage['ds-theme']` key, the guest «Войти» button, the initials-avatar icon with its single `/account` destination, the absence of a header dropdown and of a header sign-out, the mobile `≡` collapse, the RU-catalog string rule and the canvas-parity requirement all stand exactly as written. The discovery listing still renders identically for a guest and a logged-in doctor, with no per-auth content variant — this amendment moves a route, not a rendering rule. The shell still carries no navigation entry for a route that does not exist: «Проекты» → `/projects` is in the nav because the 030 catalog ships it (030 EARS-10); «Эксперты» enters with its own surface, not here.

**Consequences for the clauses above.** EARS-2's `/` nav target, EARS-7's landing target, and EARS-8's and EARS-9's `/`-as-listing premise each carry an inline pointer to this block; their `/` reading is superseded by it and by nothing else, as are the corresponding invariants and verification rows 2, 7, 8 and 9. Every shipped assertion pinning the old target is updated by the feature-013 EARS-15 Issue, which owns those edits as named deliverables — never as a silent test change: `apps/portal/lib/registration-resume.ts` (`DEFAULT_LANDING`) and `apps/portal/lib/registration-resume.test.ts`, `apps/portal/app/login/page.test.tsx`, `apps/portal/app/verify/page.test.tsx`, this feature's own browser journey `apps/portal/e2e/shell/post-login-landing.spec.ts` with its steps in `apps/portal/e2e/steps/shell.steps.ts`, verification row 7 above (whose target is that spec), and the `008-scenarios.feature` example asserting a landing on `/`.

## Amendment — 2026-09-14: the guest header control is one «Войти / Регистрация» button (source: canvas `ds-shell.dc.html` line 220 `guestCluster.primary`, owner Stage-B round 1 on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198), 017 US-7)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Every clause above remains the decision as originally taken; this block changes one label and nothing else. The design-side counterpart is [`008-design.md`](./008-design.md) → «Amendment — 2026-09-14», and the RU twin is [`008-requirements-ru.md`](./008-requirements-ru.md), both with the identical contract.

**Source.** The vendored shell canvas `design-source/ds-shell.dc.html` (line 220, `guestCluster.primary`) draws the guest cluster as **one** control labelled «Войти / Регистрация», identical on both hosts, and the product owner confirmed it on the PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198) Stage-B round 1. Feature 017's **US-7** already asked for a single entry point; its own EARS-1 contradicted it by naming a «Войти» + «Регистрация» pair — see [`017-requirements-en.md`](../017-doctor-shell-specialties/017-requirements-en.md) → «Amendment — 2026-09-14», which resolves that contradiction in US-7's favour.

**The amendment.** One label fact changes:

1. **The guest header affordance is a single «Войти / Регистрация» button** on both the Academy and the doctor host, rendered from the shared storefront-shell auth-cluster slot. It routes to **`/login`** — the shipped sign-in surface, which links on to `/register`. The combined sign-in/registration surface drawn as `auth.dc.html` is **not** part of this amendment; it is tracked as [#2080](https://github.com/doctor-school/ds-platform/issues/2080), and until it ships the single control keeps `/login` as its destination.

**What does not change.** The auth-state branch itself (EARS-4 / EARS-5) — a guest sees the guest control, a signed-in doctor sees the initials-avatar icon, never both and never neither. The header composition, the theme toggle and its `localStorage['ds-theme']` key, the initials-avatar icon with its single `/account` destination, the absence of a header dropdown and of a header sign-out, the `≤900px` `≡` mobile collapse, the RU-catalog string rule (EARS-13) and the canvas-parity requirement (EARS-12) all stand exactly as written. The destination is still «the login surface (feature 003)»; only the label on the control changes. The 2026-08-17 amendment above is untouched — its «What does not change» sentence records the guest control as it stood on that date and is history, not a live clause.

**Consequences for the clauses above.** EARS-4's «Войти» label, and the «Войти» readings inside EARS-11 (mobile collapse), EARS-13 (catalog strings), the Outcomes/Scope bullets, the `GoToLogin` command, the `AuthState` read model and the auth-branch policy each carry an inline pointer to this block; their «Войти» reading is superseded by it and by nothing else. The catalog string `shell.login` carries the new label (one string, both hosts) — no new key is introduced. Verification rows 4, 11, 13 and the journey row are re-pointed above; `apps/portal/e2e/shell/guest-header.spec.ts` and the storefront-shell unit pins in `packages/storefront-shell/src/shell.test.tsx` assert the new label as named deliverables of PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198), never as a silent test change.
