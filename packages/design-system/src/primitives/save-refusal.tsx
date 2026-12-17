"use client";

import * as React from "react";

import { reveal, SAVE_REFUSAL_MARK } from "../lib/reveal";
import { cn } from "../lib/utils";
import { Alert, type AlertProps } from "./alert";
import { FormError } from "./form";

/**
 * The refusal of a save (#4718). It is drawn above a form or a list whose
 * button is further down, so on a long page it used to appear out of view: the
 * operator pressed the button and saw nothing happen. On appearing it scrolls
 * itself into view and takes the focus, also when the dialog the save was sent
 * from is closing at that moment (#4753).
 *
 * «On appearing» is the mount: a page clears its refusal before it sends the
 * next save, so a repeated refusal mounts a new banner. A page that replaces one
 * refusal with another in a single step passes a value that changes with every
 * refusal as `attempt`.
 *
 * Only for the answer to something the operator has just sent. A failed load is
 * a plain `Alert`.
 */
interface RevealProps {
  attempt?: unknown;
}

function useRevealOnRefusal<E extends HTMLElement>(attempt: unknown) {
  const ref = React.useRef<E>(null);
  React.useEffect(() => {
    if (ref.current) reveal(ref.current);
  }, [attempt]);
  return ref;
}

const FOCUS = "focus-visible:outline-none focus-visible:shadow-focus";

/**
 * The banner form: the danger `Alert`. `info` is for a refusal that turned the
 * screen read-only, where the reason stays as the note of that state.
 */
export function SaveRefusal({
  attempt,
  className,
  variant = "danger",
  ...props
}: Omit<AlertProps, "variant"> &
  RevealProps & { variant?: "danger" | "info" }) {
  const ref = useRevealOnRefusal<HTMLDivElement>(attempt);
  return (
    <Alert
      ref={ref}
      variant={variant}
      tabIndex={-1}
      className={cn(FOCUS, className)}
      {...SAVE_REFUSAL_MARK}
      {...props}
    />
  );
}

/** The one-line form a side panel uses: `FormError`. */
export function SaveRefusalLine({
  attempt,
  className,
  ...props
}: Omit<React.ComponentProps<typeof FormError>, "ref"> & RevealProps) {
  const ref = useRevealOnRefusal<HTMLParagraphElement>(attempt);
  return (
    <FormError
      ref={ref}
      tabIndex={-1}
      className={cn(FOCUS, className)}
      {...SAVE_REFUSAL_MARK}
      {...props}
    />
  );
}
