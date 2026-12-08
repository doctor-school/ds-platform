import * as React from "react";

import { Button } from "../primitives/button";
import { Container } from "../primitives/container";

/**
 * `<ProjectEntry>` — 030 EARS-16 / EARS-21 (#3507): the block «Войти в
 * проект» of the Academy project page, built from
 * `design-source/academy-project.dc.html` (canvas `sought` задано / пусто).
 *
 * The expert card «Место в команде открыто» leads to the 033 application page
 * and, when the project's «Кого ищет проект» is set, reads «Проект ищет
 * <text>.» with the stored text verbatim; the investor card «Обсудить участие
 * в проекте» leads to the 034 investor page. Nothing else: no dashboard, no
 * project number, no team block and no expert page link (EARS-16).
 *
 * No `"use client"`: server-safe.
 */

export const PROJECT_ENTRY_COPY = {
  heading: "Войти в проект",
  expertKicker: "Экспертам",
  expertTitle: "Место в команде открыто",
  expertAction: "Зайти как эксперт — подать заявку",
  investorKicker: "Инвесторам",
  investorTitle: "Обсудить участие в проекте",
  investorText:
    "Как устроено участие и что получает инвестор — в разделе «Инвесторам».",
  investorAction: "Обсудить проект",
} as const;

/** EARS-21 — «Проект ищет <text>.», or `null` when the field is empty. */
export function projectSoughtLine(soughtExpert: string | null): string | null {
  return soughtExpert ? `Проект ищет ${soughtExpert}.` : null;
}

export interface ProjectEntryProps {
  /** The project's «Кого ищет проект» (030 EARS-21), `null` when empty. */
  soughtExpert: string | null;
  /** The 033 «Подать заявку» page. */
  applyHref: string;
  /** The 034 «Инвесторам» page. */
  investorsHref: string;
}

const KICKER = "mb-3 text-xs font-extrabold tracking-eyebrow uppercase";
const TITLE =
  "text-xl leading-title font-extrabold tracking-display layout:text-2xl";
const TEXT = "mt-3 text-body-compact leading-assurance";
const CARD = "flex min-w-0 flex-col p-6 layout:p-8";

export function ProjectEntry({
  soughtExpert,
  applyHref,
  investorsHref,
}: ProjectEntryProps) {
  const sought = projectSoughtLine(soughtExpert);
  return (
    <section
      aria-labelledby="project-entry-heading"
      data-project-entry=""
      className="mt-12 bg-hero py-10 layout:mt-16 layout:py-16"
    >
      <Container className="min-w-0">
        <h2
          id="project-entry-heading"
          className="mb-6 text-2xl leading-display font-extrabold tracking-display text-hero-foreground layout:mb-8 layout:text-3xl"
        >
          {PROJECT_ENTRY_COPY.heading}
        </h2>
        <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 layout:gap-6">
          <div
            data-project-entry-card="expert"
            className={`${CARD} bg-card shadow-header-chip`}
          >
            <div className={`${KICKER} text-primary-action`}>
              {PROJECT_ENTRY_COPY.expertKicker}
            </div>
            <h3 className={`${TITLE} text-foreground`}>
              {PROJECT_ENTRY_COPY.expertTitle}
            </h3>
            {sought ? (
              <p
                data-project-sought=""
                className={`${TEXT} wrap-break-word text-muted-foreground`}
              >
                {sought}
              </p>
            ) : null}
            <div className="mt-auto pt-6">
              <Button asChild className="max-w-full whitespace-normal text-left">
                <a href={applyHref}>{PROJECT_ENTRY_COPY.expertAction}</a>
              </Button>
            </div>
          </div>
          <div
            data-project-entry-card="investor"
            className={`${CARD} border-2 border-header-hairline`}
          >
            <div className={`${KICKER} text-hero-muted`}>
              {PROJECT_ENTRY_COPY.investorKicker}
            </div>
            <h3 className={`${TITLE} text-hero-foreground`}>
              {PROJECT_ENTRY_COPY.investorTitle}
            </h3>
            <p className={`${TEXT} text-hero-muted`}>
              {PROJECT_ENTRY_COPY.investorText}
            </p>
            <div className="mt-auto pt-6">
              <Button
                asChild
                variant="on-primary"
                className="max-w-full whitespace-normal text-left"
              >
                <a href={investorsHref}>{PROJECT_ENTRY_COPY.investorAction}</a>
              </Button>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
