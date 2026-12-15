/**
 * DI token carrying the period of the account-sync tick in ms (003 EARS-19,
 * `RECONCILE_SWEEP_INTERVAL_MS`); `0` disables the background sync.
 */
export const RECONCILE_SWEEP_INTERVAL_MS = Symbol(
  "RECONCILE_SWEEP_INTERVAL_MS",
);
