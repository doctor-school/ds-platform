/**
 * DI token carrying the period of the account-sync tick in ms (003 EARS-19,
 * `ACCOUNT_SYNC_INTERVAL_MS`); `0` disables the background sync.
 */
export const ACCOUNT_SYNC_INTERVAL_MS = Symbol("ACCOUNT_SYNC_INTERVAL_MS");
