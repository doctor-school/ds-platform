# `@ds/design-system`

Shared design system for the DS Platform web surfaces — **Tailwind CSS 4 tokens +
shadcn/ui owned-code components** (ADR-0004 §6). Consumed by every Next.js app
(`apps/portal`, later `apps/admin` / `apps/promo` / `apps/cms`).

This is the **graduation** of the package from a stub to the auth-form surface
that feature 003 (user authentication) needs — deliberately _only_ what the
inline auth forms require (issue #82 scope: "out — the full design system"). It
grows per later verticals.

## How it is consumed (no build step)

Components ship as **source `.tsx`**, not a compiled `dist/`. Apps transpile them
through Next's `transpilePackages: ['@ds/design-system']`. That keeps the
owned-code shadcn model intact — you edit the real component, not a vendored
copy — and avoids a publish/build cycle for an internal package.

```ts
import { Button } from "@ds/design-system/button";
import { Form, FormField, FormItem, FormControl } from "@ds/design-system/form";
import { NativeSelect } from "@ds/design-system/native-select";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@ds/design-system/input-otp";
```

**Consumers style through props, never through `className`.** A primitive's look — geometry, spacing, typography, colour, borders, shadow — is owned here and selected with `variant` / `size` / `tone`. The `className` a host or a shared package passes may carry POSITIONAL utilities only: where the element sits and how it participates in its parent's layout (placement, display, flex/grid participation, order, alignment, external margin, overflow, layout width, `sr-only`). If the look you need does not exist, the answer is a new canvas-backed variant ADDED here (an owner design decision on a canvas, ADR-0013 §6), never a class stack at the call site — that is how one component becomes a fork per surface. Enforced as a BLOCK guard, `local/no-primitive-style-override`; the same rule makes a raw `<a>` / `<button>` / `<input>` with non-positional styling an error (compose `Link` / `Button` / `Input` instead), and a disable directive must carry ` -- <reason>`.

Each component is a subpath export (see `package.json` `exports`); the barrel
`@ds/design-system` re-exports all of them.

## Tokens — one place, including `--radius`

`src/styles/globals.css` is the **single token source of truth**. An app pulls it
in once:

```css
/* apps/<app>/app/globals.css */
@import "@ds/design-system/globals.css";
```

`--radius` is declared **once** in `:root`. The `@theme inline` block derives the
whole radius scale (`--radius-sm|md|lg|xl`) from it via `calc()`, and every
component uses the resulting Tailwind `rounded-*` utilities. Change `--radius` in
this one file and every derived component re-rounds — the #82 acceptance
criterion. The same pattern carries the color tokens (`--primary`, `--border`,
`--ring`, …) and their `.dark` overrides.

The `@source "../components"` directive makes Tailwind scan these component
sources (through the workspace symlink) so their utility classes are emitted in
the consuming app's CSS even though they live outside the app tree.

## Component set (003 auth forms)

| Export                                                                                              | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button` (`./button`)                                                                               | `cva` variants — primary / on-primary / outline / ghost / destructive / link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Link` (`./link`)                                                                                   | Nav/footer link — `standalone` / `inline`, semantic `tone="on-primary"`, full interaction states, and `asChild` routing composition (#324)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Input` (`./input`)                                                                                 | Text/email/password field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `DateTimeInput` (`./date-time-input`)                                                               | Date and time on a 24-hour clock, `дд.мм.гггг чч:мм` in every browser language, with the browser's own calendar for the day                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `NativeSelect` (`./native-select`)                                                                  | Native single-select — official shadcn/ui composition, Input-parity shell, quiet decorative chevron, browser-owned keyboard/type-ahead/mobile picker semantics                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `Label` (`./label`)                                                                                 | Radix label primitive                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Card` (`./card`)                                                                                   | `Card` + `Header`/`Title`/`Description`/`Content`/`Footer` — the auth-form shell                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Form` (`./form`)                                                                                   | RHF binding — field primitives, `FormError` (submit error), and focusable linked `FormErrorSummary` for long forms (>3 fields) (ADR-0004 §9; ADR-0013 §7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SaveRefusal`, `SaveRefusalLine`                                                                    | The refusal of a save above a long form or list: `Alert` / `FormError` that scroll into view and take the focus on appearing. A new `attempt` value reveals a repeated refusal again; `Dialog` / `AlertDialog` leave the focus on it when they close. A failed load stays a plain `Alert`                                                                                                                                                                                                                                                                                                                                           |
| `InputOTP` (`./input-otp`)                                                                          | One-time-code field for email-OTP / SMS-OTP (EARS-6/7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `EventList` (`./blocks`)                                                                            | Controlled, fetch-free cross-front event feed — tabs, grouped webinar cards with sticky day/month group plates (`stickyHeaderOffset`, default 0), empty state, and cursor-aware pagination; host apps own data and URL state                                                                                                                                                                                                                                                                                                                                                                                                        |
| `FeedCard` (`./blocks`)                                                                             | The one shared feed card (048 EARS-13 / EARS-19) — renders from the `FeedCard` contract alone, variant by `card.kind`, the whole card one same-tab link; `FeedCardSkeleton` is its placeholder                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `FeedRail` (`./blocks`)                                                                             | The Academy home section «Новости, блог и видео» (048 EARS-14–16) — two-row native-overflow rail with cursor paging over a host-passed `loadPage`, loading / empty / error / next-page-failure states, no auto-motion                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ExpertCard` (`./blocks`)                                                                           | The one card of a person (029 EARS-14) — photo at 3:4 or initials, name, and those of role, credentials, affiliation and first project that are filled in; with `href` the whole card is one link named by the person (031 EARS-15), without it the card is plain; `linkComponent` is the link of the host's router. `distinctCredentials` is the one rule that shows a text equal in role and credentials once                                                                                                                                                                                                                     |
| `ExpertHero`, `ExpertSection`, `ExpertProjects` (`./blocks`)                                        | The expert page of both sites (031, `academy-expert.dc.html`) — the person in the page header, with `catalogHref` under the breadcrumb «Эксперты»; the frame of a section, its line above the heading optional, with its `ExpertSectionSkeleton`; the compact linked project rows with the person's role in each, `projectPage` the base of their addresses, headed by `expertProjectsHeading(count)`. Fetch-free: the host mounts a section only with content or with the failure of its read                                                                                                                                      |
| `OrganisationHero`, `OrganisationMark`, `OrganisationCard`, `OrganisationCardSkeleton` (`./blocks`) | The Academy partner page and partners catalogue (032, `academy-partner.dc.html`, `academy-partners.dc.html`) — the organisation in the page header: the breadcrumb to the catalogue, the logo or the two-letter mark, the name, the roles and the description, an absent one leaving no line; the card of the catalogue: one link with the mark, the name, the roles, three lines of the description and the counts «3 проекта · 1 мероприятие» without a zero, the events only when the host passes them                                                                                                                           |
| `ActionPlate` (`./blocks`)                                                                          | The plate that closes a page (030 / 031) — a title, a line and the buttons that lead on; the host sets its place; `density="compact"` is the measure of the partner canvases                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `WebinarCard` (`./webinar-card`)                                                                    | The one event card of both storefronts (004 EARS-8, 019 EARS-2) — time plate with the viewer-zone time and zone label, the participation-format mark under the time (`format` + `formatLabel`, the city inside it) and the kind kicker (`kindLabel`), the hybrid venue-local start in its own line (`venueTimeLabel`, 004 EARS-12), the recording line on past cards only, one chip row (НМО, Pul cost, sign-up count, seats), live / registered / sold-out / past states and the room-entry CTA; all copy is host-supplied; `singleTabStop` takes the past card’s button to the card’s own page out of the tab order (031 EARS-19) |
| `EventFormatMark` (`./event-format-mark`)                                                           | The participation-format mark (019 EARS-2, #4803) — icon + caller word for online / in person / hybrid, `plate` (framed on the card time plate, city inside, muted on past/cancelled) and `row` (agenda and «Мои события» rows) looks; `EventFormatCalendarIcon` is its one-icon form for month-grid pills and the legend                                                                                                                                                                                                                                                                                                           |
| `AuthShell` (`./blocks`)                                                                            | The canvas auth FRAME — `AuthLayout` plus the three-zone brand panel (mark pinned top-left · value prop · footer line), with the 021 return-context swap that also widens the split; one canonical frame both storefronts project, brand assets / copy / app policy stay app glue (#1666)                                                                                                                                                                                                                                                                                                                                           |
| `LoginCard` (`./blocks`)                                                                            | Whole sign-in composition — `AuthCard` frame, password / one-time-code tabs, both forms, and the code-entry stage on `OtpFocusScreen`; one canonical block both storefronts project (#1666)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PasswordRecoveryCard` (`./blocks`)                                                                 | Whole password-recovery composition — stage-tracking `AuthCard` frame, the identifier request form, and the complete step submitting code + new password together with the shared resend cooldown; one canonical block both storefronts project (#1666)                                                                                                                                                                                                                                                                                                                                                                             |
| `EmailConfirmCard` (`./blocks`)                                                                     | Whole post-registration confirmation composition — the one code step on `OtpFocusScreen` (six cells, auto-submit, resend with cooldown, «← Изменить почту» back link, 003 EARS-42) and the server-confirmed success row; never branches on account existence; one canonical block both storefronts project (#1666)                                                                                                                                                                                                                                                                                                                  |
| `LegalDocument` (`./legal-document`)                                                                | Canonical legal/document reading surface (028) — hero poster with back link, title and «редакция от <дата>», one-source table of contents (sticky aside at `xl`, collapsed `<details>` list below), Markdown body, and the «Другие документы» catalogue with a per-row «обновлено» chip; all four `state` values (`normal` / `loading` / `error` / `not-found`) render inside the SAME shell, host apps own routing, copy overrides and the `updated` fact                                                                                                                                                                          |
| `RichTextContent` (`./rich-text-content`)                                                           | The ONE renderer of a material body (048 EARS-2 / EARS-12) — walks only the `@ds/schemas` `material-body.ts` allowlist (h2/h3, paragraph, bold, italic, hard break, lists, block quote, links as `Link variant="inline"`) into React elements, drops anything else; `academy.doctor.school` links same tab, other hosts `target="_blank" rel="noopener noreferrer"`; canvas `academy-material.dc.html`                                                                                                                                                                                                                              |
| `RichTextEditor` (`./rich-text-editor`)                                                             | Admin editor of a material body (048 EARS-2) — TipTap with StarterKit trimmed to the body allowlist + Link (`href` only, protocols limited, autolink), so a paste drops images, tables, colours and fonts by schema; toolbar = the allowlist (`FilterChip` toggles), link field refuses a non-absolute / non-https/http/mailto target; emits `materialBodySchema`-valid JSON                                                                                                                                                                                                                                                        |
| `ContactChip` (`./contact-chip`)                                                                    | Contact/social link chip — channel icon plus label; `mailto:` / `tel:` stay in place, `https:` opens with `target="_blank" rel="noopener noreferrer"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Sheet` (`./sheet`)                                                                                 | Side panel / record inspector — official shadcn/ui `sheet` on Radix Dialog; `SheetContent` `side` (right/left) × `size` (md ≈ ⅓ viewport, min 360px / lg ≈ ½); non-modal beside a live page at ≥ `lg`, modal full cover below; `onNavigate` pages records on ↑/↓ (never from a field); `SheetBody` is the only scrolling region, `SheetFooter` holds the actions                                                                                                                                                                                                                                                                    |
| `EventsFilter` (`./events-filter`)                                                                  | The one events facet panel of both storefronts (019 EARS-7, `events-facets.dc.html`) — `host` picks the facet set (doctor: name search, specialty scope chips + Combobox, format, kind, city, direction, «Только с НМО»; Academy: project, expert, topic), Combobox facets show picks as removable chips, header «Фильтры» + «Применено: N» + «Сбросить» only while applied, `showHeader={false}` for the mobile sheet body; `countAppliedFacets` is the one count rule                                                                                                                                                             |
| facet fields (`./facet-fields`)                                                                     | The event-free fields of every list (050 EARS-2): `ComboFacet`, `ChipFacet`, `SwitchFacet`, `ModeOrListFacet`, `SearchFacet` with `useSearchDraft`, `AppliedChip`, and the focus return after a removed chip. `EventsFilter` and `@ds/listing` compose them                                                                                                                                                                                                                                                                                                                                                                         |

Forms follow the ADR-0004 §9 pattern: **RHF + `@hookform/resolvers/zod` + shadcn
`<Form>`**, with the Zod schema imported from the SSOT (`@ds/schemas`, once the
auth schemas land in F1/F2). Field-tier components take a bound RHF field and own
nothing above it. Block-tier auth compositions (`AuthShell`, `LoginCard`,
`PasswordRecoveryCard`, `EmailConfirmCard`) own field
composition, the field-level schemas from `./fields`, and state presentation
(pending / error / stage); the host app owns copy, the validation resolver,
transport, routing and env.

Blocks render no `<main>` landmark (#2664): the route group's shell — the host
layout — owns the page's one `<main>`, so a block renders a `<div>` or
`<section>` with the same classes and test ids (`EventPageShell`'s grid keeps
`data-testid="event-page-main"` on a `<div>`).

### Surface-safe primary-surface contracts

Controls on the invariant `bg-primary-surface` blue request the semantic
`tone="on-primary"` contract instead of overriding child classes at the app
call-site. `Checkbox` applies full-strength `text-primary-surface-foreground` to
its visible label (enabled and disabled); `FormMessage` and `FormError` apply the
same AA-safe foreground while preserving their existing glyph and weight.
`Link` uses that foreground at rest, keeps its underline/focus affordances, and
uses the AA-safe `primary-surface-muted` token for its active delta. Omit `tone`
(or pass `default`) everywhere else; the original
`text-foreground`/`text-destructive-text`/`text-primary-action` behavior remains
unchanged.

The raised action uses the variant API instead: `Button variant="on-primary"`.
It composes the existing invariant white-chip roles
(`bg-header-foreground text-header-chip-foreground shadow-header-chip`) so the
CTA remains white with navy text and a dark hard cast in both themes. Hover,
active, focus-visible, disabled, and `loading` behavior stay owned by `Button`.

## Interaction-state contract (ADR-0013 §7)

Interaction quality (cursor, hover, active, focus-visible, disabled, loading,
reduced-motion) is **guaranteed by a layered defence**, not the diligence of a
page author:

1. **Layer 1 — global base-reset** (`src/styles/globals.css` `@layer base`):
   restores `cursor: pointer` for enabled interactive elements / `not-allowed`
   for `:disabled`, plus a `prefers-reduced-motion` guard. Cursor is owned
   **here, once** — primitives never repeat it.
2. **Layer 2 — primitive contract**: each styled clickable composes the shared
   `interactiveBase` fragment (`./primitives/interactive-base.ts` — focus-visible
   ring + colour transition + disabled dim) and adds its own token-only `hover:`
   / `active:` feedback. `Button` and `TabsTrigger` are the reference impls.
3. **Layer 3 — static lint** (`pnpm lint:interaction-states`, CI job, #269):
   fails (WARN in Phase 0) if the layer-1 reset is deleted, if `interactiveBase`
   loses its focus ring, or if a styled clickable (`button` / `[role="button"]` /
   Radix `*.Trigger`) ships without a `hover:` affordance or a focus ring.

When you add a new clickable primitive, compose `interactiveBase` and declare a
token-only `hover:` state — the lint and the `build-ui-from-design-system`
live-verify audit both check for it. To opt a genuine exception out, mark it with
`/* interaction-states-ok: <reason> */`.

### Async-submit pending (`loading`, ADR-0013 §7 / #337)

Any submit whose handler **awaits a network call** drives `Button`'s `loading`
prop from the form's in-flight flag — **not** a bare `disabled`:

```tsx
// ✅ pending feedback: spinner + aria-busy + disabled-while-loading (one prop)
<Button type="submit" loading={form.formState.isSubmitting}>Войти</Button>

// ❌ static disabled — the surface "appears to hang", no progress signal (#337)
<Button type="submit" disabled={form.formState.isSubmitting}>Войти</Button>
```

`loading` renders the determinate spinner, sets `aria-busy`, **and** disables the
control while busy (so it is also the double-submit guard); the spin is neutralised
under `prefers-reduced-motion` by the layer-1 reset while `aria-busy` still
announces. `disabled` stays for **non-submit** controls gated by cooldown/validity
(resend, change-method). The `submit-pending` lint (`pnpm lint:submit-pending`, CI
job, WARN) flags a `type="submit"` disabled by an in-flight flag with no `loading`;
opt a genuine exception out with `/* submit-pending-ok: <reason> */`.

## Form layout standard (ADR-0013 §7)

Form vertical rhythm and validation messaging are a **contract**, not per-screen
care — tight resting rhythm, no over-spacing, and an error that reads as part of
**its** field. These are the concrete token-only classes `#333` implements against
(the decision is ADR-0013 §7; the rationale + research citations live in the
design constitution → _Field_ + _Error & validation display_). **Token-only: no
arbitrary `[...]` values** — every class below
resolves to an existing scale token (the §5 / `#269` arbitrary-value guard must
stay green).

| Concern              | Value                                                                         | Notes                                                                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Label ↔ control gap  | `flex flex-col gap-2.5` (10 px)                                               | `FormItem` inner gap; `2.5` not `1.5` so the control's `interactiveBase` `focus-visible:ring-2 ring-offset-2` (~4 px above the input) does not touch the label on focus (ring-clearance, #227/#267 live-proven)           |
| Field-group spacing  | `space-y-4` (16 px)                                                           | set on the `<form>` / fields wrapper, **not** the `FormItem`; **larger** than the 10 px in-field gap so an on-demand message stays closer to its own field than to the next field's label (proximity, #333 owner finding) |
| Field height         | `h-11`                                                                        | `Input` / `NativeSelect` single-line controls                                                                                                                                                                             |
| Message (inline)     | `text-xs` (12 px), rendered on demand                                         | **no reserved height** — renders only when there is a helper or an error; small and **not bold** (#333 owner finding)                                                                                                     |
| Helper (resting)     | `text-xs text-muted-foreground`                                               | shown by default; **omit `FormMessage` children** for a field with no helper → nothing renders at rest                                                                                                                    |
| Error (swap-in)      | `text-xs text-destructive` (`role=alert`)                                     | replaces the helper **in place**; the field's invalidity is also carried by the input border (below)                                                                                                                      |
| Input invalid        | `aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive` | error marks the **field** (border + ring), label stays **neutral** — no "red mush" (#333 K-3)                                                                                                                             |
| No helper + no error | render **nothing**                                                            | field stacks on the `space-y-4` rhythm; **never** a blank reserved line (the slice-B over-spacing, #333 K-1)                                                                                                              |

**Inline message (1A).** `FormMessage` returns `null` when it has neither a
helper (`children`) nor an error — a resting field reserves **no** blank line (the
slice-B `min-h-5` over-spacing, K-1). When present it shows the helper (muted) by
default and **swaps the error into its place** (`role="alert"`, destructive) on
failure — the two never coexist. The accepted cost is a small one-line downward
shift when an error appears; validation is **on blur** (`mode: onTouched`) so it
never fires mid-typing. Long forms (**>3 fields**) additionally render
`<FormErrorSummary>` **below the submit button**. Pass localized
`{ fieldId, message }` items in field order, hold its forwarded `HTMLDivElement`
ref, and call `ref.current?.focus()` after a rejected submit. The summary owns
`role="alert"`, `tabIndex={-1}`, its accessible heading, and native `#fieldId`
links that focus their target controls on activation; `errors={[]}` renders
nothing. App copy and validation wiring stay in the app.

**Date and time.** `DateTimeInput` is `Input` with a mask: `дд.мм.гггг чч:мм` on a
24-hour clock in every browser language, because a native `datetime-local` takes
its order and its AM / PM from the browser. The field takes no date and no time that
do not exist: a key, a paste or a drop after which the text could not be completed to
a real one (years 2000 to 2099) changes nothing. A stored value of any year is shown.
The value is `YYYY-MM-DDTHH:mm`, or the text as typed while it is not whole; then
`dateTimeProblem(value)` is `"unfinished"` and the app refuses it with its own copy
when the field is left and on a save.
Every state is `Input`'s; `pr-12` leaves room for the calendar button (`w-11`,
`text-muted-foreground`, hover `text-primary-action`, active `text-foreground`,
focus-visible `shadow-focus`), which opens the browser's calendar of a hidden
`type="date"` and sets the day only. `calendarLabel` is app copy. Never put a
`datetime-local` on a screen.

**Native single-select.** `NativeSelect` is an owned adaptation of official
shadcn/ui `NativeSelect` (MIT). It remains a real `<select>` — the browser owns
keyboard arrows, type-ahead, form submission, and the mobile picker — with only a
pointer-inert, `aria-hidden` chevron layered above it. Its token-only shell matches
`Input`: `h-11 w-full border-2 bg-background px-3.5 py-3 pr-10 text-sm`; empty
uses `border-hairline text-muted-foreground`, filled uses
`border-border text-foreground`, hover uses `border-ring`, active uses
`border-primary-action bg-muted`, focus-visible uses
`border-ring shadow-focus`, invalid uses
`border-destructive bg-destructive-tint`, and disabled uses
`border-hairline bg-muted text-muted-foreground`. Use a disabled empty option as
the placeholder; never preselect a real answer in a required field.
A browser never wraps a select's own value, so a control whose option labels
are product copy that can outgrow a narrow column passes `wrapValue`: the
visible box becomes a pointer-inert, `aria-hidden` mirror of the chosen option
(`min-h-11`, wrapping, same token states via `peer-*`) and the real select is
laid transparently over it — still the native control for every interaction.
`DataTable`'s below-`md` «Сортировка» select uses it (#2838).

**One error-style source.** The error look (`text-xs text-destructive`,
`role="alert"`) lives in **one place** — `FormMessage` (field-level) and
`FormError` (form-level submit/auth error, e.g. the EARS-16 generic outcome) both
compose the shared tone constants in `form.tsx`. A page renders
`<FormError>{error}</FormError>`, **never** a hand-typed raw `<p role="alert"
className="…">` — duplicating the error style per screen is the #333 Stage-B
finding the design system exists to prevent.

On `bg-primary-surface`, compose `tone="on-primary"` on `FormMessage` /
`FormError`; the primitive swaps only the semantic text colour to
`text-primary-surface-foreground`. Do not repeat a `className` override in the
page.

```
FormItem            → flex flex-col gap-2.5  (label ↔ control, tight + ring-clearing)
  FormLabel                                  (neutral on error — no text-destructive)
  FormControl        → Input / NativeSelect h-11 (aria-invalid → destructive border + tint)
  FormMessage        → text-xs, on demand    (helper muted; error swaps in place; null when empty)
<form> / fields      → space-y-4             (16 px — message hugs its field, not the next)
  submit button
  FormErrorSummary   → alert + linked errors (long forms only; programmatic focus target)
```

**Enforcement.** Two static guards keep this contract from silently regressing
(both WARN in Phase 0, fixture-tested in `@ds/lint-guard-tests`): `form-error`
(#339) flags a hand-typed `role="alert"` + `text-destructive` error block that
bypasses `FormError` / `FormMessage`; `form-rhythm` (#334) flags the three #333
defects — a `min-h-*` reserved blank line on a message (K-1), a duplicate
`formDescriptionId` (a `<FormDescription>` beside a `<FormMessage>`), and a
`text-destructive` label in the error state (K-3). Each takes a
`/* form-error-ok: */` / `/* form-rhythm-ok: */` reasoned opt-out.

### Clickable state matrix (the values for `#324`)

| Kind                    | Resting                                                                                                                                  | Hover                                                                                      | Active                          | Disabled                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------- |
| `Button` default        | `bg-primary-action text-primary-foreground shadow`                                                                                       | `hover:bg-primary-hover`                                                                   | `active:bg-primary-pressed`     | `disabled:opacity-50 disabled:pointer-events-none` + L1 `not-allowed` |
| `Button` on-primary     | `bg-header-foreground text-header-chip-foreground shadow-header-chip`                                                                    | `hover:shadow-header-chip-hover`                                                           | `active:shadow-none`            | same                                                                  |
| `Button` secondary      | `bg-secondary text-secondary-foreground` **`border border-input`** `shadow-sm`                                                           | `hover:border-ring hover:bg-secondary/70`                                                  | `active:bg-secondary/60`        | same                                                                  |
| `Button` outline        | `border border-input bg-background shadow-sm`                                                                                            | `hover:bg-accent hover:text-accent-foreground`                                             | `active:bg-accent/80`           | same                                                                  |
| `Button` ghost          | —                                                                                                                                        | `hover:bg-accent hover:text-accent-foreground`                                             | `active:bg-accent/80`           | same                                                                  |
| `Link` / `link`         | `text-primary-action` (blue.700, AA on white; no underline)                                                                              | `hover:underline underline-offset-4`                                                       | `active:text-primary-action/80` | `disabled:opacity-50` + L1 `not-allowed`                              |
| `TabsTrigger`           | inactive `text-foreground/60` `px-3 py-1`; `TabsList` **`gap-2` track**                                                                  | `data-[state=inactive]:hover:bg-background/50 data-[state=inactive]:hover:text-foreground` | —                               | `disabled:opacity-50`                                                 |
| `TabsTrigger` active    | `data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow`                                       | —                                                                                          | —                               | —                                                                     |
| `DataTable` row/card    | `bg-card text-foreground`                                                                                                                | `hover:bg-tint`                                                                            | `has-[:active]:bg-tint-pressed` | —                                                                     |
| `DataTable` sort header | `<button>` in `<th aria-sort>`; inactive `text-foreground` + `text-muted-2` ⇅; active `text-tint-foreground` + `text-primary-action` ↑/↓ | `hover:bg-tint`                                                                            | —                               | `focus-visible:shadow-focus`                                          |

- **Disabled vs secondary (#2):** secondary is told apart from disabled by a
  **`border border-input` + pointer cursor + live hover**, never by fill depth.
  Disabled is the **combination** `opacity-50` + L1 `cursor: not-allowed` +
  `pointer-events-none` — dimmed _and_ inert _and_ not-allowed cursor.
- **Link (#3):** the new `Link` primitive composes `interactiveBase` (focus ring)
  - `text-primary-action hover:underline underline-offset-4 active:text-primary-action/80`; no
    resting underline on standalone nav links, resting underline on in-body links.
  - on `bg-primary-surface`, pass `tone="on-primary"` for
    `text-primary-surface-foreground active:text-primary-surface-muted`; the
    underline and `focus-visible:shadow-focus` contract is unchanged.
- **Segment separation (#4, redone in #333):** `TabsList` carries a `gap-2` track
  between segments so an inactive segment's `hover:bg-background/50` never butts
  flush against the active segment (the slice-B hover-gluing defect, K-2). The
  transparent-border-only inset was not enough — the gap is the fix.
- **DataTable sort header (044 EARS-22, owner S1 #2316):** a column opts in with
  `sortKey`; the table is controlled through `sort` + `onSortChange`. Every sortable
  header always shows the muted double arrow, the active one a single direction
  arrow in the AA-safe `primary-action` accent; first click ascending, a click on
  the active header reverses, another header replaces — one sort at a time. With
  `defaultSort` the header is the tri-state cycle (owner Stage-B, #2757): a third
  click on a descending column returns to the default order (the default column
  toggles), and `sortActionLabel` puts what the next click does on the button's
  `title` («Сортировать по убыванию», «Сбросить сортировку»).
  The body cells of the sorted column sit on the faint `table-sorted` surface at
  rest (the header keeps no fill; a clickable row's hover / pressed tint wins over
  it). `TableRow` and the sorted cells carry no colour transition: the hover /
  pressed tint is instant (owner Stage-B, #2757), so the sorted cell of a hovered
  row repaints in the same frame as the row — never a beat behind it. A column's optional `headerDetail` is a smaller second line under its title.
  The sort button takes its name from the two visible lines, joined by a space.
  The card term and the sort select use «title · detail».
  The sort button follows the column's `align`. Below `md` the cards have no
  headers, so `sortSelect` renders a «Сортировка» `NativeSelect` (column ×
  direction). A table without `sortKey` is unchanged.
- **DataTable row/card (#1578):** whole-record activation remains a real stretched
  link/button. The containing desktop row and mobile card react to that target's
  live `:active` state through `has-[:active]:bg-tint-pressed`: light blue.200 and
  dark blue.700, the owner-picked one-step continuation after `hover:bg-tint`.
  Press adds no boundary, movement, or focus shadow. In dark mode, the muted
  context lifts to `foreground` while pressed so normal-size copy remains AA-safe;
  keyboard focus keeps its separate `focus-within:shadow-focus` contract.

## Layout & spatial rhythm (source §09)

Space is composed by **semantic ROLE**, not by eye. Each role names _where_ a gap
belongs and resolves to a §03-scale value through a generated token, so every
surface stays in the same rhythm. The roles are DTCG tokens (`semantic.json`
`space.*`) surfaced as named Tailwind v4 spacing utilities via the
`--spacing-<role>` `@theme` namespace — `p-inset`, `gap-controls`, `space-y-section`,
`-mx-gutter`, … — exactly like `p-4`/`gap-2`, but token-named. **Token-only: reach
for the role utility, not a raw step, when the gap has a role.**

| Role        | Token / utility                          | Canonical | Source set                                                                                                                                                                                           | Where                                                                                                                                             |
| ----------- | ---------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inset`     | `p-inset` (`--spacing-inset`)            | 24px      | 16 · 20 · 24 · 30                                                                                                                                                                                    | Padding INSIDE cards, panels, buttons                                                                                                             |
| `stack`     | `space-y-stack-sm layout:space-y-stack`  | 20 → 28px | 20 моб · 28 десктоп — owner Stage-B decision 2026-07-06, supersedes canvas gap:0                                                                                                                     | Gap BETWEEN cards in a list                                                                                                                       |
| `section`   | `space-y-section` (`--spacing-section`)  | 32 → 48px | 32 моб (`section-sm`) · 44 · 48 — owner Stage-B decision 2026-07-06 (extends the stack-sm override: mobile rhythm = 20 intra-day / 32 between days), supersedes the canvas's flush mobile day header | Rhythm BETWEEN meaning blocks / sections                                                                                                          |
| `controls`  | `gap-controls` (`--spacing-controls`)    | 12px      | 8 · 10 · 12                                                                                                                                                                                          | Between chips, buttons, fields                                                                                                                    |
| `inline`    | `gap-inline` (`--spacing-inline`)        | 8px       | 6 · 8                                                                                                                                                                                                | Icon ↔ text, label ↔ value                                                                                                                        |
| `day-band`  | `-mx-4 layout:-mx-gutter` (bleed)        | 0 (bleed) | —                                                                                                                                                                                                    | The day plate sits flush + bleeds to the edges                                                                                                    |
| `gutter-sm` | `px-gutter-sm` · `-mx-gutter-sm` (bleed) | 16px      | auth.dc.html 37 (§09 mobile edge)                                                                                                                                                                    | The auth form column's mobile gutter AND the bleed of a plate inside it (return-context plate) — one token, so the bleed always equals the gutter |

The **responsive** roles compose with the `layout:` breakpoint variant. Mobile
rhythm is a recorded product-owner Stage-B decision (2026-07-06), superseding
the canvas's flush mobile treatment: `stack` narrows to `stack-sm` (20px)
between cards within a day (`space-y-stack-sm layout:space-y-stack`), and
`section` narrows to `section-sm` (32px) above the next day group
(`mt-section-sm layout:mt-0` on every group but the first) — 20 intra-day / 32
between days, while the day band itself stays flush (0) to its own first card.
The gutter switches from a fixed 16px to the clamp — owned for you by
`Container` (below).

### Container (`./container`)

The **content column**. It centres the page column, caps its width, and owns the
responsive gutter + breakpoint so surfaces never re-derive layout by eye:

```tsx
import { Container } from "@ds/design-system/container";

<Container>{/* content — capped 1104px, centred, clamp gutter */}</Container>
<Container variant="calendar">{/* wider calendar surfaces — 1240px content */}</Container>
```

- **`content`** (default) caps at **1104px** (`max-w-content`); **`calendar`** caps
  at **1336px border-box = 1240px of content** inside the 48px desktop-max gutter
  (`max-w-calendar` — the canvas content-box `main{max-width:1240px}` translated
  to Tailwind's border-box, #1080) — the `--container-*` tokens.
- **≥ 901px** (the `layout:` breakpoint, `--breakpoint-layout`) — the cap engages,
  the column centres (`mx-auto`), the gutter is `clamp(16px, 4vw, 48px)`
  (`px-gutter`), and the offset shadows sit clear of the viewport edge.
- **≤ 900px** — edge-to-edge: **no** max-width cap, a **fixed 16px** gutter (`px-4`).
  The fixed gutter is what lets a `DayBand` plate or a card bleed to the viewport
  edge cleanly (`-mx-4 layout:-mx-gutter`).

### Event-time slot (`--container-zone-label`)

| Token                    | Utility            | Value  | Where                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--container-zone-label` | `min-w-zone-label` | `10ch` | The zone label beside every event time (the rule: 004 EARS-12; the width: 004-design §6.1, §6.2): reserves the width of the longest label, nine characters («МСК+10:45»), so the post-hydration swap from «МСК» to the viewer-zone label changes text only — no layout shift. Pair the time and its label with `tabular-nums`. The label comes from `formatEventTime` (`@ds/schemas`). |

Baseline (source §09 «Hit-target»): interactive targets ≥ **44×44**, a **3px**
focus ring (`shadow-focus`), **AA** text contrast — all already carried by the
primitives' interaction contract above.

The live rhythm composition (Container + stack + section + day-band bleed, both
breakpoints × both themes) is the `apps/showcase` **Layout & rhythm** section.

## Adding a component later

This package follows the shadcn **owned-code** convention: components are copied
in and edited locally (not an npm dependency). When a later vertical needs a new
primitive, add it under `src/components/`, give it a subpath in `exports`, and
re-export from `src/index.ts`. A Storybook is deferred (ADR-0004 OQ-F9: team ≥2
frontend or >20 components).
