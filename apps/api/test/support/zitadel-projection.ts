import type {
  IdpClient,
  IdpSession,
  PasswordLoginResult,
} from "../../src/auth/idp/idp.types.js";

/**
 * Bound for {@link untilProjected}. Zitadel is event-sourced: a command
 * (`CreateUser`, `verifyEmail`, `verifyPhone`) returns as soon as the event is
 * written, while the READ surface the next step depends on is served from a
 * projection that catches up asynchronously. A fixed `sleep` before a one-shot
 * read is therefore a guess, and a guess that loses is a FLAKE that reads like a
 * genuine red — the one failure class this live-verify path must not ship
 * (#1200 review). So every projection-dependent step polls on a short interval
 * up to a hard deadline instead: the fast path costs one interval, the slow path
 * still converges, and a real stall fails with a message that NAMES projection
 * lag rather than surfacing 40 s later as an inexplicably missing OTP mail.
 *
 * The deadline is sized against the 45 s timeout of the OTP login tests: the
 * email test spends at most 2 × 8 s here plus one 15 s Mailpit poll, so a genuine
 * lag is still reported by the assertion, never by an opaque suite-level timeout.
 */
const PROJECTION_DEADLINE_MS = 8_000;
const PROJECTION_INTERVAL_MS = 250;

/** Bound for {@link firstPasswordLogin}; the calling test's timeout must exceed it. */
export const FIRST_LOGIN_DEADLINE_MS = 15_000;

/**
 * Poll `read` until `accept` holds, or fail with a projection-lag message.
 *
 * `read` MUST be side-effect-free or idempotent — it is retried. A throw is
 * treated as not-yet-converged and retried, so a transient 5xx during projection
 * catch-up does not fail the step either; the last error is reported if the
 * deadline hits.
 */
export async function untilProjected<T>(
  what: string,
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  deadlineMs: number = PROJECTION_DEADLINE_MS,
): Promise<T> {
  const deadline = Date.now() + deadlineMs;
  let last: T | undefined;
  let lastError: unknown;
  for (;;) {
    try {
      last = await read();
      lastError = undefined;
      if (accept(last)) return last;
    } catch (err) {
      lastError = err;
    }
    if (Date.now() >= deadline) {
      const detail = lastError
        ? `last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`
        : `last value: ${JSON.stringify(last)}`;
      throw new Error(
        `${what} did not converge within ${deadlineMs} ms — ` +
          `Zitadel projection lag (${detail})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, PROJECTION_INTERVAL_MS));
  }
}

/**
 * The first sign-in of an account created a moment ago. Zitadel 4.22.1 answers
 * 404 to a login name for up to a few seconds after the create, and the adapter
 * reports that as `rejected`, exactly like a wrong password (#4898). Only for
 * the first, correct-password sign-in: any later verdict is asserted directly.
 */
export async function firstPasswordLogin(
  client: Pick<IdpClient, "passwordLogin">,
  email: string,
  password: string,
): Promise<IdpSession> {
  const login = await untilProjected<PasswordLoginResult>(
    `the first password sign-in of the new account ${email}`,
    () => client.passwordLogin(email, password),
    (result) => result.outcome === "authenticated",
    FIRST_LOGIN_DEADLINE_MS,
  );
  if (login.outcome !== "authenticated") throw new Error("unreachable");
  return login.session;
}
