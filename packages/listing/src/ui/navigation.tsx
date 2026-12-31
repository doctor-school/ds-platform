"use client";

import {
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useTransition,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * A change of a list as a soft navigation (050 EARS-8, EARS-9): the URL is the
 * state, the page does not scroll, and the transition keeps the previous list
 * on the screen while the next one is read (EARS-16). `before` runs inside the
 * same transition — the place of an optimistic update.
 *
 * The router writes a history step only when its answer is drawn, and a later
 * change supersedes one still being read. A `replace` that supersedes a push
 * therefore takes over its step: it is pushed too, or the step would be lost.
 */
function useOwnNavigation() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const pushing = useRef(false);
  useLayoutEffect(() => {
    if (!pending) pushing.current = false;
  }, [pending]);
  return {
    pending,
    go(
      href: string,
      {
        replace = false,
        before,
      }: { replace?: boolean; before?: () => void } = {},
    ) {
      const push = !replace || pushing.current;
      pushing.current = push;
      startTransition(() => {
        before?.();
        if (!push) router.replace(href, { scroll: false });
        else router.push(href, { scroll: false });
      });
    },
    /** Read the page again at the same address — «Повторить». */
    refresh() {
      startTransition(() => router.refresh());
    },
  };
}

const NavigationContext = createContext<ReturnType<
  typeof useOwnNavigation
> | null>(null);

/**
 * One navigation for a page whose list stands in several places: the panel, the
 * records and «Показать ещё» of a `side` list then share the pending change and
 * its history step.
 */
export function ListNavigationScope({ children }: { children: ReactNode }) {
  return (
    <NavigationContext.Provider value={useOwnNavigation()}>
      {children}
    </NavigationContext.Provider>
  );
}

/** The navigation of the page's {@link ListNavigationScope}, else one of its own. */
export function useListNavigation() {
  const own = useOwnNavigation();
  return useContext(NavigationContext) ?? own;
}

/**
 * A link whose plain click runs `onFollow` in place of the browser's: a real
 * address before hydration and for a new tab, a list change after it.
 */
export function ListLink({
  onFollow,
  ...props
}: Omit<ComponentProps<typeof Link>, "onClick" | "scroll"> & {
  onFollow: () => void;
}) {
  return (
    <Link
      {...props}
      scroll={false}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onFollow();
      }}
    />
  );
}
