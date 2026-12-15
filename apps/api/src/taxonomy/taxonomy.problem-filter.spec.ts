import { type ArgumentsHost, Logger } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IdempotencyService } from "./idempotency.service.js";
import { TaxonomyError } from "./taxonomy.errors.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";

// 012 EARS-16 / 024 EARS-23 (#4013) — an unclassified failure is logged without
// what the request carried: drizzle puts every bound parameter in its message,
// Postgres puts the row in `detail` and an input value in its own message.

const TEXT = "Пациентка Иванова, 54 года\n    at home";
const PERSON = "7b7c0a52-6f0b-4b53-9c9b-0f4d3a4b8a11";

function insertFailure(): DrizzleQueryError {
  const driver = Object.assign(
    new Error(`new row violates check constraint, value "${TEXT}"`),
    {
      name: "error",
      severity: "ERROR",
      code: "23514",
      constraint: "learning_feedback_text_check",
      detail: `Failing row contains (${PERSON}, ${TEXT}).`,
    },
  );
  return new DrizzleQueryError(
    'insert into "learning_feedback" ("person_id", "text") values ($1, $2)',
    [PERSON, TEXT],
    driver,
  );
}

async function run(
  exception: unknown,
  idempotency: Partial<IdempotencyService> = {},
) {
  const logged: string[] = [];
  vi.spyOn(Logger.prototype, "error").mockImplementation(
    (...parts: unknown[]) => void logged.push(parts.map(String).join("\n")),
  );
  const sent: { status?: number; body?: Record<string, unknown> } = {};
  const reply = {
    status(code: number) {
      sent.status = code;
      return reply;
    },
    header: () => reply,
    send(body: Record<string, unknown>) {
      sent.body = body;
      return reply;
    },
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ url: "/v1/x", headers: {}, id: "req-1" }),
      getResponse: () => reply,
    }),
  } as unknown as ArgumentsHost;
  await new TaxonomyProblemFilter(idempotency as IdempotencyService).catch(
    exception,
    host,
  );
  return { log: logged.join("\n"), sent };
}

function expectNoRequestData(log: string) {
  for (const secret of [PERSON, "Иванова", "54 года", "at home", "Failing row"])
    expect(log).not.toContain(secret);
}

describe("TaxonomyProblemFilter — the log of an unclassified failure", () => {
  afterEach(() => vi.restoreAllMocks());

  it("024 EARS-23: a failed insert logs the error class, the SQLSTATE, the constraint and the frames, never a parameter or the row; the answer stays the opaque 500", async () => {
    const { log, sent } = await run(insertFailure());
    expectNoRequestData(log);
    expect(log).toContain("DrizzleQueryError");
    expect(log).toContain("23514");
    expect(log).toContain("learning_feedback_text_check");
    expect(log).toContain("taxonomy.problem-filter.spec");
    expect(sent.status).toBe(500);
    expect(sent.body).toMatchObject({ title: "Internal error", status: 500 });
    expect(Object.keys(sent.body!).sort()).toEqual(
      ["instance", "status", "title", "traceId", "type"].sort(),
    );
  });

  it("024 EARS-23: a driver failure wrapped in, or thrown without, a drizzle error is redacted too", async () => {
    const failure = insertFailure();
    expectNoRequestData((await run(failure.cause)).log);
    const wrapped = new Error(`store failed: ${failure.message}`, {
      cause: failure,
    });
    const { log } = await run(wrapped);
    expectNoRequestData(log);
    expect(log).toContain("23514");
  });

  it("024 EARS-23: a failure without a constraint names its table and column, never a value", async () => {
    const driver = Object.assign(
      new Error('null value in column "step_id" violates not-null constraint'),
      {
        severity: "ERROR",
        code: "23502",
        table: "learning_feedback",
        column: "step_id",
        detail: `Failing row contains (${PERSON}, null, ${TEXT}).`,
      },
    );
    const { log } = await run(
      new DrizzleQueryError("insert", [PERSON, null, TEXT], driver),
    );
    expectNoRequestData(log);
    expect(log).toContain(
      "code=23502 constraint=none table=learning_feedback column=step_id",
    );
  });

  it("024 EARS-23: a lost connection keeps its driver code", async () => {
    const { log } = await run(
      new DrizzleQueryError(
        "select $1",
        [TEXT],
        Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
      ),
    );
    expectNoRequestData(log);
    expect(log).toContain("ECONNREFUSED");
  });

  it("012 EARS-16: any other error keeps its message and stack", async () => {
    const { log } = await run(new TypeError("x is not a function"));
    expect(log).toContain("TypeError: x is not a function");
    expect(log).toContain("taxonomy.problem-filter.spec");
  });

  it("012 EARS-17: a refusal whose outcome cannot be stored logs no parameters and is still answered", async () => {
    const refusal = new TaxonomyError("SLUG_CONFLICT", "taken");
    refusal.replayLease = { key: "k", leaseEpoch: 1 };
    const { log, sent } = await run(refusal, {
      storeTerminalOutcome: () => Promise.reject(insertFailure()),
    });
    expectNoRequestData(log);
    expect(log).toContain("23514");
    expect(sent.status).toBe(409);
  });
});
