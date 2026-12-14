"use client";

import { type ComponentProps, useEffect, useRef } from "react";
import { Alert, cn } from "@ds/design-system";
import { FormError } from "@ds/design-system/form";
import { reveal } from "@/lib/reveal";

/**
 * The refusal of a save (#4718). It is drawn above a form whose «Сохранить» is
 * at the bottom, so on a long form it used to appear out of view: the operator
 * pressed the button and saw nothing happen. On appearing it scrolls itself into
 * view and takes the focus.
 *
 * «On appearing» is the mount: a page clears its refusal before it sends the
 * next save, so a repeated refusal mounts a new banner. A page that replaces one
 * refusal with another in a single step passes a value that changes with every
 * refusal as `attempt`.
 */
interface RevealProps {
  attempt?: unknown;
}

function useRevealOnRefusal<E extends HTMLElement>(attempt: unknown) {
  const ref = useRef<E>(null);
  useEffect(() => {
    if (ref.current) reveal(ref.current);
  }, [attempt]);
  return ref;
}

const FOCUS = "focus-visible:outline-none focus-visible:shadow-focus";

/** The banner form: the design-system danger `Alert`. */
export function SaveRefusal({
  attempt,
  className,
  ...props
}: Omit<ComponentProps<typeof Alert>, "variant" | "ref"> & RevealProps) {
  const ref = useRevealOnRefusal<HTMLDivElement>(attempt);
  return (
    <Alert
      ref={ref}
      variant="danger"
      tabIndex={-1}
      className={cn(FOCUS, className)}
      {...props}
    />
  );
}

/** The one-line form a side panel uses: the design-system `FormError`. */
export function SaveRefusalLine({
  attempt,
  className,
  ...props
}: Omit<ComponentProps<typeof FormError>, "ref"> & RevealProps) {
  const ref = useRevealOnRefusal<HTMLParagraphElement>(attempt);
  return (
    <FormError
      ref={ref}
      tabIndex={-1}
      className={cn(FOCUS, className)}
      {...props}
    />
  );
}
