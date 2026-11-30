import type { ReactNode } from "react";

import { Link } from "@ds/design-system/link";

/**
 * The poster header of the application queue's public pages (033 «Подать
 * заявку», 034 «Инвесторам»; the Academy canvases' «Постер-шапка»): the
 * breadcrumb from the Academy home, the path eyebrow with the rotated intake
 * badge, the title, the lead and an optional row under it (034: the investor
 * path).
 *
 * Each canvas sizes its own title and lead, so `sizing` picks the page's
 * mapping onto the type and container tokens: `apply` — 033
 * `academy-apply.dc.html:26–29`; `investors` — 034 `academy-invest.dc.html:26–29`
 * (title `clamp(2xl, 5.5vw, 4xl)`, lead `clamp(body-compact, 2vw, lead)` in
 * 680px, chip padding `space-2 space-3`, lead margin `space-4`).
 */
const SIZING = {
  apply: {
    chip: "px-3.5",
    title: "text-3xl md:text-4xl",
    lead: "mt-5 max-w-panel-lead text-sm md:text-base",
  },
  investors: {
    chip: "px-3",
    title: "text-2xl md:text-3xl lg:text-4xl",
    lead: "mt-4 max-w-2xl text-body-compact md:text-lead",
  },
} as const;

export function PosterHeader({
  homeHref,
  breadcrumbLabel,
  breadcrumbHome,
  breadcrumbHere,
  eyebrow,
  badge,
  title,
  lead,
  sizing = "apply",
  children,
}: {
  homeHref: string;
  breadcrumbLabel: string;
  breadcrumbHome: string;
  breadcrumbHere: string;
  eyebrow: string;
  badge: string;
  title: string;
  lead: string;
  sizing?: keyof typeof SIZING;
  children?: ReactNode;
}) {
  const size = SIZING[sizing];
  return (
    <div className="bg-hero px-gutter pb-12 pt-8 md:pb-16 md:pt-12">
      <div className="mx-auto max-w-content">
        <nav
          aria-label={breadcrumbLabel}
          className="mb-5 text-caption font-bold md:mb-7"
        >
          <Link
            href={homeHref}
            variant="inline"
            className="text-blue-200 underline-offset-4"
          >
            {breadcrumbHome}
          </Link>
          <span aria-hidden="true" className="mx-2 text-header-hairline">
            /
          </span>
          <span className="text-hero-muted">{breadcrumbHere}</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <p className="text-xs font-extrabold uppercase tracking-eyebrow text-hero-muted">
            {eyebrow}
          </p>
          <span
            className={`inline-block rotate-2 bg-primary-surface-foreground ${size.chip} py-2 text-eyebrow font-extrabold uppercase tracking-micro text-header-chip-foreground shadow-header-chip`}
          >
            {badge}
          </span>
        </div>
        <h1
          className={`mt-2.5 ${size.title} font-extrabold leading-none tracking-display text-balance text-hero-foreground`}
        >
          {title}
        </h1>
        <p
          className={`${size.lead} font-medium leading-relaxed text-hero-muted`}
        >
          {lead}
        </p>
        {children}
      </div>
    </div>
  );
}
