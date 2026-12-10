import * as React from "react";
import type { ProjectStage, PublicProject } from "@ds/schemas";

import { Container } from "../primitives/container";

/**
 * `<ProjectHero>` — 030 EARS-14 (#3507): the poster head of the Academy
 * project page `/projects/{slug}`, built from
 * `design-source/academy-project.dc.html` (owner Stage-A GO 2026-12-08): the
 * breadcrumb «Проекты / <название>» back to the catalog, the kicker «Проект»
 * with the stage badge (and the stage note for «Скоро»), the title, the
 * description, «Куратор проекта — <имя>» as plain text with no link, and the
 * counts line in Russian plural forms.
 *
 * No `"use client"`: a server component renders it, and its helpers are
 * callable from server code (the #3506 lesson).
 */

export type ProjectHeroData = Pick<
  PublicProject,
  | "title"
  | "description"
  | "stage"
  | "stageNote"
  | "curatorName"
  | "resultCount"
  | "expertCount"
  | "sinceYear"
>;

export interface ProjectHeroProps {
  project: ProjectHeroData;
  /** The «Все проекты» catalog the breadcrumb leads back to. */
  catalogHref: string;
}

const STAGE_BADGE: Record<ProjectStage, string> = {
  running: "проект идёт",
  soon: "Скоро",
  completed: "Завершён",
};

/** The hero's stage badge (canvas `stageBadge`). */
export function projectStageBadge(stage: ProjectStage): string {
  return STAGE_BADGE[stage];
}

type PluralForms = readonly [one: string, few: string, many: string];

function plural(n: number, [one, few, many]: PluralForms): string {
  const lastTwo = Math.abs(n) % 100;
  const last = lastTwo % 10;
  const form =
    lastTwo >= 11 && lastTwo <= 14
      ? many
      : last === 1
        ? one
        : last >= 2 && last <= 4
          ? few
          : many;
  return `${n} ${form}`;
}

/** «N результатов · M экспертов · с <год> года» (canvas `countsLine`). */
export function projectCountsLine({
  resultCount,
  expertCount,
  sinceYear,
}: Pick<ProjectHeroData, "resultCount" | "expertCount" | "sinceYear">): string {
  return [
    plural(resultCount, ["результат", "результата", "результатов"]),
    plural(expertCount, ["эксперт", "эксперта", "экспертов"]),
    `с ${sinceYear} года`,
  ].join(" · ");
}

export function ProjectHero({ project, catalogHref }: ProjectHeroProps) {
  return (
    <div className="bg-hero pt-8 pb-10 layout:pt-12 layout:pb-16">
      <Container className="min-w-0">
        <nav
          aria-label="Навигация"
          className="mb-5 flex min-w-0 flex-wrap gap-2 text-caption font-bold layout:mb-7"
        >
          <a
            href={catalogHref}
            className="text-hero-muted underline underline-offset-4 focus-visible:shadow-focus focus-visible:outline-none"
          >
            Проекты
          </a>
          <span aria-hidden="true" className="text-hero-muted opacity-50">
            /
          </span>
          <span
            aria-current="page"
            className="wrap-anywhere text-hero-foreground"
          >
            {project.title}
          </span>
        </nav>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-extrabold tracking-eyebrow text-hero-muted uppercase">
            Проект
          </span>
          <span className="inline-block bg-hero-foreground px-3 py-2 text-eyebrow font-extrabold tracking-micro text-header-chip-foreground uppercase shadow-header-chip">
            {projectStageBadge(project.stage)}
          </span>
          {project.stage === "soon" && project.stageNote ? (
            <span className="text-caption font-bold text-hero-muted">
              {project.stageNote}
            </span>
          ) : null}
        </div>
        <h1 className="mt-3 text-2xl leading-display font-extrabold tracking-display text-balance wrap-break-word text-hero-foreground md:text-3xl layout:text-4xl">
          {project.title}
        </h1>
        {project.description ? (
          <p className="mt-5 max-w-panel-assurance text-body-compact leading-assurance font-medium text-hero-muted">
            {project.description}
          </p>
        ) : null}
        {project.curatorName ? (
          <div className="mt-5 text-sm font-semibold text-hero-muted">
            Куратор проекта —{" "}
            <span className="font-extrabold text-hero-foreground">
              {project.curatorName}
            </span>
          </div>
        ) : null}
        <p className="mt-8 text-xs leading-reading font-extrabold tracking-micro text-hero-muted uppercase">
          {projectCountsLine(project)}
        </p>
      </Container>
    </div>
  );
}
