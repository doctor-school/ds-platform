---
title: "008 — Portal shell & discovery front-door (Design)"
description: "Design: the persistent app-shell layout composition; nav route resolution to shipped surfaces (Эфиры→/) plus the signed-in auth-cluster resolution (Мои события→/account/events f005, avatar→/account f009); the auth-state header branch (avatar-icon vs «Войти»); the post-login-landing sequence returning the doctor to / — amended 2026-08-17 (feature 013): / is the Academy landing, discovery is /webinars, and the post-login landing is the visitor's return target defaulting to /webinars. Built from the vendored «Doctor.School визуальный язык» canvas (design-source/) per ADR-0013; retires the / scaffold. Amended 2026-09-14: the guest control is one «Войти / Регистрация» button (see the Amendment)."
slug: 008-portal-shell
status: In dev
tracker: "https://github.com/doctor-school/ds-platform/milestone/9"
lang: en
---

# 008 — Portal shell & discovery front-door (Design)

Engineer-facing companion to [`008-requirements-en.md`](./008-requirements-en.md). This feature is a **UI-composition / information-architecture slice** in `apps/portal` (Next.js 15 + Refine, ADR-0004): it mounts the persistent app-shell header as the app-level layout, wires the nav to shipped surfaces, branches the account affordance on the feature-003 session, and makes `/` the discovery front-door and post-login landing. It introduces **no backend aggregate** and mints **no session** — it consumes the feature-003 auth state (`GET /v1/auth/session`) and reuses the feature-004 listing surface.

**Visual source of truth (ADR-0013).** The persistent header and footer are the **shared storefront-shell package** mounted with a `host: academy` config object, built from `design-source/ds-shell.dc.html` (`host=academy`) — the shell package, not `apps/portal`, owns that implementation. `/` itself is built from the vendored canvas under [`design-source/`](../../../../../../design-source/README.md) — `events-feed.dc.html` (canvas `events-feed.dc.html`, the `/` front-door), with the shared shell appearing across `account-my-events.dc.html` and `event-page.dc.html`. Build to those files, not to this document's prose; where prose and the canvas disagree, the canvas wins. Diagrams below describe **composition and routing**, not pixel geometry (which lives in the canvas).

## 1. App-shell composition

The header and footer are a **layout invariant**: `apps/portal` mounts the shared storefront-shell package once in the app-level layout, with a `host: academy` config object supplying values only, so every route renders inside it, rather than each page opting in or re-implementing it. The shell composes shipped surfaces and reads the session for the account-affordance branch only.

```mermaid
flowchart TB
  subgraph portal[apps/portal — app-shell layout]
    SHELL["Shared storefront-shell package (host: academy config)"]
    subgraph headerbits[Header contents]
      TOPBAR["BBM topbar (host-agnostic)"]
      LOGO["Logo → /"]
      NAV["Top-nav: Эфиры · Проекты (030 EARS-10) · Эксперты (031 EARS-17) · Партнёры (032 EARS-25)"]
      THEME["Theme toggle (localStorage['ds-theme'])"]
      ACCT["Account affordance (auth-cluster host-config slot)"]
    end
    FOOTER["ds-shell footer: Разделы · Документы и контакты · Врачам cross-link · wordmark"]
    OUTLET["Route outlet (current page renders here)"]
  end
  SESS["GET /v1/auth/session (feature 003)"]
  LISTING["Feature-004 listing surface (events-feed.dc.html)"]

  SHELL --> TOPBAR
  SHELL --> LOGO
  SHELL --> NAV
  SHELL --> THEME
  SHELL --> ACCT
  SHELL --> FOOTER
  ACCT -. "reads AuthState" .-> SESS
  OUTLET -. "at path '/'" .-> LISTING
  SHELL --- OUTLET
```

The `ShellRendered` invariant (EARS-1): no portal route renders without this shell. The theme toggle (EARS-3) persists to `localStorage['ds-theme']` — the exact key the vendored canvas uses, so the built artifact and the canvas share one persistence contract; it ships inside the shell package, not as an `apps/portal`-local component. The footer (EARS-14) renders on every route as part of the same shell mount.

## 2. Nav route resolution to shipped surfaces

_[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

Every nav and auth-cluster target resolves to a **shipped** surface (EARS-2) — the v1 nav carries no deferred or inert target. Route targets are resolved through the portal routing layer, never string-duplicated. «Мои события» is not a nav item — per the `ds-shell.dc.html` (`host=academy`) canvas it sits in the signed-in auth cluster alongside the avatar (EARS-5).

```mermaid
flowchart LR
  LOGO["Logo"] --> ROOT["/"]
  EFIRY["Эфиры (nav)"] --> ROOT
  ROOT --> DISC["Discovery front-door — feature-004 listing (EARS-8)"]
  subgraph AUTHCLUSTER["Signed-in auth cluster"]
    MYEV["Мои события"] --> EVENTS["/account/events — feature 005 (EARS-2)"]
    AVATAR["Avatar icon — «Личный кабинет» (doctor)"] --> ACCOUNT["/account — feature 009 profile (EARS-6)"]
  end
  LOGIN["«Войти» (guest)"] --> AUTH["login surface — feature 003 (EARS-4)"]
```

«Школы» is **not rendered in the v1 nav** (EARS-10 _Retired_, owner 2026-07-15) — no inert placeholder ships, so there is no decision-debt seam to track. «Школы» becomes a nav target only when its own feature is specced and built, entering via that feature's discovery.

## 3. Auth-state header branch

_[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

The header truthfully reflects the session state (EARS-4 / EARS-5). `AuthState` is derived from `GET /v1/auth/session`: `{ authenticated, initials? }`. Only the account affordance branches — the rest of the header (logo, nav, theme toggle) and the whole of `/` are auth-invariant.

```mermaid
stateDiagram-v2
  [*] --> Resolving
  Resolving --> Guest: session absent / unauthenticated
  Resolving --> Doctor: session present (authenticated)

  Guest: Guest header
  Guest: «Войти» button → login (EARS-4)
  Guest: no avatar, no «Выйти»

  Doctor: Doctor header
  Doctor: avatar icon (initials) → /account (EARS-5/6)
  Doctor: no dropdown, no «Выйти» in header

  Guest --> Doctor: completes login (feature 003) → land on / (EARS-7)
  Doctor --> Guest: signs out on /account profile (feature 009)
```

Note the sign-out edge is **owned by feature 009** (the profile), not this header — the header carries no «Выйти» and no dropdown menu (Invariant). The avatar is an icon-link, a single tap to one destination.

## 4. Post-login landing sequence

_[Amended 2026-08-17 — the post-login landing is the visitor's return target, defaulting to `/webinars`; `/` is the Academy landing. See the Amendment at the end of this document.]_

_[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

Post-login landing is `/` (EARS-7). This feature does **not** mint the session — the feature-003 auth flow does — it only supplies `/` as the return target and guarantees the doctor lands on the discovery front-door, not a scaffold.

```mermaid
sequenceDiagram
  participant B as Browser (portal)
  participant AUTH as Feature-003 auth flow
  participant API as apps/api (BFF)
  participant SHELL as Portal app-shell (this feature)
  B->>AUTH: complete login (password / OTP)
  AUTH->>API: establish BFF session (__Host- cookie, EARS-8/003)
  API-->>AUTH: session established
  AUTH->>SHELL: redirect to / (post-login landing, EARS-7 — amended: return target, /webinars by default)
  SHELL->>API: GET /v1/auth/session (derive AuthState)
  API-->>SHELL: { authenticated: true, initials }
  SHELL-->>B: render / (feature-004 discovery listing, EARS-8) + doctor header (avatar icon, EARS-5)
  Note over SHELL,B: The same / renders for a guest — only the header affordance differs («Войти»).
```

`/` reuses the feature-004 listing surface verbatim (`DiscoveryListing` read model). It does not branch on auth (EARS-8) — the guest and the doctor see the identical listing; the sole difference is the header's account affordance (§3). The `/` «Каркас приложения» scaffold is removed and unreachable (EARS-9), `/` serving the listing in its place.

## 5. Mobile collapse

_[Amended 2026-09-14 — the guest control is one «Войти / Регистрация» button. See the Amendment at the end of this document.]_

At the canvas mobile breakpoint (`≤900px`) the top-nav collapses into a `≡` dropdown carrying the same **[Эфиры · Проекты · Эксперты · Партнёры]** plus the signed-in auth cluster (**«Мои события»**, the avatar target) or «Войти» for a guest (EARS-11). Every target's resolution (§2) is preserved inside the dropdown. The geometry (the flat, full-bleed mobile treatment of the listing and header) is specified in the vendored canvas (`events-feed.dc.html` mobile band + the header's responsive rules); this feature reproduces it element-by-element, verified at Stage-B across both breakpoints × both themes (EARS-12, ADR-0013).

## 6. What this feature does NOT own (seams & boundaries)

- **Discovery listing internals** — cards, ordering, lifecycle signalling, the listing's own empty/error states — are **feature 004**. `/` reuses that surface; this feature specifies only that `/` _is_ that surface, rendered identically for both auth states.
- **The profile at `/account`** and the **sign-out** affordance — the **shipped `/account` profile** (#770, superseding feature 009; the session-claims debug dump is already retired there). The avatar icon only navigates there; this shell neither builds nor modifies the profile.
- **«Мои события» content and the room** — features **005 / 006**. This feature only wires the `/account/events` auth-cluster target.
- **«Школы»** — **not in the v1 nav** (EARS-10 _Retired_). No inert placeholder ships and there is no seam to track; «Школы» enters the nav only via its own future feature.
- **No new backend primitive** — the session is read-only input; this feature adds no endpoint and mints no session.

### Amendment — 2026-08-17: `/` becomes the Academy landing, discovery is `/webinars`, and the post-login landing is the return target (source: feature 013)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the decision as originally taken; this block re-points two route facts and nothing else. The requirements-side counterpart is [`008-requirements-en.md`](./008-requirements-en.md) → «Amendment — 2026-08-17», with the identical contract.

**Source.** Feature 013 takes `/` for the public Academy landing (canvas «Главная», owner Stage-A pick), and the product owner's platform-wide rule of 2026-08-17 ([#1326](https://github.com/doctor-school/ds-platform/issues/1326)) returns a user to the page they tried to consume after registration, login or verification. Canon: [`013-requirements-en.md`](../013-academy-home/013-requirements-en.md) EARS-1, EARS-15, EARS-16 + [`013-design.md`](../013-academy-home/013-design.md) §6.

**The amendment.** Two route facts change:

- **`/` = Academy landing; `/webinars` = the discovery listing.** The listing surface is unchanged (feature 004); the header logo and the «Эфиры» target resolve to `/webinars`. §4's sequence therefore ends on `/webinars` (or the captured return target) rather than on `/`, and §3's state edge «completes login → land on `/`» reads «→ land on the return target, `/webinars` by default».
- **The landing target comes from feature 014's return-to-origin mechanism** (014 EARS-6): a signed same-origin `returnTo` carried through the auth flow, with `/webinars` as the fallback. This shell still mints no session and still only reads `GET /v1/auth/session`.

**What does not change.** Header composition, theme persistence, guest «Войти», the initials-avatar icon-link to `/account`, the absence of a dropdown and of a header sign-out, the `≤900px` `≡` collapse, canvas parity at Stage-B, and the auth-independent rendering of the listing. The scaffold stays retired. No nav entry appears for a route that does not exist — «Проекты» → `/projects`, «Эксперты» → `/experts` and «Партнёры» → `/partners` are on the nav because the 030, 031 and 032 catalogs ship them (030 EARS-10, 031 EARS-17, 032 EARS-25).

### Amendment — 2026-09-14: the guest header control is one «Войти / Регистрация» button (source: canvas `ds-shell.dc.html` line 220 `guestCluster.primary`, owner Stage-B round 1 on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198), 017 US-7)

> **Status:** feature 008 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the decision as originally taken; this block changes one label and nothing else. The requirements-side counterpart is [`008-requirements-en.md`](./008-requirements-en.md) → «Amendment — 2026-09-14», with the identical contract.

**Source.** The vendored shell canvas `design-source/ds-shell.dc.html` (line 220, `guestCluster.primary`) draws the guest cluster as **one** control labelled «Войти / Регистрация», identical on both hosts; the product owner confirmed it on PR [#2198](https://github.com/doctor-school/ds-platform/pull/2198) Stage-B round 1. Feature 017 US-7 asked for a single entry point all along.

**The amendment.** One label fact changes: §2's `LOGIN` node, §3's guest state, §4's «only the header affordance differs» note and §5's mobile guest affordance all read **«Войти / Регистрация»** — a single button rendered from the shared storefront-shell auth-cluster slot, routing to `/login` (the shipped sign-in surface, which links on to `/register`). The combined sign-in/registration surface drawn as `auth.dc.html` is tracked separately as [#2080](https://github.com/doctor-school/ds-platform/issues/2080); until it ships, the destination stays `/login`.

**What does not change.** The auth-state branch itself, the header composition and layout, the theme toggle and its persistence key, the initials-avatar icon-link to `/account`, the absence of a dropdown and of a header sign-out, the `≤900px` `≡` collapse, the RU-catalog string rule and the canvas-parity requirement. The 2026-08-17 amendment above is untouched — its «What does not change» sentence is history, not a live clause. The catalog string `shell.login` carries the new label; no new key is introduced. **[Cross-reference 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the auth-state branch has a precondition: the storefront's silent check (003 EARS-63) resolves a signed-out document request against the shared sign-in-host session before the header renders, so a doctor signed in on the other storefront gets the signed-in header on the first render; the guest «Войти / Регистрация» `/login` is a storefront entry that redirects to the sign-in host (003 EARS-43 amended). This is the 008 cross-reference for requirements EARS-4 / EARS-5 and the 2026-09-14 amendment too.]**
