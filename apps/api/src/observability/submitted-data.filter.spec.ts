import { inspect } from "node:util";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { withoutSubmittedData } from "./submitted-data.filter.js";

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
    expect(seen(error)).toContain("submitted-data.filter.spec.ts");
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
