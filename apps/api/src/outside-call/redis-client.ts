import { Logger } from "@nestjs/common";
import { Redis } from "ioredis";

import { REDIS_CLIENT_OPTIONS } from "./redis-options.js";

const clients = new Set<Redis>();

/**
 * The one way the API opens a Redis client: the shared options, a connection error
 * logged instead of thrown as an unhandled `error` event, and a place among the
 * clients the stop closes. `name` is the logger's.
 */
export function openRedisClient(url: string, name: string): Redis {
  const redis = new Redis(url, REDIS_CLIENT_OPTIONS);
  const logger = new Logger(name);
  redis.on("error", (e: Error) =>
    logger.error(`redis connection error: ${e.message}`),
  );
  clients.add(redis);
  return redis;
}

/**
 * Close every client, each after the commands it was given (#5030). One left open
 * keeps the stopped process alive: a container's main process does not die of the
 * signal it sends itself, so Docker killed the API after 10 s at every release.
 */
export async function closeRedisClients(): Promise<void> {
  const open = [...clients];
  clients.clear();
  await Promise.all(open.map(close));
}

async function close(redis: Redis): Promise<void> {
  // `quit` waits for the answers still due; on a client that never connected it would
  // connect first. A Redis that is gone or silent fails it within the command limit.
  if (redis.status !== "wait") await redis.quit().catch(() => undefined);
  redis.disconnect();
}
