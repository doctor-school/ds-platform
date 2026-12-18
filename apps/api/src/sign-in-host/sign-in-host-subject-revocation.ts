import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { IDP_CLIENT, type IdpClient } from "../auth/idp/idp.types.js";
import {
  SharedSessionHub,
  type SharedSessionListener,
} from "../auth/session/shared-session.js";
import {
  attemptAll,
  SubjectRevocationHub,
  type SubjectRevocationListener,
} from "../auth/session/subject-revocation.js";
import type { SignInHostSettings } from "./sign-in-host.config.js";
import { SIGN_IN_HOST_SESSION_LIFETIME_SECONDS } from "./sign-in-host.policy.js";
import { SignInHostRecordStore } from "./sign-in-host-record.store.js";
import {
  SIGN_IN_HOST_STATE_STORE,
  type SignInHostStateStore,
} from "./sign-in-host-state.store.js";
import {
  SIGN_IN_HOST_CLOCK,
  SIGN_IN_HOST_SETTINGS,
  type SignInHostClock,
} from "./sign-in-host.tokens.js";

/**
 * 003 EARS-12 / EARS-41 — when every session of a subject is revoked (a
 * completed reset, the first accepted code of an unverified account), its
 * sign-in-host records end too: the revocation instant is fenced first (a
 * record whose credential step precedes it is refused on every later use),
 * then every record of the subject is deleted, and its Zitadel session is
 * terminated once every store is cleared; a fence that fails does not keep the records (#4883). Registered on the auth layer's one {@link SubjectRevocationHub},
 * which runs before the step that asked for the revocation mints its own
 * session — so on the host the fresh record is the only survivor.
 */
@Injectable()
export class SignInHostSubjectRevocation
  implements SubjectRevocationListener, SharedSessionListener, OnModuleInit
{
  private readonly logger = new Logger(SignInHostSubjectRevocation.name);

  constructor(
    @Inject(SubjectRevocationHub) private readonly hub: SubjectRevocationHub,
    @Inject(SIGN_IN_HOST_SETTINGS)
    private readonly settings: SignInHostSettings | null,
    @Inject(SignInHostRecordStore)
    private readonly records: SignInHostRecordStore,
    @Inject(SIGN_IN_HOST_STATE_STORE)
    private readonly state: SignInHostStateStore,
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    @Inject(SIGN_IN_HOST_CLOCK) private readonly clock: SignInHostClock,
    @Inject(SharedSessionHub) private readonly shared: SharedSessionHub,
  ) {}

  onModuleInit(): void {
    // A disabled sign-in host holds no records; nothing to end.
    if (!this.settings) return;
    this.hub.register(this);
    this.shared.register(this);
  }

  /**
   * 003 EARS-10 (amended) — a linked storefront session signed out: the
   * record holding its Zitadel session is deleted and that session terminated
   * at Zitadel (`DELETE /v2/sessions/{id}`), so no browser can finalise
   * silently with it again. A record already gone leaves nothing to end.
   */
  async endSharedSession(sub: string, zitadelSessionId: string): Promise<void> {
    const session = await this.records.deleteBySession(sub, zitadelSessionId);
    if (session) await this.idp.terminateSession(session);
  }

  async revokeSubject(
    sub: string,
    last: Array<() => Promise<void>>,
  ): Promise<Date> {
    const at = this.clock();
    await attemptAll([
      () =>
        this.state.markSubjectRevoked(
          sub,
          at,
          SIGN_IN_HOST_SESSION_LIFETIME_SECONDS,
        ),
      async () => {
        const ended = await this.records.deleteBySubject(sub);
        last.push(() => this.terminate(ended));
      },
    ]);
    return at;
  }

  private async terminate(
    sessions: Awaited<ReturnType<SignInHostRecordStore["deleteBySubject"]>>,
  ): Promise<void> {
    for (const session of sessions) {
      // The row is gone and the fence refuses it anyway; a Zitadel session
      // that will not terminate now still expires on its own lifetime.
      try {
        await this.idp.terminateSession(session);
      } catch (e) {
        this.logger.error(
          `sign-in host: terminating a revoked subject's session failed: ${(e as Error).message}`,
        );
      }
    }
  }
}
