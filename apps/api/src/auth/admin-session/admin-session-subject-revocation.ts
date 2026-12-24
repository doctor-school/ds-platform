import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  SubjectRevocationHub,
  type SubjectRevocationListener,
} from "../session/subject-revocation.js";
import { AdminSessionService } from "./admin-session.service.js";

/**
 * 003 EARS-12 / EARS-41, 011 EARS-10 — when every session of a subject is
 * revoked, its admin sessions and pending admin sign-ins end too. Registered on
 * the auth layer's one {@link SubjectRevocationHub}, whose fail-closed contract
 * holds here: a failure of the admin store fails the revocation. The admin tier
 * fences inside its own store, by access generation plus the revocation instant
 * recorded in the same atomic step (`bumpAccessGeneration`). It answers no
 * instant: that answer is for the fresh storefront session the credential step
 * mints ({@link SubjectRevocationHub.revoke}), and none is minted here.
 */
@Injectable()
export class AdminSessionSubjectRevocation
  implements SubjectRevocationListener, OnModuleInit
{
  constructor(
    @Inject(SubjectRevocationHub) private readonly hub: SubjectRevocationHub,
    @Inject(AdminSessionService)
    private readonly adminSessions: AdminSessionService,
  ) {}

  onModuleInit(): void {
    this.hub.register(this);
  }

  revokeSubject(sub: string): Promise<void> {
    return this.adminSessions.endAllAdminAccess(sub);
  }
}
