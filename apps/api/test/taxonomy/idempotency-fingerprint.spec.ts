import { describe, expect, it } from "vitest";
import { IdempotencyService } from "../../src/taxonomy/idempotency.service.js";

const request = {
  method: "POST",
  path: "/v1/admin/projects",
  payload: { title: "probe" },
};

describe("012 taxonomy — request fingerprints across codec upgrades", () => {
  it("012 EARS-17: retries without a file retain their original fingerprint", () => {
    const original =
      "013d714abb11226545ca67b188d9bbaeef6d606b452247ad8c27a543b87e44f5";
    expect(IdempotencyService.prototype.fingerprint(request)).toBe(original);
    expect(
      IdempotencyService.prototype.fingerprint({
        ...request,
        fileSha256: null,
        fileBytes: null,
      }),
    ).toBe(original);
  });

  it("012 EARS-17: uploads bind the webp-2 profile before normalization", () => {
    expect(
      IdempotencyService.prototype.fingerprint({
        ...request,
        fileSha256: "1".repeat(64),
        fileBytes: 96,
      }),
    ).toBe("4d40f53dbf95d5d3b0660be90523345be89ae66a51b8554a2649f64552be6b51");
  });
});
