"use client";

import {
  type ReactNode,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";

const RetryPressedContext = createContext<() => void>(() => {});

/** Tells the list around a failure that its «Повторить» has been pressed. */
export const useRetryPressed = () => useContext(RetryPressedContext);

/**
 * The place of a list in its page, the same whether the read failed, found
 * nobody or brought records. The answer to «Повторить» takes the pressed button
 * away, so focus goes to the bar of the list it brought, or to this place when
 * there is no bar (050 EARS-15, EARS-18).
 */
export function RetryFocus({ children }: { children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const bar = place.current?.querySelector<HTMLElement>(
      '[data-testid="list-bar"]',
    );
    (bar ?? place.current)?.focus();
  });
  return (
    <RetryPressedContext.Provider value={() => (pressed.current = true)}>
      <div ref={place} tabIndex={-1} className="focus:outline-none">
        {children}
      </div>
    </RetryPressedContext.Provider>
  );
}
