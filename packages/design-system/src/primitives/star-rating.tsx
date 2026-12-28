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
   * A pick is being saved: the group is `aria-busy`. The stars still answer, by
   * pointer and keyboard, so a correction is not lost; the caller sends the
   * latest pick.
   */
  busy?: boolean;
  disabled?: boolean;
  /** A star is required and none is picked (023 EARS-18): the frames take the danger tone. */
  invalid?: boolean;
  /** The id of the error or hint text of the group. */
  describedBy?: string | undefined;
  className?: string;
}

/** The one star of the scale, filled or outlined. */
function Star({ filled, size }: { filled: boolean; size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <path d="M12 3l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L12 17l-5.6 3.2 1.3-6.3L3 9.6l6.3-.7z" />
    </svg>
  );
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
      invalid = false,
      describedBy,
      className,
    },
    ref,
  ) => (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      aria-busy={busy}
      aria-describedby={describedBy}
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
            disabled={disabled}
            onClick={() => onPick(n)}
            className={cn(
              interactiveBase,
              "inline-flex size-11 flex-none items-center justify-center border-2",
              invalid ? "border-destructive-text" : "border-border",
              "hover:bg-tint hover:text-tint-foreground active:border-primary-action",
              filled
                ? "bg-tint text-tint-foreground"
                : "bg-card text-muted-foreground",
            )}
          >
            <Star filled={filled} size={22} />
          </button>
        );
      })}
    </div>
  ),
);
StarRating.displayName = "StarRating";

/**
 * `StarScore` — a rating already given, read only: five small stars filled up to
 * the value, read out as one image by its `label`
 * (`design-source/doctor-school.dc.html`, the graduate's own review).
 */
const StarScore = ({ value, label }: { value: number; label: string }) => (
  <div role="img" aria-label={label} className="flex gap-1 text-primary-action">
    {STARS.map((n) => (
      <Star key={n} filled={n <= value} size={18} />
    ))}
  </div>
);

export { StarRating, StarScore };
