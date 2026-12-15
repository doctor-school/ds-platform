"use client";

import { usePathname, useSearchParams } from "next/navigation";
import {
  RETURN_TARGET_MODES,
  formatLandOnlyReturnTarget,
  parseLearningReturnTarget,
  type LearningReturnRoots,
} from "@ds/schemas";
import { Button } from "@ds/design-system/button";

/**
 * 017 EARS-1 · 014 EARS-6 — the sign-in link of the ONE guest control
 * «Войти / Регистрация» brings the visitor back to the page they were on
 * (#2487) — and, unlike the page's own registration button, registers nothing.
 *
 * What rides along is the LAND-ONLY эфир return (`@ds/schemas`
 * `formatLandOnlyReturnTarget`, 014 EARS-6 amendment 2026-09-30): the event page
 * reconstructed by the return whitelist plus the fixed `?intent=land` marker. The
 * visitor comes back to the page and is NEVER registered — the header asks to
 * sign in, not to take part; registration stays the page's own button, whose
 * bare-page return keeps meaning «register me».
 *
 * A LEARNING page (024 EARS-22, 023 EARS-8; #4801) rides as its bare path: the
 * doors register nothing for it, so it needs no marker. Only the path is read,
 * so the school's interest marker (023 EARS-7) never rides along. Which learning
 * pages exist is host data (`learningRoots`).
 *
 * Any other page — home, a feed, the room, the auth doors themselves (`/login`, `/register`,
 * `/verify`, `/reset`) — carries nothing and the door lands on the surface
 * default, as it would with no target at all. The event page's hybrid tab
 * (020 LD-4, `?mode=online|offline`) rides along — the codec admits exactly that
 * one param (014 amendment 2026-10-19), so a visitor who signs in from the
 * «онлайн» tab lands back on it (#3308). Only `mode`, only one of the two
 * literals: any other query (`utm_*`, `?mode=ONLINE`) drops, and an unknown
 * tab drops the tab alone, never the page. No new validator and no host
 * list: the rules are the ones the landing codec and the doors already apply.
 * (`@ds/schemas` is read directly because the §4 package graph allows this
 * package `@ds/schemas` and `@ds/design-system` only.)
 */
export function guestLoginHref(
  loginHref: string,
  pathname: string | null | undefined,
  mode?: string | null,
  learningRoots: LearningReturnRoots = {},
): string {
  const tab =
    mode && (RETURN_TARGET_MODES as readonly string[]).includes(mode)
      ? `?mode=${mode}`
      : "";
  const target = pathname
    ? (formatLandOnlyReturnTarget(`${pathname}${tab}`) ??
      parseLearningReturnTarget(pathname, learningRoots))
    : null;
  if (!target) return loginHref;
  const sep = loginHref.includes("?") ? "&" : "?";
  return `${loginHref}${sep}returnTo=${encodeURIComponent(target)}`;
}

/**
 * The client half of the guest cluster: the chrome is mounted from a layout, so
 * only the client knows the page it is drawn on (`usePathname`) and the tab it
 * shows (`useSearchParams`, read for `mode` alone).
 *
 * 003 EARS-61 — a plain `<a>`, not a Next router link: the entry acts only on a
 * top-level document navigation, and a router link would prefetch it (one
 * sign-in transaction per guest page view) and soft-navigate on the click.
 */
export function GuestLoginLink({
  loginHref,
  label,
  learningRoots,
}: {
  loginHref: string;
  label: string;
  learningRoots?: LearningReturnRoots | undefined;
}) {
  const pathname = usePathname();
  const mode = useSearchParams()?.get("mode");
  return (
    <Button asChild variant="header-action" size="menu-chip">
      <a
        data-testid="shell-login"
        href={guestLoginHref(loginHref, pathname, mode, learningRoots)}
      >
        {label}
      </a>
    </Button>
  );
}
