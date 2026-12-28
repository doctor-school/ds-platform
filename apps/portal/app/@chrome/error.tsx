"use client";

/**
 * #1652 — a failed header leaves its place empty. Without this boundary the
 * root `error.tsx` would draw the whole error page in the header's place, above
 * a page that did load: it guards every slot of the root layout.
 */
export default function ChromeError() {
  return null;
}
