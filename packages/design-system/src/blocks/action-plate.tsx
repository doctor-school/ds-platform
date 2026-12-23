import * as React from "react";

import { cn } from "../lib/utils";

/**
 * `<ActionPlate>` — the plate that closes a page: what else there is, in a title
 * and a line, and the way there. One look on the canvases of the Academy
 * catalogues and of the expert page (`design-source/academy-projects.dc.html`,
 * `academy-experts.dc.html`, `academy-expert.dc.html`); the host passes the copy
 * and the buttons, and sets the plate's place by `className`. `compact` is the
 * measure of the partner canvases (`academy-partner.dc.html`): a narrower plate
 * on a phone, a wider line of text and more room between the buttons.
 */
export interface ActionPlateProps extends Omit<
  React.ComponentProps<"div">,
  "title"
> {
  title: string;
  text: string;
  /** `regular` unless the canvas of the page asks for `compact`. */
  density?: "regular" | "compact";
  /** One or more buttons. */
  children: React.ReactNode;
}

export function ActionPlate({
  title,
  text,
  density = "regular",
  children,
  className,
  ...props
}: ActionPlateProps) {
  const compact = density === "compact";
  return (
    <div
      data-action-plate=""
      {...props}
      className={cn(
        "flex flex-wrap items-center justify-between gap-5 border-2 border-border bg-card shadow-lg layout:p-8",
        compact ? "p-5" : "p-6",
        className,
      )}
    >
      <div
        className={cn("min-w-0 flex-1", compact ? "basis-65" : "basis-search")}
      >
        <h2
          className={cn(
            "text-lg font-extrabold text-foreground",
            compact ? "leading-normal tracking-heading" : "tracking-title",
          )}
        >
          {title}
        </h2>
        <p
          className={cn(
            "mt-2 text-sm leading-assurance text-muted-foreground",
            compact ? "max-w-130" : "max-w-panel-assurance",
          )}
        >
          {text}
        </p>
      </div>
      <div
        className={cn(
          "flex flex-wrap",
          compact ? "items-center gap-5" : "gap-3",
        )}
      >
        {children}
      </div>
    </div>
  );
}
