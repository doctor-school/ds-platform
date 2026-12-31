"use client";

import { type ReactNode, useState } from "react";
import { useForm, type FieldValues, type Resolver } from "react-hook-form";
import type {
  MaterialBody,
  MaterialBodyMark,
  MaterialBodyText,
  FeedCard as FeedCardData,
  FeedPostCard,
  FeedVideoCard,
  PublicFeedPage,
} from "@ds/schemas";
import { RichTextContent } from "@ds/design-system/rich-text-content";

import {
  AccountProfileCard,
  AuthCard,
  AuthLayout,
  AuthShell,
  Combobox,
  DataTable,
  DayAgenda,
  EmailConfirmCard,
  EmptyState,
  LifecycleStepper,
  ActionPlate,
  ExpertCard,
  ExpertCardSkeleton,
  ExpertHero,
  ExpertProjects,
  ExpertSection,
  ExpertSectionSkeleton,
  OrganisationCard,
  OrganisationCardSkeleton,
  OrganisationHero,
  OrganisationMark,
  expertProjectsHeading,
  FeedCard,
  FeedCardSkeleton,
  FeedRail,
  EventFormatBlock,
  EventList,
  EventPageHero,
  EventPageShell,
  EventPartnersSection,
  EventPageSkeleton,
  EventPageStateFrame,
  EventSignupCard,
  EventSpeakerCard,
  PointsPlate,
  LiveEventStrip,
  EventAboutSection,
  EventProgrammeSection,
  EventPageKicker,
  AppliedChip,
  ChipFacet,
  ComboFacet,
  FilterBar,
  FilterBarTextField,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
  FormActions,
  FormDerivedNote,
  FormFieldGroup,
  FormSection,
  FormSeparator,
  LegalDocument,
  LoginCard,
  RegisterCard,
  MonthCalendarGrid,
  MonthDotGrid,
  MonthPicker,
  OtpFocusScreen,
  Pagination,
  PasswordRecoveryCard,
  RegistrationSuccessCard,
  type AccountPhoneActions,
  type AccountProfileCardCopy,
  type ComboboxOption,
  type DataTableColumn,
  type DotGridCell,
  type EventListTab,
  type EmailConfirmCardCopy,
  type EmailConfirmValues,
  type EventSignupCardProps,
  type LegalDocumentContent,
  type LegalDocumentNeighbour,
  type LegalDocumentState,
  type LoginCardCopy,
  type RegisterCardConsentItem,
  type RegisterCardCopy,
  type RegisterCardProps,
  type LoginCardMethod,
  type LoginCardOtpRequestValues,
  type LoginCardOtpVerifyValues,
  type LoginCardPasswordValues,
  type MonthGridCell,
  type MonthPickerCell,
  type PasswordRecoveryCardCopy,
  type PasswordRecoveryCompleteValues,
  type PasswordRecoveryRequestValues,
  type PasswordRecoveryStage,
  type ExpertCardProps,
  type ExpertHeroProps,
  type OrganisationCardProps,
  type OrganisationHeroProps,
  type ExpertProjectsProps,
  type FeedContentCardData,
} from "@ds/design-system/blocks";
import type { MyProfile } from "@ds/schemas";
import { Badge } from "@ds/design-system/badge";
import { Button } from "@ds/design-system/button";
import { Input } from "@ds/design-system/input";
import { Label } from "@ds/design-system/label";
import { Link } from "@ds/design-system/link";
import { NativeSelect } from "@ds/design-system/native-select";
import { Form, FormField } from "@ds/design-system/form";
import {
  EmailField,
  PasswordField,
  PhoneFieldSchema,
} from "@ds/design-system/fields";

/**
 * Blocks section (design-system-showcase spec §3.3). Each exported
 * `@ds/design-system` block — `AuthCard`, `AuthLayout`, `OtpFocusScreen` — is
 * presented as a **reusable unit**, the same unit-as-subject framing as Tokens
 * (§3.1) and Primitives (§3.2). After two corrected circles (#348 re-staged the
 * branded product screen — a MIRROR; #390 filled slots with raw prop NAMES — a
 * wireframe), the researched DS-doc middle ground (shadcn/ui Blocks · Storybook
 * autodocs · MUI · Carbon) and the owner's Stage-A pick (#386, Layout = Stacked)
 * settle each block as, vertically:
 *
 *   1. a realistic-but-neutral live render — the REAL composed block with
 *      representative content ("Sign in" / "you@example.com"), never product
 *      marketing and never raw prop names;
 *   2. a slots/props table — the real contract (name · type · required · desc);
 *   3. a state matrix — the states a consumer must handle.
 *
 * The showcase is a VIEWER (spec §2.4): the blocks render their own real composed
 * primitives, branded by their own tokens (`AuthLayout`'s brand panel paints from
 * the semantic `primary-surface` token), and nothing is re-implemented. No usage
 * code snippet is fabricated — mature systems auto-extract code from source so it
 * cannot drift; a hand-typed one would be the drift opt-out, so it is omitted.
 */

/* ------------------------------------------------------------------ */
/* Shared chrome — mirrors the primitives view so all sections read alike */
/* ------------------------------------------------------------------ */

/** Section frame: a titled block with an export-name caption. */
function BlockSection({
  title,
  exportsLine,
  children,
}: {
  title: string;
  exportsLine: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5 border-t border-border pt-8">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        <code className="font-mono text-xs text-muted-foreground">
          {exportsLine}
        </code>
      </div>
      {children}
    </section>
  );
}

/** A labelled sub-row inside a section (Preview / Slots / State matrix). */
function SubRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-foreground">{label}</span>
      {children}
    </div>
  );
}

/** A bordered canvas around a realistic render (the Storybook "preview" convention). */
function Canvas({ children }: { children: ReactNode }) {
  return (
    // `min-w-0` + `max-w-full`: a grid/flex item defaults to `min-width: auto`, so a wide
    // specimen grew the cell past a 390px viewport and pushed the PAGE sideways instead of
    // scrolling inside its own canvas.
    <div className="flex min-w-0 max-w-full justify-center overflow-x-auto rounded-lg border border-border bg-muted p-8">
      {children}
    </div>
  );
}

/** The same canvas for a specimen that must fill the row rather than sit centred. */
function WideCanvas({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 max-w-full overflow-x-auto rounded-lg border border-border bg-muted p-8">
      {children}
    </div>
  );
}

type PropRow = {
  name: string;
  type: string;
  required: boolean;
  description: string;
};

/** The slots/props contract table — name · type · required · description. */
function PropsTable({ rows }: { rows: PropRow[] }) {
  return (
    // `overflow-x-auto`, not `overflow-hidden`: the doc table's four columns exceed a
    // 390px viewport, and without its own scroller the widest section pushed the whole
    // PAGE into horizontal overflow (documentWidth 570 vs innerWidth 390).
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-muted">
            <th className="px-3 py-2 font-medium text-foreground">
              Slot / prop
            </th>
            <th className="px-3 py-2 font-medium text-foreground">Type</th>
            <th className="px-3 py-2 font-medium text-foreground">Required</th>
            <th className="px-3 py-2 font-medium text-foreground">
              Description
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.name}
              className="border-b border-border last:border-0 align-top"
            >
              <td className="px-3 py-2">
                <code className="font-mono text-xs text-foreground">
                  {r.name}
                </code>
              </td>
              <td className="px-3 py-2">
                <code className="font-mono text-xs text-muted-foreground">
                  {r.type}
                </code>
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                {r.required ? "required" : "optional"}
              </td>
              <td className="px-3 py-2 text-sm text-muted-foreground">
                {r.description}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A labelled state-matrix cell — the state name (+ the prop that drives it) above its sample. */
function StateCase({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    // `min-w-0`: the matrix cell is a grid item, and its `min-width: auto` default let a
    // wide specimen grow the cell past the viewport instead of scrolling inside itself.
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <span className="font-mono text-xs text-muted-foreground">{label}</span>
        {note ? (
          // muted-foreground at full strength (the AA-safe quiet tier, #270); an
          // opacity modifier (`/70`) dims it below WCAG-AA and is caught by the
          // retargeted axe scan (#351).
          <span className="text-xs text-muted-foreground">{note}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** A neutral leading glyph for an `icon` / logo slot — illustrative, not a brand mark. */
function LockGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ?? "size-5 text-muted-foreground"}
      aria-hidden="true"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* AuthCard                                                             */
/* ------------------------------------------------------------------ */

const AUTH_CARD_PROPS: PropRow[] = [
  {
    name: "icon",
    type: "ReactNode",
    required: false,
    description: "Glyph rendered in a tint badge tile above the title.",
  },
  {
    name: "title",
    type: "ReactNode",
    required: true,
    description: "Card title.",
  },
  {
    name: "description",
    type: "ReactNode",
    required: false,
    description: "Sub-copy under the title.",
  },
  {
    name: "children",
    type: "ReactNode",
    required: true,
    description: "App-owned form / body — composes any primitives.",
  },
  {
    name: "footer",
    type: "ReactNode",
    required: false,
    description: "Secondary links (e.g. create account).",
  },
];

/** `AuthCard` with neutral-realistic content, composed from the real field primitives. */
function NeutralAuthCard({ className }: { className?: string }) {
  const form = useForm<FieldValues>({
    defaultValues: { email: "", password: "" },
    mode: "onTouched",
  });
  return (
    <AuthCard
      className={className}
      icon={<LockGlyph className="text-tint-foreground" />}
      title="Sign in"
      description="Enter your details to continue."
      footer={
        <Link href="#" variant="standalone">
          Create an account
        </Link>
      }
    >
      <Form {...form}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <FormField
            name="email"
            control={form.control}
            render={({ field }) => (
              <EmailField
                field={field}
                label="Email"
                placeholder="you@example.com"
              />
            )}
          />
          <FormField
            name="password"
            control={form.control}
            render={({ field }) => (
              <PasswordField field={field} purpose="current" label="Password" />
            )}
          />
          <Button type="submit" className="w-full">
            Sign in
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}

/** A compact required-only `AuthCard` (title + children) for the state matrix. */
function MinimalAuthCard() {
  const form = useForm<FieldValues>({
    defaultValues: { email: "" },
    mode: "onTouched",
  });
  return (
    <AuthCard className="w-full max-w-sm" title="Reset password">
      <Form {...form}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <FormField
            name="email"
            control={form.control}
            render={({ field }) => (
              <EmailField
                field={field}
                label="Email"
                placeholder="you@example.com"
              />
            )}
          />
          <Button type="submit" className="w-full">
            Send reset link
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}

function AuthCardSection() {
  return (
    <BlockSection
      title="AuthCard"
      exportsLine="AuthCard — slots: icon? · title · description? · children · footer? (token-only Card scaffold)"
    >
      <p className="text-sm text-muted-foreground">
        The owned presentation scaffold the four auth surfaces (login / register
        / reset / verify) compose into. It renders the real{" "}
        <code className="font-mono text-xs">Card</code> primitives; all copy,
        the form, and the icon are app-supplied — the block carries none of its
        own.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralAuthCard className="w-full max-w-sm" />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={AUTH_CARD_PROPS} />
      </SubRow>

      <SubRow label="State matrix — optional-slot presence">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase
            label="all slots"
            note="icon + description + footer present"
          >
            <Canvas>
              <NeutralAuthCard className="w-full max-w-sm" />
            </Canvas>
          </StateCase>
          <StateCase
            label="required only"
            note="title + children; icon / description / footer omitted"
          >
            <Canvas>
              <MinimalAuthCard />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* AuthLayout                                                           */
/* ------------------------------------------------------------------ */

const AUTH_LAYOUT_PROPS: PropRow[] = [
  {
    name: "logo",
    type: "ReactNode",
    required: false,
    description:
      "Brand lockup above the form card. On lg+ it is hidden when an aside is present (the panel carries the mark); with no aside it shows on every breakpoint.",
  },
  {
    name: "aside",
    type: "ReactNode",
    required: false,
    description:
      "Brand-panel content (eyebrow / headline / sub-copy centered, footer pinned low). Present ⇒ two-column split at layout; omitted ⇒ centered form-only screen (panel not rendered).",
  },
  {
    name: "children",
    type: "ReactNode",
    required: true,
    description: "The auth form for this surface (an AuthCard).",
  },
];

/**
 * Neutral brand-panel content for the `aside` slot — representative, not product
 * marketing. Mirrors the canvas panel composition (#517, `auth.dc.html`): an eyebrow
 * (caps micro-label) + large headline + subcopy vertically CENTERED in the panel,
 * and a separate footer line pinned to the bottom. No logo lives in the demo panel
 * (the layout's `logo` slot above the card carries the mark) — #518 composes the
 * portal aside to this shape. The headline inherits the block's own white
 * `text-primary-surface-foreground`; the quiet tiers (eyebrow / subcopy / footer)
 * use the `text-primary-surface-muted` token — one visible weight below the white
 * headline, AA on the blue.700 panel in both themes (#537, replacing the prior
 * element `opacity-*` dim: a real token reads as a deliberate tier, not translucency).
 */
function NeutralAside() {
  return (
    <div className="flex h-full flex-col justify-between gap-8">
      <div className="flex flex-1 flex-col justify-center gap-5">
        <p className="text-eyebrow font-extrabold uppercase tracking-micro text-primary-surface-muted">
          Peer to peer
        </p>
        <p className="max-w-lg text-3xl font-extrabold leading-tight tracking-tight">
          Welcome back
        </p>
        <p className="max-w-md text-lg leading-snug text-primary-surface-muted">
          Sign in to pick up where you left off.
        </p>
      </div>
      <p className="text-sm font-semibold text-primary-surface-muted">
        Free · no red tape · © Acme
      </p>
    </div>
  );
}

/** Neutral logo lockup for the `logo` slot. */
function NeutralLogo() {
  return (
    <div className="flex items-center gap-2 font-semibold text-foreground">
      <LockGlyph className="size-5 text-foreground" />
      <span>Acme</span>
    </div>
  );
}

/** A compact `AuthCard` nested as the layout's `children` (the layout's real contract is "wraps an AuthCard"). */
function NestedAuthCard() {
  const form = useForm<FieldValues>({
    defaultValues: { email: "", password: "" },
    mode: "onTouched",
  });
  return (
    <AuthCard
      icon={<LockGlyph className="text-tint-foreground" />}
      title="Sign in"
      description="Enter your details to continue."
      footer={
        <Link href="#" variant="standalone">
          Create an account
        </Link>
      }
    >
      <Form {...form}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <FormField
            name="email"
            control={form.control}
            render={({ field }) => (
              <EmailField
                field={field}
                label="Email"
                placeholder="you@example.com"
              />
            )}
          />
          <FormField
            name="password"
            control={form.control}
            render={({ field }) => (
              <PasswordField field={field} purpose="current" label="Password" />
            )}
          />
          <Button type="submit" className="w-full">
            Sign in
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}

function AuthLayoutSection() {
  return (
    <BlockSection
      title="AuthLayout"
      exportsLine="AuthLayout — slots: logo? · aside? (brand panel) · children (AuthCard); aside present ⇒ split, absent ⇒ form-only"
    >
      <p className="text-sm text-muted-foreground">
        The split-screen chrome wrapping an{" "}
        <code className="font-mono text-xs">AuthCard</code>. The brand panel
        paints from the semantic{" "}
        <code className="font-mono text-xs">primary-surface</code> token (the
        block&apos;s own branding); the{" "}
        <code className="font-mono text-xs">logo</code> and the panel{" "}
        <code className="font-mono text-xs">aside</code> are app-supplied. The
        two-column split engages at the semantic{" "}
        <code className="font-mono text-xs">layout</code> breakpoint (≥901px,
        §09 — the token match for the canvas ≤900px fold); the block&apos;s{" "}
        <code className="font-mono text-xs">min-h-screen</code> is neutralised
        to <code className="font-mono text-xs">min-h-0</code> here so it sizes
        to content at catalogue scale.
      </p>

      <SubRow label="Preview">
        <div className="overflow-hidden rounded-lg border border-border">
          <AuthLayout
            className="min-h-0"
            logo={<NeutralLogo />}
            aside={<NeutralAside />}
          >
            <NestedAuthCard />
          </AuthLayout>
        </div>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={AUTH_LAYOUT_PROPS} />
      </SubRow>

      <SubRow label="State matrix — aside present vs omitted">
        <div className="flex flex-col gap-6">
          <StateCase
            label="aside present"
            note="branded split — brand panel (lg+) + form column"
          >
            <div className="overflow-hidden rounded-lg border border-border">
              <AuthLayout
                className="min-h-0"
                logo={<NeutralLogo />}
                aside={<NeutralAside />}
              >
                <NestedAuthCard />
              </AuthLayout>
            </div>
          </StateCase>
          <StateCase
            label="aside omitted"
            note="form-only — logo on every breakpoint, panel not rendered"
          >
            <div className="overflow-hidden rounded-lg border border-border">
              <AuthLayout className="min-h-0" logo={<NeutralLogo />}>
                <NestedAuthCard />
              </AuthLayout>
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* AuthShell                                                            */
/* ------------------------------------------------------------------ */

const AUTH_SHELL_PROPS: PropRow[] = [
  {
    name: "logo",
    type: "ReactNode",
    required: false,
    description:
      "Brand lockup above the form card (host asset). Rendered below the layout breakpoint only — above it the panel mark is the single logo per viewport.",
  },
  {
    name: "panelMark",
    type: "ReactNode",
    required: false,
    description:
      "The panel's own decorative mark (host asset, empty alt). The block pins it top-left; the asset keeps the host's own attributes.",
  },
  {
    name: "copy",
    type: "{ eyebrow; headline; subcopy; footer }",
    required: true,
    description:
      "The three-zone panel copy, host-supplied and already localized — the package holds no strings.",
  },
  {
    name: "returnContext",
    type: "ReactNode",
    required: false,
    description:
      "021 EARS-2 — stands in the panel's middle zone INSTEAD of the value prop and widens the split to 1.1fr .9fr.",
  },
  {
    name: "children",
    type: "ReactNode",
    required: true,
    description:
      "The auth form for this surface (a LoginCard / PasswordRecoveryCard / EmailConfirmCard), plus any host chrome under it.",
  },
];

/** Neutral, product-free panel copy — the shell holds no strings of its own. */
const NEUTRAL_SHELL_COPY = {
  eyebrow: "Eyebrow label",
  headline: "A short headline for the brand panel",
  subcopy: "One supporting line of sub-copy beneath the headline.",
  footer: "Footer line · © Acme 2026",
};

/** Neutral white panel mark for the `panelMark` slot. */
function NeutralPanelMark() {
  return (
    <div className="flex items-center gap-2 font-semibold text-primary-surface-foreground">
      <LockGlyph className="size-6 text-primary-surface-foreground" />
      <span>Acme</span>
    </div>
  );
}

function AuthShellSection() {
  return (
    <BlockSection
      title="AuthShell"
      exportsLine="AuthShell — slots: logo? · panelMark? · copy (eyebrow/headline/subcopy/footer) · returnContext? · children (auth card)"
    >
      <p className="text-sm text-muted-foreground">
        The canvas auth FRAME — the three-zone brand panel (mark ·{" "}
        <code className="font-mono text-xs">flex-1</code> value prop · footer)
        composed onto <code className="font-mono text-xs">AuthLayout</code>. It
        is the one canonical frame both storefronts project (#1666): each host
        supplies its brand assets, its localized copy and its own policy (the
        portal&apos;s authenticated-redirect guard and captcha disclosure) and
        nothing else. The block&apos;s{" "}
        <code className="font-mono text-xs">min-h-screen</code> (inherited from
        the layout) is neutralised to{" "}
        <code className="font-mono text-xs">min-h-0</code> here so it sizes to
        content at catalogue scale.
      </p>

      <SubRow label="Preview">
        <div className="overflow-hidden rounded-lg border border-border">
          <AuthShell
            className="min-h-0"
            logo={<NeutralLogo />}
            panelMark={<NeutralPanelMark />}
            copy={NEUTRAL_SHELL_COPY}
          >
            <NestedAuthCard />
          </AuthShell>
        </div>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={AUTH_SHELL_PROPS} />
      </SubRow>

      <SubRow label="State matrix — value prop vs returnContext">
        <div className="flex flex-col gap-6">
          <StateCase
            label="resting"
            note="the value prop fills the middle zone; even 50/50 split"
          >
            <div className="overflow-hidden rounded-lg border border-border">
              <AuthShell
                className="min-h-0"
                logo={<NeutralLogo />}
                panelMark={<NeutralPanelMark />}
                copy={NEUTRAL_SHELL_COPY}
              >
                <NestedAuthCard />
              </AuthShell>
            </div>
          </StateCase>
          <StateCase
            label="returnContext"
            note="021 EARS-2 — the context replaces the value prop and widens the panel to 1.1fr .9fr"
          >
            <div className="overflow-hidden rounded-lg border border-border">
              <AuthShell
                className="min-h-0"
                logo={<NeutralLogo />}
                panelMark={<NeutralPanelMark />}
                copy={NEUTRAL_SHELL_COPY}
                returnContext={
                  <div className="flex flex-1 flex-col justify-center">
                    <div className="rounded-lg bg-card p-6 text-card-foreground">
                      <p className="text-sm text-muted-foreground">
                        Return-context card
                      </p>
                      <p className="text-lg font-semibold">
                        What the visitor came for
                      </p>
                    </div>
                  </div>
                }
              >
                <NestedAuthCard />
              </AuthShell>
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* OtpFocusScreen                                                       */
/* ------------------------------------------------------------------ */

const OTP_FOCUS_PROPS: PropRow[] = [
  {
    name: "field",
    type: "ControllerRenderProps",
    required: true,
    description:
      "RHF controller for the code field — the app owns the form/resolver.",
  },
  {
    name: "codeLabel",
    type: "string",
    required: true,
    description:
      "Label above the six cells («Код из письма» / «Код из сообщения»). The step's heading and «sent to» line belong to the card around it.",
  },
  {
    name: "submitLabel",
    type: "ReactNode",
    required: true,
    description: "Submit button copy.",
  },
  {
    name: "resendLabel",
    type: "ReactNode",
    required: true,
    description: "Resend control copy while enabled.",
  },
  {
    name: "resendCountdownLabel",
    type: "(s: number) => ReactNode",
    required: true,
    description: "Resend copy while counting down; receives remaining seconds.",
  },
  {
    name: "backLabel",
    type: "ReactNode",
    required: true,
    description:
      "Back control copy («← Изменить способ» / «← Изменить почту»).",
  },
  {
    name: "cooldownSeconds",
    type: "number",
    required: false,
    description:
      "Resend cooldown; the countdown (re)starts when this value changes. 0 = enabled now.",
  },
  {
    name: "resendNonce",
    type: "number",
    required: false,
    description:
      "Bump on each successful resend to restart the countdown without remounting the block.",
  },
  {
    name: "isSubmitting",
    type: "boolean",
    required: false,
    description:
      "App-owned in-flight flag — disables submit + guards the auto-submit race.",
  },
  {
    name: "resendPending",
    type: "boolean",
    required: false,
    description:
      "An in-flight resend (e.g. its challenge) — the resend control's busy state.",
  },
  {
    name: "succeeded",
    type: "boolean",
    required: false,
    description:
      "Server-confirmed acceptance — draws the «Код принят — входим…» row; never optimistic.",
  },
  {
    name: "succeededLabel",
    type: "ReactNode",
    required: false,
    description: "The accepted-code row copy.",
  },
  {
    name: "notice",
    type: "ReactNode",
    required: false,
    description: "The after-resend notice; absent → nothing renders.",
  },
  {
    name: "onComplete",
    type: "() => void",
    required: false,
    description:
      "Fired when the sixth character lands (the app's guarded auto-submit).",
  },
  {
    name: "captchaSlot",
    type: "ReactNode",
    required: false,
    description: "The bot-protection challenge, drawn above the primary.",
  },
  {
    name: "testIds",
    type: "OtpFocusScreenTestIds",
    required: false,
    description: "submit · resend · back · notice · succeeded.",
  },
  {
    name: "onSubmit",
    type: "FormEventHandler",
    required: true,
    description: "Manual submit handler (the form the app owns).",
  },
  {
    name: "onResend",
    type: "() => void",
    required: true,
    description:
      "Resend handler — the app re-requests the code and bumps the cooldown.",
  },
  {
    name: "onBack",
    type: "() => void",
    required: true,
    description:
      "Back handler — returns the surface to where the code was asked for.",
  },
];

/** `OtpFocusScreen` with neutral-realistic copy; mounts its own RHF form to supply the `code` field. */
function OtpFocusDemo({
  cooldownSeconds = 0,
  isSubmitting = false,
  succeeded = false,
  notice,
}: {
  cooldownSeconds?: number;
  isSubmitting?: boolean;
  succeeded?: boolean;
  notice?: ReactNode;
}) {
  const form = useForm<FieldValues>({
    defaultValues: { code: "" },
    mode: "onTouched",
  });
  return (
    <Form {...form}>
      <FormField
        name="code"
        control={form.control}
        render={({ field }) => (
          <OtpFocusScreen
            field={field}
            codeLabel="Code from the email"
            submitLabel="Confirm and sign in"
            backLabel="← Change method"
            resendLabel="Send again"
            resendCountdownLabel={(s) => `Send again · ${s} s`}
            cooldownSeconds={cooldownSeconds}
            isSubmitting={isSubmitting}
            succeeded={succeeded}
            succeededLabel="Code accepted — signing in…"
            notice={notice}
            onSubmit={(e) => e.preventDefault()}
            onResend={() => {}}
            onBack={() => {}}
          />
        )}
      />
    </Form>
  );
}

/* ------------------------------------------------------------------ */
/* LoginCard                                                            */
/* ------------------------------------------------------------------ */

const LOGIN_CARD_PROPS: PropRow[] = [
  {
    name: "copy",
    type: "LoginCardCopy",
    required: true,
    description:
      "Every visible string, grouped by sub-form; otp.sentTo / otp.resendCountdown are functions of the destination / remaining seconds.",
  },
  {
    name: "links",
    type: "{ register: string; reset: string }",
    required: true,
    description: "Footer link targets — sign-up and password reset.",
  },
  {
    name: "renderLink",
    type: "(props: { href, children }) => ReactNode",
    required: false,
    description:
      "Host anchor renderer, so an app keeps its own client-side navigation. Defaults to a plain anchor.",
  },
  {
    name: "icon",
    type: "ReactNode",
    required: false,
    description: "Card glyph — app-supplied; the package ships no icon set.",
  },
  {
    name: "password",
    type: "LoginCardPasswordProps",
    required: true,
    description:
      "Password method: app-owned resolver, submit handler, localized error, pending flag, captcha slot.",
  },
  {
    name: "otp",
    type: "LoginCardOtpProps",
    required: true,
    description:
      "One-time-code method: per-channel request resolvers, verify resolver, request/resend/verify/change-method handlers, sentIdentifier stage flag, resendNonce.",
  },
  {
    name: "onMethodChange",
    type: "(method: LoginCardMethod) => void",
    required: false,
    description:
      "Tab-switch signal — the host resets the state it owns (errors, pending, the code stage).",
  },
  {
    name: "defaultMethod",
    type: '"password" | "otp"',
    required: false,
    description: 'Initially selected tab. Defaults to "password".',
  },
  {
    name: "codeStepIcon",
    type: "ReactNode",
    required: false,
    description:
      "Header glyph while the code step is shown (canvas: the mail glyph of the one code step).",
  },
  {
    name: "resendCooldownSeconds",
    type: "number",
    required: false,
    description: "Resend cooldown; defaults to 30 seconds.",
  },
];

/** Neutral-realistic copy — catalogue strings only, never product copy. */
const LOGIN_CARD_COPY: LoginCardCopy = {
  title: "Sign in",
  description: "Enter your details to continue.",
  createAccount: "Create an account",
  forgotPassword: "Forgot your password?",
  methodSwitcherLabel: "Sign-in method",
  methodPassword: "Password",
  methodOtp: "One-time code",
  password: {
    formLabel: "Sign in with a password",
    identifierLabel: "Email or phone",
    identifierPlaceholder: "you@example.com",
    passwordLabel: "Password",
    submit: "Sign in",
  },
  otp: {
    formLabel: "Sign in with a one-time code",
    heading: "Sign in without a password",
    description: "We send a one-time code to your email or phone.",
    channelGroupLabel: "Where to send the code",
    channelEmail: "Email",
    channelSms: "SMS",
    channelSmsHint: "SMS codes reach only a phone confirmed in your profile.",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    phoneLabel: "Phone",
    phonePlaceholder: "+10000000000",
    sendCode: "Send code",
    verifyTitle: { email: "Check your email", sms: "Check your phone" },
    sentTo: (destination) => (
      <>
        We sent a code to <strong>{destination}</strong>.
      </>
    ),
    codeLabel: { email: "Code from the email", sms: "Code from the message" },
    verifySubmit: "Confirm and sign in",
    resend: "Send again",
    resendCountdown: (seconds) => `Send again · ${seconds} s`,
    resentTo: (destination) => (
      <>
        We sent a new code to <strong>{destination}</strong>.
      </>
    ),
    changeMethod: "← Change method",
  },
};

/* The showcase is a VIEWER: nothing validates or transports here, so the
   resolvers pass every value through and the handlers are inert. */
const showcasePasswordResolver: Resolver<LoginCardPasswordValues> = async (
  values,
) => ({ values, errors: {} });
const showcaseOtpRequestResolver: Resolver<LoginCardOtpRequestValues> = async (
  values,
) => ({ values, errors: {} });
const showcaseOtpVerifyResolver: Resolver<LoginCardOtpVerifyValues> = async (
  values,
) => ({ values, errors: {} });

/** A live `LoginCard` at a given method / stage, with inert host wiring. */
function NeutralLoginCard({
  defaultMethod = "password",
  sent = false,
}: {
  defaultMethod?: LoginCardMethod;
  sent?: boolean;
}) {
  return (
    <div className="w-full max-w-sm">
      <LoginCard
        // A specimen among many: the code step takes no caret here (#2881).
        autoFocusCode={false}
        copy={LOGIN_CARD_COPY}
        links={{ register: "#", reset: "#" }}
        icon={<LockGlyph className="text-tint-foreground" />}
        defaultMethod={defaultMethod}
        password={{
          resolver: showcasePasswordResolver,
          onSubmit: () => {},
        }}
        otp={{
          requestResolvers: {
            email: showcaseOtpRequestResolver,
            sms: showcaseOtpRequestResolver,
          },
          verifyResolver: showcaseOtpVerifyResolver,
          sentIdentifier: sent ? "you@example.com" : null,
          resendNonce: 0,
          onRequest: () => {},
          onResend: () => {},
          onVerify: () => {},
          onChangeMethod: () => {},
        }}
      />
    </div>
  );
}

function LoginCardSection() {
  return (
    <BlockSection
      title="LoginCard"
      exportsLine="LoginCard — props: copy · links · renderLink? · icon? · password · otp · codeStepIcon? · onMethodChange? · defaultMethod? · resendCooldownSeconds?"
    >
      <p className="text-sm text-muted-foreground">
        The whole sign-in composition as one reusable unit: the{" "}
        <code className="font-mono text-xs">AuthCard</code> frame, the password
        / one-time-code tab switcher, both forms, and the code-entry stage on{" "}
        <code className="font-mono text-xs">OtpFocusScreen</code>. The block
        owns field composition and state presentation; copy, validation
        resolvers, transport, routing and bot protection are all host-supplied,
        so both storefronts project the same sign-in flow.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralLoginCard />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={LOGIN_CARD_PROPS} />
      </SubRow>

      <SubRow label="State matrix — method and stage">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase
            label="password"
            note="the default method — identifier + password, submit"
          >
            <Canvas>
              <NeutralLoginCard />
            </Canvas>
          </StateCase>
          <StateCase
            label="code request"
            note="one-time-code tab, no code issued yet — channel choice + destination"
          >
            <Canvas>
              <NeutralLoginCard defaultMethod="otp" />
            </Canvas>
          </StateCase>
          <StateCase
            label="code sent"
            note="sentIdentifier set — the focus screen replaces the request form"
          >
            <Canvas>
              <NeutralLoginCard defaultMethod="otp" sent />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* RegisterCard                                                         */
/* ------------------------------------------------------------------ */

const REGISTER_CARD_PROPS: PropRow[] = [
  {
    name: "copy",
    type: "RegisterCardCopy",
    required: true,
    description:
      "Every visible string — title, description, field labels, the length-baseline password hint, the submit, the access-group heading.",
  },
  {
    name: "consentItems",
    type: "RegisterCardConsentItem[]",
    required: false,
    description:
      "The consent read model, as DATA. An access item renders inside the bordered group above the submit and gates it; a marketing item renders below it, outside that frame, in the quieter tone.",
  },
  {
    name: "consentNote",
    type: "ReactNode",
    required: false,
    description:
      "The withdrawal statement below the form. No control beside it — the block promises no self-service mechanism.",
  },
  {
    name: "promo",
    type: "RegisterCardPromoProps",
    required: false,
    description:
      "Optional promo-code field (label, placeholder, length bound). Absent means the field is not rendered at all.",
  },
  {
    name: "resolver / fieldRules",
    type: "Resolver<…> | { email?, password? }",
    required: false,
    description:
      "Host-owned validation: a full resolver, or per-field react-hook-form rules. Messages are the host's — the package ships no copy.",
  },
  {
    name: "onSubmit",
    type: "(values: RegisterCardValues) => Promise<void> | void",
    required: true,
    description:
      "Awaited by react-hook-form, so it drives the pending state. Transport and outcome mapping stay host-side — the block makes no outcome branch of its own.",
  },
  {
    name: "errors",
    type: "{ challenge?: ReactNode; command?: ReactNode }",
    required: false,
    description:
      "Two already-localized FORM-level statements, held apart so a fresh challenge clears one without erasing the other. Neither belongs on a field.",
  },
  {
    name: "confirmation",
    type: "ReactNode",
    required: false,
    description:
      "The post-submit state. Non-null replaces the WHOLE form — a slot rather than an owned stage, because one host swaps the card in place and the other navigates to its own route.",
  },
  {
    name: "pending",
    type: "boolean",
    required: false,
    description:
      "Host-side busy signal (an in-flight challenge). The submit shows the loading affordance while it is set — one composition on both storefronts, with no per-host order, rhythm or pending fork.",
  },
  {
    name: "returnContextSlot / attributionSlot / belowFieldsSlot / aboveSubmitSlot / partnerPlateSlot / captchaSlot",
    type: "ReactNode",
    required: false,
    description:
      "Host framing around and inside the form. An unsupplied slot renders NOTHING — no wrapper, no reserved frame.",
  },
  {
    name: "formDataAttributes",
    type: "Record<string, string>",
    required: false,
    description:
      "Extra data-* attributes published on the form element — host facts resolved on the server, carried rather than recomputed.",
  },
  {
    name: "testIds",
    type: "RegisterCardTestIds",
    required: false,
    description:
      "Per-part data-testids the hosts' shipped e2e query. Every one optional — omitted means no attribute.",
  },
];

/** Neutral-realistic copy — catalogue strings only, never product copy. */
const REGISTER_CARD_COPY: RegisterCardCopy = {
  title: "Create an account",
  description: "An email and a password are all it takes.",
  emailLabel: "Work email",
  emailPlaceholder: "you@example.com",
  passwordLabel: "Password",
  passwordPolicyHint: "At least 8 characters.",
  submit: "Create account",
  accessGroupHeading: "Access conditions",
};

const REGISTER_CARD_CONSENTS: RegisterCardConsentItem[] = [
  {
    id: "professionalDeclaration",
    tier: "access",
    label: "I confirm I belong to the audience this catalogue serves",
    help: "A statement, not a document request — nothing is uploaded here.",
    unmetMessage: "Confirm the declaration — it is required to continue.",
  },
  {
    id: "partnerDataSharing",
    tier: "access",
    label: "I agree that my name and contact reach the programme partner",
    help: "The second access condition, framed together with the first.",
    unmetMessage: "Agree to the transfer — it is required to continue.",
  },
  {
    id: "newsletter",
    tier: "marketing",
    label: "Send me occasional programme news",
    help: "Outside the group the submit depends on, in the quieter tone.",
  },
];

/** A live `RegisterCard` with inert host wiring. */
function NeutralRegisterCard(props: Partial<RegisterCardProps> = {}) {
  return (
    <div className="w-full max-w-md">
      <RegisterCard
        copy={REGISTER_CARD_COPY}
        consentItems={REGISTER_CARD_CONSENTS}
        consentNote="Consents are recorded separately, each with its date."
        promo={{
          label: "Promo code — if you have one",
          placeholder: "CODE-2026",
        }}
        onSubmit={() => {}}
        {...props}
      />
    </div>
  );
}

function RegisterCardSection() {
  return (
    <BlockSection
      title="RegisterCard"
      exportsLine="RegisterCard — props: copy · consentItems? · consentNote? · promo? · resolver?/fieldRules? · onSubmit · errors? · confirmation? · pending? · slots · formDataAttributes? · testIds?"
    >
      <p className="text-sm text-muted-foreground">
        The whole registration composition as one reusable unit: the{" "}
        <code className="font-mono text-xs">AuthCard</code> frame, the email /
        password / promo fields, and the two consent tiers told apart by their
        RENDERING — access conditions inside a bordered group above the submit,
        the optional opt-in outside it below. The block owns that structure and
        the disabled-submit reason; copy, the consent read model, validation,
        transport and bot protection are host-supplied, so both storefronts
        project the same registration form.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralRegisterCard />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={REGISTER_CARD_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* PasswordRecoveryCard                                                 */
/* ------------------------------------------------------------------ */

const PASSWORD_RECOVERY_PROPS: PropRow[] = [
  {
    name: "copy",
    type: "PasswordRecoveryCardCopy",
    required: true,
    description:
      "Every visible string, grouped by step; descriptionComplete / request.identifierHint / complete.resendCountdown are functions of the destination as typed / the live identifier / remaining seconds.",
  },
  {
    name: "stage",
    type: '"request" | "complete"',
    required: true,
    description:
      "Host-controlled step. It flips to complete only once the host's protected request actually succeeded.",
  },
  {
    name: "identifier",
    type: "string",
    required: true,
    description:
      "The address the code went to — seeds the complete form and is shown exactly as typed. Empty on the request step.",
  },
  {
    name: "links",
    type: "{ login: string }",
    required: true,
    description: "Footer link target — back to sign-in.",
  },
  {
    name: "renderLink",
    type: "(props: { href, children }) => ReactNode",
    required: false,
    description:
      "Host anchor renderer, so an app keeps its own client-side navigation. Defaults to a plain anchor.",
  },
  {
    name: "icon",
    type: "ReactNode",
    required: false,
    description: "Card glyph — app-supplied; the package ships no icon set.",
  },
  {
    name: "request",
    type: "PasswordRecoveryRequestProps",
    required: true,
    description:
      "Initiate step: app-owned resolver, submit handler, localized error, pending flag, captcha slot.",
  },
  {
    name: "complete",
    type: "PasswordRecoveryCompleteProps",
    required: true,
    description:
      "Complete step: resolver, submit / resend / start-over handlers, resendNonce, the completion and resend error slots, the neutral resend notice and a captcha slot.",
  },
  {
    name: "otpLength",
    type: "number",
    required: false,
    description: "Fixed code length; defaults to the 6-digit reset code.",
  },
  {
    name: "resendCooldownSeconds",
    type: "number",
    required: false,
    description: "Resend cooldown; defaults to 30 seconds.",
  },
];

/** Neutral-realistic copy — catalogue strings only, never product copy. */
const PASSWORD_RECOVERY_COPY: PasswordRecoveryCardCopy = {
  title: "Reset your password",
  titleComplete: "Choose a new password",
  descriptionRequest: "We will send a one-time code to your email or phone.",
  descriptionComplete: (destination) => `We sent a code to ${destination}.`,
  backToSignIn: "Back to sign in",
  request: {
    identifierLabel: "Email or phone",
    identifierPlaceholder: "you@example.com",
    // Type a phone to see the request-step hint (the consumer picks the input).
    identifierHint: (identifier) =>
      PhoneFieldSchema.safeParse(identifier.trim()).success
        ? "SMS codes reach only a phone confirmed in your profile."
        : null,
    submit: "Send the code",
  },
  complete: {
    codeLabel: "Reset code",
    newPasswordLabel: "New password",
    passwordPolicyHint: "At least 12 characters, with a digit and a symbol.",
    submit: "Set the new password",
    startOver: "Start over",
    resend: "Send another code",
    resendCountdown: (seconds) => `Send another code in ${seconds}s`,
  },
};

/* The showcase is a VIEWER: nothing validates or transports here, so the
   resolvers pass every value through and the handlers are inert. */
const showcaseRecoveryRequestResolver: Resolver<
  PasswordRecoveryRequestValues
> = async (values) => ({ values, errors: {} });
const showcaseRecoveryCompleteResolver: Resolver<
  PasswordRecoveryCompleteValues
> = async (values) => ({ values, errors: {} });

/** A live `PasswordRecoveryCard` at a given stage, with inert host wiring. */
function NeutralPasswordRecoveryCard({
  stage = "request",
  notice,
}: {
  stage?: PasswordRecoveryStage;
  notice?: string;
}) {
  return (
    <div className="w-full max-w-sm">
      <PasswordRecoveryCard
        // A specimen among many: the code step takes no caret here (#2881).
        autoFocusCode={false}
        copy={PASSWORD_RECOVERY_COPY}
        stage={stage}
        identifier={stage === "request" ? "" : "you@example.com"}
        links={{ login: "#" }}
        icon={<LockGlyph className="text-tint-foreground" />}
        request={{
          resolver: showcaseRecoveryRequestResolver,
          onSubmit: () => {},
        }}
        complete={{
          resolver: showcaseRecoveryCompleteResolver,
          onSubmit: () => {},
          resendNonce: 0,
          onResend: () => {},
          onRestart: () => {},
          notice,
        }}
      />
    </div>
  );
}

function PasswordRecoveryCardSection() {
  return (
    <BlockSection
      title="PasswordRecoveryCard"
      exportsLine="PasswordRecoveryCard — props: copy · stage · identifier · links · renderLink? · icon? · request · complete · otpLength? · resendCooldownSeconds?"
    >
      <p className="text-sm text-muted-foreground">
        The whole password-recovery composition as one reusable unit: the{" "}
        <code className="font-mono text-xs">AuthCard</code> frame whose title
        tracks the step, the identifier request form, and the complete step
        where the code and the new password are submitted together — which is
        why this surface composes the shared cooldown timer inline instead of
        adopting <code className="font-mono text-xs">OtpFocusScreen</code>. The
        block owns field composition and state presentation; copy, validation
        resolvers, transport, routing and bot protection are all host-supplied.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralPasswordRecoveryCard />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={PASSWORD_RECOVERY_PROPS} />
      </SubRow>

      <SubRow label="State matrix — stage and resend acknowledgement">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase
            label="request"
            note="the entry step — one identifier box and the send action"
          >
            <Canvas>
              <NeutralPasswordRecoveryCard />
            </Canvas>
          </StateCase>
          <StateCase
            label="complete"
            note="stage flipped by the host — code + new password, with the start-over / resend footer"
          >
            <Canvas>
              <NeutralPasswordRecoveryCard stage="complete" />
            </Canvas>
          </StateCase>
          <StateCase
            label="resend acknowledged"
            note="the host's neutral notice slot — identical copy in every case, so it discloses nothing"
          >
            <Canvas>
              <NeutralPasswordRecoveryCard
                stage="complete"
                notice="If the account exists, another code is on its way."
              />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* EmailConfirmCard                                                     */
/* ------------------------------------------------------------------ */

const EMAIL_CONFIRM_PROPS: PropRow[] = [
  {
    name: "copy",
    type: "EmailConfirmCardCopy",
    required: true,
    description:
      "Every visible string; description / resendCountdown are functions of the destination as typed / remaining seconds.",
  },
  {
    name: "email",
    type: "string",
    required: false,
    description:
      "The address the code went to — seeds the non-rendered field the request carries. Absent on a bare deep-link.",
  },
  {
    name: "destination",
    type: "string",
    required: true,
    description:
      "The address exactly as the visitor typed it, which the description interpolates — the host supplies it, so it can fall back when no address is known.",
  },
  {
    name: "resolver",
    type: "Resolver of EmailConfirmValues",
    required: true,
    description: "App-owned resolver — localized messages and the schema SSOT.",
  },
  {
    name: "onSubmit",
    type: "(values) => Promise<void> | void",
    required: true,
    description:
      "Awaited by the form, so it drives the pending affordance. Transport and routing are the host's.",
  },
  {
    name: "onInvalid",
    type: "() => void",
    required: false,
    description:
      "A submit blocked by validation — the host decides the message, since only it knows whether the address or the code is at fault.",
  },
  {
    name: "error",
    type: "ReactNode",
    required: false,
    description: "Already-localized verification error.",
  },
  {
    name: "succeeded",
    type: "boolean",
    required: false,
    description:
      "Server-confirmed acceptance — the success row is presentation only and is never set optimistically.",
  },
  {
    name: "onBack",
    type: "() => void",
    required: true,
    description:
      "«← Изменить почту» — the host returns the visitor to its registration form, which refills from the values still held.",
  },
  {
    name: "icon",
    type: "ReactNode",
    required: false,
    description: "Card glyph — app-supplied; the package ships no icon set.",
  },
  {
    name: "resend",
    type: "EmailConfirmResendProps",
    required: true,
    description:
      "Resend wiring: nonce, handler, error, pending flag, the after-resend notice and a captcha slot.",
  },
  {
    name: "testIds",
    type: "Partial<EmailConfirmCardTestIds>",
    required: false,
    description:
      "Host test ids — root, error, succeeded, submit, resend, resendNotice, back.",
  },
  {
    name: "returnContextSlot",
    type: "ReactNode",
    required: false,
    description: "The return-context plate drawn above the card.",
  },
  {
    name: "resendCooldownSeconds",
    type: "number",
    required: false,
    description: "Resend cooldown; defaults to 30 seconds.",
  },
];

/** Neutral-realistic copy — catalogue strings only, never product copy. */
const EMAIL_CONFIRM_COPY: EmailConfirmCardCopy = {
  title: "Check your email",
  description: (destination) => (
    <>
      We sent a code to <strong>{destination}</strong>.
    </>
  ),
  codeLabel: "Code from the email",
  submit: "Confirm and sign in",
  codeAccepted: "Code accepted — signing in…",
  resend: "Send again",
  resendCountdown: (seconds) => `Send again · ${seconds} s`,
  back: "← Change email",
};

const showcaseEmailConfirmResolver: Resolver<EmailConfirmValues> = async (
  values,
) => ({ values, errors: {} });

/** A live `EmailConfirmCard` at a given state, with inert host wiring. */
function NeutralEmailConfirmCard({
  succeeded = false,
  error,
  notice,
}: {
  succeeded?: boolean;
  error?: string;
  notice?: string;
}) {
  return (
    <div className="w-full max-w-sm">
      <EmailConfirmCard
        // A specimen among many: the code step takes no caret here (#2881).
        autoFocusCode={false}
        copy={EMAIL_CONFIRM_COPY}
        email="you@example.com"
        destination="you@example.com"
        resolver={showcaseEmailConfirmResolver}
        onSubmit={() => {}}
        succeeded={succeeded}
        error={error}
        onBack={() => {}}
        icon={<LockGlyph className="text-tint-foreground" />}
        resend={{ nonce: 0, onResend: () => {}, notice }}
      />
    </div>
  );
}

function EmailConfirmCardSection() {
  return (
    <BlockSection
      title="EmailConfirmCard"
      exportsLine="EmailConfirmCard — props: copy · email? · destination · resolver · onSubmit · onInvalid? · error? · succeeded? · onBack · icon? · resend · resendCooldownSeconds? · testIds? · returnContextSlot?"
    >
      <p className="text-sm text-muted-foreground">
        The post-registration confirmation: the{" "}
        <code className="font-mono text-xs">AuthCard</code> frame around the ONE
        code step (<code className="font-mono text-xs">OtpFocusScreen</code>,
        003 EARS-42) — six cells with auto-submit on the final character, the
        accepted-code row, the primary, «← Изменить почту» beside the resend
        control on the shared cooldown timer, and the after-resend notice. The
        block never branches on account existence; copy, validation, transport
        and routing are host-supplied.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralEmailConfirmCard />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={EMAIL_CONFIRM_PROPS} />
      </SubRow>

      <SubRow label="State matrix — acceptance and resend">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase
            label="awaiting the code"
            note="the resting state — code entry, back link, resend in cooldown"
          >
            <Canvas>
              <NeutralEmailConfirmCard />
            </Canvas>
          </StateCase>
          <StateCase
            label="accepted"
            note="the host confirmed the server accepted the code — a success alert, not an error"
          >
            <Canvas>
              <NeutralEmailConfirmCard succeeded />
            </Canvas>
          </StateCase>
          <StateCase
            label="resend acknowledged"
            note="the host's notice slot — the sentence names the address the visitor typed; enumeration safety lives in the API answer (003 EARS-16)"
          >
            <Canvas>
              <NeutralEmailConfirmCard notice="We sent a new code to you@example.com." />
            </Canvas>
          </StateCase>
          <StateCase
            label="refused code"
            note="the host's already-localized error on the one error plate"
          >
            <Canvas>
              <NeutralEmailConfirmCard error="That code did not work. Try again." />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* RegistrationSuccessCard                                             */
/* ------------------------------------------------------------------ */

const REGISTRATION_SUCCESS_PROPS: PropRow[] = [
  {
    name: "title",
    type: "ReactNode",
    required: true,
    description: "The success heading — host-supplied and localized.",
  },
  {
    name: "description",
    type: "ReactNode",
    required: false,
    description: "Optional sub-copy under the heading.",
  },
  {
    name: "icon",
    type: "ReactNode",
    required: false,
    description:
      "Optional leading glyph, promoted into the AuthCard badge tile.",
  },
  {
    name: "accrual",
    type: "ReactNode",
    required: true,
    description:
      "The registration accrual as the host resolved it from the response — the pending promise while credited is null, the stated fact once a number arrives. Never an amount the block invents.",
  },
  {
    name: "profileCompletion",
    type: "ReactNode",
    required: false,
    description:
      "The profile-completion motivation line, verbatim from the server. Omitted ⇒ the row is absent from the tree, never an empty frame.",
  },
  {
    name: "reason",
    type: "ReactNode",
    required: false,
    description:
      "What happened to a carried target that could not be honoured — rendered above the actions in a role=status alert.",
  },
  {
    name: "primary",
    type: "RegistrationSuccessAction",
    required: true,
    description:
      "The landing: a resolved href plus its label. Always ranked first, and never the account page.",
  },
  {
    name: "secondary",
    type: "RegistrationSuccessAction",
    required: true,
    description:
      "The personal cabinet: a resolved href plus its label. Always ranked second — the block does not let a call site swap the pair.",
  },
];

/** A live `RegistrationSuccessCard` at a given state, with inert host wiring. */
function NeutralRegistrationSuccessCard({
  profileCompletion,
  reason,
  accrual = "Starting points for registering will be credited to your account.",
  primaryLabel = "Back to the broadcast →",
}: {
  profileCompletion?: string;
  reason?: string;
  accrual?: string;
  primaryLabel?: string;
}) {
  return (
    <RegistrationSuccessCard
      title="Email confirmed"
      accrual={accrual}
      profileCompletion={profileCompletion}
      reason={reason}
      primary={{ href: "#", label: primaryLabel }}
      secondary={{ href: "#", label: "To the personal cabinet" }}
    />
  );
}

function RegistrationSuccessCardSection() {
  return (
    <BlockSection
      title="RegistrationSuccessCard"
      exportsLine="RegistrationSuccessCard — props: title · description? · icon? · accrual · profileCompletion? · reason? · primary · secondary"
    >
      <p className="text-sm text-muted-foreground">
        The post-confirmation success state of a registration door, as one
        reusable unit: the <code className="font-mono text-xs">AuthCard</code>{" "}
        frame, the accrual line, the optional profile-completion line, the
        optional statement of what happened to a carried destination, and the
        ranked action pair. It is data-in / presentation-out — it composes no
        href, invents no amount, and never re-ranks the two actions, so the
        landing is always primary and the cabinet always secondary.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <NeutralRegistrationSuccessCard />
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={REGISTRATION_SUCCESS_PROPS} />
      </SubRow>

      <SubRow label="State matrix — what the server had to say">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase
            label="carried target still live"
            note="the resting state — the accrual as a pending promise, no motivation line, the landing primary"
          >
            <Canvas>
              <NeutralRegistrationSuccessCard />
            </Canvas>
          </StateCase>
          <StateCase
            label="points credited"
            note="the server returned a number — the host states the fact instead of the promise"
          >
            <Canvas>
              <NeutralRegistrationSuccessCard accrual="20 points have been credited — your starting points for registering." />
            </Canvas>
          </StateCase>
          <StateCase
            label="profile motivation configured"
            note="the server supplied the line — rendered verbatim; absent above because it had nothing to name"
          >
            <Canvas>
              <NeutralRegistrationSuccessCard profileCompletion="Complete your profile for 30 more points and access to certificates." />
            </Canvas>
          </StateCase>
          <StateCase
            label="degraded landing"
            note="the carried target could not be honoured — the reason is stated above the actions, which point at the nearest honest destination"
          >
            <Canvas>
              <NeutralRegistrationSuccessCard
                reason="The broadcast you signed up for has already ended — here is its page."
                primaryLabel="Open the broadcast page →"
              />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/** Catalogue frame for an OtpFocusScreen sample — the surface composes it inside a card region. */
function OtpFrame({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-sm rounded-xl border border-border p-6">
      {children}
    </div>
  );
}

function OtpFocusScreenSection() {
  return (
    <BlockSection
      title="OtpFocusScreen"
      exportsLine="OtpFocusScreen — props: field · *Label copy · cooldownSeconds · resendNonce · isSubmitting · resendPending · succeeded · notice · onBack · testIds · CODE_STEP_LENGTH"
    >
      <p className="text-sm text-muted-foreground">
        The ONE code step (003 EARS-42): sign-in by code and the
        post-registration confirmation both draw it inside their card, whose
        heading and «sent to {"<address>"}» line name the channel. It renders
        only six digit cells, the accepted-code row, the primary, the back +
        resend(cooldown) row and the after-resend notice — no channel switch, no
        secondary links. Every visible string is an app-supplied prop.
      </p>

      <SubRow label="Preview">
        <Canvas>
          <OtpFrame>
            <OtpFocusDemo cooldownSeconds={0} />
          </OtpFrame>
        </Canvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={OTP_FOCUS_PROPS} />
      </SubRow>

      <SubRow label="State matrix — resend cooldown · notice · submitting · accepted">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase label="resend ready" note="cooldownSeconds = 0">
            <OtpFrame>
              <OtpFocusDemo cooldownSeconds={0} />
            </OtpFrame>
          </StateCase>
          <StateCase label="resend counting down" note="cooldownSeconds = 30">
            <OtpFrame>
              <OtpFocusDemo cooldownSeconds={30} />
            </OtpFrame>
          </StateCase>
          <StateCase label="after resend" note="notice populated">
            <OtpFrame>
              <OtpFocusDemo
                cooldownSeconds={30}
                notice={
                  <>
                    We sent a new code to{" "}
                    <strong className="wrap-anywhere">
                      doctor@example.com
                    </strong>
                    .
                  </>
                }
              />
            </OtpFrame>
          </StateCase>
          <StateCase label="submitting" note="isSubmitting — submit busy">
            <OtpFrame>
              <OtpFocusDemo cooldownSeconds={30} isSubmitting />
            </OtpFrame>
          </StateCase>
          <StateCase
            label="accepted"
            note="succeeded — server accepted the code"
          >
            <OtpFrame>
              <OtpFocusDemo cooldownSeconds={30} succeeded />
            </OtpFrame>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* Month-calendar blocks (004 EARS-19)                                 */
/* ------------------------------------------------------------------ */

const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"] as const;

/** A neutral two-week desktop-grid sample exercising every cell variant. */
const GRID_WEEKS: MonthGridCell[][] = [
  [
    { dateLabel: "30", muted: true, mutedDate: true },
    { dateLabel: "1", note: "2 эфира · прошли" },
    { dateLabel: "2", note: "1 эфир · прошёл" },
    { dateLabel: "3" },
    {
      dateLabel: "4",
      pills: [
        { href: "#", time: "18:00", title: "Разбор клинического случая" },
      ],
    },
    { dateLabel: "5", muted: true, mutedDate: true },
    { dateLabel: "6", muted: true, mutedDate: true },
  ],
  [
    {
      dateLabel: "7 · сегодня",
      today: true,
      pills: [
        { href: "#", time: "19:00", title: "Прямой эфир", live: true },
        { href: "#", time: "20:30", title: "Новое в терапии" },
      ],
    },
    {
      dateLabel: "8",
      pills: [{ href: "#", time: "18:00", title: "Кардиология" }],
    },
    { dateLabel: "9" },
    { dateLabel: "10" },
    {
      dateLabel: "11",
      pills: [{ href: "#", time: "19:30", title: "Педиатрия" }],
    },
    { dateLabel: "12", muted: true, mutedDate: true },
    { dateLabel: "13", muted: true, mutedDate: true },
  ],
];

const GRID_LEGEND = {
  live: "В эфире",
  planned: "Запланирован",
  past: "Прошёл / пусто",
};

function MonthCalendarGridSection() {
  return (
    <BlockSection
      title="MonthCalendarGrid"
      exportsLine="MonthCalendarGrid — props: weekdays · weeks (MonthGridCell[][]) · liveLabel · legend (display-only desktop month grid)"
    >
      <p className="text-sm text-muted-foreground">
        The desktop pane of the webinars month view. Display-only: each day
        renders event pills (linking to the event page), a red live pill, or a
        muted past-day note; today is outlined; a state legend sits below. All
        data, copy, and hrefs are app-supplied.
      </p>
      <SubRow label="Preview">
        <div className="rounded-lg border border-border bg-muted p-8">
          <MonthCalendarGrid
            weekdays={WEEKDAYS}
            weeks={GRID_WEEKS}
            liveLabel="В эфире"
            legend={GRID_LEGEND}
          />
        </div>
      </SubRow>
    </BlockSection>
  );
}

/** A neutral two-week dot-grid sample; the section owns the selected-day state. */
const DOT_WEEKS: DotGridCell[][] = [
  [
    { day: 30, inMonth: false, dots: [], ariaLabel: "30" },
    {
      day: 1,
      inMonth: true,
      dots: ["past", "past"],
      ariaLabel: "1 — 2 эфира прошли",
    },
    { day: 2, inMonth: true, dots: ["past"], ariaLabel: "2 — 1 эфир прошёл" },
    { day: 3, inMonth: true, dots: [], ariaLabel: "3 — нет эфиров" },
    { day: 4, inMonth: true, dots: ["event"], ariaLabel: "4 — 1 эфир" },
    { day: 5, inMonth: true, dots: [], ariaLabel: "5 — нет эфиров" },
    { day: 6, inMonth: true, dots: [], ariaLabel: "6 — нет эфиров" },
  ],
  [
    {
      day: 7,
      inMonth: true,
      today: true,
      dots: ["live", "event"],
      ariaLabel: "7 июля, 2 эфира, идёт эфир",
    },
    { day: 8, inMonth: true, dots: ["event"], ariaLabel: "8 — 1 эфир" },
    { day: 9, inMonth: true, dots: [], ariaLabel: "9 — нет эфиров" },
    { day: 10, inMonth: true, dots: [], ariaLabel: "10 — нет эфиров" },
    { day: 11, inMonth: true, dots: ["event"], ariaLabel: "11 — 1 эфир" },
    { day: 12, inMonth: true, dots: [], ariaLabel: "12 — нет эфиров" },
    { day: 13, inMonth: true, dots: [], ariaLabel: "13 — нет эфиров" },
  ],
];

function MonthDotGridSection() {
  const [selected, setSelected] = useState<number | null>(7);
  return (
    <BlockSection
      title="MonthDotGrid"
      exportsLine="MonthDotGrid — props: weekdays · weeks (DotGridCell[][]) · selectedDay · onSelectDay (controlled mobile calendar)"
    >
      <p className="text-sm text-muted-foreground">
        The mobile pane calendar: each day shows up to three status dots (red =
        airing, accent = planned, muted = past). A controlled unit — the app
        owns the selected day and pairs it with{" "}
        <code className="font-mono text-xs">DayAgenda</code>. Each day carries
        an <code className="font-mono text-xs">aria-label</code> so the live
        signal is never colour-only.
      </p>
      <SubRow label="Preview">
        <div className="rounded-lg border border-border bg-muted p-8">
          <div className="mx-auto max-w-sm">
            <MonthDotGrid
              weekdays={WEEKDAYS}
              weeks={DOT_WEEKS}
              selectedDay={selected}
              onSelectDay={setSelected}
            />
          </div>
        </div>
      </SubRow>
    </BlockSection>
  );
}

function DayAgendaSection() {
  return (
    <BlockSection
      title="DayAgenda"
      exportsLine="DayAgenda — props: title · rows (DayAgendaRow[]) · emptyText (selected-day event list)"
    >
      <p className="text-sm text-muted-foreground">
        The selected day&apos;s event list below the dot-grid: each row links to
        the event page; a live row takes the red badge + border; an empty day
        shows the app-chosen note.
      </p>
      <SubRow label="State matrix — populated vs empty">
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <StateCase label="populated" note="rows with one live row">
            <div className="rounded-lg border border-border bg-muted p-8">
              <DayAgenda
                title="7 июля, вторник · сегодня"
                emptyText="В этот день эфиров нет"
                rows={[
                  {
                    href: "#",
                    time: "19:00",
                    school: "Школа кардиологии",
                    title: "Прямой эфир: разбор случаев",
                    live: true,
                    liveLabel: "LIVE",
                  },
                  {
                    href: "#",
                    time: "20:30",
                    school: "Школа терапии",
                    title: "Новое в терапии 2026",
                    liveLabel: "LIVE",
                  },
                ]}
              />
            </div>
          </StateCase>
          <StateCase label="empty" note="no rows — empty note">
            <div className="rounded-lg border border-border bg-muted p-8">
              <DayAgenda
                title="9 июля, четверг"
                rows={[]}
                emptyText="В этот день эфиров нет"
              />
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/** A neutral 12-month picker sample exercising every cell variant. */
const PICKER_MONTHS: MonthPickerCell[] = [
  { label: "Янв", note: "прошёл", href: "#", muted: true },
  { label: "Февр", note: "прошёл", href: "#", muted: true },
  { label: "Март", note: "прошёл", href: "#", muted: true },
  { label: "Апр", note: "прошёл", href: "#", muted: true },
  { label: "Май", note: "прошёл", href: "#", muted: true },
  { label: "Июнь", note: "прошёл", href: "#", muted: true },
  { label: "Июль", note: "142 эфира", current: true },
  { label: "Авг", note: "118 эфиров", href: "#" },
  { label: "Сент", note: "156 эфиров", href: "#" },
  { label: "Окт", note: "149 эфиров", href: "#" },
  { label: "Нояб", note: "131 эфир", href: "#" },
  { label: "Дек", note: "87 эфиров", href: "#" },
];

function MonthPickerSection() {
  return (
    <BlockSection
      title="MonthPicker"
      exportsLine="MonthPicker — props: triggerLabel · initialYear · years (MonthPickerYear[]) · prev/nextYearHref (edge fallback) · defaultOpen (native <details> disclosure)"
    >
      <p className="text-sm text-muted-foreground">
        The month view&apos;s chooser: a native{" "}
        <code className="font-mono text-xs">&lt;details&gt;</code> disclosure
        with a year ‹ › stepper and a 3-column grid of the year&apos;s twelve
        months, each with its event count. A past month is muted («прошёл»), the
        displayed month is filled, every other is a link. The year ‹ › stepper
        pages IN PLACE across the app-provided{" "}
        <code className="font-mono text-xs">years</code> window (no navigation,
        popover stays open, counters swap); a step past the window edge follows{" "}
        <code className="font-mono text-xs">prev/nextYearHref</code>. The
        trigger + steppers adopt the{" "}
        <code className="font-mono text-xs">Button</code> outline states. Shown{" "}
        <code className="font-mono text-xs">defaultOpen</code> so the popover is
        catalogued (and a11y-scanned) in place.
      </p>
      <SubRow label="Preview">
        {/*
          The popover is `position: absolute`, so it adds NO height to the canvas: the
          zone has to RESERVE the room. `pb-64` reserved 256px against a ~380px popover
          (header + 4 rows of month cells + padding + the 12px offset), so it painted over
          the next section. `pb-112` (448px) clears it, and `overflow-hidden` frames the
          zone so nothing can bleed outside it if the popover ever grows again.
          Catalogue-level only — the block itself is unchanged.
        */}
        <div className="overflow-hidden rounded-lg border border-border bg-muted p-8 pb-112">
          <MonthPicker
            triggerLabel="Июль 2026"
            pickerLabel="Выбрать месяц"
            initialYear="2026"
            years={[{ year: "2026", months: PICKER_MONTHS }]}
            prevYearHref="#"
            nextYearHref="#"
            prevYearLabel="Предыдущий год"
            nextYearLabel="Следующий год"
            defaultOpen
          />
        </div>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* Operator block tier (#1578) — DataTable · Pagination · EmptyState     */
/* · FilterBar · Combobox · Form section family                          */
/* ------------------------------------------------------------------ */

/**
 * The demo record set is the REAL taxonomy shape these blocks were built for —
 * medical directions with their long RU names, parent context and counts. A
 * showcase filled with `Row 1` / `slug-a` would catalogue a wireframe, not the unit
 * (#386 unit-as-subject; owner directive 2026-08-27): the two-line record row and
 * the ellipsis rule only prove themselves against a name that genuinely wraps.
 */
type DirectionRow = {
  id: string;
  title: string;
  parent: string;
  code: string;
  specialties: number;
  status: "published" | "draft";
};

const DIRECTION_ROWS: DirectionRow[] = [
  {
    id: "lab",
    title: "Клиническая лабораторная диагностика и лабораторная генетика",
    parent: "Диагностика",
    code: "31.08.05 — клиническая лабораторная диагностика",
    specialties: 14,
    status: "published",
  },
  {
    id: "cvs",
    title: "Сердечно-сосудистая хирургия",
    parent: "Хирургия",
    code: "31.08.63 — сердечно-сосудистая хирургия",
    specialties: 9,
    status: "published",
  },
  {
    id: "func",
    title: "Функциональная диагностика",
    parent: "Диагностика",
    code: "31.08.12 — функциональная диагностика",
    specialties: 6,
    status: "draft",
  },
  {
    id: "obgyn",
    title: "Акушерство и гинекология",
    parent: "Женское здоровье",
    code: "31.08.01 — акушерство и гинекология",
    specialties: 21,
    status: "published",
  },
];

const DIRECTION_RECORD = {
  header: "Направление",
  width: "42%",
  title: (row: DirectionRow) => row.title,
  context: (row: DirectionRow) => row.parent,
  label: (row: DirectionRow) => `Открыть направление «${row.title}»`,
};

/**
 * Status-chip tone per `constitution.md` → DataTable "Token / primitive mapping":
 * status chips reuse the `success-tint` / `warning-tint` / `destructive-tint` +
 * `*-text` pairs, never a raw hex. The semantic fill is also what keeps the chip
 * readable on a hovered row: the `Badge` `label` variant's `bg-tint` is the SAME
 * fill as the row's `hover:bg-tint`, so a default chip dissolves into the row —
 * a semantic tint never collides with it.
 *
 * `Черновик` rides `text-foreground` because the token set has `success-text` and
 * `destructive-text` but NO `warning-text`; `warning-foreground` is the near-black
 * ink for the `warning` FILL and is unreadable on the dark-theme `warning-tint`
 * (#332612), so the theme-flipping `foreground` is the AA-correct pair here. The
 * missing token is recorded in `DEBT.md`.
 */
const DIRECTION_STATUS_CHIP: Record<
  DirectionRow["status"],
  { label: string; className: string }
> = {
  published: {
    label: "Опубликовано",
    className: "bg-success-tint text-success-text",
  },
  draft: { label: "Черновик", className: "bg-warning-tint text-foreground" },
};

const DIRECTION_COLUMNS: DataTableColumn<DirectionRow>[] = [
  {
    key: "code",
    header: "Код номенклатуры",
    width: "28%",
    overflow: "ellipsis",
    render: (row) => row.code,
    fullValue: (row) => row.code,
  },
  {
    key: "specialties",
    header: "Специальностей",
    width: "16%",
    align: "end",
    render: (row) => row.specialties,
  },
  {
    key: "status",
    header: "Статус",
    width: "14%",
    render: (row) => (
      <Badge className={DIRECTION_STATUS_CHIP[row.status].className}>
        {DIRECTION_STATUS_CHIP[row.status].label}
      </Badge>
    ),
  },
];

const DIRECTION_EMPTY_NO_RECORDS = {
  title: "Направлений пока нет",
  description: "Создайте первое направление — специальности привяжутся к нему.",
  action: <Button size="sm">Создать направление</Button>,
};

const DIRECTION_EMPTY_NO_RESULTS = {
  title: "Ничего не найдено",
  description: "По запросу «кардио» и фильтру «Черновики» нет ни одной записи.",
  action: (
    <Button variant="outline" size="sm">
      Сбросить фильтры
    </Button>
  ),
};

const DATA_TABLE_PROPS: PropRow[] = [
  {
    name: "record",
    type: "DataTableRecordColumn of the row type",
    required: true,
    description:
      "Primary two-line record column: title (wraps to 2 lines) + muted context + the row-activation accessible name.",
  },
  {
    name: "columns",
    type: "DataTableColumn of the row type — array",
    required: true,
    description:
      "Declared columns — width · align · overflow · render · fullValue (the reachable full value behind an ellipsis).",
  },
  {
    name: "rows / getRowKey",
    type: "Row[] / (row) => string",
    required: true,
    description: "One server-queried page of rows and their stable keys.",
  },
  {
    name: "caption",
    type: "string",
    required: true,
    description: "Accessible table name — a visually hidden <caption>.",
  },
  {
    name: "rowHref / onRowClick",
    type: "(row) => string / (row) => void",
    required: false,
    description:
      "Single-action list: the whole row opens the record via a real link/button. Omit for inert rows.",
  },
  {
    name: "actions",
    type: "(row) => ReactNode",
    required: false,
    description:
      "Renders a trailing actions column — ONLY for rows with ≥2 actions.",
  },
  {
    name: "rowAlign",
    type: '"middle" | "first-line"',
    required: false,
    description:
      "`first-line` keeps the other cells beside the title of a record that opens its content inside the row. Default `middle`.",
  },
  {
    name: "isLoading / error",
    type: "boolean / ReactNode",
    required: false,
    description:
      "Skeleton rows under a drawn header; an error node replaces the body (never an empty state).",
  },
  {
    name: "isFiltered",
    type: "boolean",
    required: false,
    description:
      "Routes WHICH empty state shows — no records at all vs no results for the current filter.",
  },
  {
    name: "emptyNoRecords / emptyNoResults",
    type: "EmptyStateProps without variant",
    required: true,
    description: "The two empty situations, never collapsed into one string.",
  },
  {
    name: "pagination",
    type: "PaginationProps",
    required: false,
    description: "Optional paginated footer.",
  },
];

function DataTableSection() {
  return (
    <BlockSection
      title="DataTable"
      exportsLine="DataTable · Table family — props: record · columns · rows · getRowKey · caption · rowHref/onRowClick · actions · rowAlign · isLoading · error · isFiltered · emptyNoRecords/emptyNoResults · pagination"
    >
      <p className="text-sm text-muted-foreground">
        The operator list block: adopted shadcn/ui{" "}
        <code className="font-mono text-xs">Table</code> markup (MIT) re-skinned
        to tokens, wrapped in the owned column contract. Widths are DECLARED so
        a list does not re-lay itself page to page; the record column wraps to
        two lines with a muted context line under it; a long non-title cell
        ellipses and keeps its full value on the native{" "}
        <code className="font-mono text-xs">title</code>. Below{" "}
        <code className="font-mono text-xs">md</code> the grid becomes stacked
        record cards, so a phone never scrolls sideways. A single-action list
        has no «Действия» column — the whole row is the link.
      </p>
      <SubRow label="Preview — populated, whole row opens the record">
        <WideCanvas>
          <DataTable
            caption="Направления"
            record={DIRECTION_RECORD}
            columns={DIRECTION_COLUMNS}
            rows={DIRECTION_ROWS}
            getRowKey={(row) => row.id}
            rowHref={() => "#"}
            emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
            emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
          />
        </WideCanvas>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={DATA_TABLE_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="isLoading"
            note="skeleton rows under an already-drawn header"
          >
            <WideCanvas>
              <DataTable
                caption="Направления"
                record={DIRECTION_RECORD}
                columns={DIRECTION_COLUMNS}
                rows={[]}
                getRowKey={(row) => row.id}
                isLoading
                loadingRowCount={3}
                emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
                emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
              />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="error"
            note="an alert replaces the body — never an empty state"
          >
            <WideCanvas>
              <DataTable
                caption="Направления"
                record={DIRECTION_RECORD}
                columns={DIRECTION_COLUMNS}
                rows={[]}
                getRowKey={(row) => row.id}
                error="Не удалось загрузить направления. Обновите страницу."
                emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
                emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
              />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="rows=[] · isFiltered=false"
            note="no records at all — the create action"
          >
            <WideCanvas>
              <DataTable
                caption="Направления"
                record={DIRECTION_RECORD}
                columns={DIRECTION_COLUMNS}
                rows={[]}
                getRowKey={(row) => row.id}
                emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
                emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
              />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="rows=[] · isFiltered"
            note="no results for the current filter — reset"
          >
            <WideCanvas>
              <DataTable
                caption="Направления"
                record={DIRECTION_RECORD}
                columns={DIRECTION_COLUMNS}
                rows={[]}
                getRowKey={(row) => row.id}
                isFiltered
                emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
                emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
              />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="actions"
            note="a trailing column ONLY when a row has ≥2 actions"
          >
            <WideCanvas>
              <DataTable
                caption="Направления"
                record={DIRECTION_RECORD}
                columns={DIRECTION_COLUMNS}
                rows={DIRECTION_ROWS.slice(0, 2)}
                getRowKey={(row) => row.id}
                actionsHeader="Действия"
                actions={() => (
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm">
                      Изменить
                    </Button>
                    <Button variant="outline" size="sm">
                      Снять с публикации
                    </Button>
                  </div>
                )}
                emptyNoRecords={DIRECTION_EMPTY_NO_RECORDS}
                emptyNoResults={DIRECTION_EMPTY_NO_RESULTS}
              />
            </WideCanvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

const PAGINATION_PROPS: PropRow[] = [
  {
    name: "page / pageCount",
    type: "number",
    required: true,
    description:
      "Current 1-based page and the total. A pageCount ≤ 1 renders nothing at all.",
  },
  {
    name: "onPageChange",
    type: "(page: number) => void",
    required: true,
    description: "Page request — the surface re-queries.",
  },
  {
    name: "navLabel",
    type: "string",
    required: true,
    description: "Accessible name of the <nav> landmark («Страницы»).",
  },
  {
    name: "previousLabel / nextLabel",
    type: "string",
    required: true,
    description: "Visible previous/next copy — app-supplied, localized.",
  },
  {
    name: "pageLabel",
    type: "(page: number) => string",
    required: true,
    description: "Per-number accessible label builder.",
  },
  {
    name: "readout",
    type: "ReactNode",
    required: false,
    description: "Range readout («Показаны 21–40 из 137»).",
  },
  {
    name: "isLoading",
    type: "boolean",
    required: false,
    description: "Controls are inert while the next page is in flight.",
  },
  {
    name: "siblingCount",
    type: "number",
    required: false,
    description: "Pages rendered either side of the current one.",
  },
  {
    name: "mode",
    type: '"pages" | "cursor"',
    required: false,
    description:
      'Default "pages" (numbered, needs pageCount). "cursor" is previous / current / next for a cursor-paged feed whose total is unknowable.',
  },
  {
    name: "hasPrevious / hasNext",
    type: "boolean",
    required: false,
    description:
      "Cursor mode only, and required there: whether a page exists on each side. Both false renders nothing.",
  },
];

function PaginationSection() {
  const [page, setPage] = useState(4);
  return (
    <BlockSection
      title="Pagination"
      exportsLine="Pagination · buildPageItems — props: page · pageCount · onPageChange · navLabel · previousLabel/nextLabel · pageLabel · readout · isLoading · siblingCount · mode · hasPrevious/hasNext"
    >
      <p className="text-sm text-muted-foreground">
        Numbered pages (owner pick П1): an operator who knows a record sits
        «somewhere near the end» jumps there instead of pressing «дальше» nine
        times. The GOV.UK rules are enforced by the block, not by each call site
        — nothing renders for a single page, «Назад» is absent on page 1 and
        «Вперёд» on the last, and exactly one number carries{" "}
        <code className="font-mono text-xs">aria-current=&quot;page&quot;</code>
        . Live sample — the numbers below actually page.
      </p>
      <SubRow label="Preview">
        <Canvas>
          <Pagination
            page={page}
            pageCount={12}
            onPageChange={setPage}
            navLabel="Страницы"
            previousLabel="Назад"
            nextLabel="Вперёд"
            pageLabel={(n) => `Страница ${n}`}
            readout={`Показаны ${(page - 1) * 20 + 1}–${Math.min(page * 20, 231)} из 231`}
          />
        </Canvas>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={PAGINATION_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase label="page=1" note="no «Назад» on the first page">
            <Canvas>
              <Pagination
                page={1}
                pageCount={12}
                onPageChange={() => {}}
                navLabel="Страницы"
                previousLabel="Назад"
                nextLabel="Вперёд"
                pageLabel={(n) => `Страница ${n}`}
              />
            </Canvas>
          </StateCase>
          <StateCase label="page=pageCount" note="no «Вперёд» on the last page">
            <Canvas>
              <Pagination
                page={12}
                pageCount={12}
                onPageChange={() => {}}
                navLabel="Страницы"
                previousLabel="Назад"
                nextLabel="Вперёд"
                pageLabel={(n) => `Страница ${n}`}
              />
            </Canvas>
          </StateCase>
          <StateCase
            label="isLoading"
            note="inert while the next page is in flight"
          >
            <Canvas>
              <Pagination
                page={4}
                pageCount={12}
                onPageChange={() => {}}
                navLabel="Страницы"
                previousLabel="Назад"
                nextLabel="Вперёд"
                pageLabel={(n) => `Страница ${n}`}
                isLoading
              />
            </Canvas>
          </StateCase>
          <StateCase
            label='mode="cursor"'
            note="cursor feed — previous / current / next, no fabricated numbers"
          >
            <Canvas>
              <Pagination
                mode="cursor"
                page={4}
                hasPrevious
                hasNext
                onPageChange={() => {}}
                navLabel="Страницы"
                previousLabel="Назад"
                nextLabel="Вперёд"
                pageLabel={(n) => `Страница ${n}`}
              />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

const EMPTY_STATE_PROPS: PropRow[] = [
  {
    name: "variant",
    type: '"no-records" | "no-results"',
    required: true,
    description:
      "WHICH empty situation this is — the two are never one string.",
  },
  {
    name: "title",
    type: "ReactNode",
    required: true,
    description: "Heading, app-supplied and localized.",
  },
  {
    name: "description",
    type: "ReactNode",
    required: false,
    description: "One explanatory line; for no-results, name what was applied.",
  },
  {
    name: "action",
    type: "ReactNode",
    required: false,
    description:
      "At most one action — create for no-records, reset filters for no-results.",
  },
];

const LIFECYCLE_STEPS = [
  { key: "draft", label: "Черновик", description: "Видно только в админке." },
  {
    key: "published",
    label: "Опубликовано",
    description: "Врачи видят анонс и могут записаться.",
  },
  {
    key: "live",
    label: "В эфире",
    description: "Записавшиеся врачи смотрят трансляцию в комнате.",
  },
  {
    key: "ended",
    label: "Завершено",
    description: "Комната закрыта, записаться нельзя.",
  },
  { key: "hidden", label: "Скрыто", description: "Нет ни в одном списке." },
];

const LIFECYCLE_PAIR = [
  { key: "hidden", label: "Скрыто", description: "Нет ни в одном списке." },
  {
    key: "in_archive",
    label: "Архивировано",
    description: "Виден среди прошедших.",
  },
];

function LifecycleStepperSection() {
  return (
    <BlockSection
      title="LifecycleStepper"
      exportsLine="LifecycleStepper — props: label · steps ({ key · label · description? }) · currentKey · variant (linear | pair)"
    >
      <p className="text-sm text-muted-foreground">
        A closed state machine drawn in order, every state with its meaning
        under its name: the states already passed carry a done mark, the current
        one is emphasised, the rest are muted. Side by side from md up, a
        vertical list below. A two-way pair has no history, so nothing in it is
        ever marked done.
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase label='variant="linear"' note="current = live">
            <Canvas>
              <LifecycleStepper
                label="Жизненный цикл"
                steps={LIFECYCLE_STEPS}
                currentKey="live"
              />
            </Canvas>
          </StateCase>
          <StateCase label='variant="pair"' note="current = in_archive">
            <Canvas>
              <LifecycleStepper
                label="Жизненный цикл"
                steps={LIFECYCLE_PAIR}
                currentKey="in_archive"
                variant="pair"
              />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

function EmptyStateSection() {
  return (
    <BlockSection
      title="EmptyState"
      exportsLine="EmptyState — props: variant (no-records | no-results) · title · description · action"
    >
      <p className="text-sm text-muted-foreground">
        Two different situations, two different states. «Ничего не создано»
        invites the operator to create the first record; «ничего не найдено по
        фильтру» must instead name what was applied and offer the way back.
        Collapsing both into one «Нет данных» is the defect this block exists to
        prevent — the operator cannot tell an empty catalogue from a too-narrow
        filter.
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label='variant="no-records"'
            note="the catalogue is genuinely empty"
          >
            <Canvas>
              <EmptyState
                variant="no-records"
                {...DIRECTION_EMPTY_NO_RECORDS}
              />
            </Canvas>
          </StateCase>
          <StateCase
            label='variant="no-results"'
            note="the filter is too narrow — name it, offer the way back"
          >
            <Canvas>
              <EmptyState
                variant="no-results"
                {...DIRECTION_EMPTY_NO_RESULTS}
              />
            </Canvas>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={EMPTY_STATE_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const EVENT_LIST_PROPS: PropRow[] = [
  {
    name: "items",
    type: "EventListItem[]",
    required: true,
    description:
      "Host-projected event cards, already ordered and grouped; the block performs no fetch.",
  },
  {
    name: "selectedTab",
    type: '"upcoming" | "past"',
    required: true,
    description: "Controlled membership state owned by the host router.",
  },
  {
    name: "onTabChange",
    type: "(tab) => void",
    required: true,
    description: "Host callback for URL/router synchronization.",
  },
  {
    name: "counts",
    type: "Record<EventListTab, number>",
    required: true,
    description: "Server-projected totals displayed in the two tabs.",
  },
  {
    name: "labels",
    type: "EventListLabels",
    required: true,
    description: "Host-owned copy for tabs, empty state, and pagination.",
  },
  {
    name: "page / pageCount",
    type: "number",
    required: true,
    description: "Controlled pagination position and bounded page count.",
  },
  {
    name: "onPageChange",
    type: "(page, cursor?) => void",
    required: true,
    description:
      "Host callback; network and cursor ownership remain outside the block.",
  },
  {
    name: "toolbar",
    type: "ReactNode",
    required: false,
    description: "Optional host controls between the tabs and grouped feed.",
  },
  {
    name: "stickyHeaderOffset",
    type: "number | string",
    required: false,
    description:
      "019 EARS-3 — where the day (upcoming) / month (past) group plates stick: px or any CSS length; default 0. A host with a sticky site header passes that header's height.",
  },
];

const EVENT_LIST_LABELS = {
  upcoming: "Schedule",
  past: "Recording archive",
  emptyTitle: "No events yet",
  emptyDescription: "New sessions will appear here after publication.",
  pagination: "Event pages",
  previous: "Previous",
  next: "Next",
  page: (page: number) => `Page ${page}`,
};

const EVENT_LIST_BASE_ITEM = {
  id: "clinical-cases",
  groupKey: "2026-08",
  groupLabel: "August 2026",
  href: "/webinars/clinical-cases",
  time: "18:00",
  tzLabel: "MSK",
  dateLabel: "30 August · Sun",
  school: "School of cardiology",
  title: "Clinical cases in daily practice",
  specialties: ["Cardiology", "Therapy"],
  speakers: [{ name: "Dr Marina Volkova", affiliation: "University clinic" }],
  recordingLabel: "Recording is available",
};

/** Several groups with several cards each so a bounded scroll box shows the
 * plate of the current group sticking and being pushed out by the next one. */
function eventListStickyItems(tense: EventListTab) {
  const groups =
    tense === "past"
      ? [
          { key: "2026-08", label: "August 2026", date: "14 August · Fri" },
          { key: "2026-07", label: "July 2026", date: "16 July · Thu" },
          { key: "2026-06", label: "June 2026", date: "18 June · Thu" },
        ]
      : [
          {
            key: "2026-08-30",
            label: "30 August, Sunday",
            date: "30 August · Sun",
          },
          {
            key: "2026-08-31",
            label: "31 August, Monday",
            date: "31 August · Mon",
          },
          {
            key: "2026-09-01",
            label: "1 September, Tuesday",
            date: "1 September · Tue",
          },
        ];
  return groups.flatMap((group) =>
    [0, 1, 2].map((index) => ({
      ...EVENT_LIST_BASE_ITEM,
      id: `${tense}-${group.key}-${index}`,
      groupKey: group.key,
      groupLabel: group.label,
      dateLabel: group.date,
      ...(tense === "past"
        ? {
            variant: "past" as const,
            ctaHref: EVENT_LIST_BASE_ITEM.href,
            ctaLabel: "Watch recording ↗",
          }
        : { recordingLabel: undefined }),
    })),
  );
}

function EventListStickyCase({ tense }: { tense: EventListTab }) {
  return (
    <div
      className="h-96 overflow-y-auto border-2 border-border bg-background"
      data-testid={`event-list-sticky-${tense}`}
    >
      {/* A stand-in for a sticky site header: the plates stick right under it
          because the host passes its height as `stickyHeaderOffset`. */}
      <div className="sticky top-0 z-20 flex h-16 items-center bg-header px-4 text-sm font-bold text-header-foreground">
        Sticky site header
      </div>
      <div className="px-4 pb-8">
        <EventList
          items={eventListStickyItems(tense)}
          selectedTab={tense}
          tenseControl="none"
          paginationMode="none"
          labels={EVENT_LIST_LABELS}
          stickyHeaderOffset="calc(var(--spacing) * 16)"
        />
      </div>
    </div>
  );
}

function EventListSection() {
  const [selectedTab, setSelectedTab] = useState<EventListTab>("upcoming");
  const items =
    selectedTab === "past"
      ? [
          {
            ...EVENT_LIST_BASE_ITEM,
            variant: "past" as const,
            ctaHref: EVENT_LIST_BASE_ITEM.href,
            ctaLabel: "Watch recording ↗",
          },
        ]
      : [
          {
            ...EVENT_LIST_BASE_ITEM,
            groupKey: "2026-08-30",
            groupLabel: "30 August, Sunday",
            recordingLabel: undefined,
          },
        ];

  return (
    <BlockSection
      title="Event list"
      exportsLine="EventList · EventListItem · EventListTab"
    >
      <SubRow label="Preview">
        <WideCanvas>
          <div
            className="mx-auto w-full max-w-5xl"
            data-testid="event-list-showcase"
          >
            <EventList
              items={items}
              selectedTab={selectedTab}
              onTabChange={setSelectedTab}
              counts={{ upcoming: 2, past: 1 }}
              labels={EVENT_LIST_LABELS}
              page={1}
              pageCount={1}
              onPageChange={() => {}}
            />
          </div>
        </WideCanvas>
      </SubRow>
      <SubRow label="Sticky group headers">
        <div className="grid gap-6 layout:grid-cols-2">
          <StateCase
            label="upcoming · day plates"
            note="scroll the box: each day plate sticks under the 64px header and is pushed out by the next day"
          >
            <EventListStickyCase tense="upcoming" />
          </StateCase>
          <StateCase
            label="past · month plates"
            note="scroll the box: each month plate sticks under the same offset"
          >
            <EventListStickyCase tense="past" />
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={EVENT_LIST_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="controlled · filled"
            note="tab and page state are supplied by the host; switching performs no network request"
          >
            <span className="text-sm text-muted-foreground">
              The live preview above switches between the schedule and recording
              archive.
            </span>
          </StateCase>
          <StateCase
            label="controlled · empty"
            note="the host supplies an empty projection and translated recovery copy"
          >
            <EventList
              items={[]}
              selectedTab="past"
              onTabChange={() => {}}
              counts={{ upcoming: 0, past: 0 }}
              labels={EVENT_LIST_LABELS}
              page={1}
              pageCount={1}
              onPageChange={() => {}}
            />
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

const FILTER_BAR_PROPS: PropRow[] = [
  {
    name: "applyMode",
    type: '"instant" | "batch"',
    required: true,
    description:
      "REQUIRED, whole-bar — a surface cannot mix apply models by accident.",
  },
  {
    name: "label",
    type: "string",
    required: true,
    description: "Accessible name of the toolbar region.",
  },
  {
    name: "search",
    type: "{ value · onCommit · label · placeholder · debounceMs }",
    required: false,
    description:
      "Free-text search — debounced (~400ms) in instant, submit-gated in batch.",
  },
  {
    name: "children",
    type: "ReactNode",
    required: false,
    description: "Facet controls — NativeSelect, FilterChip, Switch, Combobox.",
  },
  {
    name: "applied / appliedLabel",
    type: "AppliedFilter[] / string",
    required: false,
    description: "Everything currently applied, as removable FilterChips.",
  },
  {
    name: "removeFilterLabel",
    type: "string",
    required: false,
    description:
      "Verb prefix for a chip's remove control («Убрать фильтр: Черновики»).",
  },
  {
    name: "onResetAll / resetLabel",
    type: "() => void / string",
    required: false,
    description: "«Сбросить всё» — visible only while something is applied.",
  },
  {
    name: "resultCount",
    type: "ReactNode",
    required: false,
    description: "Result count line, announced politely (role=status).",
  },
  {
    name: "isBusy / busyLabel",
    type: "boolean / string",
    required: false,
    description:
      "A query is in flight — the field carries the busy cue, never a frozen list.",
  },
  {
    name: "moreFilters",
    type: "{ label · appliedCount · appliedCountLabel · heading · hint · children · defaultOpen }",
    required: false,
    description:
      "Opt-in «Все фильтры» toggle (count badge, aria-expanded/controls) expanding a 4-column panel inside the same bar; «Сбросить всё» then sits beside the chips. FilterBarTextField is its debounced text control.",
  },
];

/**
 * 044 EARS-23 (F1) — the `moreFilters` panel over the same real book: a debounced
 * text filter and a select inside the panel, each applied value a chip, the
 * toggle badged with how many panel filters are on.
 */
function FilterBarMoreFiltersPreview() {
  const [parent, setParent] = useState("");
  const [status, setStatus] = useState<"" | DirectionBookRow["status"]>("");
  const needle = parent.trim().toLocaleLowerCase();
  const found = DIRECTION_BOOK.filter(
    (row) =>
      (needle === "" || row.parent.toLocaleLowerCase().includes(needle)) &&
      (status === "" || row.status === status),
  );
  const applied = [
    ...(needle
      ? [
          {
            id: "parent",
            label: `Раздел: ${parent.trim()}`,
            onRemove: () => setParent(""),
          },
        ]
      : []),
    ...(status
      ? [
          {
            id: "status",
            label: `Статус: ${status === "draft" ? "черновик" : "опубликовано"}`,
            onRemove: () => setStatus(""),
          },
        ]
      : []),
  ];
  return (
    <div className="w-full rounded-lg border border-border bg-muted p-8">
      <FilterBar
        applyMode="instant"
        label="Фильтры направлений"
        search={{
          value: "",
          onCommit: () => {},
          label: "Поиск по названию",
          placeholder: "Например, кардиология",
        }}
        applied={applied}
        appliedLabel="Выбрано:"
        removeFilterLabel="Убрать фильтр"
        onResetAll={() => {
          setParent("");
          setStatus("");
        }}
        resetLabel="Сбросить всё"
        resultCount={`Найдено ${found.length} из ${DIRECTION_BOOK.length}`}
        busyLabel="Идёт поиск"
        moreFilters={{
          label: "Все фильтры",
          appliedCount: applied.length,
          appliedCountLabel: (count) => `применено: ${count}`,
          heading: "Фильтры по данным направления",
          hint: "Применяются сразу",
          defaultOpen: true,
          children: (
            <>
              <FilterBarTextField
                label="Раздел"
                value={parent}
                onCommit={setParent}
                placeholder="Содержит…"
                busyLabel="Идёт поиск…"
              />
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="showcase-more-status">Статус</Label>
                <NativeSelect
                  id="showcase-more-status"
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value as typeof status)
                  }
                >
                  <option value="">Любой</option>
                  <option value="published">Опубликовано</option>
                  <option value="draft">Черновик</option>
                </NativeSelect>
              </div>
            </>
          ),
        }}
      />
    </div>
  );
}

/**
 * The live preview filters a REAL book, not a hardcoded pair of numbers: the readout
 * «Найдено N из M» has to move when the operator types or drops a chip, otherwise the
 * preview demonstrates the opposite of the block's contract.
 */
type FilterFacet = {
  id: string;
  label: string;
  matches: (row: DirectionBookRow) => boolean;
};
type DirectionBookRow = {
  title: string;
  parent: string;
  status: "published" | "draft";
};

const DIRECTION_BOOK: DirectionBookRow[] = [
  ...DIRECTION_ROWS.map(({ title, parent, status }) => ({
    title,
    parent,
    status,
  })),
  {
    title: "Ультразвуковая диагностика",
    parent: "Диагностика",
    status: "draft",
  },
  { title: "Рентгенология", parent: "Диагностика", status: "published" },
  { title: "Кардиология", parent: "Терапия", status: "published" },
  { title: "Детская кардиология", parent: "Педиатрия", status: "draft" },
  { title: "Эндокринология", parent: "Терапия", status: "published" },
  { title: "Неонатология", parent: "Педиатрия", status: "published" },
  { title: "Травматология и ортопедия", parent: "Хирургия", status: "draft" },
  {
    title: "Анестезиология и реаниматология",
    parent: "Хирургия",
    status: "published",
  },
];

const DIRECTION_FACETS: FilterFacet[] = [
  { id: "draft", label: "Черновики", matches: (row) => row.status === "draft" },
  {
    id: "diagnostics",
    label: "Диагностика",
    matches: (row) => row.parent === "Диагностика",
  },
];

const FACET_FIELD_TOPICS = [
  { id: "arthro", label: "Артроскопия" },
  { id: "rehab", label: "Реабилитация" },
  { id: "imaging", label: "Лучевая диагностика" },
];
const FACET_FIELD_SHARED = {
  emptyLabel: "Ничего не найдено",
  searchLabel: "Найти",
};
const facetTopicLabel = (id: string) =>
  FACET_FIELD_TOPICS.find((topic) => topic.id === id)!.label;

/** 050 EARS-2 — the fields `@ds/listing` composes into a panel or a bar. */
function FacetFieldsSection() {
  const [draft, setDraft] = useState("");
  const [topics, setTopics] = useState<string[]>(["arthro"]);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [mode, setMode] = useState("mine");
  const [formats, setFormats] = useState<string[]>(["online"]);
  const [accredited, setAccredited] = useState(false);
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
  return (
    <BlockSection
      title="Facet fields"
      exportsLine="SearchFacet · ComboFacet · ModeOrListFacet · ChipFacet · SwitchFacet · AppliedChip — composed by @ds/listing; a page never composes them by hand"
    >
      <SubRow label="Preview — one value picked, live">
        <div className="flex w-full max-w-sm flex-col gap-7 border-2 border-border bg-card p-6">
          <SearchFacet
            label="Поиск по названию"
            placeholder="Например, программа"
            draft={draft}
            onDraft={setDraft}
          />
          <ComboFacet
            facet="topic"
            labels={{
              label: "Тема",
              placeholder: "Любая тема",
              addPlaceholder: "Добавить тему",
            }}
            shared={FACET_FIELD_SHARED}
            options={FACET_FIELD_TOPICS}
            picked={topics.map((id) => ({
              id,
              label: facetTopicLabel(id),
              onRemove: () => setTopics(toggle(topics, id)),
            }))}
            onPick={(id) => setTopics([...topics, id])}
            removeFacet="Убрать"
          />
          <ModeOrListFacet
            facet="specialty"
            labels={{
              label: "Специальность",
              placeholder: "Выберите специальность",
              addPlaceholder: "Добавить специальность",
            }}
            shared={FACET_FIELD_SHARED}
            modes={[
              { id: "mine", label: "Моя и смежные" },
              { id: "all", label: "Все специальности" },
            ]}
            mode={specialties.length > 0 ? null : mode}
            onMode={(id) => {
              setMode(id);
              setSpecialties([]);
            }}
            options={FACET_FIELD_TOPICS}
            picked={specialties.map((id) => ({
              id,
              label: facetTopicLabel(id),
              onRemove: () => setSpecialties(toggle(specialties, id)),
            }))}
            onPick={(id) => setSpecialties([...specialties, id])}
            removeFacet="Убрать"
          />
          <ChipFacet
            label="Формат"
            options={[
              { id: "online", label: "Онлайн" },
              { id: "offline", label: "Очно" },
            ]}
            values={formats}
            onToggle={(id) => setFormats(toggle(formats, id))}
          />
          <SwitchFacet
            label="Только с НМО"
            checked={accredited}
            onChange={setAccredited}
          />
        </div>
      </SubRow>
      <SubRow label="AppliedChip — one applied value under a top bar">
        <div className="flex flex-wrap gap-2">
          {topics.map((id) => (
            <AppliedChip
              key={id}
              id={id}
              label={facetTopicLabel(id)}
              removeLabel={`Убрать фильтр: ${facetTopicLabel(id)}`}
              onRemove={() => setTopics(toggle(topics, id))}
            />
          ))}
        </div>
      </SubRow>
    </BlockSection>
  );
}

function FilterBarSection() {
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState<string[]>(["draft", "diagnostics"]);
  const facets = DIRECTION_FACETS.filter((facet) => applied.includes(facet.id));
  const needle = query.trim().toLocaleLowerCase();
  const found = DIRECTION_BOOK.filter(
    (row) =>
      (needle === "" || row.title.toLocaleLowerCase().includes(needle)) &&
      facets.every((facet) => facet.matches(row)),
  );
  return (
    <BlockSection
      title="FilterBar"
      exportsLine="FilterBar — props: applyMode · label · search · children · applied/appliedLabel · removeFilterLabel · onResetAll/resetLabel · resultCount · isBusy/busyLabel · submitLabel/onSubmit (batch only) · moreFilters; FilterBarTextField"
    >
      <p className="text-sm text-muted-foreground">
        Instant apply (owner pick): typing narrows the list after a ~400ms pause
        with a busy cue in the field itself — no «Применить» button to forget.
        Every applied value comes back as a removable chip (the{" "}
        <code className="font-mono text-xs">FilterChip</code> primitive) so the
        operator always sees WHY the list is short, and «Сбросить всё» appears
        only while something is applied.{" "}
        <code className="font-mono text-xs">applyMode</code> is required and
        whole-bar: a bar where the text field applies instantly but the facets
        wait for a button is untypeable here by construction.
      </p>
      <SubRow label='Preview — applyMode="instant", live'>
        <div className="w-full rounded-lg border border-border bg-muted p-8">
          <FilterBar
            applyMode="instant"
            label="Фильтры направлений"
            search={{
              value: query,
              onCommit: setQuery,
              label: "Поиск по названию",
              placeholder: "Например, кардиология",
            }}
            applied={facets.map((facet) => ({
              id: facet.id,
              label: facet.label,
              onRemove: () =>
                setApplied((prev) => prev.filter((item) => item !== facet.id)),
            }))}
            appliedLabel="Выбрано:"
            removeFilterLabel="Убрать фильтр"
            onResetAll={() => {
              setApplied([]);
              setQuery("");
            }}
            resetLabel="Сбросить всё"
            resultCount={`Найдено ${found.length} из ${DIRECTION_BOOK.length}`}
            busyLabel="Идёт поиск"
          />
          <ul className="mt-4 flex flex-col gap-1 text-sm text-foreground">
            {found.map((row) => (
              <li key={row.title}>
                {row.title}
                <span className="text-muted-foreground">
                  {" · "}
                  {row.parent}
                  {row.status === "draft" ? " · черновик" : ""}
                </span>
              </li>
            ))}
            {found.length === 0 ? (
              <li className="text-muted-foreground">Ничего не найдено</li>
            ) : null}
          </ul>
        </div>
      </SubRow>
      <SubRow label="Preview — moreFilters («Все фильтры», 044 F1), live">
        <FilterBarMoreFiltersPreview />
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={FILTER_BAR_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="nothing applied"
            note="no chips row, no «Сбросить всё»"
          >
            <div className="w-full rounded-lg border border-border bg-muted p-8">
              <FilterBar
                applyMode="instant"
                label="Фильтры направлений"
                search={{
                  value: "",
                  onCommit: () => {},
                  label: "Поиск по названию",
                  placeholder: "Например, кардиология",
                }}
                resetLabel="Сбросить всё"
                resultCount="Найдено 231 из 231"
              />
            </div>
          </StateCase>
          <StateCase
            label="isBusy"
            note="busy cue in the field — the list is not frozen"
          >
            <div className="w-full rounded-lg border border-border bg-muted p-8">
              <FilterBar
                applyMode="instant"
                label="Фильтры направлений"
                search={{
                  value: "кардио",
                  onCommit: () => {},
                  label: "Поиск по названию",
                }}
                resetLabel="Сбросить всё"
                isBusy
                busyLabel="Идёт поиск"
                resultCount="Найдено 12 из 231"
              />
            </div>
          </StateCase>
          <StateCase
            label='applyMode="batch"'
            note="submit-gated — for a bar whose query is expensive"
          >
            <div className="w-full rounded-lg border border-border bg-muted p-8">
              <FilterBar
                applyMode="batch"
                label="Фильтры отчёта"
                search={{
                  value: "",
                  onCommit: () => {},
                  label: "Поиск по названию",
                }}
                resetLabel="Сбросить всё"
                submitLabel="Показать"
                onSubmit={() => {}}
              />
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

/** «Вид связи» — five options where the LABEL alone does not settle the meaning. */
const LINK_KINDS: ComboboxOption[] = [
  {
    value: "adjacent_area",
    label: "Смежная область",
    description: "Направления пересекаются, но ни одно не входит в другое",
  },
  {
    value: "narrower",
    label: "Более узкое направление",
    description: "Частный случай выбранного направления",
  },
  {
    value: "broader",
    label: "Более широкое направление",
    description: "Выбранное направление входит в это",
  },
  {
    value: "diagnostic_support",
    label: "Диагностическая поддержка",
    description: "Помогает ставить диагноз в выбранном направлении",
  },
  {
    value: "shared_disease_group",
    label: "Общая группа заболеваний",
    description: "Работают с одной группой заболеваний",
  },
];

/** A long closed book — the case that earns the in-panel query box. */
const SPECIALTY_BOOK: ComboboxOption[] = [
  { value: "cardiology", label: "Кардиология" },
  { value: "cardiovascular_surgery", label: "Сердечно-сосудистая хирургия" },
  { value: "endocrinology", label: "Эндокринология" },
  { value: "pediatric_endocrinology", label: "Детская эндокринология" },
  { value: "gastroenterology", label: "Гастроэнтерология" },
  { value: "neurology", label: "Неврология" },
  { value: "neurosurgery", label: "Нейрохирургия" },
  { value: "oncology", label: "Онкология" },
  { value: "hematology", label: "Гематология" },
  { value: "rheumatology", label: "Ревматология" },
  { value: "nephrology", label: "Нефрология" },
  { value: "urology", label: "Урология" },
  { value: "pulmonology", label: "Пульмонология" },
  { value: "allergology", label: "Аллергология и иммунология" },
  { value: "dermatovenerology", label: "Дерматовенерология" },
  { value: "ophthalmology", label: "Офтальмология" },
  { value: "otorhinolaryngology", label: "Оториноларингология" },
  { value: "psychiatry", label: "Психиатрия" },
  { value: "anesthesiology", label: "Анестезиология-реаниматология" },
  {
    value: "clinical_lab_diagnostics",
    label: "Клиническая лабораторная диагностика",
  },
];

const COMBOBOX_PROPS: PropRow[] = [
  {
    name: "options",
    type: "ComboboxOption[]",
    required: true,
    description:
      "value (stored, never rendered) · label (read + searched) · description (the explanation line) · disabled.",
  },
  {
    name: "value / onValueChange",
    type: "string | null / (value: string) => void",
    required: true,
    description:
      "Commit is only ever called with a value FROM options — typing never enters free text.",
  },
  {
    name: "placeholder",
    type: "string",
    required: true,
    description: "Control copy while empty.",
  },
  {
    name: "emptyLabel",
    type: "string",
    required: true,
    description: "The no-match line («Ничего не найдено»).",
  },
  {
    name: "searchLabel / searchPlaceholder",
    type: "string",
    required: false,
    description: "Accessible name + placeholder for the in-panel query box.",
  },
  {
    name: "showSearch",
    type: "boolean",
    required: false,
    description:
      "Defaults ON above 12 options, OFF for a short explained vocabulary.",
  },
  {
    name: "countLabel",
    type: "(shown, total) => string",
    required: false,
    description: "«Найдено N из M» counter under the list.",
  },
  {
    name: "invalid / disabled",
    type: "boolean",
    required: false,
    description:
      "Both live on the control itself, matching the NativeSelect geometry.",
  },
];

function ComboboxSection() {
  const [kind, setKind] = useState<string | null>("narrower");
  const [specialty, setSpecialty] = useState<string | null>(null);
  return (
    <BlockSection
      title="Combobox"
      exportsLine="Combobox — props: options (value · label · description) · value/onValueChange · placeholder · emptyLabel · searchLabel/searchPlaceholder · showSearch · countLabel · invalid/disabled"
    >
      <p className="text-sm text-muted-foreground">
        Adopted from Kibo UI (MIT — Radix Popover + cmdk) and re-skinned to the{" "}
        <code className="font-mono text-xs">NativeSelect</code> geometry, so the
        two read as one control family. It exists for the case a native select
        cannot serve: a CLOSED vocabulary whose options need an explanation line
        each, or a book too long to scan without a query box. The vocabulary
        stays closed — typing filters, it never commits free text — and the
        stored slug is never shown to the operator.
      </p>
      <SubRow label="Preview — explained vocabulary (no query box), live">
        <div className="w-full max-w-md rounded-lg border border-border bg-muted p-8">
          <Combobox
            options={LINK_KINDS}
            value={kind}
            onValueChange={setKind}
            placeholder="Выберите вид связи"
            emptyLabel="Ничего не найдено"
          />
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={COMBOBOX_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="long book"
            note="query box + counter appear above 12 options"
          >
            <div className="w-full max-w-md rounded-lg border border-border bg-muted p-8">
              <Combobox
                options={SPECIALTY_BOOK}
                value={specialty}
                onValueChange={setSpecialty}
                placeholder="Выберите специальность"
                searchLabel="Поиск по справочнику"
                searchPlaceholder="Начните вводить название"
                emptyLabel="Ничего не найдено"
                countLabel={(shownCount, total) =>
                  `Найдено ${shownCount} из ${total}`
                }
              />
            </div>
          </StateCase>
          <StateCase
            label="invalid"
            note="the invalid state lives on the control itself"
          >
            <div className="w-full max-w-md rounded-lg border border-border bg-muted p-8">
              <Combobox
                options={LINK_KINDS}
                onValueChange={() => {}}
                placeholder="Выберите вид связи"
                emptyLabel="Ничего не найдено"
                invalid
              />
            </div>
          </StateCase>
          <StateCase label="disabled" note="not editable on this record">
            <div className="w-full max-w-md rounded-lg border border-border bg-muted p-8">
              <Combobox
                options={LINK_KINDS}
                value="broader"
                onValueChange={() => {}}
                placeholder="Выберите вид связи"
                emptyLabel="Ничего не найдено"
                disabled
              />
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

const FORM_SECTION_PROPS: PropRow[] = [
  {
    name: "FormSection legend",
    type: "ReactNode",
    required: true,
    description:
      "The section's statement heading — a real <legend> inside a real <fieldset>.",
  },
  {
    name: "FormSection description",
    type: "ReactNode",
    required: false,
    description:
      "One line of section context — the place for what would bloat a field hint.",
  },
  {
    name: "FormSection locked",
    type: "boolean",
    required: false,
    description:
      "A section the server refuses to change (e.g. after first publication).",
  },
  {
    name: "FormFieldGroup columns",
    type: '"one" | "two"',
    required: false,
    description:
      "Two-up row for genuinely paired short fields; collapses below sm.",
  },
  {
    name: "FormSeparator",
    type: "—",
    required: false,
    description: "The rule between sections of one fieldset.",
  },
  {
    name: "FormActions secondary",
    type: "ReactNode",
    required: false,
    description:
      "Cancel / secondary node, after the primary at low prominence.",
  },
  {
    name: "FormDerivedNote title",
    type: "ReactNode",
    required: true,
    description:
      "Names a value the system derives (e.g. «Адрес страницы») and when it locks.",
  },
];

function FormSectionShowcase() {
  return (
    <BlockSection
      title="Form section family"
      exportsLine="FormSection · FormFieldGroup · FormSeparator · FormActions · FormDerivedNote — the shadcn Field family (MIT), composed with the existing form primitive"
    >
      <p className="text-sm text-muted-foreground">
        «Ruled sections»: a long record form is broken into real{" "}
        <code className="font-mono text-xs">&lt;fieldset&gt;</code>/
        <code className="font-mono text-xs">&lt;legend&gt;</code> groups with a
        rule between them, so an operator scanning for one field lands in the
        right group instead of reading a wall of inputs. Semantics come first:
        assistive tech announces the group name with every field inside it.{" "}
        <code className="font-mono text-xs">FormDerivedNote</code> covers the
        recurring admin case of a value the system computes — the operator is
        told what it will be and when it stops changing, instead of finding out
        after saving.
      </p>
      <SubRow label="Preview">
        <div className="w-full max-w-2xl rounded-lg border border-border bg-muted p-8">
          <form
            className="flex flex-col gap-6"
            onSubmit={(e) => e.preventDefault()}
          >
            <FormSection
              legend="Основное"
              description="Как направление называется в каталоге и в поиске."
            >
              <FormFieldGroup>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="direction-title">Название направления</Label>
                  <Input
                    id="direction-title"
                    defaultValue="Клиническая лабораторная диагностика"
                  />
                </div>
              </FormFieldGroup>
              <FormFieldGroup columns="two">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="direction-code">Код номенклатуры</Label>
                  <Input id="direction-code" defaultValue="31.08.05" />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="direction-parent">
                    Родительское направление
                  </Label>
                  <NativeSelect
                    id="direction-parent"
                    defaultValue="diagnostics"
                  >
                    <option value="diagnostics">Диагностика</option>
                    <option value="surgery">Хирургия</option>
                    <option value="womens-health">Женское здоровье</option>
                  </NativeSelect>
                </div>
              </FormFieldGroup>
              <FormDerivedNote title="Адрес страницы">
                {/* An UNBROKEN slug on purpose: a hyphenated one wraps at its
                    hyphens anyway, so only a single long token shows what the
                    block does with a derived value at a phone width (#1674). */}
                academy.doctor.school/napravleniya/klinicheskayalaboratornayadiagnostika
                — адрес перестанет меняться после первой публикации.
              </FormDerivedNote>
            </FormSection>
            <FormSeparator />
            <FormSection
              legend="Публикация"
              description="Где направление показывается врачу."
            >
              <FormFieldGroup>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="direction-status">Статус</Label>
                  <NativeSelect id="direction-status" defaultValue="draft">
                    <option value="draft">Черновик</option>
                    <option value="published">Опубликовано</option>
                  </NativeSelect>
                </div>
              </FormFieldGroup>
            </FormSection>
            <FormActions secondary={<Button variant="outline">Отмена</Button>}>
              <Button type="submit">Сохранить</Button>
            </FormActions>
          </form>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={FORM_SECTION_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="locked"
            note="the server refuses to change this section — say so, don't hide it"
          >
            <div className="w-full max-w-2xl rounded-lg border border-border bg-muted p-8">
              <FormSection
                legend="Адрес страницы"
                description="Зафиксирован после первой публикации — старые ссылки не должны ломаться."
                locked
              >
                <FormFieldGroup>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="direction-slug">Адрес</Label>
                    <Input
                      id="direction-slug"
                      defaultValue="klinicheskaya-laboratornaya-diagnostika"
                      disabled
                    />
                  </div>
                </FormFieldGroup>
              </FormSection>
            </div>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

type ShowcaseCta = EventSignupCardProps["cta"];

const EVENT_PAGE_CTA: Record<ShowcaseCta["action"], ShowcaseCta> = {
  register: {
    action: "register",
    label: "Участвовать",
    href: "#register",
    reason: null,
    presenceCount: null,
  },
  registered: {
    action: "registered",
    label: "Вы записаны — напомним за час",
    href: null,
    reason: null,
    presenceCount: null,
  },
  "enter-room": {
    action: "enter-room",
    label: "Войти в эфир",
    href: "#room",
    reason: null,
    presenceCount: 3,
  },
  "switch-to-online": {
    action: "switch-to-online",
    label: "Смотреть онлайн",
    href: "#online",
    reason: "Очные места закончились — эфир открыт для всех.",
    presenceCount: null,
  },
  "sold-out": {
    action: "sold-out",
    label: "Мест не осталось",
    href: null,
    reason: "Все 40 очных мест заняты.",
    presenceCount: null,
  },
  unavailable: {
    action: "unavailable",
    label: "Участие закрыто",
    href: null,
    reason: "Событие завершилось — запись появится в архиве.",
    presenceCount: null,
  },
};

const EVENT_PAGE_CONDITIONS = [
  { label: "Формат", value: "Онлайн · комната эфира" },
  {
    label: "Длительность",
    value: <span className="tabular-nums">90 минут</span>,
  },
  { label: "НМО", value: <Badge variant="label">2 балла</Badge> },
];

/** An invented mark, a name, a logo that does not load and a long name (020 EARS-17). */
const EVENT_PAGE_PARTNERS = [
  {
    name: "Ортелла Биотех",
    logoUrl:
      "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 60 20%27%3E%3Ccircle cx=%2710%27 cy=%2710%27 r=%278%27 fill=%27%23114D9E%27/%3E%3Crect x=%2724%27 y=%276%27 width=%2732%27 height=%278%27 fill=%27%23114D9E%27/%3E%3C/svg%3E",
    href: "#partner",
  },
  { name: "Кардиолинк Системс", logoUrl: null, href: "#partner" },
  {
    name: "Клиника «Северный мост»",
    logoUrl: "data:image/png;base64,AA==",
    href: null,
  },
  {
    name: "Межобластная ассоциация специалистов по восстановительному лечению и медицинской реабилитации",
    logoUrl: null,
    href: null,
  },
];

const EVENT_PAGE_PROPS: PropRow[] = [
  {
    name: "hero / aside / children",
    type: "ReactNode",
    required: false,
    description:
      "EventPageShell slots — the poster band, the single right column (variant А), and the left reading flow. The shell owns the grid; hosts own the copy.",
  },
  {
    name: "cta",
    type: "ParticipationCta",
    required: true,
    description:
      "The server-resolved participation policy, rendered AS GIVEN. The card branches on no lifecycle, format, registration or seat state of its own (LD-2).",
  },
  {
    name: "pinned",
    type: "boolean",
    required: false,
    description:
      "Canvas «Развилка 1 · вариант А» — the sign-up card sticks at top-20 on the wide canvas and unpins below the layout breakpoint.",
  },
  {
    name: "proof",
    type: "ReactNode",
    required: false,
    description:
      "Social-proof slot — 020 EARS-3: the colleagues already registered and, separately, the adjacent specialties, rendered as its own box under the card; absent when the read carries no count.",
  },
  {
    name: "kind",
    type: '"online" | "offline" | "hybrid"',
    required: true,
    description:
      "EventFormatBlock — online: the room panel; offline: the remaining seats (no ticket, QR or venue lines); hybrid: the page-supplied «очно / онлайн» switcher over EventFormatSeatsPanel / EventFormatRoomPanel, with the EARS-9 statement when the seats are gone (020 EARS-8/EARS-9).",
  },
  {
    name: "partners",
    type: "EventPartner[]",
    required: true,
    description:
      "EventPartnersSection — a tile per partner: the logo, or the name without one or when it does not load; `href` makes the tile a link; an empty list renders nothing (020 EARS-17).",
  },
];

function EventPagePreview({
  cta,
  pinned = true,
}: {
  cta: ShowcaseCta;
  pinned?: boolean;
}) {
  return (
    <EventPageShell
      hero={
        <EventPageHero
          breadcrumb={
            <>
              <Link href="#doctor-school" tone="on-primary">
                Doctor.School
              </Link>
              <span aria-hidden="true">/</span>
              <Link href="#specialty" tone="on-primary">
                Травматология и ортопедия
              </Link>
              <span aria-hidden="true">/</span>
              <span>Вебинар «PRP при гонартрозе»</span>
            </>
          }
          kicker={
            <EventPageKicker
              school="Школа ортобиологии"
              schoolHref="#d-school"
              formatLabel="Вебинар · Онлайн"
            />
          }
          title="PRP при гонартрозе"
          dateLine="28 августа 2026, 19:00 (МСК) · 90 минут"
          chips={["Травматология и ортопедия", "Ортобиология", "НМО 2 балла"]}
          statusPlate={<Badge variant="success">Скоро · через 5 дней</Badge>}
        />
      }
      aside={
        <EventSignupCard
          timeLabel="19:00"
          dateLabel="28 августа 2026"
          weekdayLabel="пятница · МСК"
          conditions={EVENT_PAGE_CONDITIONS}
          cta={cta}
          note="Нужна регистрация — вернём вас на эту страницу."
          pinned={pinned}
        />
      }
    >
      <EventAboutSection
        heading="О чём событие"
        description="PRP-терапия при гонартрозе: показания, доказательная база и рабочие протоколы. Разбираем реальный клинический случай — от отбора пациента до оценки результата через 6 месяцев."
      />
      {/* 020 EARS-2 — the no-PDF shape: the honest sentence, never an empty
          labelled box. The download shape is the same block with a href. */}
      <EventProgrammeSection
        heading="Программа"
        downloadLabel="Скачать программу (PDF)"
        statement="Программу опубликуем ближе к дате события."
      />
      <EventSpeakerCard
        className="mt-18"
        name="Михаил Страхов"
        roleKicker="Травматолог-ортопед"
        affiliation="РНИМУ им. Пирогова"
        bio="Д.м.н., профессор кафедры травматологии и ортопедии, ведёт направление ортобиологии на платформе. Автор 40+ публикаций по регенеративным методикам."
        initials="МС"
        href="#expert"
        footerLabel="12 эфиров · страница эксперта →"
        footerHref="#expert"
      />
      <EventFormatBlock
        className="mt-18"
        kind="online"
        roomOpensLine="Комната эфира откроется за 10 минут до начала"
        duringLine="Во время эфира: вопрос лектору · опросы с живым графиком · отметки присутствия для НМО (90 минут и 2 отметки)"
      />
      <EventFormatBlock
        className="mt-18"
        kind="offline"
        heading="Места"
        seatsLine="Осталось 12 мест"
      />
      <EventPartnersSection
        className="mt-18"
        heading="Партнёры"
        mark="Партнёрский материал"
        partners={EVENT_PAGE_PARTNERS}
      />
    </EventPageShell>
  );
}

const LIVE_EVENT_STRIP_PROPS: PropRow[] = [
  {
    name: "liveLabel",
    type: "ReactNode",
    required: true,
    description:
      "Badge copy («Идёт сейчас»). Host-owned; the block hardcodes no RU string.",
  },
  {
    name: "title / titleHref",
    type: "ReactNode / string",
    required: true,
    description: "The running event and the link to its own page.",
  },
  {
    name: "meta",
    type: "ReactNode",
    required: true,
    description:
      "One server-composed line — presence count · school · end time. The host owns the separators, the plural form and the МСК suffix.",
  },
  {
    name: "actionLabel / actionHref",
    type: "ReactNode / string",
    required: true,
    description:
      "The server-resolved entry: the room for a registered doctor, the event page for everyone else. The block decides nothing.",
  },
];

function LiveEventStripSection() {
  return (
    <BlockSection
      title="LiveEventStrip"
      exportsLine="LiveEventStrip — the «Идёт сейчас» strip above the doctor events feed (019 EARS-6)"
    >
      <p className="text-sm text-muted-foreground">
        Presentation only. Liveness, the entry policy and the presence count are
        resolved by the server and arrive as finished strings and hrefs — the
        block never reads a start time, so it cannot disagree with the room
        about whether an эфир is running. There is no empty variant: when
        nothing is live the host renders nothing, because an empty red frame
        would announce an эфир that does not exist.
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="registered doctor"
            note="the action leads into the room"
          >
            <WideCanvas>
              <div className="w-full">
                <LiveEventStrip
                  liveLabel="Идёт сейчас"
                  title="Эфир «Вопросы по PRP»"
                  titleHref="#event"
                  meta="412 в комнате · Школа ортобиологии · до 20:30 МСК"
                  actionLabel="Войти в комнату эфира"
                  actionHref="#room"
                />
              </div>
            </WideCanvas>
          </StateCase>
          <StateCase
            label="guest / not registered"
            note="the same strip, but the action leads to the event page — never the room"
          >
            <WideCanvas>
              <div className="w-full">
                <LiveEventStrip
                  liveLabel="Идёт сейчас"
                  title="Эфир «Вопросы по PRP»"
                  titleHref="#event"
                  meta="412 в комнате · Школа ортобиологии · до 20:30 МСК"
                  actionLabel="Открыть страницу события"
                  actionHref="#event"
                />
              </div>
            </WideCanvas>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={LIVE_EVENT_STRIP_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

function EventPageSection() {
  return (
    <BlockSection
      title="Event page"
      exportsLine="EventPageShell · EventPageHero · EventPageKicker · EventSignupCard · EventAboutSection · EventProgrammeSection · EventSpeakerCard · EventFormatBlock · EventPartnersSection · EventPageStateFrame · EventPageSkeleton"
    >
      <SubRow label="Preview">
        <WideCanvas>
          <div className="w-full" data-testid="event-page-showcase">
            <EventPagePreview cta={EVENT_PAGE_CTA.register} />
          </div>
        </WideCanvas>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={EVENT_PAGE_PROPS} />
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6" data-testid="event-page-state-matrix">
          {(Object.keys(EVENT_PAGE_CTA) as ShowcaseCta["action"][]).map(
            (action) => (
              <StateCase
                key={action}
                label={`cta · ${action}`}
                note={
                  EVENT_PAGE_CTA[action].href === null
                    ? "no target by design — the card states the fact and renders NO control (EARS-4)"
                    : "the server resolved a target; the card renders the one control that leads to it"
                }
              >
                <div className="max-w-90">
                  <EventSignupCard
                    timeLabel="19:00"
                    dateLabel="28 августа 2026"
                    weekdayLabel="пятница · МСК"
                    conditions={EVENT_PAGE_CONDITIONS}
                    cta={EVENT_PAGE_CTA[action]}
                    note="Нужна регистрация — вернём вас на эту страницу."
                  />
                </div>
              </StateCase>
            ),
          )}
          <StateCase
            label="pinned · off"
            note="the card scrolls with the page; below the layout breakpoint the pin is off in both cases and the card reads FIRST"
          >
            <div className="max-w-90">
              <EventSignupCard
                timeLabel="19:00"
                dateLabel="28 августа 2026"
                weekdayLabel="пятница · МСК"
                conditions={EVENT_PAGE_CONDITIONS}
                cta={EVENT_PAGE_CTA.register}
                pinned={false}
                proof={<span>Уже записались 37 ортопедов</span>}
              />
            </div>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Page states (loading · error frame)">
        <WideCanvas>
          <div className="grid w-full gap-6" data-testid="event-page-states">
            <StateCase
              label="EventPageSkeleton"
              note="the page's reads are in flight: the canvas skeleton under the empty poster band, the label is screen-reader only"
            >
              <EventPageSkeleton label="Загружаем событие" />
            </StateCase>
            <StateCase
              label="EventPageStateFrame"
              note="the poster band and the -80px overlap the error card sits in; the card itself is the host page's"
            >
              <EventPageStateFrame>
                <div className="border-2 border-border bg-card px-7 py-10 text-center shadow-lg">
                  <p className="text-xl font-extrabold tracking-tight text-foreground">
                    Не получилось загрузить событие
                  </p>
                </div>
              </EventPageStateFrame>
            </StateCase>
          </div>
        </WideCanvas>
      </SubRow>
    </BlockSection>
  );
}

/* ------------------------------------------------------------------ */
/* AccountProfileCard (003 EARS-27/28, #1958)                          */
/* ------------------------------------------------------------------ */

/**
 * Neutral RU catalogue copy. NOT either host copy verbatim: the Academy strings
 * live in its `messages/ru.json` and the doctor host carries its own RU literals,
 * and this section exists to demonstrate the composition, not to become a third
 * source of product wording.
 */
const ACCOUNT_PROFILE_COPY: AccountProfileCardCopy = {
  title: "Личный кабинет",
  subtitle: "Ваши данные и настройки входа",
  sections: {
    profile: "Профиль",
    security: "Безопасность",
    session: "Сессия",
  },
  nameLabel: "Имя",
  nameEmpty: "Не указано",
  nameEdit: "Изменить",
  nameAdd: "Добавить",
  nameSave: "Сохранить",
  nameCancel: "Отмена",
  nameInputLabel: "Отображаемое имя",
  emailLabel: "Электронная почта",
  emailVerified: "Подтверждена",
  phoneLabel: "Телефон",
  phoneEmpty: "Не указан",
  phone: {
    add: "Добавить",
    confirm: "Подтвердить",
    change: "Изменить",
    verified: "Подтверждён",
    unconfirmedHelper: "Номер не подтверждён",
    suggestedHelper: "Номер из вашей заявки",
    confirmedNote: "Номер подтверждён",
    inputLabel: "Номер телефона",
    placeholder: "+7…",
    send: "Получить код",
    cancel: "Отмена",
    codeSentTo: "Код отправлен на",
    codeLabel: "Код из SMS",
    back: "← Другой номер",
    resend: "Отправить ещё раз",
    resendCountdown: (seconds) => `Отправить ещё раз через ${seconds} с`,
    wrongCode: "Код не подошёл",
    throttled: "Слишком много попыток",
    unavailable: "Сервис недоступен",
  },
  passwordLabel: "Пароль",
  passwordChange: "Изменить пароль",
  passwordHelper: "Мы отправим ссылку для смены пароля",
  eventsLabel: "События",
  eventsTitle: "Мои события",
  eventsHelper: "Регистрации и записи прошедших эфиров",
  signOut: "Выйти",
};

const FILLED_PROFILE: MyProfile = {
  email: "you@example.com",
  emailVerified: true,
  phone: "+7 999 000-00-00",
  phoneVerified: true,
  displayName: "Анна Петрова",
  suggestedPhone: null,
};

const SUGGESTED_PHONE_PROFILE: MyProfile = {
  email: "you@example.com",
  emailVerified: true,
  phone: null,
  phoneVerified: null,
  displayName: "Анна Петрова",
  suggestedPhone: "8 999 000-00-00",
};

const SPARSE_PROFILE: MyProfile = {
  email: "you@example.com",
  emailVerified: false,
  phone: null,
  phoneVerified: null,
  displayName: null,
  suggestedPhone: null,
};

const ACCOUNT_PROFILE_PROPS: PropRow[] = [
  {
    name: "profile",
    type: "MyProfile",
    required: true,
    description:
      "The 003 EARS-27 read model, CONTROLLED by the host: the block never mutates it, so the DOM can never show a name the write did not persist.",
  },
  {
    name: "copy",
    type: "AccountProfileCardCopy",
    required: true,
    description:
      "Every RU string the surface renders. The Academy passes next-intl messages, the doctor storefront RU literals.",
  },
  {
    name: "initials",
    type: "string | null",
    required: false,
    description:
      "Avatar initials, derived by the host (each app owns its derivation); null renders the empty avatar.",
  },
  {
    name: "passwordHref",
    type: "string | null",
    required: false,
    description:
      "Target of the change-password row. null HIDES the row — the honest-empty contract, never a link to a route the host does not have.",
  },
  {
    name: "eventsHref",
    type: "string | null",
    required: false,
    description:
      "Target of the «Мои события» row. null HIDES the whole session-events row on hosts that do not project that surface yet.",
  },
  {
    name: "renderLink",
    type: "(props: { href, children }) => ReactNode",
    required: false,
    description:
      "Host router seam — the Academy and the doctor storefront both pass their framework Link; the default renders a plain anchor. The row classes arrive on the returned element through the DsLink asChild Slot clone, so the host renderer takes no className.",
  },
  {
    name: "onSaveDisplayName",
    type: "(displayName: string) => Promise<void>",
    required: true,
    description:
      "The host's PUT /v1/me/display-name write. Resolving leaves edit mode; rejecting keeps it open with the mapped error.",
  },
  {
    name: "resolveSaveError",
    type: "(error: unknown) => string",
    required: true,
    description:
      "Host error mapping — the block renders the returned string in its FormError, and owns no message vocabulary of its own.",
  },
  {
    name: "onSignOut",
    type: "() => void | Promise<void>",
    required: true,
    description:
      "The EARS-10 logout transport AND where it routes: both storefronts route to the shared SIGN_OUT_DESTINATION (`/`) from @ds/auth-flow (#2488).",
  },
  {
    name: "phoneActions",
    type: "AccountPhoneActions",
    required: true,
    description:
      "003 EARS-47/48: the phone doors (requestCode / confirm) and the classification of their failures (invalid / throttled / unavailable). Both storefronts pass accountPhoneActions(authClient) from @ds/auth-flow/client.",
  },
];

/* The showcase is a VIEWER: nothing transports here, so the write resolves
   inertly and the error mapper is never reached. */
const inertSaveDisplayName = async () => {};
const inertResolveSaveError = () => "Не удалось сохранить имя";

/* Catalogue transport for the phone row, so every step can be driven here:
   any number gets a code; 123456 confirms it, any other code is the generic
   wrong-code outcome. */
let demoPhone = "";
const DEMO_PHONE_ACTIONS: AccountPhoneActions = {
  requestCode: async (phone) => {
    demoPhone = phone;
    return "code_sent";
  },
  confirm: async (code) => {
    if (code !== "123456") throw new Error("invalid");
    return demoPhone;
  },
  classifyError: () => "invalid",
};

/** A live `AccountProfileCard` with inert host wiring. */
function NeutralAccountProfileCard({
  profile,
  initials,
  passwordHref = "/reset",
  eventsHref = "/account/events",
}: {
  profile: MyProfile;
  initials?: string | null;
  passwordHref?: string | null;
  eventsHref?: string | null;
}) {
  return (
    <AccountProfileCard
      profile={profile}
      copy={ACCOUNT_PROFILE_COPY}
      initials={initials}
      passwordHref={passwordHref}
      eventsHref={eventsHref}
      onSaveDisplayName={inertSaveDisplayName}
      resolveSaveError={inertResolveSaveError}
      onSignOut={() => {}}
      phoneActions={DEMO_PHONE_ACTIONS}
    />
  );
}

function AccountProfileCardSection() {
  return (
    <BlockSection
      title="AccountProfileCard"
      exportsLine="AccountProfileCard, AccountProfileCardCopy, AccountProfileCardProps — the ONE account-profile composition both storefronts mount (003 EARS-27/28)"
    >
      <SubRow label="Preview">
        <WideCanvas>
          <NeutralAccountProfileCard profile={FILLED_PROFILE} initials="АП" />
        </WideCanvas>
      </SubRow>

      <SubRow label="Slots / props">
        <PropsTable rows={ACCOUNT_PROFILE_PROPS} />
      </SubRow>

      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase
            label="empty identity"
            note="displayName / phone null — the explicit empty states, and an unverified email drops the badge"
          >
            <WideCanvas>
              <NeutralAccountProfileCard profile={SPARSE_PROFILE} />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="phone from an application"
            note="suggestedPhone — the number prefilled from the latest congress registration, offered for confirmation (003 EARS-50); 123456 confirms it here"
          >
            <WideCanvas>
              <NeutralAccountProfileCard
                profile={SUGGESTED_PHONE_PROFILE}
                initials="АП"
              />
            </WideCanvas>
          </StateCase>
          <StateCase
            label="rows hidden"
            note="passwordHref / eventsHref null — a host that does not project those surfaces renders no dead link"
          >
            <WideCanvas>
              <NeutralAccountProfileCard
                profile={FILLED_PROFILE}
                initials="АП"
                passwordHref={null}
                eventsHref={null}
              />
            </WideCanvas>
          </StateCase>
        </div>
      </SubRow>
    </BlockSection>
  );
}

export interface BlocksViewProps {
  /**
   * The REAL published legal document and its neighbours, loaded server-side in
   * `page.tsx` through `@ds/legal-content` (the loader is Node-only). The
   * showcase renders the block against actual content — a lorem body would hide
   * exactly the defects this section exists to surface: heading depth, a wide
   * table, a nine-entry table of contents.
   */
  legalDocument: LegalDocumentContent;
  legalOthers: LegalDocumentNeighbour[];
}

const LEGAL_DOCUMENT_PROPS: PropRow[] = [
  {
    name: "document",
    type: "{ title; edition; body }",
    required: false,
    description:
      "The document itself — title, ISO edition, Markdown body. Absent in every state but normal.",
  },
  {
    name: "state",
    type: '"normal" | "loading" | "error" | "not-found"',
    required: false,
    description:
      "Host-resolved data state. All four render inside the same shell — never a bare host 404/500.",
  },
  {
    name: "backHref",
    type: "string",
    required: true,
    description: "The documents list — the way back from every state.",
  },
  {
    name: "others",
    type: "LegalDocumentNeighbour[]",
    required: false,
    description:
      "«Другие документы» rows; each carries its own updated flag. Empty → no section.",
  },
  {
    name: "updated",
    type: "boolean",
    required: false,
    description:
      "EARS-11 flag for this document's own header chip. Host-fed — the block does no date arithmetic.",
  },
  {
    name: "onRetry",
    type: "() => void",
    required: false,
    description:
      "error state only. Omitted → the alert renders without a retry.",
  },
];

const LEGAL_DOCUMENT_STATES: { value: LegalDocumentState; label: string }[] = [
  { value: "normal", label: "обычно" },
  { value: "loading", label: "загрузка" },
  { value: "error", label: "ошибка" },
  { value: "not-found", label: "не найден" },
];

function LegalDocumentSection({ legalDocument, legalOthers }: BlocksViewProps) {
  const [state, setState] = useState<LegalDocumentState>("normal");

  return (
    <BlockSection
      title="Документ"
      exportsLine="LegalDocument — props: document · state (обычно | загрузка | ошибка | не найден) · backHref · others · updated · onRetry"
    >
      <p className="text-sm text-muted-foreground">
        The ONE legal-document reading surface both storefronts mount (028
        EARS-7). Rendered here against the REAL published «Политика персональных
        данных и согласия» from <code>@ds/legal-content</code>, not a fixture.
        Все четыре состояния живут внутри одной оболочки: заголовок, шапка и
        путь назад переживают и загрузку, и ошибку, и отсутствующий документ —
        читатель никогда не попадает на голую 404 хоста.
      </p>
      <SubRow label="Состояние">
        <div className="flex flex-wrap gap-2">
          {LEGAL_DOCUMENT_STATES.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={state === option.value}
              onClick={() => setState(option.value)}
              className={
                state === option.value
                  ? "border border-border bg-foreground px-4 py-2 text-sm font-bold text-background"
                  : "border border-border bg-card px-4 py-2 text-sm font-bold text-card-foreground"
              }
            >
              {option.label}
            </button>
          ))}
        </div>
      </SubRow>
      <SubRow label="Live render">
        <WideCanvas>
          <LegalDocument
            document={legalDocument}
            state={state}
            backHref="/documents"
            others={legalOthers}
            updated
            onRetry={() => setState("normal")}
          />
        </WideCanvas>
      </SubRow>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          {LEGAL_DOCUMENT_STATES.map((option) => (
            <StateCase
              key={option.value}
              label={`state="${option.value}"`}
              note={`канва document.dc.html — «${option.label}»`}
            >
              <WideCanvas>
                <LegalDocument
                  document={legalDocument}
                  state={option.value}
                  backHref="/documents"
                  others={legalOthers}
                />
              </WideCanvas>
            </StateCase>
          ))}
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={LEGAL_DOCUMENT_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const text = (value: string, marks?: MaterialBodyMark[]): MaterialBodyText =>
  marks ? { type: "text", text: value, marks } : { type: "text", text: value };
const para = (...content: MaterialBodyText[]) => ({
  type: "paragraph" as const,
  content,
});
const item = (value: string) => ({
  type: "listItem" as const,
  content: [para(text(value))],
});

/**
 * A long material body carrying every allowlisted node and mark once — the
 * canvas `academy-material.dc.html` «длинный» sample (048 EARS-2): h2, h3,
 * paragraphs with bold / italic / a hard break, an Academy link (same tab), an
 * external link (new tab), a mailto link, both lists and a block quote.
 */
const MATERIAL_BODY_SAMPLE: MaterialBody = {
  type: "doc",
  content: [
    para(
      text(
        "Рекомендации по ведению пациентов с артериальной гипертензией обновляются регулярно, и ",
      ),
      text("каждое обновление", [{ type: "bold" }]),
      text(" меняет повседневную практику. Ниже — "),
      text("главное", [{ type: "italic" }]),
      text(" из последней редакции."),
    ),
    {
      type: "heading",
      attrs: { level: 2 },
      content: [text("Что изменилось в целевых значениях")],
    },
    {
      type: "paragraph",
      content: [
        text("Целевой уровень снижен для большинства групп."),
        { type: "hardBreak" },
        text("Подробнее — в "),
        text("записи вебинара", [
          {
            type: "link",
            attrs: { href: "https://academy.doctor.school/events" },
          },
        ]),
        text(" и в "),
        text("тексте рекомендаций", [
          { type: "link", attrs: { href: "https://example.org/guidelines" } },
        ]),
        text("."),
      ],
    },
    {
      type: "bulletList",
      content: [
        item("Измерение дома — дважды в день."),
        item("Контроль через месяц после смены терапии."),
      ],
    },
    {
      type: "heading",
      attrs: { level: 3 },
      content: [text("Порядок пересмотра терапии")],
    },
    {
      type: "orderedList",
      attrs: { start: 1 },
      content: [item("Оценить приверженность."), item("Усилить комбинацию.")],
    },
    {
      type: "blockquote",
      content: [
        para(
          text("Лучшее лечение — то, которое пациент действительно принимает."),
        ),
      ],
    },
    para(
      text("Вопросы — на "),
      text("почту редакции", [
        { type: "link", attrs: { href: "mailto:info@doctor.school" } },
      ]),
      text("."),
    ),
  ],
};

const RICH_TEXT_CONTENT_PROPS: PropRow[] = [
  {
    name: "body",
    type: "MaterialBody",
    required: true,
    description:
      "The allowlisted ProseMirror document of @ds/schemas material-body.ts. Anything outside the set is dropped, never rendered as markup.",
  },
];

function RichTextContentSection() {
  return (
    <BlockSection
      title="Текст материала"
      exportsLine="RichTextContent — props: body (MaterialBody)"
    >
      <p className="text-sm text-muted-foreground">
        The ONE renderer of a material body (048 EARS-2 / EARS-12), canvas
        academy-material.dc.html «текст». It walks only the body allowlist into
        React elements: a link to academy.doctor.school opens in the same tab,
        any other host in a new tab with noopener noreferrer.
      </p>
      <SubRow label="Live render — every allowlisted node">
        <WideCanvas>
          <div className="mx-auto max-w-2xl">
            <RichTextContent body={MATERIAL_BODY_SAMPLE} />
          </div>
        </WideCanvas>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={RICH_TEXT_CONTENT_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

// 048 (#3516) — feed card + Academy home rail specimens, in-memory data only.
const FEED_SAMPLE_NOW = new Date("2026-11-11T09:00:00Z");
/** An inline 16:9 cover so the specimen needs no hosted asset. */
const FEED_SAMPLE_COVER =
  "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 16 9%27%3E%3Crect width=%2716%27 height=%279%27 fill=%27%23D3E8FD%27/%3E%3Ccircle cx=%2711%27 cy=%274%27 r=%272.5%27 fill=%27%232D84F2%27/%3E%3C/svg%3E";

function feedSample(i: number, over: Partial<FeedCardData> = {}): FeedCardData {
  const column = i % 3 === 1;
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    kind: column ? "column" : "news",
    title: column
      ? "Ортобиология в России: чего не хватает практике"
      : "Открыт набор центров в исследование эффективности PRP",
    publishedAt: new Date(Date.UTC(2026, 9, 30 - i, 9)).toISOString(),
    image: i % 2 === 0 ? { url: FEED_SAMPLE_COVER } : null,
    source: {
      platform: "academy",
      name: column ? "Страхов М. А." : "Академия",
    },
    partner: i % 5 === 3 ? { name: "Партнёр А" } : null,
    href: "#",
    ...over,
  } as FeedCardData;
}

function feedPage(
  from: number,
  n: number,
  nextCursor: string | null,
): PublicFeedPage {
  return {
    data: Array.from({ length: n }, (_, k) => feedSample(from + k)),
    nextCursor,
  };
}

/** In-memory `loadPage`: 12 first, then pages up to 28 cards in all. */
async function feedLoadPage({
  cursor,
  limit,
}: {
  cursor: string | null;
  limit: number;
}): Promise<PublicFeedPage> {
  await new Promise((r) => setTimeout(r, 600));
  const from = cursor ? Number(cursor) : 0;
  const n = Math.min(limit, 28 - from);
  return feedPage(from, n, from + n < 28 ? String(from + n) : null);
}

const feedNeverLoads = () => new Promise<PublicFeedPage>(() => {});
const feedFails = async (): Promise<PublicFeedPage> => {
  await new Promise((r) => setTimeout(r, 300));
  throw new Error("showcase: feed read failed");
};

const FEED_ACADEMY_LOGO = (
  <span className="text-2xs font-extrabold text-tint-foreground">DS</span>
);

const ACTION_PLATE_PROPS: PropRow[] = [
  {
    name: "title / text",
    type: "string / string",
    required: true,
    description: "What else there is, in a heading and one line.",
  },
  {
    name: "children",
    type: "ReactNode",
    required: true,
    description:
      "One or more buttons; on a narrow plate they go under the text.",
  },
  {
    name: "density",
    type: '"regular" | "compact"',
    required: false,
    description:
      "The measure of the plate; `compact` is that of the partner canvases.",
  },
];

/** 030 / 031 EARS-9, EARS-14 (#4828) — the plate that closes a page. */
function ActionPlateSection() {
  return (
    <BlockSection
      title="Закрывающий блок страницы"
      exportsLine="ActionPlate — props: title · text · density · children; any div attribute"
    >
      <p className="text-sm text-muted-foreground">
        The one plate that closes an Academy catalogue and the expert page
        (academy-projects, academy-experts and academy-expert canvases), and the
        partner page in its `compact` measure (academy-partner canvas).
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          <StateCase label="one button">
            <ActionPlate
              title="Здесь может быть ваше имя"
              text="Поделитесь опытом — в эфире, советом, идеей или своим проектом. Мы расскажем о вас здесь."
            >
              <Button>Присоединиться</Button>
            </ActionPlate>
          </StateCase>
          <StateCase label="two buttons">
            <ActionPlate
              title="Участвуйте в проектах"
              text="Предложите свой проект или поддержите идущий."
            >
              <Button>Подать заявку</Button>
              <Button variant="outline">Инвесторам</Button>
            </ActionPlate>
          </StateCase>
          <StateCase
            label="density compact"
            note="the partner canvases: a wider line of text, more room between the buttons, a narrower plate on a phone"
          >
            <ActionPlate
              density="compact"
              title="Здесь может быть ваша организация"
              text="Расскажем, как устроено участие в проектах Академии и с чего начать."
            >
              <Button>Стать инвестором</Button>
            </ActionPlate>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={ACTION_PLATE_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const EXPERT_CARD_PROPS: PropRow[] = [
  {
    name: "href",
    type: "string",
    required: false,
    description:
      "The expert's page. With it the whole card is one link named by the person and the participation line is underlined; without it the card is plain.",
  },
  {
    name: "linkComponent",
    type: "ElementType",
    required: false,
    description:
      "The link element of the host's router, so «назад» returns to the same place in a list; a plain <a> without it.",
  },
  {
    name: "name",
    type: "string",
    required: true,
    description: "The full display name.",
  },
  {
    name: "role",
    type: "string | null",
    required: false,
    description:
      "professional_role as a plain sentence line — never an uppercase specialty eyebrow; shown only when non-empty.",
  },
  {
    name: "credentials",
    type: "string | null",
    required: false,
    description: "Shown only when non-empty and different from the role.",
  },
  {
    name: "affiliation",
    type: "string | null",
    required: false,
    description: "The status line (canvas org); shown only when non-empty.",
  },
  {
    name: "photoUrl",
    type: "string | null",
    required: false,
    description:
      "A signed photo at 3:4; without it the initials fill the tinted frame.",
  },
  {
    name: "initials",
    type: "string",
    required: true,
    description: "The 012 initials shown when there is no photo.",
  },
  {
    name: "project",
    type: "string | null",
    required: false,
    description:
      "The first public project's title → «Проект «<title>»»; a title that starts with «Подкаст» or has its own «…» as it is; left out when null.",
  },
];

/** 029 EARS-14 (#4513) — the shared expert card (unit-expert-card.dc.html). */
function ExpertCardSection() {
  const cases: Array<[string, ExpertCardProps]> = [
    [
      "all fields · initials",
      {
        name: "Анна Соколова",
        role: "Главный врач баскетбольного клуба, травматолог-ортопед",
        credentials: "к.м.н.",
        affiliation: "Независимый эксперт",
        photoUrl: null,
        initials: "АС",
        project: "Кто стоит за брендом",
      },
    ],
    [
      "no credentials / affiliation / project",
      {
        name: "Игорь Петров",
        role: "Делится опытом ведения сложных пациентов",
        credentials: "",
        affiliation: "",
        photoUrl: null,
        initials: "ИП",
        project: null,
      },
    ],
    [
      "no role · long words · project with its own name",
      {
        name: "Константин Рождественский-Преображенский",
        credentials: "Врач-оториноларинголог, рентгеноэндоваскулярный хирург",
        affiliation: "Многопрофильный научно-исследовательский центр",
        photoUrl: null,
        initials: "КР",
        project: "Подкаст «Кто стоит за брендом»",
      },
    ],
    [
      "linked to the expert's page",
      {
        href: "#expert",
        name: "Мария Лебедева",
        role: "Врач сборной по лёгкой атлетике",
        credentials: "д.м.н.",
        affiliation: "Независимый эксперт",
        photoUrl: null,
        initials: "МЛ",
        project: "Школа спортивной медицины",
      },
    ],
    [
      "linked · photo · no project",
      {
        href: "#expert",
        name: "Олег Синицын",
        role: "Реабилитолог",
        photoUrl: EXPERT_SAMPLE_PHOTO,
        initials: "ОС",
        project: null,
      },
    ],
  ];
  return (
    <BlockSection
      title="Карточка эксперта"
      exportsLine="ExpertCard — props: href · linkComponent · name · role · credentials · affiliation · photoUrl · initials · project; ExpertCardSkeleton"
    >
      <p className="text-sm text-muted-foreground">
        The ONE shared expert card (029 EARS-14), canvas
        unit-expert-card.dc.html: a person, never a profession, and no figure.
        With an address the whole card is one link to the expert&apos;s page
        (031 EARS-15).
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {cases.map(([label, props]) => (
            <StateCase key={label} label={label}>
              <div className="w-64 max-w-full">
                <ExpertCard {...props} />
              </div>
            </StateCase>
          ))}
          <StateCase label="skeleton">
            <div className="w-64 max-w-full">
              <ExpertCardSkeleton />
            </div>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={EXPERT_CARD_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const EXPERT_PAGE_PROPS: PropRow[] = [
  {
    name: "ExpertHero · expert",
    type: "PublicExpert (name · professionalRole · credentials · affiliation · bio · photoUrl · initials)",
    required: true,
    description:
      "The person of the public read. An empty field leaves no line; credentials equal to the role are shown once; the biography is split into paragraphs at line breaks.",
  },
  {
    name: "ExpertHero · catalogHref",
    type: "string",
    required: false,
    description:
      "The experts catalogue: draws the breadcrumb «Эксперты / name» above the person.",
  },
  {
    name: "ExpertSection · heading / headingId / children",
    type: "string / string / ReactNode",
    required: true,
    description:
      "The frame of one section, labelled by its heading. The host mounts it only with content or with the failure of its read.",
  },
  {
    name: "ExpertSection · kicker",
    type: "string",
    required: false,
    description:
      "The line above the heading; without it the heading stands alone, as on the partner page.",
  },
  {
    name: "ExpertSectionSkeleton · label",
    type: "string",
    required: true,
    description: "Read out while the section is loading, never drawn.",
  },
  {
    name: "ExpertProjects · projects",
    type: "PublicExpertProjectItem[] (slug · title · role · outputs)",
    required: true,
    description:
      "One linked row per project: the role is «Куратор» or «Участник», the outputs line is left out when empty.",
  },
  {
    name: "ExpertProjects · projectPage",
    type: "string",
    required: true,
    description:
      "The base of the project pages: a path, or an address on the other site.",
  },
];

const EXPERT_SAMPLE: ExpertHeroProps["expert"] = {
  name: "Соколова Анна Викторовна",
  professionalRole: "Главный врач баскетбольного клуба",
  credentials: "Травматолог-ортопед, к.м.н.",
  affiliation: "Независимый эксперт",
  bio: "Пятнадцать лет работает с профессиональными спортсменами.\nВедёт разборы клинических случаев и отвечает на вопросы коллег.",
  photoUrl: null,
  initials: "СА",
};

const EXPERT_SAMPLE_PHOTO =
  "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 10 10%27%3E%3Crect width=%2710%27 height=%2710%27 fill=%27%23D3E8FD%27/%3E%3Ccircle cx=%275%27 cy=%274%27 r=%272%27 fill=%27%232D84F2%27/%3E%3Cpath d=%27M1 10a4 4 0 0 1 8 0z%27 fill=%27%232D84F2%27/%3E%3C/svg%3E";

const EXPERT_PROJECTS_SAMPLE: ExpertProjectsProps["projects"] = [
  {
    slug: "sports-medicine-school",
    title: "Школа спортивной медицины",
    role: "curator",
    outputs: ["Курс", "Эфиры"],
  },
  {
    slug: "case-review",
    title: "Клинический разбор",
    role: "member",
    outputs: [],
  },
];

/** 031 EARS-2 / EARS-4 / EARS-7 / EARS-8 (#4827) — the expert page (academy-expert.dc.html). */
function ExpertPageSection() {
  const heroes: Array<[string, ExpertHeroProps["expert"]]> = [
    ["all fields · initials", EXPERT_SAMPLE],
    ["photo", { ...EXPERT_SAMPLE, photoUrl: EXPERT_SAMPLE_PHOTO }],
    [
      "role equal to credentials — shown once",
      {
        ...EXPERT_SAMPLE,
        professionalRole: "Травматолог-ортопед",
        credentials: "Травматолог-ортопед",
        bio: "",
      },
    ],
    [
      "only the name",
      {
        ...EXPERT_SAMPLE,
        name: "Петров Игорь Олегович",
        initials: "ПИ",
        professionalRole: "",
        credentials: "",
        affiliation: "",
        bio: "",
      },
    ],
  ];
  return (
    <BlockSection
      title="Страница эксперта"
      exportsLine="ExpertHero · ExpertSection · ExpertSectionSkeleton · ExpertProjects; expertProjectsHeading"
    >
      <p className="text-sm text-muted-foreground">
        The blocks of the expert page (031), canvas academy-expert.dc.html. The
        broadcasts section mounts the shared event card, and a failed section
        the plate of the list module, inside the same ExpertSection frame.
      </p>
      <SubRow label="ExpertHero">
        <div className="grid gap-6">
          {heroes.map(([label, expert]) => (
            <StateCase key={label} label={label}>
              <ExpertHero expert={expert} />
            </StateCase>
          ))}
          <StateCase label="breadcrumb to the catalogue">
            <ExpertHero expert={EXPERT_SAMPLE} catalogHref="#experts" />
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="ExpertSection + ExpertProjects">
        <div className="grid gap-6">
          <StateCase
            label="several projects"
            note="with and without the outputs line; the role differs by project"
          >
            <div className="px-4">
              <ExpertSection
                kicker="Проекты"
                heading={expertProjectsHeading(EXPERT_PROJECTS_SAMPLE.length)}
                headingId="showcase-expert-projects"
              >
                <ExpertProjects
                  projects={EXPERT_PROJECTS_SAMPLE}
                  projectPage="/projects"
                />
              </ExpertSection>
            </div>
          </StateCase>
          <StateCase label="one project">
            <div className="px-4">
              <ExpertSection
                kicker="Проекты"
                heading={expertProjectsHeading(1)}
                headingId="showcase-expert-project"
              >
                <ExpertProjects
                  projects={EXPERT_PROJECTS_SAMPLE.slice(0, 1)}
                  projectPage="/projects"
                />
              </ExpertSection>
            </div>
          </StateCase>
          <StateCase label="without the line above the heading">
            <div className="px-4">
              <ExpertSection
                heading="Проекты"
                headingId="showcase-section-no-kicker"
              >
                <ExpertProjects
                  projects={EXPERT_PROJECTS_SAMPLE.slice(0, 1)}
                  projectPage="/projects"
                />
              </ExpertSection>
            </div>
          </StateCase>
          <StateCase label="ExpertSectionSkeleton">
            <ExpertSectionSkeleton label="Загружаем проекты" />
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={EXPERT_PAGE_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const ORGANISATION_PAGE_PROPS: PropRow[] = [
  {
    name: "OrganisationHero · organisation",
    type: "PublicOrganisation (title · logoUrl · roles · description)",
    required: true,
    description:
      "The organisation of the public read. No role or no description leaves no line; the description is split into paragraphs at line breaks.",
  },
  {
    name: "OrganisationHero · catalogHref",
    type: "string",
    required: false,
    description:
      "The partners catalogue: draws the breadcrumb «Партнёры / name» above the organisation.",
  },
  {
    name: "OrganisationMark · title / logoUrl",
    type: "string / string | null",
    required: true,
    description:
      "The logo on its white plate, or two letters of the name without one or when it does not load; silent for a screen reader, because the name stands beside it.",
  },
  {
    name: "OrganisationMark · className",
    type: "string",
    required: false,
    description: "The size of the plate and its border.",
  },
  {
    name: "OrganisationMark · logoClassName / lettersClassName",
    type: "string / string",
    required: false,
    description: "Classes of the drawn state only: the logo or the letters.",
  },
  {
    name: "OrganisationCard · href / linkComponent",
    type: "string / ElementType",
    required: true,
    description:
      "The organisation's page: the whole card is one link named by the organisation. linkComponent is the router's link; a plain <a> without it.",
  },
  {
    name: "OrganisationCard · title / logoUrl / roles / description",
    type: "PublicOrganisationListItem",
    required: true,
    description:
      "As in the header; the description takes three lines at most and an empty one leaves no line.",
  },
  {
    name: "OrganisationCard · projectCount / eventCount",
    type: "number / number",
    required: true,
    description:
      "The counts line «3 проекта · 1 мероприятие»; a zero is not written. eventCount is passed for a signed-in visitor only.",
  },
];

const ORGANISATION_SAMPLE: OrganisationHeroProps["organisation"] = {
  title: "Ортелла Биотех",
  logoUrl: null,
  roles: ["Инвестор", "Клиническая площадка"],
  description:
    "Разрабатывает и производит препараты для лечения суставов.\nПоддерживает образовательные проекты для врачей.",
};

const ORGANISATION_SAMPLE_LOGO =
  "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 60 20%27%3E%3Ccircle cx=%2710%27 cy=%2710%27 r=%278%27 fill=%27%232D84F2%27/%3E%3Crect x=%2724%27 y=%277%27 width=%2734%27 height=%276%27 fill=%27%232D84F2%27/%3E%3C/svg%3E";

const ORGANISATION_CARDS: Array<[string, Omit<OrganisationCardProps, "href">]> =
  [
    [
      "all fields · signed in",
      {
        ...ORGANISATION_SAMPLE,
        logoUrl: ORGANISATION_SAMPLE_LOGO,
        projectCount: 3,
        eventCount: 1,
      },
    ],
    [
      "no logo · guest",
      { ...ORGANISATION_SAMPLE, roles: ["Инвестор"], projectCount: 1 },
    ],
    [
      "only the name and a role, nothing to count",
      {
        title:
          "Межрегиональная ассоциация организаций дополнительного профессионального медицинского образования",
        logoUrl: null,
        roles: ["Образовательный лицензиат"],
        description: null,
        projectCount: 0,
      },
    ],
  ];

/**
 * 032 EARS-16, EARS-21 (#5006, #5007) — the header of the partner page
 * (academy-partner.dc.html) and the card of the catalogue
 * (academy-partners.dc.html).
 */
function OrganisationPageSection() {
  const heroes: Array<[string, OrganisationHeroProps["organisation"]]> = [
    [
      "all fields · logo",
      { ...ORGANISATION_SAMPLE, logoUrl: ORGANISATION_SAMPLE_LOGO },
    ],
    ["no logo — two letters of the name", ORGANISATION_SAMPLE],
    [
      "only the name and a role",
      {
        title: "Ревмацентр",
        logoUrl: null,
        roles: ["Инвестор"],
        description: null,
      },
    ],
    [
      "a long name",
      {
        ...ORGANISATION_SAMPLE,
        title:
          "Федеральное государственное бюджетное учреждение «Национальный медицинский исследовательский центр травматологии и ортопедии»",
        description: null,
      },
    ],
  ];
  return (
    <BlockSection
      title="Страница партнёра"
      exportsLine="OrganisationHero · OrganisationMark · OrganisationCard · OrganisationCardSkeleton; organisationMonogram · organisationCounts"
    >
      <p className="text-sm text-muted-foreground">
        The header of the Academy partner page (032), canvas
        academy-partner.dc.html. The sections under it stand in ExpertSection
        without the line above the heading, and the page closes with the compact
        ActionPlate.
      </p>
      <SubRow label="OrganisationHero">
        <div className="grid gap-6">
          {heroes.map(([label, organisation]) => (
            <StateCase key={label} label={label}>
              <OrganisationHero
                organisation={organisation}
                catalogHref="#partners"
              />
            </StateCase>
          ))}
        </div>
      </SubRow>
      <SubRow label="OrganisationMark">
        <div className="flex flex-wrap gap-6">
          <OrganisationMark
            title={ORGANISATION_SAMPLE.title}
            logoUrl={ORGANISATION_SAMPLE_LOGO}
            className="h-28 w-50"
          />
          <OrganisationMark
            title={ORGANISATION_SAMPLE.title}
            logoUrl={null}
            className="h-28 w-50"
          />
          <OrganisationMark
            title={ORGANISATION_SAMPLE.title}
            logoUrl="data:image/png;base64,"
            className="h-28 w-50"
          />
        </div>
      </SubRow>
      <SubRow label="OrganisationCard">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {ORGANISATION_CARDS.map(([label, card]) => (
            <StateCase key={label} label={label}>
              <OrganisationCard {...card} href="#organisation-card" />
            </StateCase>
          ))}
          <StateCase label="OrganisationCardSkeleton">
            <OrganisationCardSkeleton />
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={ORGANISATION_PAGE_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const FEED_CARD_PROPS: PropRow[] = [
  {
    name: "card",
    type: "FeedCard (@ds/schemas)",
    required: true,
    description:
      "One feed card; the variant follows card.kind (news | column | post | video) and, for a post, card.source.platform (telegram | vk); the partner mark follows card.partner. A doctor content card (kind content, FeedContentCardData) takes state null | started (+ progress {value, label}) | done | gate | soon, an optional caller counter (hidden on soon) and featured (the canvas large size from the layout breakpoint: 200px metric column, 24px title).",
  },
  {
    name: "now",
    type: "Date",
    required: false,
    description: "«Now» for the year rule of the Moscow-time date.",
  },
  {
    name: "logo",
    type: "ReactNode",
    required: false,
    description: "The Academy logo mark of a news card (host-supplied asset).",
  },
];

function feedPostSample(over: Partial<FeedPostCard> = {}): FeedPostCard {
  return {
    id: "1b7e4d2a-5f60-4c1d-8a3e-2c9f0d6b7e11",
    kind: "post",
    text: "Сегодня в 19:00 МСК — эфир о показаниях к PRP",
    publishedAt: "2026-11-10T10:00:00Z",
    image: { url: FEED_SAMPLE_COVER },
    duration: null,
    source: { platform: "telegram", name: "BBM Academy · Telegram" },
    partner: null,
    href: "https://t.me/bbmacademy/1201",
    external: true,
    ...over,
  };
}

/** A preview that never loads, so the specimen shows the EARS-49 fallback. */
const FEED_SAMPLE_BROKEN = "data:image/png;base64,AA==";

function feedVkPostSample(over: Partial<FeedPostCard> = {}): FeedPostCard {
  return feedPostSample({
    text: "Записали первый выпуск второго сезона подкаста «Кто стоит за брендом». Спасибо гостям и команде производства — премьера в ноябре, а пока делимся кадрами со съёмочной площадки.",
    source: { platform: "vk", name: "BBM Academy · VK" },
    href: "https://vk.com/wall-123456_789",
    ...over,
  });
}

function feedVideoSample(over: Partial<FeedVideoCard> = {}): FeedVideoCard {
  return {
    id: "3a1c6d2f-8b5e-4d4c-9f30-7b8c9d0e1f2a",
    kind: "video",
    title: "Как устроен проект «Ортобиология» — за минуту",
    publishedAt: "2026-11-09T10:00:00Z",
    image: { url: FEED_SAMPLE_COVER },
    duration: 72,
    source: { platform: "vk", name: "BBM Academy · VK Видео" },
    partner: null,
    href: "https://vk.com/video-123456_456239017",
    external: true,
    ...over,
  };
}

/** 018 EARS-2 — one doctor content card (variant Б) for the state matrix. */
function feedContentSample(
  over: Partial<FeedContentCardData> = {},
): FeedContentCardData {
  return {
    kind: "content",
    href: "#lesson-prp-knee",
    kicker: "Урок",
    scope: "Школа ортобиологии",
    title: "PRP при гонартрозе: отбор пациентов и протокол",
    description: "Показания, противопоказания и схема из трёх инъекций.",
    metric: { value: "24", label: "минуты" },
    facts: ["Модуль 2", "Тест после урока"],
    state: null,
    counter: "Уже записались 37 ортопедов",
    partner: null,
    cta: "Открыть урок →",
    ...over,
  };
}

/**
 * The 018 EARS-2 state set — hover and focus are driven on the normal card.
 * Every case carries the canvas counter; the «скоро» case shows it hidden.
 */
const FEED_CONTENT_CASES: Array<[string, FeedContentCardData]> = [
  ["content · normal (hover · focus)", feedContentSample()],
  [
    "content · started with progress",
    feedContentSample({
      state: "started",
      progress: { value: 40, label: "Вы прошли 40%" },
      cta: "Продолжить →",
    }),
  ],
  [
    "content · completed",
    feedContentSample({ state: "done", cta: "Открыть снова →" }),
  ],
  [
    "content · gate",
    feedContentSample({
      state: "gate",
      href: "#register?return=lesson-prp-knee",
    }),
  ],
  [
    "content · скоро",
    feedContentSample({
      state: "soon",
      title: "Обогащённая тромбоцитами фибрин-матрица",
      description: null,
      facts: [],
    }),
  ],
  ["content · partner", feedContentSample({ partner: { name: "Партнёр А" } })],
  [
    "content · featured",
    feedContentSample({
      featured: true,
      kicker: "Школа",
      scope: null,
      title: "Школа ортобиологии — путь в новую специальность",
      description:
        "Цикл уроков и живых разборов: от биологии тканей до протоколов применения.",
      metric: { value: "12", label: "уроков в программе" },
      facts: [],
      counter: null,
      cta: "Открыть школу →",
    }),
  ],
];

function FeedCardSection() {
  const cases: Array<[string, FeedCardData]> = [
    ["news · image", feedSample(0, { kind: "news", partner: null })],
    [
      "news · no image · partner",
      feedSample(3, {
        kind: "news",
        image: null,
        partner: { name: "Партнёр А" },
      }),
    ],
    [
      "column · image · partner",
      feedSample(1, {
        image: { url: FEED_SAMPLE_COVER },
        partner: { name: "Партнёр А" },
      }),
    ],
    [
      "column · no image · previous year",
      feedSample(4, {
        kind: "column",
        image: null,
        partner: null,
        source: { platform: "academy", name: "Страхов М. А." },
        title: "Ортобиология в России: чего не хватает практике",
        publishedAt: "2025-12-04T09:00:00Z",
      }),
    ],
    ["post · video preview", feedPostSample({ duration: 72 })],
    ["post · no image", feedPostSample({ image: null })],
    ["vk post · image", feedVkPostSample()],
    ["vk post · video preview", feedVkPostSample({ duration: 72 })],
    ["vk post · no image", feedVkPostSample({ image: null })],
    [
      "vk post · preview fails to load",
      feedVkPostSample({ image: { url: FEED_SAMPLE_BROKEN } }),
    ],
    ["vk-видео · cover", feedVideoSample()],
    ["vk-видео · no cover", feedVideoSample({ image: null })],
    [
      "vk-видео · cover fails to load",
      feedVideoSample({ image: { url: FEED_SAMPLE_BROKEN } }),
    ],
  ];
  return (
    <BlockSection
      title="Карточка ленты"
      exportsLine="FeedCard — props: card (FeedCard) · now · logo; FeedCardSkeleton"
    >
      <p className="text-sm text-muted-foreground">
        The ONE shared feed card (048 EARS-13 / EARS-19), canvas
        unit-feed-card.dc.html slice 1: news and column sources, image and
        no-image layouts, the partner mark. The whole card is one same-tab link.
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {cases.map(([label, data]) => (
            <StateCase key={label} label={label}>
              <div className="w-80 max-w-full">
                <FeedCard
                  card={data}
                  now={FEED_SAMPLE_NOW}
                  logo={FEED_ACADEMY_LOGO}
                />
              </div>
            </StateCase>
          ))}
          <StateCase label="skeleton">
            <div className="w-80 max-w-full">
              <FeedCardSkeleton />
            </div>
          </StateCase>
        </div>
      </SubRow>
      <SubRow label="Doctor content card states (018 EARS-2)">
        <div
          data-testid="feed-content-card-states"
          className="grid max-w-3xl gap-6"
        >
          {FEED_CONTENT_CASES.map(([label, data]) => (
            <StateCase key={label} label={label}>
              <FeedCard card={data} />
            </StateCase>
          ))}
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={FEED_CARD_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const FEED_RAIL_PROPS: PropRow[] = [
  {
    name: "initialPage",
    type: "{ data: FeedCard[]; nextCursor: string | null }",
    required: false,
    description:
      "The first page read on the server; absent → the rail reads it and shows the placeholders.",
  },
  {
    name: "loadPage",
    type: "({ cursor, limit }) => Promise<{ data; nextCursor }>",
    required: true,
    description:
      "Host-bound page read: 12 first, then 8 on a desktop / 6 on a phone.",
  },
  {
    name: "copy",
    type: "FeedRailCopy (any subset)",
    required: false,
    description: "Copy overrides; defaults are the canvas strings.",
  },
  {
    name: "now · logo",
    type: "Date · ReactNode",
    required: false,
    description: "Passed to every FeedCard.",
  },
];

function FeedRailSection() {
  const cases: Array<[string, ReactNode]> = [
    [
      "norm — scroll to the end to load more",
      <FeedRail
        key="norm"
        initialPage={feedPage(0, 12, "12")}
        loadPage={feedLoadPage}
        now={FEED_SAMPLE_NOW}
        logo={FEED_ACADEMY_LOGO}
      />,
    ],
    [
      "load — first page loading",
      <FeedRail key="load" loadPage={feedNeverLoads} />,
    ],
    [
      "empty",
      <FeedRail
        key="empty"
        initialPage={{ data: [], nextCursor: null }}
        loadPage={feedLoadPage}
      />,
    ],
    ["err — first page failed", <FeedRail key="err" loadPage={feedFails} />],
    [
      "next-page failure — scroll to the end",
      <FeedRail
        key="more-failed"
        initialPage={feedPage(0, 12, "12")}
        loadPage={feedFails}
        now={FEED_SAMPLE_NOW}
        logo={FEED_ACADEMY_LOGO}
      />,
    ],
  ];
  return (
    <BlockSection
      title="Лента новостей Академии"
      exportsLine="FeedRail — props: initialPage · loadPage · copy · now · logo"
    >
      <p className="text-sm text-muted-foreground">
        The Academy home section «Новости, блог и видео» (048 EARS-14 / 15 /
        16), canvas academy-home.dc.html: two rows on a desktop, one on a phone,
        cursor paging near the end, nothing moves by itself.
      </p>
      <SubRow label="State matrix">
        <div className="grid gap-6">
          {cases.map(([label, node]) => (
            <StateCase key={label} label={label}>
              <WideCanvas>{node}</WideCanvas>
            </StateCase>
          ))}
        </div>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={FEED_RAIL_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

const POINTS_PLATE_PROPS: PropRow[] = [
  {
    name: "balances",
    type: "{ pul, bre, con } | null",
    required: true,
    description:
      "The person's balances from GET /v1/me/points (Pul = pul.available); null for a guest shows a dash for each.",
  },
  {
    name: "historyHref · footnote",
    type: "string · ReactNode",
    required: false,
    description:
      "The footer row (posting history link, footnote) — rendered only for what the host supplies.",
  },
];

function PointsPlateSection() {
  return (
    <BlockSection
      title="Очки внимания"
      exportsLine="PointsPlate · POINTS_PLATE_KINDS — props: balances, heading, kinds, historyHref, footnote"
    >
      <p className="text-sm text-muted-foreground">
        The ONE points plate over the 025 ledger (capability registry «Points
        plate (025)»), unit anatomy of doctor-lesson.dc.html §4; mounted by the
        024 course path and step screen.
      </p>
      <SubRow label="Signed in">
        <WideCanvas>
          <PointsPlate balances={{ pul: 120, bre: 34, con: 12 }} />
        </WideCanvas>
      </SubRow>
      <SubRow label="Guest — no account">
        <WideCanvas>
          <PointsPlate balances={null} />
        </WideCanvas>
      </SubRow>
      <SubRow label="With the footer">
        <WideCanvas>
          <PointsPlate
            balances={{ pul: 1250, bre: 340, con: 40 }}
            historyHref="#"
            footnote="Сноска хоста"
          />
        </WideCanvas>
      </SubRow>
      <SubRow label="Slots / props">
        <PropsTable rows={POINTS_PLATE_PROPS} />
      </SubRow>
    </BlockSection>
  );
}

export function BlocksView({ legalDocument, legalOthers }: BlocksViewProps) {
  return (
    <div className="flex flex-col gap-2">
      <LegalDocumentSection
        legalDocument={legalDocument}
        legalOthers={legalOthers}
      />
      <RichTextContentSection />
      <PointsPlateSection />
      <ExpertCardSection />
      <ExpertPageSection />
      <OrganisationPageSection />
      <ActionPlateSection />
      <FeedCardSection />
      <FeedRailSection />
      <AccountProfileCardSection />
      <AuthCardSection />
      <AuthLayoutSection />
      <AuthShellSection />
      <LoginCardSection />
      <RegisterCardSection />
      <PasswordRecoveryCardSection />
      <EmailConfirmCardSection />
      <RegistrationSuccessCardSection />
      <OtpFocusScreenSection />
      <MonthCalendarGridSection />
      <MonthDotGridSection />
      <DayAgendaSection />
      <MonthPickerSection />
      <DataTableSection />
      <PaginationSection />
      <EmptyStateSection />
      <LifecycleStepperSection />
      <EventListSection />
      <EventPageSection />
      <LiveEventStripSection />
      <FilterBarSection />
      <FacetFieldsSection />
      <ComboboxSection />
      <FormSectionShowcase />
    </div>
  );
}
