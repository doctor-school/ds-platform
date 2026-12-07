"use client";

import * as React from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import {
  EmptyState,
  FeedCard,
  FeedCardSkeleton,
  projectFeedCard,
} from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { Container } from "@ds/design-system/container";
import type { PublicProjectCatalogItem, PublicProjectScale } from "@ds/schemas";

import { projectScaleLine } from "../academy-home-counts";

/**
 * 030 EARS-10 — «Все проекты», `academy.doctor.school/projects`, built from
 * `design-source/academy-projects.dc.html`: the poster header with the scale
 * line, the grid of the shared project card (`FeedCard`, `kind: "project"`)
 * in the EARS-8 read's order, «Показать ещё», and the closing invitation to
 * the 033 and 034 pages. Its states — loading, empty («Проекты готовятся»)
 * and the read error with «Повторить» — are the canvas `state` switch.
 *
 * «Показать ещё» reveals the next cards of the ONE full catalog read (the
 * read has no paging): 12 first, 12 more per press (canvas `FIRST` / `PAGE`).
 */

export const PROJECTS_PAGE_SIZE = 12;

/** The 033 «Подать заявку» page (033 EARS-2). */
const APPLY_HREF = "/apply";
/** The 034 «Инвесторам» page (034 EARS-1). */
const INVESTORS_HREF = "/investors";

export type ProjectsCatalogState =
  | { kind: "loading" }
  | { kind: "error" }
  | {
      kind: "ready";
      items: readonly PublicProjectCatalogItem[];
      /** The EARS-9 scale read, `null` when it failed (no scale line). */
      scale: PublicProjectScale | null;
    };

/** Canvas grid: one column below `md`, two below `lg`, three from `lg`. */
const GRID =
  "grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 layout:gap-6";

function ProjectsHeader({ scale }: { scale: PublicProjectScale | null }) {
  const line = scale ? projectScaleLine(scale) : null;
  return (
    <div className="bg-hero py-10 layout:py-16">
      <Container>
        <div className="flex flex-wrap items-end justify-between gap-8">
          <div className="min-w-0">
            <h1 className="text-2xl leading-none font-extrabold tracking-display text-hero-foreground layout:text-4xl">
              Проекты платформы
            </h1>
            <p className="mt-3 text-lg font-extrabold tracking-title text-hero-foreground layout:text-title-xl">
              Школы, программы и медиа
            </p>
            <p className="mt-4 max-w-panel-assurance text-body-compact leading-assurance font-semibold text-hero-muted">
              У каждого проекта — своя команда экспертов, программа эфиров и
              партнёр индустрии.
            </p>
          </div>
          {line ? (
            <p
              data-projects-scale=""
              className="pb-1.5 text-xs leading-reading font-extrabold tracking-micro text-hero-muted uppercase"
            >
              {line.main}
              {line.broadcasts ? (
                <>
                  <br />
                  <span className="text-hero-foreground">
                    {line.broadcasts}
                  </span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      </Container>
    </div>
  );
}

function ProjectsGrid({
  items,
}: {
  items: readonly PublicProjectCatalogItem[];
}) {
  const [shown, setShown] = React.useState(PROJECTS_PAGE_SIZE);
  return (
    <>
      <div data-projects-grid="" className={GRID}>
        {items.slice(0, shown).map((item) => (
          <FeedCard key={item.slug} card={projectFeedCard(item)} />
        ))}
      </div>
      {shown < items.length ? (
        <div className="mt-6 flex justify-center layout:mt-8">
          <Button
            variant="outline"
            onClick={() => setShown((n) => n + PROJECTS_PAGE_SIZE)}
          >
            Показать ещё
          </Button>
        </div>
      ) : null}
    </>
  );
}

function ProjectsRetry() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      Повторить
    </Button>
  );
}

function ProjectsPlate() {
  return (
    <div
      data-projects-plate=""
      className="mt-10 flex flex-wrap items-center justify-between gap-5 border-2 border-border bg-card p-6 shadow-lg layout:mt-16 layout:p-8"
    >
      <div className="min-w-0 flex-1 basis-search">
        <h2 className="text-lg font-extrabold tracking-title text-foreground">
          Не нашли нужное направление?
        </h2>
        <p className="mt-2 max-w-panel-assurance text-sm leading-assurance text-muted-foreground">
          Проекты запускаются вместе с экспертами и партнёрами индустрии.
          Расскажите, какого направления не хватает.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary">
          <NextLink href={APPLY_HREF}>Предложить проект</NextLink>
        </Button>
        <Button asChild>
          <NextLink href={INVESTORS_HREF}>Стать партнёром</NextLink>
        </Button>
      </div>
    </div>
  );
}

export function ProjectsCatalog({ state }: { state: ProjectsCatalogState }) {
  const ready = state.kind === "ready" ? state : null;
  const hasItems = ready !== null && ready.items.length > 0;
  return (
    <div lang="ru" className="bg-background text-foreground">
      <ProjectsHeader scale={hasItems ? ready.scale : null} />
      <main className="pb-section-sm layout:pb-section">
        <Container className="mt-section-sm layout:mt-section">
          {state.kind === "loading" ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Загружаем проекты"
              className={GRID}
            >
              {Array.from({ length: 6 }, (_, i) => (
                <FeedCardSkeleton
                  key={i}
                  kind="project"
                  className={i >= 2 ? "hidden md:flex" : undefined}
                />
              ))}
            </div>
          ) : null}
          {state.kind === "error" ? (
            <EmptyState
              variant="error"
              title="Не удалось загрузить проекты"
              description="Проверьте соединение и попробуйте ещё раз."
              action={<ProjectsRetry />}
            />
          ) : null}
          {ready !== null && !hasItems ? (
            <div className="border-2 border-dashed border-border bg-card">
              <EmptyState
                variant="no-records"
                title="Проекты готовятся"
                description="Первые проекты Академии появятся здесь вместе с командами экспертов и партнёрами индустрии."
              />
            </div>
          ) : null}
          {hasItems ? <ProjectsGrid items={ready.items} /> : null}
          {state.kind !== "loading" ? <ProjectsPlate /> : null}
        </Container>
      </main>
    </div>
  );
}
