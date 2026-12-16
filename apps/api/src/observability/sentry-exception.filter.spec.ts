import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  type ArgumentsHost,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import { DrizzleQueryError } from "drizzle-orm";
import { inspect } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as Sentry from "@sentry/node";
import { SentryExceptionFilter } from "./sentry-exception.filter.js";

vi.mock("@sentry/node", () => ({ captureException: vi.fn() }));

describe("SentryExceptionFilter", () => {
  const host = {} as ArgumentsHost;
  let superCatch: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    // Stub the base filter's response handling — this unit asserts the REPORTING
    // decision, not the HTTP response (BaseExceptionFilter owns that, unchanged).
    superCatch = vi
      .spyOn(BaseExceptionFilter.prototype, "catch")
      .mockImplementation(() => undefined);
  });

  it("reports an unexpected (non-HttpException) error and still defers to the base filter", () => {
    const filter = new SentryExceptionFilter();
    const error = new Error("boom");

    filter.catch(error, host);

    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    expect(superCatch).toHaveBeenCalledWith(error, host);
  });

  it("reports a 5xx HttpException", () => {
    const filter = new SentryExceptionFilter();
    for (const error of [
      new InternalServerErrorException("db down"),
      new ServiceUnavailableException("dependency down"),
    ]) {
      filter.catch(error, host);
      expect(Sentry.captureException).toHaveBeenCalledWith(error);
    }
  });

  it("does NOT report 4xx client errors (expected control flow)", () => {
    const filter = new SentryExceptionFilter();
    for (const error of [
      new BadRequestException("bad input"),
      new ForbiddenException("nope"),
      new NotFoundException("missing"),
    ]) {
      filter.catch(error, host);
    }

    expect(Sentry.captureException).not.toHaveBeenCalled();
    // Response handling is still delegated for every case.
    expect(superCatch).toHaveBeenCalledTimes(3);
  });

  describe("#4829 a failure that carries the arguments of a call", () => {
    const TYPED = "typed.person@example.test";
    const query = () =>
      new DrizzleQueryError(
        "insert into t values ($1)",
        [TYPED],
        Object.assign(new Error(`bad ${TYPED}`), {
          severity: "ERROR",
          code: "23505",
          constraint: "t_key",
          detail: `Key (email)=(${TYPED}) already exists.`,
        }),
      );
    const redis = () =>
      Object.assign(new Error(`OOM ${TYPED}`), {
        command: { name: "eval", args: [TYPED] },
      });

    it.each([
      [
        "a query error",
        query(),
        "DrizzleQueryError code=23505 constraint=t_key",
      ],
      [
        "a wrapped query error",
        new TypeError(`outer ${TYPED}`, { cause: query() }),
        "TypeError code=23505 constraint=t_key",
      ],
      ["an ioredis error", redis(), "Error code=none"],
      [
        "a wrapped ioredis error",
        new Error("outer", { cause: redis() }),
        "Error code=none",
      ],
      [
        "an aggregate of them",
        new AggregateError([new Error("first"), redis()], "all failed"),
        "AggregateError code=none",
      ],
      [
        "a 5xx exception caused by one",
        new ServiceUnavailableException("down", { cause: query() }),
        "ServiceUnavailableException",
      ],
    ])("%s is logged and reported without them", (_name, error, kept) => {
      new SentryExceptionFilter().catch(error, host);

      const reported = vi.mocked(Sentry.captureException).mock.calls[0]![0];
      const answered = superCatch.mock.calls[0]![0];
      for (const given of [reported, answered]) {
        const seen = inspect(given, { depth: Infinity, showHidden: true });
        expect(seen).not.toContain(TYPED);
        expect(seen).toContain(kept);
        expect(seen).toContain("sentry-exception.filter.spec.ts");
      }
    });

    it("a cause chain that loops ends, and the error keeps its message", () => {
      const error = new Error("boom");
      error.cause = new Error("inner", { cause: error });

      new SentryExceptionFilter().catch(error, host);

      expect(Sentry.captureException).toHaveBeenCalledWith(error);
      expect(superCatch).toHaveBeenCalledWith(error, host);
    });
  });
});
