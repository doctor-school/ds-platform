import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { IdpInvalidArgumentError } from "../../src/auth/idp/idp.types.js";
import type { PersonPlan } from "../../src/old-platform-migration/people/people-plan.js";
import {
  isPersonRefused,
  PeopleWriter,
} from "../../src/old-platform-migration/people/people-writer.js";

const taken = () =>
  Object.assign(new Error("query"), {
    cause: Object.assign(new Error("duplicate key"), { code: "23505" }),
  });

/** #4490 — which failures of one person say nothing about the next one. */
describe("#4490 old-platform people writer failures", () => {
  it("#4490: an invalid request and a taken unique value are the person's own; a 4xx about the caller is not", () => {
    const refusal = (status?: number) =>
      new BadRequestException("generic", {
        cause: new IdpInvalidArgumentError("rejected", status),
      });
    expect(isPersonRefused(new BadRequestException("generic"))).toBe(true);
    for (const own of [undefined, 400, 422])
      expect(isPersonRefused(refusal(own))).toBe(true);
    for (const caller of [401, 403, 404, 429])
      expect(isPersonRefused(refusal(caller))).toBe(false);
    expect(isPersonRefused(new Error("grant failed: HTTP 403"))).toBe(false);
  });

  it("#4490: a taken value inside an existing account's transaction is the person's own; the same error after the commit is not", async () => {
    const failure = async (
      transaction: () => Promise<unknown>,
      complete: () => Promise<void>,
    ) => {
      const writer = new PeopleWriter(
        { transaction } as never,
        {
          createPasswordlessAccount: vi.fn(),
          completePasswordlessAccount: complete,
        },
        new Map(),
        () => "sub",
      );
      return writer
        .write({ person: {} as PersonPlan, userId: "u", unfinished: "made" })
        .then(
          () => null,
          (err: unknown) => err,
        );
    };
    const inside = await failure(
      () => Promise.reject(taken()),
      () => Promise.resolve(),
    );
    expect(inside).toBeInstanceOf(BadRequestException);
    expect(isPersonRefused(inside)).toBe(true);
    const after = await failure(
      () => Promise.resolve({ changes: {}, closed: false }),
      () => Promise.reject(taken()),
    );
    expect(after).toBeInstanceOf(Error);
    expect(isPersonRefused(after)).toBe(false);
  });
});
