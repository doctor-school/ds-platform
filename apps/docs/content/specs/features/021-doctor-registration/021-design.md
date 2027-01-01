---
title: "021 — Design"
description: "Design companion to the 021 doctor-registration requirements: the route and split composition, the seam between the doctor storefront and feature 003's live authentication engine including the per-app bot-protection client half 021 must re-render, the reuse and extension of the shipped `parseReturnTarget` return-target contract across the confirmation email, the two-tier consent model and its per-purpose records, the attribution resolution order, the split between the configuration-sourced points promise and the ledger-sourced credit, and the build sequence."
slug: 021-doctor-registration-design
lang: en
---

> Requirements: [`021-requirements-en.md`](./021-requirements-en.md) · PRD: [`021-product.md`](./021-product.md) · Composition SoT: [`design-source/auth.dc.html`](../../../../../../design-source/auth.dc.html)

# 021 — Design

## 1. Route topology and screen composition

`#d-register` is a public route of `apps/doctor` on `doctor.school`, rendered CHROMELESS — outside feature 017's shell, with no storefront header, navigation or footer. The route lives in the app's `(auth)` route group, a sibling of `(storefront)`, so the 017 layout is never in its tree. That is the canvas composition and the product reason behind it: the door is a single-CTA surface, and the shell's onward-link cluster leads the doctor away from the form they came to fill. The frame is the `auth` canvas's split screen taken unchanged — a brand panel of three zones (the wordmark pinned to its top edge and flush left, the value prop centred in the space below it, the panel's own closing line «Бесплатно для врача · без бюрократии · © Doctor.School 2026» at the bottom) beside a form column that holds the card centred on the vertical axis. Exactly ONE wordmark renders per viewport, never two: the brand-panel mark at and above the `layout` breakpoint (901px), the form-column lockup below it, where the panel does not render at all — the canvas likewise draws its brand panel on the desktop artboard only, and the design system's block owns the rule (#237/#275). The panel's closing line is panel content, not site chrome: it lives inside the brand surface and disappears with it on the narrow layout, so the route stays chromeless at every breakpoint. Realized through `<AuthShell>` from `@ds/auth-flow/shell` over `@ds/design-system`'s `AuthLayout` block — the same frame the Academy's auth routes mount. 021 changes what fills the split's left half and what stands around the submit button.

| Region                   | Content                                                                                                                                                             | Stage-A pick                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Split — left half        | The return context: the canonical 004 event-card unit as widened by 019 (#1517) for the lesson / эфир / ticket, **no back control**                                 | F-021-2 **Б**                       |
| Split — right half, top  | Soft-terms statement, the attribution line when one resolved, the points promise                                                                                    | F-021-3 (promise on the form)       |
| Split — right half, form | email · password (show-password toggle) · optional promo code **[Amended 2027-01-01 — the promo-code field is not offered for now; see the amendment at the end.]** | —                                   |
| Above the submit button  | Tier 1 — access conditions: medical-worker declaration + partner-data consent                                                                                       | F-021-1 **Б**                       |
| Below the submit button  | Tier 2 — the optional marketing opt-in                                                                                                                              | F-021-1 **Б**                       |
| Sent / confirmed states  | The canvas's «письмо отправлено» / «почта подтверждена» states, plus the success block                                                                              | base canvas + the 021 success block | **[Amended 2026-09-17 — the post-confirmation success state is withdrawn on this host: a confirmation that yields a session navigates directly to the honoured destination. See Amendment — 2026-09-17 at the end of this file.]** |

At 390 the split collapses per the canvas: the return-context card becomes the background plate above the form, and both consent tiers keep their relative order and their visual separation. With no return context the left half's card is **absent from the tree** — the split renders as the canvas's single-column arrangement rather than as an empty frame (EARS-3).

## 2. The seam with feature 003 (LD-1)

021 owns a surface; 003 owns the engine. The seam is exactly one request payload and one confirmation callback.

```mermaid
sequenceDiagram
  participant D as Doctor (apps/doctor)
  participant B as BFF (apps/api)
  participant Z as Zitadel (IdP — 003)
  participant C as Consent store (037)
  participant P as Points (025)

  D->>D: bot-protection challenge (003 EARS-17 client half — EARS-19)
  D->>B: RegisterDoctor{email,password,promoCode?,attribution?,consents[],returnTarget?,botProtectionToken}
  B->>B: validate consents: both access-condition purposes present
  B->>Z: 003 EARS-1 create user + trigger email code (returnCode, EARS-29)
  B->>C: ConsentGranted × purpose (versioned, dated — ADR-0009)
  B-->>D: enumeration-safe response (003 EARS-16) — identical for a known email
  Note over D: «письмо отправлено» — code entry and Войти/Восстановить as co-equal (LD-2)
  D->>B: ConfirmEmail{code, returnTarget}
  B->>Z: 003 EARS-3 verify
  B->>P: DoctorRegistered → registration accrual (LD-6)
  B-->>D: success state: credited amount + profile-completion line + return action
```

Nothing in this diagram creates a second credential path, a second code path or a second consent model. A 021 change request that would move a box from the 003 column into the 021 column is a 003 increment, not a 021 requirement.

**One half of 003 is not inherited by standing on a new app: the bot-protection client (EARS-19).** 003 EARS-17 protects registration and every verification-code resend, and its server side — provider, thresholds, verification, rejection semantics — carries over to `doctor.school` untouched. Its client side does not: the challenge is wired per form out of **portal-local** `apps/portal/components/bot-protection/` (`useBotProtectedAction` + `BotProtectionField`), not a shared package, so `apps/doctor` starts with nothing. 021 therefore re-renders that client half on both of its public forms — the registration submission and the resend action — attaching the challenge token to the command exactly as the portal does. The implementation call is re-render in `apps/doctor` **or** extract the portal component into a package both storefronts consume; what is forbidden is storefront-local challenge logic, a second provider or a threshold of 021's own. A form that reaches a 003 EARS-17-protected endpoint without the token is the untracked-seam failure this clause exists to prevent.

## 3. The return target (LD-3, LD-8, EARS-10)

021 mints **no return-target mechanism**. The contract is the one already running in production for the register → verify → login hop this feature re-renders: `parseReturnTarget` in `packages/schemas/src/events/registration-intent.ts` and the carry helper `withReturnTarget` in `packages/schemas/src/auth/return-target-href.ts` (004 EARS-3 / 005 EARS-2). The gate passes the target as a `returnTo` query parameter; the guard accepts it only when it resolves to an exact same-origin content path, rejects every cross-origin, protocol-relative, backslash, traversal, encoded-separator or multi-segment form, and hands back a value **reconstructed from validated parts** rather than the raw input. That reconstructed value is what is carried onward — **in-app**, in the query of the doctor host's sent-state and code-entry URLs — and re-validated by the same parser server-side at confirmation time. **[Amended 2026-09-17 — the destination rule stands; the stated reason is no longer rendered, the success state that carried it having been withdrawn. See Amendment — 2026-09-17 at the end of this file.]**

Today that guard is **slug-shaped**: it returns `RegistrationIntent { eventSlug, returnTo }`, accepts exactly one path segment under `/webinars/`, and `SLUG_RE` rejects any query or hash outright. 021 therefore mandates a **declared increment to that contract in `packages/schemas`**, sequenced before EARS-10 ships — a change of the guard's **shape**, not merely of its call sites: the accepted set becomes an **explicit whitelist of target shapes** (the existing event slug; the doctor-storefront event page 020 owns; and the **stateful specialty-feed URL** merged 019 requires a guest to be returned to exactly — tense, facets, selected day and horizon live in that URL's query, per 019 EARS-8 / EARS-12 / LD-7), so the intent generalises beyond `eventSlug` and URL state is admitted for the declared feed shape instead of being dropped. The open-redirect guarantee is preserved unchanged: same-origin only, declared shapes only, everything else rejected, and the value carried onward is still the guard's reconstruction from validated parts, never the raw input — with the guard's open-redirect tests extended to the new shapes. Separately, the reconstructed value must **survive the doctor host's verification detour** — the sent-state and code-entry screens 021 renders between the command and its confirmation — which it does the way the portal helper already does it, in the URL query. It does not ride the letter: 003 EARS-29 verification emails are code-only and link-free by decision, so the target never leaves the app and a confirmation arriving without one lands per LD-4. What does not change: no signed token of 021's own, no storefront-local copy of the parser, no second `returnTo` vocabulary. A storefront-local guard would be a forked security control and fails review.

```mermaid
stateDiagram-v2
  [*] --> Carried: gate mints target (event/lesson/ticket)
  [*] --> Absent: direct arrival
  Carried --> InApp: rides the code-entry URL, never the letter
  InApp --> Resolved: content still live
  InApp --> Degraded: content ended / full / unpublished
  Resolved --> [*]: land on the point of interest (primary)
  Degraded --> [*]: nearest honest destination + stated reason (LD-8)
  Absent --> [*]: 018 specialty feed, home fallback (LD-4)
```

Three properties the implementation must preserve: the value that reaches a navigation is always the guard's reconstruction and never the raw client-supplied string; the client never rebuilds the target from a referrer, a `document.referrer` read or a stored breadcrumb **[Amended 2026-09-30 — a parked copy of the guard-validated value, re-validated at use and consumed once, is the shared package fallback, not a breadcrumb. See Amendment — 2026-09-30 at the end of this file.]**; and the degraded branch always renders a plain Russian statement of what happened rather than a silent redirect. 019 LD-7 hands a card action into 021 through this same guard, and 019 EARS-8 / EARS-12 require the guest to land back on the **exact stateful feed URL** — so the declared whitelist must carry that feed shape with its URL state, and the increment's shape is agreed with 019 before either guest path ships.

**[Amended 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the reconstructed value no longer rides the sent-state and code-entry URLs: the doctor storefront's registration entry stores it as the return path of its server-side sign-in transaction, and the storefront callback lands there. See Amendment — 2026-10-21 at the end of this file.]**

## 4. The two-tier consent model (F-021-1 Б, LD-5, EARS-5, EARS-7)

Two tiers on the screen; three purposes in the record.

| Purpose                      | Tier              | Required | Record when granted             | Record when withheld |
| ---------------------------- | ----------------- | -------- | ------------------------------- | -------------------- |
| `medical-worker-declaration` | access-conditions | yes      | versioned row + date            | command refused      |
| `partner-data-sharing`       | access-conditions | yes      | versioned row + date            | command refused      |
| `marketing-communications`   | marketing         | no       | versioned row + date + segments | **no row at all**    |

The statement of a consent item is not a second copy blob standing beside the door: it is composed from the SAME resolved copy the door renders (`resolveAuthFlowCopy` → `consentStatementOf({ label, help })`, in the order the canvas draws them), so the sentence the doctor reads and the sentence the record stores are one value and cannot drift. The item names the exchange, not the composition of the shared data — that composition is disclosed in the policy text and by the platform manager. A wording change therefore happens in one place and moves one version with it: the host's `wordingVersion` and the server-stamped per-purpose constants are bumped together (`2026-09-22` for the partner-data and marketing wordings; the medical-worker declaration keeps `2026-09`, its words unchanged). Withdrawal is not a surface: the interface renders no withdrawal statement and no toggle — a withdrawal reaches the store as a manager-side operation of feature 037.

## 5. Attribution resolution (LD-7, EARS-8)

**[Amended 2027-01-01 — the promo-code field is not offered for now; see the amendment at the end.]**

```mermaid
flowchart TD
  A[entry URL] --> B{representative link token?}
  B -- yes --> C[resolve representative + organisation]
  B -- no --> D{promo code typed?}
  D -- yes --> E[resolve code server-side, opaque token]
  D -- no --> F[no attribution: element absent from the tree]
  C --> G[render attribution line; attach to account]
  E --> G
```

A link-borne attribution wins: when both are present the typed code never overwrites the resolved representative. The rendered line names the source of the arrival — the organisation or the representative — and never the payer; glossary canon applies («инвестор (организация)» / «первоинвестор», never «партнёр» as money-carrier).

## 6. Points promise and credit (F-021-3, LD-6, EARS-9)

Two sources, one for each half, and they are not interchangeable.

| Half                                | Source                                  | When 025 is absent                                                              |
| ----------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| The **promise** on the form         | configuration, read at render time      | renders normally — a promise needs no ledger                                    |
| The **credit** on the success state | 025's `PointsCredited` for that account | **no credited-as-fact statement**; the accrual stays named as a pending promise | **[Amended 2026-09-17 — the post-confirmation success state is withdrawn on this host: a confirmation that yields a session navigates directly to the honoured destination. See Amendment — 2026-09-17 at the end of this file.]** |

Configuration is `{ registration: 20, profileCompletion: 30, unit: 'Pul' }` today, per the owner's 2026-08-25 record. 021 emits `DoctorRegistered` and writes no ledger row, so it has no way to know an amount was credited except by 025 saying so — and **deriving the credited number from the same configuration would assert a ledger fact that does not exist**, which the spec's own honest-states rule forbids. Feature 025 has no spec and no Issues yet: until it ships, the success state renders the promise branch, and that gap is recorded in prose on Issue #1545 rather than as a `blocked_by` edge, there being no Issue to point at. The EARS-9 verification pins both halves: changing the configured value moves the promise, and suppressing `PointsCredited` must leave no credited-as-fact statement on the screen. **[Amended 2026-09-17 — the post-confirmation success state is withdrawn on this host: a confirmation that yields a session navigates directly to the honoured destination. See Amendment — 2026-09-17 at the end of this file.]**

The advance mechanics — the per-event configurable flag the owner fixed — live on the event (020) against the engine (025) and appear nowhere in this feature's tree.

## 7. Field contracts (EARS-11, LD-9)

| Field             | Client rule                                  | Mask   | Notes                                                                                                                                                             |
| ----------------- | -------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| email             | address shape                                | `none` | A mask would reject legitimate address forms.                                                                                                                     |
| password          | length ≥ 8 (003 EARS-36), hint before submit | `none` | The error restates the rule in the same message slot (003 EARS-37); show-password toggle (003 EARS-38).                                                           |
| promo code        | trim + length bound, otherwise opaque        | `none` | The code vocabulary belongs to a campaign, not to the form. **[Amended 2027-01-01 — the promo-code field is not offered for now; see the amendment at the end.]** |
| verification code | six digits (#2636)                           | `none` | numeric `inputMode` — the digit keypad on mobile; nothing but digits is admitted.                                                                                 |

All four use the semantic field primitives tracked in #197 and draw copy from the message catalog (003 EARS-21). Client validation is a UX affordance only; the BFF and the IdP stay the authority.

## 8. Sequencing the build

1. **The route and the form** (EARS-1, EARS-11) — the split composition, the three inputs and their field contracts. Everything else composes on top. **EARS-19** lands with the first form that submits: no public form ships to a 003 EARS-17-protected endpoint without the challenge wired. **[Amended 2027-01-01 — the promo-code field is not offered for now; see the amendment at the end.]**
2. **The consent tiers and the record** (EARS-4, EARS-5, EARS-6, EARS-7) — the command's precondition and the purpose rows; nothing can be submitted meaningfully before this.
3. **The return target end to end** (EARS-2, EARS-3, EARS-10) — mint, carry, survive the verification detour, resolve, degrade. Agree the token shape with 019 LD-7 before either ships its guest path.
4. **Attribution and points** (EARS-8, EARS-9) — both are additive to a working registration and both depend on external consumers (035, 025).
5. **The honest-state surface** (EARS-12, EARS-13, EARS-14) — errors, the per-item post-submit statements of the unmet access conditions, the enumeration-safe already-registered path, the preserved failed submission. **[Amended 2026-09-22 — the submit is live in every state and there is no disabled-submit reason; an unmet mandatory condition is stated under the row it belongs to, after the press. See Amendment — 2026-09-22 at the end of this file.]**
6. **Cross-cutting** (EARS-15, EARS-16, EARS-17) and the process gate (EARS-18) — one account, mobile/themes/axe, the marketing handoff, and the owner's Stage-B confirmation on the live stand before merge.

## Amendment — 2026-09-17: the post-confirmation surface is a navigation, not a screen (source: [#2027](https://github.com/doctor-school/ds-platform/issues/2027), PR [#2239](https://github.com/doctor-school/ds-platform/pull/2239))

> **Status:** feature 021 is live in production (Витрина R1, `release-2026.09.08-1`), so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the design as originally taken, with the post-confirmation step read under this amendment. The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) → «Amendment — 2026-09-17», with the identical contract and the owner's verbatim decision.

**The mechanism.** The confirm round trip is unchanged: the code goes to feature 003 with the carried target, the server re-validates that target through the shipped LD-3 guard and answers with the destination it honoured. What changes is what the host does with that answer — it **navigates** (a replacing navigation, so a spent code form is not reachable by Back) instead of painting a success screen with the same destination behind a button. This is the Academy `verify` mechanism, and the shared `packages/auth-flow` standard **S5** now pins both hosts to it.

**Which value is navigated to.** The destination comes from the **confirm response**, not from the client-side completion of the return target: the round trip is the only participant that re-validated the carried target and therefore the only one that knows a target went stale (ended / full / unpublished / missing) — the LD-8 branch of §3. A cold confirmation with no target in hand falls back to the LD-4 landing the door already resolved.

**What this removes from the design above.** §1's composition table no longer carries a post-confirmation success block; §2's sequence diagram's last hop (`success state: credited amount + profile-completion line + return action`) becomes a navigation to the honoured destination; §3's degraded branch (`Degraded --> [*]: nearest honest destination + stated reason`) keeps its destination and loses its _stated reason_, which had the success block as its only carrier — tracked as the OPEN Issue [#2272](https://github.com/doctor-school/ds-platform/issues/2272) rather than replaced by an invented notice; §6's credit column loses its surface entirely, so when feature 025 ships, the credited-as-fact statement needs a surface named by 025 rather than by 021. The form-side promise of §6 is untouched.

**The canvas.** The live [`design-source/auth.dc.html`](../../../../../../design-source/auth.dc.html) has no success screen: after the code is accepted it shows «Код принят — входим…» and the host navigates. The «Успех» screen exists only in [`design-source/archive/archive-auth-v1.dc.html`](../../../../../../design-source/archive/archive-auth-v1.dc.html) (archived 2026-09-15 with #2080); the vendored bytes were verified identical to the Claude Design project on 2026-09-17, so no canvas change accompanies this amendment.

## Amendment — 2026-09-22: the submit is live and the unmet condition is stated on its own row (source: [#2027](https://github.com/doctor-school/ds-platform/issues/2027), PR [#2338](https://github.com/doctor-school/ds-platform/pull/2338))

> **Status:** feature 021 is live in production (Витрина R1, `release-2026.09.08-1`), so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above remains the design as originally taken, with the submit group read under this amendment. The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) → «Amendment — 2026-09-22», with the identical contract and the owner's verbatim decision.

**The mechanism.** The owner's canvas `design-source/auth.dc.html` is the decision for this surface's rendering (submit at 490, the per-row warning lines at 193/201, the danger box border at 497, the `submitted` state at 369). The submit group carries **no reason line and no disabled state**: the button is drawn live in every state, the press runs the form's own validation, and an ungranted mandatory consent is reported **under its own row** — the catalog sentence, the control marked `aria-invalid` and pointing at that message through `aria-describedby`, the checkbox box painted in the danger tone while the statement stands. Granting a condition clears only its own statement, and the optional marketing row never reports. The command is not sent while any mandatory condition is ungranted.

**Where it lives.** In the shared `RegisterCard` block (`packages/design-system/src/blocks/register-card.tsx`) and the register door of `packages/auth-flow`, so both storefronts get it by construction — the host varies only the SET of consent rows, never how a row speaks. The `unmetPrecondition` prop and the `submitReason` test id are removed from the block's public surface; the catalog sentences survive as the per-row statements.

**The misconfigured host.** A mandatory condition the host words but its read model carries no statement for has no row to report on; that case is stated in the card's form-level error banner (canvas 56-61) and still sends no command, so a misconfiguration fails loudly at the door rather than silently at the server.

## Amendment — 2026-09-29: one confirmation route and one command; the landing is the shared client resolution (source: [#2455](https://github.com/doctor-school/ds-platform/issues/2455), owner decision [5891297828](https://github.com/doctor-school/ds-platform/issues/2455#issuecomment-5891297828))

> **Status:** feature 021 is live in production (Витрина R1, `release-2026.09.08-1`), so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). Everything above, and the 2026-09-17 amendment's «Which value is navigated to», is read under this amendment. The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) → «Amendment — 2026-09-29», with the identical contract and the owner's decision.

**The mechanism.** Registration hands the doctor to the sign-in host's `/verify` door, the package step (`VerifyRoute`, mounted by `@ds/auth-flow/sign-in-host/route`) the Academy's door uses too; §2's `ConfirmEmail{code, returnTarget}` hop is the 003 verify contract on the sign-in host (address + code) — `POST /v1/sign-in-host/storefront/doctor/verify` for this storefront, `POST /v1/sign-in-host/verify` for the Academy — and the storefront confirm command is withdrawn. The `/verify` mount resolves the arrival once on the server (`resolveRegistrationArrival`, shared with the registration door): the LD-3 guard reconstruction of the carried target, then the ONE public event read (`readReturnEvent`) — a page that answers (live, ended, full) keeps the target; a not-found answer (the эфир no longer exists) drops it, and the LD-4 landing stands; a read that fails says nothing about existence and keeps the target. That render-time answer only draws the panel: the verification letter may arrive long after `/verify` was served, so once the code is accepted and the held credential signed the doctor in, the step asks the same read again through the mount's server action (`completionTargetAction`, closed over the guarded target) and completes whatever that answer keeps through the shared 005 EARS-2 rule. An action that cannot be reached keeps the render-time target — the эфир page answers for itself.

**What this removes from the design above.** §3's `Degraded` branch no longer redirects an ended or full target — that эфир's page is the destination and states what happened; only a vanished эфир degrades, to the LD-4 landing. The 2026-09-17 amendment's «destination comes from the confirm response» is replaced by the shared client resolution; no staleness reason is returned by the confirmation any more.

## Amendment — 2026-09-30: a parked copy of the validated return target is not a breadcrumb (source: [#2443](https://github.com/doctor-school/ds-platform/issues/2443), PR [#2482](https://github.com/doctor-school/ds-platform/pull/2482), owner decision 2026-09-30)

> **Status:** feature 021 is live in production (Витрина R1, `release-2026.09.08-1`), so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). §3's «never … a stored breadcrumb» is read under this amendment. The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) → «Amendment — 2026-09-30», with the provenance (spec authoring, PR [#1557](https://github.com/doctor-school/ds-platform/pull/1557) — no owner decision) and the owner's verbatim decision.

**The mechanism.** The value that reaches a navigation is still the guard's reconstruction. The only stored copy is the `@ds/auth-flow` parking of 014 EARS-6: each host's middleware/proxy parks a guard-clean `returnTo` in the same-origin, host-only cookie `ds_return_to` (900 s) on `/login`, `/register` and `/verify`; the client re-validates it through the same `parseReturnTarget`-family guard when it reads it and clears it on use. The query parameter wins when present; the parked copy is the fallback for a hop that lost it. Referrer and `document.referrer` reads stay excluded.

**Consequence.** On the doctor storefront, a later sign-in that arrives without the query parameter lands on the parked target, as the Academy already does.

## Amendment — 2026-09-30 (2): the parked return target is flow-bound (#2495)

> **Status:** feature 021 is live in production, and the 2026-09-30 amendment above has shipped (`release-2026.09.30-1`), so this is a second dated amendment rather than a rewrite of it (AGENTS.md §6). The source is [#2495](https://github.com/doctor-school/ds-platform/issues/2495); the requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) under the same heading, and the full contract is [`014-requirements-en.md`](../014-event-recordings/014-requirements-en.md) → «Amendment — 2026-09-30 — flow-bound return target (#2495)».

**The mechanism, narrowed.** Each host's middleware/proxy runs the parking rule on four doors — `/login`, `/register`, `/verify` and `/reset`. A door carrying a guard-clean `returnTo` parks it as before; a guest's door without one starts a new flow and expires `ds_return_to`. The parked copy therefore lives only inside the flow that carried it, and stays only as the in-flow safety net behind the query parameter, which every in-flow hop carries.

**[Amended 2026-10-21 ([#3006](https://github.com/doctor-school/ds-platform/issues/3006)) — the parking rule is retired: the storefront doors render no form, and the return path rides the server-side sign-in transaction. See Amendment — 2026-10-21 at the end of this file.]**

**Consequence.** The 2026-09-30 amendment's «a later sign-in that arrives without the query parameter lands on the parked target» holds only while that sign-in continues the carrying flow; a sign-in through a bare door lands per LD-4. The «Войти» link in 003 EARS-23's «account already exists» letter opens a new flow and does not carry the event intent (EARS-10: the target never travels through the letter).

## Amendment — 2026-10-21: registration runs on the sign-in host; the return path rides the sign-in transaction ([#3006](https://github.com/doctor-school/ds-platform/issues/3006))

> **Status:** feature 021 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). §1, §2, §3 and the amendments of 2026-09-17, 2026-09-29, 2026-09-30 and 2026-09-30 (2) are read under it. The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) under the same heading (EARS-20 added). The mechanism is the 003 design amendment of the same date ([`003-design.md`](../003-user-authentication/003-design.md) → «Production amendment — the sign-in host and one sign-out on both storefronts») over ADR-0015 §4; nothing below restates or varies it.

**Route topology (§1).** `apps/doctor`'s `/register` is an entry, not a page: the storefront server creates an interactive transaction with `prompt=create` and answers a top-level redirect to the authorize endpoint. `apps/login` mounts the same `@ds/auth-flow` register and verify routes with `DOCTOR_AUTH_FLOW`, selected by the doctor client's `client_id`; there is no second copy of the form and no sign-in-host variant of it (003 EARS-60). §2's seam with 003 is unchanged — the commands and endpoints are the ones the storefront form calls today, now called by the sign-in host's server.

**The return target (§3), replacing the in-app carry and the parking of 2026-09-30.**

```mermaid
sequenceDiagram
    participant Br as Browser
    participant SF as Doctor storefront server
    participant L as Sign-in host (DOCTOR_AUTH_FLOW)
    Br->>SF: GET /register?returnTo=/events/<slug>?mode=online
    SF->>SF: LD-3 guard → reconstruction; transaction {returnPath, prompt=create, interactive 60 min}
    SF-->>Br: 303 authorize … prompt=create
    Br->>L: registration form → /verify code (same auth request)
    L-->>Br: finalise → 302 storefront callback?code&state
    Br->>SF: GET /auth/callback
    SF->>SF: redeem, mint session; эфир return path → one public event read (not-found → LD-4)
    SF-->>Br: 303 /events/<slug>?mode=online#
```

The value the callback navigates to is still the LD-3 guard's reconstruction, now held in the transaction instead of URLs or `ds_return_to`; the sign-in host never sees it and never chooses a landing. The 2026-09-29 completion check (`completionTargetAction`) moves from the client step to the callback's landing decision, for a registration transaction only; the 2026-09-17 direct navigation (standard S5) is the callback's `303`.

**The return-context card on the sign-in host (EARS-2).** The registration entry's guard result feeds two places: its reconstruction becomes the transaction's return path (above), and the event reference it yields rides 003 EARS-71's entry intent (`{door: register, eventTarget}`, opaque id in `login_hint`). The sign-in host spends the intent on the form's first render and builds the card through the one public event read, exactly as the storefront form does today; an unusable id or an эфир the read does not return renders the form without the card (EARS-3). Mechanism: [`003-design.md`](../003-user-authentication/003-design.md) → «Entry intent» → «Event target».

## Amendment — 2026-11-10: the card subtitle and the consent help carry no «бесплатно» (#2534)

> **Status:** feature 021 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). The requirements-side counterpart is [`021-requirements-en.md`](./021-requirements-en.md) / [`021-requirements-ru.md`](./021-requirements-ru.md) → «Amendment — 2026-11-10».

**The amendment.** The register card subtitle (`@ds/auth-flow` copy `register.description`, mirrored in `apps/portal/messages/ru.json`) reads «За две минуты — нужны только e-mail и пароль.»; the partner-data consent help (`partnerDataItem.help`) reads «Без этого согласия часть материалов недоступна.». Both deliberately depart from `design-source/auth.dc.html`, which still draws the old strings; the canvas is not edited (vendored source), and its next redraw takes the new copy.

## Amendment — 2026-11-11: the vanished-эфир landing carries a one-time notice ([#2272](https://github.com/doctor-school/ds-platform/issues/2272), owner pick «А» [6785531996](https://github.com/doctor-school/ds-platform/issues/2272#issuecomment-6785531996))

> **Status:** feature 021 is live in production, so this is recorded as an amendment rather than an inline rewrite (AGENTS.md §6). §3 and the amendments of 2026-09-17, 2026-09-29 and 2026-10-21 are read under it. The requirements counterpart is [`021-requirements-en.md`](./021-requirements-en.md) → «Amendment — 2026-11-11» (RU: [`021-requirements-ru.md`](./021-requirements-ru.md)), with the identical contract.

**Carry.** Where the storefront callback (`storefrontCallback` → `land()`) or the signed-in entry redirect (`arrivalLanding`) replaces a carried эфир page with the LD-4 landing because the one public event read answered not-found, the `303` it answers appends one fixed marker, `notice=event-gone` (`packages/auth-flow/src/landing-notice/marker.ts`). On a specialty-aware host an LD-4 fallback to `landing.afterLogin` is replaced by the host's `landing.eventsFeed` (doctor: `/events`), so the line stands on the first screen rather than below the home's hero; a remembered specialty keeps `landing.specialtyFeed`, and a direct arrival with no gone эфир keeps LD-4 unchanged. Nothing else travels: no slug, no reason text; any other value means nothing. A failed or unasked read is not «gone» and carries no marker. The sign-in host's doors never decide this landing (their credential step leaves the host for the callback), so the callback is the one place the marker is set.

**Render.** `EventGoneNotice` (`@ds/auth-flow/landing-notice`) is the one shared unit; each landing route that can receive the marker mounts it as the first element of its content column, below the hero band and inside the container of the block it precedes (never between the site header and a full-bleed coloured band) — the doctor events feed (`landing.eventsFeed`, through the events listing's leading slot), the doctor specialty feed (`landing.specialtyFeed`), the Academy listing (`landing.afterLogin`, the same leading slot) — passing its own `searchParams`, so the server render already holds the line. It renders the design system's `Alert` (info, a status region) only for the exact marker, and a client effect then drops the marker from the address bar with `history.replaceState`; no dismiss, no cookie, no storage. The first sentence is the package copy (`EVENT_GONE_NOTICE_COPY`); the second is the host-config value `landing.eventGoneNotice[<landing>]`, naming what that landing shows.

## Amendment — 2027-01-01: the doctor form offers no promo-code field until its value is used ([#5347](https://github.com/doctor-school/ds-platform/issues/5347))

The RU and EN requirements carry the decision under the same heading. For this design it means: the form half of §1 is email and password; the promo-code row of §7 and the «promo code typed» branch of §5 apply only where the field is offered; the three inputs of §8 step 1 are two. The switch is the existing host value `register.promoField`, `false` on both hosts; [#1544](https://github.com/doctor-school/ds-platform/issues/1544) sets it to `true` for the doctor host together with attribution. The vendored `auth` canvas still draws the field and is not edited.
