"use client";

import "./globals.css";
import { StorefrontGlobalError } from "@ds/storefront-shell/server-error";

import { ROOT_HTML } from "./root-html";

/** #1652 — the root layout failed: the same state as a document of its own. */
export default function GlobalError() {
  return <StorefrontGlobalError html={ROOT_HTML} followSystemTheme={false} />;
}
