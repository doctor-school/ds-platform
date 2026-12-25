"use client";

import type { ComponentProps } from "react";
import NextLink from "next/link";

/**
 * The router's link of a card in an Academy catalogue: «назад» then returns to
 * the same place in the list. Without prefetch — a screen of cards would ask for
 * every page on it. A client module: a server page passes it to a client card.
 */
export function CardLink({ href = "", ...rest }: ComponentProps<"a">) {
  return <NextLink {...rest} href={href} prefetch={false} />;
}
