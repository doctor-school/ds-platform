import type { Server, ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { Logger, type INestApplication } from "@nestjs/common";

import { closeRedisClients } from "./outside-call/redis-client.js";

/**
 * The api's stop (#5030).
 *
 * Nest's own shutdown hooks run every `onModuleDestroy` first and close the HTTP
 * server last, so a request in flight lost the database pool; Fastify answers a
 * request that arrives while closing with a 503; and `server.close()` waits for
 * every connection that is not idle at that moment. The request in flight at the
 * signal is answered with `keep-alive`, so its connection then sits idle for the
 * 72 s keep-alive timeout, and one that never carried a request counts as busy:
 * either held the process until Docker killed it after 10 s.
 *
 * So the HTTP side drains first, with the whole application still working, and
 * only then is the application closed, its Redis connections last. The process then
 * ends by itself; one that something still holds is ended after `CLOSE_MS`.
 */

/** A connection accepted just before the signal may still send its request. */
const UNUSED_GRACE_MS = 500;
/**
 * The longest wait for requests in flight. Docker kills after 10 s; the rest is for the
 * poller's lock, the pool and Redis (`REDIS_COMMAND_LIMIT_MS`).
 */
const DRAIN_MS = 6_000;
/** The longest time from the last answer to the end of the process. */
const CLOSE_MS = 3_000;

export interface ApiStopOptions {
  unusedGraceMs?: number;
  drainMs?: number;
  closeMs?: number;
  /** Ends a process still held `closeMs` after the last answer; unset, nothing does. */
  exit?: (code: number) => void;
}

/**
 * Follow the server's connections and return its one-time stop. Call it before
 * the server listens.
 */
export function prepareApiStop(
  app: INestApplication,
  {
    unusedGraceMs = UNUSED_GRACE_MS,
    drainMs = DRAIN_MS,
    closeMs = CLOSE_MS,
    exit,
  }: ApiStopOptions = {},
): () => Promise<void> {
  const server = app.getHttpServer() as Server;
  const unused = new Set<Socket>();
  const inFlight = new Set<ServerResponse>();
  let draining = false;

  server.on("connection", (socket) => {
    unused.add(socket);
    socket.once("close", () => unused.delete(socket));
  });
  // Before the framework's own listener, which may answer at once.
  server.prependListener("request", (req, res) => {
    unused.delete(req.socket);
    inFlight.add(res);
    res.once("close", () => {
      inFlight.delete(res);
      // An answer whose headers left before the signal keeps its connection, idle now.
      if (draining) setImmediate(() => server.closeIdleConnections());
    });
    if (draining) closeAfterAnswer(res);
  });

  const drain = async (): Promise<void> => {
    if (!server.listening) return;
    draining = true;
    for (const res of inFlight) closeAfterAnswer(res);
    const closed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    const unusedTimer = setTimeout(() => {
      for (const socket of unused) socket.destroy();
    }, unusedGraceMs);
    const drainTimer = setTimeout(() => {
      new Logger("ApiShutdown").warn(
        `${inFlight.size} request(s) still unanswered ${drainMs} ms after the stop signal — closing their connections`,
      );
      server.closeAllConnections();
    }, drainMs);
    await closed;
    clearTimeout(unusedTimer);
    clearTimeout(drainTimer);
  };

  let stopping: Promise<void> | undefined;
  const run = async (): Promise<void> => {
    await drain();
    // Unref'd, so a process that nothing holds ends before it, by itself.
    if (exit)
      setTimeout(() => {
        new Logger("ApiShutdown").error(
          `still held ${closeMs} ms after the last answer by: ${process.getActiveResourcesInfo().join(", ") || "nothing listed"} — exiting`,
        );
        exit(1);
      }, closeMs).unref();
    await app.close();
    // Last: a module that is closing may still use them.
    await closeRedisClients();
  };
  return () => (stopping ??= run());
}

function closeAfterAnswer(res: ServerResponse): void {
  if (!res.headersSent) res.setHeader("Connection", "close");
}
