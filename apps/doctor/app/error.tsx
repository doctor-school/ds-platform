"use client";

import { StandaloneServerError } from "@ds/storefront-shell/server-error";

/**
 * #1652 — a failure with no frame around it: the live room, which draws its own
 * header, and the storefront frame itself.
 */
export default StandaloneServerError;
