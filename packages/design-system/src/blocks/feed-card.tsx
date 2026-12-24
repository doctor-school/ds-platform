"use client";

import * as React from "react";
import type {
  FeedCard as FeedCardData,
  FeedPostCard,
  FeedVideoCard,
} from "@ds/schemas";

import { cn } from "../lib/utils";
import { Avatar } from "../primitives/avatar";
import { Badge } from "../primitives/badge";
import { Card } from "../primitives/card";
import { Skeleton } from "../primitives/skeleton";
import { type FeedProjectCardData, projectEmblem } from "./feed-card-project";
import { useImageFallback } from "./image-fallback";

/**
 * `<FeedCard>` — 048 EARS-13 / EARS-19 (#3516): the ONE shared feed card,
 * built from `design-source/unit-feed-card.dc.html`. It renders from the card
 * object of the public feed contract alone (`FeedCardSchema`, EARS-10); the
 * variant is selected by `card.kind` (and, in later slices, the network
 * members), never by a second component.
 *
 * Slice 1 draws `source` = «академия» / «колонка», `media` = «картинка» /
 * «нет», `partnerMark` = «нет» / «есть» and the skeleton. No duration and no
 * network mark; the canvas `data-link` text underline is a canvas-runtime
 * artefact and is not built (048-design «Academy — rail and card»).
 *
 * Slice 2 (048 EARS-34, #3997) adds the `post` variant — `source` =
 * telegram, `media` = «картинка» / «видео» / «нет» — with the Stage A lead
 * corrections (#3997 comment 6941007863): the source line wraps, never
 * truncates; no partner line; a video without a copied preview takes the plain
 * no-image layout (not the canvas «Превью видео» placeholder); ▶ and ↗ carry
 * U+FE0E so they render as text glyphs, not colour emoji.
 *
 * Slice 3 (048 EARS-49, #4006) adds the VK form of `post` (`source` = vk) and
 * the `video` variant (`source` = «vk-видео»), with the same lead corrections.
 * A VK preview is referenced on VK's servers (048-design «Preview (slice 3)»):
 * it is requested with no referrer, and one that fails to load leaves the card
 * in its no-image layout. Nothing plays inside the card.
 *
 * 030 EARS-11 (#3506) adds the `project` variant, built from
 * `design-source/unit-project-card.dc.html`: the cover or, without one, the
 * two-letter emblem on a tint plate; the kicker «Проект» with the stage badge;
 * the title, the description, the outputs line or the stage note, and the
 * investor line. It is the one card of the Academy catalog and home block.
 *
 * The whole card is ONE link — no nested interactive element (the project card
 * holds a second link beside the first, see `FeedProjectCard`): own cards open
 * in the same tab, a `post` or `video` opens its original in a new tab with
 * `rel="noopener noreferrer"`. The frame presses its offset shadow
 * `shadow-lg` → `shadow-md` on hover and shows `shadow-focus` on keyboard
 * focus.
 */

/** U+FE0E — keeps ▶ / ↗ in text presentation (Stage A correction 4). */
const TEXT_GLYPH = "\uFE0E";

export const FEED_CARD_COPY = {
  kinds: { news: "Новость", column: "Колонка эксперта" },
  /** The news source line (canvas `SRC['академия'].name`). */
  academy: "Академия",
  /** Without a name the partner stays marked, unnamed (024 EARS-16). */
  partner: (name: string | null) =>
    name === null ? "Партнёрский материал" : `Партнёрский материал · ${name}`,
  /** The doctor content card's done mark (canvas `unit-content-card` «✓ Завершено»). */
  done: "✓ Завершено",
  /** The doctor content card's «скоро» badge (canvas `unit-content-card` «Скоро»). */
  soon: "Скоро",
  /** The doctor content card's gate line (canvas `unit-content-card` `gated`). */
  gate: "Смотреть — нужна регистрация →",
  /** The `post` network (canvas `SRC.telegram`): field mark, chip, mark. */
  telegram: {
    net: "Telegram",
    chip: "TG",
    newTab: ", откроется в новой вкладке на площадке Telegram",
  },
  /** The VK `post` (canvas `SRC.vk`). */
  vk: {
    net: "VK",
    chip: "VK",
    newTab: ", откроется в новой вкладке на площадке VK",
  },
  /** The `video` (canvas `SRC['vk-видео']`). */
  vkVideo: {
    net: "VK Видео",
    chip: `VK▶${TEXT_GLYPH}`,
    newTab: ", откроется в новой вкладке на площадке VK Видео",
  },
  /** The `project` variant (030 EARS-11, canvas `unit-project-card`). */
  project: {
    kicker: "Проект",
    badges: { soon: "Скоро", completed: "Завершён" },
    partner: (name: string) => `Партнёр · ${name}`,
  },
} as const;

/**
 * A video duration in whole seconds as `m:ss`, `h:mm:ss` from one hour
 * (048 EARS-34).
 */
export function formatFeedDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const ss = String(totalSeconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * The doctor content card, variant Б «типографская» of
 * `design-source/unit-content-card.dc.html` (018 #1497; first used by the 023
 * school's course list): a metric column (a count and its label), the kicker
 * and scope, the title, the description, a facts line, the done mark, the
 * partner mark and the call to action. Every text is the caller's data or
 * copy; the card prints no number of its own.
 *
 * 018 EARS-2 (#1497) — the state set (canvas `state`): normal, hover and focus;
 * `started` with the caller's `progress` (the bar and its label); `done` (the
 * done mark); `gate` — still the one link, to the caller's `href` (the
 * registration route with its return target; the unit stays route-agnostic),
 * the gate line in place of the call to action; `soon` — no link at all (a
 * «скоро» card leads nowhere, so it is not a dead link): the «Скоро» badge, a
 * dashed frame, no call to action and no hover. No cover-image slot.
 */
export interface FeedContentCardData {
  kind: "content";
  href: string;
  /** «Курс», «Урок» … — the content's kind word. */
  kicker: string;
  /** Where it belongs (the school); null for none. */
  scope: string | null;
  title: string;
  description: string | null;
  /** The metric column: a count and its word («18» «уроков»). */
  metric: { value: string; label: string };
  /** Extra facts in one line, joined with « · ». */
  facts: readonly string[];
  /**
   * The viewer's state; null for the normal card (a guest with access, or not
   * started). `gate` — the viewer must register first; `soon` — announced,
   * not open yet.
   */
  state: "done" | "started" | "gate" | "soon" | null;
  /**
   * The progress of a `started` card: the bar's value in percent (held within
   * 0–100) and its label («Вы прошли 40%»), both computed by the caller.
   * Without it a started card draws no bar.
   */
  progress?: { value: number; label: string } | null;
  /**
   * The counter line in the footer, before the partner mark («Уже записались
   * 37 ортопедов», canvas `counter`), composed by the caller; hidden on a
   * «скоро» card. Without it the card draws no counter.
   */
  counter?: string | null;
  partner: { name: string } | null;
  cta: string;
  /**
   * Canvas `featured` (its `large` size): the lead card of a block — from the
   * `layout` breakpoint a wider metric column (200px), a larger metric and
   * title and roomier padding. Below it the canvas draws the normal size, so
   * the phone card is unchanged. Absent or false — the normal size.
   */
  featured?: boolean;
}

/**
 * The doctor content row, variant В «строка» of
 * `design-source/unit-content-card.dc.html` (023 school's over-six list): the
 * kicker, the title, one meta line and the arrow. Every text is the caller's.
 */
export interface FeedContentRowData {
  kind: "content-row";
  href: string;
  kicker: string;
  title: string;
  /** One meta line («6 уроков»). */
  meta: string;
}

const MSK = "Europe/Moscow";
const MSK_DAY_MONTH = new Intl.DateTimeFormat("ru-RU", {
  timeZone: MSK,
  day: "numeric",
  month: "long",
});
const MSK_YEAR = new Intl.DateTimeFormat("ru-RU", {
  timeZone: MSK,
  year: "numeric",
});

/**
 * The card date (Lead decision 10): day + month in Moscow time, the year
 * appended when it is not the current Moscow year — «19 августа»,
 * «4 марта 2025».
 */
export function formatFeedCardDate(
  isoInstant: string,
  now: Date = new Date(),
): string {
  const at = new Date(isoInstant);
  const dayMonth = MSK_DAY_MONTH.format(at);
  const year = MSK_YEAR.format(at);
  return year === MSK_YEAR.format(now) ? dayMonth : `${dayMonth} ${year}`;
}

/** Canvas initials: dots dropped, the first letters of the first two words. */
function initialsOf(name: string): string {
  return name
    .replace(/\./g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

/**
 * The card frame shared by the card and its placeholder (and, later, the
 * doctor variant): the `Card` primitive with the offset shadow lifted onto
 * the outer element, as the canvas draws it.
 */
function FeedCardFrame({ children }: { children: React.ReactNode }) {
  return (
    <Card className="block overflow-hidden p-0 shadow-none">{children}</Card>
  );
}

/** Body height of the canvas card (264px) — the title clamp is sized to it. */
const BODY = "flex h-66 flex-col gap-3 overflow-hidden p-4";

export interface FeedCardProps {
  /** One card of the public feed page (`FeedCardSchema`), or a doctor content card or row. */
  card:
    | FeedCardData
    | FeedContentCardData
    | FeedContentRowData
    | FeedProjectCardData;
  /** «Now» for the year rule; injectable for tests. */
  now?: Date | undefined;
  /**
   * The Academy logo mark drawn in the news source avatar (canvas
   * `assets/ds-logo-icon.svg`); host-supplied like every brand asset.
   */
  logo?: React.ReactNode;
  /**
   * The link element of the host's router for both links of a project card; a
   * plain `<a>` without it.
   */
  linkComponent?: React.ElementType<React.ComponentProps<"a">> | undefined;
  className?: string | undefined;
}

export function FeedCard({
  card,
  now,
  logo,
  linkComponent,
  className,
}: FeedCardProps) {
  if (card.kind === "content") {
    return <FeedContentCard card={card} className={className} />;
  }
  if (card.kind === "content-row") {
    return <FeedContentRow card={card} className={className} />;
  }
  if (card.kind === "project") {
    return (
      <FeedProjectCard
        card={card}
        linkComponent={linkComponent}
        className={className}
      />
    );
  }
  const link = cn(
    "relative block text-inherit no-underline shadow-lg transition-shadow duration-150 hover:shadow-md focus-visible:shadow-focus focus-visible:outline-none",
    className,
  );
  if (card.kind === "post" || card.kind === "video") {
    return (
      <FeedNetworkCardView card={card} now={now} logo={logo} link={link} />
    );
  }

  const isNews = card.kind === "news";
  const kindMark = FEED_CARD_COPY.kinds[card.kind];
  const sourceName = isNews ? FEED_CARD_COPY.academy : card.source.name;
  // Canvas clamp math: 148px of text room − the kind mark 36 − the partner
  // mark 34, over a 23px title line → 4 lines, 3 with a partner.
  const clamp = card.partner ? "line-clamp-3" : "line-clamp-4";

  return (
    <a href={card.href} className={link}>
      <FeedCardFrame>
        <div className={MEDIA}>
          {card.image ? (
            <FeedCardImage url={card.image.url} />
          ) : (
            <FeedCardFieldMark mark={kindMark} />
          )}
        </div>

        <div className={BODY}>
          <div className="flex min-w-0 items-center gap-2">
            {isNews ? (
              <FeedCardLogoAvatar logo={logo} />
            ) : (
              <Avatar
                variant="tint"
                aria-hidden="true"
                data-feed-card-avatar="initials"
                className="shrink-0"
              >
                {initialsOf(card.source.name)}
              </Avatar>
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              {sourceName}
            </span>
          </div>

          <div className="flex">
            <Badge variant="label">{kindMark}</Badge>
          </div>

          <div
            className={cn(
              "text-lg leading-title font-bold tracking-title wrap-break-word text-pretty text-foreground",
              clamp,
            )}
          >
            {card.title}
          </div>

          <div className="mt-auto flex flex-col gap-2">
            {card.partner ? (
              <div className="border-t border-hairline pt-2 text-xs leading-label font-semibold text-muted-foreground">
                {FEED_CARD_COPY.partner(card.partner.name)}
              </div>
            ) : null}
            <div className="text-sm leading-label font-semibold text-muted-foreground">
              <span>{formatFeedCardDate(card.publishedAt, now)}</span>
            </div>
          </div>
        </div>
      </FeedCardFrame>
    </a>
  );
}

/**
 * Variant Б: the metric column beside the body from the `layout` breakpoint
 * (the canvas `m` switch, 900px), stacked above it below; below it the card
 * has no frame — no border and no offset shadow (canvas `border:0;box-shadow:none`).
 */
function FeedContentCard({
  card,
  className,
}: {
  card: FeedContentCardData;
  className?: string | undefined;
}) {
  const soon = card.state === "soon";
  const gate = card.state === "gate";
  // Canvas `size === 'large'` (desktop only; the `m` phone values ignore it).
  const featured = card.featured === true;
  const progress =
    card.state === "started" && card.progress ? card.progress : null;
  const hasCta = !soon && !gate;
  // Canvas `hasCounter`: the caller's counter, never on a «скоро» card.
  const counter = !soon && card.counter ? card.counter : null;
  const body = (
    <>
      <div
        className={cn(
          "flex items-baseline gap-3 bg-tint px-4 py-3 layout:flex-none layout:flex-col layout:justify-center layout:gap-2 layout:border-r-2",
          // Canvas `cols` 200px / 150px and `metricColStyle` padding 26px 22px / 20px 18px.
          featured
            ? "layout:w-50 layout:px-5.5 layout:py-6.5"
            : "layout:w-36 layout:px-4 layout:py-5",
          // Canvas `metricColStyle`: a «скоро» card drops the column rule.
          soon ? "layout:border-transparent" : "layout:border-border",
        )}
      >
        {/* Canvas `metricSize` 42px featured / 32px normal: the one nearest
            token, `text-3xl` (40px), serves both. */}
        <span className="text-3xl leading-none font-extrabold tracking-tight text-tint-foreground tabular-nums">
          {card.metric.value}
        </span>
        <span className="text-eyebrow font-extrabold tracking-eyebrow text-tint-foreground uppercase">
          {card.metric.label}
        </span>
      </div>
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-3 p-4",
          // Canvas `bodyPad` 26px 30px / 20px 24px.
          featured ? "layout:px-7.5 layout:py-6.5" : "layout:px-6 layout:py-5",
        )}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={cn(
              "font-extrabold tracking-eyebrow uppercase",
              // Canvas `kickerColor`: faint on a «скоро» card.
              soon ? "text-faint" : "text-primary-action",
            )}
          >
            {card.kicker}
          </span>
          {card.scope ? (
            <span className="font-bold text-faint">· {card.scope}</span>
          ) : null}
          {soon ? <Badge variant="label">{FEED_CARD_COPY.soon}</Badge> : null}
          {card.state === "done" ? (
            <span className="ml-auto text-sm font-extrabold whitespace-nowrap text-success-text">
              {FEED_CARD_COPY.done}
            </span>
          ) : null}
        </div>
        <div
          data-feed-card-title=""
          className={cn(
            "text-lg leading-title font-extrabold tracking-tight text-pretty text-foreground",
            // Canvas `titleSize` 24px on the featured card from `layout`.
            featured && "layout:text-title-lg",
            !soon && "group-hover:text-primary-action",
          )}
        >
          {card.title}
        </div>
        {card.description ? (
          <p className="m-0 max-w-prose text-sm text-muted-foreground">
            {card.description}
          </p>
        ) : null}
        {card.facts.length > 0 ? (
          <div className="text-sm font-bold text-tint-foreground">
            {card.facts.join(" · ")}
          </div>
        ) : null}
        {progress ? (
          <div className="flex flex-col gap-2 pt-1">
            <div
              aria-hidden="true"
              data-feed-card-progress=""
              // Canvas `trackBg`: section light, white 8% over the card dark.
              className="h-2 border border-hairline bg-section dark:bg-foreground/8"
            >
              <div
                // Canvas `accent` fill: #2D84F2 light / #6BB1F7 dark.
                className="h-full bg-info"
                style={{
                  width: `${Math.max(0, Math.min(100, progress.value))}%`,
                }}
              />
            </div>
            <span className="text-xs font-bold text-muted-foreground">
              {progress.label}
            </span>
          </div>
        ) : null}
        {counter || card.partner || hasCta ? (
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-2">
            {counter ? (
              <span
                data-feed-card-counter=""
                className="text-xs font-extrabold text-success-text"
              >
                {counter}
              </span>
            ) : null}
            {card.partner ? (
              <span className="border border-hairline px-2 py-1 text-xs font-extrabold tracking-wide text-faint uppercase">
                {FEED_CARD_COPY.partner(card.partner.name)}
              </span>
            ) : null}
            {hasCta ? (
              <span className="ml-auto text-sm font-extrabold whitespace-nowrap text-primary-action underline decoration-2 underline-offset-4">
                {card.cta}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {gate ? (
        // Canvas `gated`: the full-width strip under both columns, a 2px rule —
        // hairline on a phone, the frame colour from the layout breakpoint.
        <div
          data-feed-card-gate=""
          className="flex w-full items-center gap-2.5 border-t-2 border-hairline bg-tint px-4 py-3 text-caption font-extrabold text-tint-foreground group-hover:underline group-hover:underline-offset-3 layout:border-border layout:px-4.5"
        >
          <span aria-hidden="true">🔒</span>
          {FEED_CARD_COPY.gate}
        </div>
      ) : null}
    </>
  );

  if (soon) {
    // A «скоро» card leads nowhere yet: no link, no hover, no focus stop
    // (canvas `soonBorder`: a dashed frame, no offset shadow).
    return (
      <div
        data-feed-card="content"
        className={cn(
          "flex flex-col border-0 border-border bg-card shadow-none layout:flex-row layout:border-2 layout:border-dashed layout:border-faint",
          className,
        )}
      >
        {body}
      </div>
    );
  }
  return (
    <a
      href={card.href}
      data-feed-card="content"
      className={cn(
        "group flex flex-col border-0 border-border bg-card text-inherit no-underline shadow-none transition duration-150 focus-visible:shadow-focus focus-visible:outline-none layout:flex-row layout:border-2 layout:shadow-lg layout:hover:translate-x-px layout:hover:translate-y-px layout:hover:shadow-md",
        gate && "layout:flex-wrap",
        className,
      )}
    >
      {body}
    </a>
  );
}

/**
 * Variant В: one row, the whole row the link. On a phone rows are separated by
 * a hairline; from the `layout` breakpoint each row is framed (canvas `vRow`).
 */
function FeedContentRow({
  card,
  className,
}: {
  card: FeedContentRowData;
  className?: string | undefined;
}) {
  return (
    <a
      href={card.href}
      data-feed-card="content-row"
      className={cn(
        "group flex items-center gap-3.5 border-b border-hairline bg-card px-3.5 py-3 text-inherit no-underline transition-colors duration-150 hover:bg-section focus-visible:shadow-focus focus-visible:outline-none layout:border-2 layout:border-border layout:px-4.5",
        className,
      )}
    >
      <span className="w-20 flex-none text-eyebrow font-extrabold tracking-eyebrow text-primary-action uppercase">
        {card.kicker}
      </span>
      <span className="min-w-0 flex-1 text-sm leading-snug font-bold tracking-tight text-foreground group-hover:text-primary-action group-hover:underline group-hover:underline-offset-4">
        {card.title}
      </span>
      <span className="flex-none text-xs font-bold whitespace-nowrap text-faint tabular-nums">
        {card.meta}
      </span>
      <span
        aria-hidden="true"
        className="flex-none text-sm font-extrabold text-primary-action"
      >
        →
      </span>
    </a>
  );
}

/**
 * The project variant (canvas `unit-project-card`): the bordered card with the
 * offset shadow, pressed on hover; the media plate 16/9 above the body.
 *
 * The frame is a container with up to two sibling links (030 EARS-11, 032
 * EARS-24): the title, whose `::after` covers the card with its border, and the
 * partner's name, positioned after it and so above that area. The frame shows
 * the focus ring of the title link, as it did when it was that link.
 */
function FeedProjectCard({
  card,
  linkComponent: CardLink = "a",
  className,
}: {
  card: FeedProjectCardData;
  linkComponent: FeedCardProps["linkComponent"];
  className?: string | undefined;
}) {
  const copy = FEED_CARD_COPY.project;
  const soon = card.stage === "soon";
  const badge = card.stage === "running" ? null : copy.badges[card.stage];
  const line = soon
    ? (card.stageNote ?? "")
    : card.outputs.map((o) => o.toLocaleLowerCase("ru")).join(" · ");
  return (
    <div
      data-feed-card="project"
      className={cn(
        "relative flex h-full flex-col border-2 border-border bg-card shadow-lg transition duration-150 hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-md has-[[data-project-card-link]:focus-visible]:shadow-focus",
        className,
      )}
    >
      {card.coverUrl ? (
        <div className="relative aspect-video flex-none overflow-hidden border-b-2 border-border bg-hero">
          <FeedCardImage url={card.coverUrl} />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="flex aspect-video flex-none items-center justify-center border-b-2 border-border bg-tint"
        >
          <span
            data-project-card-emblem=""
            aria-hidden="true"
            className="text-4xl font-extrabold tracking-display text-primary-action"
          >
            {projectEmblem(card.title)}
          </span>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 px-5 pt-4 pb-5">
        <div className="flex min-h-7 flex-wrap items-center gap-2.5">
          <span className="text-eyebrow font-extrabold tracking-micro text-primary-action uppercase">
            {copy.kicker}
          </span>
          {badge ? <Badge variant="label">{badge}</Badge> : null}
        </div>
        <div
          lang="ru"
          className="text-lg leading-tight font-extrabold tracking-title wrap-break-word text-balance hyphens-auto text-foreground"
        >
          {/* A block: inside an inline link the browser breaks and hyphenates
              the balanced lines differently than those of the bare title. */}
          <CardLink
            href={card.href}
            data-project-card-link=""
            className="block text-inherit no-underline after:absolute after:-inset-0.5 focus-visible:outline-none"
          >
            {card.title}
          </CardLink>
        </div>
        {card.description ? (
          <div className="line-clamp-3 text-chip leading-prose text-muted-foreground">
            {card.description}
          </div>
        ) : null}
        <div className="mt-auto flex flex-col gap-2 pt-3">
          {line ? (
            <span
              className={cn(
                "text-caption font-bold wrap-break-word",
                soon ? "text-muted-foreground" : "text-primary-action",
              )}
            >
              {line}
            </span>
          ) : null}
          {card.partnerName ? (
            <span className="inline-flex min-w-0 items-center gap-2 border-t border-hairline pt-2">
              <span
                aria-hidden="true"
                className="inline-flex size-5 flex-none items-center justify-center border-2 border-border bg-card text-2xs font-extrabold text-foreground"
              >
                {card.partnerName.charAt(0)}
              </span>
              {card.partnerHref ? (
                // The link truncates itself: inside a truncated line its focus
                // ring would be cut off. Its padding widens the target only.
                <span className="flex min-w-0 text-eyebrow font-extrabold tracking-micro text-muted-foreground uppercase">
                  <span className="flex-none whitespace-pre">
                    {copy.partner("")}
                  </span>
                  <CardLink
                    href={card.partnerHref}
                    data-project-card-partner=""
                    className="relative -my-1 truncate py-1 text-inherit no-underline hover:text-primary-action hover:underline hover:underline-offset-4 focus-visible:shadow-focus focus-visible:outline-none"
                  >
                    {card.partnerName}
                  </CardLink>
                </span>
              ) : (
                <span className="truncate text-eyebrow font-extrabold tracking-micro text-muted-foreground uppercase">
                  {copy.partner(card.partnerName)}
                </span>
              )}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const MEDIA =
  "relative aspect-video overflow-hidden border-b-2 border-border bg-section";

function FeedCardImage({
  url,
  referenced = false,
  ...imageProps
}: {
  url: string;
  /** A preview on the platform's servers (VK): no referrer. */
  referenced?: boolean;
} & Partial<ReturnType<typeof useImageFallback>["imageProps"]>) {
  return (
    <img
      {...imageProps}
      src={url}
      alt=""
      referrerPolicy={referenced ? "no-referrer" : undefined}
      className="absolute inset-0 block size-full object-cover"
    />
  );
}

/** The no-image layout: the field mark set large at the bottom-left. */
function FeedCardFieldMark({ mark }: { mark: string }) {
  return (
    <div
      data-feed-card-media="none"
      className="absolute inset-0 flex items-end p-4"
    >
      <span className="text-3xl leading-none font-extrabold tracking-display text-balance text-primary-action">
        {mark}
      </span>
    </div>
  );
}

function FeedCardLogoAvatar({ logo }: { logo: React.ReactNode }) {
  return (
    <Avatar
      variant="tint"
      aria-hidden="true"
      data-feed-card-avatar="logo"
      className="shrink-0"
    >
      <span className="flex size-3/5 items-center justify-center [&>*]:size-full [&>*]:object-contain">
        {logo}
      </span>
    </Avatar>
  );
}

/**
 * The network variants: `post` (canvas `source` = telegram / vk) and `video`
 * (canvas `source` = «vk-видео»). Canvas clamp math: 148px of text room (no
 * kind mark, never a partner) over a 24px post line or a 23px title line → 6.
 */
function FeedNetworkCardView({
  card,
  now,
  logo,
  link,
}: {
  card: FeedPostCard | FeedVideoCard;
  now: Date | undefined;
  logo: React.ReactNode;
  link: string;
}) {
  const copy =
    card.kind === "video"
      ? FEED_CARD_COPY.vkVideo
      : card.source.platform === "vk"
        ? FEED_CARD_COPY.vk
        : FEED_CARD_COPY.telegram;
  // EARS-49 — a referenced VK preview that fails to load: the no-image layout.
  const referenced = card.source.platform === "vk";
  const { broken, imageProps } = useImageFallback(
    referenced ? (card.image?.url ?? null) : null,
  );
  const image = broken ? null : card.image;
  return (
    <a
      href={card.href}
      target="_blank"
      rel="noopener noreferrer"
      className={link}
    >
      <FeedCardFrame>
        <div className={MEDIA}>
          {image ? (
            <>
              <FeedCardImage
                url={image.url}
                referenced={referenced}
                {...(referenced ? imageProps : {})}
              />
              {card.duration !== null ? (
                <>
                  <span
                    aria-hidden="true"
                    data-feed-card-play=""
                    className="absolute top-1/2 left-1/2 flex size-12 -translate-1/2 items-center justify-center bg-foreground text-lead text-background shadow-btn"
                  >
                    {`▶${TEXT_GLYPH}`}
                  </span>
                  <span
                    data-feed-card-duration=""
                    className="absolute right-2 bottom-2 bg-foreground px-1.5 py-0.5 text-xs font-bold text-background tabular-nums"
                  >
                    {formatFeedDuration(card.duration)}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <FeedCardFieldMark mark={copy.net} />
          )}
        </div>

        <div className={BODY}>
          <div className="flex min-w-0 items-center gap-2">
            <FeedCardLogoAvatar logo={logo} />
            <span className="min-w-0 flex-1 text-sm font-semibold wrap-break-word text-foreground">
              {card.source.name}
            </span>
            <span
              role="img"
              aria-label={copy.net}
              title={copy.net}
              className="shrink-0 border-2 border-border px-1 py-px text-eyebrow leading-label font-extrabold tracking-wide text-foreground"
            >
              {copy.chip}
            </span>
          </div>

          {card.kind === "video" ? (
            <div className="line-clamp-6 text-lg leading-title font-bold tracking-title wrap-break-word text-pretty text-foreground">
              {card.title}
            </div>
          ) : card.text ? (
            <div
              data-feed-card-text=""
              className="line-clamp-6 text-base leading-normal wrap-break-word text-pretty text-foreground"
            >
              {card.text}
            </div>
          ) : null}

          <div className="mt-auto flex items-center justify-between gap-2 text-sm leading-label font-semibold text-muted-foreground">
            <span>{formatFeedCardDate(card.publishedAt, now)}</span>
            <span
              data-feed-card-external=""
              className="font-bold text-foreground"
            >
              <span aria-hidden="true">{`${copy.net} ↗${TEXT_GLYPH}`}</span>
              <span className="sr-only">{copy.newTab}</span>
            </span>
          </div>
        </div>
      </FeedCardFrame>
    </a>
  );
}

/**
 * The placeholder card (canvas `skeleton`) — decorative, no link. `kind:
 * "project"` draws the project card's placeholder (canvas
 * `unit-project-card` `skeleton`).
 */
export function FeedCardSkeleton({
  className,
  kind,
}: {
  className?: string;
  kind?: "project";
}) {
  if (kind === "project") {
    return (
      <div
        aria-hidden="true"
        data-project-card-skeleton=""
        className={cn(
          "flex h-full flex-col border-2 border-border bg-card shadow-lg",
          className,
        )}
      >
        <div className="aspect-video flex-none border-b-2 border-border">
          <Skeleton className="size-full" />
        </div>
        <div className="flex flex-1 flex-col gap-3 px-5 pt-4 pb-5">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-6 w-4/5" />
          <Skeleton className="h-4" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="mt-auto h-4 w-2/5" />
        </div>
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      data-feed-card-skeleton=""
      className={cn("shadow-lg", className)}
    >
      <FeedCardFrame>
        <div className="aspect-video border-b-2 border-border">
          <Skeleton className="size-full" />
        </div>
        <div className={BODY}>
          <div className="flex items-center gap-2">
            <Skeleton className="size-10 shrink-0" />
            <Skeleton className="h-4 w-7/12" />
          </div>
          <Skeleton className="h-6 w-2/5" />
          <Skeleton className="h-5" />
          <Skeleton className="h-5 w-4/5" />
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="mt-auto h-4 w-1/3" />
        </div>
      </FeedCardFrame>
    </div>
  );
}
