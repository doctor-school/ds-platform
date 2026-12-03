"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => undefined;

/**
 * False in the server render and until hydration, true after: an action whose
 * handler is client-only is disabled until it can run, so a click before
 * hydration is not swallowed by a button with no handler attached yet.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
