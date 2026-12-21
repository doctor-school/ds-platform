import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PasswordLoginResult } from "../../src/auth/idp/idp.types.js";
import {
  FIRST_LOGIN_DEADLINE_MS,
  firstPasswordLogin,
} from "./zitadel-projection.js";

const EMAIL = "new@ds.test";
const session = { zitadelSessionId: "s-1", sub: "u-1", sessionToken: "t-1" };
const rejected: PasswordLoginResult = { outcome: "rejected" };

describe("firstPasswordLogin", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits out the refusals of an account the IdP does not know yet", async () => {
    const passwordLogin = vi
      .fn<() => Promise<PasswordLoginResult>>()
      .mockResolvedValueOnce(rejected)
      .mockResolvedValueOnce(rejected)
      .mockResolvedValue({ outcome: "authenticated", session });
    const login = firstPasswordLogin({ passwordLogin }, EMAIL, "pw");
    await vi.runAllTimersAsync();
    await expect(login).resolves.toEqual(session);
    expect(passwordLogin).toHaveBeenCalledTimes(3);
  });

  it("fails at the deadline, naming what was awaited and for how long", async () => {
    const login = firstPasswordLogin(
      { passwordLogin: () => Promise.resolve(rejected) },
      EMAIL,
      "pw",
    );
    const failure = expect(login).rejects.toThrow(
      `the first password sign-in of the new account ${EMAIL} did not converge within ${FIRST_LOGIN_DEADLINE_MS} ms`,
    );
    await vi.runAllTimersAsync();
    await failure;
  });
});
