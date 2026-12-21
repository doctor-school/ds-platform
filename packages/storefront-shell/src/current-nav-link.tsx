"use client";

import type { ComponentProps } from "react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

/**
 * 031 EARS-17 — where the visitor is, as `aria-current` of a nav link: `page` on
 * the section's own address, `true` on a page inside it, nothing elsewhere.
 */
export function currentOf(
  pathname: string | null,
  href: string,
): "page" | "true" | undefined {
  if (pathname === href) return "page";
  return pathname?.startsWith(`${href}/`) ? "true" : undefined;
}

/**
 * A nav link that states whether its section is the open one. A client leaf of
 * its own: the chrome stays a server component, and a host that does not ask for
 * the mark mounts no client-navigation hook.
 */
export function CurrentNavLink({
  href,
  ...props
}: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const pathname = usePathname();
  return (
    <NextLink {...props} href={href} aria-current={currentOf(pathname, href)} />
  );
}
