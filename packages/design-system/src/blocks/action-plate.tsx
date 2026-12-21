import * as React from "react";

import { cn } from "../lib/utils";

/**
 * `<ActionPlate>` — the plate that closes a page: what else there is, in a title
 * and a line, and the way there. One look on the canvases of the Academy
 * catalogues and of the expert page (`design-source/academy-projects.dc.html`,
 * `academy-experts.dc.html`, `academy-expert.dc.html`); the host passes the copy
 * and the buttons, and sets the plate's place by `className`.
 */
export interface ActionPlateProps extends Omit<
  React.ComponentProps<"div">,
  "title"
> {
  title: string;
  text: string;
  /** One or more buttons. */
  children: React.ReactNode;
}

export function ActionPlate({
  title,
  text,
  children,
  className,
  ...props
}: ActionPlateProps) {
  return (
    <div
      data-action-plate=""
      {...props}
      className={cn(
        "flex flex-wrap items-center justify-between gap-5 border-2 border-border bg-card p-6 shadow-lg layout:p-8",
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-search">
        <h2 className="text-lg font-extrabold tracking-title text-foreground">
          {title}
        </h2>
        <p className="mt-2 max-w-panel-assurance text-sm leading-assurance text-muted-foreground">
          {text}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">{children}</div>
    </div>
  );
}
