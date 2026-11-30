import * as React from "react";

import { cn } from "../lib/utils";

/**
 * `<LifecycleStepper>` (007 EARS-15, #1749) — the ONE generic lifecycle graph: an
 * ordered list of states, each carrying its name as the step's heading and its
 * meaning in small muted text under it — every step at once, so the reader sees
 * what each state means without having to be in it. The current step is
 * emphasised, the ones before it carry a done mark and the ones after it are
 * muted.
 *
 * Adopt-before-bespoke outcome: the design system ships no stepper / timeline
 * primitive or block, so this is a new block composed from tokens only (the
 * `Card` border / radius geometry, the stock type scale). It knows nothing about
 * events: the admin event page projects its machines onto `steps` / `currentKey`
 * (`apps/admin/lib/lifecycle.ts`), and any other front with a closed state
 * machine projects onto the same block (cross-front reuse, ADR-0013 A1).
 *
 * Two shapes:
 *   • `linear` — a one-way machine. Steps before the current one are `past`
 *     (a done mark), the current one is `current`, the rest are `future`.
 *   • `pair`   — a two-way machine of two states. There is no history to mark
 *     done, so the other state is always `future`, and the connector is a
 *     two-way arrow.
 *
 * Layout: from `md` up the steps stand side by side in one row of equal columns
 * with the connector in the gap between them; below `md` they stack as a
 * vertical list with the connector pointing down. The text wraps inside its
 * column, so no width overflows the page horizontally. Presentation only: every
 * string is app-supplied (no i18n in the package). No client hooks →
 * server-safe, no `"use client"`.
 */

export type LifecycleStepStatus = "past" | "current" | "future";

export interface LifecycleStep {
  /** A stable key, compared with `currentKey`. */
  key: string;
  /** The visible state name — the step's heading. */
  label: string;
  /** What the state means, in one sentence — small muted text under the name. */
  description?: React.ReactNode;
}

export interface LifecycleStepperProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "children"
> {
  /** The accessible name of the list (e.g. the section title). */
  label: string;
  /** The machine's states, in order. */
  steps: readonly LifecycleStep[];
  /** The key of the state the subject is in now. */
  currentKey: string;
  /** `linear` (default) for a one-way machine, `pair` for a two-way pair. */
  variant?: "linear" | "pair";
}

/** Past / current / future for each step — exported so a caller can reason about it. */
export function lifecycleStepStatuses(
  steps: readonly LifecycleStep[],
  currentKey: string,
  variant: "linear" | "pair" = "linear",
): LifecycleStepStatus[] {
  const current = steps.findIndex((step) => step.key === currentKey);
  return steps.map((_, index) => {
    if (index === current) return "current";
    if (variant === "linear" && current >= 0 && index < current) return "past";
    return "future";
  });
}

const STEP_CLASSES: Record<LifecycleStepStatus, string> = {
  past: "border-border bg-card",
  current: "border-primary-action bg-card shadow-sm",
  future: "border-dashed border-border bg-transparent",
};

const LABEL_CLASSES: Record<LifecycleStepStatus, string> = {
  past: "text-foreground",
  current: "text-primary-action",
  future: "text-muted-foreground",
};

export function LifecycleStepper({
  label,
  steps,
  currentKey,
  variant = "linear",
  className,
  ...props
}: LifecycleStepperProps) {
  const statuses = lifecycleStepStatuses(steps, currentKey, variant);
  return (
    <div className={cn("min-w-0", className)} {...props}>
      <ol
        aria-label={label}
        data-variant={variant}
        className="flex flex-col gap-6 md:grid md:auto-cols-fr md:grid-flow-col md:gap-6"
      >
        {steps.map((step, index) => {
          const status = statuses[index] ?? "future";
          return (
            <li
              key={step.key}
              data-step-key={step.key}
              data-step-status={status}
              aria-current={status === "current" ? "step" : undefined}
              className={cn(
                "relative flex min-w-0 flex-col gap-1 rounded-lg border-2 p-3",
                STEP_CLASSES[status],
              )}
            >
              {index > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-6 left-4 leading-6 text-muted-foreground md:-left-6 md:top-1/2 md:w-6 md:-translate-y-1/2 md:text-center"
                >
                  <span className="md:hidden">
                    {variant === "pair" ? "⇅" : "↓"}
                  </span>
                  <span className="hidden md:inline">
                    {variant === "pair" ? "⇄" : "→"}
                  </span>
                </span>
              ) : null}
              <span
                data-testid="lifecycle-step-label"
                className={cn(
                  "flex items-center gap-1 text-base font-bold",
                  LABEL_CLASSES[status],
                )}
              >
                {status === "past" ? <span aria-hidden="true">✓</span> : null}
                <span>{step.label}</span>
              </span>
              {step.description ? (
                <span
                  data-testid="lifecycle-step-description"
                  className="text-xs text-muted-foreground break-words"
                >
                  {step.description}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
