"use client";

import { StandaloneServerError } from "@ds/storefront-shell/server-error";

/**
 * #1652 — a failed room: the frame draws no header, footer or landmark on the
 * room's address (`ROOM_SHELL_PATHS`), so the state stands alone on the page.
 */
export default StandaloneServerError;
