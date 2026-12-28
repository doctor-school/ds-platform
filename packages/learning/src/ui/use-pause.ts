import { useEffect, useState } from "react";

/** How often the shown minutes are brought up to date. */
const TICK_MS = 15_000;

/**
 * 024 EARS-20 — the whole minutes left until `nextAt`, null once it has passed
 * or when there is no pause. It counts down by itself, so what the pause holds
 * back returns without a reload. `now` is the instant the server rendered at:
 * the first client render says the same.
 */
export function usePause(nextAt: string | null | undefined, now?: number): number | null {
  const [at, setAt] = useState(() => now ?? Date.now());
  useEffect(() => {
    if (!nextAt) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const t = Date.now();
      setAt(t);
      const left = Date.parse(nextAt) - t;
      if (left > 0) timer = setTimeout(tick, Math.min(left, TICK_MS));
    };
    tick();
    return () => clearTimeout(timer);
  }, [nextAt]);
  if (!nextAt) return null;
  const left = Date.parse(nextAt) - at;
  // Rounded, not up: a server clock a second ahead must not add a minute.
  return left > 0 ? Math.max(1, Math.round(left / 60_000)) : null;
}
