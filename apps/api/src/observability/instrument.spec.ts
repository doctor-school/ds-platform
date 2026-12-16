import { beforeEach, describe, expect, it, vi } from "vitest";

import * as Sentry from "@sentry/node";
import { DrizzleQueryError } from "drizzle-orm";
import { initSentry } from "./instrument.js";

vi.mock("@sentry/node", () => ({ init: vi.fn() }));

describe("initSentry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is a no-op when SENTRY_DSN is unset (dev-stand / CI default)", () => {
    expect(initSentry({} as NodeJS.ProcessEnv)).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it("initialises the SDK with PII stripped when SENTRY_DSN is set", () => {
    const ok = initSentry({
      SENTRY_DSN: "https://key@glitchtip.internal/1",
      SENTRY_ENVIRONMENT: "production",
    } as NodeJS.ProcessEnv);

    expect(ok).toBe(true);
    expect(Sentry.init).toHaveBeenCalledTimes(1);
    const config = vi.mocked(Sentry.init).mock.calls[0]![0]!;
    expect(config.dsn).toBe("https://key@glitchtip.internal/1");
    expect(config.environment).toBe("production");
    expect(config.sendDefaultPii).toBe(false);
    expect(config.maxBreadcrumbs).toBe(0);

    // beforeSend must drop every PII-bearing surface.
    const redacted = config.beforeSend!(
      {
        request: { headers: { cookie: "session=secret" } },
        user: { email: "doc@example.com" },
        server_name: "api-prod",
        exception: { values: [{ type: "Error" }] },
      } as never,
      {} as never,
    ) as unknown as Record<string, unknown>;
    expect(redacted.request).toBeUndefined();
    expect(redacted.user).toBeUndefined();
    expect(redacted.server_name).toBeUndefined();
    expect(redacted.exception).toBeDefined();
  });

  describe("#4829 an error captured past the exception filter", () => {
    const TYPED = "typed.person@example.test";

    /** The event the real SDK builds and sends for `error`, as JSON. */
    async function sent(error: unknown, extra: Record<string, unknown>) {
      const sdk =
        await vi.importActual<typeof import("@sentry/node")>("@sentry/node");
      initSentry({
        SENTRY_DSN: "https://key@glitchtip.example.test/1",
      } as NodeJS.ProcessEnv);
      const config = vi.mocked(Sentry.init).mock.calls.at(-1)![0]!;
      const envelopes: [unknown, [{ type?: string }, unknown][]][] = [];
      sdk.init({
        ...config,
        skipOpenTelemetrySetup: true,
        transport: () => ({
          send: (envelope) => {
            envelopes.push(envelope as (typeof envelopes)[number]);
            return Promise.resolve({});
          },
          flush: () => Promise.resolve(true),
        }),
      });
      sdk.captureException(error, { extra });
      await sdk.close(2000);
      // With a release in the environment the SDK also sends a session envelope.
      const events = envelopes.filter(([, items]) =>
        items.some(([header]) => header.type === "event"),
      );
      expect(events).toHaveLength(1);
      return JSON.stringify(envelopes);
    }

    it.each([
      [
        "a query error with its cause",
        Object.assign(
          new DrizzleQueryError(
            "insert into t values ($1)",
            [TYPED],
            Object.assign(new Error(`bad ${TYPED}`), {
              severity: "ERROR",
              code: "23505",
              constraint: "t_key",
              detail: `(${TYPED})`,
            }),
          ),
          // A system errno: the SDK copies the error's properties to a context.
          { errno: process.platform === "win32" ? -4078 : -111 },
        ),
        "DrizzleQueryError code=23505 constraint=t_key",
      ],
      [
        "an ioredis error",
        Object.assign(new Error(`OOM ${TYPED}`), {
          command: { name: "eval", args: [TYPED] },
        }),
        "Error code=none",
      ],
      [
        "a thrown object",
        { query: "select $1", params: [TYPED] },
        "failure: not an Error",
      ],
    ])("%s leaves without the arguments", async (_name, error, kept) => {
      const event = await sent(error, { typed: TYPED });
      expect(event).not.toContain(TYPED);
      expect(event).toContain(kept);
    });

    it("an ordinary error keeps its message, frames and extra", async () => {
      const event = await sent(new Error("boom"), { step: "boot" });
      expect(event).toContain('"value":"boom"');
      expect(event).toContain("instrument.spec.ts");
      expect(event).toContain('"step":"boot"');
    });
  });
});
