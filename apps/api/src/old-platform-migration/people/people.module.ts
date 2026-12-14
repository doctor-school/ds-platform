import type { DrizzleHandle } from "@ds/db";
import { Module } from "@nestjs/common";

import { createIdpClient } from "../../auth/idp/idp.factory.js";
import { IDP_CLIENT } from "../../auth/idp/idp.types.js";
import { InMemoryOtpChallengeStore } from "../../auth/idp/otp-challenge-store.fake.js";
import { PasswordlessAccounts } from "../../auth/passwordless-accounts.js";
import { DrizzleAuthAuditLog } from "../../auth/session/auth-audit.ledger.js";
import { AUTH_AUDIT } from "../../auth/session/auth-audit.types.js";
import { DatabaseModule } from "../../database/database.module.js";
import { DRIZZLE_DB } from "../../database/database.tokens.js";
import { OldPlatformPeople } from "./people.service.js";

/**
 * #4490 — the old-platform people import (`./README.md`): the root module of
 * the `old-platform:people` process (`people.main.ts`). It is no part of
 * `AppModule` and takes nothing but the database, the IdP and the audit ledger,
 * so no scheduled job, mail worker or session hook of the API runs beside the
 * import. The IdP client has no mailer: the import sends no mail.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    OldPlatformPeople,
    PasswordlessAccounts,
    { provide: AUTH_AUDIT, useClass: DrizzleAuthAuditLog },
    {
      provide: IDP_CLIENT,
      inject: [DRIZZLE_DB],
      useFactory: (db: DrizzleHandle["db"]) =>
        createIdpClient(new InMemoryOtpChallengeStore(), undefined, db),
    },
  ],
})
export class OldPlatformPeopleModule {}
