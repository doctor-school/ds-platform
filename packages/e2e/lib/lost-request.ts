/**
 * When the read of the route list is asked again (#5239). The rule is that of the
 * health read before the tests (`readHealth`, `tools/staging/e2e-stage.mjs`, #5251).
 * A package cannot import from `tools/`, so the pair stands here as well, and
 * `tools/staging/lost-request.test.mjs` holds the two together. That test loads this
 * file in plain Node: it imports nothing.
 */

/** The waits before the 2nd, 3rd and 4th attempt. */
export const LOST_REQUEST_PAUSES_MS: readonly number[] = [2_000, 5_000, 15_000];

/** The edge's own word that the app behind it gave no answer. */
export const LOST_REQUEST_STATUSES: readonly number[] = [502, 503, 504];

/** The time limit of one attempt. */
export const LOST_REQUEST_TIMEOUT_MS = 30_000;
