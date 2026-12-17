import * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";

/**
 * Neo-brutalist webinar listing card (004 EARS-8, source
 * `design-source/unit-event-card.dc.html`). The reusable listing UNIT that carries
 * the `UpcomingBroadcastCard` choose-set and links to its event page (EARS-1).
 * Two visual pieces map straight onto the canvas:
 *
 *   • time plate  the tinted left column (desktop `196px` grid track, mobile a
 *                 full-bleed top strip): the 56px display time (`text-4xl`,
 *                 tabular-nums), an explicit «МСК» micro-label (EARS-12), and the
 *                 «day · weekday» sub-label.
 *   • content     school kicker (uppercase, `primary`), the title (the card's
 *                 accessible link label), the specialty chips, and the speakers.
 *
 * Geometry lives HERE, in the design-system SoT, not in app code: the `196px`
 * grid track and the exact time-plate paddings are computed dimensions off the
 * app spacing scale, which the app-scoped `no-arbitrary-tailwind-value` +
 * rhythmguard gates forbid in `apps/*` (the eslint rule's own SCOPE note: "the
 * component layer there... may, narrowly, need a computed dimension"). Colour +
 * type flow through tokens → light/dark flip automatically. Square, 2px border,
 * `6px 6px 0` elevation cast (`shadow-lg`) on desktop; flat full-bleed with a
 * bottom divider ≤900px, matching the canvas responsive split.
 *
 * STRUCTURE — the card matches the canvas: the root is a non-anchor CONTAINER,
 * the TITLE is the link, and its `::after` stretches over the whole card so the
 * entire surface stays the "open the event page" affordance (`after:inset-0`,
 * the Bootstrap `stretched-link` pattern). This — not a whole-card `<a>` — is
 * what lets the card host a SECOND action without nesting an anchor inside an
 * anchor. On a registered + `live` event (006 EARS-6, «мои события») the caller
 * passes `ctaHref`/`ctaLabel` and the card renders a room-entry CTA («Войти в
 * эфир» → `/webinars/:slug/room`) as a SIBLING with a higher stacking context
 * (`relative z-10`), keeping both links keyboard-reachable and DOM-valid. The
 * public listing (004) simply omits the CTA and reads as a single card link.
 */
export interface WebinarCardSpeaker {
  /** Speaker display name (the card projection is name-only — no PII/credentials). */
  name: string;
  /** Optional affiliation, rendered after an em-dash when present. */
  org?: string;
}

export interface WebinarCardProps extends Omit<
  React.ComponentPropsWithoutRef<"div">,
  "title" | "children"
> {
  /** Canvas presentation state; `past` is the visually muted archive anatomy. */
  variant?: "upcoming" | "past";
  /**
   * The event page URL the card's stretched title link points to
   * (`/webinars/:slug`, EARS-8). Required for every NAVIGABLE card — omit it
   * only together with `navigable={false}`, where the card renders no link at
   * all and an href would have nothing to point from.
   */
  href?: string;
  /**
   * Whether the card is a NAVIGATION affordance (default `true`).
   *
   * `false` renders the card as a pure CONTEXT plate: the title is plain text
   * instead of the stretched link, and the secondary CTA is not rendered — so
   * the card subtree contains no `a` and no `button` at all. That is 021
   * EARS-2's return context (#1538): the doctor is shown what they will come
   * back to while they fill the registration form, and the owner's explicit
   * condition on the Stage-A pick was that this card must NOT carry a control
   * that takes them back out of the form («на карточке не должно быть кнопки,
   * которая уводит назад — это странный UX»). Suppressing the affordance in
   * the primitive — rather than wrapping or re-implementing the card in the
   * app — is what keeps ONE canonical event-card unit across the feed, the
   * event page and this surface (ADR-0013 A1).
   */
  navigable?: boolean;
  /** Start time already formatted in Europe/Moscow, e.g. `19:00` (EARS-12). */
  time: string;
  /** The explicit timezone label — «МСК» (copy from the catalog, EARS-13). */
  tzLabel: string;
  /** «day · weekday» sub-label, e.g. `16 июля · ср` (copy from the catalog). */
  dateLabel: string;
  /** School / series kicker. */
  school: string;
  /** Event title — the card's accessible link label. */
  title: string;
  /** Target specialty chips (empty → the chip row is omitted). */
  specialties?: readonly string[];
  /** Faculty, rendered one bold name per line. */
  speakers?: readonly WebinarCardSpeaker[];
  /** Whether the event is airing now — surfaces the «В эфире» live signal (EARS-9). */
  live?: boolean;
  /** Live-signal copy — «В эфире» (from the catalog); required visually when `live`. */
  liveLabel?: string;
  /**
   * Source-free recording-state line supplied by the host for an ended event
   * («Есть запись», «Запись · 90 мин»). Rendered for `variant="past"` only — an
   * upcoming card has no recording to state.
   */
  recordingLabel?: string;
  /**
   * 004 EARS-12 (Amendment 2026-10-02) — the hybrid event's start in the
   * VENUE's local time, already formatted and zone-labelled by the host, e.g.
   * «На площадке 16:00 GMT+7». The main {@link time} stays in the viewer's
   * zone; this is its own line under the date, rendered only when given (a
   * hybrid event whose venue carries a zone), in both variants.
   */
  venueTimeLabel?: string;
  /**
   * Whether the VIEWER is registered for this event — surfaces the canvas
   * `registered` variant's «вы записаны» marker (the green `✓` line, semantic
   * `success` token). Composed by the caller from the viewer's own registration
   * set (005 `MyEvents`); the public card projection itself never carries
   * per-user state (004 EARS-10 publish-safe invariant).
   */
  registered?: boolean;
  /** Registered-marker copy — «Вы записаны» (from the catalog); required visually when `registered`. */
  registeredLabel?: string;
  /**
   * 019 EARS-2 / EARS-17 (LD-12) — the event KIND, the title of an entry of
   * the editor-managed kind dictionary («Мастер-класс», «Конгресс», «Встреча
   * клуба»). The first part of the time-plate label row (the canvas card's
   * `num` slot), followed by {@link formatLabel}; the two are separate axes and
   * the card joins them, the host never pre-concatenates them.
   */
  kindLabel?: string;
  /**
   * 019 EARS-2 — the participation FORMAT part of the time-plate label row
   * («онлайн», «офлайн», «гибрид»), rendered after {@link kindLabel}. A caller
   * passing only this prop gets the single-part kicker as before. Pure catalog
   * copy — the card holds NO format or kind vocabulary of its own, so it
   * carries no dependency on the read contract in `@ds/schemas` and cannot
   * drift from it. With neither label the row simply does not render.
   */
  formatLabel?: string;
  /**
   * НМО copy — «НМО · 2 ЗЕТ». A text CHIP in the one chip row (EARS-2/EARS-14:
   * never a heading, never the card's primary emphasis).
   */
  nmoLabel?: string;
  /** Venue chip copy — «Онлайн» / «Офлайн» / «Гибрид»; joined with {@link city} when present. */
  venueLabel?: string;
  /**
   * Cost in Pul attention points. `0` renders NO cost chip — the interface
   * makes no statement about money (#2534); any other value renders
   * `pulCostLabel`. The card renders NO rouble string — there is no rouble
   * prop to render one from.
   */
  pulCost?: number;
  /** Catalog copy for a non-zero Pul cost, e.g. «120 Pul». */
  pulCostLabel?: string;
  /** Colleagues signed up — rendered in EVERY card state (EARS-2 invariant). */
  signUpCount?: number;
  /** Catalog label preceding the count after a colon, e.g. «Коллег записались» → «Коллег записались: 128». */
  signUpLabel?: string;
  /** Offline city — required by EARS-2 wherever an offline event is rendered. */
  city?: string;
  /** Remaining seats for an offline event; `0` is the «мест не осталось» state. */
  seatsLeft?: number;
  /** Catalog noun phrase following the seat count, e.g. «мест осталось». */
  seatsLeftLabel?: string;
  /** Catalog copy for the sold-out state — «мест не осталось». */
  soldOutLabel?: string;
  /**
   * 020 EARS-31 / 004 EARS-21 (#4412) — the event was cancelled after it was
   * announced. The card keeps its slot and carries the owner's Stage-A mark
   * (`design-source/unit-event-card-cancel.js`, 2026-12-02 «всё перечисленное
   * вместе»): the «Отменено» badge inside the time plate on every width, the
   * struck time and the muted (past) card. It suppresses every participation
   * signal — live, CTA, sign-up proof, registered marker, cost, seats, the
   * recording and venue-time lines — so a caller cannot render a cancelled
   * card that still invites participation. The title stays the card's link
   * (to the cancelled page).
   */
  cancelled?: boolean;
  /** Cancelled-badge copy — «Отменено» (from the catalog); required visually when `cancelled`. */
  cancelledLabel?: string;
  /** Contextual CTA target: room entry for live cards, event page for past cards. */
  ctaHref?: string;
  /**
   * Catalog-owned CTA copy. The primitive ships no user-facing string of its own,
   * so with no label no CTA element renders (no hardcoded copy).
   */
  ctaLabel?: string;
  /**
   * 031 EARS-19 — one tab stop per card: the CTA of a past card that leads where
   * the title link already leads is left out of the tab order. Off by default.
   */
  singleTabStop?: boolean;
}

/** The canvas chip: pale tint plate, 12.5px/700 ink, `6px 13px` padding. */
const CHIP_CLASS =
  "bg-tint px-3.25 py-1.5 text-caption font-bold text-foreground";

/** The pulsing round dot shared by the desktop sticker and the mobile live tag. */
function LiveDot() {
  return (
    <span
      aria-hidden="true"
      className="size-1.75 shrink-0 rounded-full bg-live-foreground animate-live-pulse"
    />
  );
}

const WebinarCard = React.forwardRef<HTMLDivElement, WebinarCardProps>(
  (
    {
      className,
      variant = "upcoming",
      href,
      navigable = true,
      time,
      tzLabel,
      dateLabel,
      school,
      title,
      specialties = [],
      speakers = [],
      live: liveProp = false,
      liveLabel,
      recordingLabel: recordingLabelProp,
      venueTimeLabel: venueTimeLabelProp,
      registered: registeredProp = false,
      registeredLabel,
      kindLabel,
      formatLabel,
      nmoLabel,
      venueLabel,
      pulCost,
      pulCostLabel,
      signUpCount: signUpCountProp,
      signUpLabel,
      city,
      seatsLeft: seatsLeftProp,
      seatsLeftLabel,
      soldOutLabel,
      cancelled = false,
      cancelledLabel,
      ctaHref: ctaHrefProp,
      ctaLabel,
      singleTabStop = false,
      ...props
    },
    ref,
  ) => {
    // A cancelled card is drawn as the muted past card and carries no
    // participation signal at all (canvas `unit-event-card-cancel.js`).
    const past = variant === "past" || cancelled;
    const live = !cancelled && liveProp;
    const registered = !cancelled && registeredProp;
    const recordingLabel = cancelled ? undefined : recordingLabelProp;
    const venueTimeLabel = cancelled ? undefined : venueTimeLabelProp;
    const signUpCount = cancelled ? undefined : signUpCountProp;
    const seatsLeft = cancelled ? undefined : seatsLeftProp;
    const ctaHref = cancelled ? undefined : ctaHrefProp;
    // Past = the muted archive anatomy, drawn with full-strength muted tokens on
    // the time plate (WCAG AA) — never a whole-card opacity, which pushes the
    // plate ink below 4.5:1 (#2565; the canvas .82 opacity is a canvas defect).
    const plateInk = past ? "text-muted-foreground" : "text-tint-foreground";
    // EARS-2: the cost reads in Pul, and a zero cost reads nothing (#2534).
    // There is no rouble branch because there is no rouble input.
    const costLabel = cancelled || pulCost === 0 ? undefined : pulCostLabel;
    // «мест не осталось» is the seat count reaching zero — one state, one source.
    const soldOut = seatsLeft === 0;
    // The canvas venue chip carries the city inside it («Офлайн · Казань»); the
    // city stays a STRUCTURED prop so the host never pre-concatenates copy.
    const venueChipLabel =
      venueLabel && city ? `${venueLabel} · ${city}` : (venueLabel ?? city);
    const hasChipRow =
      specialties.length > 0 ||
      Boolean(venueChipLabel) ||
      Boolean(nmoLabel) ||
      Boolean(costLabel) ||
      typeof signUpCount === "number" ||
      typeof seatsLeft === "number";

    return (
      <div
        ref={ref}
        data-webinar-card=""
        data-cancelled={cancelled ? "" : undefined}
        className={cn(
          // Base (≤900px): flat, full-bleed, borderless with a bottom divider that
          // drops on the last card of a day group (the canvas mobile rhythm).
          "group relative block bg-card text-card-foreground",
          "border-b-2 border-border last:border-b-0",
          // Desktop (>900px): the 196px time-plate grid on a bordered, raised card.
          "layout:grid layout:grid-cols-[196px_1fr] layout:border-2 layout:border-border layout:shadow-lg layout:last:border-2",
          past && "layout:border-muted-foreground/30",
          className,
        )}
        {...props}
      >
        {/* Live «sticker» — desktop only, rotated + poking above the top border. */}
        {live && liveLabel ? (
          <span
            role="status"
            className="absolute -top-4 right-6 z-10 hidden rotate-3 items-center gap-2 bg-live px-[15px] py-2 text-xs font-extrabold uppercase tracking-micro text-live-foreground shadow-sm layout:inline-flex"
          >
            <LiveDot />
            {liveLabel}
          </span>
        ) : null}

        {/* Time plate. */}
        <div
          data-time-plate=""
          className={cn(
            "flex flex-col items-start gap-2.5 px-4 py-[14px] layout:items-start layout:gap-3 layout:border-r-2 layout:border-border layout:px-6 layout:py-[30px]",
            past ? "bg-muted" : "bg-tint",
          )}
        >
          {/* Live tag — mobile only (the desktop signal is the sticker above). */}
          {live && liveLabel ? (
            <span
              role="status"
              className="inline-flex items-center gap-1.75 self-start bg-live px-[11px] py-[5px] text-2xs font-extrabold uppercase tracking-micro text-live-foreground layout:hidden"
            >
              <LiveDot />
              {liveLabel}
            </span>
          ) : null}
          {/* Cancelled badge — inside the time plate on EVERY width (no
            sticker over the card edge: it clipped, owner-flagged on the
            canvas). Dark plate: foreground ink as the fill, background as the
            text — the canvas's inverted tokens. */}
          {cancelled && cancelledLabel ? (
            <span
              role="status"
              data-cancelled-badge=""
              className="inline-flex items-center self-start bg-foreground px-[11px] py-[5px] text-2xs font-extrabold uppercase tracking-micro text-background"
            >
              {cancelledLabel}
            </span>
          ) : null}
          {/* `display:contents` on desktop lets the time + meta lay out directly in
            the time-column flex; on mobile they stack inside their own column. */}
          <div className="flex w-full flex-col items-start gap-1 layout:contents">
            <span
              className={cn(
                "text-3xl font-extrabold leading-none tracking-tighter tabular-nums layout:text-4xl",
                plateInk,
                cancelled && "line-through decoration-[3px]",
              )}
            >
              {time}
            </span>
            <div className="text-left">
              {/* 019 EARS-2 — the kind · format label row, the canvas card's
                `num` slot on the time plate (NOT a badge of its own):
                «Мастер-класс · гибрид». Kind and format are two parts so each
                axis stays its own value; a long kind title wraps inside the
                plate (EARS-17). Pure catalog copy, so no vocabulary lives in
                the primitive. */}
              {kindLabel || formatLabel ? (
                <div
                  data-event-format-kicker=""
                  className={cn(
                    "mb-1 break-words text-eyebrow font-extrabold uppercase tracking-micro",
                    plateInk,
                  )}
                >
                  {kindLabel ? (
                    <span data-event-kind-label="">{kindLabel}</span>
                  ) : null}
                  {kindLabel && formatLabel ? " · " : null}
                  {formatLabel ? (
                    kindLabel ? (
                      <span data-event-format-label="">{formatLabel}</span>
                    ) : (
                      formatLabel
                    )
                  ) : null}
                </div>
              ) : null}
              <div
                className={cn(
                  "text-eyebrow font-extrabold uppercase tracking-micro",
                  plateInk,
                )}
              >
                {tzLabel}
              </div>
              <div
                className={cn(
                  "mt-1 text-xs font-bold uppercase leading-snug tracking-wide",
                  plateInk,
                )}
              >
                {dateLabel}
              </div>
              {/* 004 EARS-12 — the hybrid venue-local start, its own line. */}
              {venueTimeLabel ? (
                <div
                  data-event-venue-time=""
                  className={cn(
                    "mt-1 text-xs font-bold uppercase leading-snug tracking-wide",
                    plateInk,
                  )}
                >
                  {venueTimeLabel}
                </div>
              ) : null}
              {past && recordingLabel ? (
                <div
                  data-event-recording=""
                  className={cn(
                    "mt-1 text-xs font-bold uppercase leading-snug tracking-wide",
                    plateInk,
                  )}
                >
                  {recordingLabel}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Content. */}
        <div className="px-4 pt-4 pb-[18px] layout:px-8 layout:py-[30px]">
          {/* Kicker + title-hover paint `primary-action` (blue.700 light / #6BB1F7
            dark — the AA link-text token, #270 Primary Button precedent), NOT
            `primary` (blue.500): semantic.json flags blue.500 as fails-AA
            (3.69:1) for text on card surfaces — it is AA only on the pale tint.
            In dark the token IS the canvas accent (#6BB1F7) exactly. */}
          <div className="mb-3 text-xs font-extrabold uppercase tracking-micro text-primary-action">
            {school}
          </div>

          {/* The TITLE is the card's link. Its `::after` stretches over the whole
            root (`after:inset-0`, the root is `relative`), so clicking anywhere on
            the card opens the event page while only ONE anchor exists in the DOM —
            the structure that lets a secondary CTA sit alongside without nesting
            anchors. The focus ring rides the link (keyboard target); hover paints
            via the root `group`. */}
          <h3 className="mb-4 text-lg font-bold leading-snug tracking-tight layout:text-title-lg">
            {navigable && href ? (
              <a
                href={href}
                className={cn(
                  "no-underline outline-none after:absolute after:inset-0 after:content-[''] group-hover:text-primary-action focus-visible:text-primary-action focus-visible:after:shadow-focus",
                  cancelled ? "text-muted-foreground" : "text-card-foreground",
                )}
              >
                {title}
              </a>
            ) : (
              // Non-navigable: the title is the same typographic element with the
              // link removed, not a disabled or `aria-disabled` anchor — a control
              // that announces itself and does nothing is exactly the dead
              // affordance the owner's condition rules out.
              <span
                className={
                  cancelled ? "text-muted-foreground" : "text-card-foreground"
                }
              >
                {title}
              </span>
            )}
          </h3>

          {/* The ONE chip row of the canvas card. Venue (with the offline city
            inside it), НМО, cost in Pul, the sign-up count and the seat state
            are all plain text chips here — the canvas has no second badge row,
            no glyph vocabulary and no separate facts strip. The row sits
            OUTSIDE every state branch on purpose: the sign-up count is required
            «in every card state», so it renders for the scheduled, live,
            registered, sold-out and past card alike and no variant can switch
            it off. Specialty chips (004) share the row. */}
          {hasChipRow ? (
            <div
              data-event-chips=""
              className="mb-5 flex flex-wrap items-center gap-2"
            >
              {venueChipLabel ? (
                <span
                  data-event-city={city ?? undefined}
                  className={CHIP_CLASS}
                >
                  {venueChipLabel}
                </span>
              ) : null}
              {nmoLabel ? (
                <span data-event-nmo="" className={CHIP_CLASS}>
                  {nmoLabel}
                </span>
              ) : null}
              {costLabel ? (
                <span data-event-cost="" className={CHIP_CLASS}>
                  {costLabel}
                </span>
              ) : null}
              {typeof signUpCount === "number" ? (
                <span data-signup-count="" className={CHIP_CLASS}>
                  {/* Label first, count after a colon («Коллег записались:
                    128») — one wording for every number, so no Russian plural
                    agreement is ever needed (#2617). A no-break space keeps the
                    count on the line of its label when a narrow card wraps. */}
                  {signUpLabel
                    ? `${signUpLabel}:\u00a0${signUpCount}`
                    : signUpCount}
                </span>
              ) : null}
              {/* «мест не осталось» is the seat count reaching zero — the same
                chip, re-worded, never a standalone announced element. */}
              {soldOut && soldOutLabel ? (
                <span data-sold-out="" className={CHIP_CLASS}>
                  {soldOutLabel}
                </span>
              ) : null}
              {typeof seatsLeft === "number" && !soldOut ? (
                <span data-event-seats="" className={CHIP_CLASS}>
                  {seatsLeft}
                  {seatsLeftLabel ? ` ${seatsLeftLabel}` : null}
                </span>
              ) : null}
              {specialties.map((chip) => (
                <span key={chip} className={CHIP_CLASS}>
                  {chip}
                </span>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-end justify-between gap-5">
            {speakers.length > 0 ? (
              <p className="min-w-45 text-caption leading-relaxed text-muted-foreground">
                {speakers.map((speaker, i) => (
                  <React.Fragment key={`${speaker.name}-${i}`}>
                    <b className="font-bold text-foreground">{speaker.name}</b>
                    {speaker.org ? ` — ${speaker.org}` : null}
                    {i < speakers.length - 1 ? <br /> : null}
                  </React.Fragment>
                ))}
              </p>
            ) : null}

            {navigable && past && ctaHref && ctaLabel ? (
              <div className="relative z-10">
                <Button asChild size="lg">
                  <a
                    href={ctaHref}
                    tabIndex={
                      singleTabStop && ctaHref === href ? -1 : undefined
                    }
                  >
                    {ctaLabel}
                  </a>
                </Button>
              </div>
            ) : null}
          </div>

          {/* Registered marker — the canvas `registered` variant's «✓ …» line,
            sitting where the canvas CTA row lives (the listing card renders no
            CTA row — the whole card is the link). 13px/800 → text-caption +
            font-extrabold; `role="status"` mirrors the live signal (an
            at-a-glance state, not decoration). AA remap (the #270 precedent —
            canvas colors failing AA on `bg-card` take the card-safe token): the
            canvas paints the whole line green.500 (#009959), which is 3.68:1 on
            the light card — below the 4.5:1 normal-text floor — and the palette
            has no darker AA green. So the LABEL takes AA ink (`text-foreground`)
            and only the decorative ✓ keeps the success hue (`text-success`) —
            it is redundant with the adjacent label (WCAG 1.4.11 exempt). The
            canvas's «Отменить» affordance is feature 005's un-register command —
            not built, so no dead control renders here. */}
          {registered && registeredLabel ? (
            <p
              role="status"
              data-registered-marker=""
              className="mt-4 inline-flex items-center gap-1.5 text-caption font-extrabold text-foreground"
            >
              <span aria-hidden="true" className="text-success">
                ✓
              </span>
              {registeredLabel}
            </p>
          ) : null}

          {/* 006 EARS-6 — room-entry CTA («Войти в эфир»). A SIBLING of the card's
            stretched title link (never nested inside it), lifted above the
            stretched-link overlay with its own stacking context (`relative z-10`)
            so it is the click target here and stays independently keyboard-
            reachable. Rendered only for a registered + `live` event (caller passes
            the hardened `ctaHref` + the catalog label); mirrors the event-page
            enter-room CTA styling (the DS `Button`, filled primary). */}
          {navigable && !past && ctaHref && ctaLabel ? (
            <div className="relative z-10 mt-5">
              <Button asChild size="lg">
                <a href={ctaHref}>{ctaLabel}</a>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    );
  },
);
WebinarCard.displayName = "WebinarCard";

export { WebinarCard };
