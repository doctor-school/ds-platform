"use client";

import { type ComponentProps, type MouseEvent, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * A change of a list as a soft navigation (050 EARS-8, EARS-9): the URL is the
 * state, the page does not scroll, and the transition keeps the previous list
 * on the screen while the next one is read (EARS-16). `before` runs inside the
 * same transition — the place of an optimistic update.
 */
export function useListNavigation() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return {
    pending,
    go(
      href: string,
      {
        replace = false,
        before,
      }: { replace?: boolean; before?: () => void } = {},
    ) {
      startTransition(() => {
        before?.();
        if (replace) router.replace(href, { scroll: false });
        else router.push(href, { scroll: false });
      });
    },
    /** Read the page again at the same address — «Повторить». */
    refresh() {
      startTransition(() => router.refresh());
    },
  };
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
