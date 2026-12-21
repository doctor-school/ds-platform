import NextLink from "next/link";
import { Link as DsLink } from "@ds/design-system/link";

import type { ShellLink } from "./config";
import { CurrentNavLink } from "./current-nav-link";

/**
 * The chrome's two link SHAPES, defined once so the header's nav and the auth
 * cluster's links (canvas `ds-shell.dc.html` lines 33 / 50) cannot drift apart.
 *
 * They live in their own module rather than in `storefront-header.tsx` because
 * `auth-cluster.tsx` needs the desktop shape too, and the header already imports
 * the cluster — a mutual import would be the only alternative.
 */

/**
 * 003 EARS-74 — a link into the cabinet (`/account` and below) navigates by a
 * top-level document request, the pattern of the guest link (EARS-61): a router
 * link RSC-fetches the route, and with a revoked session commits its guest
 * `redirect()` as an empty page before the sign-in host (#3748). Every other
 * nav target renders a guest view and stays a client-router link.
 */
export function isCabinetHref(href: string): boolean {
  return /^\/account(?:[/?#]|$)/.test(href);
}

/**
 * The anchor of one nav item, returned as ONE element so the DS `Link`'s
 * `asChild` slot merges its classes onto it: a document `<a>` into the cabinet,
 * else `next/link`.
 */
function navAnchor(item: ShellLink, options: NavLinkOptions) {
  const props = { href: item.href, "data-testid": options.testId };
  if (isCabinetHref(item.href)) return <a {...props}>{item.label}</a>;
  return options.markCurrent ? (
    <CurrentNavLink {...props}>{item.label}</CurrentNavLink>
  ) : (
    <NextLink {...props}>{item.label}</NextLink>
  );
}

interface NavLinkOptions {
  testId?: string | undefined;
  /** 031 EARS-17 — `aria-current` while the visitor is in the item's section. */
  markCurrent?: boolean | undefined;
}

/** Desktop on-navy link — the muted tier of the canvas, with the press step one
 *  VISIBLE step below the resting tier via ELEMENT opacity (#270), and the press
 *  colour re-anchored off the DS default (`primary-action` IS the band colour, so
 *  the base press painted the label invisible, #1007). */
export function HeaderNavLink({
  item,
  ...options
}: { item: ShellLink } & NavLinkOptions) {
  return (
    <DsLink asChild tone="header-nav">
      {navAnchor(item, options)}
    </DsLink>
  );
}

/** One row of the `≡` disclosure — the card-surface list the canvas draws at
 *  line 50, on the DS `mobile-nav-row` variant. */
export function MobileNavRow({
  item,
  ...options
}: { item: ShellLink } & NavLinkOptions) {
  return (
    <DsLink asChild tone="neutral" variant="mobile-nav-row" size="sm">
      {navAnchor(item, options)}
    </DsLink>
  );
}

/** One link of the footer's «Разделы» — the header's nav on the page surface. */
export function FooterNavLink({
  item,
  ...options
}: { item: ShellLink } & NavLinkOptions) {
  return (
    <DsLink asChild variant="footer-nav" size="sm">
      {navAnchor(item, options)}
    </DsLink>
  );
}
