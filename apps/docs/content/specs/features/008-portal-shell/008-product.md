---
title: "Feature 008 — Portal shell & discovery front-door (PRD)"
description: "Product requirements for the persistent portal app-shell header (logo, nav, theme toggle, avatar-icon→profile) and the public discovery front-door at `/`. Portal surface IA epic; source of the 008 EARS triplet (ADR-0014). Retires the `/` scaffold placeholder."
slug: portal-surface-ia-008-portal-shell-product
epic: ../../product/portal-surface-ia/brief.md
status: In dev
surface: user-facing
storefronts: academy-only
storefronts_reason: "The Academy (apps/portal) mount of the shared storefront-shell package (packages/storefront-shell, landed by #2180) with its host: academy config; the doctor storefront mounts the same package with host: doctor under feature 017."
lang: en
---

> **EN (this)** · **RU:** [`008-product-ru.md`](./008-product-ru.md)

> Epic: [Portal surface IA — product brief](../../product/portal-surface-ia/brief.md) · approved variant A.

## Feature summary

The spine of the personal cabinet: a **persistent app-shell header** present across the portal — carrying the logo (→ `/`), the top-nav **[Эфиры · Проекты · Эксперты · Партнёры]**, a theme toggle, and, for a logged-in doctor, an auth cluster — an **avatar icon (initials) that navigates directly to the profile `/account`** plus **«Мои события»** (→ `/account/events`); a guest sees a **«Войти»** button instead — and **`/` as the canonical public discovery front-door**, the upcoming-broadcasts listing shown identically to a guest and a logged-in doctor. The header is **already designed in the «Doctor.School визуальный язык» canvas and vendored across all portal screens**; this feature wires it as the persistent portal shell, makes **`/`** (the vendored `events-feed.dc.html` = [`design-source/events-feed.dc.html`](../../../../../../design-source/events-feed.dc.html)) both the **discovery front-door** and the **post-login landing**, and **retires the `/` scaffold** (the «Каркас приложения» placeholder card whose only action is "go to sign in"). The account entry is an **avatar icon → `/account`** (profile), not a dropdown menu; sign-out lives on the profile screen (feature 009). _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_ _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

## User stories

- **US-1** — As a **doctor**, wherever I am in the portal a persistent header carries the logo (→ `/`), the top-nav **Эфиры · Проекты · Эксперты · Партнёры**, a theme toggle, and — signed in — an auth cluster carrying **«Мои события»** — so I can navigate my personal cabinet from any page, not just by direct link («Мои события» → `/account/events`, feature 005).
- **US-2** — As a **guest**, that same persistent header shows a clear **Войти** button, so I always have an obvious way in. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_
- **US-3** — As a **doctor**, after I log in I land on **`/`** — the discovery listing of upcoming broadcasts — not a placeholder card and not a dead dashboard. _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_
- **US-4** — As a **doctor or guest**, `/` is the **public** discovery front-door listing upcoming webinars, shown the **same** way regardless of whether I am signed in — so discovery never depends on auth state. _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_
- **US-5** — As a **doctor**, the header shows an **avatar icon with my initials** that takes me straight to my **profile `/account`** (feature 009) in one tap — an icon, not a dropdown menu.
- **US-6** — _Retired._ Sign-out is not a header affordance; it lives on the profile screen (feature 009, US-3). Id kept to preserve numbering.

## Flows

**Persistent shell (US-1, US-2, US-5):**

1. On any portal page, the app-shell header renders: logo (→ `/`), top-nav **Эфиры · Проекты · Эксперты · Партнёры**, theme toggle, and — for a logged-in doctor — an auth cluster (avatar icon with the doctor's initials plus **«Мои события»**); for a guest, a **Войти** button. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_
2. The doctor taps **Мои события** in the auth cluster → lands on `/account/events` (feature 005); or taps the **avatar icon** → lands on the profile `/account` (feature 009).

**Post-login landing (US-3, US-4):**

1. Doctor completes login (feature 003) → is returned to **`/`**, the public discovery listing.
2. The same `/` renders for a guest — the discovery front-door does not branch on auth state; only the header's account affordance differs (avatar icon vs. «Войти»). _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

## Product acceptance criteria

- A **persistent header** is present across portal surfaces and carries: the **logo** (→ `/`), the top-nav **Эфиры · Проекты · Эксперты · Партнёры**, a **theme toggle**, and — **logged-in** → an auth cluster: an **avatar icon (initials) that navigates to `/account`** (the profile) plus **«Мои события»** (→ `/account/events`); **guest** → a **«Войти»** button. This is explicitly **not a dropdown menu**, and there is **no «Выйти» in the header** (sign-out lives on the profile, feature 009). The header truthfully reflects auth state. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_
- **`/` is the canonical public discovery listing** of upcoming broadcasts, rendered **identically** for a guest and a logged-in doctor (it reuses the feature-004 listing surface, the vendored `events-feed.dc.html`). No separate dashboard exists. _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_
- **Post-login landing is `/`.** The auth flow returns the doctor to the discovery front-door, never to a scaffold. _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_
- The header's targets resolve to the **shipped** surfaces: the nav **Эфиры** → discovery, **Проекты** → the 030 catalog `/projects`, **Эксперты** → the 031 catalog `/experts`, **Партнёры** → the 032 catalog `/partners`, the auth-cluster «Мои события» → `/account/events` (feature 005), the avatar icon → `/account` (feature 009, the profile).
- **The `/` scaffold is retired** — the «Каркас приложения» placeholder card (whose only action is a "go to sign in" button) is no longer reachable in the portal.

## Out of scope

- **«Школы»** — **not rendered in the v1 nav** (owner decision 2026-07-15). It has no feature or canvas destination yet; rather than a deferred/inert placeholder, the nav omits it entirely until its own feature exists, at which point «Школы» re-enters via that feature's discovery. This epic does not expand into it.
- The discovery listing's internals (cards, ordering, lifecycle signalling) — owned by feature 004.
- «Мои события» content and the room — features 005 / 006.
- Profile content and sign-out — feature 009.
- Search, facets, notifications, a richer LK home — future iterations (epic brief).

## Open questions

None — the shell is fully designed in the vendored canvas: the persistent header is present across all portal canvases (logo→`/`, top-nav [Эфиры · Проекты · Эксперты · Партнёры], theme toggle, and — signed in — the auth cluster (avatar-icon→profile plus «Мои события») / «Войти» for a guest), and mobile collapses the nav into a `≡` dropdown [Эфиры · Проекты · Эксперты · Партнёры] plus the auth cluster. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

## Approved mockup

Vendored canvas source (byte-verbatim from the Claude Design project «Doctor.School визуальный язык» — build to these files, see [`design-source/README.md`](../../../../../../design-source/README.md)):

- [`design-source/events-feed.dc.html`](../../../../../../design-source/events-feed.dc.html) — the discovery front-door (canvas `events-feed.dc.html`), shown identically to a guest and a logged-in doctor and used as the post-login landing. _[Amended 2026-08-17 — `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the visitor's return target defaulting to `/webinars` (feature 013). See the Amendment at the end of this document.]_
- The **persistent app-shell header** is the vendored-canvas header present across **all** portal screens — [`design-source/account-my-events.dc.html`](../../../../../../design-source/account-my-events.dc.html), [`design-source/events-feed.dc.html`](../../../../../../design-source/events-feed.dc.html), [`design-source/event-page.dc.html`](../../../../../../design-source/event-page.dc.html) — carrying logo→`/`, top-nav [Эфиры · Проекты · Эксперты · Партнёры], a theme toggle, and — signed in — the auth cluster (avatar-icon→profile plus «Мои события») / «Войти» (guest); mobile collapses the nav into a `≡` dropdown. The avatar-icon→profile behaviour is per the owner clarification 2026-07-12. _[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

**Status:** composition authored by the product owner on the Claude Design canvas (project «Doctor.School визуальный язык»); Stage-B live-verify on the running stand before merge.

## Amendment — 2026-08-17: `/` is the Academy landing, discovery is `/webinars`, and the post-login landing is the return target (source: feature 013)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Every story and criterion above remains the decision as originally taken; this block re-points two route facts and nothing else. The engineering counterparts are [`008-requirements-en.md`](./008-requirements-en.md) / [`008-requirements-ru.md`](./008-requirements-ru.md) and [`008-design.md`](./008-design.md), each carrying the identical contract.

**Source.** Feature 013 takes `/` for the public Academy landing (canvas «Главная», owner Stage-A pick 2026-08-13), and the product owner's platform-wide rule of 2026-08-17 ([#1326](https://github.com/doctor-school/ds-platform/issues/1326)) returns a user to the page they tried to consume after registration, login or verification. Canon: [`013-requirements-en.md`](../013-academy-home/013-requirements-en.md) EARS-1, EARS-15, EARS-16.

**What changes for the product.** US-3's landing is the visitor's **return target**, with `/webinars` as its default when there is nothing to return to; US-4's public discovery front-door is served at **`/webinars`**, rendered identically for a guest and a logged-in doctor exactly as written. `/` remains a public page that never branches on auth state — it is now the Academy landing rather than the listing.

**What does not change.** The persistent header and its composition, the theme toggle, the guest «Войти», the initials-avatar icon to `/account`, the absence of a header dropdown and of a header sign-out, the mobile `≡` collapse, and the retirement of the «Каркас приложения» scaffold. The nav gains no entry for a route that does not exist: «Проекты» → `/projects`, «Эксперты» → `/experts` and «Партнёры» → `/partners` are on the nav because the 030, 031 and 032 catalogs ship them (030 EARS-10, 031 EARS-17, 032 EARS-25).

## Amendment — 2026-09-14: the guest header control is one «Войти / Регистрация» button (source: canvas `ds-shell.dc.html`, owner Stage-B round 1 on PR #2198)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Every statement above remains the decision as originally taken; this block changes one label and nothing else. The requirements-side counterpart is [`008-requirements-en.md`](./008-requirements-en.md) → «Amendment — 2026-09-14».

**The amendment.** The guest sees **one** control labelled «Войти / Регистрация» instead of a «Войти» button — the shape the vendored shell canvas `design-source/ds-shell.dc.html` draws (line 220, `guestCluster.primary`) and the product owner confirmed on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198). It routes to `/login`, the shipped sign-in surface, which links on to `/register`; the combined sign-in/registration surface is tracked as [#2080](https://github.com/doctor-school/ds-platform/issues/2080).

**What does not change.** US-2 still asks only for an obvious way in; the auth-state branch, the avatar icon and its single `/account` destination, the theme toggle, the absence of a header sign-out and the canvas-parity requirement all stand. The 2026-08-17 amendment above is history and is untouched.
