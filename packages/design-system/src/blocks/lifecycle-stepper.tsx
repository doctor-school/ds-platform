import * as React from "react";

import { cn } from "../lib/utils";

/**
 * `<LifecycleStepper>` (007 EARS-15, #1749) — the ONE generic lifecycle graph: an
 * ordered row of states with the current one emphasised, the ones before it
 * marked done and the ones after it muted, plus an optional one-sentence hint
 * about what the current state means.
 *
 * Adopt-before-bespoke outcome: the design system ships no stepper / timeline
 * primitive or block, so this is a new block composed from tokens only — the
 * pill look reuses the `Badge` geometry (border-2, rounded-full, text-xs bold)
 * rather than inventing a second one. It knows nothing about events: the admin
 * event page projects its machines onto `steps` / `currentKey`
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
 * The row wraps rather than scrolls, so a narrow screen never overflows the page
 * horizontally. Presentation only: every string is app-supplied (no i18n in the
 * package). No client hooks → server-safe, no `"use client"`.
 */

export type LifecycleStepStatus = "past" | "current" | "future";

export interface LifecycleStep {
  /** A stable key, compared with `currentKey`. */
  key: string;
  /** The visible state name. */
  label: string;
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
  /** One sentence on what the current state means; rendered under the graph. */
  hint?: React.ReactNode;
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
  past: "border-border bg-card text-foreground",
  current: "border-primary-action bg-primary-action text-primary-foreground",
  future: "border-dashed border-border bg-transparent text-muted-foreground",
};

export function LifecycleStepper({
  label,
  steps,
  currentKey,
  hint,
  variant = "linear",
  className,
  ...props
}: LifecycleStepperProps) {
  const statuses = lifecycleStepStatuses(steps, currentKey, variant);
  return (
    <div className={cn("flex flex-col gap-2", className)} {...props}>
      <ol
        aria-label={label}
        data-variant={variant}
        className="flex flex-wrap items-center gap-x-2 gap-y-2"
      >
        {steps.map((step, index) => {
          const status = statuses[index] ?? "future";
          return (
            <li
              key={step.key}
              data-step-key={step.key}
              data-step-status={status}
              aria-current={status === "current" ? "step" : undefined}
              className="flex items-center gap-2"
            >
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground">
                  {variant === "pair" ? "⇄" : "→"}
                </span>
              ) : null}
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border-2 px-3 py-1 text-xs font-bold",
                  STEP_CLASSES[status],
                )}
              >
                {status === "past" ? <span aria-hidden="true">✓</span> : null}
                <span>{step.label}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {hint ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="lifecycle-stepper-hint"
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
