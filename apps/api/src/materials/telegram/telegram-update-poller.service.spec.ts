import net, { type AddressInfo } from "node:net";
import { Logger } from "@nestjs/common";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeTelegramBotApi } from "./telegram-bot-api.fake.js";
import { TelegramUpdatePoller } from "./telegram-update-poller.service.js";
import type { TelegramFeedSource } from "./telegram.feed-source.js";
import type { TelegramPreviewService } from "./telegram-preview.service.js";
import type { TelegramUpdateCursorRepository } from "./telegram-update-cursor.repository.js";

// 048 EARS-24 (#4168) — the poller's lock connection over a link that died
// without a reset. The peer is a local socket server speaking just enough of
// the Postgres protocol, so the real `pg.Client` meets a real silent socket:
// it answers the lock query, then treats the keep-alive `select 1` of the
// FIRST session as `firstPing` says, and never closes a socket itself.

const PASSWORD = "lock-password";

function message(type: string, body: Buffer = Buffer.alloc(0)): Buffer {
  const head = Buffer.alloc(5);
  head.write(type, 0, "latin1");
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const READY = message("Z", Buffer.from("I"));
const AUTH_OK = message("R", Buffer.alloc(4));

/** One row `locked = true` answering the extended-protocol lock query. */
function lockedRow(): Buffer {
  const column = Buffer.alloc(18);
  column.writeInt32BE(16, 6); // type oid: bool
  column.writeInt16BE(1, 10);
  column.writeInt32BE(-1, 12);
  return Buffer.concat([
    message("1"),
    message("2"),
    message(
      "T",
      Buffer.concat([Buffer.from([0, 1]), Buffer.from("locked\0"), column]),
    ),
    message("D", Buffer.from([0, 1, 0, 0, 0, 1, 0x74])),
    message("C", Buffer.from("SELECT 1\0")),
    READY,
  ]);
}

const queryError = () =>
  Buffer.concat([
    message("E", Buffer.from("SERROR\0C57014\0Mcanceled\0\0")),
    READY,
  ]);

class SilentPostgres {
  /** Frontend message types seen, per session. */
  readonly sessions: string[][] = [];
  private readonly sockets = new Set<net.Socket>();
  private readonly server: net.Server;

  constructor(private readonly firstPing: "hangs" | "fails") {
    this.server = net.createServer({ allowHalfOpen: true }, (socket) =>
      this.serve(socket),
    );
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    return (this.server.address() as AddressInfo).port;
  }

  close(): void {
    for (const socket of this.sockets) socket.destroy();
    this.server.close();
  }

  private serve(socket: net.Socket): void {
    const seen: string[] = [];
    const first = this.sessions.push(seen) === 1;
    this.sockets.add(socket);
    socket.on("error", () => undefined);
    let buffered = Buffer.alloc(0);
    let started = false;
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (;;) {
        // The startup message alone has no type byte.
        const offset = started ? 1 : 0;
        if (buffered.length < offset + 4) return;
        const size = offset + buffered.readInt32BE(offset);
        if (buffered.length < size) return;
        const type = started ? String.fromCharCode(buffered[0]!) : "startup";
        buffered = buffered.subarray(size);
        seen.push(type);
        if (!started) {
          started = true;
          socket.write(Buffer.concat([AUTH_OK, READY]));
        } else if (type === "S") {
          socket.write(lockedRow());
        } else if (type === "Q" && first && this.firstPing === "fails") {
          socket.write(queryError());
        }
      }
    });
  }
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setImmediate(resolve));
}

describe("048 Telegram update poller — the lock connection (#4168)", () => {
  let server: SilentPostgres;
  let poller: TelegramUpdatePoller;
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    for (const level of ["log", "warn", "error"] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => {
        lines.push(String(line));
      });
    }
    // Socket I/O stays real; only the client-side timeouts are driven.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    server.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function polling(firstPing: "hangs" | "fails") {
    server = new SilentPostgres(firstPing);
    const port = await server.listen();
    const telegram = new FakeTelegramBotApi();
    vi.spyOn(telegram, "getUpdates").mockResolvedValue([]);
    poller = new TelegramUpdatePoller(
      { botToken: "123456:token" },
      telegram,
      {} as TelegramFeedSource,
      {} as TelegramPreviewService,
      {
        nextOffset: async () => 0,
        markPolled: async () => undefined,
      } as unknown as TelegramUpdateCursorRepository,
      {
        options: {
          connectionString: `postgres://poller:${PASSWORD}@127.0.0.1:${port}/ds`,
          connectionTimeoutMillis: 5_000,
          statement_timeout: 5_000,
        },
      } as unknown as pg.Pool,
    );
    expect(await poller.pollOnce()).toEqual({ kind: "polled", processed: 0 });
    expect(lines).toEqual([]);
  }

  const lockLines = () =>
    lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === "telegram_poller_lock_lost");

  it("048 EARS-24: when a query on the lock connection never settles, the system shall log it, close that connection and take the lock again", async () => {
    const keepAlive = vi.spyOn(net.Socket.prototype, "setKeepAlive");
    await polling("hangs");
    expect(keepAlive).toHaveBeenCalledWith(true, expect.any(Number));

    const next = poller.pollOnce();
    await until(() => server.sessions[0]!.includes("Q"));
    // Past the server-side statement timeout the client waits no longer.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await next).toEqual({ kind: "polled", processed: 0 });

    expect(server.sessions).toHaveLength(2);
    expect(lockLines()).toEqual([
      {
        event: "telegram_poller_lock_lost",
        reason: "timeout",
        error: "Error",
      },
    ]);
    expect(lines.join("\n")).not.toContain(PASSWORD);
  });

  it("048 EARS-24: when a lock query fails and the connection does not close, the system shall log it, stop waiting for the close and take the lock again", async () => {
    await polling("fails");

    const next = poller.pollOnce();
    // The goodbye (`X`) is sent; the peer never closes its side.
    await until(() => server.sessions[0]!.includes("X"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await next).toEqual({ kind: "polled", processed: 0 });

    expect(server.sessions).toHaveLength(2);
    expect(lockLines()).toEqual([
      {
        event: "telegram_poller_lock_lost",
        reason: "query_failed",
        error: "error",
        code: "57014",
      },
    ]);
  });
});
