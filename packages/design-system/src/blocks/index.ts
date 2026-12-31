/**
 * Composed auth blocks (#235) — owned screen-scaffolds and the OTP focus-screen the
 * portal/admin/cms auth surfaces compose from. App-specific glue (BFF calls, EARS-16
 * errors, routing, i18n, captcha) is NEVER inside a block — these are presentation
 * scaffolds only. See the spec §3 (`tokens → primitives → blocks → app glue`).
 */
export { AuthLayout } from "./auth-layout";
export { AuthCard } from "./auth-card";
// #1666 slice C — the ONE canonical auth FRAME (canvas brand panel over
// `AuthLayout`) both storefronts project; brand assets, localized copy and app
// policy (the portal #675 guard, the EARS-17 captcha disclosure) stay app glue.
export { AuthShell } from "./auth-shell";
export type { AuthShellProps, AuthShellCopy } from "./auth-shell";
// 003 EARS-42 — the ONE code step every code flow draws (six cells, back + resend).
export { OtpFocusScreen, CODE_STEP_LENGTH } from "./otp-focus-screen";
export type { OtpFocusScreenTestIds } from "./otp-focus-screen";
export { useResendCountdown } from "./use-resend-countdown";
// The app-side half of the same resend contract (#227/#267), lifted out of
// `apps/portal/lib/` in 021 EARS-19 (#1558): hold the nonce, bump it on a
// successful resend, route a failure to the host's error channel. The transport
// is always the caller's — each surface resends against a different endpoint.
export { useResendCooldown } from "./use-resend-cooldown";
// #1666 slice A — the ONE canonical sign-in composition both storefronts mount
// (AGENTS.md §6 cross-front reuse). Lifted verbatim from the portal `/login` page;
// copy, resolvers, transport, routing and the captcha element stay app glue.
export { LoginCard, LOGIN_RESEND_COOLDOWN_SECONDS } from "./login-card";
export type {
  LoginCardProps,
  LoginCardCopy,
  LoginCardPasswordProps,
  LoginCardPasswordValues,
  LoginCardOtpProps,
  LoginCardOtpChannel,
  LoginCardMethod,
  LoginCardOtpRequestValues,
  LoginCardOtpVerifyValues,
} from "./login-card";
// #1666 slice B — the ONE canonical password-recovery and email-confirmation
// compositions. Lifted verbatim from the portal `/reset` and `/verify` pages;
// copy, resolvers, transport, routing and the captcha element stay app glue.
export {
  PasswordRecoveryCard,
  PASSWORD_RECOVERY_OTP_LENGTH,
  PASSWORD_RECOVERY_RESEND_COOLDOWN_SECONDS,
} from "./password-recovery-card";
export type {
  PasswordRecoveryCardProps,
  PasswordRecoveryCardCopy,
  PasswordRecoveryStage,
  PasswordRecoveryRequestProps,
  PasswordRecoveryRequestValues,
  PasswordRecoveryCompleteProps,
  PasswordRecoveryCompleteValues,
} from "./password-recovery-card";
export {
  EmailConfirmCard,
  EMAIL_CONFIRM_RESEND_COOLDOWN_SECONDS,
  EMAIL_CONFIRM_TEST_IDS,
} from "./email-confirm-card";
export type {
  EmailConfirmCardProps,
  EmailConfirmCardCopy,
  EmailConfirmCardTestIds,
  EmailConfirmResendProps,
  EmailConfirmValues,
} from "./email-confirm-card";

// 003 EARS-17 / 021 EARS-19 (#1558) — the ONE canonical bot-protection client
// half both storefronts mount. Lifted out of `apps/portal/components/bot-protection/`
// (the owner's «это же copy/paste» call, recorded on #1558): the widget adapter,
// the resume-one-action orchestration and the error predicates are one
// implementation now. App glue stays with the host — the site key it was built
// with, its localized failure copy and its transport.
export { SmartCaptcha } from "./smart-captcha";
export type { SmartCaptchaProps, BotProtectionFailure } from "./smart-captcha";
export { BotProtectionField } from "./bot-protection-field";
export type { BotProtectionFieldProps } from "./bot-protection-field";
export { useBotProtectedAction } from "./use-bot-protected-action";
export {
  botProtectionFailureMessage,
  isBotProtectionRejected,
  isBotProtectionRequired,
} from "./bot-protection-error";
export type { BotProtectionMessages } from "./bot-protection-error";

// 003 EARS-39 amended / EARS-41 — the ONE in-tab hold of the registration
// values both storefronts run: the typed password, consent and form, kept in a
// single module-scoped slot until the code step submits them WITH the code
// (no password replay). App glue stays with the host — its transport, its
// verify command and where it lands the signed-in user.
export {
  setPendingRegistration,
  peekPendingRegistration,
  clearPendingRegistration,
  PENDING_TTL_MS,
} from "./pending-registration";
export type {
  PendingConsentAcceptance,
  PendingRegistration,
  PendingRegistrationValues,
} from "./pending-registration";

// 004 EARS-19 — month-calendar presentation blocks (events-feed-month.dc.html).
export { MonthCalendarGrid } from "./month-calendar-grid";
export type {
  MonthCalendarGridProps,
  MonthGridCell,
  MonthGridPill,
} from "./month-calendar-grid";
export { MonthDotGrid } from "./month-dot-grid";
export type { MonthDotGridProps, DotGridCell, DotKind } from "./month-dot-grid";
export { DayAgenda } from "./day-agenda";
export type { DayAgendaProps, DayAgendaRow } from "./day-agenda";

// 004 EARS-16/17 — the 12-month picker (events-feed-month.dc.html), #1051.
export { MonthPicker } from "./month-picker";
export type {
  MonthPickerProps,
  MonthPickerCell,
  MonthPickerYear,
} from "./month-picker";

// #1578 — the operator/admin block tier. Adopted from the whitelisted MIT
// registries (official shadcn/ui `Table` · `Pagination` · `Field` family ·
// `DataTableToolbar`; Kibo UI `combobox`) and re-skinned to DS tokens, so an
// admin screen composes blocks instead of hand-assembling tables and toolbars.
export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableRow,
  TableHead,
  TableCell,
  TableCaption,
} from "./table";
export { DataTable } from "./data-table";
export type {
  DataTableProps,
  DataTableColumn,
  DataTableRecordColumn,
  DataTableAlign,
  DataTableOverflow,
  DataTableSort,
  DataTableSortAction,
  DataTableSortDirection,
  DataTableSortSelect,
} from "./data-table";
export {
  Pagination,
  buildPageItems,
  buildResponsivePageItems,
} from "./pagination";
export type { PaginationProps } from "./pagination";
export { EventList } from "./event-list";
export type {
  EventListProps,
  EventListItem,
  EventListLabels,
  EventListTab,
} from "./event-list";
export { EmptyState } from "./empty-state";
export type { EmptyStateProps, EmptyStateVariant } from "./empty-state";
// #2478 — the platform's ONE error page (refusal, not found, …): each error or
// absence case is a state of it with its own copy, never a new page.
export { StatusPage } from "./status-page";
export type { StatusPageProps } from "./status-page";
// 020 EARS-19 (wave-3 gate row 29) — the event page's canvas loading skeleton.
export { EventPageSkeleton } from "./event-page-skeleton";
export type { EventPageSkeletonProps } from "./event-page-skeleton";
export { FilterBar, FilterBarTextField } from "./filter-bar";
export type {
  FilterBarProps,
  FilterBarApplyMode,
  FilterBarMoreFilters,
  FilterBarTextFieldProps,
  AppliedFilter,
} from "./filter-bar";
// 019 EARS-7 — the ONE shared events facet panel (events-facets.dc.html);
// both storefronts mount it with their own `host` facet set and none of them
// owns a private copy.
export {
  EventsFilter,
  countAppliedFacets,
  defaultAppliedFacets,
} from "./events-filter";
export type {
  EventsFilterProps,
  EventsFilterHost,
  EventsFilterOption,
  EventsFilterOptions,
  EventsFilterLabels,
  EventsFilterComboFacet,
  EventsFilterComboLabels,
  EventsFilterComboPaging,
  AppliedFacets,
  AppliedCountOptions,
  FacetPanelState,
  SpecialtyRef,
  SpecialtyScopeMode,
} from "./events-filter";
// 050 — the facet fields every list composes (`EventsFilter`, `@ds/listing`).
export {
  AppliedChip,
  ChipFacet,
  ComboFacet,
  ModeOrListFacet,
  SearchFacet,
  SwitchFacet,
  useChipFocusReturn,
  useSearchDraft,
} from "./facet-fields";
export type {
  ComboFacetLabels,
  ComboFacetPaging,
  ComboFacetSharedLabels,
  FacetOption,
  PickedChip,
} from "./facet-fields";
export { Combobox, comboboxMatches } from "./combobox";
export type { ComboboxProps, ComboboxOption } from "./combobox";
export {
  FormSection,
  FormFieldGroup,
  FormSeparator,
  FormActions,
  FormDerivedNote,
} from "./field-group";
export type {
  FormSectionProps,
  FormFieldGroupProps,
  FormActionsProps,
  FormDerivedNoteProps,
} from "./field-group";
// 020 EARS-1 — event-page composition (archive/archive-event-page-variant-a.dc.html), #1764
export {
  EventPageHero,
  EventPageShell,
  EventPageStateFrame,
  EventSectionHeading,
} from "./event-page-shell";
export type {
  EventPageHeroProps,
  EventPageShellProps,
  EventPageStateFrameProps,
} from "./event-page-shell";
export { EventSignupCard } from "./event-signup-card";
export type {
  EventSignupCardProps,
  EventSignupCondition,
} from "./event-signup-card";
export { RecordingSpoiler } from "./recording-spoiler";
export type { RecordingSpoilerProps } from "./recording-spoiler";
export { EventSpeakerCard } from "./event-speaker-card";
export type { EventSpeakerCardProps } from "./event-speaker-card";
// 025 — the one «Очки внимания» plate over the points ledger (024 EARS-14).
export { PointsPlate, POINTS_PLATE_KINDS } from "./points-plate";
export type {
  PointsPlateBalances,
  PointsPlateKind,
  PointsPlateProps,
} from "./points-plate";
export {
  EventFormatBlock,
  EventFormatRoomPanel,
  EventFormatSeatsPanel,
} from "./event-format-block";
export type { EventFormatBlockProps } from "./event-format-block";
// 020 EARS-17 — the «Партнёры» block with logos (#4310).
export { EventPartnersSection } from "./event-partners-section";
export type {
  EventPartner,
  EventPartnersSectionProps,
} from "./event-partners-section";
// 020 EARS-2 — the shared left-flow sections + the link-aware hero kicker
// (#1765). Both storefronts mounted hand-composed copies of these until this
// slice; they are one implementation now.
export {
  EventAboutSection,
  EventPageKicker,
  EventProgrammeSection,
} from "./event-left-flow";
export type {
  EventAboutSectionProps,
  EventPageKickerProps,
  EventProgrammeSectionProps,
} from "./event-left-flow";
// 020 EARS-1/EARS-18 — the ONE view→props projection both storefronts render
// through, so the two hosts cannot drift apart on the same event (slice 3, #1764).
export {
  EVENT_PAGE_COPY,
  eventFormatBlockProps,
  eventLifecycleCountdown,
  eventLifecyclePlate,
  eventPageChips,
  eventPageDateLine,
  eventPageKicker,
  eventPageKickerParts,
  eventPageShowsYear,
  eventPageTimeParts,
  eventProgrammeContent,
  eventSignupCardProps,
  eventSocialProof,
  eventSpeakerCards,
  eventAiredMeta,
  eventViewersMeta,
} from "./event-page-view";
export type {
  EventFormatMode,
  EventFormatModel,
  EventFormatRoom,
  EventLifecyclePlate,
  EventPageCopy,
  EventPageKickerParts,
  EventPageMoment,
  EventPageTimeParts,
  EventProgrammeContent,
  EventSignupViewer,
} from "./event-page-view";
// 019 EARS-6 — the «Идёт сейчас» strip above the doctor events feed
// (doctor-events.dc.html L164-175, F-019-3 вариант А), #1521. Presentation only:
// liveness, the entry policy and the presence count are server-resolved.
export { LiveEventStrip } from "./live-event-strip";
export type { LiveEventStripProps } from "./live-event-strip";

// 003 EARS-27/28 (#1958) — the ONE canonical account-profile surface both
// storefronts mount. Lifted verbatim out of `apps/portal/app/account/page.tsx`:
// the Academy keeps its `next-intl` copy and transport, the doctor storefront
// projects the same composition with RU literal copy until feature 022 (#1791)
// replaces it with the full doctor cabinet.
export { AccountProfileCard } from "./account-profile-card";
export type {
  AccountProfileCardProps,
  AccountProfileCardCopy,
} from "./account-profile-card";
export {
  ACCOUNT_PHONE_RESEND_COOLDOWN_SECONDS,
  formatPhoneForDisplay,
} from "./account-phone-row";
export type {
  AccountPhoneActions,
  AccountPhoneCopy,
  AccountPhoneFailure,
} from "./account-phone-row";
// #1934 — the ONE canonical registration composition both storefronts mount
// (Academy `/register` and the doctor storefront door). Copy, transport and the
// consent read model stay host-side; the block owns the structure the two
// surfaces must not drift apart on (021 EARS-5/12, 003 EARS-16/17).
export { RegisterCard } from "./register-card";
export type {
  RegisterCardProps,
  RegisterCardCopy,
  RegisterCardValues,
  RegisterCardConsentItem,
  RegisterCardPromoProps,
  RegisterCardTestIds,
} from "./register-card";

// 028 EARS-7/11/14 (#1966) — the ONE legal-document reading surface both
// storefronts mount (canvas `design-source/document.dc.html`, tocVariant А).
// The hosts add a route and the neighbour list; neither owns a copy of it.
export {
  LegalDocument,
  LEGAL_DOCUMENT_COPY,
  formatEditionLine,
} from "./legal-document";
export type {
  LegalDocumentProps,
  LegalDocumentState,
  LegalDocumentContent,
  LegalDocumentCopy,
  LegalDocumentNeighbour,
} from "./legal-document";

// 048 EARS-2 / EARS-12 (#3511) — the ONE renderer of a material body (canvas
// `design-source/academy-material.dc.html`, «academy-material · текст»): the
// reading page and the admin preview mount it; neither owns a copy.
export { RichTextContent, RICH_TEXT_SAME_TAB_HOSTS } from "./rich-text-content";
export type { RichTextContentProps } from "./rich-text-content";

// 048 EARS-12 / EARS-3 (#3514) — the ONE reading-page body of a material
// (canvas `design-source/academy-material.dc.html`): the Academy route
// `/materials/{slug}` and the admin preview `Sheet` mount it.
export {
  MaterialArticle,
  MATERIAL_ARTICLE_COPY,
  formatMaterialPublishedDay,
} from "./material-article";
export type {
  MaterialArticleContent,
  MaterialArticleProps,
} from "./material-article";
// 048 EARS-13 / EARS-19 (#3516) — the ONE shared feed card
// (`design-source/unit-feed-card.dc.html`), variant by `card.kind`.
export {
  FeedCard,
  FeedCardSkeleton,
  FEED_CARD_COPY,
  formatFeedCardDate,
} from "./feed-card";
export type {
  FeedCardProps,
  FeedContentCardData,
  FeedContentRowData,
} from "./feed-card";
// 030 EARS-11 (#3506) — the project variant's card object, server-safe.
export { projectEmblem, projectFeedCard } from "./feed-card-project";
export type { FeedProjectCardData } from "./feed-card-project";
export { partnerPath } from "./partner-path";
// 030 EARS-14 / EARS-15 / EARS-16 / EARS-21 (#3507) — the Academy project
// page blocks (`design-source/academy-project.dc.html`), all server-safe.
export {
  ProjectHero,
  projectCountsLine,
  projectStageBadge,
} from "./project-hero";
export type { ProjectHeroData, ProjectHeroProps } from "./project-hero";
export { ProjectResults, PROJECT_RESULTS_COPY } from "./project-results";
export type {
  ProjectResultsProps,
  ProjectResultsState,
} from "./project-results";
export {
  ProjectOrganisations,
  PROJECT_ORGANISATIONS_COPY,
  projectOrganisationsView,
} from "./project-organisations";
export type {
  ProjectOrganisationsProps,
  ProjectOrganisationsView,
} from "./project-organisations";
export {
  ProjectEntry,
  PROJECT_ENTRY_COPY,
  projectSoughtLine,
} from "./project-entry";
export type { ProjectEntryProps } from "./project-entry";
// 029 EARS-14 (#4513) — the ONE shared expert card
// (`design-source/unit-expert-card.dc.html`): Academy home, 031 catalog, team.
export {
  ExpertCard,
  ExpertCardSkeleton,
  EXPERT_CARD_COPY,
  distinctCredentials,
} from "./expert-card";
export type { ExpertCardProps } from "./expert-card";
// 030 / 031 — the closing plate of the Academy catalogues and the expert page.
export { ActionPlate } from "./action-plate";
export type { ActionPlateProps } from "./action-plate";
// 031 EARS-2 / EARS-7 (#4827) — the header of the expert page and its sections
// (`design-source/academy-expert.dc.html`).
export { ExpertHero } from "./expert-hero";
export type { ExpertHeroProps } from "./expert-hero";
export {
  ExpertProjects,
  ExpertSection,
  ExpertSectionSkeleton,
  expertProjectsHeading,
} from "./expert-sections";
export type {
  ExpertProjectsProps,
  ExpertSectionProps,
} from "./expert-sections";
// 032 EARS-16 (#5006) — the header of the partner page
// (`design-source/academy-partner.dc.html`) and the logo or mark in it.
export {
  OrganisationHero,
  OrganisationMark,
  organisationMonogram,
} from "./organisation-hero";
export type { OrganisationHeroProps } from "./organisation-hero";
// 032 EARS-21 (#5007) — the card of the partners catalogue
// (`design-source/academy-partners.dc.html`).
export {
  OrganisationCard,
  OrganisationCardSkeleton,
  organisationCounts,
} from "./organisation-card";
export type { OrganisationCardProps } from "./organisation-card";
// 048 EARS-14 / EARS-15 / EARS-16 (#3516) — the Academy home rail
// «Новости, блог и видео» (`design-source/academy-home.dc.html`).
export { FeedRail, FEED_RAIL_COPY, FEED_RAIL_SIZES } from "./feed-rail";
export type { FeedRailProps, FeedRailCopy, FeedRailPage } from "./feed-rail";

// 021 EARS-9 + EARS-10 (#1546) — the ONE canonical post-confirmation success
// state of a registration door. Data-in, presentation-out: the accrual sentence,
// the profile-completion line and BOTH hrefs are resolved by the host from the
// confirmation response; the block owns only the composition and the RANK.
export { RegistrationSuccessCard } from "./registration-success-card";
export type {
  RegistrationSuccessAction,
  RegistrationSuccessCardProps,
} from "./registration-success-card";
// 007 EARS-15 (#1749) — the ONE generic lifecycle graph (ordered states, the
// current one emphasised, past marked done, future muted, an optional hint). The
// admin event page projects the event machines onto it.
export { LifecycleStepper, lifecycleStepStatuses } from "./lifecycle-stepper";
export type {
  LifecycleStep,
  LifecycleStepStatus,
  LifecycleStepperProps,
} from "./lifecycle-stepper";
