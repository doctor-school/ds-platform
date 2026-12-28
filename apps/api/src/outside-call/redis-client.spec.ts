import { readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeRedisClients, openRedisClient } from "./redis-client.js";

/** Enough of Redis for a client: `INFO`, `QUIT`, `OK` for the rest. */
function answer(chunk: string): string {
  return chunk
    .split(/(?=\*\d+\r\n)/)
    .map((command) => {
      if (/\r\ninfo\r\n/i.test(command))
        return "$17\r\nredis_version:7.4\r\n";
      return "+OK\r\n";
    })
    .join("");
}

describe("the api's Redis clients (#5030)", () => {
  let server: net.Server;
  let url: string;
  let commands: string;
  const sockets = new Set<net.Socket>();

  beforeEach(async () => {
    commands = "";
    sockets.clear();
    server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {});
      socket.setEncoding("utf8").on("data", (chunk) => {
        commands += String(chunk);
        socket.write(answer(String(chunk)));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `redis://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await closeRedisClients();
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => server.close(done));
  });

  it("closes a used connection, after the commands sent before", async () => {
    const redis = openRedisClient(url, "Spec");
    await redis.set("a", "1");
    const pending = redis.set("b", "2");
    await closeRedisClients();
    await expect(pending).resolves.toBe("OK");
    await vi.waitFor(() => expect(redis.status).toBe("end"));
    expect(commands).toMatch(/quit/i);
  });

  it("does not connect a client nobody used, only to close it", async () => {
    const redis = openRedisClient(url, "Spec");
    await closeRedisClients();
    expect(redis.status).toBe("end");
    expect(sockets.size).toBe(0);
    expect(commands).toBe("");
  });

  // An open client keeps the stopped api alive until Docker kills it.
  it("is the only way the api opens a client", () => {
    const src = join(import.meta.dirname, "..");
    const own = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.ts$/.test(file) && !/\.spec\.ts$/.test(file))
      .filter((file) =>
        /new (Redis|IORedis)\(/.test(readFileSync(join(src, file), "utf8")),
      );
    expect(own.map((file) => file.replaceAll("\\", "/"))).toEqual([
      "outside-call/redis-client.ts",
    ]);
  });
});
