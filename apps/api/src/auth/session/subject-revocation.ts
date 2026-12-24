import { Injectable } from "@nestjs/common";

/**
 * Runs every step in order, whatever an earlier one did, then throws the first
 * failure (#4883). One attempt each, no retry.
 */
export async function attemptAll(
  steps: readonly (() => Promise<void>)[],
): Promise<void> {
  const failures: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
}

/**
 * A holder of sessions for a subject outside the storefront session store —
 * the sign-in host's shared browser-session records (003 EARS-64), the admin
 * sessions and pending admin sign-ins (011 EARS-10) — that must end with them
 * whenever every session of that subject is revoked.
 */
export interface SubjectRevocationListener {
  /**
   * Ends the subject's sessions; answers the revocation instant the credential
   * step's fresh session has to be stamped with, if its fence needs one. A step
   * that may wait long and that no revocation depends on goes to `last`,
   * which the caller runs after every store is cleared (#4883).
   */
  revokeSubject(
    sub: string,
    last: Array<() => Promise<void>>,
  ): Promise<Date | void>;
}

/**
 * The one hook every «revoke every session of this subject» path goes through
 * (003 EARS-12 reset, EARS-41 first verification): {@link SessionService}
 * revokes every registered holder, then its own store, then runs the holders'
 * `last` steps, in that one place, so no revocation path can forget one.
 * Holders register at module init (the sign-in-host and admin-session modules
 * depend on the session module, never the reverse).
 *
 * Fail-closed: a holder that throws fails the revocation, and with it the
 * credential step that asked for it — no fresh session is minted over a
 * revocation that did not happen. Every holder is attempted first, so one that
 * fails leaves no other holder's sessions alive (#4883).
 */
@Injectable()
export class SubjectRevocationHub {
  private readonly listeners: SubjectRevocationListener[] = [];

  register(listener: SubjectRevocationListener): void {
    this.listeners.push(listener);
  }

  /**
   * Answers the latest revocation instant the holders answered (`null` when none
   * did), so the step that asked for the revocation can stamp its own fresh
   * session as made at that instant and survive only its own fence.
   */
  async revoke(
    sub: string,
    last: Array<() => Promise<void>>,
  ): Promise<Date | null> {
    let fencedAt: Date | null = null;
    await attemptAll(
      this.listeners.map((listener) => async () => {
        const at = await listener.revokeSubject(sub, last);
        if (at && (!fencedAt || at.getTime() > fencedAt.getTime()))
          fencedAt = at;
      }),
    );
    return fencedAt;
  }
}
