"use client";

import { StorefrontServerError } from "@ds/storefront-shell/server-error";

/**
 * #1652 — a route that failed on the server and has no error screen of its own:
 * the failed-page state of the platform's one error page, inside the Academy
 * shell (the root layout's chrome and footer).
 */
export default StorefrontServerError;
