import * as React from "react";

import { cn } from "../lib/utils";
import { interactiveBase } from "./interactive-base";

/** The rungs of the scale, lowest first. */
const STARS = [1, 2, 3, 4, 5] as const;

/**
 * `StarRating` — one to five stars picked with one press (#4013,
 * `design-source/doctor-lesson.dc.html` «Как вам урок?»): five bordered 44 px
 * squares, tinted and filled up to the picked star, outlined above it.
 *
 * Each star is a toggle button: `aria-pressed` is true on the picked star only,
 * so a screen reader hears one value and not every filled star. The copy is the
 * caller's (`label` names the group, `starLabel` each star).
 *
 * The `Button` variants do not fit: every bordered one adds its offset cast and
 * pins svgs to 16 px, and the canvas star has neither.
 *
 * Whitelist search (2026-12-15): shadcn/ui, Intent UI and JollyUI ship no
 * rating. Kibo UI's `Rating` does not fit: with nothing picked every star has
 * `tabIndex` -1, so the keyboard cannot reach it; an arrow key commits each
 * value it passes, which here is a save per press; its stars carry no
 * accessible name, and its only idle state disables them and drops the focus.
 */
export interface StarRatingProps {
  /** The picked star; null while nothing is picked. */
  value: number | null;
  onPick: (value: number) => void;
  /** Accessible name of the group. */
  label: string;
  /** Accessible name of star `n`. */
  starLabel: (n: number) => string;
  /**
   * A pick is being saved: no star answers a press. The stars are
   * `aria-disabled` and not `disabled`, so the keyboard focus stays on them.
   */
  busy?: boolean;
  disabled?: boolean;
  className?: string;
}

const StarRating = React.forwardRef<HTMLDivElement, StarRatingProps>(
  (
    {
      value,
      onPick,
      label,
      starLabel,
      busy = false,
      disabled = false,
      className,
    },
    ref,
  ) => (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      aria-busy={busy}
      className={cn("flex gap-2", className)}
    >
      {STARS.map((n) => {
        const filled = value !== null && n <= value;
        return (
          <button
            key={n}
            type="button"
            aria-label={starLabel(n)}
            aria-pressed={value === n}
            aria-disabled={busy || undefined}
            disabled={disabled}
            onClick={() => {
              if (!busy) onPick(n);
            }}
            className={cn(
              interactiveBase,
              "inline-flex size-11 flex-none items-center justify-center border-2 border-border",
              "hover:bg-tint hover:text-tint-foreground active:border-primary-action",
              filled
                ? "bg-tint text-tint-foreground"
                : "bg-card text-muted-foreground",
            )}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill={filled ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth={2}
              strokeLinejoin="miter"
              aria-hidden="true"
            >
              <path d="M12 3l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L12 17l-5.6 3.2 1.3-6.3L3 9.6l6.3-.7z" />
            </svg>
          </button>
        );
      })}
    </div>
  ),
);
StarRating.displayName = "StarRating";

export { StarRating };
