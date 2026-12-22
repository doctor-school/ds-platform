import type { DrizzleHandle } from "@ds/db";

import { loadEnv } from "../../config/env.schema.js";
import type { Mailer } from "../../mailer/mailer.types.js";
import type { MessageLog } from "../../mailer/message-log.js";
import { DrizzleConfirmedPhoneDirectory } from "./confirmed-phone.directory.js";
import { FakeIdpClient } from "./idp.fake.js";
import type { IdpClient } from "./idp.types.js";
import type { OtpChallengeStore } from "./otp-challenge-store.types.js";
import { DrizzleRegisteredEmailDirectory } from "./registered-email.directory.js";
import { ZitadelIdpClient } from "./zitadel.idp.js";

/**
 * The settings whose absence makes {@link createIdpClient} choose the in-memory
 * fake; empty — the real adapter. For a process that must not write against it.
 */
export function missingIdpSettings(): string[] {
  const env = loadEnv();
  return (["IDP_ISSUER", "IDP_SERVICE_TOKEN"] as const).filter((n) => !env[n]);
}

/**
 * The single place the concrete IdP adapter is chosen, for the API
 * (`IdpModule`) and for the old-platform people import, which runs outside it.
 * Without a `mailer` every call that delivers a code fails closed.
 */
export function createIdpClient(
  otpChallengeStore: OtpChallengeStore,
  mailer: Mailer | undefined,
  db: DrizzleHandle["db"],
  messageLog?: MessageLog,
): IdpClient {
  const env = loadEnv();
  if (env.IDP_ISSUER && env.IDP_SERVICE_TOKEN) {
    return new ZitadelIdpClient(
      {
        baseUrl: env.IDP_ISSUER,
        serviceToken: env.IDP_SERVICE_TOKEN,
        // OIDC application config (design §3, §11) for the session→token
        // exchange (EARS-8) and refresh rotation (EARS-9). Optional — absent
        // ⇒ those two paths fail closed; the rest of the adapter still works.
        clientId: env.IDP_CLIENT_ID,
        clientSecret: env.IDP_CLIENT_SECRET,
        redirectUri: env.IDP_REDIRECT_URI,
        scopes: env.IDP_SCOPES?.split(/\s+/).filter(Boolean),
        // #157: the project owning `doctor_guest`, for the per-user role
        // grant on register/reconcile. Absent ⇒ grantProjectRole
        // fails closed.
        projectId: env.IDP_PROJECT_ID,
        // #203: the org the resource-API `CreateUser` / `CreateAuthorization`
        // require in the request body. Absent ⇒ the adapter resolves it once
        // from the service account's own org and caches it.
        orgId: env.IDP_ORG_ID,
        // #910/#1045 (EARS-29): the BFF mailer the verify/reset hops hand
        // the Zitadel-returned code to — the §13.3/§13.4 code-only
        // artifacts ride the shared MAILER binding.
        mailer,
        // ADR-0016 design §2.22: the SMS codes this adapter asks Zitadel for.
        messageLog,
        // 003 EARS-58: a phone identifier resolves only through the
        // mirror's confirmed phone.
        confirmedPhones: new DrizzleConfirmedPhoneDirectory(db),
        // 003 EARS-41 (#3525): an email-code subject resolves off the
        // mirror first — the IdP search lags a just-created user.
        registeredEmails: new DrizzleRegisteredEmailDirectory(db),
      },
      // #410: the shared cross-request OTP-challenge store — Redis-backed
      // under scale-out, so the login hop finds the challenge whichever
      // instance armed it.
      otpChallengeStore,
    );
  }
  // The fake mirrors the same returnCode → mailer hand-off (EARS-29), so
  // the no-IdP dev-stand still delivers real code emails via the mailer.
  return new FakeIdpClient(mailer, messageLog);
}
