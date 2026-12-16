import { inspect } from "node:util";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import { ReplyError } from "ioredis";
import { describe, expect, it } from "vitest";

import { withoutSubmittedData } from "./submitted-data.js";

const TYPED = "typed.doctor@example.test";
const seen = (error: unknown) =>
  inspect(withoutSubmittedData(error), { depth: Infinity, showHidden: true });

describe("withoutSubmittedData (033 EARS-30)", () => {
  it.each([
    [
      "an ioredis reply with its command",
      Object.assign(new Error(`OOM ${TYPED}`), {
        command: { name: "eval", args: [TYPED] },
      }),
    ],
    ["a nested cause", new Error("outer", { cause: new Error(TYPED) })],
    [
      "a code that is free text",
      Object.assign(new Error("x"), { code: TYPED }),
    ],
    ["a message changed after the throw", changedMessage()],
    ["a thrown string", TYPED],
    [
      "a 5xx exception with a cause",
      new ServiceUnavailableException("down", { cause: new Error(TYPED) }),
    ],
  ])("EARS-30: %s leaves without the submitted value", (_name, error) => {
    expect(seen(error)).not.toContain(TYPED);
  });

  it("EARS-30: the class, the code and the frames stay for the diagnosis", () => {
    const error = Object.assign(new TypeError(TYPED), { code: "ECONNREFUSED" });
    expect(seen(error)).toContain("failure: TypeError code=ECONNREFUSED");
    expect(seen(error)).toContain("submitted-data.spec.ts");
  });

  const query = (cause: Error) =>
    new DrizzleQueryError("insert into t values ($1)", [TYPED], cause);

  it.each([
    [
      "a pool timeout",
      query(new Error("timeout exceeded when trying to connect")),
      "DrizzleQueryError code=POOL_TIMEOUT",
    ],
    [
      "a connection that timed out while opening",
      query(
        new Error("Connection terminated due to connection timeout", {
          cause: new Error("Connection terminated unexpectedly"),
        }),
      ),
      "DrizzleQueryError code=CONNECT_TIMEOUT",
    ],
    [
      "a dropped connection",
      query(new Error("Connection terminated unexpectedly")),
      "DrizzleQueryError code=CONNECTION_LOST",
    ],
    [
      "a dropped connection with a system code",
      query(Object.assign(new Error("read"), { code: "ECONNRESET" })),
      "DrizzleQueryError code=ECONNRESET",
    ],
    [
      "a system code under a wrapper of no known shape",
      new Error(TYPED, {
        cause: Object.assign(new Error("read"), { code: "ECONNRESET" }),
      }),
      "Error code=ECONNRESET",
    ],
    [
      "a system code below a code that is free text",
      Object.assign(new Error("outer"), {
        code: TYPED,
        cause: Object.assign(new Error("read"), { code: "EPIPE" }),
      }),
      "Error code=EPIPE",
    ],
    [
      "a system code in an aggregate",
      new AggregateError([
        Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
      ]),
      "AggregateError code=ECONNREFUSED",
    ],
    [
      "a Redis without a password",
      new ReplyError(`NOAUTH Authentication required ${TYPED}`),
      "ReplyError code=NOAUTH",
    ],
    [
      "a wrapped Redis refusal",
      new Error("outer", { cause: new ReplyError(`MISCONF ${TYPED}`) }),
      "Error code=MISCONF",
    ],
    [
      "a Redis reply that opens with a value",
      new ReplyError(`${TYPED} refused`),
      "ReplyError code=none",
    ],
    [
      "an upper-case word that is not a Redis reply",
      new Error("SURNAME refused"),
      "Error code=none",
    ],
    [
      "a driver message with a value added",
      query(new Error(`Connection terminated unexpectedly ${TYPED}`)),
      "DrizzleQueryError code=none",
    ],
  ])("#4829: %s is told apart by its code", (_name, error, kept) => {
    expect(seen(error)).toContain(`failure: ${kept} constraint=none`);
    expect(seen(error)).not.toContain(TYPED);
    expect(seen(error)).not.toContain("SURNAME");
  });

  it("EARS-30: a 5xx exception keeps its status and answer, a refusal is untouched", () => {
    const down = new ServiceUnavailableException("down");
    const safe = withoutSubmittedData(down) as ServiceUnavailableException;
    expect(safe.getStatus()).toBe(503);
    expect(safe.getResponse()).toEqual(down.getResponse());
    const refusal = new BadRequestException("no");
    expect(withoutSubmittedData(refusal)).toBe(refusal);
  });
});

function changedMessage(): Error {
  const error = new Error(TYPED);
  error.message = "";
  return error;
}
