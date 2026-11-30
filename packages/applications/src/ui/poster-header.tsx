import type { ReactNode } from "react";

import { Link } from "@ds/design-system/link";

/**
 * The poster header of the application queue's public pages (033 «Подать
 * заявку», 034 «Инвесторам»; the Academy canvases' «Постер-шапка»): the
 * breadcrumb from the Academy home, the path eyebrow with the rotated intake
 * badge, the title, the lead and an optional row under it (034: the investor
 * path).
 */
export function PosterHeader({
  homeHref,
  breadcrumbLabel,
  breadcrumbHome,
  breadcrumbHere,
  eyebrow,
  badge,
  title,
  lead,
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
  children?: ReactNode;
}) {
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
          <span className="inline-block rotate-2 bg-primary-surface-foreground px-3.5 py-2 text-eyebrow font-extrabold uppercase tracking-micro text-header-chip-foreground shadow-header-chip">
            {badge}
          </span>
        </div>
        <h1 className="mt-2.5 text-3xl font-extrabold leading-none tracking-display text-balance text-hero-foreground md:text-4xl">
          {title}
        </h1>
        <p className="mt-5 max-w-panel-lead text-sm font-medium leading-relaxed text-hero-muted md:text-base">
          {lead}
        </p>
        {children}
      </div>
    </div>
  );
}
