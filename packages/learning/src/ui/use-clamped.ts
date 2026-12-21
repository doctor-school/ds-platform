"use client";

import { useLayoutEffect, useState } from "react";

/** A clamped box hides lines: its content is taller than its box. */
function isClamped(el: HTMLElement): boolean {
  return el.scrollHeight > el.clientHeight + 1;
}

/**
 * Whether the line-clamped element is actually clamped, measured after layout
 * and again whenever its text, its size, the viewport or the loaded fonts change.
 * Alignment never changes the line count, so the flag cannot oscillate.
 */
export function useClamped(ref: React.RefObject<HTMLElement | null>, enabled: boolean, text: string): boolean {
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) {
      setClamped(false);
      return;
    }
    const measure = () => setClamped(isClamped(el));
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [ref, enabled, text]);
  return clamped;
}
