import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { describeSyncFailure } from "./sync-failure.js";

const EMAIL = "ivan.petrov@example.ru";
const PHONE = "+79161234567";

function queryError(driver: Error): Error {
  return new DrizzleQueryError(
    'insert into "users" ("email", "phone") values ($1, $2)',
    [EMAIL, PHONE],
    driver,
  );
}

describe("describeSyncFailure — what a failed account sync may log (#4777)", () => {
  it("003 EARS-19: a database error gives its name, SQLSTATE and constraint, never the statement's values", () => {
    const driver = Object.assign(new Error(`Key (phone)=(${PHONE}) exists`), {
      code: "23505",
      constraint: "users_phone_unique",
    });
    const line = describeSyncFailure(
      new Error(`wrapped: ${EMAIL}`, { cause: queryError(driver) }),
    );
    expect(line).toBe("DrizzleQueryError 23505 users_phone_unique");
  });

  it("003 EARS-19: a lost database connection gives the driver code, never the statement's values", () => {
    const driver = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });
    expect(describeSyncFailure(queryError(driver))).toBe(
      "DrizzleQueryError ECONNREFUSED",
    );
  });

  it("003 EARS-19: an IdP read error keeps its message, account id included", () => {
    const message =
      "2 user(s) left as they were; last: zitadel user 349871234567890123 read failed: HTTP 503";
    expect(describeSyncFailure(new Error(message))).toBe(message);
  });

  it.each([
    EMAIL,
    PHONE,
    "79161234567",
    "+7 (916) 123-45-67",
    "ivan%40example.ru",
  ])(
    "003 EARS-19: any other message that holds an identifier (%s) is dropped",
    (identifier) => {
      expect(
        describeSyncFailure(
          new SyntaxError(`Unexpected token in "${identifier}"`),
        ),
      ).toBe("SyntaxError");
    },
  );
});
