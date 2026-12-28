import { once } from "node:events";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  type OnModuleDestroy,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prepareApiStop } from "./api-shutdown.js";

// #5030 — the api's stop on SIGTERM. What kept the old container alive until
// Docker's kill was not an idle connection (Node closes those): it was the
// connection of a request in flight at the signal, answered with `keep-alive`
// and idle from then on, and a connection that never carried a request.

/** Stands in for the database pool: closed ⇒ a request that needs it fails. */
@Injectable()
class Pool implements OnModuleDestroy {
  open = true;
  onModuleDestroy(): void {
    this.open = false;
  }
}

let release: () => void = () => {};

@Controller()
class ProbeController {
  constructor(private readonly pool: Pool) {}

  @Get("fast")
  fast(): string {
    return "fast";
  }

  @Get("slow")
  async slow(): Promise<string> {
    await new Promise<void>((resolve) => (release = resolve));
    if (!this.pool.open) throw new Error("the pool is closed");
    return "slow";
  }

  @Post("echo")
  @HttpCode(200)
  echo(@Body() body: { said: string }): string {
    if (!this.pool.open) throw new Error("the pool is closed");
    return body.said;
  }
}
Reflect.defineMetadata("design:paramtypes", [Pool], ProbeController);

@Module({ controllers: [ProbeController], providers: [Pool] })
class ProbeModule {}

/** One raw HTTP/1.1 connection: what it received, and when it closed. */
class Client {
  received = "";
  closed = false;
  private constructor(private readonly socket: net.Socket) {
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => (this.received += String(chunk)));
    socket.on("error", () => {});
    socket.on("close", () => (this.closed = true));
  }
  static async open(port: number): Promise<Client> {
    const socket = net.connect(port, "127.0.0.1");
    await once(socket, "connect");
    return new Client(socket);
  }
  get(path: string): void {
    this.socket.write(`GET ${path} HTTP/1.1\r\nHost: api\r\n\r\n`);
  }
  write(text: string): void {
    this.socket.write(text);
  }
  async until(text: string): Promise<void> {
    for (let i = 0; i < 200 && !this.received.includes(text); i += 1)
      await sleep(10);
    expect(this.received).toContain(text);
  }
  destroy(): void {
    this.socket.destroy();
  }
}

describe("the api stops without losing a request (#5030)", () => {
  let app: NestFastifyApplication;
  let stop: () => Promise<void>;
  let port: number;
  const clients: Client[] = [];
  const connect = async () => {
    const client = await Client.open(port);
    clients.push(client);
    return client;
  };

  beforeEach(async () => {
    app = await NestFactory.create<NestFastifyApplication>(
      ProbeModule,
      new FastifyAdapter(),
      { logger: false },
    );
    stop = prepareApiStop(app, { unusedGraceMs: 200, drainMs: 1500 });
    await app.listen(0, "127.0.0.1");
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterEach(() => {
    release();
    for (const client of clients.splice(0)) client.destroy();
  });

  it("finishes the request in flight with the pool still open, then closes its connection", async () => {
    const idle = await connect();
    idle.get("/fast");
    await idle.until("fast");
    const busy = await connect();
    busy.get("/slow");
    await sleep(50);

    const stopped = stop();
    await sleep(100);
    expect(idle.closed).toBe(true);
    expect(busy.closed).toBe(false);
    const answeredAt = Date.now();
    release();
    await stopped;
    // Not the 72 s keep-alive timeout the connection would sit through.
    expect(Date.now() - answeredAt).toBeLessThan(500);

    await busy.until("slow");
    expect(busy.received).toMatch(/^HTTP\/1\.1 200 /);
    expect(busy.received).toMatch(/connection: close/i);
    await expect(Client.open(port)).rejects.toThrow();
  });

  it("answers a request that arrives while it is closing, never with a 503", async () => {
    const busy = await connect();
    busy.get("/slow");
    // Accepted before the signal, its request sent only after it.
    const late = await connect();
    await sleep(50);

    const stopped = stop();
    await sleep(50);
    late.write(
      'POST /echo HTTP/1.1\r\nHost: api\r\nContent-Type: application/json\r\nContent-Length: 15\r\n\r\n{"said":"late"}',
    );
    await late.until("late");
    expect(late.received).toMatch(/^HTTP\/1\.1 200 /);
    expect(late.received).toMatch(/connection: close/i);
    release();
    await stopped;
  });

  it("does not wait for a connection that never sends a request", async () => {
    const unused = await connect();
    const started = Date.now();
    await stop();
    expect(Date.now() - started).toBeLessThan(1000);
    await sleep(20);
    expect(unused.closed).toBe(true);
  });

  it("stops within its bound when a request never ends", async () => {
    const stuck = await connect();
    stuck.get("/slow");
    await sleep(50);
    const started = Date.now();
    await stop();
    expect(Date.now() - started).toBeLessThan(2500);
    await sleep(20);
    expect(stuck.closed).toBe(true);
  });

  it("keeps its limit from the signal: later work gets the rest of it, a held process ends there", async () => {
    const exits: number[] = [];
    const own = await NestFactory.create<NestFastifyApplication>(
      ProbeModule,
      new FastifyAdapter(),
      { logger: false },
    );
    // The shipped limits: a code mail of a slow provider goes on after its answer.
    const stopOwn = prepareApiStop(own, { exit: (code) => exits.push(code) });
    await own.listen(0, "127.0.0.1");
    port = (own.getHttpServer().address() as AddressInfo).port;
    const busy = await connect();
    busy.get("/slow");
    await sleep(50);

    const signalled = Date.now();
    const stopped = stopOwn();
    await sleep(500);
    release();
    await stopped;
    await busy.until("slow");

    await sleep(5_000);
    expect(exits).toEqual([]);
    // This test process stays alive: the held one the limit is for.
    await vi.waitFor(() => expect(exits).toEqual([1]), 6_000);
    const lasted = Date.now() - signalled;
    expect(lasted).toBeGreaterThan(8_900);
    expect(lasted).toBeLessThan(9_500);
  }, 15_000);

  it("stops once, however many signals come", async () => {
    expect(stop()).toBe(stop());
    await stop();
  });
});
