/**
 * Showcase registry (design-system-showcase spec §7 — "the seam between what the
 * package exports and what is catalogued"). This is the single declarative list of
 * the `@ds/design-system` units the showcase catalogues, and the surface the
 * **coverage guard** (`tools/lint/showcase-coverage-lint.ts`, §5.1) reads to assert
 * the viewer never silently lags the system. The candidate/adopted seam (§4, #349)
 * and deliverable A render INTO this registry; keeping it one declarative array is
 * what lets the guard, the seam, and deliverable A stay decoupled (§7).
 *
 * SELF-CONTAINED BY CONTRACT. This module MUST NOT import any value or type from
 * `@ds/design-system` (or anything that transitively imports the package): the
 * coverage guard `import()`s it from an arbitrary directory (its `LINT_FIXTURE_ROOT`
 * seam) with no module resolution beyond Node built-ins, so a package import would
 * make the registry undiscoverable from a fixture tree. The entry shape is therefore
 * a LOCAL interface, not a package type.
 *
 * GRANULARITY (the rule the guard derives its required set from, mirrored here):
 *   - A single-file primitive subpath (`./button`, `./card`, `./input`, `./input-otp`,
 *     `./label`, `./link`, `./tabs`, `./form`) is ONE unit, id = the subpath basename.
 *     Its sub-components (CardHeader, FormControl, TabsList, InputOTPGroup, …) are NOT
 *     separate units — they are catalogued under their parent primitive.
 *   - The multi-component subpaths `./fields` and `./blocks` each expand to their
 *     individual COMPONENT named exports (one unit per component); their non-component
 *     exports (schemas, mask helpers, hooks, types) are deliberately not catalogued —
 *     see {@link NON_CATALOGUED_EXPORTS}.
 *
 * Tokens (spec §3.1) are catalogued from the generated token manifest, not from a
 * component export, so the coverage guard's required set is COMPONENT-only; the
 * `tokens` section below is seeded for completeness of the viewer's own navigation,
 * not because the guard requires it.
 */

/** One catalogued showcase unit — the subject of a showcase section entry. */
export interface ShowcaseEntry {
  /** Stable unit id. For a primitive subpath this is the basename (`button`); for a
   *  `fields`/`blocks` component it is the exported component name (`EmailField`). */
  id: string;
  /** Which showcase section catalogues the unit. */
  section: "tokens" | "primitives" | "blocks";
}

/**
 * The catalogued inventory. Grows with the system; the coverage guard fails when a
 * `@ds/design-system` component export has no entry here.
 */
export const SHOWCASE_REGISTRY: ShowcaseEntry[] = [
  // ── Tokens (spec §3.1) — catalogued from the generated manifest, one entry to
  //    register the section with the viewer (not part of the guard's required set).
  { id: "tokens", section: "tokens" },

  // ── Primitives (spec §3.2) — single-file primitive subpaths, one unit each.
  { id: "button", section: "primitives" },
  { id: "card", section: "primitives" },
  { id: "input", section: "primitives" },
  { id: "native-select", section: "primitives" },
  { id: "input-otp", section: "primitives" },
  { id: "label", section: "primitives" },
  { id: "link", section: "primitives" },
  { id: "tabs", section: "primitives" },
  { id: "form", section: "primitives" },
  // 012 authoring controls (#1283; Stage A #1282 — adopted shadcn Textarea and
  // the Kibo UI Dropzone pattern, re-skinned to DS tokens).
  { id: "textarea", section: "primitives" },
  // 048 EARS-2 (#3511) — the material body editor (TipTap trimmed to the allowlist).
  { id: "rich-text-editor", section: "primitives" },
  { id: "media-dropzone", section: "primitives" },
  // 014 modal element class (#1339; Stage A #1337 — adopted official shadcn/ui
  // `dialog` + `alert-dialog`, MIT). Two units, not one: they differ in dismissal
  // semantics (walk-away vs must-be-answered), which is a visible behavioural
  // contract the viewer is expected to show side by side.
  { id: "dialog", section: "primitives" },
  { id: "alert-dialog", section: "primitives" },
  // Side panel / record inspector (#2396; owner decision #2377 — adopted official
  // shadcn/ui `sheet`, MIT, on the same Radix Dialog substrate). One unit: the
  // modality switch (inspector >= lg, full cover below) is one behaviour.
  { id: "sheet", section: "primitives" },

  // ── New-language primitives (spec §3.2, #513) — single-file primitive subpaths.
  { id: "filter-chip", section: "primitives" },
  { id: "badge", section: "primitives" },
  { id: "avatar", section: "primitives" },
  { id: "checkbox", section: "primitives" },
  { id: "radio", section: "primitives" },
  { id: "switch", section: "primitives" },
  { id: "disclosure-summary", section: "primitives" },
  { id: "star-rating", section: "primitives" },
  { id: "alert", section: "primitives" },
  { id: "skeleton", section: "primitives" },

  // ── 028 EARS-14 (#1966) — one contact channel as a chip; the `https:` vs
  //    `mailto:`/`tel:` opener decision is the only thing it owns.
  { id: "contact-chip", section: "primitives" },
  { id: "day-band", section: "primitives" },

  // ── Listing unit (004 EARS-8, #557) — the unit-event-card.dc.html §09 unit.
  { id: "webinar-card", section: "primitives" },

  // ── Event-page content set (004 EARS-2, #551) — the event-page.dc.html body.
  { id: "webinar-page-content", section: "primitives" },

  // ── Event-page status card (004 EARS-4, #553) — the lifecycle status swap.
  { id: "webinar-status-card", section: "primitives" },

  // ── Post-live recording plaque (014 EARS-7, #1344) — «запись готовится».
  { id: "webinar-recording-plaque", section: "primitives" },

  // ── Webinar room layout (006 EARS-2/EARS-11, #578) — the archive/archive-room-v1.dc.html
  //    composition shell (desktop 1fr 400px player + chat aside; mobile tabs).
  { id: "webinar-room", section: "primitives" },

  // ── Layout primitive (spec §3.2, #514) — the §09 content-column container.
  { id: "container", section: "primitives" },

  // ── Field primitives (spec §3.2, the `fields/*` set) — `./fields` components.
  { id: "EmailField", section: "primitives" },
  { id: "PhoneField", section: "primitives" },
  { id: "OtpField", section: "primitives" },
  { id: "PasswordField", section: "primitives" },
  { id: "IdentifierField", section: "primitives" },

  // ── Blocks (spec §3.3) — `./blocks` components.
  // 003 EARS-27/28 (#1958) — the ONE account-profile composition both storefronts
  // mount; catalogued at the subpath id and the component name (the block ships a
  // `./account-profile-card` subpath export beside the barrel).
  { id: "account-profile-card", section: "blocks" },
  { id: "AccountProfileCard", section: "blocks" },
  { id: "AuthCard", section: "blocks" },
  { id: "AuthLayout", section: "blocks" },
  { id: "AuthShell", section: "blocks" },
  { id: "LoginCard", section: "blocks" },
  { id: "RegisterCard", section: "blocks" },
  { id: "PasswordRecoveryCard", section: "blocks" },
  { id: "EmailConfirmCard", section: "blocks" },
  // 021 EARS-9/EARS-10 (#1546) — the post-confirmation success state both
  // registration doors project.
  { id: "RegistrationSuccessCard", section: "blocks" },
  { id: "OtpFocusScreen", section: "blocks" },

  // ── Month-calendar blocks (004 EARS-19, #1050) — the events-feed-month.dc.html
  //    display-only month grid (desktop), dot-grid + selected-day agenda (mobile).
  { id: "MonthCalendarGrid", section: "blocks" },
  { id: "MonthDotGrid", section: "blocks" },
  { id: "DayAgenda", section: "blocks" },

  // ── 12-month picker (004 EARS-16/17, #1051) — the events-feed-month.dc.html
  //    month chooser (year ‹ › stepper + 12-month count grid).
  { id: "MonthPicker", section: "blocks" },

  // ── Admin block tier (#1578, ADR-0013 adopt-before-bespoke) — the shadcn-family
  //    patterns the admin screens instantiate instead of hand-composing.
  { id: "DataTable", section: "blocks" },
  { id: "Pagination", section: "blocks" },
  { id: "EmptyState", section: "blocks" },
  // 007 EARS-15 (#1749) — the generic lifecycle graph.
  { id: "LifecycleStepper", section: "blocks" },
  // 028 EARS-7/11 (#1966) — the shared legal-document reading surface
  //    (document.dc.html): ToC aside, «обновлено» chip, loading/error/not-found.
  { id: "legal-document", section: "blocks" },
  { id: "LegalDocument", section: "blocks" },
  // 048 EARS-2 / EARS-12 (#3511) — the material body renderer
  //    (academy-material.dc.html «текст»): every allowlisted node, link targets.
  { id: "rich-text-content", section: "blocks" },
  { id: "RichTextContent", section: "blocks" },
  // 029 EARS-14 (#4513) — the shared expert card (unit-expert-card.dc.html).
  { id: "ExpertCard", section: "blocks" },
  { id: "ExpertCardSkeleton", section: "blocks" },
  // 031 (#4827) — the Academy expert page (academy-expert.dc.html).
  { id: "ExpertHero", section: "blocks" },
  { id: "ExpertSection", section: "blocks" },
  { id: "ExpertSectionSkeleton", section: "blocks" },
  { id: "ExpertProjects", section: "blocks" },
  // 032 (#5006) — the Academy partner page (academy-partner.dc.html).
  { id: "OrganisationHero", section: "blocks" },
  { id: "OrganisationMark", section: "blocks" },
  // 032 (#5007) — the partners catalogue (academy-partners.dc.html).
  { id: "OrganisationCard", section: "blocks" },
  { id: "OrganisationCardSkeleton", section: "blocks" },
  // 030 / 031 (#4828) — the closing plate of the Academy catalogues and the
  // expert page.
  { id: "ActionPlate", section: "blocks" },
  // 048 EARS-13..16 / EARS-19 (#3516) — the shared feed card and the Academy
  //    home rail (unit-feed-card.dc.html, academy-home.dc.html «Новости»).
  { id: "FeedCard", section: "blocks" },
  { id: "FeedCardSkeleton", section: "blocks" },
  { id: "FeedRail", section: "blocks" },
  // 014 EARS-10/11 — the controlled cross-front event feed.
  { id: "EventList", section: "blocks" },
  // 020 EARS-1 — event-page composition (archive/archive-event-page-variant-a.dc.html), #1764
  { id: "EventPageShell", section: "blocks" },
  // 020 EARS-19 (#2072 wave 3) — the page's loading state and the error/loading frame
  { id: "EventPageSkeleton", section: "blocks" },
  { id: "EventPageStateFrame", section: "blocks" },
  { id: "EventPageHero", section: "blocks" },
  { id: "EventSectionHeading", section: "blocks" },
  { id: "EventSignupCard", section: "blocks" },
  { id: "EventSpeakerCard", section: "blocks" },
  // 025 / 024 EARS-14 — the «Очки внимания» plate (doctor-lesson.dc.html §4).
  { id: "PointsPlate", section: "blocks" },
  { id: "EventFormatBlock", section: "blocks" },
  // 020 EARS-17 — the «Партнёры» block with logos, #4310
  { id: "EventPartnersSection", section: "blocks" },
  // 019 EARS-6 — the «Идёт сейчас» strip above the doctor events feed
  // (doctor-events.dc.html L164-175, вариант А), #1521.
  { id: "LiveEventStrip", section: "blocks" },
  // 020 EARS-2 — the shared left-flow sections + link-aware kicker, #1765
  { id: "EventAboutSection", section: "blocks" },
  { id: "EventProgrammeSection", section: "blocks" },
  { id: "EventPageKicker", section: "blocks" },
  { id: "FilterBar", section: "blocks" },
  // 044 EARS-23 — the «Все фильтры» panel's debounced text control, shown
  // inside the FilterBar more-filters preview (#2317).
  { id: "FilterBarTextField", section: "blocks" },
  // 050 EARS-2 — the fields the list module composes, one section (#4822).
  { id: "facet-fields", section: "blocks" },
  { id: "SearchFacet", section: "blocks" },
  { id: "ComboFacet", section: "blocks" },
  { id: "ModeOrListFacet", section: "blocks" },
  { id: "ChipFacet", section: "blocks" },
  { id: "SwitchFacet", section: "blocks" },
  { id: "AppliedChip", section: "blocks" },

  // ── Post-live secondary-cut disclosure (014 EARS-8, #1345) — «Смотреть
  // оригинал трансляции», catalogued with and without its hint line.
  { id: "recording-spoiler", section: "blocks" },
  { id: "RecordingSpoiler", section: "blocks" },

  { id: "Combobox", section: "blocks" },
  { id: "FormSection", section: "blocks" },
  { id: "FormFieldGroup", section: "blocks" },
  { id: "FormSeparator", section: "blocks" },
  { id: "FormActions", section: "blocks" },
  { id: "FormDerivedNote", section: "blocks" },
];

/**
 * Package exports deliberately NOT catalogued as visual showcase units — the
 * conscious, surfaced record of the granularity choice so the gap is a documented
 * decision, not a silent omission (the coverage guard references this list in its
 * header). These are non-visual helpers / schemas / hooks / class-composition
 * fragments: they have no rendered look and no state matrix to show.
 */
export const NON_CATALOGUED_EXPORTS: string[] = [
  // class-composition + interaction-state fragments (barrel `.` exports)
  "cn",
  "interactiveBase",
  // `./fields` non-component exports (zod resolver fragments + mask helper)
  "EmailFieldSchema",
  "PhoneFieldSchema",
  "IdentifierFieldSchema",
  "OtpCodeFieldSchema",
  "NewPasswordFieldSchema",
  "CurrentPasswordFieldSchema",
  "maskPhoneInput",
  // `./blocks` non-component exports (resend countdown hook)
  "useResendCountdown",
  // `./blocks` adopted shadcn `Table` composition fragments (#1578) — the low-level
  // parts DataTable is assembled from. The catalogued unit-as-subject is `DataTable`
  // (a bare `<TableRow>` has no standalone state matrix to show); these are exported
  // only so a future table pattern can compose them.
  "Table",
  "TableHeader",
  "TableBody",
  "TableFooter",
  "TableRow",
  "TableHead",
  "TableCell",
  "TableCaption",
  // `./blocks` bot-protection client half (021 EARS-19, #1558) — the SmartCaptcha
  // adapter and the field that mounts it render NOTHING of their own: the provider
  // challenge is invisible, and without a site key the field is an empty element
  // that resumes the pending action. There is no state matrix to show and no
  // look to keep parity with, and mounting a live third-party challenge inside
  // the showcase would call the provider on every page view.
  "SmartCaptcha",
  "BotProtectionField",
];
