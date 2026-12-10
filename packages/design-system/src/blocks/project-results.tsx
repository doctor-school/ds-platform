import * as React from "react";
import type { PublicProjectResult } from "@ds/schemas";

import { cn } from "../lib/utils";
import { Badge } from "../primitives/badge";
import { Button } from "../primitives/button";
import { Container } from "../primitives/container";
import { Skeleton } from "../primitives/skeleton";
import { EmptyState } from "./empty-state";

/**
 * `<ProjectResults>` — 030 EARS-14 (#3507): the block «Результаты» of the
 * Academy project page, built from `design-source/academy-project.dc.html`
 * (canvas `resultsState` обычное / загрузка / ошибка, `stage` скоро).
 *
 * The block renders over its OWN read (`GET /v1/public/projects/{slug}/results`),
 * which the host performs: the host passes the read's state and an `onRetry`
 * that re-runs that read alone, so a failed results read leaves the rest of the
 * page working. A result card with a storefront page is one link
 * «на doctor.school ↗»; without one it is plain; every result of a «Скоро»
 * project (`planned`) is «в плане» with no link.
 *
 * Presentational, no `"use client"`: the host's client wrapper owns the read.
 */

export const PROJECT_RESULTS_COPY = {
  kicker: "Результаты",
  heading: "Результаты проекта",
  intro:
    "Школы, курсы, конгрессы и подкасты проекта. Врач видит их на витрине doctor.school.",
  loading: "Загружаем результаты проекта",
  errorTitle: "Не удалось загрузить результаты проекта",
  errorDescription: "Остальная страница работает — повторите загрузку блока.",
  retry: "Повторить",
  storefront: "на doctor.school ↗",
  planned: "в плане",
} as const;

export type ProjectResultsState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; results: readonly PublicProjectResult[] };

export interface ProjectResultsProps {
  state: ProjectResultsState;
  /** The project is «Скоро»: every result is «в плане», none links out. */
  planned: boolean;
  /** Re-runs the block's own read (the error state's «Повторить»). */
  onRetry?: () => void;
  /** The retry is in flight. */
  retrying?: boolean;
}

/** Canvas grid: one column below `md`, two below `lg`, three from `lg`. */
const GRID =
  "grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-3 layout:gap-6";

const CARD =
  "flex min-w-0 flex-col border-2 border-border bg-card p-5 text-foreground shadow-md";

function ResultBody({ result }: { result: PublicProjectResult }) {
  return (
    <>
      <span className="self-start">
        <Badge variant="label">{result.kindTitle}</Badge>
      </span>
      <span className="mt-3 text-lg leading-tight font-extrabold tracking-tight wrap-break-word text-foreground">
        {result.title}
      </span>
      {result.description ? (
        <span className="mt-2 text-caption leading-prose text-muted-foreground">
          {result.description}
        </span>
      ) : null}
    </>
  );
}

function ResultCard({
  result,
  planned,
}: {
  result: PublicProjectResult;
  planned: boolean;
}) {
  if (!planned && result.storefrontUrl) {
    return (
      <a
        data-project-result=""
        href={result.storefrontUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          CARD,
          "no-underline transition-all hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-base focus-visible:shadow-focus focus-visible:outline-none",
        )}
      >
        <ResultBody result={result} />
        <span className="mt-auto pt-4 text-caption font-extrabold text-primary-action underline decoration-2 underline-offset-4">
          {PROJECT_RESULTS_COPY.storefront}
        </span>
      </a>
    );
  }
  return (
    <div data-project-result="" className={CARD}>
      <ResultBody result={result} />
      {planned ? (
        <span className="mt-auto pt-4 text-caption font-bold text-faint">
          {PROJECT_RESULTS_COPY.planned}
        </span>
      ) : null}
    </div>
  );
}

function ResultSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("flex flex-col gap-3 border-2 border-border bg-card p-5 shadow-md", className)}
    >
      <Skeleton className="h-5 w-3/10" />
      <Skeleton className="h-6 w-4/5" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-17/20" />
      <Skeleton className="mt-4 h-4 w-9/20" />
    </div>
  );
}

export function ProjectResults({
  state,
  planned,
  onRetry,
  retrying = false,
}: ProjectResultsProps) {
  return (
    <section
      aria-labelledby="project-results-heading"
      data-project-results=""
      className="mt-10 md:mt-12 layout:mt-16"
    >
      <Container className="min-w-0">
        <div className="mb-2 text-xs font-extrabold tracking-eyebrow text-primary-action uppercase">
          {PROJECT_RESULTS_COPY.kicker}
        </div>
        <h2
          id="project-results-heading"
          className="mb-2 text-2xl leading-display font-extrabold tracking-display text-foreground layout:text-3xl"
        >
          {PROJECT_RESULTS_COPY.heading}
        </h2>
        <p className="mb-5 max-w-panel-assurance text-sm leading-assurance text-muted-foreground layout:mb-8">
          {PROJECT_RESULTS_COPY.intro}
        </p>
        {state.kind === "loading" ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={PROJECT_RESULTS_COPY.loading}
            className={GRID}
          >
            <ResultSkeleton />
            <ResultSkeleton />
            <ResultSkeleton className="hidden lg:flex" />
          </div>
        ) : null}
        {state.kind === "error" ? (
          <div className="border-2 border-border bg-card">
            <EmptyState
              variant="error"
              title={PROJECT_RESULTS_COPY.errorTitle}
              description={PROJECT_RESULTS_COPY.errorDescription}
              action={
                <Button
                  variant="outline"
                  disabled={retrying}
                  onClick={onRetry}
                >
                  {PROJECT_RESULTS_COPY.retry}
                </Button>
              }
            />
          </div>
        ) : null}
        {state.kind === "ready" ? (
          <div className={GRID}>
            {state.results.map((result, i) => (
              <ResultCard key={i} result={result} planned={planned} />
            ))}
          </div>
        ) : null}
      </Container>
    </section>
  );
}
