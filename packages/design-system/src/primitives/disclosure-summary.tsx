import * as React from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";

/**
 * `DisclosureSummary` — the `<summary>` of a native `<details>` disclosure,
 * rendered as the canvas on-header chip (#2180, `design-source/ds-shell.dc.html`
 * line 43: the `≡` control beside the theme toggle is the SAME 44px white chip
 * as the guest/profile control, at the glyph type size).
 *
 * Why a primitive and not a hand-assembled tag at the call site: a raw
 * `<summary>` carrying `buttonVariants(...)` plus its own `cursor`, marker-reset
 * and glyph size IS a design-system control assembled outside the design system —
 * exactly the fork `local/no-primitive-style-override` exists to stop (ADR-0013
 * §6). The three pieces the tag needs beyond the chip — the pointer cursor, the
 * suppressed native disclosure marker (`list-none` plus the WebKit
 * pseudo-element) and the larger glyph step — belong to the control, so they live
 * here and both storefronts get the same disclosure by construction.
 *
 * `variant="text"` (051 EARS-3) is the same control as a line of text: a question
 * that opens its answer under it, with the direction arrow after the text and the
 * 44px target kept.
 *
 * The element stays a native `<summary>`: `<details>`/`<summary>` already own the
 * open/close semantics, keyboard activation and the `aria-expanded` mapping, so
 * no JS state and no ARIA of our own is needed.
 */
export interface DisclosureSummaryProps extends React.ComponentPropsWithoutRef<"summary"> {
  /** `chip` — the on-header icon control; `text` — a line of text with an arrow. */
  variant?: "chip" | "text";
}

const DisclosureSummary = React.forwardRef<HTMLElement, DisclosureSummaryProps>(
  ({ className, variant = "chip", children, ...props }, ref) => (
    <summary
      ref={ref as React.Ref<HTMLElement>}
      className={cn(
        variant === "chip"
          ? [
              buttonVariants({ variant: "on-primary", size: "icon" }),
              "cursor-pointer list-none text-xl [&::-webkit-details-marker]:hidden",
            ]
          : "flex min-h-11 items-center justify-between gap-3 text-left font-bold text-foreground transition-colors hover:text-primary-action hover:underline focus-visible:shadow-focus focus-visible:outline-none active:text-primary-action/80 cursor-pointer list-none [&::-webkit-details-marker]:hidden",
        className,
      )}
      {...props}
    >
      {variant === "chip" ? (
        children
      ) : (
        <>
          <span className="min-w-0">{children}</span>
          <svg
            viewBox="0 0 16 16"
            width="16"
            height="16"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
            className="shrink-0 transition-transform [details[open]>summary>&]:rotate-180"
          >
            <path d="M3.5 6 8 10.5 12.5 6" />
          </svg>
        </>
      )}
    </summary>
  ),
);
DisclosureSummary.displayName = "DisclosureSummary";

export { DisclosureSummary };
