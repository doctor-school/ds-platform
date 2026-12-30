"use client";

import { startTransition, useEffect, useRef } from "react";

/**
 * #1652 — a failed header leaves its place empty. Without this boundary the
 * root `error.tsx` would draw the whole error page in the header's place, above
 * a page that did load: it guards every slot of the root layout.
 *
 * `router.refresh()` (the page's «Повторить», a sign-in, a profile edit) renders
 * the slot again but never clears its boundary, so a later render of this
 * component does: the header is read from the fresh answer. If it fails again,
 * this component mounts anew and waits for the next one.
 */
export default function ChromeError({ reset }: { reset: () => void }) {
  const settled = useRef(false);
  useEffect(() => {
    if (settled.current) startTransition(reset);
  });
  useEffect(() => {
    // After the mount is over: Strict Mode runs the effects of a mount twice.
    const timer = setTimeout(() => (settled.current = true));
    return () => clearTimeout(timer);
  }, []);
  return null;
}
