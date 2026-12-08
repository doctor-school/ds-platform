import type { ReactNode } from "react";

import { cn } from "@ds/design-system/lib/utils";
import { Link } from "@ds/design-system/link";

import { investorsCopy as copy } from "../investors-copy";
import { InvestorRequest } from "./investor-request";
import { PosterHeader } from "./poster-header";

export interface InvestorsPageProps {
  /** The Academy home — the breadcrumb's first step. */
  homeHref: string;
  /** The SmartCaptcha site key; absent — no challenge (the dev stand). */
  botProtectionSiteKey?: string | undefined;
  /** The bot-protection notice the route renders under the form. */
  disclosure?: ReactNode;
}

/** A canvas section: the eyebrow heading with its rule, then the block. */
function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="mt-section-sm md:mt-section"
    >
      <div className="mb-4 flex items-baseline gap-4">
        <h2
          id={`${id}-title`}
          className="whitespace-nowrap text-xs font-extrabold uppercase tracking-eyebrow text-foreground"
        >
          {title}
        </h2>
        <span
          aria-hidden="true"
          className="flex-1 border-t-2 border-foreground"
        />
      </div>
      {children}
    </section>
  );
}

/**
 * 034 EARS-1, EARS-3, EARS-13 — «Инвесторам» (`academy.doctor.school/investors`),
 * built from the owner's Stage A canvas `design-source/academy-invest.dc.html`
 * at «Объём» = «срез 1», «Заявка» = А, «Вход» = гость: the poster header with
 * the investor path at «понял модель», «Как это работает», «Что получает
 * инвестор», «Как оформляются отношения» and «Следующий шаг» with the one
 * «Обсудить проект» form. Slice 1 shows no marketplace, no product card, no
 * audience figure, no organisation account, no cabinet entry, no «Скачать КП»
 * and promises no payment on the platform. «Следующий шаг» carries the one
 * onward link — «Во что инвестировать — Проекты» to the Academy's `/projects`
 * (EARS-11, the canvas slice-1 branch); no partners catalog, «Документы и
 * лицензия» or cabinet link. Below `md` every block stacks — the canvas «m» layout.
 */
export function InvestorsPage({
  homeHref,
  botProtectionSiteKey,
  disclosure,
}: InvestorsPageProps) {
  const h = copy.header;
  return (
    <div className="bg-background pb-section-sm text-foreground md:pb-section">
      <PosterHeader
        sizing="investors"
        homeHref={homeHref}
        breadcrumbLabel={h.breadcrumbLabel}
        breadcrumbHome={h.breadcrumbHome}
        breadcrumbHere={h.breadcrumbHere}
        eyebrow={h.eyebrow}
        badge={h.open}
        title={h.title}
        lead={h.lead}
      >
        <ol
          aria-label={h.pathLabel}
          className="mt-7 flex flex-wrap items-center gap-2"
        >
          {h.path.map((step, i) => {
            const here = i === h.pathCurrent;
            return (
              <li key={step} className="flex items-center gap-2">
                <span
                  aria-current={here ? "step" : undefined}
                  className={cn(
                    "inline-block px-3 py-1.5 text-eyebrow font-extrabold uppercase tracking-micro",
                    here
                      ? "bg-primary-surface-foreground text-header-chip-foreground shadow-header-chip"
                      : "border-2 border-header-hairline text-hero-muted",
                  )}
                >
                  {here ? `${step}${h.here}` : step}
                </span>
                {i < h.path.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className="text-xs font-extrabold text-hero-muted opacity-80"
                  >
                    →
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </PosterHeader>

      <div className="px-gutter">
        <div className="mx-auto max-w-content min-w-0">
          <Section id="investors-how" title={copy.how.title}>
            <ol className="flex flex-col gap-4 layout:grid layout:grid-cols-3 layout:gap-6">
              {copy.how.steps.map((step, i) => (
                <li
                  key={step.title}
                  className="flex flex-col gap-2.5 border-2 border-border bg-card p-6 shadow-lg"
                >
                  <span
                    aria-hidden="true"
                    className="text-title-xl font-extrabold tabular-nums tracking-display text-primary-action"
                  >
                    {i + 1}
                  </span>
                  <h3 className="text-lead font-extrabold leading-tight tracking-tight text-foreground">
                    {step.title}
                  </h3>
                  <p className="text-chip leading-assurance text-muted-foreground">
                    {step.text}
                  </p>
                </li>
              ))}
            </ol>
            <p className="mt-6 border-y border-hairline px-1 py-3 text-chip font-bold text-muted-foreground">
              {copy.how.terms}
            </p>
          </Section>

          <Section id="investors-gains" title={copy.gains.title}>
            <ul className="grid grid-cols-2 gap-5 layout:grid-cols-4 layout:gap-6">
              {copy.gains.items.map((g) => (
                <li
                  key={g.title}
                  className="flex min-w-0 flex-col gap-2 border-t-2 border-foreground px-1 pb-1 pt-4"
                >
                  <h3 className="text-reading font-extrabold leading-tight tracking-tight text-foreground">
                    {g.title}
                  </h3>
                  <p className="text-caption leading-assurance text-muted-foreground">
                    {g.text}
                  </p>
                </li>
              ))}
            </ul>
          </Section>

          <Section id="investors-deal" title={copy.deal.title}>
            <div className="flex flex-col gap-5 layout:flex-row layout:flex-wrap layout:items-center layout:justify-between layout:gap-8">
              <p className="max-w-xl text-body-compact leading-reading-list text-muted-foreground">
                {copy.deal.text}
              </p>
              <ul
                aria-label={copy.deal.ledgerLabel}
                className="flex flex-wrap items-center gap-2.5"
              >
                {copy.deal.ledger.map((step) => (
                  <li
                    key={step}
                    className="inline-block bg-tint px-3 py-2 text-xs font-extrabold uppercase tracking-micro text-tint-foreground"
                  >
                    {step}
                  </li>
                ))}
              </ul>
            </div>
          </Section>

          <Section id="investors-next" title={copy.next.title}>
            <div className="flex flex-wrap items-start justify-between gap-6 border-2 border-border bg-card p-5 shadow-lg md:gap-12 md:p-10">
              <div className="min-w-0 grow-5 basis-60">
                <h3 className="text-xl font-extrabold tracking-tight text-foreground">
                  {copy.next.heading}
                </h3>
                <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
                  {copy.next.lead}
                </p>
                <p className="mt-4 text-caption font-bold text-faint">
                  {copy.next.projectsLead}
                  <Link href={copy.next.projectsHref} variant="inline">
                    {copy.next.projectsLink}
                  </Link>
                </p>
              </div>
              <div className="min-w-0 grow-7 basis-72">
                <InvestorRequest
                  botProtectionSiteKey={botProtectionSiteKey}
                  disclosure={disclosure}
                />
              </div>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
