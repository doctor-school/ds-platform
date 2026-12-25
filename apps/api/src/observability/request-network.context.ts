import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The per-request network context (#4331): the caller's masked network
 * (`ip24`, {@link maskIpPrefix}) and the Fastify request id. Opened by
 * {@link RequestNetworkHooks} at the very first Fastify `onRequest` hook and
 * re-entered at `preHandler`, so every auth audit row a request writes — from an
 * `onRequest` session hook, a guard, or a handler after body parsing — carries
 * the same masked network without threading an IP through ~50 emitter
 * signatures (the same reasoning as `audit-context.ts`, 010 EARS-3).
 *
 * Empty outside an HTTP request (jobs, scripts): the ledger then records no
 * `ip24`, which is the truth — there was no client network.
 */
export interface RequestNetworkContext {
  ip24: string | null;
  requestId: string;
  /** When the request had arrived whole, its body included; null until then. */
  receivedAt: Date | null;
}

export const requestNetworkStore =
  new AsyncLocalStorage<RequestNetworkContext>();

/** The current request's masked network, or `null` outside an HTTP request. */
export function currentIp24(): string | null {
  return requestNetworkStore.getStore()?.ip24 ?? null;
}

/**
 * When the current request had arrived whole; now, outside an HTTP request. A
 * vote is in time by this moment (052 EARS-6), so it is never the arrival of the
 * headers alone: a client could hold the body back until it has seen the results.
 */
export function requestReceivedAt(): Date {
  return requestNetworkStore.getStore()?.receivedAt ?? new Date();
}
