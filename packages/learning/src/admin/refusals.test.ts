import { describe, expect, it } from "vitest";
import { ADMIN_COPY } from "./admin-copy";
import { refusedFieldLines, rulesRefusalLines } from "./refusals";

describe("staff refusals", () => {
  it("024 EARS-65: a save the server was too busy for says so on the lesson and on the rules", () => {
    const error = { statusCode: 503, errorCode: "RESOURCE_BUSY" };
    expect(refusedFieldLines(error)).toEqual([ADMIN_COPY.busy]);
    expect(rulesRefusalLines(error)).toEqual([ADMIN_COPY.busy]);
  });
});
