import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { GENERIC_FAILURE } from "./auth.service.js";
import { IdpInvalidArgumentError } from "./idp/idp.types.js";
import { PasswordlessAccounts } from "./passwordless-accounts.js";

/** The response body of a create that fails in the IdP or in the database. */
async function bodyOf(
  createUser: () => Promise<unknown>,
  transaction: () => Promise<unknown>,
): Promise<unknown> {
  const accounts = new PasswordlessAccounts(
    { createUser } as never,
    { transaction } as never,
    {} as never,
  );
  const err: unknown = await accounts
    .createPasswordlessAccount({ email: "a@x.example", consent: [] }, () =>
      Promise.resolve(),
    )
    .catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  return (err as BadRequestException).getResponse();
}

describe("PasswordlessAccounts refusals", () => {
  it("044 EARS-7: an address the IdP refuses and one the database refuses answer with the same generic body", async () => {
    const idpRefusal = await bodyOf(
      () => Promise.reject(new IdpInvalidArgumentError("HTTP 400", 400)),
      () => Promise.reject(new Error("not reached")),
    );
    const uniqueViolation = await bodyOf(
      () => Promise.resolve({ sub: "s", alreadyExisted: false }),
      () => Promise.reject(Object.assign(new Error(), { code: "23505" })),
    );
    expect(idpRefusal).toEqual({
      statusCode: 400,
      message: GENERIC_FAILURE,
      error: "Bad Request",
    });
    expect(uniqueViolation).toEqual(idpRefusal);
  });
});
