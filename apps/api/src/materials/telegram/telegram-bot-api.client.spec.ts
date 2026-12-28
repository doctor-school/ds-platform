import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  TelegramBotApiClient,
  type TelegramCallLogger,
} from "./telegram-bot-api.client.js";
import {
  TelegramBotApiError,
  TelegramNotConfiguredError,
} from "./telegram-bot-api.types.js";

// 048 ADR-0011 §2.2 channel #10 (#3994) — the only caller of api.telegram.org:
// typed methods, Zod-checked parameters and responses, the token never in a
// logged or thrown string, one structured log line per call (EARS-36).

const TOKEN = "123456:AAH-secret_token-value";

interface Captured {
  url: string;
  body: unknown;
}

function harness(
  respond: (url: string) => Response | Promise<Response>,
  token: string | null = TOKEN,
) {
  const calls: Captured[] = [];
  const lines: Record<string, unknown>[] = [];
  const logger: TelegramCallLogger = {
    log: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  };
  const client = new TelegramBotApiClient(token, {
    fetchImpl: async (url, init) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return respond(url);
    },
    logger,
    timeoutMs: 1000,
  });
  return { client, calls, lines };
}

const ok = (result: unknown) =>
  new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("048 Telegram Bot API client", () => {
  it("048 EARS-36: when the client calls the Bot API, the system shall log the method, HTTP status, duration and outcome only, never the token", async () => {
    const { client, calls, lines } = harness(() =>
      ok({ id: -1001, type: "channel", username: "bbmacademy", title: "t" }),
    );
    const chat = await client.getChat("@bbmacademy");
    expect(chat).toEqual({
      id: -1001,
      type: "channel",
      username: "bbmacademy",
    });
    expect(calls).toEqual([
      {
        url: `https://api.telegram.org/bot${TOKEN}/getChat`,
        body: { chat_id: "@bbmacademy" },
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]!).sort()).toEqual(
      ["durationMs", "event", "httpStatus", "method", "outcome"].sort(),
    );
    expect(lines[0]).toMatchObject({
      method: "getChat",
      httpStatus: 200,
      outcome: "ok",
    });
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
  });

  it("048 EARS-36: when a call fails, the system shall throw and log without the token", async () => {
    const failures: Array<() => Response | Promise<Response>> = [
      () =>
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: "chat not found",
          }),
          { status: 400 },
        ),
      () => {
        throw new TypeError(
          `fetch failed for https://api.telegram.org/bot${TOKEN}/getMe`,
        );
      },
      () => ok({ unexpected: true }),
    ];
    for (const fail of failures) {
      const { client, lines } = harness(fail);
      const error = await client.getMe().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(TelegramBotApiError);
      const text = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ""}`;
      expect(text).not.toContain(TOKEN);
      expect(JSON.stringify(lines)).not.toContain(TOKEN);
      // A network failure of a read is retried (#4472): one line per attempt.
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line.outcome).not.toBe("ok");
    }
  });

  it("048 EARS-24: when the poller stops and cuts its long poll short, the system shall log the call as aborted at info level, not as a timeout warning", async () => {
    const infos: Record<string, unknown>[] = [];
    const warnings: Record<string, unknown>[] = [];
    const stop = new AbortController();
    const client = new TelegramBotApiClient(TOKEN, {
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(
              new DOMException("This operation was aborted", "AbortError"),
            ),
          );
        }),
      logger: {
        log: (line) => infos.push(line),
        warn: (line) => warnings.push(line),
      },
      timeoutMs: 1000,
    });
    const polling = client
      .getUpdates(
        {
          offset: 0,
          limit: 100,
          timeout: 50,
          allowed_updates: ["channel_post", "edited_channel_post"],
        },
        { timeoutMs: 65_000, signal: stop.signal },
      )
      .then(
        () => null,
        (e: unknown) => e,
      );
    stop.abort();
    const error = await polling;
    expect(error).toBeInstanceOf(TelegramBotApiError);
    expect((error as TelegramBotApiError).outcome).toBe("aborted");
    expect(warnings).toEqual([]);
    expect(infos).toEqual([
      expect.objectContaining({ method: "getUpdates", outcome: "aborted" }),
    ]);
  });

  it("048 EARS-36: when parameters are not of the typed shape, the system shall refuse before calling", async () => {
    const { client, calls } = harness(() => ok(true));
    await expect(client.getChat("@x" as never)).rejects.toThrow();
    await expect(client.getFile("../etc")).rejects.toThrow();
    await expect(client.downloadFile("photos/../../x")).rejects.toThrow();
    await expect(
      client.getUpdates({
        offset: 0,
        limit: 100,
        timeout: 51,
        allowed_updates: ["channel_post"],
      }),
    ).rejects.toThrow();
    await expect(
      client.getUpdates({
        offset: 0,
        limit: 100,
        timeout: 50,
        allowed_updates: ["message" as never],
      }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("048 EARS-24: when the connector is not configured, the system shall call nothing", async () => {
    const { client, calls } = harness(() => ok(true), null);
    await expect(client.getMe()).rejects.toBeInstanceOf(
      TelegramNotConfiguredError,
    );
    expect(calls).toEqual([]);
  });

  it("048 EARS-24: getUpdates long-polls from the offset for the two update types, with an HTTP timeout past Telegram's wait", async () => {
    const { client, calls } = harness(() =>
      ok([{ update_id: 41, channel_post: { message_id: 1 } }]),
    );
    const signal = new AbortController().signal;
    const updates = await client.getUpdates(
      {
        offset: 41,
        limit: 100,
        timeout: 50,
        allowed_updates: ["channel_post", "edited_channel_post"],
      },
      { timeoutMs: 65_000, signal },
    );
    expect(updates).toEqual([
      { update_id: 41, channel_post: { message_id: 1 } },
    ]);
    expect(calls[0]).toEqual({
      url: `https://api.telegram.org/bot${TOKEN}/getUpdates`,
      body: {
        offset: 41,
        limit: 100,
        timeout: 50,
        allowed_updates: ["channel_post", "edited_channel_post"],
      },
    });
  });

  it("048 EARS-24: deleteWebhook always keeps the pending updates", async () => {
    const { client, calls } = harness(() => ok(true));
    await client.deleteWebhook();
    expect(calls[0]).toEqual({
      url: `https://api.telegram.org/bot${TOKEN}/deleteWebhook`,
      body: { drop_pending_updates: false },
    });
  });

  it("048 EARS-24: a getUpdates answer without an update id is refused as an invalid response", async () => {
    const { client } = harness(() => ok([{ channel_post: {} }]));
    await expect(
      client.getUpdates({
        offset: 0,
        limit: 100,
        timeout: 0,
        allowed_updates: ["channel_post"],
      }),
    ).rejects.toMatchObject({ outcome: "invalid_response" });
  });

  it("048 EARS-29: the file download refuses a body over the limit", async () => {
    const { client, calls } = harness(
      () => new Response(new Uint8Array(32), { status: 200 }),
    );
    await expect(
      client.downloadFile("photos/file_1.jpg", 16),
    ).rejects.toMatchObject({
      outcome: "too_large",
    });
    expect(calls[0]!.url).toBe(
      `https://api.telegram.org/file/bot${TOKEN}/photos/file_1.jpg`,
    );
    const small = harness(
      () => new Response(new Uint8Array(8), { status: 200 }),
    );
    expect(
      (await small.client.downloadFile("photos/file_1.jpg", 16)).length,
    ).toBe(8);
  });
});

// #4472 — from the RF hosting many NEW connections to api.telegram.org never
// complete their TCP handshake; a fresh socket usually gets through. A read
// therefore gets a short per-attempt budget and a bounded number of fresh
// attempts, each logged as its own call; once they are used up the failure
// stands.
describe("048 Telegram Bot API client — fresh attempts of idempotent reads (#4472)", () => {
  /** A fetch whose n-th call stalls (settles only on abort) when `stalls(n)`. */
  function stalling(
    stalls: (attempt: number) => boolean,
    answer: () => Response,
    timeoutMs = 1000,
  ) {
    const lines: Record<string, unknown>[] = [];
    let attempts = 0;
    const client = new TelegramBotApiClient(TOKEN, {
      fetchImpl: (_url, init) => {
        attempts += 1;
        if (!stalls(attempts)) return Promise.resolve(answer());
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(
              init.signal?.reason ??
                new DOMException("The operation timed out.", "TimeoutError"),
            ),
          );
        });
      },
      logger: { log: (l) => lines.push(l), warn: (l) => lines.push(l) },
      timeoutMs,
      readAttemptTimeoutMs: 20,
    });
    return { client, lines, attempts: () => attempts };
  }

  it("048 EARS-31: when a read's connection stalls, the system shall retry it on a fresh attempt and log each attempt", async () => {
    const h = stalling(
      (n) => n <= 2,
      () => ok({ id: -1001, type: "channel", username: "bbmacademy" }),
    );
    const chat = await h.client.getChat("@bbmacademy");
    expect(chat.id).toBe(-1001);
    expect(h.attempts()).toBe(3);
    expect(h.lines.map((l) => [l.method, l.outcome])).toEqual([
      ["getChat", "timeout"],
      ["getChat", "timeout"],
      ["getChat", "ok"],
    ]);
  });

  // #5030: the poller asks these before its first poll; without the signal a dead
  // link held the api's stop through all eight attempts.
  it("048 EARS-24: when the poller stops, the system shall cut getMe and deleteWebhook short, with no further attempt", async () => {
    for (const method of ["getMe", "deleteWebhook"] as const) {
      const h = stalling(
        () => true,
        () => ok(true),
      );
      const stop = new AbortController();
      const call = h.client[method]({ signal: stop.signal });
      stop.abort();
      await expect(call).rejects.toMatchObject({ outcome: "aborted" });
      expect(h.attempts()).toBe(1);
    }
  });

  it("048 EARS-31: when a read loses seven attempts on transport and the eighth answers, the system shall return the result", async () => {
    const h = stalling(
      (n) => n <= 7,
      () => ok({ id: -1001, type: "channel", username: "bbmacademy" }),
    );
    expect((await h.client.getChat("@bbmacademy")).id).toBe(-1001);
    expect(h.lines.map((l) => l.outcome)).toEqual([
      ...Array.from({ length: 7 }, () => "timeout"),
      "ok",
    ]);
  });

  it("048 EARS-29: when the file download loses an attempt on transport, the system shall download it on a later one, giving up after three", async () => {
    const recovering = stalling(
      (n) => n <= 2,
      () => new Response(new Uint8Array(8), { status: 200 }),
      20,
    );
    expect(
      (await recovering.client.downloadFile("photos/file_1.jpg")).length,
    ).toBe(8);
    expect(recovering.lines.map((l) => [l.method, l.outcome])).toEqual([
      ["downloadFile", "timeout"],
      ["downloadFile", "timeout"],
      ["downloadFile", "ok"],
    ]);

    const lost = stalling(
      () => true,
      () => ok(true),
      20,
    );
    await expect(
      lost.client.downloadFile("photos/file_1.jpg"),
    ).rejects.toMatchObject({ outcome: "timeout" });
    expect(lost.attempts()).toBe(3);
  });

  it("048 EARS-29: a file download answered with an HTTP error or a body over the limit is not retried", async () => {
    const missing = stalling(
      () => false,
      () => new Response(null, { status: 404 }),
    );
    await expect(
      missing.client.downloadFile("photos/file_1.jpg"),
    ).rejects.toMatchObject({ outcome: "http_error", httpStatus: 404 });
    expect(missing.attempts()).toBe(1);

    const large = stalling(
      () => false,
      () => new Response(new Uint8Array(32), { status: 200 }),
    );
    await expect(
      large.client.downloadFile("photos/file_1.jpg", 16),
    ).rejects.toMatchObject({ outcome: "too_large" });
    expect(large.attempts()).toBe(1);
  });

  it("048 EARS-31: when every attempt of a read stalls, the system shall give up after a bounded number of attempts and report the timeout", async () => {
    const h = stalling(
      () => true,
      () => ok(true),
    );
    for (const read of [
      () => h.client.getMe(),
      () => h.client.getChatMember("@bbmacademy", 7),
      () => h.client.getFile("AgAD"),
      () => h.client.deleteWebhook(),
    ]) {
      const before = h.attempts();
      await expect(read()).rejects.toMatchObject({ outcome: "timeout" });
      expect(h.attempts() - before).toBe(8);
    }
  });

  it("048 EARS-31: a read refused by Telegram is not retried", async () => {
    const h = stalling(
      () => false,
      () =>
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "nope" }),
          { status: 400 },
        ),
    );
    await expect(h.client.getChat("@bbmacademy")).rejects.toMatchObject({
      outcome: "api_error",
    });
    expect(h.attempts()).toBe(1);
  });

  it("048 EARS-24: the long poll keeps its own single attempt and timeout", async () => {
    const h = stalling(
      () => true,
      () => ok([]),
    );
    await expect(
      h.client.getUpdates(
        {
          offset: 0,
          limit: 100,
          timeout: 0,
          allowed_updates: ["channel_post"],
        },
        { timeoutMs: 30 },
      ),
    ).rejects.toMatchObject({ outcome: "timeout" });
    expect(h.attempts()).toBe(1);
  });
});

// Real `fetch` against a local server: what a refused redirect looks like is
// the runtime's own behaviour, so a stubbed fetch would prove nothing.
describe("048 Telegram Bot API client — redirects (#4082)", () => {
  it("048 EARS-36: when a channel-#10 call is answered with a redirect, the system shall refuse it without following or retrying it, and log it without the token", async () => {
    const hits: string[] = [];
    const server = createServer((req, res) => {
      hits.push(req.url ?? "");
      res.writeHead(302, { location: `/elsewhere/bot${TOKEN}` });
      res.end();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const lines: Record<string, unknown>[] = [];
    const client = new TelegramBotApiClient(TOKEN, {
      fetchImpl: (url, init) =>
        fetch(
          url.replace("https://api.telegram.org", `http://127.0.0.1:${port}`),
          init,
        ),
      logger: { log: (l) => lines.push(l), warn: (l) => lines.push(l) },
    });
    try {
      for (const [method, run] of [
        ["getMe", () => client.getMe()],
        ["downloadFile", () => client.downloadFile("photos/file_1.jpg")],
        [
          "getUpdates",
          () =>
            client.getUpdates({
              offset: 0,
              limit: 100,
              timeout: 0,
              allowed_updates: ["channel_post"],
            }),
        ],
      ] as const) {
        hits.length = 0;
        lines.length = 0;
        const error = await run().then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toMatchObject({ method, outcome: "redirect_refused" });
        expect(hits).toHaveLength(1);
        expect(hits[0]).not.toContain("elsewhere");
        expect(lines).toEqual([
          expect.objectContaining({ method, outcome: "redirect_refused" }),
        ]);
        expect(
          `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ""} ${JSON.stringify(lines)}`,
        ).not.toContain(TOKEN);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

// Real `fetch` against a local server: how a body that stalls or resets after
// its headers fails is the runtime's own behaviour.
describe("048 Telegram Bot API client — a body lost after its headers (#4173)", () => {
  const chat = JSON.stringify({
    ok: true,
    result: { id: -1001, type: "channel", username: "bbmacademy" },
  });

  /** Run `use` against a server whose n-th answer `respond` writes. */
  async function serving(
    respond: (res: ServerResponse, attempt: number) => void,
    use: (
      client: TelegramBotApiClient,
      lines: Record<string, unknown>[],
    ) => Promise<void>,
  ) {
    let attempts = 0;
    const server = createServer((_req, res) => respond(res, ++attempts));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const lines: Record<string, unknown>[] = [];
    const client = new TelegramBotApiClient(TOKEN, {
      fetchImpl: (url, init) =>
        fetch(
          url.replace("https://api.telegram.org", `http://127.0.0.1:${port}`),
          init,
        ),
      logger: { log: (l) => lines.push(l), warn: (l) => lines.push(l) },
      readAttemptTimeoutMs: 500,
    });
    try {
      await use(client, lines);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  /** The headers and half of the body arrive; `then` decides what follows. */
  function half(res: ServerResponse, then: () => void = () => undefined) {
    res.writeHead(200, { "content-length": String(chat.length) });
    res.write(chat.slice(0, 20), then);
  }

  it.each([
    ["stalls", "timeout", (res: ServerResponse) => half(res)],
    [
      "resets",
      "network_error",
      (res: ServerResponse) => half(res, () => res.destroy()),
    ],
  ] as const)(
    "048 EARS-31: when a read's body %s after its headers, the system shall log a %s and retry it on a fresh attempt",
    async (_how, outcome, lose) => {
      await serving(
        (res, attempt) => (attempt === 1 ? lose(res) : res.end(chat)),
        async (client, lines) => {
          expect((await client.getChat("@bbmacademy")).id).toBe(-1001);
          expect(lines.map((l) => l.outcome)).toEqual([outcome, "ok"]);
        },
      );
    },
  );

  it("048 EARS-24: when the poller stops while a body is being read, the system shall report the call as aborted", async () => {
    const stop = new AbortController();
    await serving(
      (res) => half(res, () => setTimeout(() => stop.abort(), 50)),
      async (client, lines) => {
        await expect(
          client.getUpdates(
            {
              offset: 0,
              limit: 100,
              timeout: 0,
              allowed_updates: ["channel_post"],
            },
            { timeoutMs: 5_000, signal: stop.signal },
          ),
        ).rejects.toMatchObject({ outcome: "aborted" });
        expect(lines).toHaveLength(1);
      },
    );
  });

  it.each([
    [200, "invalid_response"],
    [502, "http_error"],
  ])(
    "048 EARS-31: when a read answers %i with a whole body that is not JSON, the system shall report %s without retrying it",
    async (status, outcome) => {
      await serving(
        (res) => res.writeHead(status).end("<html>"),
        async (client, lines) => {
          await expect(client.getChat("@bbmacademy")).rejects.toMatchObject({
            outcome,
            httpStatus: status,
          });
          expect(lines).toHaveLength(1);
        },
      );
    },
  );
});
